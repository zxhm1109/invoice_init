"""通用门禁：输出格式、修复越界、空文件/异常大小（§5.3 通用行）。"""
from .base import register

CASE_REQUIRED = ("id", "title", "precondition", "steps", "expected", "priority", "source")
MAX_CODE_BYTES = 512 * 1024


def _output_format(candidate: dict, state: dict):
    code = candidate.get("code")
    case = candidate.get("case") or {}
    missing = [k for k in CASE_REQUIRED if not case.get(k)]
    if not isinstance(code, str) or not code.strip():
        return False, "code 为空或非字符串"
    if missing:
        return False, f"用例缺字段: {','.join(missing)}"
    if not candidate.get("case_id"):
        return False, "candidate 缺 case_id"
    return True, "格式合法"


def _repair_scope(candidate: dict, state: dict):
    touched = set(candidate.get("touched") or [])
    allowed = set(candidate.get("allowed_scope") or [])
    extra = sorted(touched - allowed)
    if extra:
        return False, f"修复越界: {','.join(extra)}"
    return True, "修复未越界"


def _file_sanity(candidate: dict, state: dict):
    code = candidate.get("code") or ""
    n = len(code.encode("utf-8"))
    if n == 0:
        return False, "空文件"
    if n > MAX_CODE_BYTES:
        return False, f"异常大小: {n}B > {MAX_CODE_BYTES}B"
    return True, f"{n}B"


register("output_format", "common", _output_format)
register("repair_scope", "common", _repair_scope)
register("file_sanity", "common", _file_sanity)
