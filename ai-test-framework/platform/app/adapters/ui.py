"""UI 快照执行器 + 分级自愈 + L1–L5 定位金字塔健康度评估（§4.2 / §5.6 / Playwright 2026）。"""
from __future__ import annotations

import json
import re
from difflib import SequenceMatcher
from pathlib import Path

from .base import EnvironmentNotReady, ExecutionOutcome
from ..config import data_dir

AUTO_HEAL_MIN = 0.85   # ≥0.85 自动重跑后固化
HUMAN_HEAL_MIN = 0.50  # 0.50–0.85 人工确认；<0.50 不自治
LOCATOR_HEALTH_MIN = 65.0

_L1_RE = re.compile(r"(data-(?:testid|qa|test|cy)|aria-label|accessibility[_-]?id)", re.I)
_L2_RE = re.compile(r"(getByRole|get_by_role|role\s*=|\[role=)", re.I)
_L3_RE = re.compile(r"(getByLabel|get_by_label|getByText|get_by_text|\[name=|^[A-Za-z][\w-]*$)|^[A-Za-z]*#[A-Za-z][\w-]{1,32}$", re.I)
_L5_RE = re.compile(r"(^xpath=|//\w|nth-child\s*\(|\.nth\s*\(|\s>\s.*>\s|:r[0-9a-z]+:|css-[a-z0-9]{5,}|[a-f0-9]{8,})", re.I)


def classify_locator_tier(locator: str) -> dict:
    """按 L1–L5 定位金字塔给单个定位器定级与赋分（L1=100, L2=85, L3=75, L4=55, L5=20）。"""
    loc = str(locator or "").strip()
    if not loc:
        return {"locator": locator, "tier": "L5", "score": 0, "label": "empty", "brittle": True}
    if _L1_RE.search(loc):
        return {"locator": loc, "tier": "L1", "score": 100, "label": "test-id/accessibility-id", "brittle": False}
    if _L2_RE.search(loc):
        return {"locator": loc, "tier": "L2", "score": 85, "label": "role+accessible-name", "brittle": False}
    if _L5_RE.search(loc):
        return {"locator": loc, "tier": "L5", "score": 20, "label": "xpath/dynamic/positional", "brittle": True}
    if _L3_RE.search(loc):
        return {"locator": loc, "tier": "L3", "score": 75, "label": "stable-id/label/name", "brittle": False}
    if loc.startswith(".") or loc.startswith("["):
        return {"locator": loc, "tier": "L4", "score": 55, "label": "css-class/attr", "brittle": False}
    return {"locator": loc, "tier": "L4", "score": 50, "label": "generic-css", "brittle": True}


def locator_health_audit(locators: list[str], min_score: float = LOCATOR_HEALTH_MIN) -> dict:
    """Playwright / 移动端 L1–L5 定位健康度评分：health_index < 65 建议前端补充 data-qa/data-testid。"""
    items = [classify_locator_tier(loc) for loc in (locators or [])]
    if not items:
        return {
            "health_index": 0.0,
            "ok": False,
            "recommend_data_qa": True,
            "tier_distribution": {"L1": 0, "L2": 0, "L3": 0, "L4": 0, "L5": 0},
            "brittle_locators": [],
            "items": [],
            "recommendation": "无定位器，请优先使用 data-qa / data-testid 或 role+name",
        }
    health_index = round(sum(i["score"] for i in items) / len(items), 2)
    dist = {"L1": 0, "L2": 0, "L3": 0, "L4": 0, "L5": 0}
    brittle = []
    for i in items:
        dist[i["tier"]] += 1
        if i["brittle"]:
            brittle.append(i["locator"])
    low = health_index < min_score
    rec = (
        f"定位健康度偏低 ({health_index} < {min_score})，建议前端补充 data-qa / data-testid 属性以提升至 L1/L2"
        if low
        else f"定位健康度良好 ({health_index} >= {min_score})，层级分布={dist}"
    )
    return {
        "health_index": health_index,
        "ok": not low,
        "recommend_data_qa": low,
        "tier_distribution": dist,
        "brittle_locators": brittle,
        "items": items,
        "recommendation": rec,
    }


def _snapshot(state: dict) -> dict:
    inp = state.get("input") or {}
    snap = inp.get("snapshot")
    if not snap:
        asset = state.get("explore_asset") or {}
        snap = (asset.get("content") or {}).get("snapshot")
    return snap or {}


def _score(target: dict, node: dict) -> float:
    role_w = 0.4 if target.get("role") and target.get("role") == node.get("role") else 0.0
    name_t = str(target.get("name") or "")
    name_n = str(node.get("name") or "")
    name_w = 0.6 * SequenceMatcher(None, name_t.lower(), name_n.lower()).ratio() if name_t and name_n else 0.0
    return round(role_w + name_w, 4)


