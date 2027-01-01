"""AI 系统评测真实执行适配器（支持 agent / rag / metamorphic / judge / security 五类确定性评测）。"""
from __future__ import annotations

import json
from pathlib import Path

from .base import ExecutionOutcome
from ..ai_eval import (
    audit_agentic_security,
    calibrate_judge,
    detect_judge_biases,
    evaluate_agent_trajectory,
    evaluate_rag_sample,
    verify_metamorphic,
)
from ..config import data_dir


class AIEvalAdapter:
    name = "ai-eval"

    def precheck(self, state: dict) -> list[str]:
        inp = state.get("input") or {}
        eval_kind = inp.get("eval_kind") or (inp.get("eval_payload") or {}).get("kind")
        if not eval_kind:
            return ["未提供 input.eval_kind（agent | rag | metamorphic | judge | security）"]
        if eval_kind not in ("agent", "rag", "metamorphic", "judge", "security"):
            return [f"不支持的 eval_kind: {eval_kind}"]
        if not inp.get("eval_payload"):
            return ["未提供 input.eval_payload（评测输入载荷）"]
        return []

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        inp = state.get("input") or {}
        eval_kind = inp.get("eval_kind")
        payload = dict(inp.get("eval_payload") or {})
        work = data_dir() / "work" / str(state.get("task_id", "?")).replace("/", "_") / "ai"
        work.mkdir(parents=True, exist_ok=True)
        log_file = work / "last-eval.json"

        if eval_kind == "agent":
            res = evaluate_agent_trajectory(payload.get("trace") or {}, payload.get("expected") or {})
            passed = bool(res["passed"])
            metrics = {
                "agent_trace_passed": passed,
                "agent_trace_score": res["score"],
                "agent_trace_violations": res["violations"],
                "agent_trace": payload.get("trace"),
                "agent_expected": payload.get("expected"),
            }
            diff = "; ".join(res["violations"])
        elif eval_kind == "rag":
            res = evaluate_rag_sample(payload)
            passed = bool(res["passed"])
            metrics = {
                "rag_passed": passed,
                "rag_overall_score": res["overall_score"],
                "rag_context_precision": res["context_precision"],
                "rag_faithfulness": res["faithfulness"],
                "rag_instruction_following": res["instruction_following"],
                "rag_issues": res["issues"],
            }
            diff = "; ".join(res["issues"])
        elif eval_kind == "metamorphic":
            res = verify_metamorphic(payload.get("cases") or [], payload.get("outputs") or [])
            passed = bool(res["passed"])
            metrics = {
                "metamorphic_passed": passed,
                "metamorphic_total": res["total"],
                "metamorphic_failed": res["failed_count"],
            }
            diff = "; ".join(r["detail"] for r in res["results"] if not r["passed"])
        elif eval_kind == "judge":
            cal = calibrate_judge(
                payload.get("human_labels") or [],
                payload.get("judge_labels") or [],
                payload.get("human_scores"),
                payload.get("judge_scores"),
                min_kappa=float(payload.get("min_kappa", 0.6)),
            )
            bias = detect_judge_biases(payload.get("bias_samples") or [])
            passed = bool(cal["calibrated"] and bias["ok"])
            res = {"calibration": cal, "bias_audit": bias}
            metrics = {
                "judge_calibration": cal,
                "judge_bias_audit": bias,
                "judge_passed": passed,
            }
            diff = cal["recommendation"] if not cal["calibrated"] else "; ".join(bias["biases_detected"])
        elif eval_kind == "security":
            res = audit_agentic_security(payload)
            passed = bool(res["passed"])
            metrics = {
                "owasp_security_passed": passed,
                "owasp_risk_level": res["risk_level"],
                "owasp_failed_controls": res["failed_controls"],
            }
            diff = "; ".join(res["failed_controls"])
        else:
            return ExecutionOutcome("env_error", "env_error", stack=f"UNSUPPORTED_EVAL_KIND: {eval_kind}")

        log_file.write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
        return ExecutionOutcome(
            status="pass" if passed else "code_error",
            failure_class="pass" if passed else "code_error",
            log_ref=str(log_file),
            detail={"eval_kind": eval_kind, "result": res},
            metrics=metrics,
            assertion_diff=diff,
        )
