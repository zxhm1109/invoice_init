"""执行用例库里的可执行回归用例（status=active 且有 exec）。

用法：
    python tools/run.py --all                 # 全部 active
    python tools/run.py --domain pay
    python tools/run.py --id API-PAY-001,REG-CONTRACT-003
    python tools/run.py --all --workers 6

输出：
    reports/run-<时间戳>.json    逐条明细
    reports/run-latest.md        汇总（失败按原因归类）
"""
import argparse
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import requests
import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
REPORTS = os.path.join(LIB, "reports")
API = _api_base()
BASE = _web_base()
from lib.config import system as _system  # noqa: E402
_auth = (_system("CTRM").get("auth") or {})
ACCOUNT, PASSWORD = _auth.get("account", ""), _auth.get("password", "")
TOKEN_FILE = os.path.join(LIB, "raw", "token.txt")

LEAK_RE = re.compile(
    r"java\.|org\.springframework|org\.apache|com\.funong|\bat [a-z]+\.|### Error|"
    r"SQLSyntaxError|MyBatis|PersistenceException|select |update |insert into ", re.I)


def login(force=False):
    if not force and os.path.exists(TOKEN_FILE):
        t = open(TOKEN_FILE, encoding="utf-8").read().strip()
        if t:
            r = requests.post(API + "/huanghe/dict/query", json={"pageNo": 1, "pageSize": 1},
                              headers={"token": t, "Content-Type": "application/json"}, timeout=20)
            try:
                if r.json().get("code") == 0:
                    return t
            except Exception:
                pass
    r = requests.post(API + "/huanghe/user/userLogin",
                      json={"account": ACCOUNT, "password": PASSWORD, "systemId": 1},
                      headers={"Content-Type": "application/json"}, timeout=20)
    j = r.json()
    d = j.get("data") or {}
    tok = d.get("token") or (d.get("user") or {}).get("token")
    if not tok:
        sys.exit(f"登录失败: {json.dumps(j, ensure_ascii=False)[:200]}")
    os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
    open(TOKEN_FILE, "w", encoding="utf-8").write(tok)
    return tok


def send(step, tok):
    h = {"Content-Type": "application/json;charset=UTF-8", "Origin": BASE,
         "Referer": BASE + "/"}
    if step.get("auth", True) and tok:
        h["token"] = tok
    url = API + step["path"]
    m = step["method"]
    body = step.get("body", None)
    payload = json.dumps(body if body is not None else {})
    t0 = time.time()
    try:
        if m == "GET":
            r = requests.get(url, params=step.get("query") or {}, headers=h, timeout=35)
        elif m == "DELETE":
            r = requests.delete(url, params=step.get("query") or {}, headers=h, timeout=35)
        elif m == "PUT":
            r = requests.put(url, params=step.get("query") or {}, data=payload, headers=h, timeout=35)
        elif m == "PATCH":
            r = requests.patch(url, params=step.get("query") or {}, data=payload, headers=h, timeout=35)
        else:
            r = requests.post(url, params=step.get("query") or {}, data=payload, headers=h, timeout=35)
    except Exception as e:
        return {"status": -1, "text": f"EXC {type(e).__name__}: {e}"[:300], "ms": 0, "json": None}
    txt = r.text or ""
    try:
        j = r.json()
    except Exception:
        j = None
    return {"status": r.status_code, "text": txt, "json": j,
            "ms": int((time.time() - t0) * 1000)}


def check(exp, r):
    """返回 (ok, detail)"""
    txt = r["text"]
    j = r["json"]
    body = j if isinstance(j, dict) else {}
    data = body.get("data")
    if exp == "json":
        return (j is not None), ("JSON" if j is not None else txt[:60])
    if exp == "binary":
        ok = r["status"] == 200 and len(txt) > 0 and j is None
        return ok, f"len={len(txt)}"
    if exp == "no_leak":
        m = LEAK_RE.search(txt)
        return (m is None), (f"泄露:{m.group(0)}" if m else "")
    if exp.startswith("http="):
        v = int(exp.split("=")[1])
        return r["status"] == v, f"实际 {r['status']}"
    if exp.startswith("code!="):
        v = int(exp.split("!=")[1])
        return body.get("code") != v, f"实际 code={body.get('code')}"
    if exp.startswith("code="):
        v = int(exp.split("=")[1])
        return body.get("code") == v, f"实际 code={body.get('code')}"
    if exp.startswith("msg~"):
        kw = exp[4:]
        msg = str(body.get("message") or body.get("msg") or "")
        return kw in msg, f"message={msg[:40]}"
    if exp.startswith("has:"):
        f = exp[4:]
        v = body.get(f) if f in body else (data or {}).get(f) if isinstance(data, dict) else None
        return bool(v) or v == 0, f"{f}={'空' if v in (None, '', [], {}) else '有值'}"
    if exp.startswith("list:"):
        f = exp[5:]
        v = data
        if isinstance(data, dict):
            v = data.get(f) if f in data else data.get("records")
        if isinstance(data, list) and f == "records":
            v = data
        return isinstance(v, list), f"类型 {type(v).__name__}"
    return True, f"未知断言 {exp}"


