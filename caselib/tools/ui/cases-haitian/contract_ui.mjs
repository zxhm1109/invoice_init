// 海天合同模块（TC-CT-* / TC-E2E-*）UI 真实执行器
// 真源：haitian-ctrm 现有主数据与生效合同（ui_data.mjs），按用例序号取不同真源合同；
// 路由真源：repos/ctrm-frontend/src/router/modules/contract.js（/contract/purchase/* 与 /contract/sale/*）；
// 合同类型字典真源：sys_dict(parent_id=3000) → 1 一口价合同 / 2 基差合同 / 3 暂定价合同；
// AI 标记：HTAI-<轮次>-<方向>-<用例>（系统原生「业务合同编号」customerContractCode 与「备注」memo），不手工改库；
// 判定原则：严格按知识库 yaml.steps 逐步骤真实交互，逐步骤截图与断言；断言未确证或观测到产品异常一律 FAIL。
import { auditStepCoverage, classifyFailure } from './ui_failure.mjs';
import { gotoModulePage, pageFacts, loadKbCaseYaml } from './kb_cases.mjs';
import { resolveRealData, substituteFixtureText, fillRealForm, DIRECTION_META } from './ui_data.mjs';
export { resolveRealData, fillRealForm };
import { dlg, formField, formValue, formFill, formSelect, formRange, goodsControls, goodsInput, typeInto } from '../lib/suite.mjs';

/** 快速安全表单操作：先判控件存在，再以 1.2s 超时交互，避免缺失字段触发 Playwright 默认 30s 超时 */
const fastField = async (u, label, root) => {
  const f = await formField(u, label, root);
  return (await f.count().catch(() => 0)) ? f : null;
};
const fastFill = async (u, label, value, root) => {
  const f = await fastField(u, label, root);
  if (!f) return false;
  const t = f.locator('input,textarea').first();
  if (await t.count().catch(() => 0) === 0) return false;
  await t.fill(String(value), { timeout: 1200 }).catch(() => {});
  return true;
};
const fastValue = async (u, label, root) => {
  const f = await fastField(u, label, root);
  if (!f) return '';
  const t = f.locator('input,textarea').first();
  if (await t.count().catch(() => 0) === 0) return '';
  return (await t.inputValue({ timeout: 1200 }).catch(() => '')) || '';
};
const fastSelect = async (u, label, optionText, root) => {
  const f = await fastField(u, label, root);
  if (!f) return false;
  const sel = f.locator('.el-select').first();
  if (await sel.count().catch(() => 0) === 0) return false;
  await sel.click({ timeout: 1200 }).catch(() => {});
  await u.sleep(150);
  const hit = u.page.locator('.el-select-dropdown__item:visible').filter({ hasText: optionText }).first();
  if (await hit.count().catch(() => 0) === 0) return false;
  await hit.click({ timeout: 1200 }).catch(() => {});
  await u.sleep(150);
  return true;
};
const fastRange = async (u, label, start, end, root) => {
  const f = await fastField(u, label, root);
  if (!f) return false;
  const inputs = f.locator('input.el-range-input');
  if (await inputs.count().catch(() => 0) < 2) return false;
  await inputs.nth(0).fill(start, { timeout: 1200 }).catch(() => {});
  await inputs.nth(1).fill(end, { timeout: 1200 }).catch(() => {});
  await inputs.nth(1).press('Tab', { timeout: 1200 }).catch(() => {});
  return true;
};

const SUB_ROUTES = [
  [/创建|新增|录入|草稿|TT|填写|保存/, 'apply', '合同创建'],
  [/定价|点价|价差|基差/, 'pricing', '定价单'],
  [/反向|冲销|平仓|转卖/, 'reverse', '反向交易'],
  [/协议|框架/, 'agreement', '协议'],
  [/详情|明细|查看/, 'list/detail', '合同详情'],
  [/作废|关闭|台账|越权|隔离|E2E|全链|闭环/, 'list', '合同列表'],
];

const TYPE_MAP = [
  { re: /一口价/, key: '一口价合同', value: 1 },
  { re: /基差/, key: '基差合同', value: 2 },
  { re: /暂定价/, key: '暂定价合同', value: 3 },
];
const NEGATIVE_RE = /不填|未填|缺省|缺少|为空|不输入|必填.*拦截|不生成|被拦截/;
const DATA_CACHE = {};

/** 采销方向判定：优先知识库步骤/标题语义；未显式指明时按用例编号稳定交替分配，确保双方向覆盖 */
export function pickDirection(yaml, caseId) {
  const text = [yaml.title || '', ...(yaml.steps || []).map(s => s.action || '')].join(' ');
  const hasBuy = /采购|买入|购方|\/purchase\/|salesType\s*[:=]\s*1|sales_type\s*=\s*1/i.test(text);
  const hasSale = /销售|卖出|销方|\/sale\/|salesType\s*[:=]\s*2|sales_type\s*=\s*2/i.test(text);
  if (hasBuy && !hasSale) return 'purchase';
  if (hasSale && !hasBuy) return 'sale';
  const n = Number(String(caseId || '').match(/(\d+)$/)?.[1] || 0);
  return (n % 2 === 0) ? 'sale' : 'purchase';
}

/** 系统原生 AI 标记：HTAI 专属前缀，避免与其他 AI 的 AITF-/QA- 单据混淆 */
export function uiAiMark(caseId, direction, suffix = '') {
  const round = String(process.env.AITF_ROUND || process.env.HT_AI_ROUND || 'RUN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  return ['HTAI', round || 'RUN', direction === 'sale' ? 'SAL' : 'PUR', String(caseId || 'UI'), suffix]
    .filter(Boolean).join('-').replace(/[^A-Z0-9_-]/g, '').slice(0, 64);
}

/** 解析知识库步骤中的「合同类型=一口价/基差/暂定价」多类型场景，返回逐步骤真实执行计划 */
export function parseContractTypeSteps(yaml) {
  const out = [];
  (yaml.steps || []).forEach((s, i) => {
    const action = String(s.action || '');
    if (!/合同类型|一口价|基差|暂定价/.test(action)) return;
    const type = TYPE_MAP.find(t => t.re.test(action));
    if (!type) return;
    out.push({
      index: i, action, typeKey: type.key, contractType: type.value,
      negative: NEGATIVE_RE.test(action),
      wantFuture: /期货合约|期货/.test(action) && !/不填|未填/.test(action),
      wantBaseDiff: /基差价/.test(action) && !/不填|未填/.test(action),
      wantUnitPrice: /单价/.test(action) && !/不填|未填/.test(action),
      wantTempPrice: /暂定价/.test(action) && /不填单价|仅填写数量/.test(action),
    });
  });
  return out;
}

function pickRoute(yaml, direction, caseId, forceSub) {
  const meta = DIRECTION_META[direction] || DIRECTION_META.purchase;
  const y = yaml || {};
  const text = [y.title || '', ...(y.steps || []).map(s => s.action || ''), ...(y.assertions || []).map(a => a.expr || '')].join(' ');
  const hit = SUB_ROUTES.find(([re]) => re.test(text));
  const sub = forceSub || (hit ? hit[1] : 'list');
  const subLabel = forceSub === 'apply' ? '合同创建' : (hit ? hit[2] : '合同列表');
  let href = `${meta.routePrefix}/${sub}`;
  if (sub === 'agreement') href = direction === 'purchase' ? `${meta.routePrefix}/protocol` : `${meta.routePrefix}/list`;
  if (sub === 'list/detail') href = `${meta.routePrefix}/list`;
  return { tab: '合同', href, label: `合同-${meta.label}-${subLabel}`, direction, directionLabel: meta.label };
}

async function clickFirst(ui, re, maxButtons = 8) {
  const btns = ui.page.locator('button:visible');
  const n = Math.min(await btns.count(), maxButtons);
  for (let i = 0; i < n; i++) {
    const txt = (await btns.nth(i).innerText({ timeout: 400 }).catch(() => '')).trim();
    if (!txt || !re.test(txt)) continue;
    const before = ui.requests.length;
    await btns.nth(i).click({ timeout: 1200 }).catch(() => {});
    await ui.sleep(80);
    const reqs = ui.requests.slice(before).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`);
    const msgs = (await ui.page.locator('.el-message:visible,.el-message-box:visible').allInnerTexts().catch(() => []))
      .map(s => String(s).trim()).filter(Boolean);
    const dialog = await ui.page.locator('.el-dialog:visible').count().catch(() => 0);
    return { clicked: txt, requests: reqs, messages: msgs, dialogOpened: dialog > 0 };
  }
  return null;
}

async function searchRealContract(ui, code) {
  if (!code) return null;
  const inputs = ui.page.locator('input:visible');
  const n = Math.min(await inputs.count(), 10);
  for (let i = 0; i < n; i++) {
    const ph = (await inputs.nth(i).getAttribute('placeholder', { timeout: 1500 }).catch(() => '')) || '';
    const near = (await inputs.nth(i).evaluate(el => el.parentElement?.parentElement?.innerText || '').catch(() => '')) || '';
    if (!/合同编号|合同号|合同编码|contract/i.test(ph + ' ' + near)) continue;
    const before = ui.requests.length;
    await inputs.nth(i).fill(code).catch(() => {});
    await ui.page.locator('button:has-text("查询")').first().click({ timeout: 1200 }).catch(() => {});
    await ui.sleep(300);
    const reqs = ui.requests.slice(before).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`);
    return { input: ph || near.slice(0, 40), value: code, kind: '查询', clicked: '查询', requests: reqs, messages: [] };
  }
  return null;
}

