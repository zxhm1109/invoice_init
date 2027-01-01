"""UI 门禁（§5.3 + Playwright 2026）：快照 grounding、禁止固定 sleep、定位器可解析、自愈置信度分级、
L1–L5 定位金字塔健康度、防 Green-Pipeline Lie（禁止静默跳步/删断言/吞异常）。
"""
import re

from .base import register
from ..adapters.ui import LOCATOR_HEALTH_MIN, locator_health_audit

SELF_HEAL_AUTO_MIN = 0.85   # §5.6：≥0.85 自动重跑后固化
_FIXED_SLEEP = re.compile(r"(waitForTimeout\s*\(|wait_for_timeout\s*\(|time\.sleep\s*\(|page\.sleep\s*\()")
_GREEN_LIE_PATTERNS = (
    (re.compile(r"\b(?:test|it|describe)\.skip\s*\(", re.I), "检测到静默跳过 test/it.skip"),
    (re.compile(r"\b(?:test|it)\.fixme\s*\(", re.I), "检测到静默跳过 test/it.fixme"),
    (re.compile(r"\bpytest\.mark\.skip\b|\bpytest\.skip\s*\(", re.I), "检测到静默跳过 pytest.skip"),
    (re.compile(r"except\s*(?:Exception)?\s*:\s*\n\s*pass\b"), "检测到静默吞异常 except: pass"),
    (re.compile(r"expect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\)|\bassert\s+True\b", re.I), "检测到恒真/删断言假绿"),
)


def _snapshot_grounding(c, s):
    m = c.get("meta") or {}
    snap = set(m.get("snapshot_locs") or [])
    locs = m.get("locators") or []
    if not locs:
        return False, "无定位器"
    ung = [x for x in locs if x not in snap]
    if ung:
        return False, f"未 grounded 定位器: {','.join(map(str, ung))}"
    return True, f"{len(locs)} 个定位器均来自可访问性快照"


def _no_fixed_sleep(c, s):
    code = str(c.get("code") or "")
    hit = _FIXED_SLEEP.search(code)
    return hit is None, ("禁止固定 sleep/waitForTimeout" if hit else "无固定等待")


def _locator_resolvable(c, s):
    locs = (c.get("meta") or {}).get("locators") or []
    bad = [x for x in locs if not isinstance(x, str) or not x.strip()]
    return (not bad), (f"不可解析定位器: {bad}" if bad else "定位器可解析")


def _self_heal_confidence(c, s):
    m = c.get("meta") or {}
    if not m.get("self_heal"):
        return True, "未触发自愈"
    conf = float(m.get("self_heal_confidence", 0) or 0)
    if s.get("priority") == "P0":
        return False, f"P0 自愈强制人工确认 (confidence={conf})"
    if conf < SELF_HEAL_AUTO_MIN:
        return False, f"自愈置信度 {conf} < {SELF_HEAL_AUTO_MIN}，不可自动固化"
    return True, f"自愈置信度 {conf} 可固化"


def _locator_health_pyramid(c, s):
    m = c.get("meta") or {}
    locs = m.get("locators") or []
    if not locs:
        return False, "无定位器，无法计算 L1–L5 健康度"
    audit = m.get("locator_health") or locator_health_audit(locs)
    default_min = LOCATOR_HEALTH_MIN
    try:
        from ..settings import get_effective_settings
        default_min = float(get_effective_settings(mask_secrets=False).get("ui_locator_health_min", LOCATOR_HEALTH_MIN))
    except Exception:
        pass
    threshold = float((s.get("input") or {}).get("locator_health_min", default_min))
    if audit["health_index"] < threshold:
        return False, audit["recommendation"]
    if s.get("priority") == "P0" and audit["tier_distribution"]["L5"] > 0:
        return False, f"P0 用例禁止使用 L5 脆弱定位器: {audit['brittle_locators']}"
    return True, audit["recommendation"]


def _no_silent_skip(c, s):
    code = str(c.get("code") or "")
    if (c.get("meta") or {}).get("silently_skipped"):
        return False, "检测到静默跳步标记（阻断 Green-Pipeline Lie）"
    for pat, desc in _GREEN_LIE_PATTERNS:
        if pat.search(code):
            return False, f"阻断 Green-Pipeline Lie：{desc}"
    return True, "无静默跳步/删断言/吞异常"


register("ui_snapshot_grounding", "ui", _snapshot_grounding, types={"ui"})
register("ui_no_fixed_sleep", "ui", _no_fixed_sleep, types={"ui"})
register("ui_locator_resolvable", "ui", _locator_resolvable, types={"ui"})
register("ui_self_heal_confidence", "ui", _self_heal_confidence, types={"ui"})
register("ui_locator_health_pyramid", "ui", _locator_health_pyramid, types={"ui"})
register("ui_no_silent_skip", "ui", _no_silent_skip, types={"ui"})
