"""审计留痕（§5.1）：生成/门禁/执行/修复/人工决定全链路 SQLite + append-only JSONL 双写。"""
import json
import time

from . import db
from .config import data_dir


def _path():
    return data_dir() / "audit.jsonl"


def append(task_id: str, event: str, detail: dict | None = None) -> None:
    rec = {"ts": round(time.time(), 3), "task_id": task_id, "event": event, "detail": detail or {}}
    try:
        db.insert_audit_db(rec)
    except Exception:
        pass
    with open(_path(), "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def read(task_id: str | None = None, limit: int = 500) -> list[dict]:
    db_rows = db.list_audit_db(task_id=task_id, limit=limit)
    p = _path()
    jsonl_rows = []
    if p.exists():
        with open(p, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                rec = json.loads(line)
                if task_id is None or rec.get("task_id") == task_id:
                    jsonl_rows.append(rec)
    # 合并去重（以 ts + task_id + event 为指纹，保证兼容外部直接追加 jsonl）
    seen = set()
    merged = []
    for r in jsonl_rows + db_rows:
        key = (r.get("ts"), r.get("task_id"), r.get("event"), json.dumps(r.get("detail") or {}, ensure_ascii=False, sort_keys=True))
        if key not in seen:
            seen.add(key)
            merged.append(r)
    merged.sort(key=lambda x: float(x.get("ts", 0) or 0))
    return merged[-limit:]
