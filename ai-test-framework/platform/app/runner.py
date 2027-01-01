"""单环境串行执行器（§3 / §5.4）：串行队列 + 环境预检 + 结构化结果 + 失败分类 + 幂等键 + SQLite/JSONL 双写。"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from pathlib import Path
from typing import Dict, Optional

from . import db
from .adapters.base import (
    ContractUnknown,
    EnvironmentNotReady,
    ExecutionAdapter,
    ExecutionOutcome,
    PreconditionFailed,
)
from .adapters.mock import MockAdapter
from .config import data_dir
from .settings import get_effective_settings

DEFAULT_EXECUTION_MODE = "mock"  # 未显式配置适配器时默认 mock；可在本地设置中切换为 real


def _records_path() -> Path:
    return data_dir() / "exec_records.jsonl"


def _cache_path() -> Path:
    return data_dir() / "exec_cache.json"


def _read_cache() -> dict:
    p = _cache_path()
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def _write_cache(cache: dict) -> None:
    _cache_path().write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")


def outcome_to_result(outcome: ExecutionOutcome) -> dict:
    return {
        "status": outcome.status,
        "failure_class": outcome.failure_class or outcome.status,
        "log_ref": outcome.log_ref,
        "detail": outcome.detail,
        "metrics": outcome.metrics,
        "assertion_diff": outcome.assertion_diff,
        "stack": outcome.stack,
        "duration_ms": outcome.duration_ms,
        "token_cost": outcome.token_cost,
        "self_heal_record": outcome.self_heal_record,
    }


class SerialQueue:
    """单环境串行队列：锁保证同一环境同时只有一个执行动作，避免数据互相污染。"""

    def __init__(self, adapters: Optional[Dict[str, ExecutionAdapter]] = None):
        self._lock = threading.Lock()
        self._adapters = dict(adapters or {})

    def register(self, task_type: str, adapter: ExecutionAdapter) -> None:
        self._adapters[task_type] = adapter

    def _select(self, state: dict) -> ExecutionAdapter:
        injected = state.get("adapter")
        if injected is not None and hasattr(injected, "run"):
            return injected
        inp = state.get("input") or {}
        explicit = inp.get("adapter")
        if explicit in ("real", "mock"):
            mode = explicit
        elif "execution_mode" in inp and inp.get("execution_mode") in ("real", "mock"):
            mode = inp.get("execution_mode")
        else:
            try:
                mode = get_effective_settings(mask_secrets=False).get("default_execution_mode", DEFAULT_EXECUTION_MODE)
            except Exception:
                mode = DEFAULT_EXECUTION_MODE
        if mode == "mock" or inp.get("mock_exec_sequence"):
            return MockAdapter()

        ttype = state.get("task_type", "api")
        if ttype in self._adapters:
            return self._adapters[ttype]

        # 默认真实适配器（按需加载，缺依赖时由 precheck 报 env_error）
        from .adapters.ai import AIEvalAdapter
        from .adapters.api import HttpApiAdapter
        from .adapters.ui import SnapshotUiAdapter
        from .adapters.ut import PyTestAdapter

        return {
            "ut": PyTestAdapter(),
            "api": HttpApiAdapter(),
            "ui": SnapshotUiAdapter(),
            "ai": AIEvalAdapter(),
        }[ttype]

    def submit(self, state: dict) -> dict:
        """执行一次受控执行；同 idempotency_key + exec_count 不重复执行。"""
        with self._lock:
            task_id = state.get("task_id", "?")
            count = int(state.get("exec_count", 0) or 0) + 1
            cand = state.get("candidates", [{}])[-1] if state.get("candidates") else {}
            idem_key = str(state.get("idempotency_key", "") or "")
            cand_hash = hashlib.sha256(json.dumps(cand, ensure_ascii=False, default=str, sort_keys=True).encode("utf-8")).hexdigest()[:12]
            inp_hash = hashlib.sha256(json.dumps(state.get("input") or {}, ensure_ascii=False, default=str, sort_keys=True).encode("utf-8")).hexdigest()[:12]
            key = f"{task_id}:{idem_key}:{count}:{inp_hash}:{cand_hash}"
            cache = _read_cache()
            if idem_key and key in cache:
                outcome = ExecutionOutcome(**cache[key])
                replay = True
            else:
                adapter = self._select(state)
                t0 = time.perf_counter()
                try:
                    problems = adapter.precheck(state)
                    if problems:
                        raise EnvironmentNotReady("; ".join(problems))
                    outcome = adapter.run(state.get("candidates", [{}])[-1] if state.get("candidates") else {}, state)
                except EnvironmentNotReady as e:
                    outcome = ExecutionOutcome("env_error", "env_error", detail={"reason": str(e)}, stack=str(e))
                except PreconditionFailed as e:
                    outcome = ExecutionOutcome("precondition_error", "precondition_error", detail={"reason": str(e)}, stack=str(e))
                except ContractUnknown as e:
                    outcome = ExecutionOutcome("contract_unknown", "contract_unknown", detail={"reason": str(e)}, stack=str(e))
                except AssertionError as e:
                    outcome = ExecutionOutcome("code_error", "code_error", assertion_diff=str(e), stack=str(e))
                except Exception as e:  # 代码/脚本异常归 code_error，不混淆环境类
                    outcome = ExecutionOutcome("code_error", "code_error", stack=f"{type(e).__name__}: {e}")
                outcome.duration_ms = round((time.perf_counter() - t0) * 1000, 2)
                outcome.failure_class = outcome.failure_class or outcome.status
                if not outcome.log_ref:
                    outcome.log_ref = f"logs/{task_id}/exec-{count}.json"
                cache[key] = {
                    "status": outcome.status,
                    "failure_class": outcome.failure_class,
                    "log_ref": outcome.log_ref,
                    "detail": outcome.detail,
                    "metrics": outcome.metrics,
                    "assertion_diff": outcome.assertion_diff,
                    "stack": outcome.stack,
                    "duration_ms": outcome.duration_ms,
                    "token_cost": outcome.token_cost,
                    "self_heal_record": outcome.self_heal_record,
                }
                _write_cache(cache)
                replay = False

            rec = {
                "ts": round(time.time(), 3),
                "task_id": task_id,
                "exec_count": count,
                "adapter": self._select(state).__class__.__name__,
                "idempotency_key": state.get("idempotency_key", ""),
                "replay": replay,
                **outcome_to_result(outcome),
            }
            try:
                db.insert_exec_record(rec)
            except Exception:
                pass
            with open(_records_path(), "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            return {
                "exec_seq": list(state.get("exec_seq") or []),
                "exec_count": count,
                "exec_result": outcome_to_result(outcome),
            }


def read_exec_records(task_id: Optional[str] = None) -> list[dict]:
    p = _records_path()
    file_rows = []
    if p.exists():
        file_rows = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
        if task_id is not None:
            file_rows = [r for r in file_rows if r.get("task_id") == task_id]
    db_rows = db.list_exec_records_db(task_id)
    if not file_rows:
        return db_rows
    if not db_rows:
        return file_rows
    seen = set()
    merged = []
    for r in file_rows + db_rows:
        k = (r.get("ts"), r.get("task_id"), r.get("exec_count"), r.get("status"), r.get("replay"))
        if k not in seen:
            seen.add(k)
            merged.append(r)
    merged.sort(key=lambda x: (float(x.get("ts", 0) or 0), int(x.get("exec_count", 0) or 0)))
    return merged


def purge_exec_records(task_id: str) -> int:
    """删除任务时同步清理兼容 JSONL 执行流水，防止同 ID 任务删除重建后残留旧记录。"""
    import os
    import tempfile

    p = _records_path()
    if not p.exists():
        return 0
    kept: list[str] = []
    removed = 0
    for line in p.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        try:
            rec = json.loads(line)
        except Exception:
            kept.append(line)
            continue
        if rec.get("task_id") == task_id:
            removed += 1
        else:
            kept.append(line)
    if removed > 0:
        fd, tmp = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(("\n".join(kept) + "\n") if kept else "")
            os.replace(tmp, p)
        except BaseException:
            if os.path.exists(tmp):
                os.unlink(tmp)
            raise
    return removed
