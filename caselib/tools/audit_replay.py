#!/usr/bin/env python3
"""审计级透明重放器：把执行过程完整留痕，让结论可被任何人独立核对。

解决的可信问题：
  - 结论是加工过的叙述 → 本脚本打印原始请求 + 原始响应 + 逐条断言实际值
  - 怀疑是否真的执行 → 强制现场重新登录（force=True）、每条请求带耗时与时间戳
  - 怀疑过程与叙述不符 → 复用 tools/run.py 的 login/send/check，逻辑与实际执行器同源
  - 怀疑脚本事后被改 → 日志头部打印本脚本与执行器的 SHA256

用法：
    python tools/audit_replay.py                       # 全部 active 用例 + 深度数据核验
    python tools/audit_replay.py --id BIZ-ITYPE-04     # 只重放指定用例
    python tools/audit_replay.py --skip-deep           # 跳过深度数据核验

输出：
    reports/audit-<时间戳>.log   原始证据日志（控制台同步打印）
"""
import argparse
import hashlib
import json
import os
import sys
import time

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import run as executor  # 复用真实执行器，保证 login/send/check 完全一致

CASES_DIR = os.path.join(LIB, "cases")
REPORTS = os.path.join(LIB, "reports")


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


class Tee:
    """同时写控制台和日志文件。"""

    def __init__(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.f = open(path, "w", encoding="utf-8")

    def __call__(self, s=""):
        s = str(s)
        print(s)
        self.f.write(s + "\n")
        self.f.flush()

    def close(self):
        self.f.close()


def load_cases(only_ids=None):
    out = []
    for fn in sorted(os.listdir(CASES_DIR)):
        if fn.startswith("biz-input-type-3acca03") and fn.endswith((".yaml", ".yml")):
            with open(os.path.join(CASES_DIR, fn), encoding="utf-8") as f:
                for c in yaml.safe_load(f) or []:
                    if only_ids and c.get("id") not in only_ids:
                        continue
                    out.append(c)
    return out


def replay_case(c, tok, log):
    log(f"\n{'=' * 78}")
    log(f"用例 {c['id']} | {c.get('title')}")
    log(f"status={c.get('status')}  pool={c.get('data', {}).get('pool')}  "
        f"routes={c.get('routes')}")
    steps = c.get("exec") or []
    if not steps:
        log("  [无 exec 步骤 → 机器无法重放，只能按 assertions 人工查库]")
        for a in c.get("assertions") or []:
            log(f"    assertion[{a.get('kind')}]: {a.get('expr')}")
        return

    responses = []
    for i, s in enumerate(steps, 1):
        log(f"  --- 步骤 {i} 原始请求 ---")
        log(f"    method = {s.get('method')}")
        log(f"    url    = {executor.API}{s['path']}")
        if s.get("query") is not None:
            log(f"    query  = {json.dumps(s['query'], ensure_ascii=False)}")
        if "body" in s:
            log(f"    body   = {json.dumps(s['body'], ensure_ascii=False)}")
        log(f"    auth   = {s.get('auth', True)}")
        r = executor.send(s, tok)
        responses.append(r)
        log(f"  --- 步骤 {i} 原始响应 (HTTP {r['status']}, {r['ms']}ms) ---")
        log("    " + (r["text"] or "")[:2000].replace("\n", " "))

    last = responses[-1]
    log("  --- expect 逐条判定（调用 run.py check）---")
    for e in c.get("expect") or []:
        ok, detail = executor.check(e, last)
        log(f"    expect[{e}] -> {'PASS' if ok else 'FAIL'} | 实际取到: {detail}")

    log("  --- assertions 逐条判定 ---")
    for a in c.get("assertions") or []:
        kind, expr = a.get("kind"), a.get("expr")
        if kind in ("body", "http") and expr in (
            "json", "binary", "no_leak"
        ) or (isinstance(expr, str) and expr.startswith(
            ("http=", "code=", "code!=", "msg~", "has:", "list:")
        )):
            ok, detail = executor.check(expr, last)
            log(f"    assertion[{kind}:{expr}] -> {'PASS' if ok else 'FAIL'} "
                f"| 实际取到: {detail}")
        else:
            log(f"    assertion[{kind}:{expr}] -> [执行器不判定，需 AI 查库/遍历判定]")


def deep_check(tok, log):
    log(f"\n{'=' * 78}")
    log("深度数据核验（此前口头结论 → 可复现原始证据）")

    log("\n[核验1] 提货单 inputType 精确过滤：逐值打印 totalCount 与返回值集合")
    for v in [1, 2, 3, 4, 99]:
        step = {"method": "POST", "path": "/huanghe/contractDelivery/query",
                "body": {"pageNo": 1, "pageSize": 5, "condition": {"inputType": v}},
                "auth": True}
        r = executor.send(step, tok)
        j = r["json"] or {}
        d = j.get("data") if isinstance(j, dict) else None
        recs = d.get("records") if isinstance(d, dict) else d
        total = d.get("totalCount") if isinstance(d, dict) else None
        vals = sorted({x.get("inputType") for x in recs}) if isinstance(recs, list) else []
        log(f"  inputType={v}: HTTP={r['status']} code={j.get('code') if isinstance(j,dict) else None} "
            f"totalCount={total} 返回条数={len(recs) if isinstance(recs,list) else '?'} "
            f"返回inputType值集合={vals}")

    log("\n[核验2] 录入方式字典 input_type：逐条打印 dictValue/dictName/parentId")
    step = {"method": "POST", "path": "/huanghe/dict/query",
            "body": {"pageNo": 1, "pageSize": 20, "condition": {"dictCode": "input_type"}},
            "auth": True}
    r = executor.send(step, tok)
    j = r["json"] or {}
    d = j.get("data") if isinstance(j, dict) else None
    recs = d.get("records") if isinstance(d, dict) else d
    log(f"  HTTP={r['status']} code={j.get('code') if isinstance(j,dict) else None} "
        f"记录数={len(recs) if isinstance(recs,list) else '?'}")
    if isinstance(recs, list):
        parents = [x for x in recs if x.get("parentId") in (0, "0", None)]
        children = [x for x in recs if x.get("parentId") not in (0, "0", None)]
        for x in recs:
            log(f"    dictValue={x.get('dictValue')} dictName={x.get('dictName')} "
                f"parentId={x.get('parentId')} id={x.get('id')}")
        log(f"  → 父节点数={len(parents)} 子节点数={len(children)} "
            f"子dictValue集合={sorted({x.get('dictValue') for x in children})}")

    log("\n[核验3] 作废守卫：sourceContractId=999999999 的真实返回")
    step = {"method": "POST", "path": "/huanghe/tradeTicket/save",
            "body": {"applyType": 5, "sourceContractId": 999999999, "status": 1},
            "auth": True}
    r = executor.send(step, tok)
    log(f"  HTTP={r['status']} ({r['ms']}ms)")
    log("  原始响应: " + (r["text"] or "")[:1000].replace("\n", " "))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", default="", help="只重放指定用例ID，逗号分隔")
    ap.add_argument("--skip-deep", action="store_true")
    a = ap.parse_args()

    ts = time.strftime("%Y%m%d-%H%M%S")
    log_path = os.path.join(REPORTS, f"audit-{ts}.log")
    log = Tee(log_path)

    log("# ===== 审计级透明重放 =====")
    log(f"# 开始时间: {time.strftime('%Y-%m-%d %H:%M:%S')}")
    log(f"# 本脚本 SHA256 : {sha256(__file__)}")
    log(f"# 执行器 SHA256 : {sha256(os.path.join(HERE, 'run.py'))}")
    log(f"# 目标环境 API  : {executor.API}")
    log(f"# 账号          : {executor.ACCOUNT}")
    log(f"# 日志文件      : {log_path}")

    only = {x.strip() for x in a.id.split(",")} if a.id else None
    cases = load_cases(only)
    log(f"# 待重放用例数  : {len(cases)}")

    log("\n[登录] 强制现场重新登录（force=True，不使用缓存 token）")
    tok = executor.login(force=True)
    log(f"  登录成功: token 长度={len(tok)} 前8位={tok[:8]}...（其余脱敏）")

    for c in cases:
        replay_case(c, tok, log)

    if not a.skip_deep:
        deep_check(tok, log)

    log(f"\n# ===== 结束时间: {time.strftime('%Y-%m-%d %H:%M:%S')} =====")
    log(f"# 原始证据日志: {log_path}")
    log.close()
    print(f"\n日志已落盘: {log_path}")


if __name__ == "__main__":
    main()
