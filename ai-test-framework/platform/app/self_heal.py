"""自愈台账（§5.6）：记录 原定位器→新定位器→置信度→原因，支持 SQLite + JSON 双写及回滚。"""
import json
import time
import uuid

from . import db
from .config import data_dir


def _path():
    return data_dir() / "self_heal_records.json"


def _load() -> list[dict]:
    p = _path()
    file_rows = json.loads(p.read_text(encoding="utf-8")) if p.exists() else []
    db_rows = db.list_heals_db()
    by_id = {}
    for r in file_rows + db_rows:
        if r.get("id"):
            by_id[r["id"]] = r
    return list(by_id.values())


def save_heal(task_id: str, record: dict) -> dict:
    rows = _load()
    row = {"id": f"HEAL-{uuid.uuid4().hex[:8]}", "task_id": task_id, "ts": round(time.time(), 3), **record}
    rows.append(row)
    try:
        db.upsert_heal_db(row)
    except Exception:
        pass
    _path().write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    return row


def list_heals(task_id: str | None = None) -> list[dict]:
    rows = _load()
    return [r for r in rows if task_id is None or r.get("task_id") == task_id]


def rollback(heal_id: str) -> dict | None:
    rows = _load()
    for r in rows:
        if r.get("id") == heal_id:
            r["rolled_back"] = True
            r["rolled_back_at"] = round(time.time(), 3)
            try:
                db.upsert_heal_db(r)
            except Exception:
                pass
            _path().write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
            return r
    return None
