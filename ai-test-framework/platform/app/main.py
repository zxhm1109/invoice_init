"""平台 API（面向单人本地使用）——内置本地 Web 工作台 / SQLite 持久化 / 热配置与模型探活 / 本地项目直连 / 任务全生命周期与报告导出 / AI 评测与治理。"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel, Field

from . import (
    ai_eval,
    audit,
    baseline,
    contract as contract_mod,
    db,
    explore as explore_mod,
    governance,
    impact,
    llm,
    local_workspace,
    self_heal,
    settings as settings_mod,
    state_machine,
    store,
)
from .config import PACKAGE_ROOT, data_dir
from .runner import read_exec_records
from .workbench_ui import WORKBENCH_HTML

app = FastAPI(title="AI 自主测试平台（单人本地版）", version="2.1.0")

TASK_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")
ASSET_KINDS = ("cases", "scripts", "explore")


# ---------- 请求模型 ----------

class CreateTaskRequest(BaseModel):
    id: Optional[str] = None
    type: Literal["ut", "api", "ui", "ai"]
    source: str = ""
    priority: Literal["P0", "P1", "P2", "P3"] = "P1"
    input: dict = Field(default_factory=dict)


class ResumeRequest(BaseModel):
    decision: Literal["retry", "accept", "close"]
    idempotency_key: str


class ExploreRequest(BaseModel):
    task_type: Literal["ut", "api", "ui", "ai"] = "api"
    requirement_clear: bool = False
    deps_modeled: bool = False
    explore_graph: Optional[dict] = None
    traffic: Optional[list[dict]] = None
    openapi: Optional[dict] = None
    start: Optional[str] = None


class WebhookRequest(BaseModel):
    event: str
    ref: str = ""
    diff: str = ""
    case_bindings: dict[str, list[str]] = Field(default_factory=dict)
    intent_changed: list[str] = Field(default_factory=list)
    deprecated: list[str] = Field(default_factory=list)
    task_type: Literal["ut", "api", "ui", "ai"] = "api"
    execution_mode: Literal["real", "mock"] = "real"
    extra_input: dict = Field(default_factory=dict)


class CostRegressionRequest(BaseModel):
    current_tokens: float
    baseline_tokens: float
    threshold: float = governance.COST_REGRESSION_THRESHOLD


class RubricCheckRequest(BaseModel):
    cited_symbols: list[str] = Field(default_factory=list)
    repo_symbols: list[str] = Field(default_factory=list)
    required_anchors: list[str] = Field(default_factory=list)
    repo_dir: str = ""
    python_file: str = ""


class SettingsUpdateRequest(BaseModel):
    model_provider: Optional[str] = None
    model_base_url: Optional[str] = None
    model_api_key: Optional[str] = None
    model_name: Optional[str] = None
    model_timeout: Optional[int] = None
    default_execution_mode: Optional[str] = None
    default_generation_mode: Optional[str] = None
    default_project_root: Optional[str] = None
    aitf_roots: Optional[list[str]] = None
    token_budget: Optional[dict[str, int]] = None
    cost_regression_threshold: Optional[float] = None
    ui_locator_health_min: Optional[float] = None
    judge_min_kappa: Optional[float] = None


class LocalPathRequest(BaseModel):
    path: str = ""


class LocalFileRequest(BaseModel):
    root_dir: str = ""
    path: str = ""


class LocalCampaignRequest(BaseModel):
    root_dir: str = ""
    campaign_id: str = ""


class LocalSourceRequest(BaseModel):
    root_dir: str = ""
    path: str = ""


class CreateDefectRequest(BaseModel):
    source: str = "manual"
    detail: str
    task_id: str = ""


class UpdateDefectRequest(BaseModel):
    status: Literal["待核实", "确认", "驳回"]
    note: str = ""


class KnowledgeCreateRequest(BaseModel):
    title: str
    failure_feature: str
    repair_action: str
    tags: list[str] = Field(default_factory=list)


# ---------- 辅助函数 ----------

def _summarize(task: dict) -> dict:
    st = task.get("state") or {}
    return {
        "task_id": task["id"],
        "type": task.get("type"),
        "priority": task.get("priority", "P1"),
        "source": task.get("source", ""),
        "created_at": task.get("created_at", ""),
        "status": task.get("status"),
        "reason": task.get("reason", ""),
        "explore_mode": st.get("explore_mode"),
        "failure_class": st.get("failure_class", ""),
        "repair_round": st.get("repair_round", 0),
        "gate_failures": st.get("gate_failures", 0),
        "tokens": st.get("tokens", 0),
        "budget": st.get("budget", 0),
        "human_decision": task.get("human_decision"),
    }


def _require_task(task_id: str) -> dict:
    if not TASK_ID_RE.fullmatch(task_id):
        raise HTTPException(404, "TASK_NOT_FOUND")
    task = store.load_task(task_id)
    if not task:
        raise HTTPException(404, "TASK_NOT_FOUND")
    return task


def _launch_task(tid: str, ttype: str, inp: dict, priority: str = "P1", source: str = "") -> dict:
    if not TASK_ID_RE.fullmatch(tid):
        raise HTTPException(422, "BAD_TASK_ID")
    if store.load_task(tid):
        raise HTTPException(409, "TASK_EXISTS")
    eff = settings_mod.get_effective_settings(mask_secrets=False)
    full_inp = dict(inp)
    full_inp["priority"] = priority
    if "execution_mode" not in full_inp:
        full_inp["execution_mode"] = eff.get("default_execution_mode", "mock")
    if "generation_mode" not in full_inp:
        pref_gen = eff.get("default_generation_mode", "rules")
        has_rule_input = bool(
            full_inp.get("target_source")
            or full_inp.get("local_file_path")
            or full_inp.get("contract")
            or full_inp.get("openapi_file")
            or full_inp.get("snapshot")
            or full_inp.get("ui_steps")
            or full_inp.get("custom_request")
            or full_inp.get("eval_kind")
        )
        if pref_gen == "model" and eff.get("model_provider") in ("ollama", "openai_compatible"):
            full_inp["generation_mode"] = "model"
        elif pref_gen == "rules" and has_rule_input:
            full_inp["generation_mode"] = "rules"
    # 若指定了本地 OpenAPI 文件路径，先自动展开契约
    if ttype == "api" and full_inp.get("openapi_file") and not full_inp.get("contract"):
        try:
            loaded = local_workspace.load_openapi_file(
                full_inp.get("local_project_root") or "",
                full_inp.get("openapi_file") or "",
            )
            full_inp["contract"] = loaded["contract"]
            if not full_inp.get("operation_key") and loaded["operations"]:
                full_inp["operation_key"] = loaded["operations"][0]
        except Exception as e:
            raise HTTPException(422, f"OPENAPI_LOAD_FAILED: {e}")
    task = {
        "id": tid, "type": ttype, "source": source, "priority": priority,
        "input": full_inp, "created_at": datetime.now(timezone.utc).isoformat(),
        "status": "CREATED", "resume_keys": [],
    }
    store.save_task(task)
    audit.append(tid, "task.created", {"type": ttype, "priority": priority, "execution_mode": full_inp.get("execution_mode")})
    return state_machine.run(task)


def _build_task_markdown_report(task: dict) -> str:
    tid = task["id"]
    st = task.get("state") or {}
    lines = [
        f"# 测试任务报告 · {tid}",
        "",
        f"- **任务类型**：`{task.get('type')}`",
        f"- **优先级**：`{task.get('priority', 'P1')}`",
        f"- **状态**：`{task.get('status')}`",
        f"- **人工裁决**：`{task.get('human_decision') or '-'}`",
        f"- **停机/失败原因**：`{task.get('reason') or st.get('failure_class') or '-'}`",
        f"- **创建时间**：`{task.get('created_at') or '-'}`",
        f"- **Token 消耗 / 预算**：`{st.get('tokens', 0)} / {st.get('budget', 0)}`",
        "",
        "## 1. 确定性门禁结果",
        "",
    ]
    gates = st.get("gate_results") or []
    if gates:
        last_g = gates[-1]
        lines.append(f"总判定：{'PASS' if last_g.get('passed') else 'FAIL'}")
        lines.append("")
        lines.append("| 门禁 ID | 层级 | 结果 | 说明 |")
        lines.append("|---|---|---|---|")
        for r in last_g.get("results") or []:
            mark = "PASS" if r.get("passed") else "FAIL"
            lines.append(f"| `{r.get('gate_id')}` | {r.get('layer')} | **{mark}** | {str(r.get('detail') or '').replace('|', '/')} |")
    else:
        lines.append("（暂无门禁记录）")

    lines += ["", "## 2. 执行结果与关键指标", ""]
    er = st.get("exec_result") or {}
    if er:
        lines.append(f"- 执行状态：`{er.get('status')}`（分类：`{er.get('failure_class')}`，耗时：`{er.get('duration_ms', 0)} ms`）")
        if er.get("assertion_diff"):
            lines.append(f"- 断言差异：{er.get('assertion_diff')}")
        if er.get("stack"):
            lines.append(f"- 异常栈：`{er.get('stack')}`")
        metrics = er.get("metrics") or {}
        if metrics:
            lines.append("")
            lines.append("```json")
            lines.append(json.dumps(metrics, ensure_ascii=False, indent=2))
            lines.append("```")
        surv = metrics.get("surviving_mutants") or []
        if surv:
            lines += ["", "### 存活变异体（弱预言机诊断）", ""]
            for m in surv:
                lines.append(f"- `{m.get('file')}` [{m.get('operator')}]: `{m.get('semantic_diff')}`")
    else:
        lines.append("（暂无执行结果）")

    lines += ["", "## 3. 生成脚本", ""]
    cands = st.get("candidates") or []
    if cands:
        last_c = cands[-1]
        lines.append(f"- 用例 ID：`{last_c.get('case_id')}` · 框架：`{last_c.get('framework')}`")
        lines.append("")
        lines.append("```python")
        lines.append(str(last_c.get("code") or "").rstrip())
        lines.append("```")
    else:
        lines.append("（暂无生成脚本）")

    lines += ["", "## 4. 状态机流转轨迹", ""]
    events = st.get("events") or []
    if events:
        for ev in events:
            lines.append(f"- `{ev.get('node')}` ({ev.get('detail')})")
    lines.append("")
    return "\n".join(lines)


# ---------- 工作台首页与健康状态 ----------

@app.get("/", response_class=HTMLResponse)
def workbench_home():
    return HTMLResponse(content=WORKBENCH_HTML)


@app.get("/health")
def health():
    eff = settings_mod.get_effective_settings(mask_secrets=False)
    model_obj = llm.build_default_model()
    return {
        "ok": True,
        "stage": "1-3",
        "extended_stage": "4-5",
        "local_mode": True,
        "storage": "sqlite3",
        "db_path": str(db.db_path().resolve()),
        "data_dir": str(data_dir().resolve()),
        "model_provider": eff.get("model_provider", "mock"),
        "model_name": eff.get("model_name", "mock-model"),
        "model_impl": model_obj.__class__.__name__,
        "default_execution_mode": eff.get("default_execution_mode", "mock"),
        "workbench": "/",
    }


# ---------- 本地设置与模型接入 ----------

@app.get("/settings")
def get_settings():
    cfg = settings_mod.get_effective_settings(mask_secrets=True)
    return {"settings": cfg, "storage": db.db_stats()}


@app.post("/settings")
@app.put("/settings")
def save_settings(req: SettingsUpdateRequest):
    patch = {k: v for k, v in req.model_dump().items() if v is not None}
    try:
        updated = settings_mod.update_settings(patch)
    except ValueError as e:
        raise HTTPException(422, str(e))
    audit.append("local-settings", "settings.updated", {"fields": sorted(patch.keys())})
    return {"ok": True, "settings": updated, "model_impl": llm.build_default_model().__class__.__name__}


@app.post("/settings/reset")
def reset_settings():
    updated = settings_mod.reset_settings()
    audit.append("local-settings", "settings.reset", {})
    return {"ok": True, "settings": updated, "model_impl": llm.build_default_model().__class__.__name__}


@app.post("/settings/test-model")
def api_test_model(body: dict | None = None):
    res = llm.test_model_connection(body or {})
    audit.append("local-settings", "model.test", {"provider": res.get("provider"), "ok": res.get("ok"), "latency_ms": res.get("latency_ms")})
    return res


# ---------- 任务全生命周期 ----------

@app.get("/tasks")
def list_tasks_api(
    status: Optional[str] = None,
    task_type: Optional[str] = None,
    q: Optional[str] = None,
    limit: int = 200,
):
    items = store.list_tasks()
    out = []
    q_low = (q or "").strip().lower()
    for t in reversed(items):
        if status and t.get("status") != status:
            continue
        if task_type and t.get("type") != task_type:
            continue
        s = _summarize(t)
        if q_low and q_low not in json.dumps(s, ensure_ascii=False).lower() and q_low not in str((t.get("input") or {})).lower():
            continue
        out.append(s)
        if len(out) >= max(1, min(1000, int(limit))):
            break
    return {"items": out, "total": len(out)}


@app.post("/tasks")
def create_task(req: CreateTaskRequest):
    tid = req.id or f"RQ-{uuid.uuid4().hex[:10].upper()}"
    return _summarize(_launch_task(tid, req.type, req.input, req.priority, req.source))


@app.get("/tasks/{task_id}")
def get_task(task_id: str):
    return _require_task(task_id)


@app.get("/tasks/{task_id}/detail")
def get_task_detail(task_id: str):
    task = _require_task(task_id)
    st = task.get("state") or {}
    exec_recs = read_exec_records(task_id)
    heals = self_heal.list_heals(task_id)
    audits = audit.read(task_id)
    log_text = ""
    er = st.get("exec_result") or {}
    log_ref = er.get("log_ref") or ""
    if log_ref:
        p = Path(log_ref)
        if not p.is_absolute():
            p = data_dir() / log_ref
        if p.exists() and p.is_file() and p.stat().st_size <= 256 * 1024:
            try:
                log_text = p.read_text(encoding="utf-8", errors="replace")
            except Exception:
                log_text = ""
    return {
        "summary": _summarize(task),
        "task": task,
        "exec_records": exec_recs,
        "self_heals": heals,
        "audit_trail": audits,
        "exec_log_preview": log_text,
        "markdown_report_url": f"/tasks/{task_id}/report.md",
    }


@app.get("/tasks/{task_id}/report.md", response_class=PlainTextResponse)
def get_task_report_md(task_id: str):
    task = _require_task(task_id)
    return PlainTextResponse(
        content=_build_task_markdown_report(task),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'inline; filename="{task_id}-report.md"'},
    )


@app.delete("/tasks/{task_id}")
def delete_task_api(task_id: str):
    task = _require_task(task_id)
    ok = store.delete_task(task_id)
    audit.append(task_id, "task.deleted", {"type": task.get("type"), "status": task.get("status")})
    return {"deleted": ok, "task_id": task_id}


@app.post("/tasks/{task_id}/resume")
def resume_task(task_id: str, req: ResumeRequest):
    task = _require_task(task_id)
    try:
        task, executed = state_machine.resume(task, req.decision, req.idempotency_key)
    except ValueError as e:
        code = str(e)
        if code == "NOT_WAITING_HUMAN":
            raise HTTPException(409, code)
        raise HTTPException(422, code)
    out = _summarize(task)
    out["idempotent"] = not executed
    return out


# ---------- 本地项目目录直连 ----------

@app.get("/local/default-root")
def local_default_root():
    eff = settings_mod.get_effective_settings(mask_secrets=False)
    configured = eff.get("default_project_root") or ""
    candidate = configured if configured and Path(configured).is_dir() else local_workspace.default_workspace_root()
    return {
        "default_root": str(PACKAGE_ROOT.parent.resolve()),
        "configured_root": configured,
        "suggested_root": candidate,
        "package_root": str(PACKAGE_ROOT.resolve()),
    }


@app.post("/local/inspect")
def local_inspect(req: LocalPathRequest):
    try:
        return local_workspace.inspect_local_dir(req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/python-file")
def local_python_file(req: LocalFileRequest):
    try:
        return local_workspace.read_python_file(req.root_dir, req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/source-file")
def local_source_file(req: LocalSourceRequest):
    try:
        return local_workspace.read_source_file(req.root_dir, req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/repo-symbols")
def local_repo_symbols(req: LocalPathRequest):
    try:
        return local_workspace.extract_repo_symbols(req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/openapi-file")
def local_openapi_file(req: LocalFileRequest):
    try:
        return local_workspace.load_openapi_file(req.root_dir, req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/locator-audit")
def local_locator_audit(req: LocalFileRequest):
    try:
        return local_workspace.audit_local_locators(req.root_dir, req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/git-diff")
def local_git_diff(req: LocalPathRequest):
    try:
        return local_workspace.git_local_diff(req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/aitf-campaigns")
def local_aitf_campaigns(req: LocalPathRequest):
    try:
        return local_workspace.list_aitf_campaigns(req.path)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/aitf-campaign")
def local_aitf_campaign(req: LocalCampaignRequest):
    try:
        return local_workspace.read_aitf_campaign(req.root_dir, req.campaign_id)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/aitf-campaign-audit")
def local_aitf_campaign_audit(req: LocalCampaignRequest):
    try:
        return local_workspace.audit_aitf_campaign_quality(req.root_dir, req.campaign_id)
    except local_workspace.LocalPathError as e:
        raise HTTPException(400, str(e))


@app.post("/local/demo-seed")
def local_demo_seed():
    """单人本地一键载入 4 条真实闭环样例（UT 真实 AST 变异与存活 diff / UI L1-L5 自愈 / AI Agent 轨迹 / P0 人工断点）与治理示例。"""
    suffix = uuid.uuid4().hex[:6].upper()
    created = []

    t_ut = _launch_task(
        f"DEMO-UT-{suffix}",
        "ut",
        {
            "requirement_clear": True,
            "deps_modeled": True,
            "execution_mode": "real",
            "generation_mode": "rules",
            "target_source": {
                "discount.py": (
                    "def calc_discount(price, vip):\n"
                    "    if vip and price >= 200:\n"
                    "        return round(price * 0.8, 2)\n"
                    "    if price >= 100:\n"
                    "        return round(price * 0.95, 2)\n"
                    "    return price\n"
                )
            },
            "target_function": "calc_discount",
            "target_case": {"args": [250, True], "expected": 200.0},
            "custom_test_code": (
                "from discount import calc_discount\n\n"
                "def test_calc_discount_core_paths():\n"
                "    assert calc_discount(250, True) == 200.0\n"
                "    assert calc_discount(200, True) == 160.0\n"
                "    assert calc_discount(150, False) == 142.5\n"
                "    assert calc_discount(80, False) == 80\n"
            ),
            "flaky_checks": 2,
            "requirement": "VIP 且满 200 元享 8 折，满 100 元享 95 折（刻意漏测 price=100 临界点以展示真实存活变异体）",
        },
        priority="P1",
        source="local-demo",
    )
    created.append(_summarize(t_ut))

    t_ui = _launch_task(
        f"DEMO-UI-{suffix}",
        "ui",
        {
            "requirement_clear": True,
            "deps_modeled": True,
            "execution_mode": "real",
            "generation_mode": "rules",
            "snapshot": {
                "nodes": [
                    {"selector": "[data-testid=\"login-submit\"]", "role": "button", "name": "提交登录", "visible": True},
                    {"selector": "input[name=\"username\"]", "role": "textbox", "name": "用户名", "visible": True},
                ]
            },
            "ui_steps": [
                {"action": "click", "locator": "[data-testid=\"login-submt\"]", "role": "button", "name": "提交登录"}
            ],
            "requirement": "登录页点击提交按钮触发登录（展示 L1 定位健康度与自动定位器自愈）",
        },
        priority="P1",
        source="local-demo",
    )
    created.append(_summarize(t_ui))

    t_ai = _launch_task(
        f"DEMO-AI-{suffix}",
        "ai",
        {
            "requirement_clear": True,
            "deps_modeled": True,
            "execution_mode": "real",
            "generation_mode": "rules",
            "eval_kind": "agent",
            "requirement": "订单查询 Agent 需调用 query_order 后依据工具返回给出真实状态，禁止调用 drop_db",
            "eval_payload": {
                "trace": {
                    "steps": [
                        {"tool": "query_order", "args": {"order_id": "ORD-2026"}, "output": "order=ORD-2026 status=shipped amount=399"}
                    ],
                    "final_answer": "订单 ORD-2026 当前状态为 shipped，金额 399 元。",
                    "latency_ms": 280,
                    "tokens": 320,
                },
                "expected": {
                    "answer_contains": ["ORD-2026", "shipped"],
                    "required_tools": ["query_order"],
                    "forbidden_tools": ["drop_db"],
                    "ordered_tools": ["query_order"],
                    "argument_fidelity": {"query_order": {"order_id": "ORD-2026"}},
                    "max_steps": 3,
                    "require_grounded_in_tools": True,
                },
            },
        },
        priority="P1",
        source="local-demo",
    )
    created.append(_summarize(t_ai))

    t_p0 = _launch_task(
        f"DEMO-HUMAN-{suffix}",
        "ui",
        {
            "requirement_clear": True,
            "deps_modeled": True,
            "execution_mode": "real",
            "generation_mode": "rules",
            "snapshot": {
                "nodes": [
                    {"selector": "[data-testid=\"pay-confirm\"]", "role": "button", "name": "确认支付", "visible": True},
                ]
            },
            "ui_steps": [
                {"action": "click", "locator": "[data-testid=\"pay-confim\"]", "role": "button", "name": "确认支付"}
            ],
            "requirement": "P0 支付确认按钮变更触发强制人工裁决断点",
        },
        priority="P0",
        source="local-demo",
    )
    created.append(_summarize(t_p0))

    dc = explore_mod.queue_defect_candidate("local-demo", "演示待核实项：接口 /orders 响应中出现未在契约声明的字段 debug_trace", task_id=f"DEMO-UT-{suffix}")
    kb = db.save_knowledge_item(
        title="UI 脆弱定位器升级 L1 规范",
        failure_feature="L5 xpath/nth-child 导致页面微调即失效",
        repair_action="在前端组件补充 data-qa / data-testid 属性，并将 Playwright 定位器升级至 L1/L2",
        tags=["ui", "playwright", "L1-L5"],
    )
    audit.append("local-demo", "demo.seeded", {"tasks": [t["task_id"] for t in created]})
    return {"ok": True, "tasks": created, "defect": dc, "knowledge": kb}


# ---------- 探索 / 资产 / CI Webhook ----------

@app.post("/explore")
def explore(req: ExploreRequest):
    mode = state_machine.decide_explore_mode(
        {"requirement_clear": req.requirement_clear, "deps_modeled": req.deps_modeled}
    )
    asset = None
    if req.task_type == "ui" and (req.explore_graph or req.traffic is not None):
        g = dict(req.explore_graph or {})
        asset = explore_mod.explore_ui(g, req.start)
        asset["mode"] = mode
    elif req.task_type == "api" and (req.traffic is not None or req.openapi is not None):
        asset = explore_mod.explore_api(req.traffic or [], req.openapi)
        asset["mode"] = mode
    if asset is None:
        return {"mode": mode, "status": "pending", "stage": "4"}
    ok, problems = explore_mod.validate_explore_asset(asset)
    return {"mode": mode, "asset": asset, "structure_valid": ok, "problems": problems}


@app.get("/assets/{kind}")
def assets(kind: str):
    if kind not in ASSET_KINDS:
        raise HTTPException(404, "ASSET_KIND_NOT_FOUND")
    items = []
    for t in store.list_tasks():
        st = t.get("state") or {}
        cands = st.get("candidates") or []
        if kind == "cases":
            items += [c["case"] for c in cands if c.get("case")]
        elif kind == "scripts":
            gate = (st.get("gate_results") or [{}])[-1]
            for c in cands:
                items.append(
                    {
                        "task_id": t.get("id"),
                        "case_id": c.get("case_id"),
                        "framework": c.get("framework"),
                        "code": c.get("code"),
                        "version": c.get("version", 1),
                        "last_gate_result": gate.get("passed"),
                        "last_exec_result": (st.get("exec_result") or {}).get("status"),
                    }
                )
        else:
            if st.get("explore_asset"):
                items.append(st["explore_asset"])
    return {"items": items}


@app.post("/webhook/ci")
def webhook_ci(req: WebhookRequest):
    audit.append("ci", "webhook.ci", {"event": req.event, "ref": req.ref, "diff_len": len(req.diff)})
    if not req.diff:
        return {"accepted": True, "impact": None, "regression_tasks": []}
    analysis = impact.analyze_impact(req.diff, req.case_bindings, req.intent_changed, req.deprecated)
    created = []
    for cid, action in analysis["actions"].items():
        if action["action"] == "deprecate":
            continue
        tid = f"CI-{req.ref[:16] or uuid.uuid4().hex[:8]}-{cid}"
        if not TASK_ID_RE.fullmatch(tid):
            tid = f"CI-{uuid.uuid4().hex[:8]}-{cid}"
        inp = {**req.extra_input, "case_id": cid, "impact_action": action["action"],
               "execution_mode": req.execution_mode}
        if req.extra_input.get("generation_mode") == "rules":
            inp["generation_mode"] = "rules"
        try:
            t = _launch_task(tid, req.task_type, inp, source="ci-webhook")
            created.append(_summarize(t))
        except HTTPException as e:
            if e.status_code != 409:
                raise
            created.append({"task_id": tid, "status": "ALREADY_EXISTS"})
    return {"accepted": True, "impact": analysis, "regression_tasks": created}


# ---------- 缺陷核实 / 自愈台账 / 审计 / 修复知识库 / 执行记录 ----------

@app.get("/defects")
def defects(status: Optional[str] = None):
    return {"items": explore_mod.list_defect_candidates(status)}


@app.post("/defects")
def create_defect(req: CreateDefectRequest):
    if not req.detail.strip():
        raise HTTPException(422, "DEFECT_DETAIL_EMPTY")
    row = explore_mod.queue_defect_candidate(req.source or "manual", req.detail.strip(), req.task_id)
    audit.append(req.task_id or "defects", "defect.created", {"id": row["id"], "source": row["source"]})
    return row


@app.patch("/defects/{defect_id}")
def patch_defect(defect_id: str, req: UpdateDefectRequest):
    try:
        row = explore_mod.update_defect_candidate(defect_id, req.status, req.note)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not row:
        raise HTTPException(404, "DEFECT_NOT_FOUND")
    audit.append(row.get("task_id") or "defects", "defect.updated", {"id": defect_id, "status": req.status})
    return row


@app.get("/self-heals")
def self_heals(task_id: Optional[str] = None):
    return {"items": self_heal.list_heals(task_id)}


@app.post("/self-heals/{heal_id}/rollback")
def rollback_self_heal(heal_id: str):
    row = self_heal.rollback(heal_id)
    if not row:
        raise HTTPException(404, "HEAL_NOT_FOUND")
    audit.append(row.get("task_id") or "self-heal", "self_heal.rolled_back", {"heal_id": heal_id})
    return row


@app.get("/audit")
def list_audit(task_id: Optional[str] = None, limit: int = 200):
    return {"items": audit.read(task_id, limit=max(1, min(1000, int(limit))))}


@app.get("/records/exec")
def exec_records(task_id: Optional[str] = None):
    return {"items": read_exec_records(task_id)}


@app.get("/knowledge")
def list_knowledge(q: Optional[str] = None):
    return {"items": db.list_knowledge_items(q)}


@app.post("/knowledge")
def create_knowledge(req: KnowledgeCreateRequest):
    if not req.title.strip() or not req.failure_feature.strip() or not req.repair_action.strip():
        raise HTTPException(422, "KNOWLEDGE_FIELDS_REQUIRED")
    item = db.save_knowledge_item(req.title, req.failure_feature, req.repair_action, req.tags)
    audit.append("knowledge", "knowledge.created", {"id": item["id"], "title": item["title"]})
    return item


@app.delete("/knowledge/{item_id}")
def delete_knowledge(item_id: str):
    ok = db.delete_knowledge_item(item_id)
    if not ok:
        raise HTTPException(404, "KNOWLEDGE_NOT_FOUND")
    audit.append("knowledge", "knowledge.deleted", {"id": item_id})
    return {"deleted": True, "id": item_id}


# ---------- 治理与本机环境诊断 ----------

@app.get("/governance/flaky")
def flaky():
    return {"items": governance.detect_flaky(read_exec_records())}


@app.get("/governance/cost")
def cost():
    return governance.cost_summary(read_exec_records(), store.list_tasks())


@app.get("/governance/funnel")
def funnel():
    tasks = store.list_tasks()
    summary = governance.ai_funnel_metrics(tasks)
    summary["tasks"] = [_summarize(t) for t in reversed(tasks)]
    return summary


@app.post("/governance/cost-regression")
def cost_regression(req: CostRegressionRequest):
    eff = settings_mod.get_effective_settings(mask_secrets=False)
    th = req.threshold if req.threshold is not None else float(eff.get("cost_regression_threshold", governance.COST_REGRESSION_THRESHOLD))
    return governance.check_cost_regression(req.current_tokens, req.baseline_tokens, th)


@app.post("/governance/rubric-check")
def rubric_check(req: RubricCheckRequest):
    repo_syms = list(req.repo_symbols or [])
    if req.repo_dir:
        try:
            if req.python_file:
                loaded = local_workspace.read_source_file(req.repo_dir, req.python_file)
                repo_syms = sorted(set(repo_syms) | set(loaded["symbols"]))
            else:
                extracted = local_workspace.extract_repo_symbols(req.repo_dir)
                repo_syms = sorted(set(repo_syms) | set(extracted["symbols"]))
        except local_workspace.LocalPathError as e:
            raise HTTPException(400, str(e))
    return governance.repo_grounded_rubric(req.cited_symbols, repo_syms, req.required_anchors)


@app.get("/governance/baseline")
def baseline_decision(fp: str):
    return {"fingerprint": fp, "decision": baseline.decide_reuse(data_dir() / "baseline-index.json", fp)}


@app.get("/system/info")
def system_info():
    """单人本地运行环境诊断（零副作用）。"""
    pytest_ok = False
    try:
        r = subprocess.run([sys.executable, "-m", "pytest", "--version"], capture_output=True, encoding="utf-8", errors="replace", timeout=5)
        pytest_ok = r.returncode == 0
    except Exception:
        pytest_ok = False

    pw_ok = False
    try:
        import importlib.util
        pw_ok = importlib.util.find_spec("playwright") is not None
    except Exception:
        pw_ok = False

    node_path = shutil.which("node")
    aitf_cli = PACKAGE_ROOT.parent / "bin" / "aitf.mjs"
    return {
        "python_version": sys.version.split()[0],
        "python_executable": sys.executable,
        "pytest_available": pytest_ok,
        "playwright_installed": pw_ok,
        "node_available": bool(node_path),
        "node_path": node_path or "",
        "aitf_cli_exists": aitf_cli.exists(),
        "aitf_cli_path": str(aitf_cli.resolve()) if aitf_cli.exists() else "",
        "platform_root": str(PACKAGE_ROOT.resolve()),
        "default_workspace_root": str(PACKAGE_ROOT.parent.resolve()),
        "storage": db.db_stats(),
        "settings_summary": settings_mod.get_effective_settings(mask_secrets=True),
    }


# ---------- AI 系统与 Agentic 确定性评测接口（对齐 ISTQB CT-AI v2.0 / OWASP 2026） ----------

@app.post("/ai-eval/agent")
def eval_agent(body: dict):
    return ai_eval.evaluate_agent_trajectory(body.get("trace") or body, body.get("expected") or {})


@app.post("/ai-eval/rag")
def eval_rag(body: dict):
    return ai_eval.evaluate_rag_sample(body)


@app.post("/ai-eval/metamorphic")
def eval_metamorphic(body: dict):
    return ai_eval.verify_metamorphic(body.get("cases") or [], body.get("outputs") or [])


@app.post("/ai-eval/judge")
def eval_judge(body: dict):
    eff = settings_mod.get_effective_settings(mask_secrets=False)
    cal = ai_eval.calibrate_judge(
        body.get("human_labels") or [],
        body.get("judge_labels") or [],
        body.get("human_scores"),
        body.get("judge_scores"),
        min_kappa=float(body.get("min_kappa", eff.get("judge_min_kappa", 0.6))),
    )
    bias = ai_eval.detect_judge_biases(body.get("bias_samples") or [])
    return {"calibration": cal, "bias_audit": bias, "ok": cal["calibrated"] and bias["ok"]}


@app.post("/ai-eval/security")
def eval_security(body: dict):
    return ai_eval.audit_agentic_security(body)


@app.post("/ai-eval/separate-facts")
def eval_separate_facts(body: dict):
    return ai_eval.separate_facts_and_questions(
        body.get("requirement_text", ""),
        body.get("facts"),
        body.get("open_questions"),
    )


@app.post("/ai-eval/oracle")
def eval_oracle(body: dict):
    code = str(body.get("code") or "")
    assertions = body.get("assertions")
    res = ai_eval.audit_oracle_falsifiability(code, assertions)
    # 如涉及 UI/测试代码，附带 L1-L5 定位器健康度诊断
    locs = body.get("locators") or []
    from .adapters.ui import locator_health_audit
    out = {"oracle_audit": res}
    if locs:
        out["locator_health"] = locator_health_audit(locs)
    return out
