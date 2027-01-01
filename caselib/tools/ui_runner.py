#!/usr/bin/env python3
"""UI 层真实执行器（headless，不影响本机使用）。

设计要点（对应用户四大关切）：
1. headless：agent-browser 默认无头，不弹窗、不抢焦点；独立 session。
2. 登录：从 state 文件加载登录态（token 不进命令行），免验证码。
3. 稳定：每步先 snapshot 取最新 @ref 再点；路由断言；可见文本断言。
4. 异常：单会话、超时上限、失败即停、finally close；不重试、不新建第二个会话。

用法：
    python tools/ui_runner.py --case cases/ui-purchase-list-00e6a62.yaml
"""
import sys as _sys, os as _os  # noqa: E402
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from lib.config import api_base as _api_base, web_base as _web_base, db_cfg as _db_cfg, token as _token, chrome as _chrome, ui_state as _ui_state, repo as _repo, profile_name as _profile_name  # noqa: E402
import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
AB = shutil.which("agent-browser") or "agent-browser"
LIB = os.path.dirname(HERE)
SESSION = os.environ.get("AGENT_BROWSER_SESSION", "ctrmqa")
STATE = _ui_state()
BASE = _web_base()
REPORTS = os.path.join(LIB, "reports")


def run(ab_args, timeout=60):
    """执行一条 agent-browser 命令，返回 stdout；失败抛异常。"""
    cmd = [AB, "--session", SESSION] + ab_args
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(f"CMD {ab_args} 失败: {p.stderr.strip()[:200]}")
    return p.stdout


def open_with_state(path):
    return run(["--state", STATE, "open", path], timeout=90)


def snapshot(interactive=False):
    args = ["snapshot"]
    if interactive:
        args.append("-i")
    return run(args, timeout=45)


def find_ref(snap, pattern):
    """从 snapshot -i 文本里按正则找 @ref（eN）。"""
    for line in snap.splitlines():
        if re.search(pattern, line):
            m = re.search(r"\be(\d+)\b", line)
            if m:
                return "e" + m.group(1)
    return None


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", required=True)
    args = ap.parse_args()

    case_path = args.case if os.path.isabs(args.case) else os.path.join(LIB, args.case)
    case = json.load(open(case_path, encoding="utf-8")) if case_path.endswith(".json") else None
    if case is None:
        # 极简 YAML 解析：本用例结构简单，手工读取关键字段
        txt = open(case_path, encoding="utf-8").read()
        case = {"id": re.search(r"id:\s*(\S+)", txt).group(1),
                "title": re.search(r"title:\s*(.+)", txt).group(1)}

    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    outdir = os.path.join(REPORTS, f"ui-{ts}")
    os.makedirs(outdir, exist_ok=True)
    log = []
    results = []

    def logline(s):
        log.append(s)
        print(s)

    logline("# ===== UI 层真实执行（headless，不影响本机）=====")
    logline(f"# 时间: {datetime.datetime.now():%Y-%m-%d %H:%M:%S}")
    logline(f"# 用例: {case['id']} | {case['title']}")
    logline(f"# ui_runner.py SHA256: {sha256(os.path.abspath(__file__))}")
    logline(f"# session: {SESSION}  state: {os.path.basename(STATE)}")
    logline(f"# 登录态来源: {STATE}（token 不进命令行）")

    # 单会话：先清理可能残留的旧会话，再开一个
    try:
        subprocess.run([AB, "--session", SESSION, "close"],
                       capture_output=True, timeout=20)
    except Exception:
        pass

    passed = 0
    failed = 0
    try:
        # 步骤1：首页 + 登录态断言
        open_with_state(BASE + "/index")
        snap = snapshot()
        open(os.path.join(outdir, "01-home.snapshot.txt"), "w", encoding="utf-8").write(snap)
        url = run(["get", "url"]).strip()
        ok1 = "上午好" in snap and "/index" in url
        results.append(("STEP1 首页登录态", ok1, f"url={url}, 含'上午好'={'上午好' in snap}"))
        logline(f"\n[STEP1] 打开首页 URL={url}")
        logline(f"  断言 出现'上午好'(登录态) -> {'PASS' if ok1 else 'FAIL'}")

        # 步骤2：点合同 tab + 路由断言
        snap_i = snapshot(interactive=True)
        ref_tab = find_ref(snap_i, r'tab "合同"')
        if not ref_tab:
            raise RuntimeError("未找到 tab '合同'，无法继续")
        run(["click", "@" + ref_tab])
        import time
        time.sleep(3)
        url2 = run(["get", "url"]).strip()
        ok2 = "/contract/purchase/list" in url2
        results.append(("STEP2 合同tab路由", ok2, f"url={url2}"))
        logline(f"\n[STEP2] 点击合同tab(ref={ref_tab}) URL={url2}")
        logline(f"  断言 路由==/contract/purchase/list -> {'PASS' if ok2 else 'FAIL'}")

        # 步骤3：列表表头 + 数据行断言
        snap3 = snapshot()
        open(os.path.join(outdir, "03-list.snapshot.txt"), "w", encoding="utf-8").write(snap3)
        heads = all(h in snap3 for h in ["合同编号", "可操作量", "操作"])
        codes = set(re.findall(r"HT2026\d+", snap3))
        ok3 = heads and len(codes) >= 1
        results.append(("STEP3 列表表头+数据", ok3, f"表头齐全={heads}, 合同编号数={len(codes)}"))
        logline(f"\n[STEP3] 列表快照已存 03-list.snapshot.txt")
        logline(f"  断言 表头(合同编号/可操作量/操作) -> {'PASS' if heads else 'FAIL'}")
        logline(f"  断言 至少1条HT2026合同编号 -> {'PASS' if len(codes)>=1 else 'FAIL'} ({sorted(codes)[:3]})")

        for name, ok, detail in results:
            logline(f"  {name}: {'PASS' if ok else 'FAIL'} | {detail}")
            if ok:
                passed += 1
            else:
                failed += 1
        logline(f"\n===== 汇总: PASS {passed} / FAIL {failed} =====")
    except Exception as e:
        logline(f"\n!!! 执行中断: {type(e).__name__}: {e}")
        logline("按纪律：失败即停，不重试、不新建第二个会话")
    finally:
        # 无论成败都关闭，防僵尸进程
        try:
            run(["close"], timeout=20)
            logline("浏览器会话已 close（无残留进程）")
        except Exception:
            pass

    open(os.path.join(outdir, "ui-exec.log"), "w", encoding="utf-8").write("\n".join(log))
    print(f"\n证据目录: {outdir}")
    return 0 if failed == 0 and passed > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
