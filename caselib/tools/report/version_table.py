#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
版本测试结果 → Excel 表格（一份能直接筛、直接看的测试用例表）

为什么有它：HTML 总报告适合阅读，但不方便筛选/透视/贴进汇报；这里把同一份
version-summary.json 摊平成多工作表，用 Excel/WPS 双击即开，不依赖任何服务。

工作表：
  1. 概览       本次运行元信息 + 三层结果 + 判定 + 提货池
  2. 用例清单   本次实际执行的每条用例（层/ID/名称/类型/判定/断言 n/m）
  3. 断言明细   逐条断言（期望 / 实测 / 结论 / 缺陷引用）——测试用例的实质内容
  4. 失败与缺陷 只列 FAIL / DEFECT 的用例及其失败断言（定位问题用）
  5. 提交盘点   区间内提交与已测/未测状态
  6. 证据与资产 每层脚本、证据目录、明细报告、体积

用法（统一入口）：
  bash tools/ft tools/qa.mjs table                          # 取最新一次版本测试
  bash tools/ft tools/qa.mjs table --summary=reports/version/<日期>/<sha>/<时间>/version-summary.json
  bash tools/ft tools/qa.mjs table --out=/tmp/结果.xlsx

只读 version-summary.json（以及同目录 st/、regression/ 的 manifest.json 补齐断言），
不改任何证据。
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

try:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation  # noqa: F401  (保留扩展位)
except ImportError:  # pragma: no cover
    sys.exit('缺少 openpyxl：pip install openpyxl')

ROOT = Path(__file__).resolve().parents[2]          # qa/caselib


