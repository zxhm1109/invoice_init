"""按需探索（§4.4 / §5.2）：UI 状态图遍历、API 流量契约还原、探索资产结构校验、待核实队列与人工裁决。"""
from __future__ import annotations

import json
import time
import uuid
from collections import deque

from . import db
from .contract import restore_from_traffic

EXPLORE_REQUIRED = ("type", "mode", "status", "content", "confidence")
DEFECT_STATUSES = ("待核实", "确认", "驳回")


def _defect_queue() -> str:
    from .config import data_dir
    return str(data_dir() / "defect_candidates.json")


def _load_defects() -> list[dict]:
    try:
        file_rows = json.loads(open(_defect_queue(), encoding="utf-8").read())
    except (OSError, ValueError):
        file_rows = []
    db_rows = db.list_defects_db()
    by_id = {}
    for r in file_rows + db_rows:
        if r.get("id"):
            by_id[r["id"]] = r
    return list(by_id.values())


def _save_defects(rows: list[dict]) -> None:
    with open(_defect_queue(), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=2)


def queue_defect_candidate(source: str, detail: str, task_id: str = "") -> dict:
    """探索异常进入待人工核实队列，不自动写入缺陷库（§1.3 / §4.4）。"""
    rows = _load_defects()
    row = {
        "id": f"DC-{uuid.uuid4().hex[:8]}",
        "source": source,
        "task_id": task_id,
        "detail": detail,
        "status": "待核实",
        "note": "",
        "created_at": round(time.time(), 3),
        "updated_at": None,
    }
    rows.append(row)
    try:
        db.upsert_defect_db(row)
    except Exception:
        pass
    _save_defects(rows)
    return row


def list_defect_candidates(status: str | None = None) -> list[dict]:
    rows = _load_defects()
    if status:
        return [r for r in rows if r.get("status") == status]
    return sorted(rows, key=lambda x: float(x.get("created_at", 0) or 0), reverse=True)


def update_defect_candidate(defect_id: str, status: str, note: str = "") -> dict | None:
    """单人本地工作台人工裁决缺陷候选（确认 / 驳回 / 重置待核实）。"""
    if status not in DEFECT_STATUSES:
        raise ValueError(f"INVALID_DEFECT_STATUS: 仅支持 {', '.join(DEFECT_STATUSES)}")
    rows = _load_defects()
    for r in rows:
        if r.get("id") == defect_id:
            r["status"] = status
            if note:
                r["note"] = note
            r["updated_at"] = round(time.time(), 3)
            try:
                db.upsert_defect_db(r)
            except Exception:
                pass
            _save_defects(rows)
            return r
    return None


def explore_ui(graph: dict, start: str | None = None) -> dict:
    """UI 状态图遍历：新异性规则优先（未访问节点）→ 排序器（边权/可见性）→ 模型（预留）。"""
    nodes = {n["id"]: n for n in (graph.get("nodes") or []) if n.get("id")}
    edges = graph.get("edges") or []
    if not nodes and graph.get("snapshot", {}).get("nodes"):
        for i, n in enumerate(graph["snapshot"]["nodes"]):
            nodes[f"S{i+1}"] = {
                "id": f"S{i+1}", "selector": n.get("selector"), "role": n.get("role"),
                "name": n.get("name"), "visible": n.get("visible", True),
            }
        edges = [{"from": f"S{i+1}", "to": f"S{i+2}", "action": "next"} for i in range(len(nodes) - 1)]
    root = start or (next(iter(nodes)) if nodes else None)
    visited, order = set(), []
    q = deque([root]) if root else deque()
    while q:
        cur = q.popleft()
        if not cur or cur in visited:
            continue
        visited.add(cur)
        order.append(cur)
        # 新异性规则优先：未访问邻居按 action 排序
        nxt = sorted(
            {e["to"] for e in edges if e.get("from") == cur and e.get("to") not in visited},
            key=lambda x: (0 if x not in visited else 1, x),
        )
        q.extend(nxt)

    anomalies = []
    for e in edges:
        if e.get("from") not in nodes or e.get("to") not in nodes:
            anomalies.append(f"状态图悬空边: {e}")
    disconnected = sorted(set(nodes) - visited)
    if disconnected:
        anomalies.append(f"状态图不连通节点: {','.join(disconnected)}")
    for a in anomalies:
        queue_defect_candidate("explore_ui", a)

    from .adapters.ui import classify_locator_tier, locator_health_audit
    selectors = [n.get("selector") for n in nodes.values() if n.get("selector")]
    health = locator_health_audit(selectors)
    return {
        "type": "ui",
        "mode": "full",
        "status": "draft",
        "confidence": 0.8 if not anomalies else 0.5,
        "content": {
            "nodes": list(nodes.values()),
            "edges": edges,
            "traversal_order": order,
            "element_library": [
                {
                    "selector": n.get("selector"),
                    "role": n.get("role"),
                    "name": n.get("name"),
                    "locator_tier": classify_locator_tier(n.get("selector"))["tier"],
                }
                for n in nodes.values() if n.get("selector")
            ],
            "locator_health": health,
            "anomalies": anomalies,
        },
    }


