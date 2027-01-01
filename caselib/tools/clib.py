#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
用例库内核：加载 / 校验 / 建索引 / 覆盖率。

用例存在 cases/<域>.yaml，一个文件一个 YAML 列表。
索引落到 index.json，供 select_tests.py、pr2case.py 消费，避免每次扫全库。

用法：
  python tools/clib.py stats
  python tools/clib.py index
  python tools/clib.py validate
  python tools/clib.py coverage
  python tools/clib.py show BIZ-SP-14
  python tools/clib.py routes /huanghe/contractDelivery/settle
"""
import glob
import json
import os
import re
import sys
from collections import OrderedDict, defaultdict

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
QA = os.path.dirname(LIB)
CASES_DIR = os.path.join(LIB, "cases")
INDEX = os.path.join(LIB, "index.json")
REPORTS = os.path.join(LIB, "reports")
MAPPING = os.path.join(QA, "incremental", "mapping.json")

ID_RE = re.compile(r"^([A-Z]{2,6}-[A-Z0-9]{2,8}-\d{2,3}|[A-Z]-\d{2})$")
ROUTE_RE = re.compile(r"^(GET|POST|PUT|DELETE|PATCH|OPTIONS) (/[^\s]*)$")
REQUIRED = ["id", "title", "domain", "type", "priority", "status", "basis", "routes", "assertions"]

DOMAIN_ALIAS = {"delivery": "contract", "settle": "contract", "trade": "contract"}


def load_routes():
    m = json.load(open(MAPPING, encoding="utf-8"))
    return m["routes"]


def load_cases(with_auto=True):
    """返回 (cases, errors)。cases 为 OrderedDict，按文件名+顺序。"""
    files = sorted(glob.glob(os.path.join(CASES_DIR, "**", "*.yaml"), recursive=True))
    out, errors = OrderedDict(), []
    for fn in files:
        if not with_auto and os.sep + "_auto" + os.sep in fn:
            continue
        rel = os.path.relpath(fn, LIB).replace("\\", "/")
        try:
            data = yaml.safe_load(open(fn, encoding="utf-8")) or []
        except Exception as e:
            errors.append((rel, f"YAML 解析失败: {e}"))
            continue
        if not isinstance(data, list):
            errors.append((rel, "文件根节点必须是列表"))
            continue
        for c in data:
            if not isinstance(c, dict) or "id" not in c:
                errors.append((rel, f"条目缺少 id: {str(c)[:60]}"))
                continue
            c["_file"] = rel
            if c["id"] in out:
                errors.append((rel, f"用例 ID 重复: {c['id']}（已在 {out[c['id']]['_file']}）"))
                continue
            out[c["id"]] = c
    return out, errors


def parse_route(s):
    m = ROUTE_RE.match(s or "")
    return (m.group(1), m.group(2)) if m else (None, None)


def schema_issues(c, sch=None):
    """按 schema.json 做结构校验（不引入 jsonschema 依赖）"""
    sch = sch or json.load(open(os.path.join(LIB, "schema.json"), encoding="utf-8"))
    out = []
    for k in sch["required"]:
        if k not in c:
            out.append(f"schema: 缺少 {k}")
    if sch.get("additionalProperties") is False:
        for k in c:
            if k.startswith("_"):
                continue
            if k not in sch["properties"]:
                out.append(f"schema: 未知字段 {k}")
    for k, spec in sch["properties"].items():
        if k not in c:
            continue
        v = c[k]
        if "enum" in spec and v not in spec["enum"]:
            out.append(f"schema: {k}={v!r} 不在枚举内")
        if spec.get("type") == "array" and not isinstance(v, list):
            out.append(f"schema: {k} 应为数组")
        if spec.get("type") == "object" and not isinstance(v, dict):
            out.append(f"schema: {k} 应为对象")
        if spec.get("type") == "string" and not isinstance(v, str):
            out.append(f"schema: {k} 应为字符串")
    return out


def validate(cases, routes):
    """返回 [(level, id, msg)]，level ∈ error/warn"""
    issues = []
    for cid, c in cases.items():
        for f in REQUIRED:
            if f not in c:
                issues.append(("error", cid, f"缺少必填字段 {f}"))
            elif c[f] in (None, ""):
                issues.append(("error", cid, f"必填字段 {f} 为空"))
        if not ID_RE.match(cid):
            issues.append(("error", cid, "ID 不符合命名规则"))
        for msg in schema_issues(c):
            issues.append(("error", cid, msg))
        if c.get("type") == "功能" and not c.get("steps"):
            issues.append(("warn", cid, "功能类用例没有 steps"))
        for r in c.get("routes") or []:
            meth, path = parse_route(r)
            if not path:
                issues.append(("error", cid, f"路由格式错误（应 '<METHOD> <path>'）: {r}"))
                continue
            if path not in routes:
                issues.append(("error", cid, f"路由不存在于源码基线: {path}"))
                continue
            if meth not in routes[path]["methods"]:
                issues.append(("error", cid, f"{path} 不支持 {meth}，源码为 {routes[path]['methods']}"))
        res = (c.get("result") or {}).get("status")
        if res and res not in ("pass", "fail", "blocked", "not_run"):
            issues.append(("error", cid, f"result.status 非法: {res}"))
        if res == "fail" and not c.get("defects") and not (c.get("result") or {}).get("note"):
            issues.append(("warn", cid, "失败用例未关联缺陷，也没有 note"))
        if (c.get("data") or {}).get("pool") == "writable" and not (c.get("data") or {}).get("cleanup"):
            issues.append(("warn", cid, "写数据池用例未声明 cleanup"))
        if c.get("status") == "active" and not c.get("assertions"):
            issues.append(("error", cid, "active 用例必须有 assertions"))
        if c.get("status") == "draft" and (c.get("review") or {}).get("state") == "approved":
            issues.append(("warn", cid, "draft 用例被标记 approved，状态自相矛盾"))
    # 标题重复提醒
    seen = {}
    for cid, c in cases.items():
        k = (c.get("module"), c.get("title"))
        if k in seen:
            issues.append(("warn", cid, f"与 {seen[k]} 标题重复: {c.get('title')}"))
        seen[k] = cid
    return issues


def build_index(cases, routes):
    by_route = defaultdict(lambda: {"methods": [], "cases": []})
    by_domain = defaultdict(lambda: {"total": 0, "active": 0, "draft": 0, "cases": []})
    for path, meta in routes.items():
        by_route[path]["methods"] = meta["methods"]
    for cid, c in cases.items():
        by_domain[c["domain"]]["cases"].append(cid)
        for r in c.get("routes") or []:
            _, path = parse_route(r)
            if path in by_route and cid not in by_route[path]["cases"]:
                by_route[path]["cases"].append(cid)

    covered_a, covered_d = set(), set()
    for path, v in by_route.items():
        for cid in v["cases"]:
            st = cases[cid].get("status")
            if st == "active":
                covered_a.add(path)
            elif st == "draft":
                covered_d.add(path)
    total_routes = len(routes)
    dom = {}
    for d, meta in json.load(open(MAPPING, encoding="utf-8"))["domains"].items():
        dom[d] = {"routes": len(meta["routes"]),
                  "active": len([r for r in meta["routes"] if r in covered_a]),
                  "draft": len([r for r in meta["routes"] if r in covered_d and r not in covered_a])}

    stats = OrderedDict()
    for st in ("active", "draft", "deprecated"):
        stats[st] = sum(1 for c in cases.values() if c.get("status") == st)
    stats["cases"] = len(cases)
    stats["routes"] = total_routes
    stats["routes_active"] = len(covered_a)
    stats["routes_draft"] = len(covered_d - covered_a)
    stats["routes_none"] = total_routes - len(covered_a | covered_d)
    stats["by_domain"] = dom
    return {
        "generated_from": "qa/caselib/cases/**/*.yaml",
        "totals": stats,
        "cases": {cid: {k: v for k, v in c.items() if k != "_file"} | {"_file": c["_file"]}
                  for cid, c in cases.items()},
        "by_route": {p: v for p, v in sorted(by_route.items())},
        "by_domain": {d: {"cases": v["cases"]} for d, v in by_domain.items()},
    }


def cmd_index():
    cases, errs = load_cases()
    if errs:
        for f, m in errs:
            print(f"[YAML] {f}: {m}")
        sys.exit(1)
    idx = build_index(cases, load_routes())
    json.dump(idx, open(INDEX, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    t = idx["totals"]
    print(f"用例 {t['cases']}（active {t['active']} / draft {t['draft']} / deprecated {t['deprecated']}）")
    print(f"路由 {t['routes']}：active 覆盖 {t['routes_active']}，仅 draft {t['routes_draft']}，无用例 {t['routes_none']}")
    print(f"→ {os.path.relpath(INDEX, LIB)}")


def cmd_validate():
    routes = load_routes()
    cases, errs = load_cases()
    for f, m in errs:
        print(f"ERROR {f}: {m}")
    issues = validate(cases, routes)
    e = [i for i in issues if i[0] == "error"]
    w = [i for i in issues if i[0] == "warn"]
    for lv, cid, msg in e + w:
        print(f"{lv.upper():5} {cid:14} {msg}")
    print(f"\n合计 {len(cases)} 条用例：error {len(e)}，warn {len(w)}（YAML 层错误 {len(errs)}）")
    sys.exit(1 if (e or errs) else 0)


def cmd_stats():
    cases, _ = load_cases()
    by_type, by_pri, by_res = defaultdict(int), defaultdict(int), defaultdict(int)
    for c in cases.values():
        by_type[c.get("type")] += 1
        by_pri[c.get("priority")] += 1
        by_res[(c.get("result") or {}).get("status", "not_run")] += 1
    print("按类型：" + "，".join(f"{k} {v}" for k, v in sorted(by_type.items(), key=lambda x: -x[1])))
    print("按优先级：" + "，".join(f"{k} {by_pri[k]}" for k in ("P0", "P1", "P2", "P3")))
    print("按结果：" + "，".join(f"{k} {v}" for k, v in by_res.items()))
    print(f"自动化脚本引用：" + str(sum(1 for c in cases.values() if (c.get("data") or {}).get("refs"))) + " 条带数据引用")


def cmd_show(cid):
    cases, _ = load_cases()
    if cid not in cases:
        sys.exit(f"没有 {cid}")
    print(yaml.safe_dump([cases[cid]], allow_unicode=True, sort_keys=False, width=120))


def cmd_routes(path):
    cases, _ = load_cases()
    hit = [(cid, c) for cid, c in cases.items() if any(r.endswith(" " + path) for r in c.get("routes") or [])]
    print(f"{path}: {len(hit)} 条用例")
    for cid, c in hit:
        print(f"  {cid:14} [{c['status']:8}] {c['type']:6} {c['title']}")


def cmd_validate_file(path):
    sch = json.load(open(os.path.join(LIB, "schema.json"), encoding="utf-8"))
    data = yaml.safe_load(open(path, encoding="utf-8")) or []
    routes = load_routes()
    bad = 0
    for c in data:
        msgs = schema_issues(c, sch)
        if not ID_RE.match(c.get("id", "")):
            msgs.append("ID 不符合命名规则")
        for r in c.get("routes") or []:
            meth, p = parse_route(r)
            if p and p not in routes:
                msgs.append(f"路由不存在于源码基线: {p}")
            elif p and meth not in routes[p]["methods"]:
                msgs.append(f"{p} 不支持 {meth}")
        if msgs:
            bad += 1
            print(f"{c.get('id', '?')}: " + "；".join(msgs))
    print(f"{path}: {len(data)} 条，问题 {bad} 条")
    sys.exit(1 if bad else 0)


def cmd_coverage():
    cases, _ = load_cases()
    idx = build_index(cases, load_routes())
    t = idx["totals"]
    L = ["# 用例库覆盖率", "",
         f"- 路由总数 **{t['routes']}**",
         f"- active 用例覆盖 **{t['routes_active']}**（{t['routes_active']*100//max(t['routes'],1)}%）",
         f"- 仅 draft 骨架覆盖 **{t['routes_draft']}**",
         f"- 完全无用例 **{t['routes_none']}**", "",
         "> active = 可执行且断言明确；draft = 由源码/PR 自动生成，需评审后才算覆盖。", "",
         "## 按业务域", "", "| 业务域 | 路由 | active | draft | 缺口 | 覆盖率 |", "|---|---|---|---|---|---|"]
    for d, v in sorted(t["by_domain"].items(), key=lambda kv: -(kv[1]["routes"] - kv[1]["active"])):
        pct = v["active"] * 100 // max(v["routes"], 1)
        L.append(f"| {d} | {v['routes']} | {v['active']} | {v['draft']} | {v['routes']-v['active']-v['draft']} | {pct}% |")
    lack = [p for p, v in idx["by_route"].items()
            if not any(cases[c]["status"] == "active" for c in v["cases"])]
    L += ["", f"## 无 active 用例的路由（{len(lack)}）", ""]
    for p in lack:
        cs = [c for c in idx["by_route"][p]["cases"] if cases[c]["status"] == "draft"]
        L.append(f"- `{p}`" + (f" — 仅骨架 {', '.join(cs[:3])}" if cs else " — 无"))
    open(os.path.join(REPORTS, "coverage.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
    json.dump({"totals": t}, open(os.path.join(REPORTS, "coverage.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(f"active {t['routes_active']}/{t['routes']} | draft {t['routes_draft']} | 无 {t['routes_none']} → reports/coverage.md")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    c = sys.argv[1]
    if c == "index":
        cmd_index()
    elif c == "validate":
        cmd_validate()
    elif c == "stats":
        cmd_stats()
    elif c == "validate-file":
        cmd_validate_file(sys.argv[2])
    elif c == "coverage":
        cmd_coverage()
    elif c == "show":
        cmd_show(sys.argv[2])
    elif c == "routes":
        cmd_routes(sys.argv[2])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