def local_time(v) -> str:
    """ISO 时间 → 本机时区可读格式（汇总里存的是 UTC）"""
    if not v:
        return '-'
    txt = str(v)
    try:
        dt = datetime.fromisoformat(txt.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')
    except Exception:
        return txt
REPORTS = ROOT / 'reports' / 'version'

LAYERS = [
    ('ut', 'UT · 方法级单测'),
    ('st', 'ST · 提交功能测试'),
    ('regression', '核心回归'),
]
LAYER_LABEL = dict(LAYERS)
LAYER_ORDER = [k for k, _ in LAYERS]

# ---- 样式 ----
HEAD_FILL = PatternFill('solid', fgColor='2563B8')
HEAD_FONT = Font(color='FFFFFF', bold=True, size=10.5)
TITLE_FONT = Font(bold=True, size=13, color='1F2329')
SUB_FONT = Font(size=9, color='5F6B7A')
THIN = Side(style='thin', color='E4E8EE')
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
STATE = {
    'PASS':   ('C6EFCE', '006100'),
    'FAIL':   ('FFC7CE', '9C0006'),
    'DEFECT': ('FFEB9C', '9C6500'),
    'SKIP':   ('E9EDF2', '5F6B7A'),
    'PASS*':  ('FFEB9C', '9C6500'),
}


# ---------------------------------------------------------------------------
# 读取
# ---------------------------------------------------------------------------
def latest_summary() -> Path:
    if not REPORTS.exists():
        sys.exit(f'没有报告目录：{REPORTS}')
    cands = sorted(REPORTS.glob('*/*/*/version-summary.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    if not cands:
        sys.exit('reports/version 下没有 version-summary.json，先跑 bash tools/ft tools/qa.mjs run')
    return cands[0]


def load(summary_path: Path) -> dict:
    data = json.loads(summary_path.read_text(encoding='utf-8'))
    base = summary_path.parent
    # 旧汇总缺 assertions：从同目录 manifest.json 补齐（与 version_summary.mjs 同口径）
    for key in ('st', 'regression'):
        man_p = base / key / 'manifest.json'
        if not man_p.exists():
            continue
        try:
            man = json.loads(man_p.read_text(encoding='utf-8'))
        except Exception:
            continue
        by_id = {c.get('case_id') or c.get('id'): c for c in man.get('cases', [])}
        for c in data.get('layers', {}).get(key, {}).get('cases', []) or []:
            if not c.get('assertions'):
                m = by_id.get(c.get('id'))
                if m:
                    c['assertions'] = m.get('assertions') or []
    return data


def case_verdict(layer: str, c: dict) -> str:
    if layer == 'ut':
        return 'PASS' if c.get('pass') is not False else 'FAIL'
    return c.get('verdict') or 'PASS'


# ---------------------------------------------------------------------------
# 排版助手
# ---------------------------------------------------------------------------
def width_of(text: str) -> int:
    """中文按 2 个字符宽度估算"""
    n = 0
    for ch in str(text or ''):
        n += 2 if ord(ch) > 0x2E80 else 1
    return n


def autofit(ws, cols, cap=(8, 60), row_from=2):
    for i, col in enumerate(cols, start=1):
        w = width_of(col)
        for row in ws.iter_rows(min_row=row_from, max_col=len(cols), max_row=min(ws.max_row, row_from + 800)):
            cell = row[i - 1]
            if cell.value is None:
                continue
            v = str(cell.value)
            w = max(w, max((width_of(x) for x in v.split('\n')), default=0))
        ws.column_dimensions[get_column_letter(i)].width = max(cap[0], min(cap[1], w + 3))


def put_table(ws, start_row, headers, rows, widths=None, freeze=True):
    """写一张带表头样式/冻结/筛选的表，返回下一行行号"""
    for j, h in enumerate(headers, start=1):
        cell = ws.cell(row=start_row, column=j, value=h)
        cell.fill = HEAD_FILL
        cell.font = HEAD_FONT
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[start_row].height = 24
    for i, row in enumerate(rows, start=start_row + 1):
        for j, v in enumerate(row, start=1):
            cell = ws.cell(row=i, column=j, value=v)
            cell.border = BORDER
            cell.alignment = Alignment(vertical='top', wrap_text=True)
            cell.font = Font(size=10)
    end = start_row + len(rows)
    if rows:
        ws.auto_filter.ref = f'A{start_row}:{get_column_letter(len(headers))}{end}'
        if freeze:
            ws.freeze_panes = ws.cell(row=start_row + 1, column=1)
    if widths:
        for j, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(j)].width = w
    return end + 1


def paint_state(ws, col_idx, row_from, row_to):
    for r in range(row_from, row_to + 1):
        cell = ws.cell(row=r, column=col_idx)
        key = str(cell.value or '').strip()
        if key in STATE:
            bg, fg = STATE[key]
            cell.fill = PatternFill('solid', fgColor=bg)
            cell.font = Font(size=10, bold=True, color=fg)
            cell.alignment = Alignment(horizontal='center', vertical='top')


def short(v, n=500) -> str:
    s = str(v if v is not None else '')
    s = re.sub(r'\s+', ' ', s).strip()
    return s if len(s) <= n else s[:n] + f' …(+{len(s) - n}字)'


# ---------------------------------------------------------------------------
# 各工作表
# ---------------------------------------------------------------------------
def sheet_overview(wb, d: dict, sp: Path):
    ws = wb.create_sheet('概览')
    ws.sheet_view.showGridLines = False
    ws['A1'] = '版本测试结果 · 概览'
    ws['A1'].font = TITLE_FONT
    ws['A2'] = '本表由 tools/report/version_table.py 从 version-summary.json 直接生成；与《版本测试总报告.html》同源'
    ws['A2'].font = SUB_FONT

    layers = d.get('layers', {})
    env = d.get('env') or {}
    commits = d.get('commits') or {}
    verdict = d.get('verdict') or '-'

    info = [
        ('run_id', d.get('run_id')),
        ('日期', d.get('date')),
        ('开始', local_time(d.get('started_at'))),
        ('结束', local_time(d.get('finished_at'))),
        ('配置档位', d.get('profile_name') or d.get('profile')),
        ('测试人', d.get('tester')),
        ('被测系统', '+'.join(k for k, v in (d.get('systems') or {}).items() if isinstance(v, dict) and v.get('enabled')) or '-'),
        ('后端提交', f"{commits.get('backend', {}).get('sha', '-')}  {commits.get('backend', {}).get('branch', '')}  {commits.get('backend', {}).get('subject', '')}".strip()),
        ('前端提交', f"{commits.get('frontend', {}).get('sha', '-')}  {commits.get('frontend', {}).get('branch', '')}  {commits.get('frontend', {}).get('subject', '')}".strip()),
        ('总体判定', verdict),
        ('环境体检', env.get('summary') or env.get('status') or '-'),
        ('提货单池', env.get('pool') or '-'),
        ('证据目录', str(sp.parent)),
    ]
    r = 4
    ws.cell(row=r, column=1, value='项').fill = HEAD_FILL
    ws.cell(row=r, column=2, value='值').fill = HEAD_FILL
    for j in (1, 2):
        ws.cell(row=r, column=j).font = HEAD_FONT
        ws.cell(row=r, column=j).alignment = Alignment(horizontal='center', vertical='center')
    for i, (k, v) in enumerate(info, start=r + 1):
        ws.cell(row=i, column=1, value=k).font = Font(size=10, bold=True, color='5F6B7A')
        c = ws.cell(row=i, column=2, value=v if v is not None else '-')
        c.font = Font(size=10)
        c.alignment = Alignment(vertical='top', wrap_text=True)
        for j in (1, 2):
            ws.cell(row=i, column=j).border = BORDER
    # 判定上色
    for i, (k, _) in enumerate(info, start=r + 1):
        if k == '总体判定':
            paint_state(ws, 2, i, i)

    r2 = r + len(info) + 3
    ws.cell(row=r2, column=1, value='分层结果').font = TITLE_FONT
    head = ['测试层', '用例数', '断言通过', '断言失败', '通过率', '缺陷用例', 'SKIP', '判定', '证据目录']
    rows = []
    for key, label in LAYERS:
        L = layers.get(key) or {}
        p, f = int(L.get('pass') or 0), int(L.get('fail') or 0)
        hard = int(L.get('hard_fail') if L.get('hard_fail') is not None else f)
        st = '未执行' if not L.get('ran') else ('有失败' if hard else ('通过（含已知缺陷）' if int(L.get('defect') or 0) else '通过'))
        rows.append([label, len(L.get('cases') or []), p, f, f'{round(p / (p + f) * 100)}%' if (p + f) else '-',
                     int(L.get('defect') or 0), int(L.get('skip') or 0), st, L.get('evidence') or '-'])
    end = put_table(ws, r2 + 1, head, rows, widths=[22, 9, 11, 11, 10, 10, 8, 22, 56], freeze=False)
    for rr in range(r2 + 2, end):
        paint_state(ws, 8, rr, rr)
    ws.column_dimensions['A'].width = 22
    ws.column_dimensions['B'].width = 60
    return ws


def sheet_cases(wb, d: dict):
    ws = wb.create_sheet('用例清单')
    rows = []
    for key in LAYER_ORDER:
        L = d.get('layers', {}).get(key) or {}
        for i, c in enumerate(L.get('cases') or [], start=1):
            v = case_verdict(key, c)
            a = c.get('assertions') or []
            # UT 层来自 node:test TAP，只有用例级结论（没有逐条断言），按用例判定折算 1/1
            ok = sum(1 for x in a if x.get('pass') is not False) if a else (1 if v == 'PASS' else 0)
            tot = len(a) or 1
            cid = c.get('id') or (f'UT-{i:02d}' if key == 'ut' else f'{key.upper()}-{i:02d}')
            rows.append([LAYER_LABEL[key], cid, c.get('name') or '', c.get('layer') or ('TAP' if key == 'ut' else 'API'),
                         v, ok, tot, f'{round(ok / tot * 100)}%'])
    head = ['测试层', '用例ID', '用例名称', '类型', '判定', '断言通过', '断言总数', '通过率']
    end = put_table(ws, 1, head, rows, widths=[22, 14, 46, 8, 10, 10, 10, 9])
    paint_state(ws, 5, 2, end - 1)
    return ws


def sheet_assertions(wb, d: dict):
    ws = wb.create_sheet('断言明细')
    rows = []
    for key in LAYER_ORDER:
        L = d.get('layers', {}).get(key) or {}
        for i, c in enumerate(L.get('cases') or [], start=1):
            v = case_verdict(key, c)
            a = c.get('assertions') or []
            cid = c.get('id') or (f'UT-{i:02d}' if key == 'ut' else f'{key.upper()}-{i:02d}')
            if not a:
                rows.append([LAYER_LABEL[key], cid, c.get('name') or '', '（该层只存用例级结论，逐条日志见 ut/method-ut.tap）', '-', '-', v, ''])
                continue
            for x in a:
                rows.append([
                    LAYER_LABEL[key], cid, c.get('name') or '', x.get('name') or '',
                    short(x.get('expected'), 300), short(x.get('actual'), 600),
                    'PASS' if x.get('pass') is not False else 'FAIL', x.get('defect_ref') or '',
                ])
    head = ['测试层', '用例ID', '用例名称', '断言', '期望', '实测', '结论', '缺陷引用']
    end = put_table(ws, 1, head, rows, widths=[22, 14, 40, 40, 38, 70, 9, 22])
    paint_state(ws, 7, 2, end - 1)
    ws.freeze_panes = 'D2'
    return ws


def sheet_problems(wb, d: dict):
    ws = wb.create_sheet('失败与缺陷')
    ws.sheet_view.showGridLines = False
    ws['A1'] = '失败与缺陷清单（FAIL / DEFECT 及其失败断言）'
    ws['A1'].font = TITLE_FONT
    ws['A2'] = 'DEFECT = 历史已知缺陷，不算硬失败；FAIL = 本次硬失败。行内可筛选。'
    ws['A2'].font = SUB_FONT

    blocks = []
    for key in LAYER_ORDER:
        L = d.get('layers', {}).get(key) or {}
        for i, c in enumerate(L.get('cases') or [], start=1):
            c = dict(c)
            c.setdefault('id', f'UT-{i:02d}' if key == 'ut' else f'{key.upper()}-{i:02d}')
            v = case_verdict(key, c)
            if v not in ('FAIL', 'DEFECT'):
                continue
            bad = [x for x in (c.get('assertions') or []) if x.get('pass') is False]
            blocks.append((key, c, v, bad))

    r = 4
    if not blocks:
        ws.cell(row=r, column=1, value='本次运行没有 FAIL / DEFECT 用例').font = SUB_FONT
        return ws
    head = ['测试层', '用例ID', '用例名称', '判定', '断言', '期望', '实测', '缺陷引用']
    rows = []
    for key, c, v, bad in blocks:
        if not bad:
            rows.append([LAYER_LABEL[key], c.get('id'), c.get('name') or '', v, '-', '-', '-', '-'])
        for x in bad:
            rows.append([LAYER_LABEL[key], c.get('id'), c.get('name') or '', v, x.get('name') or '',
                         short(x.get('expected'), 300), short(x.get('actual'), 700), x.get('defect_ref') or ''])
    end = put_table(ws, r, head, rows, widths=[22, 14, 40, 10, 40, 38, 72, 24])
    paint_state(ws, 4, r + 1, end - 1)
    return ws


def sheet_commits(wb, d: dict):
    ws = wb.create_sheet('提交盘点')
    cs = d.get('commit_scan') or {}
    head_rows = [
        ('盘点区间', cs.get('since') or '-'),
        ('扫描归档数', cs.get('archives_scanned')),
        ('未测提交（后端）', cs.get('untested_backend')),
        ('未测提交（前端）', cs.get('untested_frontend')),
        ('明细证据', cs.get('evidence') or '-'),
    ]
    ws['A1'] = '提交盘点'
    ws['A1'].font = TITLE_FONT
    r = 3
    for k, v in head_rows:
        ws.cell(row=r, column=1, value=k).font = Font(size=10, bold=True, color='5F6B7A')
        ws.cell(row=r, column=2, value=v if v is not None else '-').font = Font(size=10)
        r += 1
    rows = []
    for sysname in ('backend', 'frontend'):
        for c in (cs.get('untested', {}) or {}).get(sysname, []) or []:
            rows.append([sysname, c.get('sha'), c.get('date'), c.get('author') or '', c.get('subject') or '', '未测'])
    r += 1
    ws.cell(row=r, column=1, value='区间内提交').font = TITLE_FONT
    end = put_table(ws, r + 1, ['仓库', '提交', '时间', '作者', '说明', '状态'], rows,
                    widths=[10, 14, 20, 14, 60, 8])
    paint_state(ws, 6, r + 2, end - 1)
    ws.column_dimensions['A'].width = 18
    return ws


def sheet_assets(wb, d: dict, sp: Path):
    ws = wb.create_sheet('证据与资产')
    ws.sheet_view.showGridLines = False
    ws['A1'] = '证据与资产（文件在哪、多大）'
    ws['A1'].font = TITLE_FONT
    ws['A2'] = '路径均可用文件管理器直接打开；本表不含链接依赖。'
    ws['A2'].font = SUB_FONT

    rows = []
    base = sp.parent
    for key in LAYER_ORDER:
        L = d.get('layers', {}).get(key) or {}
        evraw = L.get('evidence') or ''
        ev = (ROOT / evraw) if evraw.startswith('reports/') else (base / evraw)
        repraw = L.get('report') or ''
        rep = (base / repraw) if repraw else None
        size_ev = 0
        evdir = '-'
        if ev.is_file():
            evdir, size_ev = str(ev), ev.stat().st_size
        elif ev.is_dir():
            evdir = str(ev)
            for p in ev.rglob('*'):
                if p.is_file():
                    size_ev += p.stat().st_size
        a = dict(L.get('assets') or {})
        if not a.get('script'):
            man_p = base / key / 'manifest.json'
            if man_p.exists():
                try:
                    man = json.loads(man_p.read_text(encoding='utf-8'))
                    a['script'] = man.get('script') or ''
                    a['script_sha256'] = a.get('script_sha256') or (man.get('script_sha256') or '')
                except Exception:
                    pass
        rows.append([
            LAYER_LABEL[key],
            a.get('script') or '-',
            (a.get('script_sha256') or '')[:20] + ('…' if a.get('script_sha256') else ''),
            str(evdir),
            f'{size_ev / 1024:.0f} KB' if size_ev else '-',
            str(rep) if rep and rep.exists() else '-',
            f'{rep.stat().st_size / 1024:.0f} KB' if rep and rep.exists() else '-',
        ])
    end = put_table(ws, 4, ['测试层', '执行脚本', '脚本 SHA256', '证据目录', '证据体积', '明细报告', '报告体积'],
                    rows, widths=[22, 46, 26, 60, 12, 52, 12])
    return ws


def main():
    ap = argparse.ArgumentParser(description='版本测试结果 → Excel 表格')
    ap.add_argument('--summary', default='', help='version-summary.json 路径（默认取最新一次）')
    ap.add_argument('--out', default='', help='输出 xlsx 路径（默认写在汇总同目录）')
    a = ap.parse_args()

    sp = Path(a.summary).resolve() if a.summary else latest_summary()
    if not sp.exists():
        sys.exit(f'找不到汇总文件：{sp}')
    d = load(sp)

    wb = Workbook()
    wb.remove(wb.active)
    sheet_overview(wb, d, sp)
    sheet_cases(wb, d)
    sheet_assertions(wb, d)
    sheet_problems(wb, d)
    sheet_commits(wb, d)
    sheet_assets(wb, d, sp)

    wb.properties.title = f"版本测试结果 {d.get('run_id') or ''}"
    wb.properties.creator = 'qa/caselib tools/report/version_table.py'

    out = Path(a.out).resolve() if a.out else sp.parent / '测试结果表格.xlsx'
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)

    cases = sum(len((d.get('layers', {}).get(k) or {}).get('cases') or []) for k in LAYER_ORDER)
    asserts = sum(int((d.get('layers', {}).get(k) or {}).get('pass') or 0) + int((d.get('layers', {}).get(k) or {}).get('fail') or 0)
                  for k in LAYER_ORDER)
    print(f'已生成：{out}')
    print(f'  工作表 6 个（概览 / 用例清单 / 断言明细 / 失败与缺陷 / 提交盘点 / 证据与资产）')
    print(f'  用例 {cases} 条 · 断言 {asserts} 条 · 判定 {d.get("verdict")} · 来源 {sp.name}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
