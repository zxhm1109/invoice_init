# -*- coding: utf-8 -*-
"""海天资产库自检脚本（仅检查归档的早期资产）：结构 / 引用一致性 / rule 悬空 / spec 索引 / UI 红线 / 旧口径残留。

用法：python qa/knowledge-haitian/tools/selfcheck_haitian.py
输出：ERR / WARN 计数，任一非 0 即不通过。
范围：archive/requirements/HT、archive/cases/api/HT、archive/cases/ui/HT（2026-12-14 早期资产，非现行核心用例）；
      现行正式核心用例在 cases/formal/（144 条），由评审方工具 tools/review_case_quality.mjs 检查。
路径全部相对本脚本推导，换机器可用（不硬编码工作区绝对路径）。
"""
import os
import re
import sys

KB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # qa/knowledge-haitian
REQ_DIR = os.path.join(KB, 'archive', 'requirements', 'HT')
API_DIR = os.path.join(KB, 'archive', 'cases', 'api', 'HT')
UI_DIR = os.path.join(KB, 'archive', 'cases', 'ui', 'HT')
RULES = os.path.join(KB, 'rules', 'RULES.yaml')

ERR = []
WARN = []


def rd(p):
    """读文本并归一化换行（文件为 CRLF，re.M 的 $ 匹配不到 \\r）。"""
    with open(p, encoding='utf-8', newline='') as f:
        return f.read().replace('\r\n', '\n').replace('\r', '\n')


def strip_bom(t):
    return t.lstrip('\ufeff')


def collect(folder):
    out = []
    for f in sorted(os.listdir(folder)):
        if f.endswith('.yaml'):
            out.append(os.path.join(folder, f))
    return out


def get_top(t, key):
    """取顶层标量的值。"""
    m = re.search(r'^' + key + r':\s*(.*?)$', t, re.M)
    return m.group(1).strip() if m else None


def get_block(t, key):
    """取顶层块（到下一个顶层键为止）。"""
    lines = t.split('\n')
    start = None
    for i, ln in enumerate(lines):
        if re.match(r'^' + key + r':', ln):
            start = i
            break
    if start is None:
        return ''
    out = [lines[start]]
    for ln in lines[start + 1:]:
        if re.match(r'^[A-Za-z_][\w]*:', ln):
            break
        out.append(ln)
    return '\n'.join(out)


def count_items(block):
    """块内 '- ' 条目数（缩进 2 或 4 空格均可）。"""
    return len(re.findall(r'^\s+- ', block, re.M))


