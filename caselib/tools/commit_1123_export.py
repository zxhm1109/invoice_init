#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""16e3456 导出去掉录入方式：三张xlsx表头断言 + 数据行保留。"""
import sys, os, io, json, hashlib, datetime, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(__file__))
import run, requests, openpyxl

BASE = _api_base()
REPORT_DIR = os.path.join(os.path.dirname(__file__), "..", "reports")
EXPORTS = [
    ("合同列表", "/huanghe/contract/export", {"pageNo":1,"pageSize":20,"condition":{"salesType":1,"customerContractCode":"QA-COMMIT-20261124-C01"}}, "合同编号"),
    ("提货单列表", "/huanghe/contractDelivery/export", {"pageNo":1,"pageSize":20,"condition":{"salesType":1}}, "合同编号"),
    ("提货明细", "/huanghe/contractDelivery/detail/export", {"pageNo":1,"pageSize":20,"condition":{}}, "提货单单号"),
]

def main():
    lines = []
    def log(s=""):
        print(s); lines.append(str(s))
    tok = run.login()
    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    log("# ===== 11-23 新提交：导出去掉录入方式（16e3456）=====")
    log("# 时间: " + datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    log("# SHA256: " + hashlib.sha256(open(__file__,"rb").read()).hexdigest())
    results = {}
    for name, path, body, keycol in EXPORTS:
        r = requests.post(BASE + path, json=body, headers={"token":tok}, timeout=90)
        log("\n[%s] %s HTTP=%d bytes=%d" % (name, path, r.status_code, len(r.content)))
        if r.status_code != 200 or len(r.content) < 500:
            results[name] = False
            log("  FAIL 下载失败")
            continue
        try:
            ws = openpyxl.load_workbook(io.BytesIO(r.content)).active
            rows = list(ws.values)
            hdr = list(rows[0])
            log("  表头: " + json.dumps(hdr, ensure_ascii=False))
            log("  数据行数=%d" % (len(rows)-1))
            has_input = any("录入方式" in str(h) for h in hdr if h is not None)
            has_key = any(keycol in str(h) for h in hdr if h is not None)
            ok = (not has_input) and has_key and len(rows) > 1
            results[name] = ok
            log("  录入方式存在=%s 关键列'%s'存在=%s → %s" % (has_input, keycol, has_key, "PASS" if ok else "FAIL"))
        except Exception as e:
            results[name] = False
            log("  FAIL 解析xlsx异常: %s" % e)
    log("\n===== 汇总 =====")
    for k,v in results.items():
        log("%s: %s" % (k, "PASS" if v else "FAIL"))
    log("PASS %d / %d" % (sum(1 for v in results.values() if v), len(results)))
    path = os.path.join(REPORT_DIR, "commit-1123-export-%s.log" % ts)
    open(path, "w", encoding="utf-8").write("\n".join(lines))
    print("\n证据: " + path)

if __name__ == "__main__":
    main()
