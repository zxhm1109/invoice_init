// 海天 · 非合同模块表单级 UI 真实交互辅助（BUG-20261230-106 统一修复）
//
// 设计原则：
// 1) 不改知识库用例原文；全部交互基于真实页面事实（按钮/表格/表单）+ 真实 DB 真源数据；
// 2) 任何断言不得凭空判 PASS：只有取得真实 HTTP 响应、页面提示或 DB 行变化才视为可确证；
// 3) 无匹配控件或业务断言无法由证据逐条覆盖时，如实返回 inconclusive，交上层判 BLOCKED（不伪造 PASS）；
// 4) 所有真实业务操作留痕 clicked / requests / messages / formFilled / dbDiff / ticketSource，
//    供 R05 机检与缺陷台账复测复用。
import { pageFacts } from './kb_cases.mjs';

const EXCLUDE_BTN = /^(退出|登录|帮助|刷新|列配置|设置|布局|收起|展开|返回|取消|关闭|重置|全选|更多|首页)$/;
const SEARCH_BTN = /^(查询|搜索|检索|筛选)$/;
const ADD_BTN = /^(新增|新建|添加|创建|录入|填制|发起)/;
const SAVE_BTN = /^(保存|提交|确定|确认|确定保存|提交审核|保存并提交)/;

const moduleTables = {
  RG: ['dbt_contract_order', 'dbt_trade_ticket', 'dbt_contract'],
  WL: ['dbt_delivery_bill', 'dbt_contract_delivery', 'dbt_contract_order'],
  IN: ['dbp_invoice', 'dbp_invoice_relation', 'dbt_invoice_apply'],
  DH: ['dbt_delivery_bill', 'dbt_contract_delivery', 'dbt_contract_order'],
  CU: ['dbb_customer', 'dbb_business_bank_account', 'dbb_group'],
  BL: ['dbp_pay_order', 'dbp_pay_payment', 'dbp_contract_deposit'],
  ST: ['dbs_stock_item', 'dbs_stock_in', 'dbs_stock_out'],
  SY: ['sys_user', 'sys_role', 'sys_menu'],
};

export async function snapshotModuleDb(ctx, mod) {
  const tables = moduleTables[mod] || [];
  const snap = {};
  for (const t of tables) {
    try {
      const r = await ctx.q(`SELECT COUNT(*) n, COALESCE(MAX(id),0) mx FROM ${t}`);
      snap[t] = { n: Number(r?.[0]?.n || 0), mx: Number(r?.[0]?.mx || 0) };
    } catch (e) {
      snap[t] = { error: String(e.message || e).slice(0, 140) };
    }
  }
  return snap;
}

export function diffModuleDb(before, after) {
  const out = [];
  for (const [t, b] of Object.entries(before || {})) {
    const a = after?.[t];
    if (!a || b.error || a.error) continue;
    if (a.n !== b.n || a.mx !== b.mx) out.push({ table: t, rows: `${b.n}→${a.n}`, maxId: `${b.mx}→${a.mx}` });
  }
  return out;
}

async function visibleButtons(ui) {
  const loc = ui.page.locator('button:visible, .el-button:visible, a:visible[role="button"], a:visible.el-link');
  const n = await loc.count().catch(() => 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i);
    const text = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const disabled = await el.evaluate(e => !!(e.disabled || e.getAttribute('disabled') !== null || /is-disabled/.test(e.className || ''))).catch(() => false);
    out.push({ el, text, disabled, idx: i });
  }
  return out;
}

