"""编排中心状态机（§4.1 / §5.1，LangGraph StateGraph）。

fetch → route_explore → [explore] → plan → generate → gate → execute → classify
 → accept | repair → gate | escalate（人工断点）

规则（§5.1）：修复最多 3 轮；门禁失败不计修复轮次（单独 3 次重生成上限）；
env/precondition 不修复直接转人工；P0 自愈必须人工；Token 超预算转人工。
"""
from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, TypedDict

from langgraph.graph import END, START, StateGraph

from . import audit, explore as explore_mod, generators, settings, store
from .gates import run_gates
from .llm import MODEL_ROLES, ModelGateway
from .runner import SerialQueue

REPAIR_LIMIT = 3
GATE_RETRY_LIMIT = 3

ESCALATE_CLASSES = ("env_error", "precondition_error", "contract_unknown")


class MachineState(TypedDict, total=False):
    task_id: str
    task_type: str
    priority: str
    input: Dict[str, Any]
    parsed_requirement: Dict[str, Any]
    explore_mode: str
    explore_asset: Dict[str, Any]
    plan: Dict[str, Any]
    candidates: List[Dict[str, Any]]
    gate_results: List[Dict[str, Any]]
    gate_failures: int
    exec_seq: List[str]
    exec_count: int
    exec_result: Dict[str, Any]
    failure_class: str
    repair_round: int
    tokens: int
    budget: int
    budget_exceeded: bool
    status: str
    reason: str
    human_decision: Optional[str]
    idempotency_key: str
    events: List[Dict[str, Any]]


class Ctx:
    def __init__(self, gateway: ModelGateway | None = None, audit_fn=audit.append, runner: SerialQueue | None = None):
        if gateway is None:
            gateway = ModelGateway()
        elif not hasattr(gateway, "call"):  # 直接传 MockModel 时自动包一层网关
            gateway = ModelGateway(model=gateway)
        self.gateway = gateway
        self.audit = audit_fn
        self.runner = runner or SerialQueue()


def decide_explore_mode(inp: dict) -> str:
    """§4.1 探索路由判定（确定性规则）。"""
    clear = bool(inp.get("requirement_clear"))
    modeled = bool(inp.get("deps_modeled"))
    if clear and modeled:
        return "skip"
    if not clear and not modeled:
        return "full"
    return "local"


# ---------- 路由（确定性） ----------

def _route_explore(s: dict) -> str:
    return "explore" if s.get("explore_mode") != "skip" else "plan"


def _route_budget(s: dict) -> str:
    return "escalate" if s.get("budget_exceeded") or s.get("reason") == "generation_input_required" else "gate"


def _route_gate(s: dict) -> str:
    last = s["gate_results"][-1]
    if last["passed"]:
        return "execute"
    if s.get("gate_failures", 0) > GATE_RETRY_LIMIT:
        return "escalate"
    return "generate"


def _route_post_gate(s: dict) -> str:
    last = s["gate_results"][-1]
    if last["passed"]:
        return "accept"
    if s.get("gate_failures", 0) > GATE_RETRY_LIMIT:
        return "escalate"
    return "generate"


def _route_classify(s: dict) -> str:
    fc = s.get("failure_class")
    if fc == "pass":
        # 真实执行结果需按真实指标重走门禁（§5.3）；mock 路由测试保持既有链路
        if (s.get("input") or {}).get("execution_mode") == "real":
            return "post_gate"
        return "accept"
    if fc in ESCALATE_CLASSES or fc == "human_required":
        return "escalate"
    if fc == "self_healed":
        return "escalate" if s.get("priority") == "P0" else "gate"
    if s.get("repair_round", 0) >= REPAIR_LIMIT:
        return "escalate"
    return "repair"


def _escalate_reason(s: dict) -> str:
    if s.get("reason") == "generation_input_required":
        return "generation_input_required"
    if s.get("budget_exceeded"):
        return "budget_exceeded"
    if s.get("gate_failures", 0) > GATE_RETRY_LIMIT:
        return "gate_retry_limit"
    if s.get("failure_class") == "human_required":
        return "self_heal_human_confirm"
    if s.get("failure_class") == "self_healed":
        return "p0_self_heal"
    if s.get("failure_class") == "code_error" and s.get("repair_round", 0) >= REPAIR_LIMIT:
        return "repair_limit"
    return s.get("failure_class") or "unknown"


