"""规则模板生成器（零模型调用）：§13 超限降级 / §3 确定性逻辑，用例与脚本分离，支持自定义代码与本地源码加载。"""
from __future__ import annotations

import re

from .static_analysis import analyze_source

_SAFE = re.compile(r"[^A-Za-z0-9_]+")


def _case(state: dict, suffix: str, title: str, steps: list, expected: str) -> dict:
    return {
        "id": f"TC-{state.get('task_id', 'T')}-001",
        "title": title,
        "precondition": "环境可用，前置数据由用例通过真实 API 自建",
        "steps": steps,
        "expected": expected,
        "priority": state.get("priority", "P1"),
        "source": f"rules:{suffix}",
    }


def _resolve_ut_sources(inp: dict) -> dict:
    sources = dict(inp.get("target_source") or {})
    if not sources and inp.get("local_file_path"):
        from .local_workspace import read_python_file
        root = inp.get("local_project_root") or inp.get("project_dir") or ""
        rel = inp.get("local_file_path")
        loaded = read_python_file(root, rel)
        sources[loaded["filename"]] = loaded["code"]
    return sources


def generate_ut(state: dict) -> dict:
    inp = state.get("input") or {}
    sources = _resolve_ut_sources(inp)
    if not sources:
        raise ValueError("RULE_GEN_UT_MISSING_SOURCE")
    first_name, first_code = next(iter(sources.items()))
    module = first_name[:-3] if first_name.endswith(".py") else first_name
    analysis = analyze_source(first_code, first_name)
    func = inp.get("target_function") or (analysis["functions"][0]["name"] if analysis["functions"] else None)
    if not func:
        raise ValueError("RULE_GEN_UT_NO_FUNCTION")
    sample = inp.get("target_case") or {}
    args = sample.get("args")
    expected = sample.get("expected")
    custom_code = inp.get("custom_test_code")
    if custom_code and str(custom_code).strip():
        code = str(custom_code)
        expected_text = f"执行自定义测试脚本校验 {func}"
    elif args is None or expected is None:
        code = f"from {module} import {func}\n\ndef test_{func}_exists():\n    assert callable({func})\n"
        expected_text = f"{func} 可调用"
    else:
        arg_str = ", ".join(repr(a) for a in args)
        code = (
            f"from {module} import {func}\n\n"
            f"def test_{func}():\n"
            f"    assert {func}({arg_str}) == {expected!r}\n"
        )
        expected_text = f"{func}({arg_str}) == {expected!r}"
    case = _case(state, "ut", f"UT {func}", [f"调用 {func} 并校验返回值"], expected_text)
    return {
        "case_id": case["id"], "case": case, "framework": "pytest", "code": code, "version": 1,
        "allowed_scope": ["script"], "touched": ["script"],
        "meta": {"target_function": func, "testability": next(
            (f["testability"] for f in analysis["functions"] if f["name"] == func), "T1-纯函数")},
    }


def generate_api(state: dict) -> dict:
    inp = state.get("input") or {}
    contract = state.get("contract") or inp.get("contract")
    if not contract and inp.get("openapi_file"):
        from .local_workspace import load_openapi_file
        loaded = load_openapi_file(inp.get("local_project_root") or inp.get("project_dir") or "", inp.get("openapi_file"))
        contract = loaded.get("contract")
    if not contract:
        contract = {"operations": {}}
    ops = contract.get("operations") or {}
    key = inp.get("operation_key") or (next(iter(ops)) if ops else None)
    if not key:
        raise ValueError("RULE_GEN_API_NO_CONTRACT")
    op = ops[key]
    base = str(inp.get("api_base_url") or "")
    path = op["path"]
    if inp.get("custom_request"):
        req = dict(inp["custom_request"])
    else:
        req = {
            "method": op.get("method", "GET"),
            "url": path if path.startswith("http") else base.rstrip("/") + "/" + path.lstrip("/"),
            "headers": inp.get("headers") or {},
        }
    body = inp.get("request_body") or {}
    if body and "json" not in req:
        req["json"] = body
    if inp.get("custom_assertions"):
        assertions = list(inp["custom_assertions"])
        business_fields = [a["field"] for a in assertions if a.get("field") != "status_code" and a.get("field")]
    else:
        assertions = [{"field": "status_code", "op": "eq", "value": int(inp.get("expect_status", 200))}]
        expected_fields = dict(inp.get("expected_fields") or {})
        business_fields = []
        for f in (op.get("required") or op.get("response_fields") or [])[:5]:
            if f in expected_fields:
                assertions.append({"field": f"body.{f}", "op": "eq", "value": expected_fields[f]})
            else:
                assertions.append({"field": f"body.{f}", "op": "exists", "value": True})
            business_fields.append(f"body.{f}")
    case = _case(state, "api", f"API {key}", [f"{req['method']} {path}", "校验状态码与契约业务字段"],
                 "状态码符合预期且业务字段存在")
    lines = [f"def test_api():"]
    lines.append(f"    resp = client.request({req['method']!r}, {path!r}, json={body!r})")
    for f in business_fields:
        lines.append(f"    assert '{f}' in resp.json()")
    return {
        "case_id": case["id"], "case": case, "framework": "requests",
        "code": "\n".join(lines) + "\n", "version": 1,
        "allowed_scope": ["script"], "touched": ["script"],
        "request": req,
        "precondition": inp.get("precondition_requests") or [],
        "assertions": assertions,
        "contract": {"fields": op.get("response_fields") or [], "required": op.get("required") or []},
        "meta": {"contract_match": True, "self_contained": True, "business_fields": business_fields},
    }


