"""功能更新影响分析（§4.3）：diff → 定位受影响用例 → 意图变/不变/废弃三分支。"""
from __future__ import annotations

from .diff import diff_impact


def analyze_impact(
    diff_text: str,
    case_bindings: dict[str, list[str] | set[str]],
    intent_changed: set[str] | list[str] | None = None,
    deprecated: set[str] | list[str] | None = None,
) -> dict:
    affected = diff_impact(diff_text, {k: set(v) for k, v in case_bindings.items()})
    changed = set(intent_changed or [])
    dep = set(deprecated or [])
    actions = {}
    for cid in affected:
        if cid in dep:
            actions[cid] = {"action": "deprecate", "detail": "功能废弃 → 用例 deprecated，脚本归档"}
        elif cid in changed:
            actions[cid] = {"action": "update_case_version", "detail": "意图变化 → ID 不变，版本+1，同步更新/重新生成脚本"}
        else:
            actions[cid] = {"action": "repair_loop", "detail": "意图不变 → 脚本失败按 code_error 走修复循环"}
    return {"affected": affected, "actions": actions, "regression_tasks": affected}
