"""治理（§5.6 + 2026 AI 工程治理）：Flaky 隔离、dormant 清理、回归集裁剪、Token 成本劣化卡点、AI 产出漏斗、代码真源接地核验。"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Optional, Sequence

COST_REGRESSION_THRESHOLD = 0.15  # 2026 CI 工程实践：Token 成本较基线劣化 >15% 告警/卡点


def detect_flaky(records: list[dict], min_runs: int = 3) -> list[dict]:
    """同一 case_id 多次执行结果不一致 → 标记隔离（不混入功能缺陷）。"""
    by_case = defaultdict(list)
    for r in records:
        cid = (r.get("detail") or {}).get("case_id") or r.get("case_id")
        st = r.get("status")
        if cid and st:
            by_case[cid].append(st)
    out = []
    for cid, statuses in sorted(by_case.items()):
        if len(statuses) >= min_runs and len(set(statuses)) > 1:
            out.append({"case_id": cid, "runs": len(statuses), "statuses": statuses, "action": "quarantine"})
    return out


def default_regression_set(cases: list[dict], changed_paths: set[str] | None = None, recent_change_tag: str = "recent") -> list[str]:
    """默认回归集只含 P0 + 近期变更关联（§5.5）。"""
    changed = set(changed_paths or [])
    ids = []
    for c in cases:
        if c.get("status") == "deprecated" or c.get("dormant"):
            continue
        if c.get("priority") == "P0" or (changed & set(c.get("sources") or [])) or c.get("change_tag") == recent_change_tag:
            ids.append(c["id"])
    return ids


def dormant_cases(cases: list[dict], hit_counts: dict[str, int], min_hits: int = 1) -> list[str]:
    return [c["id"] for c in cases if hit_counts.get(c["id"], 0) < min_hits and c.get("priority") in ("P2", "P3")]


def cost_summary(exec_records: list[dict], tasks: list[dict] | None = None) -> dict:
    """成本报表（§13）：Token 消耗、零模型调用重放统计。"""
    by_type = defaultdict(int)
    total_tokens = 0
    for t in (tasks or []):
        st = t.get("state") or {}
        tok = int(st.get("tokens") or 0)
        total_tokens += tok
        by_type[t.get("type", "unknown")] += tok
    zero_model = sum(1 for r in exec_records if r.get("replay") or (r.get("adapter") == "MockAdapter"))
    return {
        "total_tokens": total_tokens,
        "by_type": dict(by_type),
        "executions": len(exec_records),
        "zero_model_replays": zero_model,
    }


def check_cost_regression(
    current_tokens: float,
    baseline_tokens: float,
    threshold: float = COST_REGRESSION_THRESHOLD,
) -> Dict[str, Any]:
    """Token 成本劣化 CI 卡点：相对基线增幅 > threshold（默认 15%）触发告警或阻断。"""
    base = float(baseline_tokens)
    cur = float(current_tokens)
    if base <= 0:
        return {
            "ok": True,
            "alert": False,
            "regression_ratio": 0.0,
            "current_tokens": cur,
            "baseline_tokens": base,
            "threshold": threshold,
            "detail": "无有效历史基线，跳过成本劣化判定",
        }
    ratio = round((cur - base) / base, 4)
    alert = ratio > threshold
    return {
        "ok": not alert,
        "alert": alert,
        "regression_ratio": ratio,
        "current_tokens": cur,
        "baseline_tokens": base,
        "threshold": threshold,
        "detail": (
            f"Token 成本较基线劣化 +{ratio * 100:.1f}%（超过阈值 {threshold * 100:.0f}%），触发 CI 卡点"
            if alert
            else f"Token 成本变化 {ratio * 100:+.1f}%（阈值 {threshold * 100:.0f}% 内）"
        ),
    }


def ai_funnel_metrics(tasks: Sequence[Dict[str, Any]] | None = None) -> Dict[str, Any]:
    """AI 产出有效性漏斗：总任务 → 过门禁 → 首轮执行通过 → 可证伪变异杀死 → 最终采纳。"""
    items = list(tasks or [])
    total = len(items)
    gate_passed = 0
    exec_passed = 0
    falsifiable_ok = 0
    accepted = 0
    escalated = 0
    total_tokens = 0
    for t in items:
        st = t.get("state") or {}
        total_tokens += int(st.get("tokens") or 0)
        if t.get("status") == "ACCEPTED":
            accepted += 1
        if t.get("status") == "WAIT_HUMAN":
            escalated += 1
        gates = st.get("gate_results") or []
        if gates and gates[-1].get("passed"):
            gate_passed += 1
        er = st.get("exec_result") or {}
        if er.get("status") in ("pass", "self_healed"):
            exec_passed += 1
        m = er.get("metrics") or {}
        if m.get("falsifiable_kills", 0) > 0 or (m.get("mutation_kill_rate", 0) >= 0.5):
            falsifiable_ok += 1

    def _rate(a: int) -> Optional[float]:
        return round(a / total, 4) if total else None

    return {
        "total_tasks": total,
        "gate_passed": gate_passed,
        "exec_passed": exec_passed,
        "falsifiable_killed": falsifiable_ok,
        "accepted": accepted,
        "escalated_to_human": escalated,
        "gate_pass_rate": _rate(gate_passed),
        "exec_pass_rate": _rate(exec_passed),
        "falsifiable_rate": _rate(falsifiable_ok),
        "acceptance_rate": _rate(accepted),
        "human_escalation_rate": _rate(escalated),
        "total_tokens": total_tokens,
    }


def repo_grounded_rubric(
    cited_symbols: Sequence[str],
    repo_symbols: Sequence[str],
    required_anchors: Sequence[str] | None = None,
) -> Dict[str, Any]:
    """代码真源接地核验（Repo-Grounded Rubric）：验证 AI 生成的断言/用例引用是否真实存在于仓库/契约真源。"""
    known = set(str(x).strip() for x in (repo_symbols or []) if str(x).strip())
    cited = [str(x).strip() for x in (cited_symbols or []) if str(x).strip()]
    missing = [x for x in cited if x not in known]
    required = [str(x).strip() for x in (required_anchors or []) if str(x).strip()]
    uncovered = [x for x in required if x not in cited]
    ok = len(missing) == 0 and len(uncovered) == 0 and (len(cited) > 0 or len(required) == 0)
    return {
        "ok": ok,
        "grounded": len(missing) == 0,
        "cited_count": len(cited),
        "ungrounded_symbols": missing,
        "missing_required_anchors": uncovered,
    }
