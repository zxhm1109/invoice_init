"""把骨架用例升级为可执行回归用例。

输入：raw/params.json（源码入参）、raw/probe.json（探测基线）、cases/_auto/*.yaml（已有 ID）
输出：覆盖 cases/_auto/*.yaml，status=active + exec（可机械执行）+ expect（可判定断言）

expect DSL（run.py 解析，不用 eval）：
    json            响应必须是 JSON
    http=200        HTTP 状态码等于
    code=0 / code!=0 / code!=505
    msg~关键词       消息包含关键词
    no_leak         响应体不含 SQL/Java 栈/表名
    has:data        data 不为空
    list:records    data 或 data.records 是数组
"""
import glob
import json
import os
import re
import sys

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
CASES = os.path.join(LIB, "cases")
AUTO = os.path.join(CASES, "_auto")
CN = {"base": "基础数据", "contract": "合同", "pay": "资金", "stock": "库存",
      "forward": "远期", "user": "用户", "power": "权限", "system": "系统",
      "approve": "审批", "report": "报表", "msg": "消息", "agent": "代理",
      "other": "其他"}


def load_ids():
    """路由 -> (id, 原 title)；骨架文件里一条路由一条用例"""
    m = {}
    for f in glob.glob(os.path.join(AUTO, "*.yaml")):
        for c in yaml.safe_load(open(f, encoding="utf-8")) or []:
            for r in c.get("routes") or []:
                p = r.split(" ", 1)[-1]
                m[p] = (c["id"], c.get("title", ""), os.path.basename(f))
    return m


DOMAINS = {"base", "contract", "pay", "stock", "forward", "user", "power",
           "system", "approve", "report", "msg", "agent", "other", "platform"}


def dom_of(path, ent=None):
    """以 Controller 所在包为准（源码事实），比 URL 第一段可靠"""
    f = (ent or {}).get("file", "")
    m = re.search(r"/controller/(\w+)/", f)
    if m and m.group(1) in DOMAINS:
        return m.group(1)
    seg = path.replace("/huanghe/", "").split("/")
    if seg and seg[0] in DOMAINS:
        return seg[0]
    return "other"


def module_of(path, ent):
    f = ent.get("file", "")
    cls = os.path.basename(f).replace("Controller.java", "")
    return cls or dom_of(path)


def classify(rec):
    """返回 (type, priority, status, expect[], note)"""
    msg = (rec.get("message") or "").strip()
    code = rec.get("code")
    res = rec.get("result")
    leak = bool(rec.get("leak"))
    if res == "skipped":
        return "功能", "P3", "draft", [], rec.get("note") or "黑名单，需人工执行"
    if "JSON parse error" in msg or "multipart" in msg or "Content type" in msg \
            or "Request method" in msg or "For input string" in msg:
        return "契约", "P3", "draft", [], f"探测请求体与实际入参不符：{msg[:60]}"
    if "Error querying database" in msg or "Error updating database" in msg:
        return "可用性", "P0", "active", ["json", "http=200", "no_leak", "code!=505"], \
            "数据库结构缺失/异常原文外泄"
    if rec.get("status") == 401 or (code == 404 and "No message available" in msg):
        return "契约", "P1", "active", ["json", "http=200", "no_leak", "code!=404"], \
            "查不到数据时返回网关 401/404，应为业务错误码"
    if res == "ok":
        exp = ["json", "http=200", "code=0"]
        sh = rec.get("data_shape")
        if isinstance(sh, dict) and sh:
            exp.append("has:data")
        elif isinstance(sh, list) and sh:
            exp.append("list:records")
        note = "" if sh else "当前环境该查询结果为空，空集属正常（见 testdata/测试数据清单.md 空表）"
        return "功能", "P1", "active", exp, note
    if res == "not_json":
        if rec.get("resp_len", 0) > 0 and rec.get("status") == 200:
            return "功能", "P2", "active", ["http=200", "binary"], "导出/下载类，二进制响应"
        return "契约", "P2", "draft", [], (rec.get("snippet") or "")[:80]
    if res == "error":
        return "可用性", "P1", "active", ["http=200"], f"探测异常：{rec.get('error')}"
    # biz_reject 且有明确业务语义
    kw = None
    for k in ("不存在", "不能为空", "必填", "缺少", "不能", "已作废", "已关闭",
              "重复", "超出", "超过", "晚于", "早于", "不允许"):
        if k in msg:
            kw = k
            break
    exp = ["json", "http=200", "code!=0"]
    if kw:
        exp.append(f"msg~{kw}")
        return "功能", "P2", "active", exp, f"守卫文案：{msg[:40]}"
    return "契约", "P2", "active", ["json", "http=200", "no_leak"], \
        f"低信息量错误：{msg[:40] or '空消息'}"


