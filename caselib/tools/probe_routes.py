"""对 621 条路由做只读/安全探测，产出回归基线。

安全策略（原则：绝不产生业务数据）
- 读接口：正常调用（分页 1/10 或 id=999999999）
- 写接口：仅在「Controller 有显式前置校验」时发空体触发校验；
          或有 id 入参时传不存在 id（999999999）触发"记录不存在"；
          其余跳过，标 needs_manual。
- 高危副作用接口：黑名单直接不调。

用法：python tools/probe_routes.py [--only base,pay] [--limit N] [--workers 4]
输出：raw/probe.json
"""
import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
sys.path.insert(0, LIB)
OUT = os.path.join(LIB, "raw", "probe.json")

API = _api_base()
BASE = _web_base()
USER, PWD = "ttc", "111111"

SKIP_PROBE = [
    "/account/snapshot", "/invoice/autoMatch", "/invoice/manualMatchAsync",
    "/file/migration", "/invoice/match",
]
READ_SUFFIX = (
    "query", "page", "list", "detail", "getbyid", "select", "tree", "count", "statistics",
    "find", "search", "export", "download", "get", "info", "check", "validate", "preview",
    "summary", "total", "calc", "calculate", "remain", "exist", "verify", "menu", "option",
    "dictionary", "dict", "print", "pdf", "template", "history", "log",
)
WRITE_SUFFIX = (
    "save", "add", "update", "upd", "delete", "del", "invalid", "confirm", "commit",
    "takeeffect", "submit", "approve", "reject", "cancel", "close", "settle", "match",
    "sync", "generate", "start", "import", "upload", "push", "send", "audit", "revoke",
    "enable", "disable", "reset", "bind", "unbind", "batch", "copy", "move", "settlenum",
)
ID_NAMES = ("id", "ids", "contractid", "deliveryid", "customerid", "goodsid")
NOT_ID = ("serialversionuid", "createuserid", "updateuserid", "tenantid", "rentid",
          "createby", "updateby")


def login():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json;charset=UTF-8",
                      "Origin": BASE, "Referer": BASE + "/"})
    r = s.post(API + "/huanghe/user/userLogin",
               data=json.dumps({"account": USER, "password": PWD, "systemId": 1}), timeout=20)
    j = r.json()
    data = j.get("data") or {}
    tok = (data.get("token") or (data.get("user") or {}).get("token")) \
        if isinstance(data, dict) else None
    if not tok:
        raise SystemExit(f"登录失败: {json.dumps(j, ensure_ascii=False)[:300]}")
    return tok


def kind_of(path):
    tail = path.rstrip("/").split("/")[-1].lower()
    if tail in WRITE_SUFFIX:
        return "write"
    if tail in READ_SUFFIX:
        return "read"
    if any(k in path.lower() for k in ("/export", "/download", "/print", "/pdf")):
        return "read"
    return "unknown"


def default_val(t):
    t = (t or "").lower()
    if "string" in t:
        return "QA_PROBE"
    if "bigdecimal" in t or "double" in t or "float" in t:
        return 1.0
    if "long" in t:
        return 999999999
    if "bool" in t:
        return True
    if "date" in t or "time" in t:
        return "2026-01-01"
    if "list" in t or t.startswith("array"):
        return []
    return 1


def build(path, ent):
    """返回 (kind, method, query, body, note)；note=skip 表示不探"""
    if any(x in path for x in SKIP_PROBE):
        return None, None, None, None, "黑名单：高危副作用"
    k = kind_of(path)
    method = ent["methods"][0]
    query, body = {}, None
    has_id = False
    for p in ent.get("params") or []:
        if p["in"] == "body":
            continue
        if p["in"] in ("requestParam", "path"):
            n = (p.get("name") or "").lower()
            if n in ID_NAMES or n.endswith("id") or n.endswith("ids"):
                query[p["name"]] = 999999999
                has_id = True
            elif "code" in n or "no" == n[-2:]:
                query[p["name"]] = "QA_NOT_EXIST"
            else:
                query[p["name"]] = default_val(p.get("type"))
    b = ent.get("body")
    dto = (ent.get("dto") or {}).get((b or {}).get("generic") or (b or {}).get("type")) or {}
    id_fields = [n for n in dto
                 if (n.lower() in ID_NAMES or n.lower().endswith("id"))
                 and n.lower() not in NOT_ID]
    if b:
        if k == "read" or b["type"] == "QueryDTO":
            k = "read" if k == "unknown" else k
            # condition 必须给对象：为 null 时后端会 NPE，网关再把结果映射成 401
            body = {"pageNo": 1, "pageSize": 10, "condition": {}}
        elif ent.get("guards"):
            body = {}          # 命中 Controller 显式校验，零副作用
            has_id = bool(id_fields)
        elif id_fields:
            body = {n: 999999999 for n in id_fields}
            has_id = True
        else:
            return k, method, query, None, "主体无 id 且无前置校验，跳过以免造数"
    elif k != "read":
        if not has_id and not query:
            return k, method, query, None, "写接口无 id 且无校验，跳过以免造数"
    return k, method, query, body, ""


