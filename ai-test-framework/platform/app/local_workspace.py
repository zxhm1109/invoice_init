"""单人本地项目目录直连模块（只读、防路径穿越、阻断敏感系统目录）。

支持：
1. 扫描本地项目目录（.py 源码 / OpenAPI JSON / UI 定位器文件 / AITF 轮次与 Git 仓库识别）；
2. 安全读取本地 Python 源码并做 AST 静态分析（函数/参数/可测性评级），直接接入 UT + AST 变异闭环；
3. 安全读取本地 OpenAPI/Swagger JSON 并规范化为契约，直接接入本地 HTTP API 契约测试；
4. 扫描本地前端/HTML/测试代码中的选择器，执行 Playwright L1-L5 定位金字塔健康度审计；
5. 只读联动同仓 AITF 轮次（campaigns/）与测试报告全文；
6. 只读获取本地 Git 仓库变更 diff，驱动变更影响分析。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Tuple

from .adapters.ui import locator_health_audit
from .config import PACKAGE_ROOT
from .contract import load_openapi
from .static_analysis import analyze_source

MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_SCAN_FILES = 300
SKIP_DIRS = {
    ".git", "__pycache__", "node_modules", ".venv", "venv", "env", ".pytest_cache",
    ".mypy_cache", ".ruff_cache", "dist", "build", ".idea", ".vscode", ".workbuddy",
}
CAMPAIGN_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

# 禁止读取的敏感系统路径前缀（单人本机防误操作防线）
_BLOCKED_PREFIXES_UNIX = ("/etc", "/proc", "/sys", "/dev", "/root/.ssh")
_BLOCKED_PREFIXES_WIN = (
    "c:\\windows",
    "c:\\program files",
    "c:\\program files (x86)",
)


class LocalPathError(ValueError):
    """本地路径非法、越权或不存在。"""


def _assert_not_blocked(p: Path) -> None:
    norm = str(p.resolve()).replace("/", "\\").lower()
    for pref in _BLOCKED_PREFIXES_WIN:
        if norm == pref or norm.startswith(pref + "\\"):
            raise LocalPathError(f"禁止访问系统敏感目录: {p}")
    posix = p.resolve().as_posix().lower()
    for pref in _BLOCKED_PREFIXES_UNIX:
        if posix == pref or posix.startswith(pref + "/"):
            raise LocalPathError(f"禁止访问系统敏感目录: {p}")


def resolve_safe_dir(raw_path: str) -> Path:
    s = str(raw_path or "").strip()
    if not s:
        raise LocalPathError("请提供本地项目目录路径")
    p = Path(s).expanduser().resolve()
    _assert_not_blocked(p)
    if not p.exists() or not p.is_dir():
        raise LocalPathError(f"目录不存在或不是文件夹: {p}")
    return p


def resolve_safe_file(root_dir: str, rel_path: str, allowed_suffixes: Tuple[str, ...]) -> Tuple[Path, Path]:
    base = resolve_safe_dir(root_dir)
    rel = str(rel_path or "").strip()
    if not rel:
        raise LocalPathError("请指定相对文件路径")
    # 允许传入相对路径或本身就在 root_dir 内的绝对路径
    cand = Path(rel)
    if cand.is_absolute():
        target = cand.expanduser().resolve()
    else:
        target = (base / cand).resolve()
    _assert_not_blocked(target)
    try:
        target.relative_to(base)
    except ValueError as e:
        raise LocalPathError(f"路径越界（仅允许读取所选项目目录内文件）: {rel}") from e
    if not target.exists() or not target.is_file():
        raise LocalPathError(f"文件不存在: {rel}")
    if allowed_suffixes and target.suffix.lower() not in allowed_suffixes:
        raise LocalPathError(f"不支持的文件类型 {target.suffix}，仅允许: {', '.join(allowed_suffixes)}")
    if target.stat().st_size > MAX_FILE_BYTES:
        raise LocalPathError(f"文件过大（>{MAX_FILE_BYTES // 1024}KB），已拒绝读取")
    return base, target


def default_workspace_root() -> str:
    return str(PACKAGE_ROOT.parent.resolve())


def _analyze_python_text(code: str, filename: str) -> Dict[str, Any]:
    """在 static_analysis.analyze_source 基础上补齐 loc / complexity / classes 并容错语法错误。"""
    import ast as _ast

    lines = [ln for ln in code.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    loc = len(lines)
    try:
        base = analyze_source(code, filename)
        tree = _ast.parse(code)
        classes = [n.name for n in tree.body if isinstance(n, _ast.ClassDef)]
        branch_nodes = sum(
            1 for n in _ast.walk(tree)
            if isinstance(n, (_ast.If, _ast.For, _ast.AsyncFor, _ast.While, _ast.Try, _ast.IfExp, _ast.BoolOp))
        )
        base["classes"] = classes
        base["loc"] = loc
        base["complexity"] = 1 + branch_nodes
        base["syntax_ok"] = True
        return base
    except SyntaxError as e:
        return {
            "path": filename,
            "imports": [],
            "functions": [],
            "classes": [],
            "mock_boundaries": [],
            "loc": loc,
            "complexity": 0,
            "syntax_ok": False,
            "syntax_error": f"SyntaxError L{e.lineno}: {e.msg}",
        }


def _analyze_java_text(code: str, filename: str) -> Dict[str, Any]:
    """提取 Java 类、注解、Spring Controller 路由与公共方法符号（纯正则，零外部依赖）。"""
    lines = [ln for ln in code.splitlines() if ln.strip() and not ln.strip().startswith("//")]
    pkg_m = re.search(r"\bpackage\s+([A-Za-z0-9_.]+)\s*;", code)
    cls_m = re.search(r"\b(?:public\s+)?(?:abstract\s+|final\s+)?(?:class|interface|enum)\s+([A-Za-z_][A-Za-z0-9_]*)", code)
    class_name = cls_m.group(1) if cls_m else Path(filename).stem
    annotations = re.findall(r"@([A-Za-z_][A-Za-z0-9_]*)", code)
    mapping_prefix = ""
    rm = re.search(r"@RequestMapping\s*\(\s*(?:value\s*=\s*)?[\"']([^\"']+)[\"']", code)
    if rm:
        mapping_prefix = rm.group(1)

    routes: List[str] = []
    for m in re.finditer(r"@(GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)\s*(?:\(\s*(?:value\s*=\s*)?[\"']([^\"']*)[\"'])?", code):
        verb = m.group(1).replace("Mapping", "").upper()
        sub = m.group(2) or ""
        full_path = (mapping_prefix.rstrip("/") + "/" + sub.lstrip("/")).rstrip("/") if (mapping_prefix or sub) else "/"
        routes.append(f"{verb} {full_path or '/'}")

    methods = sorted(set(
        m.group(1) for m in re.finditer(
            r"\bpublic\s+(?:static\s+)?(?:<[^>]+>\s+)?[A-Za-z0-9_<>\[\],\s?]+\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(",
            code,
        )
        if m.group(1) not in ("if", "for", "while", "switch", "catch", "return", class_name)
    ))
    fields = sorted(set(re.findall(r"\bprivate\s+[A-Za-z0-9_<>]+\s+([a-zA-Z_][A-Za-z0-9_]*)\s*[;=]", code)))
    symbols = sorted(set([class_name, Path(filename).stem] + methods + routes))
    return {
        "path": filename,
        "language": "java",
        "package": pkg_m.group(1) if pkg_m else "",
        "class_name": class_name,
        "annotations": sorted(set(annotations))[:20],
        "routes": routes[:30],
        "methods": methods[:40],
        "fields": fields[:40],
        "loc": len(lines),
        "symbols": symbols,
    }


def _analyze_frontend_text(code: str, filename: str) -> Dict[str, Any]:
    """提取 Vue / JS / TS 前端组件名、方法/函数符号、API 路径与定位属性线索。"""
    lines = [ln for ln in code.splitlines() if ln.strip() and not ln.strip().startswith("//")]
    stem_name = Path(filename).stem
    comp_m = re.search(r"\bname\s*:\s*[\"']([A-Za-z0-9_-]+)[\"']", code)
    declared_name = comp_m.group(1) if comp_m else ""
    # 组件主名始终优先保留文件名（如 ContractAgreement / PricingApplyDialog），同时纳入脚本内声明的 name 字段
    comp_name = stem_name or declared_name
    fn_names = set(re.findall(r"\b(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(", code))
    fn_names.update(re.findall(r"\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>", code))
    fn_names.update(re.findall(r"^\s*(?:async\s+)?([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\([^)]*\)\s*\{", code, re.M))
    fn_names -= {"if", "for", "while", "switch", "catch", "constructor", "function"}
    api_paths = sorted(set(re.findall(r"['\"]((?:/[a-zA-Z0-9_-]+){2,}|[a-zA-Z]+/[a-zA-Z0-9_-]+)['\"]", code)))
    test_attrs = sorted(set(re.findall(r"\bdata-(?:testid|qa|test|cy)=[\"']([^\"']+)[\"']", code, re.I)))
    ref_attrs = sorted(set(re.findall(r"\bref=[\"']([^\"']+)[\"']", code)))
    extra_names = [x for x in (stem_name, declared_name) if x]
    symbols = sorted(set(extra_names + sorted(fn_names)[:40]))
    return {
        "path": filename,
        "language": "vue" if filename.lower().endswith(".vue") else "js_ts",
        "component_name": comp_name,
        "declared_name": declared_name,
        "functions": sorted(fn_names)[:40],
        "api_paths": api_paths[:30],
        "test_attributes": test_attrs[:30],
        "template_refs": ref_attrs[:30],
        "loc": len(lines),
        "symbols": symbols,
    }


def read_source_file(root_dir: str, rel_path: str) -> Dict[str, Any]:
    """安全读取本地多语言源码（.py / .java / .vue / .js / .ts）并提取结构符号。"""
    _, target = resolve_safe_file(root_dir, rel_path, (".py", ".java", ".vue", ".js", ".ts"))
    code = target.read_text(encoding="utf-8", errors="replace")
    suf = target.suffix.lower()
    if suf == ".py":
        analysis = _analyze_python_text(code, target.name)
        symbols = sorted([f["name"] for f in (analysis.get("functions") or [])] + list(analysis.get("classes") or []))
        lang = "python"
    elif suf == ".java":
        analysis = _analyze_java_text(code, target.name)
        symbols = analysis["symbols"]
        lang = "java"
    else:
        analysis = _analyze_frontend_text(code, target.name)
        symbols = analysis["symbols"]
        lang = analysis["language"]
    return {
        "filename": target.name,
        "path": str(target),
        "language": lang,
        "code": code,
        "analysis": analysis,
        "symbols": symbols,
    }


def _dir_priority(name: str) -> tuple[int, str]:
    low = name.lower()
    if any(k in low for k in ("controller", "web", "views", "contract", "forward", "service", "api", "pages")):
        return (0, low)
    if any(k in low for k in ("dao", "dto", "entity", "mapper", "assets", "icons")):
        return (2, low)
    return (1, low)


def extract_repo_symbols(raw_path: str, max_files: int = 800) -> Dict[str, Any]:
    """只读扫描本地多语言仓库（Java/Vue/JS/Python），优先核心业务目录，提取全仓真实符号表供代码真源接地核验。"""
    root = resolve_safe_dir(raw_path)
    symbols: set[str] = set()
    routes: set[str] = set()
    langs = {"java": 0, "python": 0, "vue": 0, "js_ts": 0}
    files_scanned = 0
    java_controllers: List[Dict[str, Any]] = []

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted((d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")), key=_dir_priority)
        # 同目录内也优先 Controller / Service / 业务组件文件
        ordered_files = sorted(
            filenames,
            key=lambda fn: (0 if ("Controller" in fn or "Service" in fn or "Contract" in fn) else 1, fn.lower()),
        )
        for fn in ordered_files:
            if files_scanned >= max_files:
                break
            low = fn.lower()
            if not low.endswith((".java", ".py", ".vue", ".js", ".ts")):
                continue
            if fn.endswith("Test.java") or fn.startswith("test_") or fn.endswith(".min.js"):
                continue
            full = Path(dirpath) / fn
            try:
                if full.stat().st_size > 512 * 1024:
                    continue
                code = full.read_text(encoding="utf-8", errors="replace")
                rel = full.relative_to(root).as_posix()
            except Exception:
                continue
            files_scanned += 1
            if low.endswith(".java"):
                langs["java"] += 1
                ana = _analyze_java_text(code, fn)
                symbols.update(ana["symbols"])
                routes.update(ana["routes"])
                if "Controller" in ana["class_name"] or "RestController" in ana["annotations"]:
                    java_controllers.append({"path": rel, "class_name": ana["class_name"], "routes": ana["routes"]})
            elif low.endswith(".py"):
                langs["python"] += 1
                ana = _analyze_python_text(code, fn)
                symbols.update(f["name"] for f in (ana.get("functions") or []))
                symbols.update(ana.get("classes") or [])
            else:
                ana = _analyze_frontend_text(code, fn)
                langs["vue" if low.endswith(".vue") else "js_ts"] += 1
                symbols.update(ana["symbols"])
        if files_scanned >= max_files:
            break

    return {
        "root": str(root),
        "files_scanned": files_scanned,
        "languages": langs,
        "symbol_count": len(symbols),
        "route_count": len(routes),
        "symbols": sorted(symbols),
        "routes": sorted(routes),
        "java_controllers": java_controllers[:80],
    }


def inspect_local_dir(raw_path: str) -> Dict[str, Any]:
    """扫描本地目录，发现多语言源码（Python/Java/Vue/JS）、OpenAPI/Swagger JSON、UI 定位器、Git 与 AITF 轮次。"""
    root = resolve_safe_dir(raw_path)
    python_files: List[Dict[str, Any]] = []
    java_files: List[Dict[str, Any]] = []
    openapi_files: List[str] = []
    ui_locator_files: List[str] = []
    total_scanned = 0
    ext_counts: Dict[str, int] = {"py": 0, "java": 0, "vue": 0, "js_ts": 0, "openapi": 0}

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted((d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".pytest")), key=_dir_priority)
        for fn in sorted(filenames, key=lambda fn: (0 if ("Controller" in fn or "Service" in fn) else 1, fn.lower())):
            if total_scanned >= MAX_SCAN_FILES:
                break
            full = Path(dirpath) / fn
            try:
                rel = full.relative_to(root).as_posix()
            except ValueError:
                continue
            total_scanned += 1
            low = fn.lower()
            if low.endswith(".py") and not fn.startswith("test_") and fn != "__init__.py":
                ext_counts["py"] += 1
                info = {"path": rel, "size_bytes": full.stat().st_size}
                try:
                    if full.stat().st_size <= MAX_FILE_BYTES:
                        src = full.read_text(encoding="utf-8", errors="replace")
                        ana = _analyze_python_text(src, fn)
                        info["functions"] = [f["name"] for f in ana["functions"][:12]]
                        info["loc"] = ana["loc"]
                        info["complexity"] = ana["complexity"]
                        info["syntax_ok"] = ana["syntax_ok"]
                except Exception:
                    info["functions"] = []
                python_files.append(info)
            elif low.endswith(".java") and not fn.endswith("Test.java"):
                ext_counts["java"] += 1
                info = {"path": rel, "size_bytes": full.stat().st_size}
                try:
                    if full.stat().st_size <= 512 * 1024:
                        src = full.read_text(encoding="utf-8", errors="replace")
                        ana = _analyze_java_text(src, fn)
                        info["class_name"] = ana["class_name"]
                        info["annotations"] = ana["annotations"][:8]
                        info["routes"] = ana["routes"][:12]
                        info["methods"] = ana["methods"][:10]
                        info["loc"] = ana["loc"]
                except Exception:
                    pass
                java_files.append(info)
            elif low.endswith(".json") and ("openapi" in low or "swagger" in low or "api-spec" in low):
                ext_counts["openapi"] += 1
                openapi_files.append(rel)
            elif low.endswith((".html", ".htm", ".tsx", ".jsx", ".vue")):
                if low.endswith(".vue"):
                    ext_counts["vue"] += 1
                ui_locator_files.append(rel)
            elif low.endswith((".js", ".ts")) and not low.endswith((".min.js", ".d.ts")):
                ext_counts["js_ts"] += 1
        if total_scanned >= MAX_SCAN_FILES:
            break

    # 检测 Git 仓库
    is_git = (root / ".git").exists() or any((p / ".git").exists() for p in list(root.parents)[:3])

    # 检测 AITF 项目根
    has_aitf_cfg = (root / "framework.config.json").exists()
    campaigns_dir = root / "campaigns"
    aitf_info = None
    if has_aitf_cfg or campaigns_dir.is_dir():
        aitf_info = list_aitf_campaigns(str(root))

    # 检测运行中 AITF 工作台
    serve_info = None
    serve_file = root / ".serve.json"
    if serve_file.exists():
        try:
            serve_info = json.loads(serve_file.read_text(encoding="utf-8"))
        except Exception:
            serve_info = None

    return {
        "root": str(root),
        "name": root.name,
        "is_git_repo": is_git,
        "has_baseline_index": (root / "baseline-index.json").exists(),
        "serve_info": serve_info,
        "source_summary": ext_counts,
        "python_files": python_files[:80],
        "java_files": java_files[:80],
        "openapi_files": openapi_files[:40],
        "ui_locator_files": ui_locator_files[:40],
        "aitf_project": aitf_info,
        "scanned_entries": total_scanned,
    }


def read_python_file(root_dir: str, rel_path: str) -> Dict[str, Any]:
    """安全读取本地 Python 文件并返回 AST 静态分析与符号表。"""
    if not str(root_dir or "").strip():
        # 若未传 root_dir，当 rel_path 本身是绝对路径时取其父目录作 base
        cand = Path(str(rel_path or "")).expanduser().resolve()
        root_dir = str(cand.parent) if cand.parent.exists() else ""
        rel_path = cand.name
    _, target = resolve_safe_file(root_dir, rel_path, (".py",))
    code = target.read_text(encoding="utf-8", errors="replace")
    analysis = _analyze_python_text(code, target.name)
    symbols = sorted(
        [f["name"] for f in (analysis.get("functions") or [])] + list(analysis.get("classes") or [])
    )
    return {
        "filename": target.name,
        "path": str(target),
        "code": code,
        "analysis": analysis,
        "symbols": symbols,
    }


def load_openapi_file(root_dir: str, rel_path: str) -> Dict[str, Any]:
    """安全读取本地 OpenAPI/Swagger JSON 文件并规范化为契约操作表。"""
    if not str(root_dir or "").strip():
        cand = Path(str(rel_path or "")).expanduser().resolve()
        root_dir = str(cand.parent) if cand.parent.exists() else ""
        rel_path = cand.name
    _, target = resolve_safe_file(root_dir, rel_path, (".json",))
    try:
        spec = json.loads(target.read_text(encoding="utf-8"))
    except Exception as e:
        raise LocalPathError(f"OpenAPI JSON 解析失败: {e}") from e
    if not isinstance(spec, dict):
        raise LocalPathError("不是有效的 OpenAPI/Swagger JSON（根节点须为对象）")
    parsed = load_openapi(spec)
    ops = list((parsed.get("operations") or {}).keys())
    if not ops:
        raise LocalPathError("不是有效的 OpenAPI/Swagger JSON（未解析到任何接口路径 paths）")
    return {
        "filename": target.name,
        "path": str(target),
        "contract": parsed,
        "operations": ops,
        "domains": sorted({v.get("domain", "") for v in (parsed.get("operations") or {}).values() if v.get("domain")}),
    }


_LOCATOR_EXTRACT_PATTERNS = (
    re.compile(r"""\[data-(?:testid|qa|test|cy)=["']([^"']+)["']\]""", re.I),
    re.compile(r"""data-(?:testid|qa|test|cy)=["']([^"']+)["']""", re.I),
    re.compile(r"""(?:getByTestId|get_by_test_id|getByRole|get_by_role|getByLabel|get_by_label|getByText|get_by_text)\s*\([^)]+\)"""),
    re.compile(r"""locator\s*\(\s*["']([^"']+)["']\s*\)"""),
    re.compile(r"""querySelector(?:All)?\s*\(\s*["']([^"']+)["']\s*\)"""),
    re.compile(r"""xpath\s*=\s*["']([^"']+)["']""", re.I),
)

_VUE_DOM_LOCATOR_PATTERNS = (
    re.compile(r"""\bid=["']([A-Za-z][A-Za-z0-9_-]{1,40})["']"""),
    re.compile(r"""\bname=["']([A-Za-z][A-Za-z0-9_-]{1,40})["']"""),
    re.compile(r"""\bref=["']([A-Za-z][A-Za-z0-9_-]{1,40})["']"""),
)


