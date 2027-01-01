"""阶段1–3 真实闭环单测：UT / API / UI + 探索 / 治理 / CI 影响分析。"""
import itertools
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from fastapi.testclient import TestClient

from app import baseline, contract, explore, governance, impact, self_heal, state_machine, static_analysis
from app.adapters.api import HttpApiAdapter
from app.main import app
from app.runner import SerialQueue

_seq = itertools.count(1)
client = TestClient(app)


def _id(prefix="RQ-REAL"):
    return f"{prefix}-{next(_seq):03d}"


# ---------- UT 真实闭环（四层门禁接真实指标） ----------

def test_ut_real_closed_loop_zero_model():
    tid = _id()
    task = {
        "id": tid, "type": "ut", "priority": "P1", "status": "CREATED", "resume_keys": [],
        "input": {
            "requirement_clear": True, "deps_modeled": True,
            "execution_mode": "real", "generation_mode": "rules",
            "target_source": {"calc.py": "def add(a, b):\n    if a > 0:\n        return a + b\n    return b\n"},
            "target_function": "add",
            "target_case": {"args": [2, 3], "expected": 5},
        },
    }
    state_machine.run(task)
    st = task["state"]
    m = st["exec_result"]["metrics"]
    assert task["status"] == "ACCEPTED"
    assert st["tokens"] == 0                      # 规则模板降级：零模型调用
    assert m["build_ok"] is True
    assert m["passed"] is True
    assert m["flaky_runs"] == 0
    assert m["coverage_delta"] > 0
    assert m["mutation_kill_rate"] >= 0.5
    assert st["gate_results"][-1]["passed"] is True


def test_ut_real_bad_assertion_caught_and_escalated():
    tid = _id()
    task = {
        "id": tid, "type": "ut", "priority": "P1", "status": "CREATED", "resume_keys": [],
        "input": {
            "requirement_clear": True, "deps_modeled": True,
            "execution_mode": "real", "generation_mode": "rules",
            "target_source": {"calc.py": "def add(a, b):\n    return a + b\n"},
            "target_function": "add",
            "target_case": {"args": [2, 3], "expected": 99},
            "flaky_checks": 2,
        },
    }
    state_machine.run(task)
    assert task["status"] == "WAIT_HUMAN"
    assert task["state"]["reason"] == "repair_limit"   # 错误断言不因自愈掩盖
    assert task["state"]["exec_result"]["status"] == "code_error"


# ---------- API 真实闭环（本地真实 HTTP 服务） ----------

class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path == "/setup":
            self.send_response(201)
            self.end_headers()
            self.wfile.write(b'{"id":"created"}')
        else:
            self.send_response(404)
            self.end_headers()

    def do_GET(self):
        if self.path == "/items":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"code":0,"items":[1,2]}')
        elif self.path == "/unknown":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"code":0,"items":[1],"unexpected":true}')
        elif self.path == "/broken-precondition":
            self.send_response(500)
            self.end_headers()
        else:
            self.send_response(404)
            self.end_headers()


def _http_server():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


def test_api_real_closed_loop():
    srv, base = _http_server()
    try:
        tid = _id()
        spec = {
            "paths": {
                "/items": {"get": {"responses": {"200": {"content": {"application/json": {
                    "schema": {"properties": {"code": {"type": "integer"}, "items": {"type": "array"}},
                               "required": ["code", "items"]}
                }}}}}}
            }
        }
        task = {
            "id": tid, "type": "api", "priority": "P1", "status": "CREATED", "resume_keys": [],
            "input": {
                "requirement_clear": True, "deps_modeled": True,
                "execution_mode": "real", "generation_mode": "rules",
                "api_base_url": base,
                "contract": contract.load_openapi(spec),
                "operation_key": "GET /items",
                "precondition_requests": [{"method": "POST", "url": "/setup"}],
                "expected_fields": {"code": 0},
            },
        }
        state_machine.run(task)
        st = task["state"]
        assert task["status"] == "ACCEPTED"
        assert st["tokens"] == 0
        assert st["exec_result"]["status"] == "pass"
        assert st["exec_result"]["metrics"]["self_contained"] is True
        assert "body.code" in st["exec_result"]["metrics"]["business_fields"]
    finally:
        srv.shutdown()