def run_case(c, tok):
    steps = c.get("exec") or []
    resp = []
    for s in steps:
        resp.append(send(s, tok))
    if not resp:
        return {"id": c["id"], "title": c.get("title"), "status": "skipped",
                "reason": "无可执行步骤", "routes": c.get("routes")}
    r = resp[-1]
    fails = []
    for e in c.get("expect") or []:
        ok, detail = check(e, r)
        if not ok:
            fails.append(f"{e} ({detail})")
    return {
        "id": c["id"], "title": c.get("title"), "routes": c.get("routes"),
        "domain": c.get("domain"), "module": c.get("module"), "priority": c.get("priority"),
        "type": c.get("type"),
        "status": "pass" if not fails else "fail",
        "fails": fails,
        "http": r["status"], "code": (r["json"] or {}).get("code") if isinstance(r["json"], dict) else None,
        "msg": str(((r["json"] or {}) if isinstance(r["json"], dict) else {}).get("message") or "")[:120],
        "ms": r["ms"], "resp_head": r["text"][:200].replace("\n", " "),
        "note": c.get("_note") or "",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--domain", default="")
    ap.add_argument("--id", default="")
    ap.add_argument("--priority", default="")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()

    idx = json.load(open(os.path.join(LIB, "index.json"), encoding="utf-8"))
    cases = list(idx["cases"].values()) if isinstance(idx.get("cases"), dict) else idx["cases"]
    pool = [c for c in cases if c.get("status") == "active" and c.get("exec")]
    if a.domain:
        ds = {x.strip() for x in a.domain.split(",")}
        pool = [c for c in pool if c.get("domain") in ds]
    if a.id:
        want = {x.strip() for x in a.id.split(",")}
        pool = [c for c in pool if c["id"] in want]
    if a.priority:
        ps = {x.strip() for x in a.priority.split(",")}
        pool = [c for c in pool if c.get("priority") in ps]
    if a.limit:
        pool = pool[:a.limit]
    if not pool:
        sys.exit("没有匹配的 active 用例（检查 --domain/--id）")

    tok = login()
    print(f"执行 {len(pool)} 条用例…")
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        results = list(ex.map(lambda c: run_case(c, tok), pool))
    cost = round(time.time() - t0, 1)

    agg = {}
    for r in results:
        agg[r["status"]] = agg.get(r["status"], 0) + 1
    os.makedirs(REPORTS, exist_ok=True)
    ts = time.strftime("%Y%m%d-%H%M%S")
    out = os.path.join(REPORTS, f"run-{ts}.json")
    json.dump({"at": time.strftime("%Y-%m-%d %H:%M:%S"), "cost_s": cost,
               "summary": agg, "results": results},
              open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    # 失败归类
    def cat(r):
        if r["http"] == 401:
            return "网关401（数据不存在被映射成未授权）"
        if "Error querying database" in r["msg"] or "Error updating database" in r["msg"]:
            return "数据库结构异常（表/字段缺失）"
        if "JSON parse error" in r["msg"]:
            return "反序列化失败"
        if "multipart" in r["msg"]:
            return "请求类型不符"
        if r["http"] == -1:
            return "请求异常/超时"
        if any("code=" in f and "code=0" in f for f in r["fails"]):
            return "业务返回非成功码"
        if any("no_leak" in f for f in r["fails"]):
            return "响应泄露内部信息"
        return "其他"

    fails = [r for r in results if r["status"] == "fail"]
    lines = [f"# 回归执行报告 {time.strftime('%Y-%m-%d %H:%M')}", "",
             f"- 执行 **{len(results)}** 条，通过 **{agg.get('pass', 0)}**，"
             f"失败 **{agg.get('fail', 0)}**，跳过 {agg.get('skipped', 0)}",
             f"- 耗时 {cost}s（并发 {a.workers}）",
             f"- 明细：`reports/run-{ts}.json`", ""]
    if fails:
        from collections import Counter
        c = Counter(cat(r) for r in fails)
        lines += ["## 失败归类", "", "| 原因 | 条数 |", "|---|---|"]
        lines += [f"| {k} | {v} |" for k, v in c.most_common()]
        lines += ["", "## 失败明细（前 60）", "",
                  "| 用例 | 接口 | HTTP | code | 未通过断言 | 消息 |", "|---|---|---|---|---|---|"]
        for r in fails[:60]:
            lines.append(f"| {r['id']} | {','.join(r['routes'] or [])[:46]} | {r['http']} | "
                         f"{r['code']} | {'; '.join(r['fails'])[:60]} | {r['msg'][:40]} |")
    md = os.path.join(REPORTS, "run-latest.md")
    open(md, "w", encoding="utf-8").write("\n".join(lines))
    print(f"通过 {agg.get('pass',0)}｜失败 {agg.get('fail',0)}｜跳过 {agg.get('skipped',0)}｜{cost}s")
    print("→", out, "\n→", md)
    if fails:
        from collections import Counter
        for k, v in Counter(cat(r) for r in fails).most_common():
            print(f"  {v:4}  {k}")


if __name__ == "__main__":
    main()
