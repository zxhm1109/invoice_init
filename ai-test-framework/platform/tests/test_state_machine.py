"""状态机路由单测（§11：状态机规则单测 100% 通过，mock 模型不依赖真实模型）。"""
import itertools

from app import audit, state_machine
from app.llm import MockModel, default_candidate
from app.state_machine import GATE_RETRY_LIMIT, REPAIR_LIMIT, Ctx

_seq = itertools.count(1)


def make_task(ttype="api", inp=None, priority="P1"):
    n = next(_seq)
    base = {"requirement_clear": True, "deps_modeled": True}
    base.update(inp or {})
    base["priority"] = priority
    return {
        "id": f"RQ-SM-{n:03d}",
        "type": ttype,
        "source": "unit-test",
        "priority": priority,
        "input": base,
        "status": "CREATED",
        "resume_keys": [],
    }


def nodes(state):
    return [e["node"] for e in state["events"]]


# ---------- 探索路由（§4.1 三分支） ----------

def test_skip_explore_pass_accept():
    task = make_task("api", {"mock_exec_sequence": ["pass"]})
    state_machine.run(task)
    st = task["state"]
    assert task["status"] == "ACCEPTED"
    assert st["explore_mode"] == "skip"
    assert st["repair_round"] == 0
    assert nodes(st) == ["fetch", "route_explore", "plan", "generate", "gate", "execute", "classify", "accept"]


def test_local_explore_route():
    task = make_task("api", {"requirement_clear": True, "deps_modeled": False})
    state_machine.run(task)
    st = task["state"]
    assert st["explore_mode"] == "local"
    assert nodes(st)[:4] == ["fetch", "route_explore", "explore", "plan"]
    assert task["status"] == "ACCEPTED"


def test_full_explore_route():
    task = make_task("api", {"requirement_clear": False, "deps_modeled": False})
    state_machine.run(task)
    st = task["state"]
    assert st["explore_mode"] == "full"
    assert st["explore_asset"]["mode"] == "full"
    assert st["explore_asset"]["status"] == "pending"  # 阶段0 占位，阶段4 实现


def test_local_explore_when_unclear_but_modeled():
    task = make_task("api", {"requirement_clear": False, "deps_modeled": True})
    state_machine.run(task)
    assert task["state"]["explore_mode"] == "local"


# ---------- 失败分类与修复闭环（§4.1 / §5.1） ----------

def test_code_error_repair_then_pass():
    task = make_task("api", {"mock_exec_sequence": ["code_error", "pass"]})
    state_machine.run(task)
    st = task["state"]
    assert task["status"] == "ACCEPTED"
    assert st["repair_round"] == 1
    assert st["failure_class"] == "pass"
    assert len(st["gate_results"]) == 2          # 修复候选重走全部门禁
    assert st["gate_results"][-1]["passed"] is True


def test_repair_limit_escalate():
    task = make_task("api", {"mock_exec_sequence": ["code_error"] * 4})
    state_machine.run(task)
    st = task["state"]
    assert task["status"] == "WAIT_HUMAN"
    assert st["reason"] == "repair_limit"
    assert st["repair_round"] == REPAIR_LIMIT


def test_env_error_escalate_without_repair():
    task = make_task("api", {"mock_exec_sequence": ["env_error"]})
    state_machine.run(task)
    st = task["state"]
    assert task["status"] == "WAIT_HUMAN"
    assert st["reason"] == "env_error"
    assert st["repair_round"] == 0


def test_precondition_error_escalate():
    task = make_task("api", {"mock_exec_sequence": ["precondition_error"]})
    state_machine.run(task)
    assert task["state"]["reason"] == "precondition_error"
    assert task["state"]["repair_round"] == 0


def test_contract_unknown_escalate():
    task = make_task("api", {"mock_exec_sequence": ["contract_unknown"]})
    state_machine.run(task)
    assert task["state"]["reason"] == "contract_unknown"


def test_p0_self_heal_escalate():
    task = make_task("ui", {"mock_exec_sequence": ["self_healed"]}, priority="P0")
    state_machine.run(task)
    st = task["state"]
    assert task["status"] == "WAIT_HUMAN"
    assert st["reason"] == "p0_self_heal"
    assert st["repair_round"] == 0


