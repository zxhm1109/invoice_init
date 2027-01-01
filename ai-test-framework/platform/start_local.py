#!/usr/bin/env python3
"""AI 自主测试平台 · 单人本地一键启动与诊断入口（零外部数据库/外部服务依赖）。

用法：
  python platform/start_local.py                     # 默认 127.0.0.1:8765 并自动打开浏览器
  python platform/start_local.py --port 8766         # 指定端口
  python platform/start_local.py --no-browser        # 不自动打开浏览器
  python platform/start_local.py --data-dir ./mydata # 指定独立本地数据目录
  python platform/start_local.py --check-only        # 仅执行本机环境与 SQLite 诊断并退出
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

PLATFORM_DIR = Path(__file__).resolve().parent
WORKSPACE_ROOT = PLATFORM_DIR.parent
if str(PLATFORM_DIR) not in sys.path:
    sys.path.insert(0, str(PLATFORM_DIR))

# Windows 控制台中文 UTF-8 兼容
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def _is_loopback(host: str) -> bool:
    return host in ("127.0.0.1", "localhost", "::1")


def _find_free_port(host: str, preferred: int) -> int:
    if preferred == 0:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind((host, 0))
            return int(s.getsockname()[1])
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind((host, preferred))
            return preferred
        except OSError:
            pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def run_doctor_report(project_root: str = "") -> dict:
    """零副作用诊断本机单人运行环境、SQLite 存储、模型网关与 AITF CLI 状态。"""
    from app import db, llm, local_workspace, settings as settings_mod

    has_fastapi = importlib.util.find_spec("fastapi") is not None
    has_langgraph = importlib.util.find_spec("langgraph") is not None
    has_httpx = importlib.util.find_spec("httpx") is not None
    has_uvicorn = importlib.util.find_spec("uvicorn") is not None
    has_pytest = importlib.util.find_spec("pytest") is not None
    has_playwright = importlib.util.find_spec("playwright") is not None

    node_path = shutil.which("node") or ""
    aitf_cli = WORKSPACE_ROOT / "bin" / "aitf.mjs"
    eff = settings_mod.get_effective_settings(mask_secrets=True)
    model_impl = llm.build_default_model().__class__.__name__
    storage = db.db_stats()

    # 默认项目目录扫描提示（只读、安全）
    scan_root = project_root or eff.get("default_project_root") or str(WORKSPACE_ROOT)
    dir_summary = None
    try:
        dir_summary = local_workspace.inspect_local_dir(scan_root)
    except local_workspace.LocalPathError:
        dir_summary = None

    blocking_issues = []
    if not has_fastapi:
        blocking_issues.append("缺少依赖 fastapi")
    if not has_langgraph:
        blocking_issues.append("缺少依赖 langgraph")
    if not has_httpx:
        blocking_issues.append("缺少依赖 httpx")
    if not has_uvicorn:
        blocking_issues.append("缺少依赖 uvicorn")

    warnings = []
    if not has_pytest:
        warnings.append("未安装 pytest（UT 真实闭环与 AST 变异测试需要 pytest）")
    if not has_playwright:
        warnings.append("未安装 playwright（可选；未安装时 UI 快照与 L1-L5 定位审计仍完整可用）")
    if not node_path:
        warnings.append("未检测到 Node.js（可选；AITF CLI 与 doctor 命令需要 Node >= 20）")
    elif not aitf_cli.exists():
        warnings.append("未找到 bin/aitf.mjs（可选；AITF 联动能力不可用）")

    return {
        "ok": not blocking_issues,
        "mode": "single-user-local",
        "platform_version": "2.1.0",
        "python_version": sys.version.split()[0],
        "python_executable": sys.executable,
        "platform_dir": str(PLATFORM_DIR),
        "workspace_root": str(WORKSPACE_ROOT),
        "dependencies": {
            "fastapi": has_fastapi,
            "uvicorn": has_uvicorn,
            "langgraph": has_langgraph,
            "httpx": has_httpx,
            "pytest": has_pytest,
            "playwright": has_playwright,
            "node_available": bool(node_path),
            "aitf_cli_exists": aitf_cli.exists(),
        },
        "storage": storage,
        "model": {
            "provider": eff.get("model_provider"),
            "model_name": eff.get("model_name"),
            "impl": model_impl,
            "has_api_key": eff.get("has_api_key"),
            "api_key_masked": eff.get("model_api_key_masked", ""),
            "default_execution_mode": eff.get("default_execution_mode"),
            "default_generation_mode": eff.get("default_generation_mode"),
        },
        "local_workspace_preview": {
            "root": dir_summary["root"] if dir_summary else scan_root,
            "python_files": len(dir_summary["python_files"]) if dir_summary else 0,
            "openapi_files": len(dir_summary["openapi_files"]) if dir_summary else 0,
            "ui_locator_files": len(dir_summary["ui_locator_files"]) if dir_summary else 0,
            "is_git_repo": dir_summary["is_git_repo"] if dir_summary else False,
            "aitf_campaigns": len((dir_summary.get("aitf_project") or {}).get("campaigns", [])) if (dir_summary and dir_summary.get("aitf_project")) else 0,
        },
        "blocking_issues": blocking_issues,
        "warnings": warnings,
    }


def _print_banner(report: dict, url: str, docs_url: str, host: str) -> None:
    m = report["model"]
    st = report["storage"]
    cnt = st.get("counts") or {}
    print("=" * 72)
    print("  AI 自主测试平台 · 单人本地版 v2.1.0")
    print("=" * 72)
    print(f"  本地工作台 : {url}")
    print(f"  OpenAPI 文档: {docs_url}")
    print(f"  绑定地址   : {host} (默认仅本机回环，不对外网暴露)")
    print(f"  SQLite 存储: {st['db_path']} ({st['size_bytes']} B)")
    print(
        f"  当前记录   : 任务 {cnt.get('task', 0)} | 用例 {cnt.get('test_case', 0)} | "
        f"缺陷 {cnt.get('defect_candidate', 0)} | 自愈 {cnt.get('self_heal_record', 0)} | "
        f"知识库 {cnt.get('knowledge_item', 0)}"
    )
    print(
        f"  模型网关   : {m['provider']} / {m['model_name']} ({m['impl']}) | "
        f"默认执行={m['default_execution_mode']} | 默认生成={m['default_generation_mode']}"
    )
    dep = report["dependencies"]
    print(
        f"  本机组件   : Python {report['python_version']} | pytest={'OK' if dep['pytest'] else '缺失'} | "
        f"Node={'OK' if dep['node_available'] else '缺失'} | Playwright={'OK' if dep['playwright'] else '可选未装'}"
    )
    if report["warnings"]:
        for w in report["warnings"]:
            print(f"  [提示] {w}")
    print("  停止服务   : 按 Ctrl+C 安全退出")
    print("=" * 72, flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="启动 AI 自主测试平台（单人本地版）")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1（仅本机访问）")
    parser.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765（传 0 自动选空闲端口）")
    parser.add_argument("--no-browser", action="store_true", help="启动后不自动打开默认浏览器")
    parser.add_argument("--data-dir", default="", help="指定本地数据目录（覆盖 PLATFORM_DATA_DIR）")
    parser.add_argument("--check-only", action="store_true", help="仅执行本机环境与数据库诊断并输出 JSON")
    args = parser.parse_args(argv)

    if args.data_dir:
        os.environ["PLATFORM_DATA_DIR"] = str(Path(args.data_dir).expanduser().resolve())
        Path(os.environ["PLATFORM_DATA_DIR"]).mkdir(parents=True, exist_ok=True)

    report = run_doctor_report()

    if args.check_only:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["ok"] else 1

    if not _is_loopback(args.host):
        print(f"[安全提醒] 当前监听地址为 {args.host}（非本机回环），请确保仅在受信任网络中使用。", file=sys.stderr)

    if not report["ok"]:
        print("无法启动：存在缺失依赖 -> " + "; ".join(report["blocking_issues"]), file=sys.stderr)
        print("安装命令示例：pip install fastapi uvicorn langgraph httpx pytest", file=sys.stderr)
        return 1

    import uvicorn

    port = _find_free_port(args.host, args.port)
    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    url = f"http://{display_host}:{port}/"
    docs_url = f"http://{display_host}:{port}/docs"
    _print_banner(report, url, docs_url, args.host)

    if not args.no_browser:
        def _open_later():
            time.sleep(0.8)
            try:
                webbrowser.open(url)
            except Exception:
                pass
        threading.Thread(target=_open_later, daemon=True).start()

    uvicorn.run("app.main:app", host=args.host, port=port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
