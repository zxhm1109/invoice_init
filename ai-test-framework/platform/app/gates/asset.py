"""资产门禁（§5.3 资产行）：用例必填字段、脚本绑定 case_id、探索资产结构校验。"""
from .base import register
from ..explore import validate_explore_asset

CASE_REQUIRED = ("id", "title", "precondition", "steps", "expected", "priority", "source")


def _case_required(c, s):
    case = c.get("case") or {}
    missing = [k for k in CASE_REQUIRED if not case.get(k)]
    return (not missing), (f"用例缺字段: {','.join(missing)}" if missing else "用例字段齐全")


def _script_bound(c, s):
    cid = c.get("case_id")
    case_id = (c.get("case") or {}).get("id")
    if not cid:
        return False, "脚本未绑定 case_id"
    if case_id and cid != case_id:
        return False, f"绑定不一致: case_id={cid} != case.id={case_id}"
    return True, f"绑定 {cid}"


def _explore_structure(c, s):
    asset = s.get("explore_asset")
    if not asset:
        return True, "本轮无探索资产"
    if asset.get("status") == "pending":
        return True, "未提供探索输入，资产为占位"
    ok, problems = validate_explore_asset(asset)
    return ok, ("; ".join(problems) if problems else "探索资产结构合法（连通性/依赖闭环/定位器可解析）")


register("asset_case_required_fields", "asset", _case_required)
register("asset_script_bound_case", "asset", _script_bound)
register("asset_explore_structure", "asset", _explore_structure)
