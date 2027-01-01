"""单人本地 SQLite 持久化层（标准库 sqlite3，零外部数据库依赖）。

设计原则（面向单人本地使用）：
1. 数据库路径始终跟随当前 `data_dir() / 'aitf_local.db'`，支持多测试目录隔离不串库；
2. WAL 模式 + 线程锁保护，本机单人 FastAPI 多线程并发读写安全；
3. 自动初始化 `db/schema.sqlite.sql`，首次发现历史 JSON 数据时支持按需导入；
4. 同时保留轻量兼容方法，支撑任务/门禁/执行/审计/缺陷/自愈/知识库/本地设置统一入库。
"""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from .config import PACKAGE_ROOT, data_dir

_DB_LOCK = threading.RLock()
_SCHEMA_PATH = PACKAGE_ROOT / "db" / "schema.sqlite.sql"


def db_path() -> Path:
    return data_dir() / "aitf_local.db"


def _connect() -> sqlite3.Connection:
    p = db_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(p), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA foreign_keys = OFF;")  # 允许任务删除/测试隔离灵活写入
    _ensure_schema(conn)
    return conn


def _ensure_schema(conn: sqlite3.Connection) -> None:
    if _SCHEMA_PATH.exists():
        conn.executescript(_SCHEMA_PATH.read_text(encoding="utf-8"))
    else:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS local_setting (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT DEFAULT '');
            CREATE TABLE IF NOT EXISTS task (id TEXT PRIMARY KEY, project_id TEXT DEFAULT 'local-default', type TEXT NOT NULL, source TEXT DEFAULT '', priority TEXT DEFAULT 'P1', status TEXT NOT NULL, reason TEXT DEFAULT '', human_decision TEXT, task_json TEXT NOT NULL, state_json TEXT DEFAULT '{}', idempotency_key TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS test_case (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_id TEXT DEFAULT 'local-default', title TEXT NOT NULL, precondition TEXT DEFAULT '', steps_json TEXT NOT NULL, expected TEXT DEFAULT '', priority TEXT DEFAULT 'P1', source TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', version INTEGER NOT NULL DEFAULT 1);
            CREATE TABLE IF NOT EXISTS test_script (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, case_id TEXT NOT NULL, framework TEXT NOT NULL, code TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, last_gate_passed INTEGER, last_exec_status TEXT DEFAULT '', last_gate_json TEXT DEFAULT '{}', last_exec_json TEXT DEFAULT '{}');
            CREATE TABLE IF NOT EXISTS explore_asset (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_id TEXT DEFAULT 'local-default', type TEXT NOT NULL, mode TEXT DEFAULT 'skip', content_json TEXT NOT NULL, confidence REAL, status TEXT NOT NULL DEFAULT 'draft');
            CREATE TABLE IF NOT EXISTS gate_record (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, candidate_id TEXT DEFAULT '', layer TEXT NOT NULL, gate_id TEXT NOT NULL, passed INTEGER NOT NULL, detail TEXT DEFAULT '', detail_json TEXT DEFAULT '{}', created_at TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS exec_record (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, case_id TEXT DEFAULT '', exec_count INTEGER NOT NULL DEFAULT 1, adapter TEXT DEFAULT '', status TEXT NOT NULL, failure_class TEXT DEFAULT '', log_ref TEXT DEFAULT '', duration_ms REAL DEFAULT 0, token_cost INTEGER DEFAULT 0, replay INTEGER DEFAULT 0, record_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS defect_candidate (id TEXT PRIMARY KEY, source TEXT NOT NULL, task_id TEXT DEFAULT '', detail TEXT NOT NULL, status TEXT NOT NULL DEFAULT '待核实', note TEXT DEFAULT '', created_at REAL NOT NULL, updated_at REAL);
            CREATE TABLE IF NOT EXISTS self_heal_record (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, original_locator TEXT DEFAULT '', new_locator TEXT DEFAULT '', confidence REAL DEFAULT 0, reason TEXT DEFAULT '', record_json TEXT NOT NULL, rolled_back INTEGER NOT NULL DEFAULT 0, rolled_back_at REAL, created_at REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS knowledge_item (id TEXT PRIMARY KEY, title TEXT NOT NULL, failure_feature TEXT NOT NULL, repair_action TEXT NOT NULL, tags_json TEXT DEFAULT '[]', gate_result TEXT DEFAULT '{}', hit_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, task_id TEXT NOT NULL, event TEXT NOT NULL, detail_json TEXT NOT NULL DEFAULT '{}');
            """
        )
    conn.commit()


@contextmanager
def connection() -> Iterator[sqlite3.Connection]:
    with _DB_LOCK:
        conn = _connect()
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------- 本地设置键值 ----------

def get_setting(key: str, default: Any = None) -> Any:
    with connection() as conn:
        row = conn.execute("SELECT value_json FROM local_setting WHERE key = ?", (key,)).fetchone()
        if not row:
            return default
        try:
            return json.loads(row["value_json"])
        except Exception:
            return default


def set_setting(key: str, value: Any) -> None:
    with connection() as conn:
        conn.execute(
            "INSERT INTO local_setting(key, value_json, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
            (key, json.dumps(value, ensure_ascii=False), _now_iso()),
        )


def delete_setting(key: str) -> None:
    with connection() as conn:
        conn.execute("DELETE FROM local_setting WHERE key = ?", (key,))


# ---------- 任务与关联资产/门禁 ----------

def upsert_task(task: dict) -> None:
    tid = task["id"]
    st = task.get("state") or {}
    now = _now_iso()
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO task(id, project_id, type, source, priority, status, reason, human_decision,
                             task_json, state_json, idempotency_key, created_at, updated_at)
            VALUES (?, 'local-default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                type=excluded.type,
                source=excluded.source,
                priority=excluded.priority,
                status=excluded.status,
                reason=excluded.reason,
                human_decision=excluded.human_decision,
                task_json=excluded.task_json,
                state_json=excluded.state_json,
                idempotency_key=excluded.idempotency_key,
                updated_at=excluded.updated_at
            """,
            (
                tid,
                task.get("type", "api"),
                task.get("source", ""),
                task.get("priority", "P1"),
                task.get("status", "CREATED"),
                task.get("reason", ""),
                task.get("human_decision"),
                json.dumps(task, ensure_ascii=False),
                json.dumps(st, ensure_ascii=False),
                task.get("idempotency_key", ""),
                task.get("created_at") or now,
                now,
            ),
        )
        # 同步用例与脚本资产
        cands = st.get("candidates") or []
        gates = st.get("gate_results") or []
        last_gate = gates[-1] if gates else {}
        exec_res = st.get("exec_result") or {}
        for idx, cand in enumerate(cands):
            cid = cand.get("case_id") or f"TC-{tid}-{idx + 1:03d}"
            case_obj = cand.get("case") or {}
            if case_obj:
                conn.execute(
                    """
                    INSERT INTO test_case(id, task_id, project_id, title, precondition, steps_json, expected, priority, source, status, version)
                    VALUES (?, ?, 'local-default', ?, ?, ?, ?, ?, ?, 'active', ?)
                    ON CONFLICT(id) DO UPDATE SET
                        title=excluded.title, precondition=excluded.precondition, steps_json=excluded.steps_json,
                        expected=excluded.expected, priority=excluded.priority, source=excluded.source, version=excluded.version
                    """,
                    (
                        case_obj.get("id") or cid,
                        tid,
                        case_obj.get("title") or cid,
                        case_obj.get("precondition") or "",
                        json.dumps(case_obj.get("steps") or [], ensure_ascii=False),
                        case_obj.get("expected") or "",
                        case_obj.get("priority") or task.get("priority", "P1"),
                        case_obj.get("source") or "generated",
                        int(cand.get("version", 1) or 1),
                    ),
                )
            if cand.get("code") is not None:
                conn.execute(
                    """
                    INSERT INTO test_script(id, task_id, case_id, framework, code, version,
                                             last_gate_passed, last_exec_status, last_gate_json, last_exec_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        framework=excluded.framework, code=excluded.code, version=excluded.version,
                        last_gate_passed=excluded.last_gate_passed, last_exec_status=excluded.last_exec_status,
                        last_gate_json=excluded.last_gate_json, last_exec_json=excluded.last_exec_json
                    """,
                    (
                        f"SC-{cid}",
                        tid,
                        cid,
                        cand.get("framework") or "unknown",
                        str(cand.get("code") or ""),
                        int(cand.get("version", 1) or 1),
                        (1 if last_gate.get("passed") else 0) if last_gate else None,
                        exec_res.get("status") or "",
                        json.dumps(last_gate, ensure_ascii=False),
                        json.dumps(exec_res, ensure_ascii=False),
                    ),
                )
        # 同步探索资产
        ea = st.get("explore_asset")
        if ea:
            conn.execute(
                """
                INSERT INTO explore_asset(id, task_id, project_id, type, mode, content_json, confidence, status)
                VALUES (?, ?, 'local-default', ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    type=excluded.type, mode=excluded.mode, content_json=excluded.content_json,
                    confidence=excluded.confidence, status=excluded.status
                """,
                (
                    f"EX-{tid}",
                    tid,
                    ea.get("type") or task.get("type", "api"),
                    ea.get("mode") or "skip",
                    json.dumps(ea.get("content") or {}, ensure_ascii=False),
                    ea.get("confidence"),
                    ea.get("status") or "draft",
                ),
            )
        # 同步最新一次门禁记录（避免重复膨胀，按 task_id + round 编号）
        for g_idx, g_rec in enumerate(gates, 1):
            for r_idx, item in enumerate(g_rec.get("results") or [], 1):
                gid = f"{tid}-G{g_idx}-{item.get('gate_id', r_idx)}"
                conn.execute(
                    """
                    INSERT INTO gate_record(id, task_id, candidate_id, layer, gate_id, passed, detail, detail_json, created_at)
                    VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET passed=excluded.passed, detail=excluded.detail, detail_json=excluded.detail_json
                    """,
                    (
                        gid,
                        tid,
                        item.get("layer") or "common",
                        item.get("gate_id") or str(r_idx),
                        1 if item.get("passed") else 0,
                        str(item.get("detail") or ""),
                        json.dumps(item, ensure_ascii=False),
                        now,
                    ),
                )


def load_task_db(task_id: str) -> Optional[dict]:
    with connection() as conn:
        row = conn.execute("SELECT task_json FROM task WHERE id = ?", (task_id,)).fetchone()
        if not row:
            return None
        return json.loads(row["task_json"])


def list_tasks_db() -> List[dict]:
    with connection() as conn:
        rows = conn.execute("SELECT task_json FROM task ORDER BY created_at ASC, id ASC").fetchall()
        return [json.loads(r["task_json"]) for r in rows]


def delete_task_db(task_id: str) -> bool:
    with connection() as conn:
        cur = conn.execute("DELETE FROM task WHERE id = ?", (task_id,))
        conn.execute("DELETE FROM test_case WHERE task_id = ?", (task_id,))
        conn.execute("DELETE FROM test_script WHERE task_id = ?", (task_id,))
        conn.execute("DELETE FROM explore_asset WHERE task_id = ?", (task_id,))
        conn.execute("DELETE FROM gate_record WHERE task_id = ?", (task_id,))
        conn.execute("DELETE FROM exec_record WHERE task_id = ?", (task_id,))
        conn.execute("DELETE FROM self_heal_record WHERE task_id = ?", (task_id,))
        return cur.rowcount > 0


# ---------- 执行记录 ----------

def insert_exec_record(rec: dict) -> None:
    rid = f"EXR-{uuid.uuid4().hex[:12]}"
    case_id = (rec.get("detail") or {}).get("case_id") or rec.get("case_id") or ""
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO exec_record(id, task_id, case_id, exec_count, adapter, status, failure_class,
                                    log_ref, duration_ms, token_cost, replay, record_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rid,
                rec.get("task_id", "?"),
                case_id,
                int(rec.get("exec_count", 1) or 1),
                rec.get("adapter", ""),
                rec.get("status", ""),
                rec.get("failure_class", ""),
                rec.get("log_ref", ""),
                float(rec.get("duration_ms", 0) or 0),
                int(rec.get("token_cost", 0) or 0),
                1 if rec.get("replay") else 0,
                json.dumps(rec, ensure_ascii=False),
                _now_iso(),
            ),
        )


def list_exec_records_db(task_id: Optional[str] = None) -> List[dict]:
    with connection() as conn:
        if task_id:
            rows = conn.execute(
                "SELECT record_json FROM exec_record WHERE task_id = ? ORDER BY rowid ASC",
                (task_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT record_json FROM exec_record ORDER BY rowid ASC").fetchall()
        return [json.loads(r["record_json"]) for r in rows]


# ---------- 审计日志 ----------

def insert_audit_db(rec: dict) -> None:
    with connection() as conn:
        conn.execute(
            "INSERT INTO audit_log(ts, task_id, event, detail_json) VALUES (?, ?, ?, ?)",
            (
                float(rec.get("ts", 0) or 0),
                str(rec.get("task_id", "?")),
                str(rec.get("event", "")),
                json.dumps(rec.get("detail") or {}, ensure_ascii=False),
            ),
        )


def list_audit_db(task_id: Optional[str] = None, limit: int = 200) -> List[dict]:
    with connection() as conn:
        if task_id:
            rows = conn.execute(
                "SELECT ts, task_id, event, detail_json FROM audit_log WHERE task_id = ? ORDER BY id DESC LIMIT ?",
                (task_id, int(limit)),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT ts, task_id, event, detail_json FROM audit_log ORDER BY id DESC LIMIT ?",
                (int(limit),),
            ).fetchall()
        out = []
        for r in reversed(rows):
            out.append(
                {
                    "ts": r["ts"],
                    "task_id": r["task_id"],
                    "event": r["event"],
                    "detail": json.loads(r["detail_json"]),
                }
            )
        return out


# ---------- 缺陷候选队列 ----------

def upsert_defect_db(row: dict) -> None:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO defect_candidate(id, source, task_id, detail, status, note, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                status=excluded.status, note=excluded.note, updated_at=excluded.updated_at
            """,
            (
                row["id"],
                row.get("source", "explore"),
                row.get("task_id", ""),
                row.get("detail", ""),
                row.get("status", "待核实"),
                row.get("note", ""),
                float(row.get("created_at", 0) or 0),
                row.get("updated_at"),
            ),
        )


def list_defects_db(status: Optional[str] = None) -> List[dict]:
    with connection() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM defect_candidate WHERE status = ? ORDER BY created_at DESC",
                (status,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM defect_candidate ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]


# ---------- 自愈台账 ----------

def upsert_heal_db(row: dict) -> None:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO self_heal_record(id, task_id, original_locator, new_locator, confidence, reason,
                                         record_json, rolled_back, rolled_back_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                record_json=excluded.record_json, rolled_back=excluded.rolled_back, rolled_back_at=excluded.rolled_back_at
            """,
            (
                row["id"],
                row.get("task_id", "?"),
                row.get("original_locator", ""),
                row.get("new_locator", ""),
                float(row.get("confidence", 0) or 0),
                row.get("reason", ""),
                json.dumps(row, ensure_ascii=False),
                1 if row.get("rolled_back") else 0,
                row.get("rolled_back_at"),
                float(row.get("ts", 0) or 0),
            ),
        )


def list_heals_db(task_id: Optional[str] = None) -> List[dict]:
    with connection() as conn:
        if task_id:
            rows = conn.execute(
                "SELECT record_json FROM self_heal_record WHERE task_id = ? ORDER BY created_at ASC",
                (task_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT record_json FROM self_heal_record ORDER BY created_at ASC").fetchall()
        return [json.loads(r["record_json"]) for r in rows]


# ---------- 本地修复知识库 ----------

def save_knowledge_item(
    title: str,
    failure_feature: str,
    repair_action: str,
    tags: Optional[List[str]] = None,
    gate_result: Optional[dict] = None,
    item_id: Optional[str] = None,
) -> dict:
    kid = item_id or f"KB-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO knowledge_item(id, title, failure_feature, repair_action, tags_json, gate_result, hit_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            ON CONFLICT(id) DO UPDATE SET
                title=excluded.title, failure_feature=excluded.failure_feature,
                repair_action=excluded.repair_action, tags_json=excluded.tags_json, gate_result=excluded.gate_result
            """,
            (
                kid,
                title.strip(),
                failure_feature.strip(),
                repair_action.strip(),
                json.dumps(list(tags or []), ensure_ascii=False),
                json.dumps(gate_result or {}, ensure_ascii=False),
                now,
            ),
        )
    return {
        "id": kid,
        "title": title.strip(),
        "failure_feature": failure_feature.strip(),
        "repair_action": repair_action.strip(),
        "tags": list(tags or []),
        "gate_result": gate_result or {},
        "hit_count": 0,
        "created_at": now,
    }


def list_knowledge_items(q: Optional[str] = None) -> List[dict]:
    with connection() as conn:
        rows = conn.execute("SELECT * FROM knowledge_item ORDER BY created_at DESC").fetchall()
    out = []
    q_low = (q or "").strip().lower()
    for r in rows:
        item = {
            "id": r["id"],
            "title": r["title"],
            "failure_feature": r["failure_feature"],
            "repair_action": r["repair_action"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "gate_result": json.loads(r["gate_result"] or "{}"),
            "hit_count": int(r["hit_count"] or 0),
            "created_at": r["created_at"],
        }
        if not q_low or q_low in json.dumps(item, ensure_ascii=False).lower():
            out.append(item)
    return out


def delete_knowledge_item(item_id: str) -> bool:
    with connection() as conn:
        cur = conn.execute("DELETE FROM knowledge_item WHERE id = ?", (item_id,))
        return cur.rowcount > 0


# ---------- 本地存储统计 ----------

def db_stats() -> dict:
    p = db_path()
    tables = (
        "task",
        "test_case",
        "test_script",
        "gate_record",
        "exec_record",
        "defect_candidate",
        "self_heal_record",
        "knowledge_item",
        "audit_log",
        "local_setting",
    )
    counts: Dict[str, int] = {}
    with connection() as conn:
        for t in tables:
            counts[t] = int(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])
    size_bytes = p.stat().st_size if p.exists() else 0
    return {
        "engine": "sqlite3",
        "db_path": str(p.resolve()),
        "schema_path": str(_SCHEMA_PATH),
        "size_bytes": size_bytes,
        "counts": counts,
    }
