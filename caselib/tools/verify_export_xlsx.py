#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""提货明细导出 xlsx 内容核验（00e6a62）。下载原始xlsx，逐断言打印实际值，证据落盘。"""
import sys, io, os, json, hashlib, datetime, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(__file__))
import run, requests, openpyxl

BASE = _api_base()
PATH = "/huanghe/contractDelivery/detail/export"
REPORT_DIR = os.path.join(os.path.dirname(__file__), "..", "reports")
os.makedirs(REPORT_DIR, exist_ok=True)

def fetch(tok, condition, size=50):
    r = requests.post(BASE + PATH, json={"pageNo":1,"pageSize":size,"condition":condition},
                      headers={"token":tok}, timeout=60)
    return r

def sheet(content):
    return openpyxl.load_workbook(io.BytesIO(content)).active

def main():
    lines=[]
    def log(s=""):
        print(s); lines.append(str(s))
    tok = run.login()
    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    log("# ===== 提货明细导出 xlsx 内容核验（审计级）=====")
    log("# 时间: " + datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    h = hashlib.sha256(open(__file__,'rb').read()).hexdigest()
    log("# verify_export_xlsx.py SHA256: " + h)
    log("# API: " + BASE + PATH)

    results={}
    # 断言1：全量表头含4新列
    r = fetch(tok, {})
    ws = sheet(r.content)
    rows = list(ws.values)
    hdr = list(rows[0])
    log("\n[DEXP-01] HTTP=%d 字节=%d 表头列数=%d" % (r.status_code, len(r.content), len(hdr)))
    log("表头: " + json.dumps(hdr, ensure_ascii=False))
    need = ["司机姓名","车牌号","销售平台","客户"]
    miss = [x for x in need if x not in hdr]
    results["DEXP-01"] = {"pass": not miss, "missing": miss, "header": hdr}
    log("→ 4新列缺失=%s  判定=%s" % (json.dumps(miss,ensure_ascii=False), "PASS" if not miss else "FAIL"))

    idx = {k:i for i,k in enumerate(hdr)}
    data = rows[1:]
    # 断言2：销售平台全固定值
    if "销售平台" in idx:
        plats = sorted(set(str(row[idx["销售平台"]]) for row in data if row[idx["销售平台"]] is not None))
    else:
        plats = []
    ok2 = plats == ["上海甜头菜电子商务有限公司"]
    results["DEXP-02"] = {"pass": ok2, "values": plats, "rows": len(data)}
    log("\n[DEXP-02] 数据行=%d 销售平台取值集合=%s" % (len(data), json.dumps(plats,ensure_ascii=False)))
    log("→ 期望全为[上海甜头菜电子商务有限公司]  判定=%s" % ("PASS" if ok2 else "FAIL"))

    # 断言3/4：样本4533 客户/司机/车牌
    r2 = fetch(tok, {"deliveryNo":"4533"}, 10)
    ws2 = sheet(r2.content)
    rows2 = list(ws2.values)
    hdr2 = list(rows2[0]); idx2={k:i for i,k in enumerate(hdr2)}
    log("\n[DEXP-03/04] 样本 deliveryNo=4533 (delivery_id=4579) HTTP=%d 数据行=%d" % (r2.status_code, len(rows2)-1))
    if len(rows2) > 1:
        row = rows2[1]
        sample = {k:(row[idx2[k]] if k in idx2 else None) for k in ["提货单单号","买方","司机姓名","车牌号","销售平台","客户"]}
    else:
        sample = {}
    log("样本行: " + json.dumps(sample, ensure_ascii=False))
    # DB 对照
    import pymysql
    cfg=dict(**_db_cfg(),connect_timeout=8)
    c=pymysql.connect(**cfg); cur=c.cursor()
    cur.execute("SELECT buyer_name FROM dbt_contract_delivery WHERE id=4579 AND is_deleted=0 LIMIT 1")
    db_buyer=cur.fetchone()
    cur.execute("SELECT driver_name,license_plate FROM dbt_contract_deriver WHERE delivery_id=4579 AND is_deleted=0 AND status=1 ORDER BY created_at DESC LIMIT 1")
    db_driver=cur.fetchone()
    c.close()
    log("DB buyer_name=%s" % json.dumps(db_buyer,ensure_ascii=False))
    log("DB 当前司机(4533)=%s" % json.dumps(db_driver,ensure_ascii=False))
    ok3 = db_buyer is not None and str(db_buyer[0]) == str(sample.get("客户") or "")
    ok4 = db_driver is not None and str(db_driver[0]) == str(sample.get("司机姓名") or "") and str(db_driver[1]) == str(sample.get("车牌号") or "")
    results["DEXP-03"] = {"pass":ok3,"xlsx_customer":sample.get("客户"),"db_buyer_name":db_buyer[0] if db_buyer else None}
    results["DEXP-04"] = {"pass":ok4,"xlsx_driver":sample.get("司机姓名"),"xlsx_plate":sample.get("车牌号"),
                          "db_driver":db_driver[0] if db_driver else None,"db_plate":db_driver[1] if db_driver else None}
    log("→ DEXP-03 客户==DB buyer_name  判定=%s" % ("PASS" if ok3 else "FAIL"))
    log("→ DEXP-04 司机/车牌==DB当前(status=1)最新  判定=%s" % ("PASS" if ok4 else "FAIL"))

    log("\n===== 汇总 =====")
    for k,v in results.items():
        log("%s: %s" % (k, "PASS" if v["pass"] else "FAIL"))
    p=sum(1 for v in results.values() if v["pass"])
    log("PASS %d / %d" % (p,len(results)))
    log("（kind:field 断言由本脚本核验；run_full.py 不判 field）")
    path=os.path.join(REPORT_DIR,"xlsx-verify-%s.log"%ts)
    open(path,"w",encoding="utf-8").write("\n".join(lines))
    print("\n证据: "+path)

if __name__=="__main__":
    main()