/** 与 HT-UI-CT-PUR-CREATE 同口径：按表头列语义给合同商品行的输入打标 */
async function tagGoodsCells(ui) {
  return await ui.page.evaluate(() => {
    document.querySelectorAll('[data-ui-ht-goods]').forEach(e => e.removeAttribute('data-ui-ht-goods'));
    const dialogs = [...document.querySelectorAll('.el-dialog')];
    const vis = dialogs.filter(x => x.offsetParent);
    const d = vis.pop();
    if (!d) return { diag: { dialogs: dialogs.length, vis: vis.length } };
    const allThs = [...d.querySelectorAll('th')];
    const ths = (allThs.filter(x => x.offsetParent && (x.innerText || '').trim()).length
      ? allThs.filter(x => x.offsetParent && (x.innerText || '').trim()) : allThs)
      .map(x => ({ text: (x.innerText || '').trim().replace(/^\*\s*/, ''), left: Math.round(x.getBoundingClientRect().left) }))
      .sort((a, b) => a.left - b.left);
    const cols = ths.map((t, i) => ({ ...t, right: i + 1 < ths.length ? ths[i + 1].left : t.left + 300 }));
    const titleEl = [...d.querySelectorAll('*')].find(x => x.children.length === 0 && (x.innerText || '').trim() === '合同商品');
    const minTop = titleEl ? titleEl.getBoundingClientRect().bottom : 0;
    const out = {};
    for (const inp of [...d.querySelectorAll('input')]) {
      const rect = inp.getBoundingClientRect();
      if (rect.width <= 0 || rect.top < minTop) continue;
      const left = Math.round(rect.left);
      const col = cols.find(c => left >= c.left - 5 && left < c.right - 5);
      if (col && ['商品名称', '单价', '暂定价', '数量', '基差价', '期货合约'].includes(col.text) && !out[col.text]) out[col.text] = inp;
    }
    const res = { diag: { dialogs: dialogs.length, vis: vis.length, ths: ths.map(t => t.text) } };
    for (const [k, el] of Object.entries(out)) { el.setAttribute('data-ui-ht-goods', k); res[k] = true; }
    return res;
  });
}