def main():
    req_files = collect(REQ_DIR)
    api_files = collect(API_DIR)
    ui_files = collect(UI_DIR)
    all_case = api_files + ui_files

    # ---- 1. 结构：必填字段 ----
    req_ids = {}
    for p in req_files:
        t = strip_bom(rd(p))
        rid = get_top(t, 'id')
        if not rid:
            ERR.append('缺 id: %s' % os.path.basename(p))
            continue
        req_ids[rid] = p
        for k in ('statement', 'domain', 'priority', 'criticality', 'status'):
            if get_top(t, k) in (None, ''):
                ERR.append('%s 缺 %s' % (rid, k))
        if count_items(get_block(t, 'acceptance')) == 0:
            ERR.append('%s 的 acceptance 为空' % rid)

    case_ids = {}
    for p in all_case:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        if not cid:
            ERR.append('缺 id: %s' % os.path.basename(p))
            continue
        case_ids[cid] = p
        for k in ('title', 'layer', 'domain', 'priority', 'criticality', 'status', 'maturity', 'basis'):
            if get_top(t, k) in (None, ''):
                ERR.append('%s 缺 %s' % (cid, k))
        if count_items(get_block(t, 'steps')) == 0:
            ERR.append('%s 的 steps 为空' % cid)
        if count_items(get_block(t, 'assertions')) == 0:
            ERR.append('%s 的 assertions 为空' % cid)

    # ---- 2. req 引用是否悬空 ----
    for p in all_case:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        blk = get_block(t, 'req')
        for r in re.findall(r'R-[A-Z]{2}-\d{3}', blk):
            if r not in req_ids:
                ERR.append('%s 引用不存在的需求 %s' % (cid, r))

    # ---- 3. rule 悬空 ----
    rt = strip_bom(rd(RULES))
    rule_keys = set(re.findall(r'^  ([A-Za-z][\w.]*):', rt, re.M))
    for p in all_case:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        for k in re.findall(r'rule:([A-Za-z][\w.]*)', t):
            if k not in rule_keys:
                ERR.append('%s 引用悬空 rule:%s' % (cid, k))

    # ---- 4. spec 索引越界 ----
    for p in all_case:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        for m in re.finditer(r'R-HT-(\d{3})#acceptance\[(\d+)\]', t):
            rid = 'R-HT-' + m.group(1)
            idx = int(m.group(2))
            if rid not in req_ids:
                continue
            rt2 = strip_bom(rd(req_ids[rid]))
            n = count_items(get_block(rt2, 'acceptance'))
            if idx >= n:
                ERR.append('%s 的 oracle ref %s#acceptance[%d] 越界（该需求 acceptance 仅 %d 条）' % (cid, rid, idx, n))

    # ---- 5. UI 红线：正文不得出现 SQL/字段名/接口路径/枚举码 ----
    ui_redline = [
        (r'\bSELECT\b|\bFROM\b|\bWHERE\b', 'SQL'),
        (r'\b(bu_code|stock_id|goods_id|existing_num|is_deleted)\b', '字段名'),
        (r'/huanghe/', '接口路径'),
        (r'\b(ST|WT|BD|BL)\b', '枚举码'),
    ]
    for p in ui_files:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        body = '\n'.join([get_block(t, 'title'), get_block(t, 'steps'),
                          get_block(t, 'expect'), get_block(t, 'assertions')])
        for pat, name in ui_redline:
            for ln in body.split('\n'):
                if not re.search(r'[\u4e00-\u9fff]', ln):
                    continue
                if 'dictCode' in ln or 'rule:' in ln:
                    continue
                if re.search(pat, ln):
                    WARN.append('%s 正文含%s：%s' % (cid, name, ln.strip()[:70]))

    # ---- 6. 旧口径残留 ----
    banned = [
        (r'联动约束|取值受.*约束', '旧口径「bu_code 受 trade_mode 联动约束」'),
        (r'同时包含.*现货.*仓单|含现货与仓单两种', '旧口径「内贸含现货与仓单两种」'),
    ]
    for p in all_case + req_files:
        t = strip_bom(rd(p))
        for ln in t.split('\n'):
            if ln.startswith('notes:'):
                continue
            for pat, name in banned:
                if re.search(pat, ln):
                    ERR.append('%s 残留%s：%s' % (get_top(t, 'id'), name, ln.strip()[:70]))

    for p in all_case:
        t = strip_bom(rd(p))
        cid = get_top(t, 'id')
        for ln in t.split('\n'):
            if ln.startswith('exec_note:'):
                continue
            if re.search(r'非法组合', ln) and re.search(r'被拒|拦截|报错', ln):
                ERR.append('%s 残留「非法组合被拒」类表述：%s' % (cid, ln.strip()[:70]))

    # ---- 汇总 ----
    print('=' * 68)
    print('  海天资产库自检（相对路径版）')
    print('=' * 68)
    print('  需求 %d 条 / API 用例 %d 条 / UI 用例 %d 条 / RULES key %d 个'
          % (len(req_files), len(api_files), len(ui_files), len(rule_keys)))
    print('-' * 68)
    if ERR:
        print('  ERR = %d' % len(ERR))
        for e in ERR:
            print('    [ERR] ' + e)
    else:
        print('  ERR = 0')
    if WARN:
        print('  WARN = %d' % len(WARN))
        for w in WARN:
            print('    [WARN] ' + w)
    else:
        print('  WARN = 0')
    print('=' * 68)
    return 0 if not ERR else 1


if __name__ == '__main__':
    sys.exit(main())
