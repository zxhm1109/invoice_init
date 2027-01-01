"""平台 API 单测（§7.1）。"""
import itertools

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
_seq = itertools.count(1)


def _new_id():
    return f"RQ-API-{next(_seq):03d}"


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True
    assert r.json()["stage"] == "1-3"


def test_create_and_get_task():
    tid = _new_id()
    r = client.post(
        "/tasks",
        json={
            "id": tid,
            "type": "api",
            "source": "unit",
            "priority": "P0",
            "input": {"requirement_clear": True, "deps_modeled": True},
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["task_id"] == tid
    assert body["status"] == "ACCEPTED"
    assert body["explore_mode"] == "skip"

    g = client.get(f"/tasks/{tid}")
    assert g.status_code == 200
    assert g.json()["status"] == "ACCEPTED"
    assert g.json()["state"]["failure_class"] == "pass"


def test_create_task_auto_id_and_duplicate_409():
    r = client.post("/tasks", json={"type": "ut", "input": {}})
    assert r.status_code == 200
    tid = r.json()["task_id"]
    dup = client.post("/tasks", json={"id": tid, "type": "ut"})
    assert dup.status_code == 409


def test_invalid_type_422():
    r = client.post("/tasks", json={"type": "e2e", "input": {}})
    assert r.status_code == 422


def test_missing_task_404():
    assert client.get("/tasks/NOT-EXIST").status_code == 404
    assert client.get("/tasks/..%2Fescape").status_code == 404


def test_resume_flow_and_idempotency():
    tid = _new_id()
    r = client.post(
        "/tasks",
        json={"id": tid, "type": "api", "input": {"mock_exec_sequence": ["env_error"]}},
    )
    assert r.json()["status"] == "WAIT_HUMAN"

    ok = client.post(
        f"/tasks/{tid}/resume",
        json={"decision": "accept", "idempotency_key": "k-1"},
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "ACCEPTED"
    assert ok.json()["idempotent"] is False

    replay = client.post(
        f"/tasks/{tid}/resume",
        json={"decision": "accept", "idempotency_key": "k-1"},
    )
    assert replay.status_code == 200
    assert replay.json()["idempotent"] is True  # 同票不重放


def test_resume_when_not_waiting_409():
    tid = _new_id()
    client.post("/tasks", json={"id": tid, "type": "api", "input": {}})
    r = client.post(
        f"/tasks/{tid}/resume",
        json={"decision": "retry", "idempotency_key": "k"},
    )
    assert r.status_code == 409


def test_explore_route_endpoint():
    assert client.post("/explore", json={"requirement_clear": True, "deps_modeled": True}).json()["mode"] == "skip"
    assert client.post("/explore", json={"requirement_clear": True, "deps_modeled": False}).json()["mode"] == "local"
    full = client.post("/explore", json={"requirement_clear": False, "deps_modeled": False}).json()
    assert full["mode"] == "full"
    assert full["status"] == "pending"
    # 纯 OpenAPI 探索（traffic 为空列表）不得出现 deps 未赋值异常
    oa = client.post(
        "/explore",
        json={
            "task_type": "api",
            "requirement_clear": False,
            "deps_modeled": False,
            "openapi": {
                "paths": {
                    "/items": {
                        "get": {
                            "responses": {
                                "200": {
                                    "schema": {
                                        "type": "object",
                                        "required": ["ok"],
                                        "properties": {"ok": {"type": "boolean"}, "total": {"type": "integer"}},
                                    }
                                }
                            }
                        }
                    }
                }
            },
        },
    )
    assert oa.status_code == 200
    body = oa.json()
    assert body["structure_valid"] is True
    assert "GET /items" in body["asset"]["content"]["operations"]


def test_assets_endpoints():
    tid = _new_id()
    client.post(
        "/tasks",
        json={
            "id": tid,
            "type": "api",
            "input": {"requirement_clear": True, "deps_modeled": True},
        },
    )
    cases = client.get("/assets/cases").json()["items"]
    assert any(c.get("id", "").startswith(f"TC-{tid}") for c in cases)

    scripts = client.get("/assets/scripts").json()["items"]
    assert any(s.get("case_id", "").startswith(f"TC-{tid}") for s in scripts)
    assert all("last_gate_result" in s for s in scripts)

    assert client.get("/assets/bogus").status_code == 404


def test_webhook_ci_registers_event():
    r = client.post("/webhook/ci", json={"event": "push", "ref": "abc123"})
    assert r.status_code == 200
    assert r.json()["accepted"] is True