def generate_ui(state: dict) -> dict:
    inp = state.get("input") or {}
    snap = inp.get("snapshot") or {}
    nodes = [n for n in (snap.get("nodes") or []) if n.get("visible", True)]
    if not nodes and not inp.get("ui_steps"):
        raise ValueError("RULE_GEN_UI_NO_SNAPSHOT")
    steps = inp.get("ui_steps") or [
        {"action": "click", "locator": n["selector"], "role": n.get("role", ""), "name": n.get("name", "")}
        for n in nodes[:3] if n.get("selector")
    ]
    custom_code = inp.get("custom_test_code")
    if custom_code and str(custom_code).strip():
        lines = str(custom_code).splitlines()
    else:
        lines = ["async def test_ui(page):"]
        for s in steps:
            act = s.get("action", "click")
            loc = s["locator"]
            if act == "fill":
                lines.append(f"    await page.fill({loc!r}, 'test')")
            else:
                lines.append(f"    await page.click({loc!r})")
    case = _case(state, "ui", "UI 核心链路", [f"{s.get('action','click')} {s['locator']}" for s in steps],
                 "所有定位器均来自可访问性快照且可见")
    return {
        "case_id": case["id"], "case": case, "framework": "playwright",
        "code": "\n".join(lines) + "\n", "version": 1,
        "allowed_scope": ["script"], "touched": ["script"],
        "steps": steps,
        "meta": {
            "snapshot_locs": [n.get("selector") for n in nodes if n.get("selector")],
            "locators": [s["locator"] for s in steps],
            "self_heal": False,
            "self_heal_confidence": 0.0,
        },
    }


def generate_ai(state: dict) -> dict:
    inp = state.get("input") or {}
    eval_kind = inp.get("eval_kind") or "agent"
    case = _case(
        state,
        "ai",
        f"AI 评测 {eval_kind}",
        [f"执行 {eval_kind} 确定性评测并校验可证伪断言"],
        "评测结果满足三层断言与安全基线",
    )
    code = inp.get("custom_test_code") or (
        "from app.ai_eval import evaluate_agent_trajectory\n\n"
        "def test_ai_eval(result):\n"
        f"    # eval_kind={eval_kind}\n"
        "    assert result['passed'] is True and result['score'] >= 0.8\n"
    )
    assertions = inp.get("custom_assertions") or [{"op": "eq", "expr": f"eval_kind == '{eval_kind}'", "expected": True}]
    return {
        "case_id": case["id"],
        "case": case,
        "framework": "ai-eval",
        "code": code,
        "version": 1,
        "allowed_scope": ["script"],
        "touched": ["script"],
        "meta": {
            "eval_kind": eval_kind,
            "assertions": assertions,
            "facts": [{"id": "F-001", "statement": inp.get("requirement") or f"执行 {eval_kind} 评测"}],
            "open_questions": [],
        },
    }


def generate(state: dict):
    return {"ut": generate_ut, "api": generate_api, "ui": generate_ui, "ai": generate_ai}[state.get("task_type", "api")](state)
