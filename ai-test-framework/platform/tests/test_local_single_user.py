"""单人本地版专项测试：SQLite 持久化、热配置与脱敏安全、模型探活与 JSON 围栏剥离、本地项目直连安全边界、Web 工作台与报告导出。"""
from __future__ import annotations

import http.server
import json
import os
import socketserver
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config, db, llm, settings as settings_mod
from app.main import app

client = TestClient(app)


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    """为每个单人本地测试提供完全隔离的数据目录，结束后恢复环境变量与全局状态。"""
    data_dir = tmp_path / "local_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("PLATFORM_DATA_DIR", str(data_dir))
    # 清除可能影响本地模型设置的环境变量覆盖
    for k in ("AITF_LLM_PROVIDER", "AITF_LLM_BASE_URL", "AITF_LLM_API_KEY", "AITF_LLM_MODEL",
              "PLATFORM_MODEL_PROVIDER", "PLATFORM_MODEL_BASE_URL", "PLATFORM_MODEL_API_KEY", "PLATFORM_MODEL_NAME"):
        monkeypatch.delenv(k, raising=False)
    yield tmp_path
    # 清理设置还原至当前（或恢复后的）数据目录
    try:
        settings_mod.reset_settings()
    except Exception:
        pass


def test_sqlite_persistence_tasks_defects_knowledge_and_audit(isolated_env):
    # 1. 空库健康与诊断
    h = client.get("/health").json()
    assert h["ok"] is True
    assert h["local_mode"] is True
    assert h["storage"] == "sqlite3"
    assert Path(h["db_path"]).exists()

    # 2. 创建任务 -> SQLite 与详情/报告/筛选/删除全链路
    r = client.post(
        "/tasks",
        json={
            "id": "LOCAL-T-001",
            "type": "ut",
            "source": "local-test",
            "priority": "P1",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "target_source": {
                    "adder.py": "def add(a, b):\n    return a + b\n"
                },
                "target_function": "add",
                "target_case": {"args": [2, 3], "expected": 5},
                "flaky_checks": 2,
            },
        },
    )
    assert r.status_code == 200
    assert r.json()["status"] == "ACCEPTED"

    # 列表筛选
    lst = client.get("/tasks?status=ACCEPTED&task_type=ut&q=LOCAL-T-001").json()
    assert lst["total"] == 1
    assert lst["items"][0]["task_id"] == "LOCAL-T-001"

    # 详情与 Markdown 报告导出
    det = client.get("/tasks/LOCAL-T-001/detail").json()
    assert det["summary"]["task_id"] == "LOCAL-T-001"
    assert len(det["exec_records"]) >= 1
    assert len(det["audit_trail"]) >= 1

    rep = client.get("/tasks/LOCAL-T-001/report.md")
    assert rep.status_code == 200
    assert "测试任务报告 · LOCAL-T-001" in rep.text
    assert "ut_mutation" in rep.text

    # SQLite 中确实落库
    stats = db.db_stats()
    assert stats["counts"]["task"] >= 1
    assert stats["counts"]["exec_record"] >= 1
    assert stats["counts"]["audit_log"] >= 1

    # 3. 缺陷队列新增 -> 人工确认 -> 筛选
    d = client.post("/defects", json={"source": "manual", "detail": "接口响应缺少 trace_id 字段", "task_id": "LOCAL-T-001"})
    assert d.status_code == 200
    did = d.json()["id"]
    upd = client.patch(f"/defects/{did}", json={"status": "确认", "note": "复核确认为真实契约缺陷"})
    assert upd.status_code == 200
    assert upd.json()["status"] == "确认"
    assert len(client.get("/defects?status=确认").json()["items"]) == 1

    # 4. 本地修复知识库增查删
    kb = client.post("/knowledge", json={
        "title": "补齐临界值断言避免存活变异体",
        "failure_feature": "ROR:GtE->Gt 存活",
        "repair_action": "增加边界值相等用例",
        "tags": ["ut", "mutation"],
    })
    assert kb.status_code == 200
    kid = kb.json()["id"]
    assert len(client.get("/knowledge?q=变异体").json()["items"]) == 1
    assert client.delete(f"/knowledge/{kid}").json()["deleted"] is True

    # 5. 删除任务双端清理
    assert client.delete("/tasks/LOCAL-T-001").json()["deleted"] is True
    assert client.get("/tasks/LOCAL-T-001").status_code == 404


