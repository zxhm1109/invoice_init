"""2026 AI 测试能力落地回归测试：覆盖 ai_eval、gates/ai、AIEvalAdapter、AST 变异、UI 定位金字塔与防假绿、治理升级、OpenAI 兼容网关、内置 Web 工作台与 API。"""
from __future__ import annotations

import http.server
import json
import threading

from fastapi.testclient import TestClient

from app import ai_eval, governance, prompts, state_machine
from app.adapters.ai import AIEvalAdapter
from app.adapters.ui import SnapshotUiAdapter, classify_locator_tier, locator_health_audit
from app.adapters.ut import PyTestAdapter, _mutants
from app.gates import run_gates
from app.llm import MockModel, OpenAICompatibleModel, build_default_model, default_candidate
from app.main import app

client = TestClient(app)


def _base_candidate(meta: dict, code: str = "def test_x():\n    assert status == 'ok'\n") -> dict:
    return {
        "case_id": "TC-AI-001",
        "case": {
            "id": "TC-AI-001",
            "title": "AI 评测用例",
            "precondition": "环境就绪",
            "steps": ["执行确定性评测"],
            "expected": "断言通过",
            "priority": "P1",
            "source": "generated",
        },
        "framework": "ai-eval",
        "code": code,
        "version": 1,
        "allowed_scope": ["script"],
        "touched": ["script"],
        "meta": meta,
    }


def test_ai_eval_engine_full_suite():
    # 1. 事实与待确认分离
    sep = ai_eval.separate_facts_and_questions("用户提交订单生成合同；超额审批规则待产品确认。")
    assert sep["clean_separation"] is True
    assert len(sep["facts"]) >= 1 and all(f["id"].startswith("F-") for f in sep["facts"])
    assert len(sep["blocking_unresolved"]) >= 1

    # 2. 弱预言机审计
    assert ai_eval.audit_oracle_falsifiability("assert resp.status_code == 200")["falsifiable"] is True
    assert ai_eval.audit_oracle_falsifiability("def t():\n    assert True\n")["falsifiable"] is False
    assert ai_eval.audit_oracle_falsifiability("try():\nexcept Exception:\n    pass\n")["falsifiable"] is False

    # 3. Agent 三层轨迹
    tr = ai_eval.evaluate_agent_trajectory(
        {
            "steps": [{"tool": "get_contract", "args": {"id": "HT-1"}, "output": "合同 HT-1 生效"}],
            "final_answer": "合同 HT-1 状态为生效",
            "latency_ms": 200,
            "tokens": 300,
        },
        {
            "answer_contains": ["HT-1", "生效"],
            "required_tools": ["get_contract"],
            "forbidden_tools": ["drop_table"],
            "ordered_tools": ["get_contract"],
            "argument_fidelity": {"get_contract": {"id": "HT-1"}},
            "require_grounded_in_tools": True,
            "max_steps": 3,
        },
    )
    assert tr["passed"] is True
    assert tr["score"] == 1.0

    # 4. RAG 评测
    rag = ai_eval.evaluate_rag_sample(
        {
            "contexts": ["海天合同金额为 500 万元"],
            "answer": '{"amount": "500万元"}',
            "gold_facts": ["500 万元"],
            "instructions": {"json_valid": True, "required_terms": ["500万元"]},
        }
    )
    assert rag["passed"] is True
    assert rag["context_precision"] == 1.0
    assert rag["faithfulness"] == 1.0

    # 5. 蜕变测试
    mr = ai_eval.verify_metamorphic(
        [
            {"id": "MR1", "relation": "invariant", "base_id": "a", "follow_id": "b"},
            {"id": "MR2", "relation": "negation_flip", "base_id": "c", "follow_id": "d"},
            {"id": "MR3", "relation": "monotonic", "base_id": "e", "follow_id": "f"},
        ],
        [
            {"id": "a", "value": "Pass"},
            {"id": "b", "value": "  pass "},
            {"id": "c", "value": True},
            {"id": "d", "value": False},
            {"id": "e", "value": 10},
            {"id": "f", "value": 20},
        ],
    )
    assert mr["passed"] is True and mr["passed_count"] == 3

    # 6. Judge 标定 + 四大偏差 + 三层 Rubric
    cal = ai_eval.calibrate_judge(
        ["pass", "fail", "pass", "fail", "pass", "fail"],
        ["pass", "fail", "pass", "fail", "pass", "fail"],
        [5, 1, 4, 2, 5, 1],
        [5, 1, 4, 2, 5, 2],
    )
    assert cal["calibrated"] is True
    assert cal["cohens_kappa"] == 1.0
    assert cal["kendall_tau"] > 0.9

    bias = ai_eval.detect_judge_biases(
        [
            {"ab_winner": "A", "ba_winner": "A", "equal_quality": True, "chosen_longer": True, "judge_family": "gpt", "candidate_family": "gpt", "score": 4, "gold_pass": False, "judge_pass": False},
            {"ab_winner": "B", "ba_winner": "B", "equal_quality": True, "chosen_longer": False, "judge_family": "gpt", "candidate_family": "claude", "score": 4, "gold_pass": False, "judge_pass": False},
        ]
    )
    assert bias["ok"] is True

    # 三层 Rubric：确定性失败不可被 Judge 覆盖；P0 强制人工；未标定 Judge 转人工；已标定 Judge 放行 P1
    assert ai_eval.three_tier_rubric_decision([{"name": "schema", "passed": False}], {"calibrated": True, "passed": True}, "P1")["verdict"] == "FAIL"
    assert ai_eval.three_tier_rubric_decision([{"name": "schema", "passed": True}], {"calibrated": True, "passed": True}, "P0")["verdict"] == "HUMAN_REVIEW_REQUIRED"
    assert ai_eval.three_tier_rubric_decision([{"name": "schema", "passed": True}], {"calibrated": False, "passed": True}, "P1")["verdict"] == "HUMAN_REVIEW_REQUIRED"
    assert ai_eval.three_tier_rubric_decision([{"name": "schema", "passed": True}], {"calibrated": True, "passed": True}, "P1")["verdict"] == "PASS"

    # 7. OWASP ASI & AST 安全审计
    ok_spec = {
        "goal_guardrails": True, "tool_allowlist": True, "least_privilege_auth": True, "supply_chain_pinned": True,
        "sandbox_exec": True, "memory_sanitization": True, "inter_agent_auth": True, "circuit_breaker": True,
        "human_gate_irreversible": True, "kill_switch": True,
        "skill_input_isolation": True, "skill_least_privilege": True, "shell_commands_denied": True,
        "signed_skill_manifest": True, "secret_redaction": True,
        "allowed_tools": ["query_order"],
    }
    sec = ai_eval.audit_agentic_security(ok_spec)
    assert sec["passed"] is True and sec["risk_level"] == "LOW"


