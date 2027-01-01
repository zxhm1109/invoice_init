# -*- coding: utf-8 -*-
"""把 qa/knowledge 主数据域用例导出为交付用 Excel（业务语言，标准列，一行一条）。
API 层与 UI 层分两个 sheet。纯文本解析 YAML，不依赖 pyyaml。"""
import io, os
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side

KB = "F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/knowledge"
OUT = "F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/output/CTRM_主数据域_测试用例_20261214.xlsx"

API_IDS = ["API-MD-001","API-MD-002","API-MD-003","API-MD-004","API-MD-005",
           "API-MD-007","API-MD-008","API-MD-009","API-MD-010","API-MD-011",
           "API-MD-012","API-MD-013","API-MD-014","API-MD-015","API-MD-016"]
UI_IDS = ["UI-MD-001","UI-MD-002","UI-MD-003","UI-MD-004","UI-MD-005","UI-MD-006",
          "UI-MD-007","UI-MD-008","UI-MD-009","UI-MD-010","UI-MD-011","UI-MD-012"]

MODULE = {
    "仓库":"仓库","客户":"客户","客户（黑白名单）":"客户（黑白名单）","商品":"商品",
    "商品主体":"公司主体","公司主体":"公司主体","商品关联·必填":"商品关联·必填",
    "关联链·正向落库":"关联链·正向落库","关联链·删除约束(已知缺陷)":"关联链·删除约束(已知缺陷)",
    "品牌/单位/币别/型号规格":"品牌/单位/币别/型号规格","汇率":"汇率","品类":"品类",
    "报价":"报价","集团":"集团","物流公司":"物流公司","合约月":"合约月",
}
# 从 tags 推断模块（取第一个非技术 tag）
TECH = {"必填","字典","枚举落库","CRUD","新增","编辑","删除","金额","上下架","C档","关联必填",
        "下拉","多品类","归属","期现","编码唯一","三态迁移","替代删除","已知缺陷","P3",
        "pair_with","列表","数据池","核心"}
def module_from_tags(tags, cid):
    for tag in tags:
        if tag in TECH or tag.startswith("pair_with"): continue
        if tag in ("品牌","单位","币别","型号规格","物流公司","集团","汇率","品类","报价","合约月",
                   "仓库","客户","商品","公司主体","关联链","商品关联"):
            return tag
    return cid

CRIT = {"A":"A 能用", "B":"B 正确", "C":"C 严格"}
POOL = {"readonly":"存量只读", "writable":"自建可写", "synthetic":"合成", "none":"无"}

def read(p): return io.open(p, encoding="utf-8").read()

def scalar(t, key):
    for ln in t.split("\n"):
        if ln.startswith(key + ":"):
            v = ln.split(":", 1)[1].strip()
            if " #" in v: v = v.split(" #", 1)[0].strip()
            return v.strip('"').strip("'")
    return ""

def block_lines(t, key):
    lines=t.split("\n"); out=[]; inb=False; base=0
    for ln in lines:
        s=ln.strip()
        if not inb:
            if ln.startswith(key+":"): inb=True; base=len(ln)-len(ln.lstrip())
            continue
        if s.startswith("#"): continue
        ind=len(ln)-len(ln.lstrip())
        if ind<=base and s: break
        out.append(ln)
    return out

def list_after(t, key):
    return [l.strip()[2:].strip() for l in block_lines(t,key) if l.strip().startswith("- ")]

def steps_actions(t):
    return [l.strip().split(":",1)[1].strip().strip('"').strip("'")
            for l in block_lines(t,"steps") if l.strip().startswith("- action:")]

def assertion_exprs(t):
    items=[]; cur={}
    def flush():
        if cur.get("expr"): items.append((cur.get("expr",""),cur.get("expect","")))
        cur.clear()
    for ln in block_lines(t,"assertions"):
        s=ln.strip()
        if s.startswith("- kind:"): flush(); continue
        if s.startswith("expr:"): cur["expr"]=s.split(":",1)[1].strip().strip('"').strip("'")
        elif s.startswith("expect:"): cur["expect"]=s.split(":",1)[1].strip().strip('"').strip("'")
    flush()
    return items