def test_settings_hot_reload_secret_masking_and_validation(isolated_env):
    # 更新配置，含真实格式 API Key
    r = client.post(
        "/settings",
        json={
            "model_provider": "openai_compatible",
            "model_base_url": "http://127.0.0.1:9999/v1",
            "model_api_key": "sk-secret-key-987654",
            "model_name": "deepseek-chat",
            "model_timeout": 20,
            "default_execution_mode": "real",
            "default_project_root": str(isolated_env),
            "token_budget": {"ut": 5000, "api": 12000, "ui": 25000, "ai": 18000},
            "cost_regression_threshold": 0.25,
            "ui_locator_health_min": 75.0,
            "judge_min_kappa": 0.7,
        },
    )
    assert r.status_code == 200
    cfg = r.json()["settings"]
    # 密钥严格脱敏，绝不返回明文
    assert cfg["model_api_key"] == ""
    assert cfg["has_api_key"] is True
    assert cfg["model_api_key_masked"] == "sk-***7654"
    assert cfg["token_budget"]["ut"] == 5000
    assert settings_mod.token_budget_for("ut") == 5000

    # GET /settings 同样不泄露明文
    g = client.get("/settings").json()
    assert g["settings"]["model_api_key"] == ""
    assert g["settings"]["model_api_key_masked"] == "sk-***7654"

    # 审计日志中绝不得出现明文 API Key
    aud = client.get("/audit").json()["items"]
    assert "sk-secret-key-987654" not in json.dumps(aud, ensure_ascii=False)

    # 参数合法性校验 422
    assert client.post("/settings", json={"model_provider": "invalid_llm"}).status_code == 422
    assert client.post("/settings", json={"model_base_url": "ftp://bad"}).status_code == 422
    assert client.post("/settings", json={"model_timeout": 999}).status_code == 422
    assert client.post("/settings", json={"token_budget": {"ut": 10}}).status_code == 422

    # 重置默认配置
    rst = client.post("/settings/reset").json()
    assert rst["ok"] is True
    assert rst["settings"]["model_provider"] == "mock"
    assert rst["settings"]["has_api_key"] is False
    assert rst["model_impl"] == "MockModel"


def test_openai_compatible_gateway_live_http_and_json_fence_stripping(isolated_env):
    captured_auth = []

    class _StubHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            _ = self.rfile.read(length)
            captured_auth.append(self.headers.get("Authorization", ""))
            payload = {
                "choices": [{"message": {"content": '```json\n{"ok": true, "summary": "stub-ok"}\n```'}}],
                "usage": {"total_tokens": 42},
            }
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = socketserver.TCPServer(("127.0.0.1", 0), _StubHandler)
    port = server.server_address[1]
    th = threading.Thread(target=server.serve_forever, daemon=True)
    th.start()
    try:
        base_url = f"http://127.0.0.1:{port}/v1"
        r = client.post(
            "/settings",
            json={
                "model_provider": "openai_compatible",
                "model_base_url": base_url,
                "model_api_key": "sk-local-stub-123456",
                "model_name": "local-stub-model",
            },
        )
        assert r.status_code == 200
        assert r.json()["model_impl"] == "OpenAICompatibleModel"

        # 探活实测
        tm = client.post("/settings/test-model", json={}).json()
        assert tm["ok"] is True
        assert tm["tokens"] == 42
        assert "stub-ok" in tm["reply_preview"]
        assert "sk-local-stub-123456" not in json.dumps(tm)
        assert captured_auth[-1] == "Bearer sk-local-stub-123456"

        # 模型网关直接调用并剥离 Markdown JSON 围栏
        model = llm.build_default_model()
        parsed, tok = model.complete("requirement_parse", {"text": "测试围栏剥离"})
        assert parsed == {"ok": True, "summary": "stub-ok"}
        assert tok == 42
    finally:
        server.shutdown()
        server.server_close()