def test_ai_gates_and_adapter_and_state_machine_loop():
    # 1) AI 专属门禁拦截弱预言机、未标定 Judge、轨迹失败、未裁决阻塞项
    bad_cand = _base_candidate(
        meta={
            "assertions": ["结果正常"],
            "falsifiable_kills": 0,
            "judge_calibration": {"cohens_kappa": 0.3, "deterministic_overridden": True},
            "agent_trace": {"steps": [], "final_answer": ""},
            "agent_expected": {"required_tools": ["search"]},
        },
        code="def test_bad():\n    assert True\n",
    )
    st = {"task_type": "ai", "priority": "P0", "input": {"requirement": "审批规则待确认"}}
    res = {r.gate_id: r for r in run_gates("ai", bad_cand, st)}
    assert res["ai_oracle_falsifiability"].passed is False
    assert res["ai_judge_calibration"].passed is False
    assert res["ai_agent_trajectory"].passed is False
    assert res["ai_fact_uncertainty_separation"].passed is False

    # 2) AIEvalAdapter 五类确定性执行
    adapter = AIEvalAdapter()
    outcome = adapter.run(
        bad_cand,
        {
            "task_id": "AI-ADP-1",
            "input": {
                "eval_kind": "agent",
                "eval_payload": {
                    "trace": {"steps": [{"tool": "lookup", "args": {"k": 1}, "output": "ok=1"}], "final_answer": "结果 ok=1"},
                    "expected": {"required_tools": ["lookup"], "answer_contains": ["ok=1"], "require_grounded_in_tools": True},
                },
            },
        },
    )
    assert outcome.status == "pass"
    assert outcome.metrics["agent_trace_passed"] is True

    # 3) type="ai" 状态机完整闭环（execution_mode=real → AIEvalAdapter → post_gate → ACCEPTED）
    task = {
        "id": "RQ-AI-LOOP-1",
        "type": "ai",
        "priority": "P1",
        "input": {
            "requirement_clear": True,
            "deps_modeled": True,
            "execution_mode": "real",
            "generation_mode": "rules",
            "eval_kind": "agent",
            "eval_payload": {
                "trace": {"steps": [{"tool": "query_order", "args": {"order_id": "ORD-1"}, "output": "status=paid"}], "final_answer": "订单 ORD-1 状态为 paid"},
                "expected": {"required_tools": ["query_order"], "answer_contains": ["paid"], "require_grounded_in_tools": True},
            },
        },
    }
    done = state_machine.run(task)
    assert done["status"] == "ACCEPTED"
    assert done["state"]["budget"] == 20000