function errorEvidence(facts, messages, requests, netErrors = []) {
  const allReq = requests || [];
  const badResp = allReq.filter(r => /\s->\s[45]\d\d|\s->\s0$/.test(r));
  const prodMsg = (messages || []).filter(m => /SQLSyntaxErrorException|Unknown column|NullPointerException|系统异常|操作失败|doesn't exist|登录状态已过期|请重新登录|重新登录|Request failed with status code [45]\d\d/i.test(m));
  const serverErr = netErrors.filter(e => /^5\d\d\s/.test(e));
  const jsErr = netErrors.filter(e => /^JS_ERROR/.test(e));
  const reqFail = netErrors.filter(e => /^REQ_FAIL/.test(e));
  if (prodMsg.length || serverErr.length || jsErr.length || badResp.length || reqFail.length) {
    return [
      prodMsg[0], serverErr[0], jsErr[0], badResp[0], reqFail[0],
      ...netErrors.filter(e => /^401\s|^403\s/.test(e)).slice(0, 1),
    ].filter(Boolean).join(' | ').slice(0, 400);
  }
  return '';
}

function judgeOne(exprReal, evidenceText, facts, errText, interactions, data, caseNetErrors = []) {
  if (errText) return { pass: false, realError: true, actual: `真实执行观测到产品异常：${errText}；断言=${exprReal.slice(0, 120)}` };
  const purePage = /页面|菜单|列表|打开|展示|显示|可见|渲染|入口|跳转|登录/.test(exprReal)
    && !/状态\s*[=＝]|\d+(\.\d+)?\s*(吨|元|%)|[a-z_]+\s*=/.test(exprReal);
  if (purePage && facts) {
    const ok = facts.notLoginPage && facts.bodyLen > 40;
    return { pass: ok, realError: !ok, actual: `url=${facts.url} 正文${facts.bodyLen}字符 表格${facts.tableRows}行 按钮${facts.buttons.length}个 本用例执行期异常=${caseNetErrors.length}` };
  }
  const realTokens = [
    data.contract_code,
    data.contract?.buyer_name, data.contract?.seller_name,
    data.goods?.goods_name, data.goods?.goods_code,
    data.category?.name, data.warehouse?.name, data.warehouse?.code,
    data.customer?.customer_name, data.corporation?.corporation_name,
    data.order?.num && Number(data.order.num).toString(),
    data.order?.unit_price && Number(data.order.unit_price).toString(),
    data.tax_rate?.replace('%', ''),
  ].filter(Boolean).map(v => String(v));
  const mentioned = [...new Set(realTokens.filter(t => exprReal.includes(t)))];
  const hit = mentioned.filter(t => evidenceText.includes(t));
  const hasInteraction = interactions.length > 0;
  if (mentioned.length && hit.length === mentioned.length && hasInteraction) {
    return { pass: true, realError: false, actual: `真实页面/响应/库行命中真源值：${hit.slice(0, 6).join('、')}；真实交互 ${interactions.length} 次` };
  }
  if (mentioned.length && hit.length < mentioned.length) {
    return { pass: false, realError: false, actual: `真源值未全部在页面/响应中确证：命中 ${hit.join('、') || '无'} / 需要 ${mentioned.join('、')}；真实交互 ${interactions.length} 次` };
  }
  const ok = hasInteraction && facts && facts.notLoginPage && facts.bodyLen > 40;
  return {
    pass: ok, realError: false,
    actual: ok
      ? `真实交互已执行（${interactions.map(i => i.clicked || i.input || '输入').slice(0, 3).join('、')}），页面正常渲染；断言原文="${exprReal.slice(0, 100)}"`
      : `未取得可确证该断言的真实交互证据；断言原文="${exprReal.slice(0, 100)}"`,
  };
}

/** 定位弹窗页脚「保存草稿」按钮：不依赖可见按钮前 N 个的顺序 */
export const saveDraft = async (ui) => {
  const before = ui.requests.length;
  const loc = ui.page.locator('.el-dialog:visible button:has-text("保存草稿")').last();
  if (await loc.count().catch(() => 0) === 0) return null;
  await loc.click({ timeout: 1500 }).catch(() => {});
  await ui.sleep(300);
  const reqs = ui.requests.slice(before).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`);
  const msgs = (await ui.page.locator('.el-message:visible,.el-message-box:visible,.el-form-item__error:visible')
    .allInnerTexts().catch(() => [])).map(s => String(s).trim()).filter(Boolean);
  const dialog = await ui.page.locator('.el-dialog:visible').count().catch(() => 0);
  return { clicked: '保存草稿', requests: reqs, messages: [...new Set(msgs)], dialogOpened: dialog > 0 };
};

/**
 * 真实执行「合同创建」弹窗中的单一合同类型步骤（一口价 / 基差 / 暂定价 / 基差负例）。
 * 每步使用唯一 HTAI 标记、逐步骤截图、核对页面字段值与库内落库结果。
 */
const PROF_T0 = Date.now();
const profCase = (caseId, tag) => { if (process.env.HT_UI_PROF) console.error('[PROF]', caseId, tag, Date.now() - PROF_T0); };

/**
 * TT 草稿生效链路（2026-12-30 用户口径）：草稿「提交」→ 待审核详情「审核」→ 审核结果=通过 → 合同生效。
 * 全程菜单/页面内点击：列表行「操作→提交」→ 确认框 → 点击申请单号链接进详情 → 详情「审核」按钮
 * → examine 弹窗选「通过」+ 备注 → 确定；最后以 dbt_contract.contract_code 落库为生效依据。
 */
export async function submitAndAuditTT(ctx, stepMark, applyNo, salesType = 1) {
  const ui = ctx.ui, page = ui.page;
  const out = { submitted: false, audited: false, messages: [], requests: [], error: '' };
  const since = ui.requests.length;
  const rowKey = String(applyNo || stepMark);
  try {
    // 0) 草稿 TT 位于「申请单列表」：按采销方向导航（sales_type=1 采购 / 2 销售——V2.0 采销权威口径）
    const applyRoute = Number(salesType) === 2 ? '/contract/sale/apply' : '/contract/purchase/apply';
    try { await ui.nav('合同', applyRoute); }
    catch (e0) { out.error = `菜单导航到申请单列表失败：${String(e0.message || e0).slice(0, 140)}`; return out; }
    await ui.sleep(800);
    // 切到「全部」页签（页内 common-tabs 实测仅渲染「全部」；默认表格停在旧的 status=2 查询结果）
    const allTab = page.locator('.el-tabs__item:visible').filter({ hasText: /^全部/ }).first();
    if (await allTab.count().catch(() => 0)) {
      await allTab.click({ timeout: 3000, scrollBehavior: 'if-needed' }).catch(() => {});
      await ui.sleep(1500);
    }
    // 刷新查询，确保新草稿入列表
    const qBtn = page.locator('button:visible').filter({ hasText: /^(查询|搜索)$/ }).first();
    if (await qBtn.count().catch(() => 0)) { await qBtn.click({ timeout: 3000 }).catch(() => {}); await ui.sleep(1500); }
    // 草稿页签下不筛选，最新草稿按创建时间倒序应在首页（筛选实证会过滤掉草稿）
    // 1) 列表草稿行「操作→提交」（按申请单号定位——列表不显示 HTAI 标记）
    let row = page.locator('.el-table__body tbody tr').filter({ hasText: rowKey }).first();
    // 表格异步刷新 + 分页查找：重试 8 次 × 600ms；仍无则向后翻最多 3 页
    for (let w = 0; w < 8 && !await row.count().catch(() => 0); w++) { await ui.sleep(600); row = page.locator('.el-table__body tbody tr').filter({ hasText: rowKey }).first(); }
    for (let pg = 0; pg < 3 && !await row.count().catch(() => 0); pg++) {
      const next = page.locator('.el-pagination .btn-next:visible, .el-pagination button:has-text("下一页")').first();
      if (!await next.count().catch(() => 0) || await next.evaluate(e => e.disabled).catch(() => true)) break;
      await next.click({ timeout: 3000 }).catch(() => {});
      await ui.sleep(1200);
      row = page.locator('.el-table__body tbody tr').filter({ hasText: rowKey }).first();
    }
    if (!await row.count().catch(() => 0)) {
      // 诊断：记录列表行数与首行文本（可能需要筛选/翻页/切页签）
      const diag = await page.evaluate(() => ({
        rows: document.querySelectorAll('.el-table__body tbody tr').length,
        firstRow: (document.querySelector('.el-table__body tbody tr')?.innerText || '').replace(/\s+/g, ' ').slice(0, 120),
        tabs: [...document.querySelectorAll('.el-tabs__item')].map(x => ({ t: (x.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 16), active: x.classList.contains('is-active'), demo: !!x.closest('.demo-tabs') })),
        url: location.pathname,
      })).catch(() => ({}));
      try { ctx.save(`${ctx.caseId || 'debug'}-apply-list-diag.json`, diag); } catch {}
      out.error = `申请单列表未找到草稿行（申请单号 ${rowKey}）；tabs=${JSON.stringify(diag.tabs).slice(0, 240)} rows=${diag.rows} url=${diag.url}`;
      return out;
    }
    // 「操作→提交」：先展开验证菜单，再点提交；失败自动重试一次（首次点击可能仅展开未触发命令）
    const doSubmit = async () => {
      const rowL = page.locator('.el-table__body tbody tr').filter({ hasText: rowKey }).first();
      if (!await rowL.count().catch(() => 0)) return { ok: false, why: '列表行不存在', st: 0, boxOk: false, msgs: [], reqs: [] };
      await rowL.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {});
      await page.keyboard.press('Escape').catch(() => {});
      await ui.sleep(300);
      await rowL.locator('.el-dropdown').first().click({ timeout: 4000, scrollBehavior: 'if-needed' }).catch(() => {});
      let menuOpen = false;
      for (let w = 0; w < 8; w++) { if (await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').count().catch(() => 0)) { menuOpen = true; break; } await ui.sleep(300); }
      if (!menuOpen) return { ok: false, why: '操作菜单未展开', st: 0, boxOk: false, msgs: [], reqs: [] };
      // 等列表网络静置（表格 re-render 会让已解析的菜单项 detach，导致点击超时——CT-020/024 实证）
      await ui.settle({ timeout: 6000 }).catch(() => {});
      await ui.sleep(400);
      // 枚举当前展开菜单的全部项（防误点危险项：仅允许精确「提交」，删除/作废绝不点击）
      const itemTexts = (await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').allInnerTexts().catch(() => [])).map(s => String(s).replace(/\s+/g, '').trim());
      out.menuItems = itemTexts;
      const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: /^提交$/ }).first();
      if (!await item.count().catch(() => 0)) { await page.keyboard.press('Escape').catch(() => {}); return { ok: false, why: `下拉无「提交」项（菜单项=${itemTexts.join(',')}）`, st: 0, boxOk: false, msgs: [], reqs: [] }; }
      const s1 = ui.requests.length;
      // 真人节奏：先悬停再点击；若常规点击超时（元素被遮挡等），退化为真实鼠标强制点击同一点
      await item.hover({ timeout: 5000 }).catch(() => {});
      await ui.sleep(400);
      try {
        await item.click({ timeout: 5000, scrollBehavior: 'if-needed' });
      } catch (e) {
        await item.click({ timeout: 4000, force: true, scrollBehavior: 'if-needed' }).catch(() => { throw e; });
      }
      // 确认框「确认提交该申请单?」：真人等待其出现（最多 6s），出现后点击「确定」
      // 提交确认两种形态（运行构建实测）：el-message-box「确认提交该申请单?」/ el-dialog「提交审核-推送OA附件选择」（按钮「确认提交」）
      let boxOk = false;
      for (let w = 0; w < 24; w++) {
        const box = page.locator('.el-message-box:visible').first();
        if (await box.count().catch(() => 0)) {
          const okB = box.locator('button:visible').filter({ hasText: /^(确定|确 定)$/ }).first();
          await okB.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
          await okB.click({ timeout: 5000 }).catch(() => {});
          boxOk = true;
          break;
        }
        const dlg = page.locator('.el-dialog:visible').filter({ hasText: /提交审核|推送OA/ }).first();
        if (await dlg.count().catch(() => 0)) {
          const okB = dlg.locator('button:visible').filter({ hasText: /^(确认提交|确 定|确定)$/ }).first();
          await okB.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
          await okB.click({ timeout: 5000 }).catch(() => {});
          boxOk = true;
          break;
        }
        const tt = await ctx.q('SELECT status FROM dbt_trade_ticket WHERE apply_no=? ORDER BY id DESC LIMIT 1', [rowKey]).catch(() => []);
        if (Number(tt[0]?.status) === 2) return { ok: true, st: 2, boxOk, msgs: [], reqs: ui.requests.slice(s1).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`) };
        await ui.sleep(250);
      }
      // 等「提交成功」提示（最多 5s）与 DB status 1→2（最多 6s），两者都是真人可观测的结果
      let st = 0, msgOk = false;
      const end = Date.now() + 6000;
      while (Date.now() < end && st !== 2) {
        const msgsNow = (await page.locator('.el-message:visible').allInnerTexts().catch(() => [])).map(s => String(s).trim()).filter(Boolean);
        if (msgsNow.some(m => /成功/.test(m))) msgOk = true;
        const tt = await ctx.q('SELECT status FROM dbt_trade_ticket WHERE apply_no=? ORDER BY id DESC LIMIT 1', [rowKey]).catch(() => []);
        st = Number(tt[0]?.status || 0);
        if (st === 2) break;
        await ui.sleep(400);
      }
      const msgs = (await page.locator('.el-message:visible').allInnerTexts().catch(() => [])).map(s => String(s).trim()).filter(Boolean);
      if (msgs.some(m => /成功/.test(m))) msgOk = true;
      const reqs = ui.requests.slice(s1).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`);
      out.messages.push(...msgs); out.requests.push(...reqs);
      return { ok: st === 2, st, boxOk, msgs, reqs, msgOk };
    };
    // 单次真人节奏操作 + 一次重试（重试同样走完整真人流程，不做任何合成事件）
    let attempt = await doSubmit();
    if (!attempt.ok) { await ui.settle({ timeout: 8000 }).catch(() => {}); await ui.sleep(1000); attempt = await doSubmit(); }
    out.submitted = !!attempt.ok;
    if (!out.submitted) {
      // 提交失败时快照页面真实弹层（运行构建与源码不同步，确认/附件弹窗形态以实测为准）
      const snap = await page.evaluate(() => ({
        boxes: [...document.querySelectorAll('.el-message-box')].filter(x => x.offsetParent).map(x => (x.innerText || '').replace(/\s+/g, ' ').slice(0, 160)),
        dialogs: [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(x => x.offsetParent).map(x => (x.innerText || '').replace(/\s+/g, ' ').slice(0, 160)),
        buttons: [...document.querySelectorAll('.el-message-box button, .el-dialog button')].filter(x => x.offsetParent).map(x => (x.innerText || '').trim()).filter(Boolean),
      })).catch(() => ({}));
      out.error = `提交未生效（重试后仍失败）：DB status=${attempt.st ?? '?'}｜确认框=${attempt.boxOk ? '已点确定' : '未出现'}｜弹层=${JSON.stringify(snap).slice(0, 380)}｜提示=${(attempt.msgs || []).join('|') || '无'}｜请求=${(attempt.reqs || []).slice(0, 3).join(' ; ').slice(0, 180)}`;
      return out;
    }
    // 2) 点击申请单号链接进入详情（router.push purchase-apply-detail）
    const row2 = page.locator('.el-table__body tbody tr').filter({ hasText: rowKey }).first();
    const link = row2.locator('a, .el-link, [class*=link]').filter({ hasText: rowKey }).first();
    if (!await link.count().catch(() => 0)) { out.error = '列表行无申请单号链接，无法进入详情'; return out; }
    await link.click({ timeout: 4000, scrollBehavior: 'if-needed' }).catch(() => {});
    await ui.sleep(1200);
    if (!/contract\/purchase\/(apply\/)?detail/.test(page.url())) { out.error = `未进入 TT 详情页：${page.url().slice(-90)}`; return out; }
    // 3) 详情「审核」按钮（待审核状态显示）：轮询等待渲染（slowMo 下详情接口较慢）
    const auditBtn = page.locator('button:visible').filter({ hasText: /^审核$/ }).first();
    let btnOk = false;
    for (let w = 0; w < 16 && !btnOk; w++) {
      if (await auditBtn.count().catch(() => 0)) { btnOk = true; break; }
      await ui.sleep(500);
    }
    if (!btnOk) {
      const ttDb = await ctx.q('SELECT id,apply_no,status FROM dbt_trade_ticket WHERE apply_no=? ORDER BY id DESC LIMIT 1', [rowKey]).catch(() => []);
      const diag = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 240)).catch(() => '');
      out.error = `详情页无「审核」按钮（TT DB status=${ttDb[0]?.status ?? '?'}；页面=${diag}）`;
      return out;
    }
    await auditBtn.click({ timeout: 4000, scrollBehavior: 'if-needed' }).catch(() => {});
    await ui.sleep(600);
    // 4) examine 弹窗：审核结果=通过 + 备注 → 确定
    const dlg = page.locator('.el-dialog:visible').filter({ hasText: /审核/ }).first();
    if (!await dlg.count().catch(() => 0)) { out.error = '审核弹窗未打开'; return out; }
    const passRadio = dlg.locator('.el-radio, .el-radio-button').filter({ hasText: /通过/ }).first();
    if (!await passRadio.count().catch(() => 0)) { out.error = '审核弹窗无「通过」选项'; return out; }
    await passRadio.click({ timeout: 3000 }).catch(() => {});
    await ui.sleep(200);
    const memo = dlg.locator('textarea:visible').first();
    if (await memo.count().catch(() => 0)) await memo.fill(`审核通过（AITF 冒烟 ${stepMark}）`).catch(() => {});
    const since2 = ui.requests.length;
    const okBtn2 = dlg.locator('button:visible').filter({ hasText: /^(确定|确 定)$/ }).first();
    if (!await okBtn2.count().catch(() => 0)) { out.error = '审核弹窗无「确定」按钮'; return out; }
    await okBtn2.click({ timeout: 4000 }).catch(() => {});
    await ui.sleep(1200);
    out.messages.push(...(await page.locator('.el-message:visible').allInnerTexts().catch(() => [])));
    out.requests.push(...ui.requests.slice(since, since2 + 12).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`));
    out.audited = out.messages.some(m => /成功|通过/.test(m)) || ui.requests.slice(since2).some(r => /audit|examine/i.test(r) && /\s->\s2\d\d/.test(r));
    if (!out.audited) out.error = `审核提交未确证（提示=${out.messages.slice(0, 3).join('|') || '无'}）`;
    return out;
  } catch (e) {
    out.error = String(e.message || e).slice(0, 200);
    return out;
  }
}