def testdata_text(t):
    db=block_lines(t,"data")
    needs=[l.strip()[2:].strip() for l in db if l.strip().startswith("- ")]
    parts=[f"{i}) {n}" for i,n in enumerate(needs,1)]
    refs=scalar(t,"refs"); pool=scalar(t,"pool"); tail=[]
    if pool: tail.append("数据池="+POOL.get(pool,pool))
    if refs and refs != "[]": tail.append("引用="+refs.strip("[]"))
    if tail: parts.append("["+"; ".join(tail)+"]")
    return "\n".join(parts)

def numbered(items): return "\n".join(f"{i+1}) {x}" for i,x in enumerate(items))

def expected_text(pairs):
    out=[]
    for i,(expr,expect) in enumerate(pairs):
        line=f"{i+1}) {expr}"
        if expect and expect not in expr: line+=f" → {expect}"
        out.append(line)
    return "\n".join(out)

def tags_of(t):
    ln=[l for l in t.split("\n") if l.strip().startswith("tags:")]
    if not ln: return []
    inner=ln[0].split("[",1)[1].split("]")[0]
    return [x.strip() for x in inner.split(",") if x.strip()]

HEADERS=["用例编号","用例层","模块","用例标题","优先级","重要度","前置条件","测试数据","测试步骤","预期结果","对应需求","状态"]
WIDTHS=[14,9,20,32,9,10,30,58,50,50,18,10]

def make_sheet(wb, name, ids, layer, path_fun):
    ws=wb.create_sheet(name); ws.append(HEADERS)
    for cid in ids:
        p=path_fun(cid)
        if not os.path.exists(p): continue
        t=read(p)
        pre=list_after(t,"preconditions")
        pre_text="\n".join(f"- {x}" for x in pre) if pre else "账号已具备对应模块权限；所需基础数据已就绪。"
        if layer=="API":
            exp=expected_text(assertion_exprs(t))
        else:
            exp=numbered(list_after(t,"expect"))
        mod=module_from_tags(tags_of(t),cid)
        ws.append([cid, layer, mod, scalar(t,"title"), scalar(t,"priority"),
                   CRIT.get(scalar(t,"criticality"),scalar(t,"criticality")),
                   pre_text, testdata_text(t), numbered(steps_actions(t)), exp,
                   scalar(t,"req").strip("[]").replace(",","、"), scalar(t,"status")])
    thin=Side(style="thin",color="BFBFBF")
    border=Border(left=thin,right=thin,top=thin,bottom=thin)
    hf=PatternFill("solid",fgColor="1F4E78"); hfont=Font(color="FFFFFF",bold=True,size=11)
    cfill=PatternFill("solid",fgColor="FCE4D6")
    for c in range(1,len(HEADERS)+1):
        cell=ws.cell(row=1,column=c); cell.fill=hf; cell.font=hfont
        cell.alignment=Alignment(horizontal="center",vertical="center",wrap_text=True); cell.border=border
    for i,w in enumerate(WIDTHS,1): ws.column_dimensions[chr(64+i)].width=w
    for r in range(2,ws.max_row+1):
        for c in range(1,len(HEADERS)+1):
            cell=ws.cell(row=r,column=c); cell.alignment=Alignment(vertical="top",wrap_text=True); cell.border=border
        if str(ws.cell(row=r,column=6).value or "").startswith("C"):
            for c in range(1,len(HEADERS)+1): ws.cell(row=r,column=c).fill=cfill
        ws.row_dimensions[r].height=110
    ws.freeze_panes="A2"
    ws.auto_filter.ref=f"A1:{chr(64+len(HEADERS))}{ws.max_row}"
    return ws

wb=Workbook(); wb.remove(wb.active)
s1=make_sheet(wb,"API层用例",API_IDS,"API",lambda c:f"{KB}/cases/api/MD/{c}.yaml")
s2=make_sheet(wb,"UI层用例",UI_IDS,"UI",lambda c:f"{KB}/cases/ui/MD/{c}.yaml")
wb.save(OUT)
print("EXPORTED:",OUT)
print("API rows:",s1.max_row-1,"UI rows:",s2.max_row-1)