def audit_local_locators(root_dir: str, rel_path: str) -> Dict[str, Any]:
    """安全读取本地前端/HTML/Vue/测试脚本并提取定位器做 L1-L5 金字塔健康度审计。"""
    _, target = resolve_safe_file(root_dir, rel_path, (".html", ".htm", ".tsx", ".jsx", ".vue", ".js", ".ts", ".mjs", ".py"))
    text = target.read_text(encoding="utf-8", errors="replace")
    found: List[str] = []
    seen = set()
    for pat in _LOCATOR_EXTRACT_PATTERNS:
        for m in pat.finditer(text):
            loc = m.group(0) if m.lastindex is None else m.group(1)
            if "data-testid=" in m.group(0).lower() and not m.group(0).startswith("["):
                attr = re.search(r"(data-(?:testid|qa|test|cy))", m.group(0), re.I)
                attr_name = attr.group(1).lower() if attr else "data-testid"
                loc = f'[{attr_name}="{m.group(1)}"]'
            loc = loc.strip()
            if loc and loc not in seen:
                seen.add(loc)
                found.append(loc)
            if len(found) >= 100:
                break
    # 若 Vue/HTML 模板无显式 Playwright 测试选择器，补充提取稳定 DOM 标识（id/name/ref）以诊断真实定位层级
    if not found or target.suffix.lower() in (".vue", ".html", ".htm"):
        for pat in _VUE_DOM_LOCATOR_PATTERNS:
            for m in pat.finditer(text):
                token = m.group(1).strip()
                if not token or "{{" in token or token in seen:
                    continue
                if pat.pattern.startswith(r"\bid="):
                    loc = f"#{token}"
                elif pat.pattern.startswith(r"\bname="):
                    loc = f'[name="{token}"]'
                else:
                    loc = f'[data-ref="{token}"]'
                if loc not in seen:
                    seen.add(loc)
                    found.append(loc)
                if len(found) >= 60:
                    break
    audit = locator_health_audit(found)
    # 若真实前端源码缺少 L1 data-qa / data-testid，给出明确的工程改造提示
    if not any("data-testid" in x.lower() or "data-qa" in x.lower() for x in found):
        audit["missing_l1_data_qa"] = True
        audit["vue_hardening_hint"] = f"{target.name} 未声明 data-qa / data-testid 属性，建议在关键操作按钮与表单项补齐以升级至 L1"
    else:
        audit["missing_l1_data_qa"] = False
    return {
        "filename": target.name,
        "path": str(target),
        "extracted_count": len(found),
        "locators": found,
        "audit": audit,
    }