def test_api_failure_classification_isolated():
    srv, base = _http_server()
    try:
        queue = SerialQueue()
        state = {"task_id": _id(), "task_type": "api", "priority": "P1",
                 "input": {"api_base_url": base, "execution_mode": "real"}}
        contract_doc = {"fields": ["code", "items"], "required": ["code", "items"]}

        bad_pre = {"request": {"method": "GET", "url": "/items"},
                   "precondition": [{"method": "GET", "url": "/broken-precondition"}],
                   "assertions": [], "contract": contract_doc}
        assert queue.submit({**state, "candidates": [bad_pre]})["exec_result"]["failure_class"] == "precondition_error"

        unknown = {"request": {"method": "GET", "url": "/unknown"}, "assertions": [], "contract": contract_doc}
        assert queue.submit({**state, "candidates": [unknown]})["exec_result"]["failure_class"] == "contract_unknown"

        bad_assert = {"request": {"method": "GET", "url": "/items"},
                      "assertions": [{"field": "body.code", "op": "eq", "value": 99}],
                      "contract": contract_doc}
        assert queue.submit({**state, "candidates": [bad_assert]})["exec_result"]["failure_class"] == "code_error"

        unreachable = {"request": {"method": "GET", "url": "http://127.0.0.1:1/nope"},
                       "assertions": [], "contract": contract_doc}
        assert queue.submit({**state, "candidates": [unreachable]})["exec_result"]["failure_class"] == "env_error"
    finally:
        srv.shutdown()


# ---------- UI 快照分级自愈（§5.6） ----------

def _ui_snapshot():
    return {"nodes": [
        {"selector": "#login-btn", "role": "button", "name": "登录按钮", "visible": True},
        {"selector": "#user-input", "role": "textbox", "name": "用户名", "visible": True},
    ]}


def test_ui_auto_self_heal_and_revalidate():
    tid = _id()
    cand = {
        "case_id": f"TC-{tid}-001",
        "case": {"id": f"TC-{tid}-001", "title": "登录", "precondition": "页面打开",
                 "steps": ["click"], "expected": "可见", "priority": "P1", "source": "rules"},
        "framework": "playwright", "code": "# no fixed sleep", "version": 1,
        "allowed_scope": ["script"], "touched": ["script"],
        "steps": [{"action": "click", "locator": "#login-bnt", "role": "button", "name": "登录按钮"}],
        "meta": {"snapshot_locs": ["#login-btn"], "locators": ["#login-bnt"],
                 "self_heal": False, "self_heal_confidence": 0.0},
    }
    task = {
        "id": tid, "type": "ui", "priority": "P1", "status": "CREATED", "resume_keys": [],
        "input": {"requirement_clear": True, "deps_modeled": True,
                  "execution_mode": "real", "snapshot": _ui_snapshot(), "candidate": cand},
    }
    # 通过注入候选的 MockModel 进入真实 UI 执行器
    from app.llm import MockModel
    from app.state_machine import Ctx
    state_machine.run(task, ctx=Ctx(gateway=MockModel(behavior={"generate": cand})))
    st = task["state"]
    assert task["status"] == "ACCEPTED"
    assert st["repair_round"] == 0
    heals = self_heal.list_heals(tid)
    assert len(heals) >= 1
    assert heals[0]["original_locator"] == "#login-bnt"
    assert heals[0]["new_locator"] == "#login-btn"
    assert heals[0]["confidence"] >= 0.85
    heal_id = heals[0]["id"]
    assert self_heal.rollback(heal_id)["rolled_back"] is True


def test_ui_p0_self_heal_requires_human():
    tid = _id()
    cand = {
        "case_id": f"TC-{tid}-001",
        "case": {"id": f"TC-{tid}-001", "title": "登录", "precondition": "页面打开",
                 "steps": ["click"], "expected": "可见", "priority": "P0", "source": "rules"},
        "framework": "playwright", "code": "# ok", "version": 1,
        "allowed_scope": ["script"], "touched": ["script"],
        "steps": [{"action": "click", "locator": "#login-bnt", "role": "button", "name": "登录按钮"}],
        "meta": {"snapshot_locs": ["#login-btn"], "locators": ["#login-bnt"],
                 "self_heal": False, "self_heal_confidence": 0.0},
    }
    task = {
        "id": tid, "type": "ui", "priority": "P0", "status": "CREATED", "resume_keys": [],
        "input": {"requirement_clear": True, "deps_modeled": True,
                  "execution_mode": "real", "snapshot": _ui_snapshot()},
    }
    from app.llm import MockModel
    from app.state_machine import Ctx
    state_machine.run(task, ctx=Ctx(gateway=MockModel(behavior={"generate": cand})))
    assert task["status"] == "WAIT_HUMAN"
    assert task["state"]["reason"] == "self_heal_human_confirm"


# ---------- 探索（§4.4） ----------