def test_local_workspace_direct_connect_security_and_aitf_link(isolated_env):
    proj = isolated_env / "sample_proj"
    proj.mkdir()
    (proj / "math_ops.py").write_text(
        "def multiply(a, b):\n    if a > 0 and b > 0:\n        return a * b\n    return 0\n",
        encoding="utf-8",
    )
    (proj / "openapi.json").write_text(
        json.dumps({
            "openapi": "3.0.0",
            "paths": {
                "/ping": {
                    "get": {
                        "responses": {
                            "200": {
                                "content": {
                                    "application/json": {
                                        "schema": {
                                            "type": "object",
                                            "required": ["ok"],
                                            "properties": {"ok": {"type": "boolean"}, "env": {"type": "string"}},
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
        }),
        encoding="utf-8",
    )
    (proj / "login.html").write_text(
        '<button data-testid="login-submit">提交</button><div class="css-a1b2c3d4"></div>',
        encoding="utf-8",
    )
    # 构造同仓 AITF 轮次样例
    cdir = proj / "campaigns" / "RQ-LOCAL-001"
    (cdir / "1-plan" / "cases").mkdir(parents=True)
    (cdir / "3-report").mkdir(parents=True)
    (proj / "framework.config.json").write_text(json.dumps({"name": "sample", "version": 2}), encoding="utf-8")
    (cdir / "state.json").write_text(json.dumps({"id": "RQ-LOCAL-001", "title": "本地联动测试", "stage": "ARCHIVED", "contractVersion": 2}), encoding="utf-8")
    (cdir / "1-plan" / "cases" / "c1.json").write_text(json.dumps({"id": "C-1", "title": "冒烟", "status": "executable"}), encoding="utf-8")
    (cdir / "3-report" / "测试报告.md").write_text("# AITF 测试报告全文\n全部通过。", encoding="utf-8")

    # 1. 目录只读扫描
    ins = client.post("/local/inspect", json={"path": str(proj)})
    assert ins.status_code == 200
    info = ins.json()
    assert any(f["path"] == "math_ops.py" for f in info["python_files"])
    assert "openapi.json" in info["openapi_files"]
    assert "login.html" in info["ui_locator_files"]
    assert info["aitf_project"]["total_campaigns"] == 1

    # 2. 安全防线：路径穿越与敏感系统路径被阻断 400
    assert client.post("/local/python-file", json={"root_dir": str(proj), "path": "../secret.py"}).status_code == 400
    assert client.post("/local/inspect", json={"path": "C:\\Windows"}).status_code == 400
    assert client.post("/local/inspect", json={"path": "/etc"}).status_code == 400
    assert client.post("/local/aitf-campaign", json={"root_dir": str(proj), "campaign_id": "../bad"}).status_code == 400

    # 3. Python 文件静态分析 + 直接发起真实 UT + AST 变异任务
    pyf = client.post("/local/python-file", json={"root_dir": str(proj), "path": "math_ops.py"}).json()
    assert "multiply" in pyf["symbols"]
    ut_res = client.post(
        "/tasks",
        json={
            "id": "LOCAL-WS-UT-1",
            "type": "ut",
            "source": "local-workspace",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "local_project_root": str(proj),
                "local_file_path": "math_ops.py",
                "target_function": "multiply",
                "target_case": {"args": [3, 4], "expected": 12},
                "custom_test_code": (
                    "from math_ops import multiply\n\n"
                    "def test_mul():\n"
                    "    assert multiply(3, 4) == 12\n"
                    "    assert multiply(0, 5) == 0\n"
                    "    assert multiply(-2, 5) == 0\n"
                    "    assert multiply(3, -1) == 0\n"
                ),
                "flaky_checks": 2,
            },
        },
    ).json()
    assert ut_res["status"] == "ACCEPTED"
    ut_det = client.get("/tasks/LOCAL-WS-UT-1/detail").json()
    assert ut_det["task"]["state"]["exec_result"]["metrics"]["falsifiable_kills"] >= 1

    # 4. OpenAPI 解析 + 本地契约自动加载
    oa = client.post("/local/openapi-file", json={"root_dir": str(proj), "path": "openapi.json"}).json()
    assert "GET /ping" in oa["operations"]

    # 5. UI 定位器 L1-L5 审计
    la = client.post("/local/locator-audit", json={"root_dir": str(proj), "path": "login.html"}).json()
    assert la["extracted_count"] >= 1
    assert "health_index" in la["audit"]

    # 6. AITF 轮次只读联动
    camps = client.post("/local/aitf-campaigns", json={"path": str(proj)}).json()
    assert camps["total_campaigns"] == 1
    c_detail = client.post("/local/aitf-campaign", json={"root_dir": str(proj), "campaign_id": "RQ-LOCAL-001"}).json()
    assert "AITF 测试报告全文" in c_detail["report_md"]

    # 7. 代码真源接地核验直接读本地文件符号
    rub = client.post(
        "/governance/rubric-check",
        json={
            "repo_dir": str(proj),
            "python_file": "math_ops.py",
            "cited_symbols": ["multiply", "ghost_fn"],
            "required_anchors": ["multiply"],
        },
    ).json()
    assert rub["ok"] is False
    assert "ghost_fn" in rub["ungrounded_symbols"]


def test_workbench_ui_zero_cdn_and_demo_seed_human_resume(isolated_env):
    # 1. 内置单人本地工作台 HTML 且零外部 CDN
    page = client.get("/")
    assert page.status_code == 200
    html = page.text
    assert "单人本地工作台" in html
    assert "本地项目直连" in html
    assert "AI 评测与需求沙箱" in html
    assert "本地设置与模型接入" in html
    for cdn in ("unpkg.com", "cdn.jsdelivr.net", "cdnjs.cloudflare.com", "fonts.googleapis.com"):
        assert cdn not in html.lower()

    # 2. 一键生成 4 组本地演示闭环（UT ACCEPTED / UI ACCEPTED / AI ACCEPTED / P0 WAIT_HUMAN）
    seed = client.post("/local/demo-seed").json()
    assert seed["ok"] is True
    assert len(seed["tasks"]) == 4
    statuses = [t["status"] for t in seed["tasks"]]
    assert statuses == ["ACCEPTED", "ACCEPTED", "ACCEPTED", "WAIT_HUMAN"]

    # 3. 对 P0 WAIT_HUMAN 任务执行人工通过裁决，并校验幂等
    wait_tid = seed["tasks"][3]["task_id"]
    res = client.post(f"/tasks/{wait_tid}/resume", json={"decision": "accept", "idempotency_key": "human-ok-1"}).json()
    assert res["status"] == "ACCEPTED"
    assert res["idempotent"] is False
    replay = client.post(f"/tasks/{wait_tid}/resume", json={"decision": "accept", "idempotency_key": "human-ok-1"}).json()
    assert replay["idempotent"] is True

    # 4. AI 评测扩展接口与本机环境诊断
    ora = client.post("/ai-eval/oracle", json={"code": "def test_x():\n    assert True\n"}).json()
    assert ora["oracle_audit"]["ok"] is False
    sf = client.post("/ai-eval/separate-facts", json={"requirement_text": "支持登录，超时时间待确认。"}).json()
    assert len(sf["open_questions"]) >= 1
    info = client.get("/system/info").json()
    assert info["pytest_available"] is True
    assert info["storage"]["engine"] == "sqlite3"


def test_start_local_live_http_server_e2e(tmp_path):
    """真实启动 start_local.py 本机服务进程，通过真实 HTTP 请求验收工作台、演示闭环、报告导出与目录扫描，随后干净退出。"""
    import socket
    import subprocess
    import sys
    import time
    import urllib.request

    platform_dir = Path(__file__).resolve().parents[1]
    data_dir = tmp_path / "live_srv_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    proj_dir = tmp_path / "live_proj"
    proj_dir.mkdir(parents=True, exist_ok=True)
    (proj_dir / "greet.py").write_text("def hi(name):\n    return 'hi ' + name\n", encoding="utf-8")

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    proc = subprocess.Popen(
        [sys.executable, str(platform_dir / "start_local.py"), "--no-browser", "--port", str(port), "--data-dir", str(data_dir)],
        cwd=str(platform_dir.parent),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        encoding="utf-8",
        errors="replace",
    )
    try:
        base = f"http://127.0.0.1:{port}"
        ready = False
        for _ in range(40):
            try:
                with urllib.request.urlopen(base + "/health", timeout=2) as resp:
                    if resp.status == 200 and json.loads(resp.read().decode("utf-8")).get("ok"):
                        ready = True
                        break
            except Exception:
                time.sleep(0.25)
        assert ready, "start_local.py 未能在 10 秒内就绪"

        # 首页 HTML
        with urllib.request.urlopen(base + "/", timeout=5) as resp:
            assert resp.status == 200
            assert "单人本地工作台" in resp.read().decode("utf-8")

        # 真实 HTTP 触发 demo-seed
        req = urllib.request.Request(base + "/local/demo-seed", data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=60) as resp:
            seed = json.loads(resp.read().decode("utf-8"))
            assert seed["ok"] is True
            assert [t["status"] for t in seed["tasks"]] == ["ACCEPTED", "ACCEPTED", "ACCEPTED", "WAIT_HUMAN"]

        # 详情与 Markdown 报告导出
        ut_id = seed["tasks"][0]["task_id"]
        with urllib.request.urlopen(f"{base}/tasks/{ut_id}/detail", timeout=5) as resp:
            det = json.loads(resp.read().decode("utf-8"))
            assert det["summary"]["status"] == "ACCEPTED"
        with urllib.request.urlopen(f"{base}/tasks/{ut_id}/report.md", timeout=5) as resp:
            md = resp.read().decode("utf-8")
            assert resp.status == 200 and "存活变异体" in md

        # 真实 HTTP 扫描本地目录
        req2 = urllib.request.Request(
            base + "/local/inspect",
            data=json.dumps({"path": str(proj_dir)}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req2, timeout=5) as resp:
            ins = json.loads(resp.read().decode("utf-8"))
            assert any(f["path"] == "greet.py" for f in ins["python_files"])

        assert (data_dir / "aitf_local.db").exists()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


def test_recreate_task_same_id_does_not_hit_stale_exec_cache(isolated_env):
    """防回归：同 task_id 删后重建且修改输入时，不得命中 exec_cache 返回旧失败结果。"""
    tid = "RECREATE-AI-01"
    bad = client.post(
        "/tasks",
        json={
            "id": tid,
            "type": "ai",
            "input": {
                "requirement_clear": True, "deps_modeled": True, "execution_mode": "real", "generation_mode": "rules",
                "requirement": "RAG 评测防缓存脏命中验证",
                "eval_kind": "rag",
                "eval_payload": {
                    "contexts": ["规则A：允许。"],
                    "answer": "规则A：允许。",
                    "gold_facts": ["不存在的幻觉事实"],
                },
            },
        },
    ).json()
    assert bad["status"] == "WAIT_HUMAN"
    assert client.delete(f"/tasks/{tid}").status_code == 200

    good = client.post(
        "/tasks",
        json={
            "id": tid,
            "type": "ai",
            "input": {
                "requirement_clear": True, "deps_modeled": True, "execution_mode": "real", "generation_mode": "rules",
                "requirement": "RAG 评测防缓存脏命中验证",
                "eval_kind": "rag",
                "eval_payload": {
                    "contexts": ["合同编号格式为 NBHC-20260404-Y-001B。"],
                    "answer": "合同编号格式为 NBHC-20260404-Y-001B。",
                    "gold_facts": ["NBHC-20260404-Y-001B"],
                },
            },
        },
    ).json()
    assert good["status"] == "ACCEPTED"
    recs = client.get(f"/records/exec?task_id={tid}").json()["items"]
    assert len(recs) == 1
    assert recs[0]["replay"] is False
