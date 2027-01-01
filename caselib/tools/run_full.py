#!/usr/bin/env python3
"""AI 测试接管 - 完整执行器。

把三层判定合一，按用例期望结果给出 pass/fail，不靠 AI 主观叙述：
  1. exec HTTP 请求逐步骤执行（每步都判，不再只判最后一步）
  2. expect DSL 断言（json/http/code/msg/has/list/no_leak/binary）
  3. assertions 里 kind:db 断言 → 调 dbcheck 查库按 SQL+expect 判定
  4. 按 data.pool 分级：readonly 直接跑；synthetic/writable 记录写操作
  5. 原始证据落盘 reports/full-<时间戳>.log，哈希防篡改

用法：
    python tools/run_full.py [--case <yaml>] [--id ID] [--no-write]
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
import run as http_exec
import dbcheck

CASES_DIR = os.path.join(LIB, "cases")
REPORTS = os.path.join(LIB, "reports")


def sha256(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


class Tee:
    def __init__(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.f = open(path, "w", encoding="utf-8")

    def __call__(self, s=""):
        s = str(s); print(s); self.f.write(s + "\n"); self.f.flush()

    def close(self):
        self.f.close()


def run_one_v2(c, tok, log, no_write=False):
    """缓存每步响应，expect 判最后一步，逐步骤查 HTTP 非200，DB 断言按 SQL 判。"""
    data = c.get("data") if isinstance(c.get("data"), dict) else {}
    pool = data.get("pool")
    log(f"\n{'=' * 78}")
    log(f"{c['id']} | {c.get('title')}")
    log(f"status={c.get('status')} pool={pool} priority={c.get('priority')} basis={c.get('basis')}")

    steps = c.get("exec") or []
    if no_write and pool in ("synthetic", "writable") and steps:
        log("  SKIP（--no-write 跳过写操作用例）")
        return {"id": c["id"], "status": "skipped", "http_ok": None, "db_ok": None}

    responses = []
    for i, s in enumerate(steps, 1):
        r = http_exec.send(s, tok)
        responses.append(r)
        log(f"  步骤{i} {s['method']} {s['path']} body={json.dumps(s.get('body') or s.get('query') or {}, ensure_ascii=False)}")
        log(f"    -> HTTP {r['status']} ({r['ms']}ms) | " + (r["text"] or "")[:260].replace("\n", " "))

    step_fails = []
    if responses:
        last = responses[-1]
        for e in c.get("expect") or []:
            ok, detail = http_exec.check(e, last)
            if not ok:
                step_fails.append(f"expect[{e}] {detail}")
        for a in c.get("assertions") or []:
            if a.get("kind") in ("body", "http"):
                expr = a.get("expr", "")
                if expr.startswith(("http=", "code=", "code!=", "msg~", "has:", "list:", "json", "binary", "no_leak")):
                    ok, detail = http_exec.check(expr, last)
                    if not ok:
                        step_fails.append(f"assertion[{expr}] {detail}")
        # 额外：任何一步 HTTP 非 200 都算失败（堵住多步漏判）
        for i, r in enumerate(responses, 1):
            if r["status"] != 200:
                step_fails.append(f"步骤{i} HTTP={r['status']}")
    http_ok = len(step_fails) == 0
    log(f"  HTTP/expect 判定: {'PASS' if http_ok else 'FAIL'}" + (" | " + "; ".join(step_fails) if step_fails else ""))

    # DB 断言
    dbs = [a for a in (c.get("assertions") or []) if a.get("kind") == "db"]
    db_ok = True
    if dbs:
        for i, a in enumerate(dbs, 1):
            ok, detail = dbcheck.check_db_assertion(a, verbose=False)
            db_ok &= ok
            log(f"  DB断言{i} expect={a.get('expect')} -> {'PASS' if ok else 'FAIL'} | {detail}")
    else:
        log("  DB断言: 无")

    overall = http_ok and db_ok
    log(f"  >>> 用例结论: {'PASS' if overall else 'FAIL'}")
    return {"id": c["id"], "status": "pass" if overall else "fail",
            "http_ok": http_ok, "db_ok": db_ok, "fails": step_fails}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", default=os.path.join(CASES_DIR, "biz-input-type-3acca03.yaml"))
    ap.add_argument("--id", default="")
    ap.add_argument("--no-write", action="store_true", help="跳过 synthetic/writable 写操作用例")
    a = ap.parse_args()

    ts = time.strftime("%Y%m%d-%H%M%S")
    log_path = os.path.join(REPORTS, f"full-{ts}.log")
    log = Tee(log_path)
    log("# ===== AI 测试接管 - 完整执行 =====")
    log(f"# 时间: {time.strftime('%Y-%m-%d %H:%M:%S')}")
    log(f"# run_full.py SHA256 : {sha256(__file__)}")
    log(f"# run.py SHA256      : {sha256(os.path.join(HERE,'run.py'))}")
    log(f"# dbcheck.py SHA256  : {sha256(os.path.join(HERE,'dbcheck.py'))}")
    log(f"# API: {http_exec.API}  DB: {dbcheck.DB_CFG['host']}:{dbcheck.DB_CFG['port']}/{dbcheck.DB_CFG['database']}")
    log(f"# no-write: {a.no_write}")

    tok = http_exec.login(force=True)
    log(f"# 登录: token 长度={len(tok)} 前8位={tok[:8]}...")
    with open(a.case, encoding="utf-8") as f:
        cases = yaml.safe_load(f) or []
    if a.id:
        want = {x.strip() for x in a.id.split(",")}
        cases = [c for c in cases if c["id"] in want]

    results = [run_one_v2(c, tok, log, a.no_write) for c in cases]
    results = [r for r in results if r is not None]

    log(f"\n{'=' * 78}")
    log("汇总")
    passed = sum(1 for r in results if r["status"] == "pass")
    failed = sum(1 for r in results if r["status"] == "fail")
    skipped = sum(1 for r in results if r["status"] == "skipped")
    log(f"  PASS {passed} | FAIL {failed} | SKIP {skipped}")
    for r in results:
        log(f"  {r['id']}: {r['status'].upper()} (http={r['http_ok']}, db={r['db_ok']})")
    log(f"# 证据日志: {log_path}")
    log.close()
    print(f"\n日志: {log_path}")


if __name__ == "__main__":
    main()
