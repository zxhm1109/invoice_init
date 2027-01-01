#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""提货导出车辆司机列空值核查：明细导出(/detail/export) + 列表导出(/export)"""
import sys, io, os, json, datetime, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(__file__))
import run, requests, openpyxl

BASE = _api_base()

def sheet(content):
    return openpyxl.load_workbook(io.BytesIO(content)).active

def fetch(tok, path, condition, size=500):
    return requests.post(BASE + path, json={"pageNo":1,"pageSize":size,"condition":condition},
                         headers={"token":tok}, timeout=120)

def col_stats(hdr, data, names):
    idx = {k:i for i,k in enumerate(hdr)}
    out = {}
    for n in names:
        if n not in idx:
            out[n] = "列不存在"
            continue
        vals = [row[idx[n]] for row in data]
        nonempty = [v for v in vals if v is not None and str(v).strip() != ""]
        out[n] = {"total": len(vals), "nonempty": len(nonempty), "empty": len(vals)-len(nonempty),
                  "sample": [str(v) for v in nonempty[:3]]}
    return out

def main():
    lines=[]
    def log(s=""):
        print(s); lines.append(str(s))
    tok = run.login()
    log("# ===== 提货导出 车辆/司机列 空值分布核查 =====")
    log("# 时间: " + datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))

    # ① 明细导出 /detail/export
    log("\n## ① 明细导出 /huanghe/contractDelivery/detail/export")
    r = fetch(tok, "/huanghe/contractDelivery/detail/export", {})
    ws = sheet(r.content); rows = list(ws.values)
    hdr = list(rows[0]); data = rows[1:]
    log("HTTP=%d 数据行=%d" % (r.status_code, len(data)))
    log("司机列分布: " + json.dumps(col_stats(hdr, data, ["司机姓名","车牌号","销售平台","客户"]), ensure_ascii=False, indent=1))

    # ② 列表导出 /export（提货单列表/报表导出）
    log("\n## ② 列表导出 /huanghe/contractDelivery/export")
    r2 = fetch(tok, "/huanghe/contractDelivery/export", {})
    log("HTTP=%d bytes=%d content-type=%s" % (r2.status_code, len(r2.content), r2.headers.get("Content-Type")))
    if r2.content[:2] == b"PK":
        ws2 = sheet(r2.content); rows2 = list(ws2.values)
        hdr2 = list(rows2[0]); data2 = rows2[1:]
        log("数据行=%d" % len(data2))
        log("表头: " + json.dumps(hdr2, ensure_ascii=False))
        log("司机列分布: " + json.dumps(col_stats(hdr2, data2, ["司机牌照","司机姓名","司机身份证","司机电话","车牌号"]), ensure_ascii=False, indent=1))
    else:
        log("非xlsx响应: " + r2.text[:300])

    # ③ 库内口径对照：多少提货单有当前司机记录
    import subprocess
    log("\n## ③ 数据源对照（dbt_contract_deriver）")
    js = '''
const mysql=require("mysql2/promise");
(async()=>{
const c=await mysql.createConnection({host:"__DB_HOST__",port:__DB_PORT__,user:"__DB_USER__",password:"__DB_PASS__",database:"__DB_NAME__"});
const [a]=await c.query("SELECT COUNT(DISTINCT delivery_id) n FROM dbt_contract_deriver WHERE is_deleted=0 AND status=1");
const [b]=await c.query("SELECT COUNT(*) n FROM dbt_contract_delivery WHERE is_deleted=0 AND delivery_status<>6");
const [c2]=await c.query("SELECT status,COUNT(*) n FROM dbt_contract_deriver WHERE is_deleted=0 GROUP BY status");
console.log(JSON.stringify({deliveries_with_current_driver:a[0].n, total_active_deliveries:b[0].n, deriver_status:c2}));
await c.end();})().catch(e=>{console.error(e.message);process.exit(1)});
'''
    _dbc = _db_cfg()
    js = (js.replace("__DB_HOST__", str(_dbc["host"])).replace("__DB_PORT__", str(_dbc["port"]))
              .replace("__DB_USER__", str(_dbc["user"])).replace("__DB_PASS__", str(_dbc["password"]))
              .replace("__DB_NAME__", str(_dbc["database"])))
    p = subprocess.run(["node","-e",js], capture_output=True, text=True, cwd=os.path.join(os.path.dirname(__file__)))
    log(p.stdout.strip() or p.stderr.strip())

    out = os.path.join(os.path.dirname(__file__), "..", "reports",
                       "export-driver-audit-%s.log" % datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    open(out, "w", encoding="utf-8").write("\n".join(lines))
    print("\n[saved]", out)

main()