# ---------- 节点 ----------

def build_graph(ctx: Ctx):
    def note(state: dict, node: str, detail: dict | None = None) -> list:
        detail = detail or {}
        ctx.audit(state.get("task_id", "?"), f"node.{node}", detail)
        return state.get("events", []) + [{"node": node, "ts": round(time.time(), 3), "detail": detail}]

    def fetch(state: dict) -> dict:
        inp = dict(state.get("input") or {})
        ttype = state.get("task_type") or "api"
        if inp.get("generation_mode") == "rules":
            parsed, t = {"summary": inp.get("requirement", ""), "clarity": "rules"}, 0
        else:
            parsed, t = ctx.gateway.call("requirement_parse", {"text": inp.get("requirement", "")})
        budget = int(inp.get("token_budget") or settings.token_budget_for(ttype))
        st = {
            "task_id": state.get("task_id"),
            "task_type": ttype,
            "priority": inp.get("priority", state.get("priority", "P1")),
            "input": inp,
            "parsed_requirement": parsed,
            "tokens": int(state.get("tokens", 0) or 0) + t,
            "budget": budget,
            "budget_exceeded": bool(state.get("budget_exceeded", False)),
            "repair_round": int(state.get("repair_round", 0) or 0),
            "gate_failures": int(state.get("gate_failures", 0) or 0),
            "candidates": list(state.get("candidates") or []),
            "gate_results": list(state.get("gate_results") or []),
            "exec_count": int(state.get("exec_count", 0) or 0),
            "exec_seq": list(state.get("exec_seq") or inp.get("mock_exec_sequence") or ["pass"]),
            "events": list(state.get("events") or []),
            "status": "RUNNING",
            "reason": "",
            "human_decision": state.get("human_decision"),
            "idempotency_key": state.get("idempotency_key", ""),
        }
        st["events"] = note(st, "fetch", {"tokens": t, "budget": budget})
        return st

    def route_explore(state: dict) -> dict:
        mode = decide_explore_mode(state["input"])
        return {"explore_mode": mode, "events": note(state, "route_explore", {"mode": mode})}

    def explore(state: dict) -> dict:
        inp = state["input"]
        ttype = state["task_type"]
        asset = None
        if ttype == "ui" and (inp.get("explore_graph") or inp.get("snapshot")):
            g = dict(inp.get("explore_graph") or {})
            if inp.get("snapshot") and "nodes" not in g:
                g["snapshot"] = inp["snapshot"]
            asset = explore_mod.explore_ui(g, inp.get("explore_start"))
            asset["mode"] = state["explore_mode"]
        elif ttype == "api" and (inp.get("traffic") is not None or inp.get("openapi") is not None):
            asset = explore_mod.explore_api(inp.get("traffic") or [], inp.get("openapi"))
            asset["mode"] = state["explore_mode"]
        elif ttype == "ai" and (inp.get("agent_spec") is not None or inp.get("requirement")):
            from .ai_eval import audit_agentic_security, separate_facts_and_questions
            sep = separate_facts_and_questions(inp.get("requirement", ""))
            sec = audit_agentic_security(inp.get("agent_spec")) if inp.get("agent_spec") else None
            asset = {
                "type": "ai",
                "mode": state["explore_mode"],
                "status": "draft",
                "confidence": 0.85 if not sep["blocking_unresolved"] else 0.55,
                "content": {"facts_and_questions": sep, "security_audit": sec},
            }
        if asset is None:
            # 无探索输入时登记资产占位（阶段0 兼容）
            asset = {
                "type": ttype,
                "mode": state["explore_mode"],
                "status": "pending",
                "stage": "阶段4",
                "confidence": None,
                "content": {},
                "note": "未提供探索输入，仅打通路由与资产结构",
            }
        return {"explore_asset": asset, "events": note(state, "explore", {"mode": state["explore_mode"], "status": asset["status"]})}

    def plan(state: dict) -> dict:
        if state["input"].get("generation_mode") == "rules":
            out, t = {"source": "rules", "case_count": 1}, 0
        else:
            out, t = ctx.gateway.call("plan", {"task_type": state["task_type"], "input": state["input"]})
        tokens = state["tokens"] + t
        exceeded = bool(state.get("budget_exceeded")) or tokens > state["budget"]
        return {
            "plan": out,
            "tokens": tokens,
            "budget_exceeded": exceeded,
            "events": note(state, "plan", {"tokens": t}),
        }

    def generate(state: dict) -> dict:
        feedback = []
        if state.get("gate_results"):
            last = state["gate_results"][-1]
            feedback = [r["gate_id"] for r in last.get("results", []) if not r["passed"]]
        inp = state["input"]
        rule_mode = inp.get("generation_mode") == "rules" or bool(state.get("degrade_to_rules"))
        if rule_mode:
            # §13 超限降级为规则模板：零模型调用；缺输入时优雅转人工，不抛裸 500
            try:
                cand, t = generators.generate(state), 0
                source = "rules"
            except ValueError as e:
                return {
                    "reason": "generation_input_required",
                    "generation_error": str(e),
                    "events": note(state, "generate", {"error": str(e), "source": "rules"}),
                }
        else:
            cand, t = ctx.gateway.call(
                "generate",
                {
                    "task_id": state["task_id"],
                    "task_type": state["task_type"],
                    "priority": state["priority"],
                    "plan": state.get("plan"),
                    "input": inp,
                    "attempt": len(state.get("candidates") or []),
                    "gate_feedback": feedback,
                },
            )
            source = "model"
        tokens = state["tokens"] + t
        exceeded = bool(state.get("budget_exceeded")) or tokens > state["budget"]
        return {
            "candidates": list(state.get("candidates") or []) + [cand],
            "tokens": tokens,
            "budget_exceeded": exceeded,
            "events": note(state, "generate", {"tokens": t, "source": source, "attempt": len(state.get("candidates") or [])}),
        }

    def _gate_eval(state: dict, node_name: str) -> dict:
        cand = state["candidates"][-1]
        # 真实执行模式：执行前仅跑通用/资产结构门禁；依赖真实指标的 UT/API/UI 门禁在 post_gate 执行
        results = run_gates(state["task_type"], cand, state)
        if node_name == "gate" and (state.get("input") or {}).get("execution_mode") == "real":
            results = [r for r in results if r.layer in ("common", "asset")]
        passed = all(r.passed for r in results)
        failed = [r.gate_id for r in results if not r.passed]
        record = {
            "passed": passed,
            "results": [
                {"gate_id": r.gate_id, "layer": r.layer, "passed": r.passed, "detail": r.detail}
                for r in results
            ],
        }
        return {
            "gate_results": list(state.get("gate_results") or []) + [record],
            "gate_failures": int(state.get("gate_failures", 0)) + (0 if passed else 1),
            "events": note(state, node_name, {"passed": passed, "failed": failed}),
        }

    def gate(state: dict) -> dict:
        return _gate_eval(state, "gate")

    def post_gate(state: dict) -> dict:
        return _gate_eval(state, "post_gate")

    def execute_node(state: dict) -> dict:
        result = ctx.runner.submit(state)
        # 结构化回传的真实指标回填到候选，供 post_gate / 修复后重走门禁使用
        cands = list(state.get("candidates") or [])
        if cands:
            cand = dict(cands[-1])
            cand["meta"] = {**cand.get("meta", {}), **(result["exec_result"].get("metrics") or {})}
            cands[-1] = cand
        result["candidates"] = cands
        er = result["exec_result"]
        detail = dict(er.get("detail") or {})
        if cands:
            detail["case_id"] = cands[-1].get("case_id")
        result["exec_result"] = {**er, "detail": detail}
        result["events"] = note(state, "execute", {"status": er["status"], "failure_class": er["failure_class"]})
        return result

    def classify(state: dict) -> dict:
        fc = state["exec_result"]["status"]
        return {"failure_class": fc, "events": note(state, "classify", {"failure_class": fc})}

    def repair(state: dict) -> dict:
        fixed, t = ctx.gateway.call(
            "repair_diagnose",
            {
                "candidate": state["candidates"][-1],
                "exec_result": state["exec_result"],
                "failure_class": state["failure_class"],
            },
        )
        tokens = state["tokens"] + t
        exceeded = bool(state.get("budget_exceeded")) or tokens > state["budget"]
        return {
            "candidates": list(state.get("candidates")) + [fixed],
            "repair_round": int(state.get("repair_round", 0)) + 1,
            "tokens": tokens,
            "budget_exceeded": exceeded,
            "events": note(state, "repair", {"round": int(state.get("repair_round", 0)) + 1, "tokens": t}),
        }

    def accept(state: dict) -> dict:
        return {"status": "ACCEPTED", "events": note(state, "accept", {})}

    def escalate(state: dict) -> dict:
        reason = _escalate_reason(state)
        return {
            "status": "WAIT_HUMAN",
            "reason": reason,
            "events": note(state, "escalate", {"reason": reason}),
        }

    g = StateGraph(MachineState)
    for name, fn in [
        ("fetch", fetch),
        ("route_explore", route_explore),
        ("explore", explore),
        ("plan", plan),
        ("generate", generate),
        ("gate", gate),
        ("post_gate", post_gate),
        ("execute", execute_node),
        ("classify", classify),
        ("repair", repair),
        ("accept", accept),
        ("escalate", escalate),
    ]:
        g.add_node(name, fn)

    g.add_edge(START, "fetch")
    g.add_edge("fetch", "route_explore")
    g.add_conditional_edges("route_explore", _route_explore, ["explore", "plan"])
    g.add_edge("explore", "plan")
    g.add_edge("plan", "generate")
    g.add_conditional_edges("generate", _route_budget, ["gate", "escalate"])
    g.add_conditional_edges("gate", _route_gate, ["execute", "generate", "escalate"])
    g.add_edge("execute", "classify")
    g.add_conditional_edges("classify", _route_classify, ["accept", "post_gate", "repair", "escalate", "gate"])
    g.add_conditional_edges("post_gate", _route_post_gate, ["accept", "generate", "escalate"])
    g.add_edge("repair", "gate")
    g.add_edge("accept", END)
    g.add_edge("escalate", END)
    return g.compile()