def test_explore_ui_anomalies_enter_review_queue():
    asset = explore.explore_ui({"nodes": [
        {"id": "S1", "selector": "#a"}, {"id": "S2", "selector": "#b"}, {"id": "S3", "selector": "#c"}
    ], "edges": [{"from": "S1", "to": "S2", "action": "next"}, {"from": "S9", "to": "S1", "action": "bad"}]}, "S1")
    ok, problems = explore.validate_explore_asset(asset)
    assert ok is False
    assert any("悬空边" in p for p in problems)
    assert any("不连通" in p for p in problems)
    assert len(explore.list_defect_candidates("待核实")) >= 2


def test_explore_api_traffic_cluster_and_unknown_fields():
    traffic = [
        {"method": "GET", "path": "/orders/1", "request": {"trace": "t1"}, "response": {"id": "o1", "trace": "o1", "extra": 1}},
        {"method": "GET", "path": "/orders/2", "request": {"trace": "t2"}, "response": {"id": "o1", "trace": "o1"}},
    ]
    asset = explore.explore_api(traffic)
    op = asset["content"]["operations"]["GET /orders/{}"]
    assert op["response_fields"] == ["id", "trace"]
    assert op["unknown_fields"] == ["extra"]
    assert {"from": "id", "to": "trace", "relation": "value_equality"} in asset["content"]["dependencies"]
    ok, problems = explore.validate_explore_asset(asset)
    assert ok is True and not problems


# ---------- CI 影响分析（§4.3 / §7.1） ----------

def test_impact_three_branches():
    diff = "+++ b/calc.py\n@@ -1 +1 @@\n+def add(a,b):\n"
    bindings = {"TC-1": ["calc.py"], "TC-2": ["calc.py"], "TC-3": ["calc.py"], "TC-4": ["other.py"]}
    res = impact.analyze_impact(diff, bindings, intent_changed=["TC-2"], deprecated=["TC-3"])
    assert res["affected"] == ["TC-1", "TC-2", "TC-3"]
    assert res["actions"]["TC-1"]["action"] == "repair_loop"
    assert res["actions"]["TC-2"]["action"] == "update_case_version"
    assert res["actions"]["TC-3"]["action"] == "deprecate"


def test_webhook_ci_triggers_regression_tasks():
    diff = "+++ b/calc.py\n@@ -1 +1 @@\n+def add(a,b):\n"
    r = client.post("/webhook/ci", json={
        "event": "push", "ref": "abc123", "diff": diff,
        "case_bindings": {"TC-9": ["calc.py"]},
        "task_type": "ut", "execution_mode": "mock",
        "extra_input": {"requirement_clear": True, "deps_modeled": True},
    })
    assert r.status_code == 200
    body = r.json()
    assert body["impact"]["affected"] == ["TC-9"]
    assert len(body["regression_tasks"]) == 1
    assert body["regression_tasks"][0]["task_id"].startswith("CI-abc123-TC-9")


# ---------- 治理与基线复用（§3 / §5.6 / §13） ----------

def test_baseline_fingerprint_cross_root_and_reuse(tmp_path):
    import os
    a, b = tmp_path / "a", tmp_path / "b"
    a.mkdir(); b.mkdir()
    (a / "calc.py").write_text("def add(a,b): return a+b", encoding="utf-8")
    (b / "calc.py").write_text("def add(a,b): return a+b", encoding="utf-8")
    fp_a = baseline.fingerprint(a, ["calc.py"])
    fp_b = baseline.fingerprint(b, ["calc.py"])
    assert fp_a == fp_b
    idx = tmp_path / "baseline-index.json"
    assert baseline.decide_reuse(idx, fp_a) == "NEW"
    baseline.register_baseline(idx, fp_a, ["TC-1"], ["SC-1"])
    assert baseline.decide_reuse(idx, fp_b) == "REUSE"


def test_governance_flaky_regression_and_cost():
    recs = [
        {"case_id": "TC-1", "status": "pass"},
        {"case_id": "TC-1", "status": "code_error"},
        {"case_id": "TC-1", "status": "pass"},
        {"case_id": "TC-2", "status": "pass"},
    ]
    flaky = governance.detect_flaky(recs)
    assert len(flaky) == 1 and flaky[0]["action"] == "quarantine"
    cases = [
        {"id": "TC-1", "priority": "P0"},
        {"id": "TC-2", "priority": "P2", "sources": ["calc.py"]},
        {"id": "TC-3", "priority": "P2", "sources": ["other.py"]},
        {"id": "TC-4", "priority": "P3", "status": "deprecated"},
    ]
    assert governance.default_regression_set(cases, {"calc.py"}) == ["TC-1", "TC-2"]
    assert governance.dormant_cases(cases, {"TC-2": 1}) == ["TC-3", "TC-4"]
    assert governance.cost_summary(recs, [{"type": "ut", "state": {"tokens": 100}}])["total_tokens"] == 100
