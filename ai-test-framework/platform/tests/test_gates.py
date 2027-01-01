"""门禁框架单测：可插拔注册表 + 各门禁确定性判定（§5.3 / §11 门禁覆盖）。"""
import pytest

from app.gates import gates_for, register, run_gates, unregister
from app.llm import default_candidate


def _cand(ttype, **meta_over):
    c = default_candidate({"task_type": ttype, "task_id": "G"})
    c["meta"].update(meta_over)
    return c


def _by_id(results):
    return {r.gate_id: r for r in results}


# ---------- 可插拔（阶段0 验收：门禁框架可插拔） ----------

def test_custom_gate_pluggable():
    register("demo_gate", "demo", lambda c, s: (False, "演示失败"), types={"ut"})
    try:
        assert "demo_gate" in gates_for("ut")
        assert "demo_gate" not in gates_for("api")
        res = _by_id(run_gates("ut", _cand("ut"), {"priority": "P1"}))
        assert res["demo_gate"].passed is False
        assert res["demo_gate"].detail == "演示失败"
        assert res["demo_gate"].layer == "demo"
    finally:
        unregister("demo_gate")
    assert "demo_gate" not in gates_for("ut")


def test_duplicate_gate_rejected():
    with pytest.raises(ValueError, match="GATE_DUPLICATE"):
        register("output_format", "common", lambda c, s: (True, ""))


def test_type_scoped_gates_not_cross_applied():
    ut_ids = set(gates_for("ut"))
    api_ids = set(gates_for("api"))
    assert {"ut_build", "ut_mutation"} <= ut_ids
    assert "ut_build" not in api_ids
    assert {"api_contract", "api_assertion_effectiveness"} <= api_ids
    assert "api_contract" not in ut_ids
    # 通用+资产门禁对全部类型生效
    assert {"output_format", "repair_scope", "asset_case_required_fields"} <= ut_ids & api_ids


# ---------- 通用门禁 ----------

def test_output_format_rejects_empty_code():
    c = _cand("api")
    c["code"] = "   "
    res = _by_id(run_gates("api", c, {}))
    assert res["output_format"].passed is False


def test_output_format_rejects_missing_case_field():
    c = _cand("api")
    del c["case"]["expected"]
    res = _by_id(run_gates("api", c, {}))
    assert res["output_format"].passed is False
    assert "expected" in res["output_format"].detail


def test_repair_scope_blocks_out_of_scope():
    c = _cand("api")
    c["touched"] = ["script", "infra/prod.yaml"]
    res = _by_id(run_gates("api", c, {}))
    assert res["repair_scope"].passed is False
    assert "infra/prod.yaml" in res["repair_scope"].detail


def test_file_sanity_passes_default():
    res = _by_id(run_gates("api", _cand("api"), {}))
    assert res["file_sanity"].passed is True


# ---------- UT 门禁 ----------

def test_ut_flakiness_fails_on_flaky_run():
    res = _by_id(run_gates("ut", _cand("ut", flaky_runs=2), {}))
    assert res["ut_flakiness"].passed is False


def test_ut_coverage_and_mutation_thresholds():
    res = _by_id(run_gates("ut", _cand("ut", coverage_delta=0.0, mutation_kill_rate=0.8), {}))
    assert res["ut_coverage"].passed is False
    res2 = _by_id(run_gates("ut", _cand("ut", coverage_delta=0.1, mutation_kill_rate=0.3), {}))
    assert res2["ut_mutation"].passed is False


def test_ut_build_and_pass_failures():
    res = _by_id(run_gates("ut", _cand("ut", build_ok=False, passed=False), {}))
    assert res["ut_build"].passed is False
    assert res["ut_pass"].passed is False


# ---------- API 门禁 ----------

def test_api_contract_and_self_contained():
    res = _by_id(run_gates("api", _cand("api", contract_match=False, self_contained=False), {}))
    assert res["api_contract"].passed is False
    assert res["api_precondition_self_contained"].passed is False


def test_api_assertion_requires_business_field():
    c = _cand("api")
    c["meta"]["business_fields"] = []
    res = _by_id(run_gates("api", c, {}))
    assert res["api_assertion_effectiveness"].passed is False

    c2 = _cand("api")
    c2["code"] = "def t():\n    x = 1\n"
    res2 = _by_id(run_gates("api", c2, {}))
    assert res2["api_assertion_effectiveness"].passed is False


# ---------- UI 门禁 ----------

def test_ui_no_fixed_sleep():
    c = _cand("ui")
    c["code"] = "async def t(page):\n    await page.wait_for_timeout(3000)\n"
    res = _by_id(run_gates("ui", c, {"priority": "P1"}))
    assert res["ui_no_fixed_sleep"].passed is False


def test_ui_snapshot_grounding():
    c = _cand("ui", locators=["#ghost"])
    res = _by_id(run_gates("ui", c, {"priority": "P1"}))
    assert res["ui_snapshot_grounding"].passed is False


def test_ui_self_heal_confidence_tiers():
    # P0 强制人工
    res_p0 = _by_id(run_gates("ui", _cand("ui", self_heal=True, self_heal_confidence=0.95), {"priority": "P0"}))
    assert res_p0["ui_self_heal_confidence"].passed is False
    # P1 高置信可固化
    res_hi = _by_id(run_gates("ui", _cand("ui", self_heal=True, self_heal_confidence=0.9), {"priority": "P1"}))
    assert res_hi["ui_self_heal_confidence"].passed is True
    # P1 低置信不自治
    res_lo = _by_id(run_gates("ui", _cand("ui", self_heal=True, self_heal_confidence=0.4), {"priority": "P1"}))
    assert res_lo["ui_self_heal_confidence"].passed is False


# ---------- 资产门禁 ----------

def test_asset_script_binding():
    c = _cand("api")
    c["case_id"] = "TC-OTHER"
    res = _by_id(run_gates("api", c, {}))
    assert res["asset_script_bound_case"].passed is False


def test_asset_explore_structure_pending_is_allowed():
    state = {"explore_asset": {"type": "api", "mode": "local", "status": "pending"}}
    res = _by_id(run_gates("api", _cand("api"), state))
    assert res["asset_explore_structure"].passed is True
