"""功能级复用引擎（§3）：相对真源路径 + 内容哈希，跨检出根目录一致。"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path


def fingerprint(project_root: str | Path, source_paths: list[str]) -> str:
    root = Path(project_root).resolve()
    h = hashlib.sha256()
    for rel in sorted(source_paths):
        p = (root / rel).resolve()
        if not p.exists() or root not in p.parents:
            continue
        h.update(rel.replace("\\", "/").encode("utf-8"))
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def decide_reuse(index_file: str | Path, fp: str) -> str:
    p = Path(index_file)
    idx = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    if fp in idx:
        return "REUSE"
    # 同功能不同指纹 → INCREMENTAL（有同功能基线）；全新 → NEW
    return "NEW"


def register_baseline(index_file: str | Path, fp: str, cases: list[str], scripts: list[str], feature: str = "") -> dict:
    p = Path(index_file)
    idx = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    row = {"feature": feature, "fingerprint": fp, "cases": cases, "scripts": scripts}
    idx[fp] = row
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(idx, ensure_ascii=False, indent=2), encoding="utf-8")
    return row
