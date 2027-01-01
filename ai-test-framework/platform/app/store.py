"""任务存储（单人本地默认 SQLite + JSON 原子镜像双写，零外部数据库依赖，100% 向后兼容）。"""
import json
import os
import tempfile

from . import db
from .config import data_dir


def _tasks_dir():
    d = data_dir() / "tasks"
    d.mkdir(parents=True, exist_ok=True)
    return d


def save_task(task: dict) -> None:
    # 1) 写入本地 SQLite（主真源）
    db.upsert_task(task)
    # 2) 原子落盘兼容 JSON 镜像（保证旧脚本/外部直接读 data/tasks/*.json 完全兼容）
    path = _tasks_dir() / f"{task['id']}.json"
    fd, tmp = tempfile.mkstemp(dir=_tasks_dir(), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(task, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def load_task(task_id: str) -> dict | None:
    # 优先 SQLite，缺失时回退兼容 JSON 文件（兼容外部手工写入的 JSON）
    task = db.load_task_db(task_id)
    if task is not None:
        return task
    path = _tasks_dir() / f"{task_id}.json"
    if not path.exists():
        return None
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    db.upsert_task(data)
    return data


def list_tasks() -> list[dict]:
    # 先确保目录中存在但未入库的 JSON 也被识别（兼容历史/外部写入）
    by_id: dict[str, dict] = {}
    for t in db.list_tasks_db():
        if t.get("id"):
            by_id[t["id"]] = t
    tasks_dir = _tasks_dir()
    for p in sorted(tasks_dir.glob("*.json")):
        try:
            with open(p, encoding="utf-8") as f:
                item = json.load(f)
            tid = item.get("id") or p.stem
            if tid not in by_id:
                by_id[tid] = item
                db.upsert_task(item)
        except Exception:
            continue
    return [by_id[k] for k in sorted(by_id)]


def delete_task(task_id: str) -> bool:
    removed_db = db.delete_task_db(task_id)
    path = _tasks_dir() / f"{task_id}.json"
    removed_file = False
    if path.exists():
        path.unlink()
        removed_file = True
    work_dir = data_dir() / "work" / task_id
    if work_dir.exists() and work_dir.is_dir():
        # 仅清理平台自身生成的工作目录（已在 main 层通过 TASK_ID_RE 校验防穿越）
        for root_dir, dirs, files in os.walk(work_dir, topdown=False):
            for fn in files:
                try:
                    os.unlink(os.path.join(root_dir, fn))
                except OSError:
                    pass
            for dn in dirs:
                try:
                    os.rmdir(os.path.join(root_dir, dn))
                except OSError:
                    pass
        try:
            os.rmdir(work_dir)
        except OSError:
            pass
    # 同步清理该任务的执行缓存与兼容 JSONL 执行流水，防止同名任务重建命中旧结果或残留旧记录
    cache_file = data_dir() / "exec_cache.json"
    if cache_file.exists():
        try:
            cache = json.loads(cache_file.read_text(encoding="utf-8"))
            prefix = f"{task_id}:"
            filtered = {k: v for k, v in cache.items() if not str(k).startswith(prefix)}
            if len(filtered) != len(cache):
                cache_file.write_text(json.dumps(filtered, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
    try:
        from .runner import purge_exec_records
        purge_exec_records(task_id)
    except Exception:
        pass
    return removed_db or removed_file