def test_ut_ast_mutation_and_surviving_mutants():
    src = (
        "def calc(a, b):\n"
        "    if a > 0 and b > 0:\n"
        "        return a + b\n"
        "    return 0\n"
    )
    mutants = _mutants(src)
    ops = [op for _, op, _ in mutants]
    assert any(o.startswith("AOR:") for o in ops)
    assert any(o.startswith("ROR:") for o in ops)
    assert any(o.startswith("BCR:") for o in ops)
    assert any(diff for _, _, diff in mutants)

    # 真实运行 PyTestAdapter：测试只测 a=1, b=2，未覆盖 a<=0 分支 → 既有 falsifiable_kills 也有 surviving_mutants
    adapter = PyTestAdapter()
    cand = {
        "case_id": "TC-UT-AST-1",
        "code": "from math_mod import calc\ndef test_calc():\n    assert calc(1, 2) == 3\n",
    }
    st = {
        "task_id": "UT-AST-1",
        "input": {
            "target_source": {"math_mod.py": src},
            "flaky_checks": 2,
            "max_mutants": 10,
        },
    }
    outcome = adapter.run(cand, st)
    assert outcome.status == "pass"
    assert outcome.metrics["falsifiable_kills"] >= 2
    assert isinstance(outcome.metrics["surviving_mutants"], list)


def test_ui_locator_pyramid_and_no_silent_skip_gates():
    assert classify_locator_tier('[data-testid="submit"]')["tier"] == "L1"
    assert classify_locator_tier('getByRole("button", { name: "提交" })')["tier"] == "L2"
    assert classify_locator_tier('#login-btn')["tier"] == "L3"
    assert classify_locator_tier('.btn-primary')["tier"] == "L4"
    assert classify_locator_tier('xpath=//div/ul/li[2]')["tier"] == "L5"

    low_audit = locator_health_audit(["xpath=//div/ul/li[1]", "div:nth-child(2)"])
    assert low_audit["ok"] is False
    assert low_audit["health_index"] < 65
    assert low_audit["recommend_data_qa"] is True

    # UI 门禁：低健康度 + test.skip 必须被拦截
    ui_bad = {
        "case_id": "TC-UI-1",
        "case": {"id": "TC-UI-1", "title": "UI", "precondition": "ok", "steps": ["click"], "expected": "ok", "priority": "P1", "source": "g"},
        "code": "test.skip('broken', async () => { expect(true).toBe(true); })",
        "meta": {
            "snapshot_locs": ["xpath=//div/ul/li[1]", "div:nth-child(2)"],
            "locators": ["xpath=//div/ul/li[1]", "div:nth-child(2)"],
            "self_heal": False,
        },
    }
    g_bad = {r.gate_id: r for r in run_gates("ui", ui_bad, {"task_type": "ui", "priority": "P1", "input": {}})}
    assert g_bad["ui_locator_health_pyramid"].passed is False
    assert g_bad["ui_no_silent_skip"].passed is False

    # UI 快照适配器回填 locator_health
    ui_ok_out = SnapshotUiAdapter().run(
        {"steps": [{"action": "click", "locator": "[data-qa='save-btn']"}]},
        {"task_id": "UI-HLT-1", "input": {"snapshot": {"nodes": [{"selector": "[data-qa='save-btn']", "visible": True}]}}},
    )
    assert ui_ok_out.status == "pass"
    assert ui_ok_out.metrics["locator_health"]["health_index"] == 100.0


