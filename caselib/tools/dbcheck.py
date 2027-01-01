#!/usr/bin/env python3
"""DB 断言执行器：把用例 assertions 里 kind=db 的断言按期望结果机器判定。

解决上一轮的缺口：run.py 跳过 kind:db → 假阳性。本模块让 DB 断言可复现、可判定。

用法：
    python tools/dbcheck.py --case <用例yaml> [--id <用例ID>] [--verbose]
    python tools/dbcheck.py --sql "SELECT ..." --expect "count=4"

DB 断言结构（写在用例 assertions 里）：
    - kind: db
      sql: "SELECT COUNT(*) FROM sys_dict WHERE dict_code='input_type' AND parent_id!=0"
      expect: count=4
    - kind: db
      sql: "SELECT dict_value FROM sys_dict WHERE dict_code='input_type' AND parent_id!=0 ORDER BY dict_value"
      expect: set=1,2,3,4
    - kind: db
      sql: "SELECT input_type FROM dbt_contract_delivery WHERE id=4971"
      expect: eq=3

expect DSL：
    count=N        单列计数结果 == N（兼容 COUNT(*)）
    count>=N / count<=N
    eq=V           单值等于 V（字符串/数字均可，自动按字符串比较）
    ne=V           单值不等于 V
    set=a,b,c      多行单列的值集合（排序后）== 给定集合
    contains=V     结果中出现值 V（单列）
    empty          查询无行
    not_empty      查询有行
    rows>=N        返回行数 >= N

输出：每条断言 PASS/FAIL + 实际查询结果，供 AI 执行契约引用。
"""
import sys as _sys, os as _os  # noqa: E402
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from lib.config import api_base as _api_base, web_base as _web_base, db_cfg as _db_cfg, token as _token, chrome as _chrome, ui_state as _ui_state, repo as _repo, profile_name as _profile_name  # noqa: E402
import argparse
import glob
import os
import sys

import pymysql
import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
CASES_DIR = os.path.join(LIB, "cases")

DB_CFG = dict(**_db_cfg(),
              charset="utf8mb4", connect_timeout=10)
# 安全红线：仅限测试环境，禁止在断言里执行写 SQL
FORBIDDEN = ("insert", "update", "delete", "drop", "alter", "truncate", "create ", "grant", "replace into")


def connect():
    return pymysql.connect(**DB_CFG)


def fetch(sql):
    """只读执行，返回结果行 list[tuple]。写 SQL 直接拒绝。"""
    low = sql.strip().lower()
    if any(low.startswith(w) or (" " + w + " ") in low for w in FORBIDDEN):
        raise ValueError(f"拒绝执行非只读 SQL: {sql[:60]}")
    c = connect()
    try:
        cur = c.cursor()
        cur.execute(sql)
        return cur.fetchall()
    finally:
        c.close()


def judge(rows, expect):
    """按 expect DSL 判定，返回 (ok, detail)。"""
    flat = [r[0] for r in rows] if rows and all(len(r) == 1 for r in rows) else []
    if expect.startswith("count>="):
        n = int(expect.split(">=")[1]); v = flat[0] if flat else None
        return (v is not None and int(v) >= n), f"count={v} >= {n}"
    if expect.startswith("count<="):
        n = int(expect.split("<=")[1]); v = flat[0] if flat else None
        return (v is not None and int(v) <= n), f"count={v} <= {n}"
    if expect.startswith("count="):
        n = int(expect.split("=")[1]); v = flat[0] if flat else None
        return (v is not None and int(v) == n), f"count={v} == {n}"
    if expect.startswith("rows>="):
        n = int(expect.split(">=")[1])
        return len(rows) >= n, f"rows={len(rows)} >= {n}"
    if expect.startswith("eq="):
        v = expect[3:]; got = flat[0] if flat else None
        return (got is not None and str(got) == v), f"值={got!r} == {v!r}"
    if expect.startswith("ne="):
        v = expect[3:]; got = flat[0] if flat else None
        return (got is not None and str(got) != v), f"值={got!r} != {v!r}"
    if expect.startswith("set="):
        want = [x for x in expect[4:].split(",") if x != ""]
        got = sorted(str(x) for x in flat)
        return (got == sorted(want)), f"集合={got} == {sorted(want)}"
    if expect.startswith("contains="):
        v = expect[9:]
        return (v in [str(x) for x in flat]), f"{v} in {[str(x) for x in flat]}"
    if expect == "empty":
        return len(rows) == 0, f"rows={len(rows)} (期望0)"
    if expect == "not_empty":
        return len(rows) > 0, f"rows={len(rows)} (期望>0)"
    return False, f"未知 expect DSL: {expect}"


def check_db_assertion(a, verbose=False):
    sql = a.get("sql"); expect = a.get("expect", "")
    if not sql:
        return False, "缺少 sql"
    try:
        rows = fetch(sql)
    except Exception as e:
        return False, f"SQL 执行失败: {e}"
    ok, detail = judge(rows, expect)
    if verbose:
        print(f"    SQL: {sql}")
        print(f"    原始结果: {rows}")
    return ok, detail


def run_case(c, verbose=False):
    dbs = [a for a in (c.get("assertions") or []) if a.get("kind") == "db"]
    print(f"\n=== {c['id']} | {c.get('title')} ===")
    if not dbs:
        print("  无 kind:db 断言")
        return True
    all_ok = True
    for i, a in enumerate(dbs, 1):
        ok, detail = check_db_assertion(a, verbose)
        all_ok &= ok
        print(f"  db[{i}] expect={a.get('expect')} -> {'PASS' if ok else 'FAIL'} | {detail}")
    return all_ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", help="用例 yaml 文件")
    ap.add_argument("--id", default="", help="只跑指定用例ID")
    ap.add_argument("--sql", help="直接跑一条 SQL")
    ap.add_argument("--expect", default="", help="配合 --sql 的期望 DSL")
    ap.add_argument("--verbose", action="store_true")
    a = ap.parse_args()

    if a.sql:
        rows = fetch(a.sql)
        ok, detail = judge(rows, a.expect)
        print(f"SQL: {a.sql}")
        print(f"原始结果: {rows}")
        print(f"expect={a.expect} -> {'PASS' if ok else 'FAIL'} | {detail}")
        sys.exit(0 if ok else 1)

    if not a.case:
        a.case = os.path.join(CASES_DIR, "biz-input-type-3acca03.yaml")
    with open(a.case, encoding="utf-8") as f:
        cases = yaml.safe_load(f) or []
    if a.id:
        cases = [c for c in cases if c["id"] == a.id]
    results = [run_case(c, a.verbose) for c in cases]
    print(f"\n汇总: {sum(results)}/{len(results)} 条用例的 DB 断言全部通过")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