def build_exec(rec, ent):
    sent = rec.get("sent") or {}
    return [{
        "method": rec["method"],
        "path": rec["path"],
        "query": sent.get("query") or {},
        "body": sent.get("body"),
        "auth": True,
    }]


def main():
    params = json.load(open(os.path.join(LIB, "raw", "params.json"), encoding="utf-8"))["routes"]
    probe = json.load(open(os.path.join(LIB, "raw", "probe.json"), encoding="utf-8"))
    ids = load_ids()
    by_file = {}
    stats = {}
    reg_seq = {}
    for rec in probe["routes"]:
        p = rec["path"]
        ent = params.get(p) or {}
        if p not in ids:
            d0 = dom_of(p, ent)
            reg_seq[d0] = reg_seq.get(d0, 0) + 1
            cid = f"REG-{d0.upper()[:8]}-{reg_seq[d0]:03d}"
            old_title, fname = "", "_reg-core.yaml"
        else:
            cid, old_title, fname = ids[p]
        typ, pri, status, exp, note = classify(rec)
        d = dom_of(p, ent)
        mod = module_of(p, ent)
        op = ent.get("api_op") or rec.get("handler") or ""
        tail = p.rstrip("/").split("/")[-1]
        title = f"{CN.get(d, d)}-{mod}-{op or tail}"
        steps = [{"action": f"调用 {rec['method']} {p}",
                  "input": json.dumps(rec.get("sent") or {}, ensure_ascii=False)[:120],
                  "expect": "；".join(exp) or "人工判定"}]
        method = rec.get("method") or ((ent.get("methods") or ["POST"])[0])
        rec = dict(rec, method=method)
        c = {
            "id": cid,
            "title": title[:80],
            "domain": d,
            "module": mod[:40],
            "type": typ,
            "priority": pri,
            "status": status,
            "basis": "源码",
            "routes": [f"{rec['method']} {p}"],
            "preconditions": ["已登录，token 有效"] if status == "active" else [],
            "data": {"needs": ["该接口依赖的业务数据"], "pool": "readonly"},
            "steps": steps,
            "assertions": [{"kind": "http" if e.startswith(("http=", "json", "binary")) else "body",
                            "expr": e} for e in exp] or
                          [{"kind": "manual", "expr": note or "待补充"}],
            "exec": build_exec(rec, ent) if status == "active" else [],
            "expect": exp,
            "review": {"state": "approved" if status == "active" else "pending",
                       "by": "probe-baseline", "at": probe["at"][:10]},
            "tags": ["regression", "probe"],
        }
        if note:
            c["_note"] = note
        if rec.get("ms"):
            c["_probe"] = {"code": rec.get("code"), "http": rec.get("status"),
                           "ms": rec.get("ms"), "result": rec.get("result")}
        by_file.setdefault(fname, []).append(c)
        stats[status] = stats.get(status, 0) + 1

    total = 0
    for fname, cases in by_file.items():
        cases.sort(key=lambda x: x["id"])
        head = (f"# 回归用例（自动生成，基线 {probe['at']}）—— 不要手改，重算会覆盖\n"
                f"# 执行：python tools/run.py --all   单条：--id <用例ID>   按域：--domain contract,pay\n"
                f"# 重新生成：python tools/probe_routes.py && python tools/gen_regression.py\n")
        with open(os.path.join(AUTO, fname), "w", encoding="utf-8") as f:
            f.write(head)
            yaml.safe_dump(cases, f, allow_unicode=True, sort_keys=False, width=200)
        total += len(cases)
    print(f"生成 {total} 条｜{stats}")
    print("预期执行结果（按当前环境）：")
    for rec in probe["routes"]:
        pass
    print("下一步：python tools/run.py --all")


if __name__ == "__main__":
    main()