def git_local_diff(raw_path: str) -> Dict[str, Any]:
    """只读获取本地 Git 仓库工作区变更与 diff，供变更影响分析。"""
    root = resolve_safe_dir(raw_path)
    try:
        st = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(root),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        if st.returncode != 0:
            return {"is_git": False, "files": [], "diff": "", "message": (st.stderr or st.stdout).strip()[:200]}
        changed = [ln[3:].strip().strip('"') for ln in (st.stdout or "").splitlines() if len(ln) >= 4]
        df = subprocess.run(
            ["git", "diff", "--unified=1", "HEAD"],
            cwd=str(root),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        diff_text = (df.stdout or "")[:80000]
        if not diff_text and changed:
            diff_text = "\n".join(f"+++ b/{f}\n@@ -1 +1 @@\n+# changed: {f}" for f in changed)
        return {
            "is_git": True,
            "root": str(root),
            "changed_files": changed,
            "diff": diff_text,
        }
    except Exception as e:
        return {"is_git": False, "root": str(root), "changed_files": [], "diff": "", "error": str(e)}


def list_aitf_campaigns(root_dir: str) -> Dict[str, Any]:
    """只读列出本地 AITF 知识库根目录下的全部测试轮次与阶段摘要。"""
    root = resolve_safe_dir(root_dir)
    cdir = root / "campaigns"
    items: List[Dict[str, Any]] = []
    if cdir.is_dir():
        for entry in sorted(cdir.iterdir()):
            sf = entry / "state.json"
            if not entry.is_dir() or not sf.exists():
                continue
            try:
                s = json.loads(sf.read_text(encoding="utf-8"))
            except Exception:
                s = {}
            cases_dir = entry / "1-plan" / "cases"
            case_count = len(list(cases_dir.glob("*.json"))) if cases_dir.is_dir() else 0
            exec_res = None
            ef = entry / "2-execute" / "result.json"
            if ef.exists():
                try:
                    exec_res = json.loads(ef.read_text(encoding="utf-8")).get("summary")
                except Exception:
                    exec_res = None
            rep_res = None
            rf = entry / "3-report" / "result.json"
            if rf.exists():
                try:
                    rdata = json.loads(rf.read_text(encoding="utf-8"))
                    rep_res = {"conclusion": rdata.get("conclusion"), "metrics": rdata.get("metrics")}
                except Exception:
                    rep_res = None
            items.append(
                {
                    "id": entry.name,
                    "title": s.get("title", ""),
                    "stage": s.get("stage", "?"),
                    "contractVersion": s.get("contractVersion", 1),
                    "rework_from": s.get("rework_from", ""),
                    "case_count": case_count,
                    "exec": exec_res,
                    "report": rep_res,
                    "updatedAt": s.get("updatedAt") or (s.get("transitions") or [{}])[-1].get("at", ""),
                }
            )
    return {
        "root": str(root),
        "is_aitf_root": (root / "framework.config.json").exists() or cdir.is_dir(),
        "total_campaigns": len(items),
        "campaigns": items,
    }


def read_aitf_campaign(root_dir: str, campaign_id: str) -> Dict[str, Any]:
    """只读读取单个本地 AITF 轮次的详情与报告全文。"""
    if not CAMPAIGN_ID_RE.fullmatch(str(campaign_id or "")):
        raise LocalPathError("非法轮次 ID（仅允许字母数字与 . _ -）")
    root = resolve_safe_dir(root_dir)
    cdir = (root / "campaigns" / campaign_id).resolve()
    try:
        cdir.relative_to((root / "campaigns").resolve())
    except ValueError as e:
        raise LocalPathError("轮次路径越界") from e
    sf = cdir / "state.json"
    if not sf.exists():
        raise LocalPathError(f"轮次不存在: {campaign_id}")
    state = json.loads(sf.read_text(encoding="utf-8"))
    cases = []
    cases_dir = cdir / "1-plan" / "cases"
    if cases_dir.is_dir():
        for cf in sorted(cases_dir.glob("*.json")):
            try:
                c = json.loads(cf.read_text(encoding="utf-8"))
                cases.append({
                    "id": c.get("id") or cf.stem,
                    "title": c.get("title", ""),
                    "priority": c.get("priority", ""),
                    "status": c.get("status", ""),
                    "oracle": c.get("oracle", ""),
                })
            except Exception:
                continue
    report_md = ""
    rm = cdir / "3-report" / "测试报告.md"
    if rm.exists():
        report_md = rm.read_text(encoding="utf-8", errors="replace")[:80000]
    exec_res = None
    ef = cdir / "2-execute" / "result.json"
    if ef.exists():
        try:
            exec_res = json.loads(ef.read_text(encoding="utf-8"))
        except Exception:
            exec_res = None
    report_res = None
    rf = cdir / "3-report" / "result.json"
    if rf.exists():
        try:
            report_res = json.loads(rf.read_text(encoding="utf-8"))
        except Exception:
            report_res = None
    return {
        "id": campaign_id,
        "state": state,
        "cases": cases,
        "exec_result": exec_res,
        "report_result": report_res,
        "report_md": report_md,
    }


_PENDING_ASSERTION_RE = re.compile(r"(待定|待确认|待产品确认|待明确|不判通过或失败|待澄清)")
_UNDEFINED_CELL_RE = re.compile(r"\|\s*undefined\s*\|", re.I)


def audit_aitf_campaign_quality(root_dir: str, campaign_id: str) -> Dict[str, Any]:
    """只读审计单个本地 AITF 轮次的用例可证伪性、需求事实分离、指标复算与报告一致性（绝不修改原轮次文件）。"""
    from .ai_eval import audit_oracle_falsifiability, separate_facts_and_questions

    if not CAMPAIGN_ID_RE.fullmatch(str(campaign_id or "")):
        raise LocalPathError("非法轮次 ID（仅允许字母数字与 . _ -）")
    root = resolve_safe_dir(root_dir)
    cdir = (root / "campaigns" / campaign_id).resolve()
    try:
        cdir.relative_to((root / "campaigns").resolve())
    except ValueError as e:
        raise LocalPathError("轮次路径越界") from e
    sf = cdir / "state.json"
    if not sf.exists():
        raise LocalPathError(f"轮次不存在: {campaign_id}")

    state = json.loads(sf.read_text(encoding="utf-8"))
    cases_dir = cdir / "1-plan" / "cases"
    oracle_issues: List[Dict[str, Any]] = []
    pending_assertion_cases: List[Dict[str, Any]] = []
    missing_oracle_cases: List[str] = []
    total_cases = 0
    falsifiable_count = 0

    if cases_dir.is_dir():
        for cf in sorted(cases_dir.glob("*.json")):
            try:
                c = json.loads(cf.read_text(encoding="utf-8"))
            except Exception:
                continue
            total_cases += 1
            cid = str(c.get("id") or cf.stem)
            if not c.get("oracle"):
                missing_oracle_cases.append(cid)
            assertions = c.get("assertions") or []
            audit = audit_oracle_falsifiability(code=str(c.get("code") or ""), assertions=assertions)
            if audit["falsifiable"]:
                falsifiable_count += 1
            else:
                oracle_issues.append({"case_id": cid, "title": c.get("title", ""), "audit": audit})
            for a in assertions:
                expr = a if isinstance(a, str) else str((a or {}).get("expr") or "")
                if _PENDING_ASSERTION_RE.search(expr):
                    pending_assertion_cases.append({
                        "case_id": cid,
                        "title": c.get("title", ""),
                        "expr": expr,
                    })
                    break

    # 需求文本事实与待确认分离（优先读 0-analysis/需求分析.md 或 requirements.json）
    analysis_text = ""
    ana_md = cdir / "0-analysis" / "需求分析.md"
    req_json = cdir / "0-analysis" / "requirements.json"
    if ana_md.exists():
        analysis_text = ana_md.read_text(encoding="utf-8", errors="replace")[:40000]
    elif req_json.exists():
        try:
            reqs = json.loads(req_json.read_text(encoding="utf-8"))
            analysis_text = "\n".join(str(r.get("text") or r.get("title") or r.get("feature") or "") for r in (reqs or []))
        except Exception:
            analysis_text = ""
    req_sep = separate_facts_and_questions(analysis_text) if analysis_text.strip() else {
        "facts": [], "open_questions": [], "blocking_unresolved": [], "implicit_checks": [], "clean_separation": True
    }

    # 执行与报告一致性复算
    exec_res = {}
    ef = cdir / "2-execute" / "result.json"
    if ef.exists():
        try:
            exec_res = json.loads(ef.read_text(encoding="utf-8"))
        except Exception:
            exec_res = {}
    report_res = {}
    rf = cdir / "3-report" / "result.json"
    if rf.exists():
        try:
            report_res = json.loads(rf.read_text(encoding="utf-8"))
        except Exception:
            report_res = {}
    report_md = ""
    rm = cdir / "3-report" / "测试报告.md"
    if rm.exists():
        report_md = rm.read_text(encoding="utf-8", errors="replace")

    report_defects = []
    df = cdir / "3-report" / "defects.json"
    if df.exists():
        try:
            report_defects = json.loads(df.read_text(encoding="utf-8")).get("defects") or []
        except Exception:
            report_defects = []

    exec_cases = exec_res.get("cases") or []
    sum_recalc = {"PASS": 0, "FAIL": 0, "DEFECT": 0, "SKIP": 0, "BLOCKED": 0, "UNVERIFIED": 0, "INCOMPLETE": 0}
    exec_missing_oracle = []
    for row in exec_cases:
        v = row.get("verdict")
        if v in sum_recalc:
            sum_recalc[v] += 1
        if not row.get("oracle"):
            exec_missing_oracle.append(str(row.get("id") or ""))

    consistency_issues: List[str] = []
    reported_sum = report_res.get("summary") or exec_res.get("summary")
    if reported_sum and sum_recalc != reported_sum and exec_cases:
        consistency_issues.append(f"报告汇总与执行明细复算不一致: reported={reported_sum}, recalc={sum_recalc}")
    if _UNDEFINED_CELL_RE.search(report_md):
        undef_rows = len(_UNDEFINED_CELL_RE.findall(report_md))
        consistency_issues.append(f"测试报告.md 中存在 {undef_rows} 处单元格显示为 undefined（如 Oracle 字段在 BLOCKED 记录缺失）")
    if exec_missing_oracle:
        consistency_issues.append(f"执行结果中有 {len(exec_missing_oracle)} 条用例缺少 oracle 字段: {exec_missing_oracle[:8]}")
    if missing_oracle_cases:
        consistency_issues.append(f"计划用例中有 {len(missing_oracle_cases)} 条未声明 oracle 字段")

    recommendations: List[str] = []
    if pending_assertion_cases:
        recommendations.append(f"发现 {len(pending_assertion_cases)} 条用例断言混入「待定/不判通过或失败」表述，应拆分为阻塞待确认项 O-XXX 走人工裁决，而非写进断言")
    if oracle_issues:
        recommendations.append(f"发现 {len(oracle_issues)} 条用例存在弱预言机/模糊断言风险，建议补充可观测状态值或确定性表达式")
    if consistency_issues:
        recommendations.append("报告与执行产物存在字段缺失或 undefined 渲染问题，建议修复生成链路后重出报告")
    if report_defects:
        recommendations.append(f"本轮登记 {len(report_defects)} 条缺陷（open={sum(1 for d in report_defects if d.get('status') == 'open')}），须在报告闸门由人工裁决闭环")

    return {
        "campaign_id": campaign_id,
        "title": state.get("title", ""),
        "stage": state.get("stage", ""),
        "rework_from": state.get("rework_from", ""),
        "readonly": True,
        "cases_total": total_cases,
        "falsifiable_count": falsifiable_count,
        "falsifiable_rate": round(falsifiable_count / total_cases, 4) if total_cases else None,
        "oracle_issues": oracle_issues,
        "pending_assertion_cases": pending_assertion_cases,
        "requirement_separation": {
            "facts_count": len(req_sep.get("facts") or []),
            "open_questions_count": len(req_sep.get("open_questions") or []),
            "blocking_count": len(req_sep.get("blocking_unresolved") or []),
            "implicit_checks": req_sep.get("implicit_checks") or [],
        },
        "summary_recalc": sum_recalc,
        "defects": report_defects,
        "report_consistency_issues": consistency_issues,
        "recommendations": recommendations,
    }