def run(task: dict, ctx: Ctx | None = None) -> dict:
    """受控执行一次任务（幂等入口：重复调用会重新执行，人审断点用 resume）。"""
    ctx = ctx or Ctx()
    graph = build_graph(ctx)
    initial = {
        "task_id": task["id"],
        "task_type": task["type"],
        "priority": task.get("priority", (task.get("input") or {}).get("priority", "P1")),
        "input": task.get("input", {}),
        "idempotency_key": task.get("idempotency_key", ""),
    }
    state = dict(graph.invoke(initial))
    task["state"] = state
    task["status"] = state.get("status", "UNKNOWN")
    task["reason"] = state.get("reason", "")
    store.save_task(task)
    return task


def resume(task: dict, decision: str, idempotency_key: str, ctx: Ctx | None = None) -> tuple[dict, bool]:
    """人工断点恢复（§5.1）：decision ∈ retry|accept|close；同 idempotency_key 幂等不重放。"""
    if decision not in ("retry", "accept", "close"):
        raise ValueError("BAD_DECISION")
    if idempotency_key in task.get("resume_keys", []):
        return task, False
    if task.get("status") != "WAIT_HUMAN":
        raise ValueError("NOT_WAITING_HUMAN")

    ctx = ctx or Ctx()
    task.setdefault("resume_keys", []).append(idempotency_key)
    task["human_decision"] = decision
    ctx.audit(task["id"], "human.decision", {"decision": decision, "idempotency_key": idempotency_key})

    if decision in ("accept", "close"):
        task["status"] = "ACCEPTED" if decision == "accept" else "CLOSED"
        state = dict(task.get("state") or {})
        state["status"] = task["status"]
        state["human_decision"] = decision
        task["state"] = state
    else:  # retry：计数保留，重新进入受控执行
        graph = build_graph(ctx)
        prev = dict(task.get("state") or {})
        prev.update(
            {
                "task_id": task["id"],
                "task_type": task["type"],
                "input": task.get("input", {}),
                "exec_seq": list(task.get("input", {}).get("mock_exec_sequence") or ["pass"]),
                "failure_class": "",
                "reason": "",
                "status": "RUNNING",
                "human_decision": "retry",
            }
        )
        state = dict(graph.invoke(prev))
        task["state"] = state
        task["status"] = state.get("status", "UNKNOWN")
        task["reason"] = state.get("reason", "")
    store.save_task(task)
    return task, True
