"""API 门禁（§5.3）：契约符合性、前置自包含、断言有效性（断言引用业务字段）。"""
from .base import register

HAS_ASSERT = "assert"


def _contract(c, s):
    m = c.get("meta") or {}
    return bool(m.get("contract_match")), "contract_match=%s" % m.get("contract_match")


def _self_contained(c, s):
    m = c.get("meta") or {}
    ok = bool(m.get("self_contained"))
    return ok, "前置自包含=%s（禁止假设环境既有数据）" % ok


def _assertion(c, s):
    code = str(c.get("code") or "")
    fields = (c.get("meta") or {}).get("business_fields") or []
    if HAS_ASSERT not in code:
        return False, "无断言"
    if not fields:
        return False, "断言未引用业务字段"
    return True, f"业务字段={','.join(map(str, fields))}"


register("api_contract", "api", _contract, types={"api"})
register("api_precondition_self_contained", "api", _self_contained, types={"api"})
register("api_assertion_effectiveness", "api", _assertion, types={"api"})
