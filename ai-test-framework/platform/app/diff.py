"""Git Diff 变更识别（§4.2 UT / §4.3 功能更新流程）。"""
import re

_PATH = re.compile(r"^\+\+\+\s+b/(.+)$")
_HUNK = re.compile(r"^@@\s*-\d+(?:,\d+)?\s*\+\d+(?:,\d+)?\s*@@(.*)$")
_FUNC = re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(")


def parse_diff(diff_text: str) -> dict:
    files = []
    cur = None
    hunk_ctx = ""
    for line in (diff_text or "").splitlines():
        m = _PATH.match(line)
        if m:
            path = m.group(1).strip()
            if not path or path == "/dev/null":
                cur = None
                continue
            cur = {"path": path, "added_lines": [], "changed_functions": []}
            files.append(cur)
            continue
        if cur is None:
            continue
        h = _HUNK.match(line)
        if h:
            hunk_ctx = h.group(1).strip()
            fm = _FUNC.search(hunk_ctx)
            if fm and fm.group(1) not in cur["changed_functions"]:
                cur["changed_functions"].append(fm.group(1))
            continue
        code = line[1:] if line.startswith(("+", "-", " ")) else line
        fm = _FUNC.match(code)
        if fm and fm.group(1) not in cur["changed_functions"]:
            cur["changed_functions"].append(fm.group(1))
        if line.startswith("+") and not line.startswith("+++"):
            cur["added_lines"].append(line[1:])
    return {"files": files, "changed_functions": sorted({f for x in files for f in x["changed_functions"]})}


def diff_impact(diff_text: str, case_bindings: dict[str, set[str]]) -> list[str]:
    """定位受影响用例集合（§4.3）：case_id -> 关联真源路径集合。"""
    changed = {f["path"] for f in parse_diff(diff_text)["files"]}
    return sorted(cid for cid, paths in case_bindings.items() if changed & set(paths))
