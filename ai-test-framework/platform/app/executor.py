"""阶段0 兼容入口：确定性序列执行；阶段1–3 真实执行由 runner.SerialQueue 驱动。"""
from .adapters.base import ExecutionOutcome
from .adapters.mock import MockAdapter

VALID_OUTCOMES = ("pass", "code_error", "env_error", "precondition_error", "contract_unknown", "self_healed")


def execute(state: dict) -> dict:
    adapter = MockAdapter()
    outcome = adapter.run({}, state)
    return {
        "exec_seq": list(state.get("exec_seq") or []),
        "exec_count": int(state.get("exec_count", 0) or 0) + 1,
        "exec_result": {
            "status": outcome.status,
            "failure_class": outcome.failure_class,
            "self_healed": outcome.status == "self_healed",
            "log_ref": outcome.log_ref,
            "detail": outcome.detail,
            "metrics": outcome.metrics,
        },
    }