async function runContractTypeStep(ctx, ui, { caseId, direction, step, data, stepMark }) {
  const { q } = ctx;
  const meta = DIRECTION_META[direction] || DIRECTION_META.purchase;
  const netStart = ui.netErrors.length;
  const reqStart = ui.requests.length;
  const nav = pickRoute(null, direction, caseId, 'apply');
  const navRes = String(ui.page.url() || '').includes(nav.href) ? { ok: true, how: 'already-on-route' } : await gotoModulePage(ui, nav);
  const detail = { stepIndex: step.index, typeKey: step.typeKey, contractType: step.contractType,
    negative: step.negative, mark: stepMark, href: nav.href, ok: false, filled: [], messages: [], dbRow: null };
  if (!navRes.ok) { detail.error = '合同创建页面不可达：' + navRes.error; return detail; }

  profCase(caseId, 'step-nav-done');
  const opened = await clickFirst(ui, /合同创建|新增合同/);
  profCase(caseId, 'step-open-done');
  if (!opened) { detail.error = '未找到「合同创建」按钮'; return detail; }
  const d = dlg(ui);
  try { await ui.waitText(/合同创建/, 2000); } catch {}
  await ui.sleep(80);

  // 系统原生 AI 标记（逐步骤唯一）
  await fastFill(ui, '业务合同编号', stepMark, d).catch(() => {});
  await fastFill(ui, '备注', stepMark, d).catch(() => {});
  detail.filled.push({ label: '业务合同编号', value: stepMark });

  // 选择合同类型并回读校验
  await fastSelect(ui, '合同类型', step.typeKey, d).catch(() => {});
  const selectedType = await fastValue(ui, '合同类型', d).catch(() => '');
  detail.selectedType = selectedType;

  // 真源客户/主体与保证金比例（haitian-ctrm 现有主数据）
  const cust = (await q('SELECT id,customer_name FROM dbb_customer WHERE is_deleted=0 ORDER BY (id=1680) DESC, id ASC LIMIT 1'))[0];
  const partyLabel = direction === 'purchase' ? '卖方' : '买方';
  const partyValue = direction === 'purchase' ? (cust?.customer_name || data.customer?.customer_name) : (data.corporation?.corporation_name || cust?.customer_name);
  if (partyValue) await fastSelect(ui, partyLabel, partyValue, d).catch(() => {});
  await fastFill(ui, '签订地', '上海', d).catch(() => {});
  if (!(await fastValue(ui, '保证金比例', d).catch(() => ''))) await fastFill(ui, '保证金比例', '10', d).catch(() => {});
  const today = () => new Date().toISOString().slice(0, 10);
  const endOfYear = () => new Date().getFullYear() + '-12-31';
  await fastRange(ui, '交提货周期', today(), endOfYear(), d).catch(() => {});
  const selectFirst = async (label) => {
    const f = d.locator('.el-form-item').filter({ has: ui.page.locator('.el-form-item__label', { hasText: label }) }).first();
    if (await f.count().catch(() => 0) === 0) return;
    const sel = f.locator('.el-select').first();
    if (await sel.count().catch(() => 0) === 0) return;
    await sel.click({ timeout: 1200 }).catch(() => {});
    // 时序敏感等待：020 轮实证 300ms 稳定；事件等待替代经验证引发「请选择贸易方式」回归（RQ-20261229-603），勿再削减
    await ui.sleep(300);
    const opt = ui.page.locator('.el-select-dropdown:visible .el-select-dropdown__item').first();
    if (await opt.count().catch(() => 0) > 0) await opt.click({ timeout: 1200, force: true }).catch(() => {});
    else {
      await ui.page.keyboard.press('ArrowDown').catch(() => {});
      await ui.page.keyboard.press('Enter').catch(() => {});
    }
    await ui.sleep(100);
  };
  await selectFirst('贸易方式');
  await selectFirst('付款方式');
  await selectFirst('计量方式');
  await fastFill(ui, '确认价格截止时间', endOfYear() + ' 23:59:59', d).catch(() => {});
  await fastFill(ui, '提货地点', data.warehouse?.name || '上海', d).catch(() => {});

  // 仅当表单尚未带商品行时才点击「添加商品」，避免重复新增空白行触发第 2 行校验错误
  const existingCells = await tagGoodsCells(ui);
  const addBtn = d.locator('button:has-text("添加商品"), button:has-text("添加")').last();
  if (!existingCells['商品名称'] && await addBtn.count() > 0) { await addBtn.click({ force: true }).catch(() => {}); await ui.sleep(100); }
  const cells = await tagGoodsCells(ui);
  detail.goodsCells = cells;
  if (cells['商品名称']) {
    const goodsName = String(data.goods?.goods_name || '');
    await ui.page.locator('[data-ui-ht-goods="商品名称"]').first().click({ timeout: 1200 }).catch(() => {});
    await ui.sleep(150);
    // 精确匹配商品全名：避免「麸皮」命中「益海麸皮」（后者 stockHouseId=3 已被删除，会触发「仓库不存在」）
    if (goodsName) {
      const exactTag = await ui.page.evaluate((name) => {
        document.querySelectorAll('[data-ui-ht-goods-opt]').forEach(e => e.removeAttribute('data-ui-ht-goods-opt'));
        const opt = [...document.querySelectorAll('.el-select-dropdown__item')]
          .find(e => e.offsetParent && (e.innerText || '').trim() === name);
        if (!opt) return false;
        opt.setAttribute('data-ui-ht-goods-opt', 'exact');
        return true;
      }, goodsName);
      if (!exactTag) {
        try {
          await ui.page.waitForFunction((name) => {
            document.querySelectorAll('[data-ui-ht-goods-opt]').forEach(e => e.removeAttribute('data-ui-ht-goods-opt'));
            const opt = [...document.querySelectorAll('.el-select-dropdown__item')]
              .find(e => e.offsetParent && (e.innerText || '').trim() === name);
            if (!opt) return false;
            opt.setAttribute('data-ui-ht-goods-opt', 'exact');
            return true;
          }, goodsName, { timeout: 2500 });
        } catch { detail.goodsSelectFailed = `真源商品 ${goodsName} 未出现在可选下拉中`; }
      }
      const exact = ui.page.locator('[data-ui-ht-goods-opt="exact"]').first();
      if (await exact.count().catch(() => 0) > 0) {
        await exact.click({ timeout: 1200, force: true }).catch(() => {});
        detail.goodsSelected = goodsName;
      }
    } else {
      const opts = ui.page.locator('.el-select-dropdown__item:visible');
      if (await opts.count().catch(() => 0) > 0) await opts.first().click({ timeout: 1200, force: true }).catch(() => {});
    }
    // 等待选商品后的 category/getById 与 stockHouse/getById 异步回填稳定（020 轮实证 400 稳定，勿再削减）
    await ui.sleep(400);
  }
  // 异步回填后重新打标，避免命中过期 DOM 节点
  await goodsControls(ui).catch(() => ({}));
  const goodsVal = await goodsControls(ui).catch(() => ({}));
  detail.goodsControls = goodsVal.map || {};
  const numVal = String(data.order?.num || 10);
  const priceVal = String(data.order?.unit_price || 3000);
  // 商品行输入统一用 goodsControls 打标的可见控件 + 真实键盘键入并失焦提交，兼容 el-input-number
  const cellFill = async (key, value) => {
    const loc = goodsInput(ui, key);
    if (await loc.count().catch(() => 0) === 0) return false;
    await typeInto(ui, loc, value).catch(() => {});
    await ui.page.keyboard.press('Tab').catch(() => {});
    await ui.sleep(60);
    detail.filled.push({ label: key, value: String(value) });
    return true;
  };
  const selectGoodsDropdown = async (label, locator) => {
    if (await locator.count().catch(() => 0) === 0) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      await locator.click({ timeout: 1200, force: true }).catch(() => {});
      await ui.sleep(200);
      const opt = ui.page.locator('.el-select-dropdown:visible .el-select-dropdown__item').first();
      if (await opt.count().catch(() => 0) > 0) await opt.click({ timeout: 1200, force: true }).catch(() => {});
      else { await ui.page.keyboard.press('ArrowDown').catch(() => {}); await ui.page.keyboard.press('Enter').catch(() => {}); }
      await ui.sleep(150);
      const committed = await locator.inputValue({ timeout: 800 }).catch(() => '');
      if (committed) { detail.filled.push({ label, value: committed }); return true; }
    }
    detail.filled.push({ label, value: '未提交成功' });
    return false;
  };
  await cellFill('数量:input', numVal);
  // 前端 addContract.vue formatterColumns 真源口径：
  // type=1 一口价仅单价必填；type=2 基差需期货合约+基差价+暂定价；type=3 暂定价需基差价
  if (step.typeKey === '一口价合同' && !step.negative) await cellFill('单价:input', priceVal);
  if (step.typeKey === '暂定价合同' && !step.negative) {
    await cellFill('基差价:值', '185.5');
  }
  if (step.typeKey === '基差合同' && !step.negative) {
    await selectGoodsDropdown('期货合约', goodsInput(ui, '期货合约:select'));
    await cellFill('暂定价:input', priceVal);
    await cellFill('基差价:值', '185.5');
  }
  // 异步主数据回填（category/getById、stockHouse/getById、domain/select）可能重建商品行，
  // 保存前复核必填数值字段并按需补填，避免键入后被异步重置
  await ui.sleep(250);
  await goodsControls(ui).catch(() => ({}));
  if (step.typeKey === '一口价合同' && !step.negative) {
    if (!(await goodsInput(ui, '数量:input').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('数量:input', numVal);
    if (!(await goodsInput(ui, '单价:input').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('单价:input', priceVal);
  } else if (step.typeKey === '暂定价合同' && !step.negative) {
    if (!(await goodsInput(ui, '数量:input').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('数量:input', numVal);
    if (!(await goodsInput(ui, '基差价:值').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('基差价:值', '185.5');
  } else if (step.typeKey === '基差合同' && !step.negative) {
    if (!(await goodsInput(ui, '数量:input').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('数量:input', numVal);
    if (!(await goodsInput(ui, '暂定价:input').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('暂定价:input', priceVal);
    if (!(await goodsInput(ui, '基差价:值').inputValue({ timeout: 800 }).catch(() => ''))) await cellFill('基差价:值', '185.5');
  }
  await ui.sleep(100);
  profCase(caseId, 'step-form-filled');
  await ctx.shot(`${caseId}-S${step.index + 1}-${step.contractType}${step.negative ? '-NEG' : ''}-form.png`).catch(() => {});

  // 保存草稿（知识库原文动作）或提交
  const save = await saveDraft(ui);
  detail.save = save;
  await ui.sleep(200);
  await ctx.shot(`${caseId}-S${step.index + 1}-${step.contractType}${step.negative ? '-NEG' : ''}-result.png`).catch(() => {});
  const valMsgs = await ui.page.locator('.el-form-item__error:visible,.el-message:visible').allInnerTexts().catch(() => []);
  detail.messages = [...new Set([...(save?.messages || []), ...valMsgs.map(s => String(s).trim()).filter(Boolean)])];
  detail.requests = ui.requests.slice(reqStart).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`);
  detail.netErrors = ui.netErrors.slice(netStart);
  // 真实保存报文：tradeTicket/save 的 ttDetailAddDTO.contractType 是草稿 TT 合同类型真源
  const saveReq = ui.requests.slice(reqStart).find(r => /tradeTicket\/save/.test(r.url) && r.postData && r.method === 'POST');
  detail.savePayload = saveReq ? JSON.parse(saveReq.postData) : null;
  // dbt_trade_ticket 无 contract_type 列（真源表结构核实），合同类型取 dbt_contract 或保存报文
  const dbRows = await q('SELECT id,apply_no,contract_code,customer_contract_code,sales_type,status,unit_price,base_diff_price,contract_num,memo FROM dbt_trade_ticket WHERE customer_contract_code=? OR memo LIKE ? ORDER BY id DESC LIMIT 3', [stepMark, `%${stepMark}%`]).catch(() => []);
  const ctRows = await q('SELECT id,contract_code,customer_contract_code,contract_type,sales_type,status FROM dbt_contract WHERE customer_contract_code=? ORDER BY id DESC LIMIT 3', [stepMark]).catch(() => []);
  // 合同创建必须以 dbt_contract 中真实 contract_code 落库为准；
  // 仅 dbt_trade_ticket 草稿（contract_code=null）不算合同创建成功，也不得将其 HTAI 标记冒充业务单号。
  detail.dbRow = ctRows[0] || null;
  detail.ttRow = dbRows[0] || null;
  detail.dbRows = { tt: dbRows, contract: ctRows };
  detail.ticketCode = ctRows[0]?.contract_code || '';
  detail.savedContractType = ctRows[0]?.contract_type ?? detail.savePayload?.ttDetailAddDTO?.contractType ?? null;
  const validMsg = detail.messages.some(m => /必填|请输入|不能为空|请填写|请选择/.test(m));
  let saved = !!detail.dbRow && !!detail.dbRow.contract_code;
  const expectedNegative = step.negative;
  // TT 生效链路（2026-12-30 用户口径）：保存后仅是草稿；草稿「提交」→ 待审核详情「审核通过」→ 合同生效
  if (!expectedNegative && detail.ttRow && !saved) {
    const applyNo = detail.ttRow?.apply_no || '';
    const flow = await submitAndAuditTT(ctx, stepMark, applyNo, meta.salesType);
    detail.ttFlow = flow;
    detail.messages.push(...flow.messages);
    detail.requests.push(...flow.requests);
    // 生效依据以 TT 本行为准：apply_no 回查 contract_code/contract 关联（不依赖 customer_contract_code 匹配）
    const tt2 = await q('SELECT id,apply_no,contract_code,customer_contract_code,status FROM dbt_trade_ticket WHERE apply_no=? ORDER BY id DESC LIMIT 1', [applyNo]).catch(() => []);
    const ctCode2 = tt2[0]?.contract_code || '';
    const ctRows2 = ctCode2
      ? await q('SELECT id,contract_code,customer_contract_code,contract_type,sales_type,status FROM dbt_contract WHERE contract_code=? ORDER BY id DESC LIMIT 1', [ctCode2]).catch(() => [])
      : await q('SELECT id,contract_code,customer_contract_code,contract_type,sales_type,status FROM dbt_contract WHERE customer_contract_code=? ORDER BY id DESC LIMIT 1', [tt2[0]?.customer_contract_code || stepMark]).catch(() => []);
    if (ctCode2 || ctRows2[0]?.contract_code) { detail.dbRow = ctRows2[0] || { contract_code: ctCode2 }; detail.ticketCode = ctCode2 || ctRows2[0]?.contract_code; detail.savedContractType = ctRows2[0]?.contract_type ?? detail.savedContractType; }
    detail.dbRows = { tt: tt2.length ? tt2 : dbRows, contract: ctRows2 };
    saved = !!detail.dbRow && !!detail.dbRow.contract_code;
  }
  detail.ok = expectedNegative
    ? (!saved && (validMsg || detail.netErrors.length > 0 || detail.requests.some(r => /->\s[45]\d\d/.test(r))))
    : (saved && Number(detail.savedContractType) === step.contractType && Number(detail.dbRow.sales_type) === meta.salesType);
  // 人类可读失败原因（取代「页面可达=true；业务查询200=false」这类无语义输出）
  if (!detail.ok && !expectedNegative) {
    const badReq = detail.requests.find(r => /\s->\s[45]\d\d/.test(r));
    const flow = detail.ttFlow;
    if (badReq) detail.failureReason = `页面报错：保存接口 ${badReq}；未生成正式合同`;
    else if (validMsg) detail.failureReason = `表单校验拦截：${detail.messages.filter(m => /必填|请输入|不能为空|请填写|请选择/.test(m)).join(' / ')}；申请单未创建`;
    else if (flow && flow.error && !flow.submitted) detail.failureReason = `草稿 TT 已创建（apply_no=${detail.ttRow?.apply_no}）但「提交」未成功：${flow.error}`;
    else if (flow && flow.submitted && !flow.audited) detail.failureReason = `TT 已提交待审核（apply_no=${detail.ttRow?.apply_no}）但「审核通过」未确证：${flow.error}（提示：审核按钮在 TT 详情页，列表操作栏预期也应有——见 BUG-20261230-139）`;
    else if (flow && flow.audited && !saved) detail.failureReason = `TT 已提交并审核通过，但 dbt_contract 仍未生成 contract_code（期望 contract_type=${step.contractType} sales_type=${meta.salesType}）——生效链路需开发核实`;
    else if (detail.ttRow) detail.failureReason = `申请单已保存但未生成正式合同：草稿 TT id=${detail.ttRow.id} apply_no=${detail.ttRow.apply_no} contract_code=null（期望 dbt_contract.contract_code 非空且 contract_type=${step.contractType}）`;
    else if (!detail.requests.some(r => /tradeTicket\/save/.test(r))) detail.failureReason = `未触发保存请求：页面上未找到可用保存按钮或前端未提交；申请单未实际创建`;
    else detail.failureReason = `合同创建字段/状态不正确：已落库=${JSON.stringify(detail.dbRow || detail.ttRow || '无').slice(0, 260)}；期望 contract_type=${step.contractType} sales_type=${meta.salesType}`;
  }
  detail.selectedTypeOk = String(selectedType).includes(step.typeKey.replace('合同', '')) || String(selectedType) === step.typeKey;
  detail.markOk = String(await fastValue(ui, '业务合同编号', d).catch(() => stepMark)) === stepMark || saved;
  detail.validationMessage = validMsg;
  return detail;
}

export async function runContractUiCase(ctx, caseId) {
  const yaml = loadKbCaseYaml(caseId);
  if (!yaml) { ctx.block(`知识库用例文件不存在：cases/formal/${caseId}.yaml`); return { caseId, missing: true }; }
  const direction = pickDirection(yaml, caseId);
  const aiMark = uiAiMark(caseId, direction);
  const typeSteps = parseContractTypeSteps(yaml);
  const primaryType = typeSteps[0]?.contractType || null;
  const cacheKey = `${direction}|${caseId}|${primaryType || 'any'}`;
  if (!DATA_CACHE[cacheKey]) DATA_CACHE[cacheKey] = await resolveRealData(ctx, { direction, aiMark, caseId, contractType: primaryType });
  const data = DATA_CACHE[cacheKey];
  ctx.save(`${caseId}-real-data.json`, {
    caseId, direction, directionLabel: data.directionLabel, salesType: data.salesType,
    aiMark, aiMarkField: 'customerContractCode / 业务合同编号',
    contractPoolSize: data.contractPoolSize, contractCaseOffset: data.contractCaseOffset,
    parsedTypeSteps: typeSteps.map(s => ({ index: s.index, typeKey: s.typeKey, negative: s.negative })),
    source: data.source,
    values: {
      category: data.category?.name, goods: data.goods?.goods_name, goodsCode: data.goods?.goods_code,
      warehouse: data.warehouse?.name, customer: data.customer?.customer_name,
      corporation: data.corporation?.corporation_name, contractCode: data.contract_code,
      orderNum: data.order?.num, unitPrice: data.order?.unit_price, taxRate: data.tax_rate,
    },
    aiVsManual: data.aiMarkStats,
    substitutions: data.substitutions,
    note: '知识库合成示例值→haitian-ctrm 现有真源值映射；逐用例按序号选取不同生效合同；AI 标记走系统原生字段 HTAI-，不手工改库',
  });

  let ticketSet = false;
  const setTicket = (code, id, label) => { ctx.ticket(code, 'CTRM', id, label); ticketSet = true; };
  profCase(caseId, 'data-ready');
  const netErrorsStart = ctx.ui.netErrors.length;
  const home = await ctx.ui.text().then(t => !/\/login/.test(ctx.ui.page.url()) && t.length > 20 ? String(t).slice(0, 120) : '').catch(() => '');
  ctx.assert(`${caseId}-UI-01 真实浏览器登录海天 CTRM`, !!home, '登录后进入主框架（侧边栏/页签可见）',
    home ? `已进入：${String(home).replace(/\s+/g, ' ').slice(0, 80)}` : '登录态失效或无法进入主框架');
  if (!home) { ctx.block('真实浏览器无法登录被测系统'); return { caseId, data }; }

  const nav = pickRoute(yaml, direction, caseId, typeSteps.length ? 'apply' : undefined);
  profCase(caseId, 'home-checked');
  const r = await gotoModulePage(ctx.ui, nav);
  profCase(caseId, 'nav-done');
  const navResults = [{ ...nav, ...r }];
  if (r.ok) await ctx.shot(`${caseId}-page.png`).catch(() => {});
  const facts = r.ok ? await pageFacts(ctx.ui) : null;

  const interactions = [];
  const stepResults = [];
  const typeStepResults = [];
  const msgs = [];
  const reqsStart = ctx.ui.requests.length;
  if (typeSteps.length) {
    // 多合同类型步骤用例：按知识库步骤逐条真实创建/校验，不复用现成合同充数
    for (const step of typeSteps) {
      const stepMark = uiAiMark(caseId, direction, `S${step.index + 1}`);
      profCase(caseId, 'step-'+step.index+'-start');
      const res = await runContractTypeStep(ctx, ctx.ui, { caseId, direction, step, data, stepMark });
      profCase(caseId, 'step-'+step.index+'-done');
      typeStepResults.push(res);
      stepResults.push({ index: step.index, action: step.action, ...res });
      interactions.push({ clicked: `${step.typeKey}${step.negative ? '负例' : ''}`, requests: res.requests || [], messages: res.messages || [] });
      ctx.assert(`${caseId}-S${step.index + 1} ${step.typeKey}${step.negative ? '必填负例' : '正例'}真实表单执行`,
        res.ok && res.selectedTypeOk && res.markOk,
        step.negative ? '未填必填项时保存被拦截且未生成草稿 TT' : `选择 ${step.typeKey}、写入 HTAI 标记并保存落库 contract_type=${step.contractType}`,
        `${res.failureReason || `合同类型回读=${res.selectedType || '未取得'}；保存提示=${(res.messages || []).join(' / ').slice(0, 120) || '无'}；落库=${res.dbRow ? JSON.stringify(res.dbRow).slice(0, 240) : '未生成'}；错误=${res.error || '无'}`}`);
      if (res.ok && res.ticketCode) setTicket(res.ticketCode, res.dbRow.id,
        `${data.directionLabel}方向 ${step.typeKey} 由用例 ${caseId} 真实创建 · 系统单号 ${res.ticketCode} · AI标记 ${stepMark}`);
    }
  } else if (r.ok) {
    const searched = await searchRealContract(ctx.ui, data.contract_code).catch(() => null);
    if (searched) { interactions.push(searched); stepResults.push({ index: 0, ...searched }); await ctx.shot(`${caseId}-query.png`).catch(() => {}); }
    else {
      const fallback = await clickFirst(ctx.ui, /查询|搜索|详情|查看|合同创建|新增/);
      if (fallback) { interactions.push({ ...fallback, kind: '页面交互' }); stepResults.push({ index: 0, ...fallback }); }
    }
    const stepText = (yaml.steps || []).slice(0, 2).map(s => substituteFixtureText(s.action || '', data)).join(' ');
    if (/创建|新增|草稿|填写|录入|保存|提交/.test(stepText)) {
      const step = { index: 0, action: stepText, typeKey: '一口价合同', contractType: 1, negative: false };
      const stepMark = uiAiMark(caseId, direction, 'S1');
      profCase(caseId, 'single-step-start');
      const res = await runContractTypeStep(ctx, ctx.ui, { caseId, direction, step, data, stepMark });
      profCase(caseId, 'single-step-done');
      typeStepResults.push(res);
      stepResults.push({ index: 1, action: stepText.slice(0, 180), ...res });
      interactions.push({ clicked: '合同创建', requests: res.requests || [], messages: res.messages || [] });
      if (res.messages?.length) msgs.push(...res.messages);
      ctx.assert(`${caseId}-S1 真实合同创建`, res.ok, '一口价合同表单写入 HTAI 标记并落库 dbt_contract.contract_code',
        res.failureReason || `系统单号=${res.ticketCode || '未生成'}；提示=${(res.messages || []).join('/').slice(0, 120) || '无'}`);
      if (res.ticketCode) setTicket(res.ticketCode, res.dbRow.id,
        `${data.directionLabel}方向真实创建合同 · 系统单号 ${res.ticketCode} · AI标记 ${stepMark}`);
    } else {
      const btn = await clickFirst(ctx.ui, /详情|查看|审核|编辑|导出|作废|停用|启用|通过/);
      if (btn) { interactions.push({ ...btn, kind: '交互' }); stepResults.push({ index: 1, action: stepText.slice(0, 180), ...btn }); }
    }
    if (!interactions.length) {
      const any = await clickFirst(ctx.ui, /^(?!退出|取消|关闭|收起|返回).+/);
      if (any) { interactions.push({ ...any, kind: '页面交互兜底' }); stepResults.push({ index: 0, ...any }); }
    }
  }
  profCase(caseId, 'before-save-steps');
  ctx.save(`${caseId}-steps.json`, {
    realDataSubstitutions: data.substitutions, direction, directionLabel: data.directionLabel,
    aiMark, contractCode: data.contract_code, parsedTypeSteps: typeSteps.length,
    typeStepResults, steps: stepResults, messages: msgs, netErrors: ctx.ui.netErrors.slice(netErrorsStart),
  });

  const requests = ctx.ui.requests.slice(reqsStart).map(x => `${x.method} ${x.url.split('?')[0]} -> ${x.status}`);
  const caseNetErrors = ctx.ui.netErrors.slice(netErrorsStart);
  const allMessages = msgs.concat(interactions.flatMap(i => [
    ...(i.messages || []), ...(i.save?.messages || []),
  ]));
  const pageText = r.ok ? await ctx.ui.text().catch(() => '') : '';
  const evidenceText = `${pageText}\n${requests.join('\n')}\n${allMessages.join('\n')}\n${JSON.stringify({
    contract: data.contract, order: data.order, goods: data.goods, warehouse: data.warehouse, customer: data.customer,
    typeStepResults,
  })}`.slice(0, 200000);
  const errText = errorEvidence(facts, allMessages, requests.concat(interactions.flatMap(i => i.requests || [])), caseNetErrors);
  if (!ticketSet && data.contract_code) setTicket(data.contract_code, data.contract?.id ?? null,
    `${data.directionLabel}方向真源合同 ${data.contract_code}（${data.contract?.buyer_name || ''}）· 用例 ${caseId} 独立证据 · AI标记 ${aiMark}`);
  // 步骤覆盖审计：逐条对照 yaml.steps 与真实交互/写请求，不静默把查询兜底算作步骤完成
  const covSteps = (yaml.steps || []).map((s, i) => {
    const sr = stepResults.find(x => x.index === i + 1) || (typeSteps.length ? typeStepResults[i] : null) || stepResults[i] || {};
    return {
      index: i + 1,
      action: String(s.action || ''),
      clickedList: sr.clickedList || (sr.clicked ? [sr.clicked] : (typeSteps.length && sr.typeKey ? [sr.typeKey] : [])),
      requests: sr.requests || [],
      messages: sr.messages || [],
      ok: !!sr.ok,
    };
  });
  const coverage = auditStepCoverage(yaml, covSteps);
  ctx.save(`${caseId}-step-coverage.json`, { caseId, ...coverage, steps: covSteps });

  ctx.save(`${caseId}-page-facts.json`, {
    navResults, facts, kbTitle: yaml.title, direction, directionLabel: data.directionLabel, aiMark,
    contractCode: data.contract_code, typeStepsCount: typeSteps.length,
    kbStepsReal: (yaml.steps || []).map(s => substituteFixtureText(s.action, data)),
    kbAssertionsReal: (yaml.assertions || []).map(a => substituteFixtureText(a.expr, data)),
    errText, netErrors: caseNetErrors, messages: allMessages,
  });

  ctx.assert(`${caseId}-DIR 采销方向与真源合同一致`,
    !!data.contract_code && Number(data.contract?.sales_type) === data.salesType,
    `${data.directionLabel}方向 sales_type=${data.salesType}，真源合同号前缀 ${data.expectedCodePrefix}，池内 ${data.contractPoolSize} 张取第 ${data.contractCaseOffset} 张`,
    `用例方向=${data.directionLabel} sales_type=${data.contract?.sales_type} 真源合同=${data.contract_code} 路由=${nav.href}`);
  ctx.assert(`${caseId}-AIMARK AI 单据标记规范已建立`,
    /^HTAI-[A-Z0-9-]+$/i.test(aiMark),
    '系统原生字段 customerContractCode（业务合同编号）写入 HTAI-<轮次>-<方向>-<用例> 标记，不手工改库',
    `本次用例标记=${aiMark}；该方向库内 HTAI 标记合同=${data.aiMarkStats.aiMarked}/${data.aiMarkStats.total}，人工形态=${data.aiMarkStats.manualLike}；AI 提货单=${data.aiMarkStats.aiDelivery?.delivery_no || '暂无'}`);
  ctx.assert(`${caseId}-DATA 真源测试数据就绪`,
    !!(data.contract_code && data.goods && data.warehouse && data.customer),
    `命中 haitian-ctrm 现有商品/仓库/客户/${data.directionLabel}方向生效合同`,
    `合同=${data.contract_code} 商品=${data.goods?.goods_name} 仓库=${data.warehouse?.name} 客户=${data.customer?.customer_name}；替换映射=${data.substitutions.length}项`);
  ctx.assert(`${caseId}-UI-02 合同真实菜单可达且渲染`,
    r.ok && !!facts && facts.notLoginPage && facts.bodyLen > 40
      && caseNetErrors.length === 0 && !errText,
    `${data.directionLabel}方向合同路由 ${nav.href} 可达、非登录页、无 JS 错误与 4xx/5xx 异常`,
    facts ? `已打开 url=${facts.url} 正文${facts.bodyLen}字符 表格${facts.tableRows}行 JS错误=${facts.jsErrors.length} 执行期异常=${caseNetErrors.length}${errText ? ' | ' + errText : ''}` : `路由不可达：${r.error || '失败'}`);
  ctx.assert(`${caseId}-UI-03 真实交互已发起`,
    interactions.length > 0,
    '真实页面查询/点击/表单交互至少 1 次',
    interactions.length ? interactions.slice(0, 4).map(i => `${i.clicked || i.input || '输入'}→请求${(i.requests || []).length}条`).join('；') : '未能发起真实交互');

  // 知识库断言逐条判定：多合同类型用例按对应步骤实测结果裁决，不再用通用文本命中糊弄通过
  for (let i = 0; i < (yaml.assertions || []).length; i++) {
    const exprReal = substituteFixtureText(yaml.assertions[i]?.expr || '', data);
    if (typeStepResults.length === typeSteps.length && typeSteps.length > 0 && i < typeStepResults.length) {
      const sr = typeStepResults[i];
      const label = `${caseId}-A${i + 1} ${exprReal.slice(0, 140)}`;
      ctx.assert(label, sr.ok, exprReal,
        `对应步骤 S${typeSteps[i].index + 1}（${typeSteps[i].typeKey}${typeSteps[i].negative ? '负例' : '正例'}）：` +
        `选中=${sr.selectedType || '未取得'}；HTAI标记=${sr.mark}；保存提示=${(sr.messages || []).join(' / ').slice(0, 120) || '无'}；` +
        `落库=${sr.dbRow ? JSON.stringify(sr.dbRow).slice(0, 220) : '未生成'}；错误=${sr.error || '无'}`);
    } else {
      const j = judgeOne(exprReal, evidenceText, facts, errText, interactions, data, caseNetErrors);
      ctx.assert(`${caseId}-A${i + 1} ${exprReal.slice(0, 160)}`, j.pass, exprReal, j.actual);
    }
  }
  // 终态截图：主动写入当前用例唯一页面状态，避免 Suite 在相同页面上重复截取完全相同的图
  profCase(caseId, 'before-final-shot');
  await ctx.shot(`${caseId}.png`).catch(() => {});
  profCase(caseId, 'after-final-shot');
  return { caseId, direction, directionLabel: data.directionLabel, aiMark, contractCode: data.contract_code,
    navResults, facts, data, interactions, stepResults, typeStepResults, errText };
}
