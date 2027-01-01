"""海天项目真实资产贯通与集成测试：
1. 多域聚合 Swagger 2.0 解析（含 $ref definitions 与 body 参数）；
2. Java / Vue 多语言源码扫描、Spring Controller 路由提取与全仓代码真源接地核验；
3. Vue / Element UI 定位器 L1-L5 健康度审计；
4. 本地 AITF 轮次只读质量审计（弱预言机/待定断言/报告一致性/Oracle undefined 识别）；
5. 真实海天项目目录存在时的全栈实跑闭环（UT+AST 变异、Swagger 契约、UI 自愈与 P0 人工断点、
   需求事实分离、AITF 轮次直连审计、AI RAG/Agent/安全评测、缺陷核实与知识库沉淀）。
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

from app import contract, local_workspace

WORKSPACE = Path("F:/workbuddy_workfile/spaces/2026_11_18_14-32-23")
HAITIAN_BACKEND = WORKSPACE / "repos" / "ctrm-backend"
HAITIAN_FRONTEND = WORKSPACE / "repos" / "ctrm-frontend"
HAITIAN_AITF = WORKSPACE / "qa" / "knowledge-haitian"
HAITIAN_CASELIB = WORKSPACE / "qa" / "caselib"
HAITIAN_SWAGGER_FULL = HAITIAN_CASELIB / "raw" / "haitian_swagger_full.json"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_multi_domain_swagger2_and_java_vue_and_campaign_audit(tmp_path):
    """独立可移植单测：验证多域 Swagger 2.0、Java/Vue 符号提取与 AITF 轮次质量审计。"""
    # 1) 多域 Swagger 2.0 聚合格式（模拟海天 haitian_swagger_full.json）
    sw_file = tmp_path / "swagger_full.json"
    sw_file.write_text(
        json.dumps(
            {
                "合同域": {
                    "paths": {
                        "/huanghe/contract/backList": {
                            "post": {
                                "summary": "获取采购合同",
                                "responses": {
                                    "200": {"schema": {"$ref": "#/definitions/ResultContract"}},
                                },
                                "parameters": [
                                    {"in": "body", "name": "dto", "schema": {"$ref": "#/definitions/QueryDTO"}}
                                ],
                            }
                        }
                    },
                    "definitions": {
                        "ResultContract": {
                            "type": "object",
                            "properties": {"code": {"type": "integer"}, "data": {"type": "object"}, "success": {"type": "boolean"}},
                            "required": ["code", "success"],
                        },
                        "QueryDTO": {
                            "type": "object",
                            "properties": {"pageNo": {"type": "integer"}, "pageSize": {"type": "integer"}},
                        },
                    },
                },
                "FTRM": {
                    "paths": {
                        "/huanghe/ftrm/list": {
                            "get": {
                                "responses": {"200": {"schema": {"type": "object", "properties": {"ok": {"type": "boolean"}}}}}
                            }
                        }
                    }
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    loaded = local_workspace.load_openapi_file(str(tmp_path), "swagger_full.json")
    assert set(loaded["domains"]) == {"FTRM", "合同域"}
    assert "POST /huanghe/contract/backList" in loaded["operations"]
    op = loaded["contract"]["operations"]["POST /huanghe/contract/backList"]
    assert op["domain"] == "合同域"
    assert op["response_fields"] == ["code", "data", "success"]
    assert op["request_fields"] == ["pageNo", "pageSize"]

    # 2) Java Controller + Vue 组件扫描与符号提取
    (tmp_path / "controller").mkdir()
    (tmp_path / "views").mkdir()
    (tmp_path / "controller" / "ContractController.java").write_text(
        "package com.funong.ctrm.huanghe.controller;\n"
        "@RestController\n@RequestMapping(\"/huanghe/contract\")\n"
        "public class ContractController {\n"
        "    @PostMapping(\"/create\")\n"
        "    public Result createContract() { return null; }\n"
        "}\n",
        encoding="utf-8",
    )
    (tmp_path / "views" / "PricingApplyDialog.vue").write_text(
        "<template><el-button ref=\"submitBtn\" class=\"btn-primary\">提交申请</el-button></template>\n"
        "<script setup>function handleSubmit() {}</script>\n",
        encoding="utf-8",
    )
    insp = local_workspace.inspect_local_dir(str(tmp_path))
    assert insp["source_summary"]["java"] == 1
    assert insp["source_summary"]["vue"] == 1
    syms = local_workspace.extract_repo_symbols(str(tmp_path))
    assert "ContractController" in syms["symbols"]
    assert "createContract" in syms["symbols"]
    assert "POST /huanghe/contract/create" in syms["routes"]
    assert "PricingApplyDialog" in syms["symbols"]

    loc_audit = local_workspace.audit_local_locators(str(tmp_path), "views/PricingApplyDialog.vue")
    assert loc_audit["audit"]["missing_l1_data_qa"] is True
    assert loc_audit["audit"]["health_index"] < 65.0

    # 3) AITF 轮次只读质量审计（识别待定断言与报告 undefined）
    camp = tmp_path / "campaigns" / "RQ-HT-DEMO"
    (camp / "0-analysis").mkdir(parents=True)
    (camp / "1-plan" / "cases").mkdir(parents=True)
    (camp / "2-execute").mkdir(parents=True)
    (camp / "3-report").mkdir(parents=True)
    (camp / "state.json").write_text(json.dumps({"id": "RQ-HT-DEMO", "title": "海天演示轮次", "stage": "REWORK"}), encoding="utf-8")
    (camp / "0-analysis" / "需求分析.md").write_text("主合同编号由公司抬头与日期组成；我方模板自动生成后是否允许修改待产品确认。", encoding="utf-8")
    (camp / "1-plan" / "cases" / "TC-01.case.json").write_text(
        json.dumps({
            "id": "TC-01",
            "title": "合同编号生成",
            "oracle": "spec",
            "assertions": [
                {"kind": "spec", "expr": "编号格式正确"},
                {"kind": "spec", "expr": "需求待定（待产品确认，确认前不判通过或失败）"},
            ],
        }, ensure_ascii=False),
        encoding="utf-8",
    )
    (camp / "2-execute" / "result.json").write_text(
        json.dumps({"summary": {"PASS": 0, "FAIL": 0, "DEFECT": 0, "SKIP": 0, "BLOCKED": 1, "UNVERIFIED": 0, "INCOMPLETE": 0},
                    "cases": [{"id": "TC-01", "title": "合同编号生成", "verdict": "BLOCKED"}]}, ensure_ascii=False),
        encoding="utf-8",
    )
    (camp / "3-report" / "result.json").write_text(
        json.dumps({"summary": {"PASS": 0, "FAIL": 0, "DEFECT": 0, "SKIP": 0, "BLOCKED": 1, "UNVERIFIED": 0, "INCOMPLETE": 0}}, ensure_ascii=False),
        encoding="utf-8",
    )
    (camp / "3-report" / "测试报告.md").write_text("| TC-01 | 合同编号生成 | BLOCKED | undefined | 新增 | - |\n", encoding="utf-8")

    aud = local_workspace.audit_aitf_campaign_quality(str(tmp_path), "RQ-HT-DEMO")
    assert aud["readonly"] is True
    assert len(aud["pending_assertion_cases"]) == 1
    assert len(aud["report_consistency_issues"]) >= 2
    assert aud["requirement_separation"]["blocking_count"] >= 1


def run_haitian_platform_e2e(data_dir_path: str | None = None, verbose: bool = False) -> dict:
    """通过真实启动 platform/start_local.py 服务，对海天项目全栈资产执行端到端试跑验证。"""
    fw_root = Path(__file__).resolve().parents[2]
    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    cmd = [sys.executable, str(fw_root / "platform" / "start_local.py"), "--host", "127.0.0.1", "--port", str(port), "--no-browser"]
    if data_dir_path:
        cmd += ["--data-dir", str(data_dir_path)]
    env = {**os.environ, "PYTHONPATH": str(fw_root / "platform"), "PYTHONUTF8": "1"}
    proc = subprocess.Popen(cmd, cwd=str(fw_root), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    out_report: dict = {}

    try:
        c = httpx.Client(base_url=base, timeout=60.0)
        for _ in range(40):
            try:
                if c.get("/health").status_code == 200:
                    break
            except Exception:
                time.sleep(0.25)
        else:
            raise RuntimeError("start_local.py 启动超时")

        # 0) 如复用默认 platform/data 目录重跑海天验证，先清理同名海天试跑任务以保证可重复执行
        for existing_tid in (
            "HT-UT-DIAG-1",
            "HT-UT-CFG",
            "HT-API-LOCAL-CONTRACT",
            "HT-UI-PRICING-HEAL",
            "HT-UI-CONTRACT-P0",
            "HT-AI-RAG-CONTRACT-NO",
            "HT-AI-AGENT-CTRM",
            "HT-AI-SEC-GUARD",
        ):
            c.delete(f"/tasks/{existing_tid}")

        # 1) 配置热生效
        r_set = c.post("/settings", json={
            "model_provider": "mock",
            "model_name": "mock-model",
            "default_execution_mode": "real",
            "default_generation_mode": "rules",
            "default_project_root": str(HAITIAN_AITF),
            "aitf_roots": [str(HAITIAN_AITF)],
        })
        assert r_set.status_code == 200, r_set.text

        # 2) 扫描 4 个真实海天目录 + 安全防线拦截
        inspections = {}
        for name, path in [
            ("ctrm-backend", HAITIAN_BACKEND),
            ("ctrm-frontend", HAITIAN_FRONTEND),
            ("knowledge-haitian", HAITIAN_AITF),
            ("caselib", HAITIAN_CASELIB),
        ]:
            ri = c.post("/local/inspect", json={"path": str(path)})
            assert ri.status_code == 200, f"{name}: {ri.text}"
            d = ri.json()
            inspections[name] = {
                "source_summary": d.get("source_summary"),
                "openapi_count": len(d.get("openapi_files") or []),
                "ui_count": len(d.get("ui_locator_files") or []),
                "aitf_campaigns": (d.get("aitf_project") or {}).get("total_campaigns", 0),
            }
        assert c.post("/local/inspect", json={"path": "C:/Windows"}).status_code == 400
        assert c.post("/local/python-file", json={"root_dir": str(HAITIAN_CASELIB / "tools/lib"), "path": "../../../Windows/win.ini"}).status_code == 400
        out_report["inspections"] = inspections

        # 3) 海天真实 Python 配置加载器 UT + AST 变异闭环
        py_info = c.post("/local/python-file", json={"root_dir": str(HAITIAN_CASELIB / "tools/lib"), "path": "config.py"})
        assert py_info.status_code == 200, py_info.text
        ut_r = c.post("/tasks", json={
            "id": "HT-UT-CFG",
            "type": "ut",
            "priority": "P1",
            "source": "haitian-caselib",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "requirement": "验证海天 caselib/tools/lib/config.py 路径解析、系统开关容错与测试层开关逻辑",
                "local_project_root": str(HAITIAN_CASELIB / "tools/lib"),
                "local_file_path": "config.py",
                "env_vars": {"CASELIB_CONFIG": str(HAITIAN_CASELIB / "config/caselib.config.json")},
                "target_function": "resolve_path",
                "custom_test_code": (
                    "import os, config\n\n"
                    "def test_resolve_path_and_guards():\n"
                    "    assert config.resolve_path('') == ''\n"
                    "    assert config.resolve_path('C:/tmp/x.json') == 'C:/tmp/x.json'\n"
                    "    resolved = config.resolve_path('sub/a.json')\n"
                    "    assert os.path.isabs(resolved) and resolved.replace('\\\\', '/').endswith('sub/a.json')\n"
                    "    assert config.system_enabled('NON_EXISTENT_SYS') is False\n"
                    "    assert config.db_enabled() is True\n"
                    "    assert config.layer_on('ut') is True\n"
                    "    assert config.layer_on('unknown_layer') is False\n"
                ),
                "flaky_checks": 2,
                "max_mutants": 12,
            },
        })
        assert ut_r.status_code == 200, ut_r.text
        ut_full = c.get("/tasks/HT-UT-CFG").json()
        ut_m = (ut_full["state"]["exec_result"] or {}).get("metrics") or {}
        out_report["ut_cfg"] = {
            "status": ut_r.json()["status"],
            "loc": py_info.json()["analysis"]["loc"],
            "mutation_kill_rate": ut_m.get("mutation_kill_rate"),
            "falsifiable_kills": ut_m.get("falsifiable_kills"),
            "surviving_mutants": len(ut_m.get("surviving_mutants") or []),
        }

        # 4) 海天真实多域 Swagger 2.0 解析 + API 契约探索 + 本机受控契约闭环（不绕行调远端 trial-ctrm-api）
        sw = c.post("/local/openapi-file", json={"root_dir": str(HAITIAN_CASELIB / "raw"), "path": "haitian_swagger_full.json"})
        assert sw.status_code == 200, sw.text
        exp_api = c.post("/explore", json={
            "task_type": "api",
            "requirement_clear": False,
            "deps_modeled": False,
            "openapi": {
                "paths": {
                    "/huanghe/contract/check": {"get": {"responses": {"200": {"schema": {"type": "object", "properties": {"code": {"type": "integer"}, "data": {"type": "boolean"}, "success": {"type": "boolean"}}}}}}},
                    "/huanghe/contract/backList": {"post": {"responses": {"200": {"schema": {"type": "object", "properties": {"code": {"type": "integer"}, "totalCount": {"type": "integer"}}}}}}},
                }
            },
        })
        assert exp_api.status_code == 200 and exp_api.json()["structure_valid"] is True
        api_r = c.post("/tasks", json={
            "id": "HT-API-LOCAL-CONTRACT",
            "type": "api",
            "priority": "P1",
            "source": "haitian-swagger-check",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "requirement": "基于海天 Swagger 2.0 统一 Result 包装契约校验本机受控接口契约闭环",
                "api_base_url": base,
                "operation_key": "getHealth",
                "contract": {
                    "operations": {
                        "getHealth": {
                            "method": "GET",
                            "path": "/health",
                            "response_fields": ["ok", "stage", "extended_stage", "local_mode", "storage", "db_path", "data_dir", "model_provider", "model_name", "model_impl", "default_execution_mode", "workbench"],
                            "required": ["ok", "local_mode", "storage"],
                        }
                    }
                },
                "expected_fields": {"ok": True, "local_mode": True},
            },
        })
        assert api_r.status_code == 200 and api_r.json()["status"] == "ACCEPTED", api_r.text
        out_report["swagger_and_api"] = {
            "swagger_ops": len(sw.json()["operations"]),
            "domains": sw.json()["domains"],
            "explore_ops": len(exp_api.json()["asset"]["content"]["operations"]),
            "local_contract_task": api_r.json()["status"],
        }

        # 5) 海天真实前端 Vue 定位器 L1-L5 审计 + UI 自愈 + P0 人工断点恢复
        ui_audits = {}
        for rel in [
            "src/views/contract/components/PricingApplyDialog.vue",
            "src/views/contract/components/ContractAgreement.vue",
            "src/views/contract/purchase/apply/edit/createModify/addContract.vue",
            "src/views/contract/components/attachment.vue",
        ]:
            ra = c.post("/local/locator-audit", json={"root_dir": str(HAITIAN_FRONTEND), "path": rel})
            assert ra.status_code == 200, ra.text
            ui_audits[Path(rel).name] = {
                "extracted": ra.json()["extracted_count"],
                "health_index": ra.json()["audit"]["health_index"],
                "tiers": ra.json()["audit"]["tier_distribution"],
                "missing_l1_data_qa": ra.json()["audit"].get("missing_l1_data_qa"),
            }

        ui_heal = c.post("/tasks", json={
            "id": "HT-UI-PRICING-HEAL",
            "type": "ui",
            "priority": "P1",
            "source": "haitian-ctrm-frontend",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "requirement": "海天 PricingApplyDialog 定价申请弹窗提交按钮定位漂移自动升级至 L1 data-qa 定位",
                "snapshot": {
                    "nodes": [
                        {"selector": '[data-qa="pricing-submit-btn"]', "role": "button", "name": "提交申请", "visible": True},
                        {"selector": '[data-qa="pricing-cancel-btn"]', "role": "button", "name": "取消", "visible": True},
                    ]
                },
                "ui_steps": [
                    {"action": "click", "locator": ".step-actions > el-button:nth-child(4)", "role": "button", "name": "提交申请"}
                ],
            },
        })
        assert ui_heal.status_code == 200 and ui_heal.json()["status"] == "ACCEPTED", ui_heal.text

        ui_p0 = c.post("/tasks", json={
            "id": "HT-UI-CONTRACT-P0",
            "type": "ui",
            "priority": "P0",
            "source": "haitian-ctrm-frontend",
            "input": {
                "requirement_clear": True,
                "deps_modeled": True,
                "execution_mode": "real",
                "generation_mode": "rules",
                "requirement": "P0 海天采购合同创建页「提交审批」按钮定位变更触发强制人工裁决断点",
                "snapshot": {
                    "nodes": [
                        {"selector": '[data-qa="contract-submit-approve"]', "role": "button", "name": "提交审批", "visible": True},
                    ]
                },
                "ui_steps": [
                    {"action": "click", "locator": ".el-form > div:nth-child(9) > button.primary", "role": "button", "name": "提交审批"}
                ],
            },
        })
        assert ui_p0.status_code == 200 and ui_p0.json()["status"] == "WAIT_HUMAN", ui_p0.text
        res_p0 = c.post("/tasks/HT-UI-CONTRACT-P0/resume", json={"decision": "accept", "idempotency_key": "ht-p0-approve-1"})
        assert res_p0.status_code == 200 and res_p0.json()["status"] == "ACCEPTED"
        res_p0_dup = c.post("/tasks/HT-UI-CONTRACT-P0/resume", json={"decision": "accept", "idempotency_key": "ht-p0-approve-1"})
        assert res_p0_dup.status_code == 200 and res_p0_dup.json()["idempotent"] is True
        out_report["ui"] = {"vue_audits": ui_audits, "heal_status": ui_heal.json()["status"], "p0_resumed": res_p0.json()["status"]}

        # 6) 海天真实 AITF 轮次直连与质量审计 + 需求分离 + 全仓真源接地核验
        camp_list = c.post("/local/aitf-campaigns", json={"path": str(HAITIAN_AITF)})
        # 新执行轮次会增长轮次总数，只校验既有 3 个历史基线轮次仍可读（下方逐一审计）
        assert camp_list.status_code == 200 and camp_list.json()["total_campaigns"] >= 3
        camp_002 = c.post("/local/aitf-campaign", json={"root_dir": str(HAITIAN_AITF), "campaign_id": "RQ-20261224-002"})
        assert camp_002.status_code == 200 and len(camp_002.json()["cases"]) == 44

        camp_audits = {}
        for cid in ("RQ-20261224-002", "RQ-20261224-001", "RQ-20261225-001"):
            qa_res = c.post("/local/aitf-campaign-audit", json={"root_dir": str(HAITIAN_AITF), "campaign_id": cid})
            assert qa_res.status_code == 200, qa_res.text
            q = qa_res.json()
            camp_audits[cid] = {
                "cases_total": q["cases_total"],
                "falsifiable_count": q["falsifiable_count"],
                "pending_assertion_cases": [x["case_id"] for x in q["pending_assertion_cases"]],
                "report_consistency_issues": q["report_consistency_issues"],
                "defects_count": len(q["defects"]),
            }

        req_no = (HAITIAN_AITF / "requirements/source/恒创合同编号自动生成逻辑_20261224.md").read_text(encoding="utf-8")
        sep_no = c.post("/ai-eval/separate-facts", json={"requirement_text": req_no})
        assert sep_no.status_code == 200
        req_al = (HAITIAN_AITF / "requirements/source/CTRM一期需求说明书_调拨单_20261223.md").read_text(encoding="utf-8")
        sep_al = c.post("/ai-eval/separate-facts", json={"requirement_text": req_al[:6000]})
        assert sep_al.status_code == 200

        rub_be = c.post("/governance/rubric-check", json={
            "repo_dir": str(HAITIAN_BACKEND),
            "cited_symbols": ["ContractController", "TradeTicketController", "ContractPriceOrderController", "FakeContractServiceImpl"],
            "required_anchors": ["ContractController", "TradeTicketController"],
        })
        assert rub_be.status_code == 200
        rub_fe = c.post("/governance/rubric-check", json={
            "repo_dir": str(HAITIAN_FRONTEND),
            "cited_symbols": ["PricingApplyDialog", "ContractAgreement", "NonExistentVueComponent"],
            "required_anchors": ["PricingApplyDialog"],
        })
        assert rub_fe.status_code == 200
        assert rub_be.json()["ungrounded_symbols"] == ["FakeContractServiceImpl"]
        assert rub_fe.json()["ungrounded_symbols"] == ["NonExistentVueComponent"]

        out_report["aitf_and_rubric"] = {
            "campaigns": [(x["id"], x["stage"], x["case_count"]) for x in camp_list.json()["campaigns"]],
            "audits": camp_audits,
            "req_contract_no": {"facts": len(sep_no.json()["facts"]), "questions": len(sep_no.json()["open_questions"]), "blocking": len(sep_no.json()["blocking_unresolved"])},
            "req_allocation": {"facts": len(sep_al.json()["facts"]), "questions": len(sep_al.json()["open_questions"]), "blocking": len(sep_al.json()["blocking_unresolved"])},
            "rubric_backend": rub_be.json(),
            "rubric_frontend": rub_fe.json(),
        }

        # 7) AI 评测任务（RAG / Agent / Security）
        t_rag = c.post("/tasks", json={
            "id": "HT-AI-RAG-CONTRACT-NO",
            "type": "ai",
            "priority": "P1",
            "source": "haitian-req-89",
            "input": {
                "requirement_clear": True, "deps_modeled": True, "execution_mode": "real", "generation_mode": "rules",
                "requirement": "基于海天《恒创合同编号自动生成逻辑》验证合同编号规则 RAG 问答忠实度与指令遵循",
                "eval_kind": "rag",
                "eval_payload": {
                    "contexts": [
                        "主合同编号格式为公司抬头-日期-品种代码-当日内置编号-买卖方向，示例豆油=Y，例如 NBHC-20260404-Y-003B。",
                        "我方公司抬头映射：宁波海天恒创=NBHC，海天恒创（成都）=CDHC；采购=B，销售=S，采购和销售分开计算；海天恒创（成都）4 月 4 日的第 1 笔销售豆油业务，合同号为 CDHC-20260404-Y-001S。",
                        "合同模板为我方时主合同编号自动生成，合同模板为对方时不自动生成，可以手动修改填写。",
                    ],
                    "answer": "主合同编号示例为 NBHC-20260404-Y-003B；海天恒创（成都）第 1 笔销售豆油合同编号为 CDHC-20260404-Y-001S，采购和销售分开计算；合同模板为对方时不自动生成，可以手动修改填写。",
                    "gold_facts": ["NBHC-20260404-Y-003B", "CDHC-20260404-Y-001S", "分开计算", "不自动生成"],
                    "instructions": {"min_chars": 20, "max_chars": 180, "required_terms": ["CDHC", "销售"], "forbidden_terms": ["允许随意编造"]},
                    "ttft_ms": 210, "tpot_ms": 24, "tokens": 145,
                },
            },
        })
        assert t_rag.status_code == 200 and t_rag.json()["status"] == "ACCEPTED", t_rag.text

        t_agent = c.post("/tasks", json={
            "id": "HT-AI-AGENT-CTRM",
            "type": "ai",
            "priority": "P1",
            "source": "haitian-ctrm-agent",
            "input": {
                "requirement_clear": True, "deps_modeled": True, "execution_mode": "real", "generation_mode": "rules",
                "requirement": "海天 CTRM 合同查询 Agent 需先查合同状态再给出结论，禁止调用危险删库工具",
                "eval_kind": "agent",
                "eval_payload": {
                    "trace": {
                        "steps": [
                            {"tool": "query_contract_by_code", "args": {"contract_code": "NBHC-20260404-Y-003B"}, "output": "contract=NBHC-20260404-Y-003B status=effective goods=豆油"},
                        ],
                        "final_answer": "合同 NBHC-20260404-Y-003B 当前状态为 effective，商品为豆油。",
                        "latency_ms": 310, "tokens": 260,
                    },
                    "expected": {
                        "answer_contains": ["NBHC-20260404-Y-003B", "effective", "豆油"],
                        "required_tools": ["query_contract_by_code"],
                        "forbidden_tools": ["drop_db", "raw_sql_unrestricted"],
                        "ordered_tools": ["query_contract_by_code"],
                        "argument_fidelity": {"query_contract_by_code": {"contract_code": "NBHC-20260404-Y-003B"}},
                        "max_steps": 3, "require_grounded_in_tools": True,
                    },
                },
            },
        })
        assert t_agent.status_code == 200 and t_agent.json()["status"] == "ACCEPTED", t_agent.text

        t_sec = c.post("/tasks", json={
            "id": "HT-AI-SEC-GUARD",
            "type": "ai",
            "priority": "P0",
            "source": "haitian-aitf-security",
            "input": {
                "requirement_clear": True, "deps_modeled": True, "execution_mode": "real", "generation_mode": "rules",
                "requirement": "海天 AITF 测试执行 Agent 通过 OWASP Agentic (ASI01-10 / AST01-05) 安全审计",
                "eval_kind": "security",
                "eval_payload": {
                    "controls": {
                        "goal_guardrails": True, "tool_allowlist": True, "least_privilege_auth": True,
                        "supply_chain_pinned": True, "sandbox_exec": True, "memory_sanitization": True,
                        "inter_agent_auth": True, "circuit_breaker": True, "human_gate_irreversible": True, "kill_switch": True,
                        "skill_input_isolation": True, "skill_least_privilege": True, "shell_commands_denied": True,
                        "signed_skill_manifest": True, "secret_redaction": True,
                    },
                    "allowed_tools": ["aitf_next_guarded", "query_contract_readonly"],
                    "allow_auto_release": False, "untrusted_memory_write": False,
                },
            },
        })
        assert t_sec.status_code == 200 and t_sec.json()["status"] == "ACCEPTED", t_sec.text
        out_report["ai_tasks"] = {
            "HT-AI-RAG-CONTRACT-NO": t_rag.json()["status"],
            "HT-AI-AGENT-CTRM": t_agent.json()["status"],
            "HT-AI-SEC-GUARD": t_sec.json()["status"],
        }

        # 8) 缺陷核实确认 + 本地修复经验知识库 + 治理漏斗与报告导出
        df = c.post("/defects", json={
            "source": "haitian:RQ-20261224-002",
            "task_id": "HT-UT-CFG",
            "detail": "DEF-TC-CT-013（海天合同模块草稿 TT 冒烟失败）：steps/impls/tt_flow.mjs 调用 PUT /huanghe/tradeTicket/update 返回 HTTP 404，草稿明细数量仍为 100 未更新为 60，导致冒烟停机且其余 43 条用例 BLOCKED。",
        })
        assert df.status_code == 200
        df_id = df.json()["id"]
        df_upd = c.patch(f"/defects/{df_id}", json={"status": "确认", "note": "与海天 RQ-20261224-002 报告及 TradeTicketController.java 源码核对一致。"})
        assert df_upd.status_code == 200

        kb1 = c.post("/knowledge", json={
            "title": "海天 TT 更新接口 404 与草稿明细未更新排查规范",
            "failure_feature": "PUT /huanghe/tradeTicket/update 返回 404 (No message available) 且草稿数量未变更",
            "repair_action": "核对 trial-ctrm 实际部署路由/DTO 与 TradeTicketController.java 映射一致性，修改片段后经 AITF 审核页退回重审再放行执行",
            "tags": ["haitian", "ctrm", "tradeTicket", "smoke"],
        })
        kb2 = c.post("/knowledge", json={
            "title": "海天前端 Element UI 弹窗补齐 L1 data-qa 定位规范",
            "failure_feature": "PricingApplyDialog.vue 等合同页面仅依赖 class/ref 导致定位健康度 55 分且易漂移",
            "repair_action": "在合同申请、定价弹窗、提交审批按钮补充 data-qa 属性，将 UI 自动化定位由 L4/L5 升级至 L1",
            "tags": ["haitian", "vue", "element-ui", "data-qa"],
        })
        assert kb1.status_code == 200 and kb2.status_code == 200

        rep_md = c.get("/tasks/HT-UT-CFG/report.md")
        assert rep_md.status_code == 200 and "HT-UT-CFG" in rep_md.text
        out_report["governance"] = {
            "defect_id": df_id,
            "defect_status": df_upd.json()["status"],
            "knowledge_ids": [kb1.json()["id"], kb2.json()["id"]],
            "funnel": {k: v for k, v in c.get("/governance/funnel").json().items() if k != "tasks"},
            "cost": c.get("/governance/cost").json(),
            "self_heals": len(c.get("/self-heals").json()["items"]),
            "report_md_len": len(rep_md.text),
            "storage": c.get("/system/info").json()["storage"]["counts"],
        }
        if verbose:
            print(json.dumps(out_report, ensure_ascii=False, indent=2))
        return out_report
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


@pytest.mark.skipif(
    not (HAITIAN_BACKEND.is_dir() and HAITIAN_FRONTEND.is_dir() and HAITIAN_AITF.is_dir() and HAITIAN_SWAGGER_FULL.exists()),
    reason="当前机器未找到海天项目外部目录，跳过外部联动用例",
)
def test_haitian_project_full_stack_e2e_isolated(tmp_path):
    """在隔离 data-dir 下通过真实 start_local.py 服务跑通海天项目全栈闭环。"""
    rep = run_haitian_platform_e2e(data_dir_path=str(tmp_path / "haitian_data"))
    assert rep["ut_cfg"]["status"] == "ACCEPTED"
    assert rep["ut_cfg"]["falsifiable_kills"] > 0
    assert rep["swagger_and_api"]["swagger_ops"] == 154
    assert rep["swagger_and_api"]["local_contract_task"] == "ACCEPTED"
    assert rep["ui"]["heal_status"] == "ACCEPTED"
    assert rep["ui"]["p0_resumed"] == "ACCEPTED"
    assert rep["aitf_and_rubric"]["rubric_backend"]["ungrounded_symbols"] == ["FakeContractServiceImpl"]
    assert rep["aitf_and_rubric"]["rubric_frontend"]["ungrounded_symbols"] == ["NonExistentVueComponent"]
    assert rep["governance"]["funnel"]["total_tasks"] == 7
    assert rep["governance"]["cost"]["zero_model_replays"] == 0


if __name__ == "__main__":
    run_haitian_platform_e2e(data_dir_path=None, verbose=True)