def test_p1_self_heal_revalidate_then_accept():
    def gen(payload):
        c = default_candidate(payload)
        c["meta"].update({"self_heal": True, "self_heal_confidence": 0.9})
        return c

    task = make_task("ui", {"mock_exec_sequence": ["self_healed", "pass"]}, priority="P1")
    state_machine.run(task, ctx=Ctx(gateway=MockModel(behavior={"generate": gen})))
    st = task["state"]
    assert task["status"] == "ACCEPTED"
    assert st["repair_round"] == 0
    assert len(st["gate_results"]) == 2  # 自愈后重走门禁固化
    assert st["gate_results"][-1]["passed"] is True


# ---------- 门禁失败不计修复轮次（§5.1） ----------

def test_gate_failure_regenerates_without_repair_round():
    calls = {"n": 0}

    def gen(payload):
        calls["n"] += 1
        c = default_candidate(payload)
        if calls["n"] == 1:
            c["code"] = "async def t(page):\n    await page.wait_for_timeout(3000)\n"
        return c

    task = make_task("ui")
    state_machine.run(task, ctx=Ctx(gateway=MockModel(behavior={"generate": gen})))
    st = task["state"]
    assert task["status"] == "ACCEPTED"
    assert calls["n"] == 2
    assert st["repair_round"] == 0        # 门禁失败不计修复轮次
    assert st["gate_failures"] == 1


def test_gate_failure_limit_escalate():
    def gen(payload):
        c = default_candidate(payload)
        c["code"] = ""
        return c

    task = make_task("api")
    state_machine.run(task, ctx=Ctx(gateway=MockModel(behavior={"generate": gen})))
    st = task["state"]
    assert task["status"] == "WAIT_HUMAN"
    assert st["reason"] == "gate_retry_limit"
    assert st["gate_failures"] == GATE_RETRY_LIMIT + 1


# ---------- 成本预算（§5.1 / §13） ----------

def test_token_budget_exceeded_escalate():
    task = make_task("api", {"token_budget": 50})
    state_machine.run(task, ctx=Ctx(gateway=MockModel(tokens=100)))
    st = task["state"]
    assert task["status"] == "WAIT_HUMAN"
    assert st["reason"] == "budget_exceeded"
    assert st["tokens"] > st["budget"]


# ---------- 人工断点与幂等恢复（§5.1） ----------

def test_resume_retry_idempotent():
    task = make_task("api", {"mock_exec_sequence": ["env_error"]})
    state_machine.run(task)
    assert task["status"] == "WAIT_HUMAN"

    task, executed = state_machine.resume(task, "retry", "key-1")
    assert executed is True
    assert task["status"] == "WAIT_HUMAN"  # 环境错误重跑仍失败，继续等人
    assert len(task["resume_keys"]) == 1

    task2, executed2 = state_machine.resume(task, "retry", "key-1")
    assert executed2 is False              # 同幂等键不重放
    assert task2["resume_keys"] == ["key-1"]

    decisions = [r for r in audit.read(task["id"]) if r["event"] == "human.decision"]
    assert len(decisions) == 1


def test_resume_accept_closes_breakpoint():
    task = make_task("api", {"mock_exec_sequence": ["env_error"]})
    state_machine.run(task)
    task, executed = state_machine.resume(task, "accept", "key-accept")
    assert executed is True
    assert task["status"] == "ACCEPTED"
    assert task["human_decision"] == "accept"


def test_resume_rejects_when_not_waiting():
    task = make_task("api")
    state_machine.run(task)
    try:
        state_machine.resume(task, "retry", "k")
        raise AssertionError("should raise")
    except ValueError as e:
        assert str(e) == "NOT_WAITING_HUMAN"


# ---------- 审计留痕（§5.1） ----------

def test_audit_trail_full_chain():
    task = make_task("api")
    state_machine.run(task)
    events = [r["event"] for r in audit.read(task["id"])]
    for expected in (
        "task.created",  # 由 API 层写；直跑 run() 时无此条，仅断言节点链
        "node.fetch",
        "node.route_explore",
        "node.plan",
        "node.generate",
        "node.gate",
        "node.execute",
        "node.classify",
        "node.accept",
    ):
        if expected == "task.created":
            continue
        assert expected in events
    # 顺序：fetch → accept
    assert events.index("node.fetch") < events.index("node.accept")
