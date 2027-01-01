"""AI 系统测试专属确定性门禁（对齐 ISTQB CT-AI v2.0 / OWASP ASI 2026 / Lemon Checkpoints）。"""
from __future__ import annotations

from .base import register
from ..ai_eval import audit_oracle_falsifiability, calibrate_judge, evaluate_agent_trajectory, separate_facts_and_questions

JUDGE_MIN_KAPPA = 0.60


def _ai_oracle_falsifiability(c: dict, s: dict):
    m = c.get("meta") or {}
    res = audit_oracle_falsifiability(str(c.get("code") or ""), m.get("assertions"))
    # 若有真实执行存活变异指标，一并要求可证伪杀死 > 0
    if "falsifiable_kills" in m:
        kills = int(m.get("falsifiable_kills") or 0)
        if kills <= 0:
            return False, f"弱预言机：falsifiable_kills={kills}（未能杀死任何变异体）"
    return res["falsifiable"], (
        f"可证伪性通过 (score={res['score']}, asserts={res['assert_count']})"
        if res["falsifiable"]
        else f"弱预言机/不可证伪: {'; '.join(res['issues'] + res['weak_patterns'])}"
    )


def _ai_judge_calibration(c: dict, s: dict):
    m = c.get("meta") or {}
    judge = m.get("judge_calibration")
    if not judge:
        # 未启用 LLM Judge 时通过（鼓励优先确定性校验）
        return True, "未使用未标定 LLM Judge（确定性校验优先）"
    if judge.get("deterministic_overridden"):
        return False, "LLM Judge 试图覆盖确定性校验失败项（违反三层 Rubric 栈）"
    if s.get("priority") == "P0" and judge.get("final_decision_by_judge"):
        return False, "P0 高风险裁决禁止仅由 LLM Judge 终裁，必须人工确认"
    if "human_labels" in judge and "judge_labels" in judge:
        cal = calibrate_judge(
            judge["human_labels"],
            judge["judge_labels"],
            judge.get("human_scores"),
            judge.get("judge_scores"),
            min_kappa=float(judge.get("min_kappa", JUDGE_MIN_KAPPA)),
        )
        return cal["calibrated"], cal["recommendation"]
    kappa = float(judge.get("cohens_kappa", 0) or 0)
    if kappa < JUDGE_MIN_KAPPA:
        return False, f"Judge Cohen's kappa={kappa} < {JUDGE_MIN_KAPPA}，未完成标定禁止放行"
    return True, f"Judge 已标定 (cohens_kappa={kappa})"


def _ai_agent_trajectory(c: dict, s: dict):
    m = c.get("meta") or {}
    trace = m.get("agent_trace")
    expected = m.get("agent_expected")
    if trace is None or expected is None:
        return True, "非 Agent 轨迹任务，跳过轨迹断言"
    res = evaluate_agent_trajectory(trace, expected)
    return res["passed"], (
        f"Agent 三层轨迹断言通过 (score={res['score']}, steps={res['metrics']['steps_count']})"
        if res["passed"]
        else f"Agent 轨迹断言失败: {'; '.join(res['violations'])}"
    )


def _ai_fact_uncertainty_separation(c: dict, s: dict):
    m = c.get("meta") or {}
    req_text = (s.get("input") or {}).get("requirement", "")
    if "facts" in m or "open_questions" in m or req_text:
        sep = separate_facts_and_questions(req_text, m.get("facts"), m.get("open_questions"))
        blocking = sep["blocking_unresolved"]
        if blocking and s.get("priority") in ("P0", "P1"):
            return False, f"存在 {len(blocking)} 项未裁决的阻塞待确认规则（需产品/人工确认，禁止 AI 臆断）: {blocking[0]['question']}"
        return True, f"事实({len(sep['facts'])})与待确认({len(sep['open_questions'])})已清晰分离，无未裁决阻塞项"
    return True, "无需求歧义输入"


register("ai_oracle_falsifiability", "ai", _ai_oracle_falsifiability, types={"ai"})
register("ai_judge_calibration", "ai", _ai_judge_calibration, types={"ai"})
register("ai_agent_trajectory", "ai", _ai_agent_trajectory, types={"ai"})
register("ai_fact_uncertainty_separation", "ai", _ai_fact_uncertainty_separation, types={"ai"})