def shape(x, depth=0):
    if isinstance(x, dict):
        return {k: shape(v, depth + 1) for k, v in list(x.items())[:12]} if depth < 2 else "obj"
    if isinstance(x, list):
        return [shape(x[0], depth + 1)] if x else []
    return type(x).__name__


def probe_one(args):
    path, ent, tok = args
    k, method, query, body, note = build(path, ent)
    rec = {"path": path, "kind": k, "method": method, "handler": ent["handler"],
           "api_op": ent.get("api_op", ""), "note": note}
    if not method:
        rec["result"] = "skipped"
        return rec
    url = API + path
    hdr = {"token": tok, "Content-Type": "application/json;charset=UTF-8",
           "Origin": BASE, "Referer": BASE + "/"}
    t0 = time.time()
    kw = {"headers": hdr, "timeout": 25}
    payload = json.dumps(body if body is not None else {})
    try:
        if method == "GET":
            r = requests.get(url, params=query, **kw)
        elif method == "DELETE":
            r = requests.delete(url, params=query, **kw)
        elif method == "PUT":
            r = requests.put(url, params=query, data=payload, **kw)
        elif method == "PATCH":
            r = requests.patch(url, params=query, data=payload, **kw)
        else:
            r = requests.post(url, params=query, data=payload, **kw)
    except Exception as e:
        rec.update(result="error", error=f"{type(e).__name__}: {e}"[:200],
                   ms=int((time.time() - t0) * 1000))
        return rec
    ms = int((time.time() - t0) * 1000)
    txt = r.text or ""
    rec.update(status=r.status_code, ms=ms, sent={"query": query, "body": body})
    rec["resp_len"] = len(txt)
    try:
        j = r.json()
        rec["json"] = True
        rec["code"] = j.get("code")
        rec["message"] = str(j.get("message") or j.get("msg") or "")[:200]
        rec["data_shape"] = shape(j.get("data"))
        rec["total_count"] = j.get("totalCount") or (j.get("data") or {}).get("total") \
            if isinstance(j.get("data"), dict) else j.get("totalCount")
        if j.get("code") == 0:
            rec["result"] = "ok"
        else:
            rec["result"] = "biz_reject"
    except Exception:
        rec["json"] = False
        rec["snippet"] = txt.strip()[:200]
        if "No message available" in txt:
            rec["result"] = "route_missing"
        elif r.status_code >= 500 or "java." in txt or "at org." in txt or "Exception" in txt:
            rec["result"] = "internal_leak"
        else:
            rec["result"] = "not_json"
    if "java." in txt or "org.springframework" in txt or "\tat com." in txt:
        rec["leak"] = True
    return rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    routes = json.load(open(os.path.join(LIB, "raw", "params.json"), encoding="utf-8"))["routes"]
    items = sorted(routes.items())
    if a.only:
        doms = [x.strip() for x in a.only.split(",")]
        items = [(p, e) for p, e in items
                 if any(d == p.replace("/huanghe/", "").split("/")[0] for d in doms)]
    if a.limit:
        items = items[:a.limit]
    tok = login()
    print(f"token ok，探测 {len(items)} 条路由")
    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        recs = list(ex.map(probe_one, [(p, e, tok) for p, e in items]))
    agg = {}
    for r in recs:
        agg[r["result"]] = agg.get(r["result"], 0) + 1
    json.dump({"at": time.strftime("%Y-%m-%d %H:%M:%S"), "total": len(recs),
               "summary": agg, "routes": recs},
              open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("结果分布：", json.dumps(agg, ensure_ascii=False))
    print("→", OUT)
    for r in recs:
        if r["result"] in ("route_missing", "internal_leak", "not_json", "error"):
            print(f"  ⚠ {r['result']:14} {r['method']:6} {r['path']} "
                  f"{(r.get('message') or r.get('snippet') or r.get('error') or '')[:70]}")


if __name__ == "__main__":
    main()
