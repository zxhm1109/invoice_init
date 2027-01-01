# -*- coding: utf-8 -*-
"""导出海天早期提货库存改造归档的需求与用例为可读 Excel（不依赖 PyYAML，纯文本解析）。

用法：python qa/knowledge-haitian/tools/export_haitian_cases.py
产出：<工作区>/qa/output/CTRM_海天提货库存改造_测试用例_20261214.xlsx
范围：仅归档早期资产 archive/requirements/HT、archive/cases/api/HT、archive/cases/ui/HT（非现行核心用例）。
路径全部相对本脚本推导，换机器可用（不硬编码工作区绝对路径）。
依赖：openpyxl（仅导出时需要；自检与资产库本身不依赖）。
"""
import os, re
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side

KB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))       # qa/knowledge
QA = os.path.dirname(KB)                                                # qa
OUT_DIR = os.path.join(QA, 'output')


def read(p):
    return open(p, encoding='utf-8').read()


def scalar(txt, key, default=''):
    m = re.search(r'^'+re.escape(key)+r':\s*(.*)$', txt, re.M)
    return m.group(1).strip() if m else default


def block_list(txt, key):
    m = re.search(r'^'+re.escape(key)+r':\s*\n((?:\s*-\s.*\n?)*)', txt, re.M)
    if not m: return []
    out=[]
    for line in m.group(1).split('\n'):
        s=re.sub(r'^\s*-\s*','',line).strip()
        if s: out.append(s)
    return out


def inline_list(txt, key):
    v = scalar(txt, key, '[]').strip('[]')
    return [x.strip() for x in v.split(',') if x.strip()]


def join_steps(txt):
    m = re.search(r'^steps:\s*\n((?:\s*-\s*action:.*\n?)*)', txt, re.M)
    if not m: return ''
    acts=[]
    for line in m.group(1).split('\n'):
        s=re.sub(r'^\s*-\s*action:\s*','',line).strip()
        if s: acts.append(s)
    return '\n'.join(f'{i+1}. {a}' for i,a in enumerate(acts))


def join_assert(txt):
    m = re.search(r'^assertions:\s*\n((?:  -\s*kind:.*(?:\n    .*)*)*)', txt, re.M)
    if not m: return ''
    blocks=re.split(r'(?=^  - kind: )', m.group(1), flags=re.M)
    res=[]
    for b in blocks:
        if not b.strip(): continue
        kind=scalar(b,'kind'); expr=scalar(b,'expr')
        ref=re.search(r'ref:\s*"?([^"\n}]+)', b)
        res.append(f'[{kind}] {expr}  <- {ref.group(1).strip() if ref else ""}')
    return '\n'.join(res)


def need_data(txt):
    parts=[]
    needs=inline_list(txt,'needs'); refs=inline_list(txt,'refs'); cleanup=scalar(txt,'cleanup')
    if needs: parts.append('前置数据: '+', '.join(needs))
    if refs: parts.append('引用: '+', '.join(refs))
    if cleanup: parts.append('清理: '+cleanup)
    return '\n'.join(parts)


thin=Font(color='FFFFFF', bold=True)
head_fill=PatternFill('solid', fgColor='305496')
wrap=Alignment(wrap_text=True, vertical='top')
border=Border(left=Side(style='thin',color='BFBFBF'),right=Side(style='thin',color='BFBFBF'),top=Side(style='thin',color='BFBFBF'),bottom=Side(style='thin',color='BFBFBF'))

wb=Workbook()

def build(ws, headers, rows, widths):
    ws.append(headers)
    for c in ws[1]:
        c.font=thin; c.fill=head_fill; c.alignment=Alignment(horizontal='center',vertical='center',wrap_text=True); c.border=border
    for r in rows: ws.append(r)
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment=wrap; c.border=border
    for i,w in enumerate(widths,1):
        ws.column_dimensions[chr(64+i)].width=w
    ws.freeze_panes='A2'

wsr=wb.active; wsr.title='需求条目'
req_rows=[]
d=os.path.join(KB,'archive/requirements/HT')
for f in sorted(os.listdir(d)):
    if not f.endswith('.yaml'): continue
    txt=read(os.path.join(d,f))
    acc='\n'.join(f'{i+1}. {a}' for i,a in enumerate(block_list(txt,'acceptance')))
    amb='\n'.join(block_list(txt,'ambiguities'))
    miss='\n'.join(block_list(txt,'missing'))
    req_rows.append([
        scalar(txt,'id'), scalar(txt,'domain'), scalar(txt,'module'),
        scalar(txt,'statement'), scalar(txt,'priority'), scalar(txt,'criticality'),
        acc, amb, miss, scalar(txt,'status')
    ])
build(wsr, ['需求ID','域','模块','需求陈述','优先级','重要度','验收条款','待确认歧义','缺失项','状态'],
      req_rows, [14,10,22,50,8,8,55,35,35,10])

def case_sheet(name, folder):
    ws=wb.create_sheet(name); rows=[]
    d=os.path.join(KB,folder)
    for f in sorted(os.listdir(d)):
        if not f.endswith('.yaml'): continue
        txt=read(os.path.join(d,f))
        rows.append([
            scalar(txt,'id'), scalar(txt,'title'), scalar(txt,'domain'),
            scalar(txt,'priority'), scalar(txt,'criticality'),
            ', '.join(inline_list(txt,'req')),
            need_data(txt), join_steps(txt), join_assert(txt),
            scalar(txt,'status')+' / '+scalar(txt,'maturity'),
            scalar(txt,'exec_note'), scalar(txt,'tags')
        ])
    build(ws, ['用例ID','标题','域','优先级','重要度','关联需求','测试数据','步骤','断言(Oracle)','状态/成熟度','执行说明','标签'],
          rows, [14,30,10,8,8,18,30,45,50,14,40,28])
    return ws

case_sheet('API层用例','archive/cases/api/HT')
case_sheet('UI层用例','archive/cases/ui/HT')

out=os.path.join(OUT_DIR, "CTRM_海天提货库存改造_测试用例_20261214.xlsx")
os.makedirs(os.path.dirname(out),exist_ok=True)
wb.save(out)
print('saved:',out)
print('需求',len(req_rows),'条; API',wb['API层用例'].max_row-1,'条; UI',wb['UI层用例'].max_row-1,'条')
