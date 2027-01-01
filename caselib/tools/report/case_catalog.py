#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
CTRM 整体测试用例集（业务视角，给人看的一份「用例」，不是执行报告）

2026-12-10 v2 重构（针对评审反馈：看不懂 / 满屏 ID 与接口路径 / ST 无操作步骤 / 覆盖颗粒细且覆盖率低）
  1. 正文按「业务功能 → 业务场景」组织，一场景一条用例，前置 / 操作步骤 / 预期三段齐全；
     接口路径、脚本名、原用例编号等死数据全部移到「附录·用例对照」。
  2. 覆盖矩阵按前端菜单的真实业务功能清单（从 router/modules/*.js 解析）计算，不再用开发视角的细功能卡，
     未覆盖功能单列缺口并给优先级（P0/P1/P2）。
  3. ST 用例补全操作步骤：准备 → 逐段操作（接口链路翻译成业务动作）→ 核对。
  4. 接口冒烟（621 条自动生成）不再混进用例正文，只给分布统计（明细在 xlsx 附表）。

数据来源（仓库真实资产，不造用例）：
  cases/core-regression-suite.yaml  —— 核心链路 20 步（A 一口价 / B 基差点价 / X 跨模块 / UI）
  cases/st-case-registry.json       —— 提交级 ST 48 条（含前置 / 预期 / 最近判定）
  index.json + cases/*.yaml          —— 业务用例库（接口契约与异常，作技术附录）
  reports/version/.../version-summary.json —— 最近一次实跑结果
  frontend router/modules/*.js      —— 业务功能清单（菜单真源）

用法：
  bash tools/ft tools/qa.mjs catalog
  bash tools/ft tools/qa.mjs catalog --out-dir=reports/cases
"""
import argparse
import json
import math
import os
import re
import sys
from collections import Counter, OrderedDict
from datetime import datetime, timezone, timedelta
from pathlib import Path

try:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
except ImportError:  # pragma: no cover
    sys.exit('缺少 openpyxl：pip install openpyxl')

ROOT = Path(__file__).resolve().parents[2]          # qa/caselib
CASES = ROOT / 'cases'
REPORTS = ROOT / 'reports'

# ---------------------------------------------------------------- 业务功能清单
# 模块 → 功能。功能名对齐前端菜单（router/modules/*.js），颗粒度 = 一个业务页面/一类业务动作。
# prio：P0 主链（合同-提货-资金-发票）/ P1 常用 / P2 基础配置与报表
FUNCS = [
    # 合同管理
    ('合同管理', '采购合同', 'P0', '采购合同列表、查询、详情、导出', ['采购合同', '合同列表', '合同查询', '合同导出', '合同详情', 'relationCode']),
    ('合同管理', '销售合同', 'P1', '销售合同列表与详情（含销售镜像合同）', ['销售合同', '销售镜像']),
    ('合同管理', '合同新增（一口价/基差/暂定价）', 'P0', '新建合同单据并生成合同与协议', ['一口价', '基差合同', '暂定价', '新建合同', '创建合同']),
    ('合同管理', '合同修改', 'P0', '修改原合同字段，不生成新合同', ['合同修改', '修改申请', 'REVISE']),
    ('合同管理', '合同变更（拆分生成子合同）', 'P0', '变更数量/价格生成子合同', ['合同变更', '拆分', '子合同', '变更入口']),
    ('合同管理', '合同作废与关闭', 'P0', '作废申请、关闭合同、子合同退款/补缴', ['作废', '关闭合同', '退款', '补缴', 'INVALID']),
    ('合同管理', '合同冻结与解冻', 'P0', '冻结可提货量、解冻恢复', ['冻结', '解冻', 'frozen']),
    ('合同管理', '合同提交与生效', 'P0', '提交审批、合同生效、ERP 同步', ['提交', '生效', '审批', '同步ERP']),
    ('合同管理', '保证金缴纳', 'P0', '合同保证金计算与缴纳', ['保证金', 'deposit']),
    ('合同管理', '预付款缴纳', 'P0', '合同预付款计算与缴纳', ['预付款', '可预付']),
    ('合同管理', '定价单与合同点价', 'P0', '基差合同点价、定价单生成一口价合同', ['点价', '定价单', 'priceApply']),
    ('合同管理', '合同 PDF 与协议 PDF', 'P1', '合同/协议 PDF 生成与文件名规则', ['合同PDF', '协议PDF', 'PDF文件名', 'PDF重生成']),
    ('合同管理', '合同变更日志（业务事件）', 'P1', '新建/修改/变更落业务操作事件与字段差异', ['变更日志', '业务事件', '事件记录', 'change_context']),
    ('合同管理', '计量方式', 'P2', '计量方式字典与合同继承', ['计量方式']),
    ('合同管理', '文档中心', 'P2', '合同相关文档归集下载', ['文档中心']),
    # 提货管理
    ('提货管理', '提货单（采购/销售）', 'P0', '提货单列表、添加提货合同、单据字段', ['提货单', '添加合同', '提货明细']),
    ('提货管理', '提货确认', 'P0', '确认提货、回写提货量与状态', ['确认提货', '提货确认']),
    ('提货管理', '提货结算', 'P0', '结算申请、结算审核、结算量与金额', ['提货结算', '结算量', '结算金额', 'settle']),
    ('提货管理', '提货订单', 'P1', '提货订单生成与查询', ['提货订单']),
    ('提货管理', '提货委托书', 'P1', '委托书批量生成、名称与模板变量', ['委托书', 'authorization']),
    ('提货管理', '提货单回退与附件', 'P1', '回退提货单、清理附件、附件上传命名', ['回退', '清附件', '附件']),
    # 财务管理
    ('财务管理', '客户账户', 'P1', '客户资金账户与余额', ['账户', '余额']),
    ('财务管理', '提现', 'P2', '采购/销售提现申请与审核', ['提现', 'withdraw']),
    ('财务管理', '还款', 'P2', '上家/下家还款', ['还款']),
    ('财务管理', '结期管理', 'P1', '结期区间创建、确认、修改、作废', ['结期', 'settlePeriod']),
    ('财务管理', '应收', 'P1', '应收单据生成与查询', ['应收', 'payReceivable']),
    ('财务管理', '收款流水', 'P0', '银行收款流水登记、银行编码映射（上传走 YCP 侧，本库只验证 CTRM 落库与关联）', ['收款流水', 'bankReceive', 'bankCode', '流水']),
    ('财务管理', '付款流水与付款报文', 'P0', '付款流水、ESB 付款报文与创建人', ['付款流水', '付款报文', 'ESB', 'bankPayment']),
    ('财务管理', '销售发票', 'P1', '销售发票开具与查询', ['销售发票']),
    ('财务管理', '采购发票', 'P1', '采购发票登记与查询', ['采购发票']),
    ('财务管理', '开票申请与发票分配', 'P0', '开票申请、发票分配/解绑、红冲', ['发票', '开票', '分配', '红冲', 'num=0']),
    ('财务管理', '账单与核销', 'P1', '销售/采购账单、核销金额精度', ['账单', '核销']),
    ('财务管理', '应付', 'P1', '应付单据与付款计划', ['应付', 'payPayment']),
    # 期货与头寸
    ('期货与头寸', '期货计划与指令', 'P2', '现货/期货计划、期货指令下达', ['期货计划', '期货指令']),
    ('期货与头寸', '定价申请与套保', 'P2', '定价申请、套保申请与审批', ['定价申请', '套保']),
    ('期货与头寸', '头寸与盈亏报表', 'P2', '持仓头寸、现货/期货盈亏报表', ['头寸', '盈亏表', '执行表', '库存表']),
    # 物流 / 消息
    ('物流管理', '运单', 'P2', '物流运单与司机车辆信息', ['运单', '司机', '车牌']),
    ('消息管理', '站内信与标签', 'P2', '站内信、消息标签', ['站内信', '标签', '消息']),
    # 基础设置
    ('基础设置', '商品与报价', 'P1', '商品档案、报价维护', ['商品', '报价']),
    ('基础设置', '客户档案', 'P0', '客户新增/修改、客户分类与业务线', ['客户', 'customer', '业务线']),
    ('基础设置', '公司主体与仓库', 'P2', '公司主体、仓库档案', ['公司主体', '仓库']),
    ('基础设置', '品类与规格', 'P2', '品类、品牌、型号规格', ['品类', '品牌', '型号规格']),
    ('基础设置', '基础字典', 'P2', '单位、币别、汇率、合约月、片区、物流公司', ['单位', '币别', '汇率', '合约月', '片区', '物流公司']),
    ('基础设置', '集团与黑白名单', 'P2', '客户集团、白名单、黑名单', ['集团', '白名单', '黑名单']),
    # 系统管理
    ('系统管理', '用户与角色', 'P2', '用户、角色、公司、部门维护', ['用户', '角色', '部门']),
    ('系统管理', '权限与菜单', 'P1', '角色权限、菜单权限、可见性', ['权限', '菜单', '可见性']),
    ('系统管理', '字典管理', 'P2', '数据字典维护', ['字典']),
    ('系统管理', '租户管理', 'P2', '租户与登录域', ['租户']),
]
FUNC_NAMES = [f[1] for f in FUNCS]

# 接口 → 业务动作（ST 用例写操作步骤用，仅覆盖 ST 实际调用到的接口）
PATH_CN = {
    '/huanghe/tradeTicket/save': '提交合同单据（新增/修改/变更）',
    '/huanghe/contract/query': '查询合同列表',
    '/huanghe/contract/getContractById': '打开合同详情',
    '/huanghe/contract/freeze': '冻结合同（合同列表行「冻结」）',
    '/huanghe/contract/unfreeze': '解冻合同（恢复可提货量）',
    '/huanghe/contractDelivery/saveDetail': '提货单添加提货合同',
    '/huanghe/contractDelivery/settleApply': '提交提货结算申请',
    '/huanghe/contractDelivery/rollback': '回退提货单',
    '/huanghe/contractDelivery/generateDeliveryAuthorizationPdf': '生成提货委托书 PDF',
    '/huanghe/agentContract/contract/regeneratePdf': '重新生成合同 PDF',
    '/huanghe/protocol/generateProtocolPdf': '生成协议 PDF',
    '/huanghe/invoice/saveRelation': '发票分配（关联提货明细）',
    '/huanghe/invoice/deleteRelation': '发票解绑',
    '/huanghe/invoice/saveMultiBusiness': '发票批量分配',
    '/huanghe/invoice/sync': '发票数据同步',
    '/huanghe/invoice/total': '发票状态计数',
    '/huanghe/customer/save': '新建/修改客户档案',
    '/huanghe/dict/getByParentCode': '读取字典项',
    '/huanghe/file/singleUpload': '上传附件',
    '/huanghe/contract/modifyPrice': '合同点价改价',
    '/settleAudit': '提货结算审核',
}

# 提交级 ST 用例 → 业务功能（按场景内容归口）
ST_FUNC = {
    'CM-A': '合同变更日志（业务事件）', 'CM-B': '采购合同', 'CM-C': '采购合同', 'CM-D': '采购合同',
    'CM-E': '合同变更日志（业务事件）', 'CM-F': '合同变更日志（业务事件）', 'CM-G': '合同变更日志（业务事件）',
    'CM-H': '合同变更日志（业务事件）', 'CM-I': '账单与核销', 'CM-J': '付款流水与付款报文', 'CM-K': '合同变更日志（业务事件）',
    'CM-L': '计量方式', 'CM-M': '计量方式', 'CM-N': '计量方式', 'CM-O': '计量方式',
    'CM-P': '提货委托书', 'CM-Q': '提货单回退与附件', 'CM-R': '开票申请与发票分配', 'CM-S': '开票申请与发票分配',
    'CM-F1': '合同冻结与解冻', 'CM-F2': '合同冻结与解冻', 'CM-F3': '合同 PDF 与协议 PDF',
    'CM-F4': '提货委托书', 'CM-F5': '提货委托书', 'CM-F6': '提货单回退与附件', 'CM-F7': '客户档案',
    'WK-G1': '开票申请与发票分配', 'WK-G2': '采购合同', 'WK-G3': '提货结算', 'WK-G4': '采购合同',
    'WK-G5': '保证金缴纳', 'WK-G6': '保证金缴纳', 'WK-G7': '开票申请与发票分配',
    'CM-G6': '客户档案',
    'CM-G1@run_commit_1126_invoice_pdf.mjs': '开票申请与发票分配',
    'CM-G2@run_commit_1126_invoice_pdf.mjs': '开票申请与发票分配',
    'CM-G3@run_commit_1126_invoice_pdf.mjs': '合同 PDF 与协议 PDF',
    'CM-G4@run_commit_1126_invoice_pdf.mjs': '提货委托书',
    'CM-G5@run_commit_1126_invoice_pdf.mjs': '提货委托书',
    'CM-G1@run_commit_1202_invalid.mjs': '合同作废与关闭',
    'CM-G2@run_commit_1202_invalid.mjs': '合同作废与关闭',
    'CM-G3@run_commit_1202_invalid.mjs': '合同作废与关闭',
    'CM-G4@run_commit_1202_invalid.mjs': '采购合同',
    'CM-G1@run_commit_1203_validity_bankcode.mjs': '采购合同',
    'CM-G2@run_commit_1203_validity_bankcode.mjs': '采购合同',
    'CM-G3@run_commit_1203_validity_bankcode.mjs': '采购合同',
    'CM-G4@run_commit_1203_validity_bankcode.mjs': '合同变更（拆分生成子合同）',
    'CM-G5@run_commit_1203_validity_bankcode.mjs': '合同变更（拆分生成子合同）',
}

# 核心链路 → 一个业务场景（20 个执行步聚合为 5 条链路用例，解决「颗粒太细」）
CHAINS = [
    dict(no='合同-01', module='合同管理', name='一口价采购合同全链路（创建→修改→变更→保证金→预付款→提货→结算）',
         layer='链路', ids=['A1', 'A2', 'A2b', 'A3', 'A4', 'A5', 'A6', 'A7'],
         funcs=['采购合同', '合同修改', '合同变更（拆分生成子合同）', '保证金缴纳', '预付款缴纳',
                '提货单（采购/销售）', '提货确认', '提货结算', '合同提交与生效', '客户账户'],
         pre='前置：测试主数据就绪（公司主体、豆粕品类、买卖双方客户）；提货单池有可提货单据；无未核销账单冲突',
         note='主干链路，每次版本回归必跑；数据自建，DB 字段级断言'),
    dict(no='合同-02', module='合同管理', name='基差采购合同全链路（创建→点价→提货）',
         layer='链路', ids=['B0', 'B1', 'B2', 'B3', 'B4'],
         funcs=['合同新增（一口价/基差/暂定价）', '定价单与合同点价', '提货单（采购/销售）', '提货确认'],
         pre='前置：同上主数据；有可关联的期货合约；基差合同可点价量 > 0',
         note='含负例：暂定价为 0 应被拒'),
    dict(no='合同-03', module='合同管理', name='合同修改与变更（界面真实操作）',
         layer='UI 链路', ids=['UI-C1', 'UI-M1'],
         funcs=['合同修改', '合同变更（拆分生成子合同）'],
         pre='前置：一条已生效的采购合同；测试账号登录态有效',
         note='headless 浏览器真实点击，校验回填字段与落库结果'),
    dict(no='合同-04', module='合同管理', name='合同列表可见性与查询条件',
         layer='UI 链路', ids=['UI-V1'],
         funcs=['采购合同'],
         pre='前置：本次新建的采购合同一条（合同编号已知）',
         note='新建合同后能在列表按合同编号查到'),
    dict(no='财务-01', module='财务管理', name='跨模块口径一致性（结算/可预付/来源筛选/PDF）',
         layer='交叉校验', ids=['X1', 'X2', 'X3', 'X4'],
         funcs=['提货结算', '预付款缴纳', '采购合同', '合同 PDF 与协议 PDF'],
         pre='前置：待结算提货单若干；合同有可预付量；PDF 模板已配置',
         note='同一数值在页面、接口、导出三处必须一致'),
]
CHAIN_EXPECT = {
    '合同-01': [
        '合同落库：一口价、采购、数量与单价正确，状态按 草稿→待生效→生效 推进',
        '修改不留新合同；变更生成子合同且子合同金额=差额',
        '保证金/预付款写入合同账户，金额=数量×单价×费率，可操作量随之减少',
        '提货单能挂上合同，确认提货后单据 待提货→待结算（3→4）',
        '结算金额=结算量×结算价，税额自洽；结算后单据 待结算→已完成',
    ],
    '合同-02': [
        '暂定价为 0 的基差合同被拒绝，提示明确',
        '基差合同落库类型=2、状态生效，可点价量=合同量−已点价量',
        '点价成交生成一口价新合同，价格=基差+点价，原基差合同点价量同步累加',
        '点价合同可正常挂提货单并确认提货',
    ],
    '合同-03': [
        '合同列表行「修改」「变更」入口可点，弹窗字段回填原合同值',
        '变更提交后生成子合同，原合同可操作量减少对应数量',
        '修改提交后原合同字段更新、备注写入变更上下文',
    ],
    '合同-04': [
        '新创建的合同能在采购合同列表按合同编号查到，字段与新建时一致',
    ],
    '财务-01': [
        '首次结算：采购侧允许填 0，销售侧结算量只读',
        '可预付数量口径=合同量−已预付量−已提货量，页面与接口一致',
        '合同来源/销售维度筛选结果与预期集合一致',
        '单合同 PDF 重新生成成功且文件名符合规则',
    ],
}

DOMAIN_MODULE = {'合同管理': '合同', '提货管理': '提货', '财务管理': '资金',
                 '期货与头寸': '期货', '物流管理': '物流', '消息管理': '消息',
                 '基础设置': '基础', '系统管理': '系统'}

# ---------------------------------------------------------------- 样式
HEAD_FILL = PatternFill('solid', fgColor='1F4E79')
HEAD_FONT = Font(color='FFFFFF', bold=True, size=10)
THIN = Side(style='thin', color='D9DEE7')
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
STATE_FILL = {
    'PASS': ('C6EFCE', '006100'), 'FAIL': ('FFC7CE', '9C0006'),
    'DEFECT': ('FFEB9C', '9C6500'), 'BLOCKED': ('E9EDF2', '44546A'),
    '未执行': ('F2F4F7', '8A94A6'), 'PASS*': ('FFEB9C', '9C6500'),
    '已覆盖': ('E2F0D9', '375623'), '缺口': ('FFE3E3', 'A33A3A'),
    '仅接口冒烟': ('FFF2CC', '8A6D1A'),
    'P0': ('FFC7CE', '9C0006'), 'P1': ('FFEB9C', '9C6500'), 'P2': ('EDF1F7', '5F6B7A'),
}


def local_now():
    return datetime.now(timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')


def width_of(text):
    n = 0
    for ch in str(text or ''):
        n += 2 if ord(ch) > 0x2E80 else 1
    return n


def est_lines(text, width_chars):
    total = 0
    for line in str(text or '').split('\n'):
        total += max(1, math.ceil(width_of(line) / max(width_chars, 8)))
    return max(1, total)


def put_table(ws, start_row, headers, rows, widths=None, freeze=True, state_cols=(), line_cols=()):
    for j, h in enumerate(headers, start=1):
        c = ws.cell(row=start_row, column=j, value=h)
        c.fill = HEAD_FILL
        c.font = HEAD_FONT
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        c.border = BORDER
    ws.row_dimensions[start_row].height = 24
    for i, row in enumerate(rows, start=start_row + 1):
        for j, v in enumerate(row, start=1):
            c = ws.cell(row=i, column=j, value=v)
            c.border = BORDER
            c.alignment = Alignment(vertical='top', wrap_text=True)
            c.font = Font(size=9.5)
        if widths:
            lines = 1
            for j in line_cols:
                if j <= len(widths):
                    lines = max(lines, est_lines(row[j - 1], widths[j - 1] * 0.95))
            ws.row_dimensions[i].height = min(240, max(16, lines * 13.2))
    end = start_row + len(rows)
    if rows and freeze:
        ws.freeze_panes = ws.cell(row=start_row + 1, column=1)
        ws.auto_filter.ref = f'A{start_row}:{get_column_letter(len(headers))}{end}'
    if widths:
        for j, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(j)].width = w
    for col in state_cols:
        for r in range(start_row + 1, end + 1):
            cell = ws.cell(row=r, column=col)
            key = str(cell.value or '').strip()
            if key in STATE_FILL:
                bg, fg = STATE_FILL[key]
                cell.fill = PatternFill('solid', fgColor=bg)
                cell.font = Font(size=9.5, bold=True, color=fg)
                cell.alignment = Alignment(horizontal='center', vertical='top', wrap_text=True)
    return end


def title_block(ws, title, sub):
    ws.cell(row=1, column=1, value=title).font = Font(bold=True, size=13, color='1F2329')
    ws.cell(row=2, column=1, value=sub).font = Font(size=9, color='5F6B7A')
    ws.sheet_view.showGridLines = False


def clip(v, n=400):
    s = re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()
    return s if len(s) <= n else s[:n] + '…'


# ---------------------------------------------------------------- 数据装载
def load_json(p, fallback=None):
    try:
        return json.loads(Path(p).read_text(encoding='utf-8'))
    except Exception:
        return fallback


def config_path():
    p = ROOT / 'config' / 'caselib.config.json'
    cfg = load_json(p, {}) or {}
    prof = os.environ.get('CASELIB_PROFILE') or cfg.get('activeProfile')
    profs = cfg.get('profiles') or {}
    return profs.get(prof) or {}


def frontend_root():
    env = os.environ.get('CASELIB_FRONTEND_PATH')
    if env:
        return Path(env)
    repos = (config_path().get('repos') or {})
    fe = (repos.get('frontend') or {}).get('path')
    return Path(fe) if fe else None


def load_menus():
    """从被测前端 router/modules/*.js 解析业务功能清单（菜单真源），返回 (总计, 叶子, 模块分布)"""
    fe = frontend_root()
    if not fe:
        return 0, 0, {}
    d = fe / 'src' / 'router' / 'modules'
    if not d.exists():
        return 0, 0, {}
    module_cn = {'contract': '合同', 'delivery': '提货', 'finance': '财务', 'payment': '账单',
                 'stock': '仓储', 'ftrm': '期货', 'logistics': '物流', 'message': '消息',
                 'quotation': '市场', 'setting': '基础设置', 'system': '系统', 'userManage': '用户'}
    all_n = leaf_n = 0
    dist = Counter()
    for f in sorted(d.glob('*.js')):
        txt = f.read_text(encoding='utf-8')
        for b in re.findall(r'meta:\s*\{(.*?)\}', txt, re.S):
            t = re.search(r"title:\s*['\"]([^'\"]+)", b)
            u = re.search(r"unique:\s*['\"]([^'\"]+)", b)
            hidden = bool(re.search(r'hidden:\s*true', b))
            if not t or not u or hidden:
                continue
            all_n += 1
            uid = u.group(1)
            depth = uid.count('-')
            if depth >= 2 or re.fullmatch(r'N\d+', uid):
                leaf_n += 1
                dist[module_cn.get(f.stem, f.stem)] += 1
    return all_n, leaf_n, dict(dist)


def load_cases():
    idx = load_json(ROOT / 'index.json', {}) or {}
    raw = idx.get('cases', {}) or {}
    assets = (load_json(CASES / 'case-assets.json', {}) or {}).get('assets', {}) or {}
    out = []
    seen = set()
    for cid, c in raw.items():
        seen.add(cid)
        out.append({
            'id': cid, 'title': c.get('title') or '', 'domain': c.get('domain') or 'other',
            'module': c.get('module') or '', 'type': c.get('type') or '', 'priority': c.get('priority') or '',
            'status': c.get('status') or '', 'routes': c.get('routes') or [],
            'preconditions': c.get('preconditions') or [], 'data': c.get('data') or {},
            'steps': c.get('steps') or [], 'assertions': c.get('assertions') or [],
            'result': c.get('result') or {}, 'defects': c.get('defects') or [], 'file': c.get('_file') or '',
        })
    for cid, a in assets.items():
        if a.get('origin') != 'yaml' or cid in seen:
            continue
        out.append({
            'id': cid, 'title': a.get('name') or '', 'domain': a.get('domain') or 'other',
            'module': a.get('module') or '', 'type': a.get('type') or '', 'priority': a.get('priority') or '',
            'status': a.get('status') or 'active', 'routes': a.get('routes') or [],
            'preconditions': [], 'data': {}, 'steps': [], 'assertions': [],
            'result': a.get('result') if isinstance(a.get('result'), dict) else {},
            'defects': [], 'file': a.get('file') or '',
        })
    return out


def load_regression():
    paths = sorted(REPORTS.glob('version/*/*/*/version-summary.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    latest = load_json(paths[0], {}) if paths else {}
    res = ((latest.get('layers') or {}).get('regression') or {}).get('cases') or []
    yml, pre, api = {}, {}, {}

    def clean(v):
        v = str(v or '').strip()
        v = re.sub(r'^-\s*', '', v)
        return v.strip().strip('"').strip("'").strip()
    try:
        txt = (CASES / 'core-regression-suite.yaml').read_text(encoding='utf-8')
        for b in re.split(r'\n  - id:\s*', '\n' + txt)[1:]:
            cid = (b.split('\n', 1)[0] or '').strip().strip('"\'')
            nm = re.search(r'\n\s+name:\s*(.+)', b)
            pc = re.search(r'\n\s+precondition:\s*(.+)', b)
            ap = re.search(r'\n\s+api:\s*(.+)', b)
            exp = re.search(r'\n\s+expected:\n((?:\s+- .+\n)+)', b)
            yml[cid] = {'name': clean(nm.group(1)) if nm else '',
                        'expected': [clean(x) for x in exp.group(1).splitlines() if x.strip().startswith('- ')] if exp else []}
            pre[cid] = clean(pc.group(1)) if pc else ''
            api[cid] = clean(ap.group(1)) if ap else ''
    except Exception:
        pass
    out = OrderedDict()
    for c in res:
        cid = c.get('id')
        bad = [a for a in (c.get('assertions') or []) if a.get('pass') is False]
        out[cid] = {
            'id': cid, 'name': c.get('name') or yml.get(cid, {}).get('name') or '',
            'layer': c.get('layer') or 'API',
            'precondition': pre.get(cid, ''), 'api': api.get(cid, ''),
            'expected': yml.get(cid, {}).get('expected', []),
            'verdict': c.get('verdict') or 'PASS',
            'assert_n': len(c.get('assertions') or []),
            'assert_ok': len([a for a in (c.get('assertions') or []) if a.get('pass') is not False]),
            'bad': bad,
        }
    return out, (paths[0] if paths else None), latest


UT_NAME_FIX = [
    ('baseDiffPrice', '合约查询：基差价格为空时返回 0'),
    ('定金新公式', '定金按新公式计算（每吨定金=定金率×单价÷100）'),
    ('源合同不存在', '源合同不存在时触发空指针（缺陷候选）'),
    ('可操作量为0', '可操作量为 0 与超量时不再本地拦截'),
    ('bankCode', '客户新增：银行编码入参映射'),
    ('发票END', '发票数量为 0 时直接完结'),
]


def load_ut(latest):
    cases = ((latest or {}).get('layers') or {}).get('ut', {}).get('cases') or []
    out = []
    for c in cases:
        name = c.get('name') or ''
        fixed = ''
        for k, v in UT_NAME_FIX:
            if k in name:
                fixed = v
                break
        out.append({'name': fixed or scrub(name), 'verdict': 'PASS' if c.get('pass') else 'FAIL'})
    return out


def load_st():
    d = (load_json(CASES / 'st-case-registry.json', {}) or {}).get('cases', {}) or {}
    out = []
    for key, c in d.items():
        script = (c.get('script') or '').split('/')[-1]
        out.append({
            'id': c.get('id') or key, 'key': key, 'short': c.get('short') or '', 'name': c.get('name') or '',
            'script': c.get('script') or '', 'script_short': script, 'api': c.get('api') or '',
            'precondition': c.get('precondition') or '', 'expected': c.get('expected') or [],
            'runs': c.get('runs'), 'last_verdict': c.get('last_verdict') or '',
            'defect_ref': c.get('defect_ref') or '', 'last_seen': c.get('last_seen') or '',
        })
    return out


# ---------------------------------------------------------------- 场景组装
FIELD_CN = {
    'sellerName': '卖家名称', 'buyerName': '买家名称', 'customerName': '客户名称',
    'goodsName': '商品名称', 'customerContractCode': '客户合同编号',
    'customer_contract_code': '客户合同编号', 'originalCustomerContractCode': '变更前客户合同编号',
    'original_customer_contract_code': '变更前客户合同编号', 'frozen_num': '冻结量',
    'settle_status': '结算状态', 'apply_type': '申请类型',
    'baseDiffPrice': '基差价格', 'base_diff_price': '基差价格',
}
# 提交/源码层面的前置描述 → 业务可读口径（清不干净就退回通用描述，不硬翻）
PRE_NOISE = re.compile(r'(Dao[:.]|Service\.|queryWrapper|已 ?ff|已部署|已快进|源码可读|已包含|挂在|\.sql|\.java|\.vue|'
                       r'pick[A-Z]\w*|[a-z]+_[a-z]+|\d[a-z]\b|[a-z]{5,}\s*[+＋])')
APPLY_CN = {'1': '新增', '2': '修改', '3': '拆分', '4': '点价', '5': '作废', '6': '转月', '7': '反点价'}


def de_noise(s, default='—'):
    s = str(s or '').strip()
    if not s:
        return default
    s = re.sub(r'\b[0-9a-f]{7,8}\b\s*', '', s)
    s = re.sub(r'pick[A-Z]\w*\s*\([^)]*\)', '现成数据', s)
    s = re.sub(r'(doc/sql|tools|reports)/\S+', '', s)
    s = re.sub(r'[A-Za-z_]+\.(java|vue|sql|xml)(:\d+(-\d+)?)?', '', s)
    s = s.replace('settle_status≠2', '结算状态≠已结算').replace('settle_status=2', '已结算').replace('settle_status', '结算状态')
    s = re.sub(r'applyType=(\d)', lambda m: APPLY_CN.get(m.group(1), m.group(1)), s)
    for k, v in FIELD_CN.items():
        s = s.replace(k, v)
    s = re.sub(r'[（(]\s*[）)]', '', s)
    s = re.sub(r'\s{2,}', ' ', s).strip(' ，,;；：')
    if PRE_NOISE.search(s) or len(re.findall(r'[\u4e00-\u9fa5]', s)) < 4:
        return default
    return s or default


def clean_name(s):
    s = str(s or '')
    s = s.replace('(REVISE)', '').replace('（REVISE）', '')
    s = re.sub(r'[（(]applyType=(\d)[）)]', lambda m: '（%s）' % APPLY_CN.get(m.group(1), ''), s)
    s = s.replace('UI执行', '界面操作').replace('UI 执行', '界面操作')
    for k, v in FIELD_CN.items():
        s = s.replace(k, v)
    s = re.sub(r'（[^）]*UI-[A-Z0-9-]+[^）]*）', '', s)
    return scrub(re.sub(r'\s{2,}', ' ', s).strip())


WORD_CN = {'REVISE': '修改', 'CREATE': '新建', 'UPDATE': '修改', 'CHANGE': '变更',
           'DELETE': '删除', 'COMPLICATED': '完成', 'END': '完结', 'SPLIT': '拆分'}


def scrub(s):
    """去掉提交号 / 原用例编号 / 脚本残留，保留业务语义（清不干净就留原文，不硬改）"""
    t = str(s or '')
    for k, v in WORD_CN.items():
        t = re.sub(r'\b%s\b' % k, v, t)
    t = re.sub(r'\b[0-9a-f]{7,8}\b', '', t)
    t = re.sub(r'\bCM-[A-Z0-9]+\b', '', t)
    t = re.sub(r'[（(][^）)]*(?:CM-[A-Z0-9]|QA-CORE|[0-9a-f]{7,8})[^）)]*[）)]', '', t)
    t = t.replace('QA-CORE', '').replace('UI 实测', '界面实测')
    t = t.replace('runSeq', '动态序号')
    t = re.sub(r'(?<![A-Za-z])UI(?![A-Za-z])', '', t)
    t = re.sub(r'\bUI[:：]', '界面：', t)
    t = re.sub(r'applyType=(\d)', lambda m: APPLY_CN.get(m.group(1), ''), t)
    t = re.sub(r'\b[a-z][a-z_]{2,}\s*[=＝]\s*[\w.-]+', '', t)
    t = re.sub(r'[（(]\s*:?\d{1,4}(-\d+)?\s*[）)]', '', t)          # 源码行号
    t = t.replace('createdBy', '创建人').replace('MCP create_customer', '客户新增')
    t = t.replace('customerBusinessList', '客户业务线')
    t = t.replace('customerCategory/contractProvider/customerGroupName', '三个分类字段')
    t = t.replace('getLegalName', '').replace('$NP', '高精度运算')
    t = t.replace('detail 级', '明细级').replace('"', '')
    t = re.sub(r'\bpick[A-Z]\w*\s*\([^)]*\)', '现成数据', t)
    t = re.sub(r'移除\s*_', '', t)
    t = re.sub(r'修改\s+(?=变更)', '', t)
    t = re.sub(r'[（(]\s*[）)]', '', t)
    t = re.sub(r'[①-⑩]', '', t)
    t = re.sub(r'^[\s+＋]+', '', t)
    t = re.sub(r'(\+\s*){2,}', '+ ', t)
    t = re.sub(r'\s+([，。；、）])', r'\1', t)
    t = re.sub(r'\s{2,}', ' ', t).strip(' ，,;；、')
    return t if len(re.findall(r'[\u4e00-\u9fa5A-Za-z]', t)) >= 4 else str(s or '').strip()


# 原提交级用例名清洗后语义不完整的，按原意给定稿名（键 = 脚本#用例ID）
SCENE_NAME_FIX = {
    'run_commit_1202_invalid.mjs#CM-G1': '三笔作废相关提交的改动点核对',
    'run_commit_1202_invalid.mjs#CM-G4': '合同列表界面交互冒烟',
    'run_commit_1203_validity_bankcode.mjs#CM-G1': '校验移除与银行编码映射的改动点核对',
    'run_commit_1203_validity_bankcode.mjs#CM-G5': '合同「变更」入口界面实测',
    'run_commit_1126_freeze_pdf.mjs#CM-F7': '客户新增支持内联客户业务线',
    'run_commit_1126_freeze_pdf.mjs#CM-F4': '委托书前缀改为客户名称（按采销类型推导）',
    'run_commit_1126_freeze_pdf.mjs#CM-F6': '上传与落盘文件名保留下划线',
    'run_commit_1126_invoice_pdf.mjs#CM-G6': '客户新增三个分类字段（前端+接口+落库）',
    'run_commit_1126_invoice_pdf.mjs#CM-G1': '发票分配允许数量 0 与负金额',
    'run_commit_1126_invoice_pdf.mjs#CM-G2': '红冲发票解绑：金额回滚但状态保持',
    'run_commit_1126_invoice_pdf.mjs#CM-G3': '协议 PDF 文件名改为客户名称前缀',
    'run_commit_1126_invoice_pdf.mjs#CM-G4': '委托书客户名称改按明细级推导',
    'run_commit_1126_invoice_pdf.mjs#CM-G5': '委托书文件名去掉时间戳',
    'run_commit_1127_week.mjs#WK-G2': '查询与导出基差价格空值归 0',
    'run_commit_1127_week.mjs#WK-G3': '结算数量 0 的明细免开票',
    'run_commit_1127_week.mjs#WK-G4': '导出 Excel 日期样式缓存键防 4000 上限',
    'run_commit_1127_week.mjs#WK-G5': '合同表单保证金字段自动取值（静态核对）',
    'run_commit_1127_week.mjs#WK-G6': '合同修改弹窗保证金比例自动取值（界面实测）',
    'run_commit_1127_week.mjs#WK-G7': '发票分配校验放开 + 客户表单三字段',
    'run_commit_1125_event.mjs#CM-I': '前端账单核销金额改用高精度运算',
    'run_commit_1125_event.mjs#CM-J': 'ESB 付款报文带创建人',
    'run_commit_1125_event.mjs#CM-H': '变更内容按新旧对象比对',
    'run_commit_1125_measure.mjs#CM-S': '前端计量方式下拉 + 发票收入勾选统计',
    'run_commit_1202_invalid.mjs#CM-G2': '子合同作废（差额退款）：退到子合同 + 账户流水回写',
    'run_commit_1202_invalid.mjs#CM-G3': '子合同作废（差额补缴）：自动用账户余额支付',
    'run_commit_1127_week.mjs#WK-G1': '负数金额发票分配后直接完结',
    'run_commit_1203_validity_bankcode.mjs#CM-G2': '源合同不存在：空指针报错（缺陷候选）',
    'run_commit_1203_validity_bankcode.mjs#CM-G3': '合同可操作量为 0 时草稿仍可保存',
    'run_commit_1203_validity_bankcode.mjs#CM-G4': '申请量超出可操作量：草稿可保存，提交被 ERP 兜底拦截',
    'run_commit_functional.mjs#CM-B': '合同查询按父业务编码过滤',
    'run_commit_functional.mjs#CM-D': '前端溯源字段与接口字段一致',
}


def st_func(c):
    k1 = f"{c['id']}@{c['script_short']}"
    return ST_FUNC.get(k1) or ST_FUNC.get(c['id']) or ''


def api_segments(api):
    """把 api 字符串拆成可读动作序列（按真实调用顺序，保留业务动作名）"""
    api = (api or '').strip()
    if not api:
        return []
    if api.upper().startswith('UI'):
        return ['界面操作：' + scrub(re.sub(r'^UI[:：]\s*', '', api))]
    segs, seen = [], set()
    for m in re.finditer(r'(GET|POST|PUT|DELETE)\s+(/[A-Za-z0-9_/{}.-]+)', api):
        path = m.group(2).rstrip('/.,')
        if path in seen:
            continue
        seen.add(path)
        segs.append(PATH_CN.get(path) or PATH_CN.get(path.replace('/huanghe', '')) or ('调用接口 ' + path))
    if not segs:
        for part in re.split(r'\s*→\s*', api):
            part = part.strip()
            if part and len(re.findall(r'[\u4e00-\u9fa5]', part)) >= 2:
                segs.append(scrub(part))
    return [s for s in segs if s]


def st_steps(c):
    steps = ['准备：按前置条件准备现成业务数据（动态选取，不写死历史单据）']
    for s in api_segments(c['api']):
        steps.append('操作：' + s)
    steps.append('核对：逐条校验预期结果（%d 项）' % max(1, len(c['expected'])))
    return steps


def build_scenes(reg, sts):
    scenes = []
    for ch in CHAINS:
        ids = [i for i in ch['ids'] if i in reg]
        verdicts = [reg[i]['verdict'] for i in ids]
        verdict = 'FAIL' if 'FAIL' in verdicts else ('DEFECT' if 'DEFECT' in verdicts else ('PASS' if verdicts else '未执行'))
        steps = ['%d. %s' % (i, clean_name(reg[cid]['name'])) for i, cid in enumerate(ids, 1)] or \
                ['%d. %s' % (i, n) for i, n in enumerate(ch['ids'], 1)]
        notes = []
        for cid in ids:
            for a in reg[cid]['bad']:
                notes.append('%s：期望 %s，实测 %s' % (a.get('name'), clip(a.get('expected'), 40), clip(a.get('actual'), 60)))
        scenes.append({
            'no': ch['no'], 'module': ch['module'], 'name': ch['name'], 'layer': ch['layer'],
            'pre': ch.get('pre') or '前置：主数据与提货单池就绪',
            'steps': steps, 'expect': CHAIN_EXPECT.get(ch['no'], []),
            'result': verdict, 'note': ch['note'], 'funcs': ch['funcs'],
            'orig': ' + '.join(ch['ids']),
            'tech': '；'.join('%s（%s 断言）' % (cid, reg[cid]['assert_n']) for cid in ids) or '—',
            'defects': '；'.join(notes),
        })
    for c in sorted(sts, key=lambda x: (x['script'], x['id'])):
        f = st_func(c)
        module = next((m for m, n, *_ in FUNCS if n == f), '合同管理')
        fixed = SCENE_NAME_FIX.get('%s#%s' % (c['script_short'], c['id']))
        scenes.append({
            'no': '', 'module': module, 'name': fixed or clean_name(c['name']), 'layer': '提交验证',
            'pre': '前置：' + de_noise(c['precondition'], '按场景准备现成业务数据').strip(),
            'steps': st_steps(c), 'expect': c['expected'] or ['按场景描述核对业务结果'],
            'result': c['last_verdict'] or '未执行', 'note': c['short'] or '', 'funcs': [f] if f else [],
            'orig': c['key'] or c['id'],
            'tech': '%s / %s' % (c['script_short'] or c['script'], c['id']),
            'defects': c['defect_ref'] or '',
        })
    # 统一去掉提交号/原编号等死数据
    for s in scenes:
        s['name'] = s['name'] if len(s['name']) else scrub(s['name'])
        s['name'] = scrub(s['name'])
        s['pre'] = scrub(s['pre'])
        s['steps'] = [scrub(x) for x in s['steps']]
        s['expect'] = [scrub(x) for x in s['expect']]
        s['note'] = scrub(s['note'])
    # 编号：模块前缀 + 序号
    seq = Counter()
    for s in scenes:
        seq[s['module']] += 1
        s['no'] = '%s-%02d' % (DOMAIN_MODULE.get(s['module'], s['module'][:2]), seq[s['module']])
    return scenes


def coverage(feats, scenes, biz=None):
    """功能覆盖：业务场景命中→已覆盖；只有接口契约用例→仅接口级；都没有→缺口"""
    MODULE_FUNC = {'settlePeriod': '结期管理', 'tradeTicket': '合同新增（一口价/基差/暂定价）',
                   'contract': '采购合同', 'deliveryConfirm': '提货确认', 'dict': '字典管理',
                   'compareField': '合同变更日志（业务事件）'}
    tech = {}
    for c in (biz or []):
        title = c['title']
        fn = MODULE_FUNC.get(c['module'])
        if c['module'] == 'contractDelivery':
            fn = '提货结算' if '结算' in title else '提货单（采购/销售）'
        if not fn:
            best, score = '', 0
            for module, name, prio, desc, kws in FUNCS:
                for k in kws:
                    if k.lower() in title.lower() and len(k) > score:
                        best, score = name, len(k)
            fn = best
        if fn:
            tech.setdefault(fn, []).append(c['id'])
    rows = []
    for module, name, prio, desc, kws in FUNCS:
        hit = [s for s in scenes if name in s['funcs']]
        hit_no = list(dict.fromkeys(s['no'] for s in hit))
        if hit_no:
            status = '已覆盖'
        elif tech.get(name):
            status = '仅接口级'
        else:
            status = '缺口'
        verdicts = [s['result'] for s in scenes if s['no'] in hit_no]
        v = 'FAIL' if 'FAIL' in verdicts else ('DEFECT' if 'DEFECT' in verdicts else
                                               ('PASS' if any(x.startswith('PASS') for x in verdicts) else '未执行'))
        rows.append({'module': module, 'name': name, 'prio': prio, 'desc': desc,
                     'status': status, 'n': len(hit_no), 'scenes': hit_no,
                     'tech_n': len(tech.get(name, [])), 'verdict': v if hit_no else '—'})
    return rows


# ---------------------------------------------------------------- xlsx
def build_xlsx(scenes, cov, reg, sts, biz, auto, menus, out, ctx, uts=()):
    wb = Workbook()
    wb.remove(wb.active)
    covered = [c for c in cov if c['status'] == '已覆盖']
    techonly = [c for c in cov if c['status'] == '仅接口级']
    gaps = [c for c in cov if c['status'] == '缺口']
    p0gaps = [c for c in gaps if c['prio'] == 'P0']
    res_cnt = Counter(s['result'] for s in scenes)

    # ---- 1 说明与统计
    ws = wb.create_sheet('说明与统计')
    title_block(ws, 'CTRM 整体测试用例集', f'生成时间 {ctx["now"]} · 按业务功能与业务场景组织，接口/脚本等实现细节见「附录·用例对照」')
    rows = [
        ['被测系统业务功能', len(FUNCS), f'由前端菜单归并（菜单项 {menus[0]} 个，叶子页面 {menus[1]} 个；同类页面按业务动作合并，如 品类/品牌/型号规格 → 品类与规格）'],
        ['已覆盖功能', len(covered), '有业务场景用例的功能数'],
        ['功能覆盖率', '%.0f%%' % (100.0 * len(covered) / max(1, len(FUNCS))), '已覆盖功能 / 业务功能总数'],
        ['仅有接口级用例', len(techonly), '有参数边界/异常用例，但还没有业务场景用例'],
        ['完全没有用例', len(gaps), '连接口级用例也没有，见覆盖矩阵「缺口」'],
        ['用例总数', len(scenes) + len(uts), '链路 5 + 功能验证 %d + 方法单测 %d' % (
            len([s for s in scenes if s['layer'] == '提交验证']), len(uts))],
        ['最近执行通过', res_cnt.get('PASS', 0), '按各用例最近一次执行判定'],
        ['有问题（FAIL/DEFECT）', res_cnt.get('FAIL', 0) + res_cnt.get('DEFECT', 0),
         'FAIL %d / DEFECT %d（缺陷候选，已在执行报告中单列）' % (res_cnt.get('FAIL', 0), res_cnt.get('DEFECT', 0))],
        ['未执行', res_cnt.get('未执行', 0), '已入库但尚未跑过，不等于通过'],
        ['P0 功能缺口', len(p0gaps), '主链上还没有业务场景的功能，见「功能覆盖矩阵」红色行'],
        ['方法单测用例', len(uts), '单个方法/计算规则的契约断言（定金公式、基差价格归零等）'],
        ['技术级用例（附录）', len(biz), '接口契约与异常边界用例，供执行时复用，不占正文'],
        ['接口冒烟（附表统计）', len(auto), '由接口清单自动生成，只做防回归，不等于业务用例'],
        ['最近一次版本测试', (ctx['latest'] or {}).get('run_id', '-'), (ctx['latest'] or {}).get('verdict', '-')],
    ]
    ws.cell(row=4, column=1, value='项').fill = HEAD_FILL
    ws.cell(row=4, column=2, value='值').fill = HEAD_FILL
    ws.cell(row=4, column=3, value='说明').fill = HEAD_FILL
    for j in (1, 2, 3):
        ws.cell(row=4, column=j).font = HEAD_FONT
        ws.cell(row=4, column=j).alignment = Alignment(horizontal='center')
    for i, (k, v, note) in enumerate(rows, start=5):
        ws.cell(row=i, column=1, value=k).font = Font(size=10, bold=True, color='44546A')
        ws.cell(row=i, column=2, value=v).font = Font(size=10, bold=True)
        ws.cell(row=i, column=3, value=note).font = Font(size=9, color='5F6B7A')
        for j in (1, 2, 3):
            ws.cell(row=i, column=j).border = BORDER
            ws.cell(row=i, column=j).alignment = Alignment(vertical='top', wrap_text=True)
    r = 5 + len(rows) + 2
    tips = [
        '怎么读这份用例集',
        '① 先看「功能覆盖矩阵」：一行一个业务功能，能看到覆盖到没有、有几条场景、最近结果、以及缺口优先级。',
        '② 再看「业务场景用例」：每条 = 一个可执行的业务场景，前置条件与数据、操作步骤、预期结果三段齐全，不看代码也能照着做。',
        '③ 编号（如 合同-01）只用于沟通定位；原提交级编号、接口路径、脚本与证据在「附录·用例对照」里查。',
        '④ 「未执行」表示已设计但还没跑过，不等于通过；FAIL 表示上次执行发现问题。',
        '⑤ P0 = 合同/提货/资金/发票主链，P1 = 常用功能，P2 = 基础配置与报表。缺口是下一步补用例的清单。',
        '⑥ 「提交验证」类用例的预期是接口返回与库字段值（执行时按值核对即可），场景与步骤仍是业务语言。',
    ]
    for i, t in enumerate(tips):
        c = ws.cell(row=r + i, column=1, value=t)
        c.font = Font(size=10, bold=(i == 0), color='1F4E79' if i == 0 else '44546A')
        c.alignment = Alignment(vertical='top', wrap_text=False)
    ws.column_dimensions['A'].width = 24
    ws.column_dimensions['B'].width = 26
    ws.column_dimensions['C'].width = 78

    # ---- 2 功能覆盖矩阵
    ws = wb.create_sheet('功能覆盖矩阵')
    title_block(ws, '业务功能覆盖矩阵（先看这一张）',
                '颗粒度 = 一个业务功能（前端菜单页面）；已覆盖 = 有业务场景用例；仅接口级 = 只有参数边界类用例；缺口 = 都没有')
    rows = []
    for c in cov:
        rows.append([c['module'], c['name'], c['prio'], c['desc'], c['status'],
                     c['n'] or '', c['verdict'] if c['n'] else '', c['tech_n'] or '',
                     '、'.join(c['scenes'][:6]) + ('…' if len(c['scenes']) > 6 else '')])
    end = put_table(ws, 4, ['业务模块', '业务功能', '优先级', '功能说明', '覆盖状态', '场景数', '最近结果', '接口级用例', '对应用例编号'],
                    rows, widths=[12, 26, 8, 46, 10, 8, 10, 10, 28], state_cols=(3, 5, 7), line_cols=(4, 9))

    # ---- 3 业务场景用例
    ws = wb.create_sheet('业务场景用例')
    title_block(ws, '业务场景用例（每条可直接执行）',
                '前置条件与数据 → 操作步骤 → 预期结果；结果为该用例最近一次执行判定，「未执行」不等于通过')
    rows = []
    for s in scenes:
        rows.append([s['no'], s['module'], s['name'], s['layer'], s['pre'],
                     '\n'.join(s['steps']), '\n'.join('%d. %s' % (i, e) for i, e in enumerate(s['expect'], 1)),
                     s['result'], clip(s['defects'], 200) or s['note']])
    put_table(ws, 4, ['用例编号', '业务模块', '场景名称', '用例层级', '前置条件与数据', '操作步骤', '预期结果', '最近结果', '说明 / 缺陷'],
              rows, widths=[10, 11, 40, 10, 34, 46, 52, 10, 34], state_cols=(8,), line_cols=(3, 5, 6, 7, 9))

    # ---- 4 方法单测用例
    ws = wb.create_sheet('方法单测用例')
    title_block(ws, '方法级单元测试用例（%d 条 · 最近一次版本测试）' % len(uts),
                '针对单个方法/计算规则的契约断言（如定金公式、基差价格归零、空指针守卫），执行：bash tools/ft tools/ut/method_ut.mjs')
    rows = []
    for i, u in enumerate(uts, 1):
        rows.append(['单测-%02d' % i, u['name'], u['verdict']])
    put_table(ws, 4, ['编号', '用例', '最近结果'], rows, widths=[12, 78, 12], state_cols=(3,))

    # ---- 5 附录·用例对照
    ws = wb.create_sheet('附录-用例对照')
    title_block(ws, '附录 · 用例对照（技术追溯）',
                '正文不出现的实现细节在这里：原用例编号 / 执行脚本 / 断言数与证据，供复跑与排障定位')
    rows = []
    for s in scenes:
        rows.append([s['no'], s['name'], s['orig'], s['tech'], s['layer']])
    put_table(ws, 4, ['用例编号', '场景名称', '原用例编号', '执行载体 / 断言', '层级'],
              rows, widths=[10, 46, 40, 56, 10])

    # ---- 5 附录·接口契约用例
    ws = wb.create_sheet('附录-接口契约用例')
    title_block(ws, '附录 · 接口契约与异常用例（%d 条）' % len(biz),
                '技术级用例：参数边界、空值、重复提交等；执行时可复用，不计入业务功能覆盖率')
    rows = []
    for c in sorted(biz, key=lambda x: x['id']):
        r = c['result'] or {}
        status = {'pass': 'PASS', 'fail': 'FAIL', 'blocked': 'BLOCKED'}.get((r or {}).get('status'), '未执行')
        pre = '；'.join(c['preconditions']) if c['preconditions'] else ''
        steps = []
        for i, s in enumerate(c['steps'][:5], 1):
            steps.append('%d. %s%s' % (i, s.get('action') or '', ('（入参 %s）' % clip(s.get('input'), 80)) if s.get('input') else ''))
        exp = ['%d. %s' % (i, a.get('expr') or '') for i, a in enumerate(c['assertions'][:5], 1)]
        rows.append([c['id'], c['title'], c['module'], clip(pre, 120), '\n'.join(steps), '\n'.join(exp), status])
    put_table(ws, 4, ['原用例编号', '用例名称', '涉及模块', '前置条件', '操作步骤', '预期结果', '最近结果'],
              rows, widths=[14, 40, 16, 26, 46, 44, 10], state_cols=(7,), line_cols=(2, 4, 5, 6))

    # ---- 6 附录·接口冒烟统计
    ws = wb.create_sheet('附录-接口冒烟统计')
    title_block(ws, '附录 · 接口冒烟覆盖统计（%d 条自动生成）' % len(auto),
                '每条 = 一个接口正常调用 + 契约断言；只用于改动后快速防回归，不能替代业务场景')
    dom = Counter(c['domain'] for c in auto)
    rows = [[DOMAIN_CN.get(d, d), n] for d, n in dom.most_common()]
    put_table(ws, 4, ['业务域', '接口用例数'], rows, widths=[20, 14])

    wb.properties.title = 'CTRM 整体测试用例集'
    wb.properties.creator = 'qa/caselib tools/report/case_catalog.py'
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)
    return {'funcs': len(FUNCS), 'covered': len(covered), 'techonly': len(techonly), 'gaps': len(gaps), 'p0': len(p0gaps),
            'scenes': len(scenes), 'res': dict(res_cnt), 'menus': menus}


DOMAIN_CN = {'auth': '登录认证', 'authz': '权限鉴权', 'api': '接口契约', 'data': '数据一致性',
             'security': '安全', 'perf': '性能', 'availability': '可用性', 'contract': '合同',
             'delivery': '提货', 'settle': '结算', 'pay': '资金收付', 'trade': '交易单据',
             'stock': '库存', 'base': '基础数据', 'user': '用户', 'agent': '代理业务',
             'power': '权限配置', 'system': '系统管理', 'approve': '审批', 'report': '报表',
             'msg': '消息', 'forward': '远期与头寸', 'other': '其他'}

# ---------------------------------------------------------------- html
CSS = """
:root{--bg:#f6f7f9;--card:#fff;--tx:#1f2329;--tx2:#5f6b7a;--line:#e3e7ee;--ok:#16a34a;--okbg:#e9f7ef;
--bad:#dc2626;--badbg:#fdecec;--warn:#b45309;--warnbg:#fdf3e2;--brand:#1f4e79}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);
font:14px/1.65 -apple-system,"Segoe UI",Roboto,"Microsoft YaHei",sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:32px 24px 72px}
h1{font-size:23px;margin:0 0 8px}h2{font-size:16px;margin:34px 0 12px;padding-left:10px;border-left:3px solid var(--brand)}
.meta{color:var(--tx2);font-size:12.5px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:22px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.kpi .k{color:var(--tx2);font-size:12px}.kpi .v{font-size:24px;font-weight:600;margin:2px 0}
.kpi .s{color:var(--tx2);font-size:11px}
.note{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--brand);border-radius:10px;
padding:14px 18px;font-size:12.5px;color:var(--tx2)}
.note b{color:var(--tx)}.note ol{margin:6px 0 0 18px;padding:0}
table{width:100%;table-layout:fixed;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--line);font-size:12.5px;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere}
th{background:#eef2f7;color:var(--tx2);font-weight:500;font-size:12px}
tr:last-child td{border-bottom:none}
.pill{padding:2px 9px;border-radius:10px;font-size:11px;white-space:nowrap;display:inline-block}
.pill.pass{background:var(--okbg);color:var(--ok)}.pill.fail{background:var(--badbg);color:var(--bad)}
.pill.defect{background:var(--warnbg);color:var(--warn)}.pill.none{background:#eef1f5;color:var(--tx2)}
.pill.gap{background:#ffe9e9;color:#a33a3a}
details.dom{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0;overflow:hidden}
details.dom>summary{cursor:pointer;padding:11px 14px;background:#f4f7fb;font-size:13px;font-weight:500;list-style:none}
details.dom>summary::-webkit-details-marker{display:none}
details.dom>summary::before{content:"▸ ";color:#9aa4b2}
details.dom[open]>summary::before{content:"▾ "}
details.dom>summary .cnt{color:var(--tx2);font-weight:400;font-size:12px;margin-left:8px}
.step{white-space:pre-wrap;font-size:11.8px;color:#334155;line-height:1.6}
.foot{margin-top:34px;color:var(--tx2);font-size:11.5px;text-align:center}
"""


def esc(s):
    return (str(s if s is not None else '')
            .replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;'))


def pill(v):
    m = {'PASS': ('pass', 'PASS'), 'FAIL': ('fail', 'FAIL'), 'DEFECT': ('defect', 'DEFECT'), 'PASS*': ('defect', 'PASS*')}
    cls, txt = m.get(v, ('none', v or '-'))
    return f'<span class="pill {cls}">{esc(txt)}</span>'


def prio_pill(p):
    return f'<span class="pill {"fail" if p == "P0" else ("defect" if p == "P1" else "none")}">{p}</span>'


def build_html(scenes, cov, biz, auto, menus, out, ctx, summary, uts=()):
    by_mod = OrderedDict()
    for s in scenes:
        by_mod.setdefault(s['module'], []).append(s)
    cov_by_mod = OrderedDict()
    for c in cov:
        cov_by_mod.setdefault(c['module'], []).append(c)

    # 覆盖矩阵
    cov_rows = []
    for c in cov:
        st = {'已覆盖': '<span class="pill pass">已覆盖</span>',
              '仅接口级': '<span class="pill defect">仅接口级</span>',
              '缺口': '<span class="pill gap">缺口</span>'}[c['status']]
        cov_rows.append(f"""<tr>
<td>{esc(c['name'])}</td><td>{prio_pill(c['prio'])}</td><td>{esc(c['desc'])}</td>
<td>{st}</td><td>{c['n'] or ''}</td><td>{pill(c['verdict']) if c['n'] else ''}</td>
<td style="font-size:11px;color:#5f6b7a">{c['tech_n'] or ''}</td>
<td style="font-size:11px">{esc('、'.join(c['scenes'][:6]))}</td></tr>""")
    # 模块小计
    mod_rows = []
    for m, items in cov_by_mod.items():
        ok = len([x for x in items if x['status'] == '已覆盖'])
        sc = len([s for s in scenes if s['module'] == m])
        mod_rows.append(f"""<tr><td>{esc(m)}</td><td>{len(items)}</td><td>{ok}</td>
<td>{'%.0f%%' % (100.0 * ok / max(1, len(items)))}</td><td>{sc}</td></tr>""")

    # 场景：链路用例单独成表，提交验证按模块折叠
    chain_scenes = [x for x in scenes if x['layer'] != '提交验证']
    chain_rows = []
    for s in chain_scenes:
        steps = '<br>'.join(esc(x) for x in s['steps'])
        exp = '<br>'.join(esc('%d. %s' % (i, e)) for i, e in enumerate(s['expect'], 1))
        chain_rows.append(f"""<tr><td style="white-space:nowrap">{esc(s['no'])}</td>
<td><b>{esc(s['name'])}</b></td><td>{esc(s['layer'])}</td>
<td class="step">{esc(s['pre'])}</td><td class="step">{steps}</td>
<td class="step">{exp}</td><td>{pill(s['result'])}</td></tr>""")
    by_mod = OrderedDict((m, [x for x in v if x['layer'] == '提交验证']) for m, v in by_mod.items())
    blocks = []
    for m, items in by_mod.items():
        if not items:
            continue
        rows = []
        for s in items:
            steps = '<br>'.join(esc(x) for x in s['steps'])
            exp = '<br>'.join(esc('%d. %s' % (i, e)) for i, e in enumerate(s['expect'], 1))
            rows.append(f"""<tr><td style="white-space:nowrap">{esc(s['no'])}</td>
<td><b>{esc(s['name'])}</b><div style="color:#5f6b7a;font-size:11.5px">{esc(s['layer'])}</div></td>
<td class="step">{esc(s['pre'])}</td><td class="step">{steps}</td>
<td class="step">{exp}</td><td>{pill(s['result'])}</td></tr>""")
        blocks.append(f"""<details class="dom">
<summary>{esc(m)}<span class="cnt">{len(items)} 条场景</span></summary>
<table><thead><tr><th style="width:76px">编号</th><th style="width:196px">场景</th>
<th style="width:168px">前置条件与数据</th><th style="width:236px">操作步骤</th><th>预期结果（可核对）</th>
<th style="width:68px">最近结果</th></tr></thead><tbody>{''.join(rows)}</tbody></table></details>""")

    gaps_all = sorted([c for c in cov if c['status'] != '已覆盖'], key=lambda x: (x['status'] != '缺口', x['prio'], x['module']))
    gap_rows = ''.join(
        f"<tr><td>{esc(c['module'])}</td><td><b>{esc(c['name'])}</b></td><td>{prio_pill(c['prio'])}</td>"
        f"<td>{'<span class="pill gap">缺口</span>' if c['status'] == '缺口' else '<span class="pill defect">仅接口级</span>'}</td>"
        f"<td>{c['tech_n'] or ''}</td><td>{esc(c['desc'])}</td></tr>"
        for c in gaps_all)

    latest = ctx['latest'] or {}
    k = summary
    html = f"""<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CTRM 整体测试用例集</title><style>{CSS}</style></head><body><div class="wrap">
<h1>CTRM 整体测试用例集</h1>
<div class="meta">
生成时间 {esc(ctx['now'])} · 按「业务功能 → 业务场景」组织；每条用例含 前置条件与数据 / 操作步骤 / 预期结果<br>
最近一次版本测试 {esc(latest.get('run_id', '-'))} · 判定 {esc(latest.get('verdict', '-'))}
</div>
<div class="kpis">
  <div class="kpi"><div class="k">业务功能</div><div class="v">{k['funcs']}</div><div class="s">由 {menus[1]} 个菜单页面归并</div></div>
  <div class="kpi"><div class="k">已覆盖</div><div class="v">{k['covered']}</div><div class="s">覆盖率 {'%.0f%%' % (100.0 * k['covered'] / max(1, k['funcs']))}</div></div>
  <div class="kpi"><div class="k">场景用例</div><div class="v">{k['scenes']}</div><div class="s">链路 5 + 提交验证 {k['scenes'] - 5}</div></div>
  <div class="kpi"><div class="k">缺口 / 仅接口级</div><div class="v">{k['gaps']} / {k['techonly']}</div><div class="s">缺口需补业务场景</div></div>
  <div class="kpi"><div class="k">有问题</div><div class="v">{k['res'].get('FAIL', 0) + k['res'].get('DEFECT', 0)}</div><div class="s">FAIL {k['res'].get('FAIL', 0)} · DEFECT {k['res'].get('DEFECT', 0)}</div></div>
</div>

<div class="note">
<b>怎么读</b>
<ol>
<li><b>功能覆盖矩阵</b>（{k['funcs']} 个业务功能）：一行一个功能，看「覆盖状态 / 场景数 / 最近结果」，红色「缺口」是还没有用例的功能。</li>
<li><b>业务场景用例</b>（{k['scenes']} 条）：每条是一个可执行场景，前置条件与数据、操作步骤、预期结果三段齐全，不看代码也能照着做。</li>
<li>编号（合同-01、提货-03 这类）只用于沟通定位；接口路径、脚本、原提交级编号在 xlsx「附录-用例对照」里。</li>
<li><span style="color:#8a94a6">未执行</span> = 已设计未跑过，<b>不等于通过</b>；FAIL = 上次执行发现问题。</li>
<li>本文件不含任何外部链接，双击即可打开；同目录 xlsx 是可筛选版本。</li>
</ol>
</div>

<h2>一、功能覆盖矩阵（{k['funcs']} 个业务功能 · 已覆盖 {k['covered']}）</h2>
<table><thead><tr><th style="width:190px">业务功能</th><th style="width:66px">优先级</th><th>功能说明</th>
<th style="width:78px">覆盖状态</th><th style="width:62px">场景数</th><th style="width:76px">最近结果</th>
<th style="width:62px">接口级</th><th style="width:142px">对应用例</th></tr></thead><tbody>{''.join(cov_rows)}</tbody></table>

<h2>二、按模块看覆盖率</h2>
<table><thead><tr><th style="width:160px">业务模块</th><th style="width:90px">功能数</th><th style="width:90px">已覆盖</th>
<th style="width:90px">覆盖率</th><th style="width:90px">场景数</th></tr></thead><tbody>{''.join(mod_rows)}</tbody></table>

<h2>三、待补清单（{len(gaps_all)} 个 · 缺口 {k['gaps']} + 仅接口级 {k['techonly']}）</h2>
<p class="meta">缺口 = 完全没有用例；仅接口级 = 只有参数边界类用例、缺业务场景。按 优先级 → 模块 排序，这就是下一步补用例的排期表。</p>
<table><thead><tr><th style="width:110px">业务模块</th><th style="width:200px">业务功能</th><th style="width:68px">优先级</th>
<th style="width:84px">状态</th><th style="width:76px">接口级用例</th><th>功能说明</th></tr></thead>
<tbody>{gap_rows or '<tr><td colspan="6">无</td></tr>'}</tbody></table>

<h2>四、核心业务场景（{len(chain_scenes)} 条链路用例 · 每次回归必跑）</h2>
<p class="meta">一条用例 = 一条完整业务链路，步骤即链路环节；预期是业务可验证结果（不是「页面能打开」）。</p>
<table><thead><tr><th style="width:76px">编号</th><th style="width:250px">场景</th><th style="width:66px">层级</th>
<th style="width:168px">前置条件与数据</th><th style="width:230px">操作步骤</th><th>预期结果（可核对）</th>
<th style="width:68px">最近结果</th></tr></thead><tbody>{''.join(chain_rows)}</tbody></table>

<h2>五、功能验证用例（{k['scenes'] - len(chain_scenes)} 条 · 随代码提交产生，按业务功能归口）</h2>
<p class="meta">这批用例验证每次提交改动的具体行为，预期值写的是接口返回与库字段（执行时按值核对）；看不懂业务背景时先看第四节链路。</p>
{''.join(blocks)}

<h2>六、方法级单元测试用例（{len(uts)} 条）</h2>
<p class="meta">针对单个方法或计算规则的契约断言，执行：<code>bash tools/ft tools/ut/method_ut.mjs</code>（node:test）。</p>
<table><thead><tr><th style="width:90px">编号</th><th>用例</th><th style="width:90px">最近结果</th></tr></thead>
<tbody>{''.join(f"<tr><td>单测-{i:02d}</td><td>{esc(u['name'])}</td><td>{pill(u['verdict'])}</td></tr>" for i, u in enumerate(uts, 1))}</tbody></table>

<div class="foot">qa/caselib · 用例来自仓库真实资产与源码入口，导出脚本 tools/report/case_catalog.py（可重复生成）</div>
</div></body></html>"""
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding='utf-8')
    return out


def main():
    ap = argparse.ArgumentParser(description='CTRM 测试用例集导出（业务视角）')
    ap.add_argument('--out-dir', default='', help='输出目录（默认 reports/cases）')
    a = ap.parse_args()

    biz_all = load_cases()
    biz = [c for c in biz_all if '/_auto/' not in (c['file'] or '')]
    auto = [c for c in biz_all if '/_auto/' in (c['file'] or '')]
    reg, latest_path, latest = load_regression()
    sts = load_st()
    uts = load_ut(latest)
    menus = load_menus()

    scenes = build_scenes(reg, sts)
    cov = coverage(FUNCS, scenes, biz)

    ctx = {'now': local_now(), 'latest': latest or {}}
    outdir = Path(a.out_dir).resolve() if a.out_dir else (REPORTS / 'cases')
    xlsx = outdir / 'CTRM测试用例集.xlsx'
    html = outdir / 'CTRM测试用例集.html'

    summary = build_xlsx(scenes, cov, reg, sts, biz, auto, menus, xlsx, ctx, uts)
    build_html(scenes, cov, biz, auto, menus, html, ctx, summary, uts)

    print(f'用例集已生成：{xlsx}')
    print(f'  HTML：{html}')
    print(f"  业务功能 {summary['funcs']} 个，已覆盖 {summary['covered']}（{100.0 * summary['covered'] / max(1, summary['funcs']):.0f}%），缺口 {summary['gaps']} 个（P0 {summary['p0']}）")
    print(f"  场景用例 {summary['scenes']} 条；判定 {summary['res']}")
    print(f"  菜单项 {menus[0]}（叶子 {menus[1]}）；技术级用例 {len(biz)}；接口冒烟 {len(auto)}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