async function capture(ctx, since) {
  const requests = (ctx.ui.requests || []).slice(since).map(r =>
    `${r.method} ${String(r.url || '').split('?')[0]} -> ${r.status}` +
    (r.postData ? ` | req=${String(r.postData).slice(0, 160)}` : ''));
  const messages = (await ctx.ui.page.locator('.el-message:visible,.el-message-box:visible,.el-notification:visible,.el-form-item__error:visible')
    .allInnerTexts().catch(() => [])).map(s => String(s).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const dialog = await ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible').count().catch(() => 0);
  return { requests, messages, dialogOpened: dialog > 0 };
}

async function clickMatch(ctx, re, { exclude = EXCLUDE_BTN, preferLast = false, scope = null } = {}) {
  const all = await visibleButtons(ctx.ui);
  const hits = all.filter(b => !b.disabled && !exclude.test(b.text) && re.test(b.text));
  const pick = preferLast ? hits[hits.length - 1] : hits[0];
  if (!pick) return null;
  const since = ctx.ui.requests.length;
  await pick.el.click({ timeout: 2500 }).catch(() => {});
  await ctx.ui.sleep(600);
  return { clicked: pick.text, ...(await capture(ctx, since)) };
}

async function selectFirstRow(ui) {
  const row = ui.page.locator('.el-table__body tr.el-table__row:visible, .el-table__body tr:visible, .ant-table-tbody tr:visible').first();
  if (await row.count().catch(() => 0) === 0) return null;
  const txt = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  await row.click({ timeout: 2000 }).catch(() => {});
  await ui.sleep(300);
  return txt.slice(0, 260);
}

// 从真实 DB 真源提取可用于表单填报的值（不造合成实体名，不硬编码甲农主数据）
async function formValues(ctx, mod) {
  const out = { code: '', name: '', corp: '', house: '', goods: '', num: '1', amount: '1', date: new Date().toISOString().slice(0, 10) };
  const pick = async (sql, key) => {
    try {
      const r = await ctx.q(sql);
      if (r?.[0]) {
        const row = r[0];
        if (key === 'code') { if (row.code) { out.code = String(row.code); out.name = String(row.name || ''); } }
        else if (row[key] !== undefined && row[key] !== null) out[key] = String(row[key]);
        return true;
      }
    } catch {}
    return false;
  };
  await pick('SELECT corporation_name corp FROM dbb_corporation WHERE is_deleted=0 ORDER BY id LIMIT 1', 'corp');
  await pick('SELECT name house FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1', 'house');
  await pick('SELECT goods_name goods FROM dbb_goods WHERE is_deleted=0 ORDER BY id LIMIT 1', 'goods');
  const sqls = {
    CU: ['SELECT customer_code code, customer_name name FROM dbb_customer WHERE is_deleted=0 ORDER BY id LIMIT 1'],
    MD: ['SELECT stock_house_code code, name FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1',
         'SELECT goods_code code, goods_name name FROM dbb_goods WHERE is_deleted=0 ORDER BY id LIMIT 1'],
    RG: ['SELECT contract_code code, customer_contract_code name FROM dbt_contract WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'],
    WL: ['SELECT code code, contract_code name FROM dbt_delivery_bill WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'],
    DH: ['SELECT contract_code code, customer_contract_code name FROM dbt_contract WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'],
    // 资金域表单以客户名为主选择项（新增账单/划转等）
    BL: ['SELECT customer_code code, customer_name name FROM dbb_customer WHERE is_deleted=0 ORDER BY id LIMIT 1'],
    IN: ['SELECT invoice_number code, contract_code name FROM dbp_invoice WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'],
    ST: ['SELECT house_code code, name FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1'],
    SY: ['SELECT username code, real_name name FROM sys_user WHERE is_deleted=0 ORDER BY id LIMIT 1'],
  };
  for (const sql of sqls[mod] || []) {
    try {
      const r = await ctx.q(sql);
      if (r?.[0]?.code) { out.code = String(r[0].code); out.name = String(r[0].name || ''); break; }
    } catch {}
  }
  return out;
}

async function fillVisibleForm(ctx, mod) {
  const dlg = ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible').first();
  const scope = await dlg.count().catch(() => 0) ? dlg : ctx.ui.page;
  const inputs = scope.locator('input:visible:not([type=hidden]):not([disabled]):not([readonly]), textarea:visible:not([disabled]):not([readonly])');
  const n = await inputs.count().catch(() => 0);
  const vals = await formValues(ctx, mod);
  const filled = [];
  const mark = `HTAI-${mod}-${Date.now().toString().slice(-8)}`;
  for (let i = 0; i < Math.min(n, 8); i++) {
    const el = inputs.nth(i);
    const ph = String(await el.getAttribute('placeholder').catch(() => '') || '');
    const val = await el.inputValue().catch(() => '');
    if (val) continue;
    let v = '';
    if (/编号|编码|单号|code|no/i.test(ph)) v = mark;
    else if (/名称|客户|仓库|商品|标题/i.test(ph)) v = vals.name || mark;
    else if (/数量|吨|num|qty/i.test(ph)) v = vals.num;
    else if (/金额|单价|价格|amount|price/i.test(ph)) v = vals.amount;
    else if (/日期|时间|date/i.test(ph)) v = vals.date;
    else if (/备注|说明|memo|remark/i.test(ph)) v = mark;
    else v = mark;
    await el.fill(String(v)).catch(() => {});
    filled.push({ placeholder: ph, value: v });
  }
  return filled;
}

// 从步骤文本推导真实页面动作序列（覆盖知识库 V2.0 业务话术，而非仅按钮名）
function planActions(action) {
  const a = String(action || '');
  const plans = [];
  if (/新增|创建|录入|填制|发起|新建|填写/.test(a)) plans.push({ kind: 'add' });
  if (/关联|绑定/.test(a)) plans.push({ kind: 'associate' });
  if (/核销|结算|补款|抵扣|付满|部分核销/.test(a)) plans.push({ kind: 'settle' });
  if (/审核|通过|批准|审批/.test(a)) plans.push({ kind: 'approve' });
  if (/驳回|拒绝/.test(a)) plans.push({ kind: 'reject' });
  if (/作废|撤销|取消|回退/.test(a)) plans.push({ kind: 'void' });
  if (/停用|禁用/.test(a)) plans.push({ kind: 'disable' });
  if (/启用|开启/.test(a)) plans.push({ kind: 'enable' });
  if (/编辑|修改|变更|改单/.test(a)) plans.push({ kind: 'edit' });
  if (/导入|上传/.test(a)) plans.push({ kind: 'import' });
  if (/导出|下载/.test(a)) plans.push({ kind: 'export' });
  if (/提交/.test(a)) plans.push({ kind: 'submit' });
  if (/保存/.test(a)) plans.push({ kind: 'save' });
  if (/快照|归零|历史|查询|查看|核对|检查|切换|展示|列表|详情/.test(a) || !plans.length) plans.push({ kind: 'inspect' });
  return plans;
}

const BUTTON_RE = {
  add: /新增|新建|添加|创建|录入|填制|发起/,
  associate: /关联|绑定/,
  settle: /核销|结算|补款|抵扣|付款|收款/,
  approve: /审核|通过|批准|审批/,
  reject: /驳回|拒绝/,
  void: /作废|撤销|取消|回退/,
  disable: /停用|禁用/,
  enable: /启用|开启/,
  edit: /编辑|修改|变更|改单/,
  import: /导入|上传/,
  export: /导出|下载/,
  submit: /提交|送审/,
  save: /保存|确定|确认/,
  inspect: /查询|搜索|详情|查看|历史|快照|刷新/,
};

/**
 * 步骤路由导航：严格走应用内菜单点击（顶部 tab → 侧边栏菜单），**禁止 URL 直跳**（用户 2026-12-30 反馈：
 * 直跳会产生正常点击到不了的 404）。导航后校验当前 URL 包含目标路由，不一致即失败。
 */
const STEP_MENU = {
  '/payment/payOrder/sales': { tab: '账单', link: '销售支付单' },
  '/payment/payOrder/purchase': { tab: '账单', link: '采购支付单' },
  '/payment/pay/payment': { tab: '账单', link: '应付' },
  '/finance/account/customer': { tab: '财务', link: '客户账户' },
  '/finance/account/credit': { tab: '财务', link: '授信账户' },
  '/finance/account/settlement-period': { tab: '财务', link: '结期管理' },
  '/finance/account/bank-satement': { tab: '财务', link: '银行流水' },
  // 库存域（sys_menu + 内置浏览器侧边栏实测 2026-12-30）
  '/warehouse/query': { tab: '库存', link: '库存' },
  '/warehouse/inventory': { tab: '库存', link: '盘点单' },
  '/warehouse/inoutbound/inbound': { tab: '库存', link: '入库单' },
  '/warehouse/inoutbound/outbound': { tab: '库存', link: '出库单' },
  '/warehouse/warrant': { tab: '库存', link: '变更单' },
  '/warehouse/warrant-change/update': { tab: '库存', link: '变更单' },
  '/warehouse/qcRecord': { tab: '库存', link: '质检单' },
  // 提货域
  '/delivery/sale/apply': { tab: '提货', link: '销售提货' },
  '/delivery/purchase/apply': { tab: '提货', link: '采购提货' },
  '/delivery/sale/deliveryOrder': { tab: '提货', link: '销售提货' },
  '/delivery/purchase/deliveryOrder': { tab: '提货', link: '采购提货' },
  // 物流域
  '/logistics/waybill': { tab: '物流', link: '运单' },
  '/logistics/waybill-update': { tab: '物流', link: '运单' },
  // 财务-发票管理
  '/finance/invoice/output': { tab: '财务', link: '发票管理' },
  '/finance/invoice/income': { tab: '财务', link: '发票管理' },
  // 基础设置（前端 router/modules/setting.js 实测：N00001-3 客户管理子菜单）
  '/setting/common/warehouse': { tab: '基础设置', link: '通用设置' },
  '/setting/common/goods': { tab: '基础设置', link: '通用设置' },
  '/setting/common/corporation': { tab: '基础设置', link: '通用设置' },
  '/setting/common/marketPrice': { tab: '基础设置', link: '通用设置' },
  '/setting/common/location': { tab: '基础设置', link: '通用设置' },
  '/setting/basic/category': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/brand': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/model-spec': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/unit': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/currency': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/exchange-rate': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/contract-month': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/district': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/logisticsCompany': { tab: '基础设置', link: '基本配置' },
  '/setting/basic/oa-disaster': { tab: '基础设置', link: '基本配置' },
  '/setting/client_manage/customer': { tab: '基础设置', link: '客户管理' },
  '/setting/client_manage/group': { tab: '基础设置', link: '客户管理' },
  '/setting/client_manage/group/group-update': { tab: '基础设置', link: '客户管理' },
  '/setting/client_manage/whitelist': { tab: '基础设置', link: '客户管理' },
  '/setting/client_manage/businessBankAccount': { tab: '基础设置', link: '客户管理' },
  '/setting/client_manage/blacklist': { tab: '基础设置', link: '客户管理' },
  // 系统管理与用户管理
  '/system/role': { tab: '系统管理', link: '角色管理' },
  '/system/menu': { tab: '系统管理', link: '菜单管理' },
  '/system/user': { tab: '系统管理', link: '用户管理' },
  '/system/permission': { tab: '系统管理', link: '权限管理' },
  '/system/company': { tab: '系统管理', link: '公司管理' },
  '/system/dict': { tab: '系统管理', link: '字典管理' },
  '/system/dept': { tab: '系统管理', link: '部门管理' },
  '/system/tenement': { tab: '系统管理', link: '租户管理' },
  '/new/message': { tab: '消息管理', link: '站内信' },
  '/new/tag': { tab: '消息管理', link: '标签' },
  // 合同域
  '/contract/sale/list': { tab: '合同', link: '销售' },
  '/contract/purchase/list': { tab: '合同', link: '采购' },
  '/contract/sale/apply': { tab: '合同', link: '销售' },
  '/contract/purchase/apply': { tab: '合同', link: '采购' },
  '/contract/sale/reverse': { tab: '合同', link: '销售' },
  '/contract/purchase/reverse': { tab: '合同', link: '采购' },
};
// 历史知识库旧路由 → 前端真源路由（仅导航页签与 URL 校验使用，不篡改用例原文）
const STEP_ROUTE_ALIAS = {
  '/setting/customer': '/setting/client_manage/customer',
  '/setting/group': '/setting/client_manage/group',
  '/setting/whitelist': '/setting/client_manage/whitelist',
  '/setting/blacklist': '/setting/client_manage/blacklist',
  '/warehouse/allot': '/warehouse/warrant',
  '/qcRecord': '/warehouse/qcRecord',
  '/warehouse/inbound': '/warehouse/inoutbound/inbound',
  '/warehouse/outbound': '/warehouse/inoutbound/outbound',
  '/finance/bank-satement/receive': '/finance/account/bank-satement',
  '/finance/bank-satement/payment': '/finance/account/bank-satement',
  '/finance/invoice/output': '/finance/invoice/income',
  '/customer/user': '/system/user',
  '/finance/invoice/invoice': '/finance/invoice/income',
  '/warehouse/warrant-change/update': '/warehouse/warrant',
  '/logistics/waybill-update': '/logistics/waybill',
  '/setting/client_manage/group/group-update': '/setting/client_manage/group',
};
export async function gotoStepRoute(ctx, route) {
  route = STEP_ROUTE_ALIAS[route] || route;
  if (!route || !ctx.ui?.page) return false;
  const menu = STEP_MENU[route];
  if (!menu) { throw new Error(`STEP_NAV_FAIL：菜单真源未登记路由 ${route}，禁止 URL 直跳（请扩充 STEP_MENU）`); }
  const page = ctx.ui.page;
  try {
    // 顶部一级菜单：兼容 el-tabs 与 el-menu 两种实现（本系统为 el-menu 横向菜单——ZJ-009 实证 el-tabs 找不到「财务」）
    const top = page.locator('.el-tabs__item:visible, .el-menu-item:visible, .el-sub-menu__title:visible')
      .filter({ hasText: new RegExp(`^\\s*${menu.tab}\\s*$`) }).first();
    if (!await top.count().catch(() => 0)) throw new Error(`顶部菜单「${menu.tab}」不可见`);
    await top.click({ timeout: 8000, scrollBehavior: 'if-needed' });
    await ctx.ui.sleep(600);
    // 侧边栏目标链接（兼容二级/三级菜单：先试链接，再点分组标题展开）
    const findLink = () => page.locator(`a[href*="${route}"]:visible`).first();
    let link = findLink();
    if (!await link.count().catch(() => 0)) {
      const groups = page.locator('.el-menu .el-sub-menu__title:visible, .el-menu li:visible').filter({ hasText: menu.link }).first();
      if (await groups.count().catch(() => 0)) { await groups.click({ timeout: 3000, scrollBehavior: 'if-needed' }).catch(() => {}); await ctx.ui.sleep(600); }
      link = findLink();
    }
    if (!await link.count().catch(() => 0)) throw new Error(`侧边栏菜单不可见：${menu.link}（${route}）`);
    await link.click({ timeout: 6000, scrollBehavior: 'if-needed' });
    await ctx.ui.settle({ timeout: 8000 }).catch(() => {});
    const cur = new URL(page.url()).pathname;
    if (!cur.includes(route)) throw new Error(`菜单点击后 URL 不符：期望含 ${route}，实际 ${cur}`);
    return true;
  } catch (e) {
    throw new Error(`STEP_NAV_FAIL：${String(e.message || e).slice(0, 180)}`);
  }
}

/** 提交后成功验证：出现成功类提示，或产生了保存/提交/核销类 2xx 请求 */
const VERIFY_MSG_RE = /成功|已核销|已支付|已保存|已提交|已作废|已认领|已导入|已创建|已删除|操作成功/;
function verifySubmit(res) {
  if ((res.messages || []).some(m => VERIFY_MSG_RE.test(m))) return true;
  const saveReqRe2 = /save|submit|add|create|commit|deal|confirm|audit|approve|reject|void|cancel|update|modify|settle|verify|pay|invoice|delivery/i;
  return (res.requests || []).some(r => saveReqRe2.test(r) && /\s->\s2\d\d/.test(r));
}

/**
 * 「账单核销 / 保证金账单支付」弹窗真实提交：
 * 读取账单金额与各支付方式可用额度，真实填写金额后点击「确认支付」，并验证成功提示或核销请求。
 * （用户 2026-12-30 旁观反馈：此前只点「核销」打开弹窗就离开，从未提交——本函数修复该缺口）
 */
export async function submitBillVerifyDialog(ctx) {
  const page = ctx.ui.page;
  // 兼容多版本弹窗：账单核销 / 核销账单 · 采购支付保证金 / 保证金账单支付（运行构建可能与源码不一致，按标题关键动词匹配）
  const DLG_RE = /核销账单|账单核销|保证金账单支付/;
  let dlg = page.locator('.el-dialog:visible').filter({ hasText: DLG_RE }).first();
  for (let w = 0; w < 10 && !await dlg.count().catch(() => 0); w++) await ctx.ui.sleep(300);
  if (!await dlg.count().catch(() => 0)) return { opened: false, submitted: false, reason: '核销弹窗未打开' };
  dlg = page.locator('.el-dialog:visible').filter({ hasText: DLG_RE }).first();
  const dlgText = (await dlg.innerText().catch(() => '')) || '';
  const billAmount = Number((dlgText.match(/账单金额\s*[:：]?\s*([\d.,]+)/) || [])[1]?.replace(/,/g, '')) || 0;
  const filled = [];
  // 通用金额输入适配（不依赖特定类名）：弹窗内所有可编辑输入框，按其所在行容器的「可用/可用额度」真实填额
  const inputs = dlg.locator('input:visible:not([disabled]):not([readonly])');
  const n = await inputs.count().catch(() => 0);
  let remain = billAmount;
  for (let i = 0; i < n && remain > 0; i++) {
    const input = inputs.nth(i);
    const type = await input.getAttribute('type').catch(() => '');
    if (type && !/text|number|tel/i.test(type)) continue;
    const rowText = (await input.evaluate(e => {
      let el = e;
      for (let k = 0; k < 4 && el.parentElement; k++) el = el.parentElement;
      return el.innerText || '';
    }).catch(() => '')) || '';
    // 只填带「可用/可用额度」标注的真实核销来源（如 客户账户 可用：797）；
    // 无可用标注的输入（如 赊购额度→转OA应付）不属于核销来源，填了会导致「待核销差额」异常被前端拦截（debug-verify-6 实证）
    const avail = Number((rowText.match(/可用[额度]?[:：]?\s*([\d.,]+)/) || [])[1]?.replace(/,/g, '')) || 0;
    if (avail <= 0) continue;
    const amt = Math.min(remain, avail);
    // 真人输入：fill 逐字符键入 → Tab 失焦（组件 @change 在失焦时重算差额——用户 2026-12-30 指正）
    await input.fill(String(amt)).catch(() => {});
    await ctx.ui.page.keyboard.press('Tab').catch(() => {});
    await ctx.ui.sleep(400);
    filled.push(`输入${i + 1}=${amt}(可用${avail})`);
    remain = Math.max(0, remain - amt);
  }
  const since = ctx.ui.requests.length;
  // 提交按钮：弹窗内可见按钮按规范化文本匹配（确认支付/确定/支付/核销/提交，容忍空格差异）
  const btns = dlg.locator('button:visible');
  const bn = await btns.count().catch(() => 0);
  const btnTexts = [];
  let btn = null;
  for (let i = 0; i < bn; i++) {
    const t = ((await btns.nth(i).innerText().catch(() => '')) || '').replace(/\s+/g, '');
    if (t) btnTexts.push(t);
    if (!btn && /^(确认支付|确认核销|确定|支付|核销|提交)$/.test(t)) btn = btns.nth(i);
  }
  if (!btn) return { opened: true, submitted: false, filled, reason: `弹窗内无提交按钮（弹窗按钮=[${btnTexts.join(', ')}]）` };
  await btn.click({ timeout: 4000 }).catch(() => {});
  await ctx.ui.sleep(1000);
  // 可能出现确认框（如「确认支付吗?」「支付确认」）：真实点击确定
  const box = page.locator('.el-message-box:visible, .el-message-box__wrapper:visible').first();
  if (await box.count().catch(() => 0)) {
    const okBtn = box.locator('button').filter({ hasText: /^(确定|确 定|确认)$/ }).first();
    if (await okBtn.count().catch(() => 0)) { await okBtn.click({ timeout: 3000 }).catch(() => {}); filled.push('确认框=确定'); }
    await ctx.ui.sleep(1200);
  }
  const cap = await capture(ctx, since);
  const messages = cap.messages || [];
  const submitted = VERIFY_MSG_RE.test(messages.join(' ')) || (cap.requests || []).some(r => /pay\/confirm|deal|verify|save|order/i.test(r) && /\s->\s2\d\d/.test(r));
  // 诊断：提交后页面真实状态（消息框/新弹窗/按钮），未成功时附在 reason 里便于定位
  let afterDebug = '';
  if (!submitted) {
    const snap = await page.evaluate(() => ({
      boxes: [...document.querySelectorAll('.el-message-box')].filter(x => x.offsetParent).map(x => (x.innerText || '').replace(/\s+/g, ' ').slice(0, 120)),
      dialogs: [...document.querySelectorAll('.el-dialog')].filter(x => x.offsetParent).map(x => (x.innerText || '').replace(/\s+/g, ' ').slice(0, 150)),
      buttons: [...document.querySelectorAll('.el-dialog button')].filter(x => x.offsetParent).map(x => (x.innerText || '').trim()).filter(Boolean),
    })).catch(() => ({}));
    afterDebug = `｜提交后状态=${JSON.stringify(snap).slice(0, 320)}`;
  }
  return { opened: true, submitted, filled, messages, requests: cap.requests, reason: submitted ? '' : `提交后未见成功提示或核销请求（提示=${messages.slice(0, 3).join('|') || '无'}）${afterDebug}` };
}

/** 提取行文本中的可查业务单号（账单/合同/提货等编码），供证据与失败信息记录「操作对象」 */
function extractRowCode(rowText) {
  const t = String(rowText || '');
  if (!t) return '';
  const m = t.match(/[A-Z]{2,6}[0-9A-Z]{8,20}/g) || [];
  return m.filter(c => !/^(HTTP|HTTPS)/.test(c))[0] || '';
}

/** 按可见按钮文本精确点击（结构化步骤严禁模糊 includes，避免误点其他业务按钮） */
async function clickExact(ctx, text) {
  const btns = await visibleButtons(ctx.ui);
  const target = String(text).replace(/\s+/g, '');
  const hit = btns.find(b => !b.disabled && b.text.replace(/\s+/g, '') === target);
  if (hit) {
    const since = ctx.ui.requests.length;
    await hit.el.click({ timeout: 2500 }).catch(() => {});
    await ctx.ui.sleep(600);
    return { clicked: hit.text, ...(await capture(ctx, since)) };
  }
  // 行级下拉操作（如账单「操作」下拉里的 核销/作废）：真实展开 el-dropdown 后精确点击菜单项，
  // 并记录被操作行文本与单据号（操作对象证据，用户可按单号在系统中核对）。
  // 稳定性约束（用户 2026-12-30 反馈整改）：
  //   1) click 全部使用 scrollBehavior:'if-needed'，避免逐行尝试引发列表横向滚动；
  //   2) 最多尝试 5 行（避免整表逐行展开菜单造成「失败还在继续操作」观感）；
  //   3) 未命中行按 Escape 收起菜单，保证页面状态干净。
  const dds = ctx.ui.page.locator('.el-dropdown');
  const dn = Math.min(await dds.count().catch(() => 0), 5);
  for (let i = 0; i < dn; i++) {
    const d = dds.nth(i);
    if (!await d.isVisible().catch(() => false)) continue;
    const rowText = (await d.evaluate(e => (e.closest('tr')?.innerText || e.closest('.el-table__row')?.innerText || '')).catch(() => '')) || '';
    await d.locator('span, [class*="trigger"]').first().click({ timeout: 1500, scrollBehavior: 'if-needed' }).catch(() => {});
    await ctx.ui.sleep(400);
    const items = ctx.ui.page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item');
    const cnt = await items.count().catch(() => 0);
    for (let k = 0; k < cnt; k++) {
      const it = items.nth(k);
      const t = (await it.innerText().catch(() => '')).replace(/\s+/g, '');
      if (t !== target) continue;
      const disabled = await it.evaluate(e => /is-disabled/.test(e.className || '')).catch(() => false);
      if (disabled) return null;
      const since = ctx.ui.requests.length;
      await it.click({ timeout: 2500, scrollBehavior: 'if-needed' }).catch(() => {});
      await ctx.ui.sleep(600);
      return { clicked: text, rowText, rowCode: extractRowCode(rowText), ...(await capture(ctx, since)) };
    }
    await ctx.ui.page.keyboard.press('Escape').catch(() => {});
    await ctx.ui.sleep(200);
  }
  return null;
}

/** 按 el-form-item 标签或 placeholder 精确填写控件；值来自步骤原文或真实 DB 主数据 */
async function fillByLabel(ctx, label, action, vals) {
  const scope = (await ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible').count().catch(() => 0))
    ? ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible').first() : ctx.ui.page;
  let val = '';
  const kv = new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[=＝]\\s*([^\\s，,、；;）)]+)`);
  const m = action.match(kv);
  if (m) val = m[1];
  else if (/客户|买方|卖方/.test(label)) val = vals.name;
  else if (/主体|公司/.test(label)) val = vals.corp;
  else if (/仓库|库位/.test(label)) val = vals.house;
  else if (/商品|品类|货物/.test(label)) val = vals.goods;
  else if (/数量|吨|手数|num|qty/i.test(label)) val = vals.num;
  else if (/金额|单价|价格|amount|price/i.test(label)) val = vals.amount;
  else if (/日期|时间|date/i.test(label)) val = vals.date;
  else if (/备注|说明|memo|remark/i.test(label)) val = vals.mark;
  // 先按 el-form-item label 定位控件，再按 placeholder 兜底
  const item = scope.locator('.el-form-item').filter({ hasText: label }).first();
  let el = null;
  if (await item.count().catch(() => 0)) {
    const cand = item.locator('input:visible:not([disabled]):not([readonly]), textarea:visible:not([disabled]):not([readonly])').first();
    if (await cand.count().catch(() => 0)) el = cand;
    const radio = item.locator('.el-radio:visible, .el-radio-button:visible');
    if (!el && await radio.count().catch(() => 0)) {
      // 单选（如 账单方向/实付）：按值文本优先，否则点第一项；值缺失也执行（真实选择第一项）
      const target = val ? radio.filter({ hasText: String(val) }).first() : radio.first();
      const r = await target.count().catch(() => 0) ? target : radio.first();
      await r.click({ timeout: 2000 }).catch(() => {});
      return { label, value: (await r.textContent().catch(() => ''))?.trim() || val, filled: true };
    }
    const sel = item.locator('.el-select:visible').first();
    if (!el && await sel.count().catch(() => 0)) {
      // 下拉（dict-select）：展开后按值文本选择选项，无匹配/无值选第一个可用项
      await sel.click({ timeout: 2000 }).catch(() => {});
      for (let w = 0; w < 5; w++) {
        await ctx.ui.sleep(300);
        const dd = ctx.ui.page.locator('.el-select-dropdown:visible .el-select-dropdown__item:not(.is-disabled)');
        if (await dd.count().catch(() => 0)) {
          const pick = val ? dd.filter({ hasText: String(val) }).first() : dd.first();
          const t = await pick.count().catch(() => 0) ? pick : dd.first();
          const text = (await t.textContent().catch(() => ''))?.trim() || '';
          await t.click({ timeout: 2000 }).catch(() => {});
          return { label, value: text || val, filled: true };
        }
      }
      return { label, value: val, filled: false, reason: '下拉无可选项' };
    }
  }
  // 纯文本输入：无值时不猜测
  if (!val) return null;
  if (!el) {
    const ph = scope.locator(`input:visible:not([disabled]):not([readonly])[placeholder*="${label}"], textarea:visible[placeholder*="${label}"]`).first();
    if (await ph.count().catch(() => 0)) el = ph;
  }
  if (!el) return { label, value: val, filled: false, reason: '控件不可见或为只读输入' };
  await el.fill(String(val)).catch(() => {});
  return { label, value: String(val), filled: true };
}

/**
 * 执行一条知识库步骤，优先严格按 step.ui 真源控件执行；无 step.ui 时保留兼容推理（并标记 legacy）
 */
export async function runKbFormStep(ctx, mod, step, stepIndex, caseId = '') {
  const action = String(step?.action || '').trim();
  const uiPlan = step?.ui || null;
  const plans = planActions(action);
  // 逐步骤截图（无头模式下的操作过程回放素材，不占用用户键鼠）
  const stepShot = async (tag) => {
    try {
      if (ctx?.suite?.out && ctx?.ui?.shot) await ctx.ui.shot(`${caseId || mod}-step${stepIndex + 1}-${tag}`, ctx.suite.out);
    } catch { /* 截图失败不阻断执行 */ }
  };
  const res = {
    index: stepIndex + 1, action, kind: plans.map(p => p.kind).join('+'),
    uiPlan, clicked: null, requests: [], messages: [], dialogOpened: false,
    rowText: null, formFilled: [], submit: null, clickedList: [], ok: false, error: null,
    unresolvedFields: [], routeNavigated: false, operatedCodes: [], verified: false,
  };
  const merge = (c) => {
    if (!c) return;
    res.clickedList.push(c.clicked);
    if (!res.clicked) res.clicked = c.clicked;
    res.requests.push(...(c.requests || []));
    res.messages.push(...(c.messages || []));
    res.dialogOpened = res.dialogOpened || !!c.dialogOpened;
    // 记录「操作对象」：行级下拉点击时被操作行的文本与单据号（用户可按单号在系统中核对）
    if (c.rowText && !res.rowText) res.rowText = c.rowText;
    if (c.rowCode) res.operatedCodes = [...(res.operatedCodes || []), c.rowCode];
  };
  try {
    if (uiPlan && uiPlan.unresolved === true) {
      res.error = 'STEP_DETAIL_INSUFFICIENT：前端控件真源目录未匹配到本步骤可执行控件，未发起猜测性点击';
      return res;
    }
    // 菜单点击导航（禁止 URL 直跳）；失败即步骤失败并带可读原因
    if (uiPlan?.route) {
      try { res.routeNavigated = await gotoStepRoute(ctx, uiPlan.route); await stepShot('01-nav'); }
      catch (e) { res.error = String(e.message || e).slice(0, 220); return res; }
    }
    // 结构化步骤：严格按 ui.button / ui.fields 执行；纯观测步骤（无按钮无字段）真实点击「查询」留痕
    if (uiPlan && (uiPlan.buttons?.length || uiPlan.fields?.length || uiPlan.route)) {
      const vals = { ...(await formValues(ctx, mod)), mark: `HTAI-${mod}-${Date.now().toString().slice(-8)}` };
      const submitBtns = (uiPlan.buttons || []).filter(b => /保存|提交|确定|确认/.test(b));
      const openBtns = (uiPlan.buttons || []).filter(b => !submitBtns.includes(b));
      const fillFields = async () => {
        for (const f of uiPlan.fields || []) {
          const r = await fillByLabel(ctx, f, action, vals);
          if (!r) { res.unresolvedFields.push(f); continue; }
          res.formFilled.push(r);
          if (!r.filled) res.unresolvedFields.push(`${f}:${r.reason}`);
        }
      };
      for (const b of openBtns) {
        const c = await clickExact(ctx, b);
        if (c) { merge(c); await fillFields(); }
      }
      if (!openBtns.length) await fillFields();
      // 行级「核销」打开账单核销/保证金账单支付弹窗后：真实填写金额并点击「确认支付」提交（修复「只点不提交」）
      // 注意等待弹窗渲染完成（slowMo/动画），最多等 3s，避免竞态导致漏填
      let dlgOpened = false;
      if (/核销/.test((uiPlan.buttons || []).join())) {
        const dlgTry = ctx.ui.page.locator('.el-dialog:visible').filter({ hasText: /核销账单|账单核销|保证金账单支付/ }).first();
        for (let w = 0; w < 10; w++) {
          if (await dlgTry.count().catch(() => 0)) { dlgOpened = true; break; }
          await ctx.ui.sleep(300);
        }
      }
      if (dlgOpened) {
        const vr = await submitBillVerifyDialog(ctx);
        res.dialogOpened = true;
        res.formFilled.push(...(vr.filled || []).map(x => ({ label: '核销金额', value: x, filled: true })));
        res.messages.push(...(vr.messages || []));
        res.requests.push(...(vr.requests || []));
        res.submit = vr.submitted ? '确认核销' : null;
        res.verified = !!vr.submitted; await stepShot('02-verify-dialog');
        if (!vr.submitted) {
          res.ok = false;
          res.error = `STEP_VERIFY_FAIL：${vr.reason || '核销弹窗提交未成功'}`;
          return res;
        }
        res.ok = true;
        res.executionMode = 'structured-ui';
        return res;
      } else if (/核销/.test((uiPlan.buttons || []).join())) {
        // 诊断：点击核销后弹窗未按预期渲染，记录页面真实弹窗 DOM 帮助定位（不猜测、不直跳）
        const dlgDebug = await ctx.ui.page.evaluate(() =>
          [...document.querySelectorAll('.el-dialog,.el-drawer,[class*="dialog"]')].slice(0, 8).map(d => ({
            cls: String(d.className).slice(0, 80),
            visible: !!(d.offsetWidth || d.offsetHeight || getComputedStyle(d).display !== 'none'),
            text: (d.innerText || '').replace(/\s+/g, ' ').slice(0, 100),
          }))).catch(() => []);
        res.dialogDebug = dlgDebug;
        res.ok = false;
        res.error = `STEP_VERIFY_FAIL：点击「核销」后 3s 内未渲染出账单核销弹窗（pay/pre 已触发），页面弹窗 DOM=${JSON.stringify(dlgDebug).slice(0, 300)}`;
        return res;
      }
      for (const b of submitBtns) {
        const c = await clickExact(ctx, b);
        if (c) { merge(c); res.submit = c.clicked; await stepShot('03-submit'); }
      }
      if (!(uiPlan.buttons?.length || uiPlan.fields?.length)) {
        // 纯观测步骤：菜单导航已验证成功即视为执行完成；尝试点「查询/搜索」刷新留痕（找不到不视为失败）
        const q = await clickExact(ctx, '查询').catch(() => null) || await clickExact(ctx, '搜索').catch(() => null);
        if (q) merge(q);
        res.ok = res.routeNavigated === true;
        res.executionMode = 'structured-ui';
        if (!res.ok) res.error = res.error || `STEP_NAV_FAIL：观测步骤导航失败`;
        return res;
      }
      // 提交后必须验证：有提交按钮时，未见成功提示/有效保存请求即步骤失败（一步错不带入下一步）
      if (res.submit) {
        res.verified = verifySubmit(res);
        if (!res.verified) {
          res.ok = false;
          res.error = `STEP_VERIFY_FAIL：已点击「${res.submit}」但未出现成功提示或有效保存请求（提示=${res.messages.slice(0, 3).join('|') || '无'}）`;
          return res;
        }
      }
      res.ok = res.clickedList.length > 0;
      res.executionMode = 'structured-ui';
      if (!res.ok && res.unresolvedFields.length) {
        res.error = `FORM_FIELD_UNRESOLVED：真实页面未定位到可填控件或可见按钮（${res.unresolvedFields.join('、').slice(0, 160)}），未发起猜测性操作`;
      } else if (!res.ok) {
        res.error = 'EXECUTOR_STEP_SKIP：结构化步骤中的按钮在当前真实页面不可见或已禁用，未执行';
      }
      return res;
    }
    // 兼容路径（未补真源步骤）：保留原推理逻辑，但显式标记 legacy
    const q = await clickMatch(ctx, SEARCH_BTN, { exclude: EXCLUDE_BTN });
    if (q) { merge(q); res.rowText = await selectFirstRow(ctx.ui); }
    else res.rowText = await selectFirstRow(ctx.ui);

    for (const p of plans) {
      if (p.kind === 'add') {
        const c = await clickMatch(ctx, ADD_BTN);
        if (c) {
          merge(c);
          res.formFilled = await fillVisibleForm(ctx, mod);
          const sub = await clickMatch(ctx, SAVE_BTN, { preferLast: true, exclude: /^(取消|关闭|重置)$/ });
          if (sub) { merge(sub); res.submit = sub.clicked; }
        }
      } else {
        if (!res.rowText) res.rowText = await selectFirstRow(ctx.ui);
        const c = await clickMatch(ctx, BUTTON_RE[p.kind] || SEARCH_BTN, { preferLast: p.kind === 'save' });
        if (c) {
          merge(c);
          if (c.dialogOpened && /settle|edit|associate|approve|reject/.test(p.kind)) {
            res.formFilled = await fillVisibleForm(ctx, mod);
            const sub = await clickMatch(ctx, SAVE_BTN, { preferLast: true, exclude: /^(取消|关闭|重置)$/ });
            if (sub) { merge(sub); res.submit = sub.clicked; }
          }
        }
      }
    }
    res.ok = res.clickedList.length > 0;
    res.executionMode = 'legacy-inferred';
  } catch (e) {
    res.error = String(e.message || e).slice(0, 240);
  }
  return res;
}

/**
 * 基于真实交互证据逐条核对知识库断言原文。
 * 严格口径：复合断言按「；/;」拆句逐句核对；任一句无真实证据即 inconclusive，
 * 绝不因页面渲染成功而判业务断言 PASS。
 */
export function judgeKbAssertions(ctx, yaml, facts, stepResults, preResults, dbBefore, dbAfter) {
  const assertions = yaml.assertions || [];
  const observations = [];
  const realErrors = (facts?.serverErrors || []).concat(facts?.jsErrors || []);
  const allRequests = stepResults.flatMap(s => s.requests || []);
  const allMessages = stepResults.flatMap(s => s.messages || []);
  const clickedList = stepResults.flatMap(s => s.clickedList || (s.clicked ? [s.clicked] : []));
  const dbDiff = diffModuleDb(dbBefore, dbAfter);
  const failedRequests = allRequests.filter(r => /\s->\s([45]\d\d)/.test(r));
  const productErrorMsgs = allMessages.filter(m => /SQLSyntaxErrorException|Unknown column|NullPointerException|Exception|500|系统异常|操作失败|失败/.test(m));
  const evidenceText = [
    ...allRequests, ...allMessages, ...clickedList,
    ...dbDiff.map(d => `${d.table} ${d.rows} maxId ${d.maxId}`),
    ...stepResults.map(s => s.rowText || '').filter(Boolean),
    ...stepResults.flatMap(s => (s.formFilled || []).map(f => f.value)),
  ].join(' \n ').toLowerCase();
  const purePageExpr = (expr) => /页面|菜单|列表|打开|展示|显示|可见|渲染|入口|跳转|登录/.test(expr)
    && !/\d+(\.\d+)?\s*(吨|元|%|条|张|个|天|小时)|[a-z_]+\s*=|状态\s*[=＝]|保存成功|生成\s*\d|返回\s*\d|拦截|提示|金额|数量|单价|保证金|可提量|核销|账单|提货单|运单|库存/.test(expr);

  for (let i = 0; i < assertions.length; i++) {
    const expr = String(assertions[i]?.expr || '').trim();
    const clauses = expr.split(/[；;]/).map(s => s.trim()).filter(Boolean);
    let pass = false, inconclusive = false, realError = false, actual = '';

    // 严格口径：「无报错」快捷判据只允许用于纯粹断言「无报错/无异常」的语句。
    // 若语句同时点名了必须逐项确证的业务对象（报表下线、菜单隐藏/清理、接口直调被拦、无写库副作用等），
    // 不得凭「请求数>0 且 0 个 4xx/5xx/JS 错误」直接判 PASS——那是典型假绿（BUG-20261230-126 / TC-SY-007）。
    const pureNoErrorExpr = /无报错|不报错|无异常/.test(expr)
      && clauses.length <= 2
      && !/下线|隐藏|清理|仅留|拦截|禁止|被拦|副作用|菜单|报表|入口|接口|直调|删除|新增|创建|保存|提交|状态|金额|数量|单号|数据/.test(expr);
    if (purePageExpr(expr) && facts) {
      pass = facts.notLoginPage && facts.bodyLen > 40 && realErrors.length === 0 && productErrorMsgs.length === 0;
      realError = !pass && (realErrors.length > 0 || productErrorMsgs.length > 0);
      actual = `url=${facts.url} 正文${facts.bodyLen}字符 表格${facts.tableRows}行 按钮${facts.buttons.length}个 后端5xx=${facts.serverErrors.length} JS错误=${facts.jsErrors.length}`;
    } else if (pureNoErrorExpr) {
      pass = realErrors.length === 0 && failedRequests.length === 0 && productErrorMsgs.length === 0 && allRequests.length > 0;
      realError = !pass && (realErrors.length > 0 || failedRequests.length > 0 || productErrorMsgs.length > 0);
      inconclusive = !pass && !realError;
      actual = `真实请求=${allRequests.length}条 失败=${failedRequests.length} 后端5xx=${facts?.serverErrors?.length ?? 0} JS错误=${facts?.jsErrors?.length ?? 0} 页面异常=${productErrorMsgs.length}`;
    } else {
      realError = productErrorMsgs.length > 0 || realErrors.length > 0 || failedRequests.some(r => /\s->\s5\d\d/.test(r));
      // 逐句证据锚定：命中的真实控件/请求/提示/DB变化必须覆盖该句的关键业务词
      const anchored = [];
      for (const clause of clauses) {
        const words = [...clause.matchAll(/[\u4e00-\u9fa5]{2,6}|[a-z][a-z0-9_]{3,}/gi)]
          .map(m => m[0].toLowerCase())
          .filter(w => !/^[^a-z]*$/.test(w) || /[\u4e00-\u9fa5]/.test(w));
        const hits = words.filter(w => evidenceText.includes(w));
        const hasEvidenceToken = /(成功|保存|提交|新增|创建|审核|通过|核销|关联|作废|停用|启用|驳回|拦截|禁止|提示|不变|回退)/.test(clause)
          && (allMessages.some(m => /成功|通过|完成/.test(m)) || dbDiff.length > 0 || allRequests.some(r => /\s->\s200/.test(r)));
        anchored.push({ clause: clause.slice(0, 90), hitRate: words.length ? hits.length / words.length : 0, hasEvidenceToken });
      }
      // 严格判据：复合业务规则断言几乎不可能由单次 UI 流程完全覆盖，
      // 仅当所有句子均取得高覆盖证据且存在真实业务动作/DB变化时判 PASS，否则 inconclusive。
      const allCovered = anchored.length > 0
        && anchored.every(a => a.hitRate >= 0.45 && a.hasEvidenceToken)
        && dbDiff.length > 0
        && allMessages.some(m => /成功|通过|完成/.test(m));
      pass = !realError && allCovered;
      inconclusive = !pass && !realError;
      actual = realError
        ? `真实执行中观测到产品异常：${(productErrorMsgs[0] || failedRequests[0] || `后端5xx=${facts?.serverErrors?.length ?? 0} JS错误=${facts?.jsErrors?.length ?? 0}`).slice(0, 260)}；断言原文="${expr.slice(0, 90)}"`
        : `真实交互=${clickedList.length}次[${clickedList.slice(0, 4).join('/')}] 真实请求=${allRequests.length}条 提示=[${allMessages.slice(0, 2).join('|') || '无'}] DB变化=${dbDiff.map(d => `${d.table}:${d.rows}`).join(',') || '无'}；逐句证据覆盖=${anchored.map(a => Math.round(a.hitRate * 100) + '%').join(',')}；断言原文="${expr.slice(0, 90)}"；未能完全确证，按不伪造 PASS 原则判未确证`;
    }
    observations.push({
      name: `${yaml.id}-A${i + 1} ${expr.slice(0, 180)}`, pass, expected: expr,
      actual: actual.slice(0, 600), inconclusive, realError,
    });
  }
  if (!observations.length) {
    observations.push({ name: `${yaml.id}-A1 知识库断言原文缺失`, pass: false, expected: '存在可判定断言', actual: '该 YAML 未声明 assertions，无法判定' });
  }
  return observations;
}

/** 从真实 DB 变化或页面列表文本提取可用于 ticket 的真实单据号 */
export async function findBusinessTicket(ctx, mod, yaml, stepResults, dbDiff) {
  const mark = stepResults.flatMap(s => s.formFilled || []).map(f => f.value).find(v => /^HTAI-/.test(String(v)));
  // HTAI-* 只是 AI 单据标记，不是系统搜索框可查单号；只有 DB 真单号才能进 ticket
  for (const d of dbDiff || []) {
    const t = d.table;
    const r = await ctx.q(`SELECT * FROM ${t} ORDER BY id DESC LIMIT 1`).catch(() => null);
    const row = r?.[0];
    if (!row) continue;
    const code = row.contract_code || row.delivery_no || row.code || row.bill_no || row.invoice_number || row.invoice_no || row.apply_no
      || row.customer_code || row.stock_house_code || row.username || '';
    // 严禁把 `<表名>#<id>` 当作系统可查业务单号（用户 2026-12-29 口径）；无真实业务编码时置空，由套件另给 evidenceRef
    if (code && !/null|^[^_]*#\d+$/i.test(String(code))) return { code: String(code), kind: t, id: row.id ?? null };
  }
  return mark ? { code: '', aiMark: mark, kind: '无业务单据', id: null } : null;
}

export { pageFacts };