def explore_api(traffic: list[dict], openapi: dict | None = None) -> dict:
    """API 流量聚类 + 值一致性依赖重建 + 契约草稿；未观测字段标 unknown。"""
    asset = restore_from_traffic(traffic or [])
    asset.update({"type": "api", "mode": "full", "status": "draft"})
    if openapi:
        from .contract import load_openapi
        spec = load_openapi(openapi)
        for key, op in spec["operations"].items():
            if key in asset["operations"]:
                asset["operations"][key]["response_fields"] = sorted(
                    set(asset["operations"][key]["response_fields"]) | set(op["response_fields"])
                )
                asset["operations"][key]["required"] = op["required"]
                asset["operations"][key]["unknown_fields"] = sorted(set(op["unknown_fields"]) | set(asset["operations"][key]["unknown_fields"]))
            else:
                asset["operations"][key] = op
        asset["dependencies"] += spec["dependencies"]
    asset["confidence"] = 0.85 if not asset["unknown_fields"] else 0.55
    asset["content"] = {k: v for k, v in asset.items() if k not in ("type", "mode", "status", "confidence")}
    if asset["unknown_fields"]:
        existing = {r.get("detail") for r in list_defect_candidates()}
        for u in asset["unknown_fields"]:
            msg = f"未观测字段（需人工校准，不自动入缺陷库）: {u}"
            if msg not in existing:
                queue_defect_candidate("explore_api", msg)
                existing.add(msg)
    return {k: asset[k] for k in ("type", "mode", "status", "confidence", "content")}


def validate_explore_asset(asset: dict) -> tuple[bool, list[str]]:
    """探索资产结构校验门禁（§5.2）：必填字段、状态图连通性、依赖闭环、定位器可解析。"""
    problems = []
    for k in EXPLORE_REQUIRED:
        if k not in asset:
            problems.append(f"缺字段 {k}")
    if problems:
        return False, problems
    content = asset.get("content") or {}
    if asset.get("type") == "ui":
        nodes = {n["id"] for n in content.get("nodes", []) if n.get("id")}
        edges = content.get("edges", [])
        for e in edges:
            if e.get("from") not in nodes or e.get("to") not in nodes:
                problems.append(f"悬空边 {e}")
        reached = set(content.get("traversal_order") or [])
        disconnected = nodes - reached
        if disconnected:
            problems.append(f"状态图不连通节点: {','.join(sorted(disconnected))}")
        for n in content.get("nodes", []):
            if n.get("selector") is not None and not str(n.get("selector")).strip():
                problems.append(f"不可解析定位器: {n.get('id')}")
    if asset.get("type") == "api":
        ops = content.get("operations") or {}
        for key, op in ops.items():
            required = set(op.get("required") or [])
            fields = set(op.get("response_fields") or [])
            if required - fields:
                problems.append(f"依赖闭环缺失: {key} {sorted(required - fields)}")
    return (not problems), problems
