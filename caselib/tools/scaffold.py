#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
从源码路由生成「骨架用例」（status=draft）。

目的：621 条路由里有 588 条一条用例都没有，PR 生成器即使算出影响面，
也只能回一句「无用例」。骨架用例把每条路由变成一张最小检查单：
接口能通、参数校验在、返回结构对、异常不吐内部信息。

骨架不是覆盖。它必须经人工评审补上真实参数与业务断言后转 active，
才算覆盖（coverage.md 里 active / draft 分开计数）。

用法：
  python tools/scaffold.py            # 补齐所有无 active 用例的路由
  python tools/scaffold.py --dry      # 只看会生成多少
  python tools/scaffold.py --domain base
"""
import argparse
import json
import os
import re
import sys
from collections import defaultdict

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(HERE)
QA = os.path.dirname(LIB)
MAPPING = os.path.join(QA, "incremental", "mapping.json")
OUT = os.path.join(LIB, "cases", "_auto")

VERB = [
    ("getByIds", "批量详情", "契约", "P2"),
    ("getById", "详情查询", "契约", "P2"),
    ("getDetailById", "明细查询", "契约", "P2"),
    ("queryPurchase", "采购侧列表查询", "契约", "P2"),
    ("query", "列表查询", "契约", "P2"),
    ("page", "分页查询", "契约", "P2"),
    ("list", "列表查询", "契约", "P2"),
    ("total", "汇总统计", "契约", "P2"),
    ("select", "下拉选项", "契约", "P2"),
    ("export", "导出", "契约", "P1"),
    ("import", "导入", "功能", "P1"),
    ("save", "新增/保存", "功能", "P1"),
    ("add", "新增", "功能", "P1"),
    ("create", "新增", "功能", "P1"),
    ("update", "修改", "功能", "P1"),
    ("edit", "修改", "功能", "P1"),
    ("delete", "删除", "功能", "P0"),
    ("remove", "删除", "功能", "P0"),
    ("invalid", "作废", "状态机", "P0"),
    ("confirm", "确认", "状态机", "P1"),
    ("examine", "审核", "状态机", "P1"),
    ("approve", "审批", "状态机", "P1"),
    ("audit", "审核", "状态机", "P1"),
    ("commit", "提交", "状态机", "P1"),
    ("takeEffect", "生效", "状态机", "P1"),
    ("rollback", "回滚", "状态机", "P1"),
    ("settle", "结算", "功能", "P0"),
    ("resettle", "重算", "功能", "P1"),
    ("freeze", "冻结", "状态机", "P1"),
    ("unfreeze", "解冻", "状态机", "P1"),
    ("close", "关闭", "状态机", "P1"),
    ("calc", "金额/数量计算", "数据一致性", "P1"),
    ("generate", "生成", "功能", "P1"),
    ("generator", "生成", "功能", "P2"),
    ("upload", "上传", "功能", "P1"),
    ("download", "下载", "功能", "P2"),
    ("sync", "同步", "功能", "P1"),
    ("match", "匹配", "功能", "P1"),
    ("status", "状态变更", "状态机", "P1"),
    ("check", "校验", "功能", "P2"),
    ("validate", "校验", "功能", "P2"),
]

CN_MODULE = {
    "area": "地区", "brand": "品牌", "category": "品类", "categoryType": "品类类型",
    "corporation": "公司", "corporationBusiness": "公司业务", "currency": "币种",
    "customer": "客户", "customerBusiness": "客户业务", "customerChange": "客户变更",
    "deliveryAddress": "收货地址", "domain": "域", "exchangeRate": "汇率", "goods": "商品",
    "goodsPrice": "商品价格", "group": "集团", "logistics": "物流", "modelSpec": "规格型号",
    "stockHouse": "仓库", "unit": "计量单位", "businessBankAccount": "银行账户",
    "userBusiness": "用户业务", "ctrmErp": "ERP 对接", "dict": "字典",
    "contract": "合同", "contractDelivery": "提货单", "tradeTicket": "交易单",
    "settlePeriod": "结算期", "deliveryConfirm": "提货确认单", "invoice": "发票",
    "customerInvoice": "客户发票", "pay": "付款", "prepayment": "预付款", "deposit": "保证金",
    "stock": "库存", "stockCheck": "库存盘点", "stockHouse": "仓库",
    "user": "用户", "role": "角色", "menu": "菜单", "permission": "权限",
    "file": "文件", "tag": "标签", "msg": "消息", "inmail": "站内信",
    "approve": "审批", "report": "报表", "agentContract": "代理合同",
    "forward": "远期", "power": "权限", "system": "系统",
}

ASSERT = {
    "契约": [
        "code == 0，返回结构与前端消费一致",
        "参数缺失/类型错误时返回业务错误码，不吐 Java 异常与包路径",
        "分页类接口：pageNo/pageSize 生效，total 与 totalPage 自洽",
    ],
    "功能": [
        "必填校验生效（缺字段被拒绝）",
        "成功后回读，提交字段与落库字段一致",
        "重复提交/重复调用有幂等或明确拒绝",
    ],
    "状态机": [
        "合法前置状态可操作，状态按预期流转",
        "非法前置状态被拒绝（重复操作、已作废、已关闭）",
        "操作失败时数据与状态均不变",
    ],
    "数据一致性": [
        "计算结果与明细/上游数据勾稽一致",
        "边界值（0、负数、超大值）有明确处理",
    ],
}


def cn_module(seg):
    return CN_MODULE.get(seg, seg)


def verb_of(path):
    last = path.rstrip("/").split("/")[-1]
    for key, name, typ, pri in VERB:
        if last == key or last.startswith(key):
            return name, typ, pri
    return "接口调用", "契约", "P2"


def title_of(path):
    segs = [s for s in path.replace("/huanghe/", "").split("/") if s]
    mod = cn_module(segs[0]) if segs else path
    name, _, _ = verb_of(path)
    sub = cn_module(segs[1]) if len(segs) >= 3 else ""
    if sub and sub == segs[1] and len(segs[1]) > 12:  # 未收录的长英文段不硬塞
        sub = ""
    return "-".join([x for x in (mod, sub, name) if x])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--domain")
    a = ap.parse_args()

    m = json.load(open(MAPPING, encoding="utf-8"))
    sys.path.insert(0, HERE)
    from clib import load_cases, parse_route

    cases, _ = load_cases()
    covered = set()
    for c in cases.values():
        if c.get("status") != "active":
            continue
        for r in c.get("routes") or []:
            _, p = parse_route(r)
            if p:
                covered.add(p)

    todo = defaultdict(list)
    for path, meta in m["routes"].items():
        if path in covered:
            continue
        dom = "other"
        for ctrl in meta["controllers"]:
            mm = re.search(r"/controller/([^/]+)/", ctrl)
            if mm and mm.group(1) in m["domains"]:
                dom = mm.group(1)
                break
        if a.domain and dom != a.domain:
            continue
        todo[dom].append((path, meta))

    if a.dry:
        print(f"待生成 {sum(len(v) for v in todo.values())} 条骨架：" +
              "，".join(f"{k} {len(v)}" for k, v in sorted(todo.items())))
        return

    os.makedirs(OUT, exist_ok=True)
    seq = defaultdict(int)
    # 续号：避免与已有 ID 冲突
    for cid in cases:
        mm = re.match(r"API-([A-Z]+)-(\d{3})", cid)
        if mm:
            seq[mm.group(1)] = max(seq[mm.group(1)], int(mm.group(2)))
    total = 0
    for dom, items in sorted(todo.items()):
        out = []
        used = set()
        for path, meta in items:
            seq[dom] += 1
            cid = f"API-{dom.upper()}-{seq[dom]:03d}"
            name, typ, pri = verb_of(path)
            title = title_of(path)
            if title in used:
                title = f"{title}（{path.rstrip('/').split('/')[-1]}）"
            used.add(title)
            method = meta["methods"][0] if len(meta["methods"]) == 1 else "POST"
            if "POST" in meta["methods"]:
                method = "POST"
            elif "GET" in meta["methods"]:
                method = "GET"
            out.append({
                "id": cid,
                "title": title,
                "domain": dom,
                "module": path.replace("/huanghe/", "").split("/")[0],
                "type": typ,
                "priority": pri,
                "status": "draft",
                "basis": "源码",
                "routes": [f"{method} {path}"],
                "preconditions": ["已登录，token 有效"],
                "data": {"needs": ["该接口依赖的业务数据"], "pool": "readonly"},
                "steps": [{"action": f"调用 {method} {path}",
                           "input": "参数结构待从 DTO / 前端调用点确认",
                           "expect": "按断言通过"}],
                "assertions": [{"kind": "body", "expr": e} for e in ASSERT[typ]],
                "review": {"state": "pending"},
                "tags": ["auto", "skeleton"],
            })
        fn = os.path.join(OUT, f"{dom}.yaml")
        header = (f"# 自动骨架：{dom} 域。status=draft，断言是通用模板，\n"
                  f"# 必须补上真实参数与业务断言、评审通过后才能转 active。\n"
                  f"# 重新生成：python tools/scaffold.py --domain {dom}（会覆盖本文件）\n")
        body = yaml.safe_dump(out, allow_unicode=True, sort_keys=False, width=110)
        open(fn, "w", encoding="utf-8").write(header + body)
        total += len(out)
        print(f"{fn}: {len(out)} 条")
    print(f"合计 {total} 条骨架")


if __name__ == "__main__":
    main()
