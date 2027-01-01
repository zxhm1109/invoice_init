"""确定性 Mock 适配器：用于状态机规则单测与无环境路由演练。"""
import json
import time
from pathlib import Path

from .base import ExecutionOutcome
from ..config import data_dir


class MockAdapter:
    name = "mock"

    def precheck(self, state: dict) -> list[str]:
        return []

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        seq = list(state.get("exec_seq") or [])
        outcome = seq.pop(0) if seq else "pass"
        state["exec_seq"] = seq
        log = data_dir() / "logs" / f"{state.get('task_id', '?')}-mock.json"
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(json.dumps({"outcome": outcome, "candidate": candidate.get("case_id")}, ensure_ascii=False), encoding="utf-8")
        return ExecutionOutcome(
            status=outcome,
            failure_class=outcome,
            log_ref=str(log),
            detail={"mock_sequence_remaining": seq},
            metrics=dict((candidate.get("meta") or {})),
            duration_ms=0.0,
        )