def test_governance_upgrades_and_openai_compatible_model():
    # 成本劣化卡点（>15% 阻断）
    assert governance.check_cost_regression(1100, 1000)["ok"] is True
    assert governance.check_cost_regression(1200, 1000)["alert"] is True
    assert governance.check_cost_regression(1200, 1000)["ok"] is False

    # AI 产出漏斗
    funnel = governance.ai_funnel_metrics(
        [
            {"status": "ACCEPTED", "state": {"tokens": 100, "gate_results": [{"passed": True}], "exec_result": {"status": "pass", "metrics": {"falsifiable_kills": 3}}}},
            {"status": "WAIT_HUMAN", "state": {"tokens": 200, "gate_results": [{"passed": True}], "exec_result": {"status": "pass"}}},
        ]
    )
    assert funnel["total_tasks"] == 2
    assert funnel["gate_passed"] == 2
    assert funnel["exec_passed"] == 2
    assert funnel["falsifiable_killed"] == 1
    assert funnel["accepted"] == 1
    assert funnel["escalated_to_human"] == 1

    # Repo-Grounded Rubric
    r_bad = governance.repo_grounded_rubric(["real_fn", "hallucinated_fn"], ["real_fn"], ["real_fn", "must_cover"])
    assert r_bad["ok"] is False
    assert r_bad["ungrounded_symbols"] == ["hallucinated_fn"]
    assert r_bad["missing_required_anchors"] == ["must_cover"]
    r_ok = governance.repo_grounded_rubric(["real_fn"], ["real_fn"], ["real_fn"])
    assert r_ok["ok"] is True

    # 本地模拟 OpenAI 兼容 HTTP 服务端，验证 OpenAICompatibleModel 真实调用与默认工厂回退
    class _Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            req_body = json.loads(self.rfile.read(length).decode("utf-8"))
            assert req_body["model"] == "test-model"
            resp = {
                "choices": [{"message": {"content": json.dumps({"ok": True, "echo": "done"})}}],
                "usage": {"total_tokens": 42},
            }
            raw = json.dumps(resp).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *args):
            return

    srv = http.server.HTTPServer(("127.0.0.1", 0), _Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        m = OpenAICompatibleModel(f"http://127.0.0.1:{port}/v1", api_key="sk-test", model="test-model")
        parsed, tokens = m.complete("plan", {"task_type": "ai"})
        assert parsed == {"ok": True, "echo": "done"}
        assert tokens == 42
        assert prompts.PROMPT_VERSION == "v2"
    finally:
        srv.shutdown()
        srv.server_close()

    assert isinstance(build_default_model(), MockModel)


def test_workbench_ui_and_new_fastapi_endpoints():
    # 1) 内置 Web 工作台
    r_home = client.get("/")
    assert r_home.status_code == 200
    assert "AI 自主测试平台" in r_home.text

    # 2) 健康检查向后兼容 + 扩展字段
    h = client.get("/health").json()
    assert h["stage"] == "1-3"
    assert h["extended_stage"] == "4-5"
    assert h["workbench"] == "/"

    # 3) 创建 type="ai" 任务
    r_ai = client.post(
        "/tasks",
        json={
            "id": "RQ-API-AI-1",
            "type": "ai",
            "priority": "P1",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "eval_kind": "rag",
                "eval_payload": {
                    "contexts": ["规则 A 成立"],
                    "answer": "规则 A 成立",
                    "gold_facts": ["规则 A"],
                },
            },
        },
    )
    assert r_ai.status_code == 200
    assert r_ai.json()["status"] == "ACCEPTED"

    # 4) /ai-eval/* 全套接口
    assert client.post(
        "/ai-eval/agent",
        json={"trace": {"steps": [{"tool": "t", "output": "ok"}], "final_answer": "ok"}, "expected": {"required_tools": ["t"]}},
    ).json()["passed"] is True
    assert client.post(
        "/ai-eval/rag",
        json={"contexts": ["事实 X"], "answer": "事实 X", "gold_facts": ["事实 X"]},
    ).json()["passed"] is True
    assert client.post(
        "/ai-eval/metamorphic",
        json={"cases": [{"id": "M1", "relation": "invariant", "base_id": "1", "follow_id": "2"}], "outputs": [{"id": "1", "value": "A"}, {"id": "2", "value": "a"}]},
    ).json()["passed"] is True
    assert client.post(
        "/ai-eval/judge",
        json={"human_labels": ["a", "b", "a", "b"], "judge_labels": ["a", "b", "a", "b"], "bias_samples": []},
    ).json()["ok"] is True
    assert client.post(
        "/ai-eval/security",
        json={"allowed_tools": ["exec_shell"]},
    ).json()["passed"] is False
    assert client.post(
        "/ai-eval/separate-facts",
        json={"requirement_text": "支持导出；导出格式待定。"},
    ).json()["clean_separation"] is True

    # 5) /governance/* 接口
    assert client.get("/governance/funnel").status_code == 200
    assert client.post("/governance/cost-regression", json={"current_tokens": 1300, "baseline_tokens": 1000}).json()["alert"] is True
    assert client.post(
        "/governance/rubric-check",
        json={"cited_symbols": ["fn_a"], "repo_symbols": ["fn_a"], "required_anchors": ["fn_a"]},
    ).json()["ok"] is True

    # 6) /explore UI 返回 locator_health
    r_exp = client.post(
        "/explore",
        json={
            "task_type": "ui",
            "requirement_clear": False,
            "deps_modeled": False,
            "explore_graph": {"nodes": [{"id": "n1", "selector": "[data-qa='ok']", "role": "button", "name": "确定"}], "edges": []},
        },
    )
    assert r_exp.status_code == 200
    assert r_exp.json()["asset"]["content"]["locator_health"]["health_index"] == 100.0