def heal_candidate(original: dict, snapshot: dict, priority: str = "P1") -> dict:
    """返回分级自愈决策（不修改原候选，可回滚）。"""
    nodes = [n for n in (snapshot.get("nodes") or []) if n.get("visible", True)]
    scored = sorted(
        ((_score(original, n), n) for n in nodes if n.get("selector") != original.get("locator")),
        key=lambda x: x[0],
        reverse=True,
    )
    conf, best = (scored[0] if scored else (0.0, None))
    reason = ""
    if best is None:
        level, reason = "none", "快照中无其他可见候选"
    elif priority == "P0":
        level, reason = "human", "P0 自愈强制人工确认"
    elif conf >= AUTO_HEAL_MIN:
        level, reason = "auto", f"角色/名称相似度 {conf} ≥ {AUTO_HEAL_MIN}"
    elif conf >= HUMAN_HEAL_MIN:
        level, reason = "human", f"置信度 {conf} 处于人工确认区间"
    else:
        level, reason = "none", f"置信度 {conf} < {HUMAN_HEAL_MIN}，不自治"
    return {
        "decision": level,
        "confidence": conf,
        "original_locator": original.get("locator"),
        "new_locator": (best or {}).get("selector"),
        "reason": reason,
        "reversible": True,
    }


class SnapshotUiAdapter:
    name = "snapshot-ui"

    def precheck(self, state: dict) -> list[str]:
        snap = _snapshot(state)
        if not snap.get("nodes"):
            return ["未提供可访问性快照 input.snapshot.nodes（需 Playwright 抓取或导入）"]
        return []

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        snap = _snapshot(state)
        nodes = {n.get("selector"): n for n in (snap.get("nodes") or [])}
        steps = candidate.get("steps") or []
        if not steps and candidate.get("code"):
            steps = [{"action": "locate", "locator": m} for m in re.findall(r"[\"']([#.\[][^\"']+)[\"']", candidate["code"])]
        priority = state.get("priority", "P1")
        locs = []
        snap_locs = list(nodes)
        heals = []
        work = data_dir() / "work" / str(state.get("task_id", "?")).replace("/", "_") / "ui"
        work.mkdir(parents=True, exist_ok=True)
        log_file = work / "last-exec.json"

        for step in steps:
            loc = step.get("locator")
            locs.append(loc)
            node = nodes.get(loc)
            if node and node.get("visible", True):
                continue
            h = heal_candidate({"locator": loc, "role": step.get("role"), "name": step.get("name")}, snap, priority)
            heals.append(h)
            if h["decision"] == "auto":
                step["locator"] = h["new_locator"]
                locs[-1] = h["new_locator"]
            elif h["decision"] == "human":
                log_file.write_text(json.dumps({"steps": steps, "heals": heals}, ensure_ascii=False), encoding="utf-8")
                audit = locator_health_audit(locs)
                return ExecutionOutcome(
                    "human_required", "self_heal_human_confirm", log_ref=str(log_file),
                    detail={"heals": heals, "original_steps": candidate.get("steps"), "locator_health": audit},
                    metrics={"snapshot_locs": snap_locs, "locators": locs, "self_heal": True,
                             "self_heal_confidence": h["confidence"], "locator_health": audit},
                    self_heal_record=h,
                )
            else:
                log_file.write_text(json.dumps({"steps": steps, "heals": heals}, ensure_ascii=False), encoding="utf-8")
                audit = locator_health_audit(locs)
                return ExecutionOutcome(
                    "code_error", "code_error", log_ref=str(log_file),
                    detail={"heals": heals, "locator_health": audit},
                    metrics={"snapshot_locs": snap_locs, "locators": locs, "self_heal": False,
                             "self_heal_confidence": h["confidence"], "locator_health": audit},
                    assertion_diff=f"定位失败且无高置信自愈: {loc} ({h['reason']})",
                )

        auto = [h for h in heals if h["decision"] == "auto"]
        record = auto[0] if auto else None
        if record:
            from ..self_heal import save_heal
            save_heal(state.get("task_id", "?"), record)
        audit = locator_health_audit(locs)
        log_file.write_text(json.dumps({"steps": steps, "heals": heals, "locator_health": audit}, ensure_ascii=False), encoding="utf-8")
        return ExecutionOutcome(
            "self_healed" if record else "pass",
            "self_healed" if record else "pass",
            log_ref=str(log_file),
            detail={"heals": heals, "steps": steps, "locator_health": audit},
            metrics={"snapshot_locs": snap_locs, "locators": locs, "self_heal": bool(record),
                     "self_heal_confidence": (record or {}).get("confidence", 0.0),
                     "locator_health": audit},
            self_heal_record=record,
        )
