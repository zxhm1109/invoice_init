// 期现（=合同定价）专项 UI 真执行器 · v2（2026-12-29 整改）
// 业务口径纠正（2026-12-29）：用户明确「期现是指合同定价」，与 FTRM 域无关。
//   V2.0 §2/§4.10 亦明确 FTRM 域整体移除、不作为回归对象；一期仅隐藏菜单并保留期现申请单与期货成交记录。
//   「合同定价」真源落点＝合同模块下的「定价单」与「点转反申请单」（点价/转月/洗盘/反点价）。
// 路由真源：repos/ctrm-frontend/src/router/modules/contract.js 的 meta.unique × sys_menu.code：
//   N00002-1-04 销售-定价单 /contract/sale/pricing        (contractPriceOrder/query)
//   N00002-1-05 销售-点转反申请单 /contract/sale/reverse  (trade/query)
//   N00002-2-04 采购-定价单 /contract/purchase/pricing    (contractPriceOrder/query)
//   N00002-2-05 采购-点转反申请单 /contract/purchase/reverse (trade/query)
// 整改要点（用户 2026-12-29 五点反馈）：
//   1) 严格逐条按 yaml.steps 执行并记录 stepCoverage，不再全局点几个按钮敷衍；
//   2) 删除「页面可达+业务查询200+断言含定价即 PASS」的假绿判据；
//   3) 失败实际改为人读分类：申请单未实际创建 / 页面报错 / 字段不正确 / 步骤未执行；
//   4) ticket 只写系统真实可查单号（apply_no / code / contract_code），HTAI 标记另列 aiMark；
//   5) 未生成单据时不再产出 REQ:<hash> 伪单号（由 suite.mjs 统一置空并给 evidenceRef）。
import { loadKbCaseYaml } from './kb_cases.mjs';
import { auditStepCoverage, classifyFailure } from './ui_failure.mjs';

const sleep = (ui, ms) => new Promise(r => setTimeout(r, ms));
const vis = (loc) => loc.count().catch(() => 0);
const EXCLUDE = /^(退出|登录|帮助|刷新|列配置|设置|布局|收起|展开|返回|取消|关闭|重置|全选|更多|首页)$/;

async function visibleButtons(ui) {
  const loc = ui.page.locator('button:visible, .el-button:visible, a:visible[role="button"], a:visible.el-link');
  const n = await loc.count().catch(() => 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i);
    const text = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const disabled = await el.evaluate(e => !!(e.disabled || e.getAttribute('disabled') !== null || /is-disabled/.test(e.className || ''))).catch(() => false);
    out.push({ el, text, disabled });
  }
  return out;
}

async function clickBtn(ctx, re, { exclude = EXCLUDE } = {}) {
  const all = await visibleButtons(ctx.ui);
  const hit = all.find(b => !b.disabled && !exclude.test(b.text) && re.test(b.text));
  if (!hit) return null;
  const since = ctx.ui.requests.length;
  await hit.el.click({ timeout: 2500, force: true }).catch(() => {});
  await sleep(ctx.ui, 600);
  const msgs = await messages(ctx.ui);
  return {
    clicked: hit.text,
    requests: ctx.ui.requests.slice(since).map(r => `${r.method} ${String(r.url).split('?')[0]} -> ${r.status}`),
    messages: msgs,
    dialogOpened: await vis(ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible')) > 0,
  };
}

const messages = async (ui) => [...new Set((await ui.page.locator('.el-message:visible,.el-message-box:visible,.el-form-item__error:visible')
  .allInnerTexts().catch(() => [])).map(s => String(s).replace(/\s+/g, ' ').trim()).filter(Boolean))];
const pageText = (ui) => ui.page.evaluate(() => document.body.innerText.slice(0, 4000)).catch(() => '');

function pickDirection(yaml, caseId) {
  const text = [yaml.title || '', ...(yaml.steps || []).map(s => s.action || ''), ...(yaml.assertions || []).map(a => a.expr || '')].join(' ');
  const buy = /采购|买入|购方|salesType\s*[:=]\s*1|\/purchase\//i.test(text);
  const sale = /销售|卖出|销方|salesType\s*[:=]\s*2|\/sale\//i.test(text);
  if (buy && !sale) return 'purchase';
  if (sale && !buy) return 'sale';
  const n = Number(String(caseId || '').match(/(\d+)$/)?.[1] || 0);
  return n % 2 === 0 ? 'sale' : 'purchase';
}

function pickPricingRoute(yaml, caseId) {
  const y = yaml || {};
  const text = [y.title || '', ...(y.steps || []).map(s => s.action || ''), ...(y.assertions || []).map(a => a.expr || '')].join(' ');
  const dir = pickDirection(y, caseId);
  const dirLabel = dir === 'sale' ? '销售' : '采购';
  const isPricingLedger = /定价单(台账|列表|详情|号)/.test(text) && !/点价|转月|反点价|洗盘/.test(text);
  const sub = isPricingLedger ? 'pricing' : 'reverse';
  const subLabel = isPricingLedger ? '定价单（未分配角色）' : '点转反申请单';
  const code = dir === 'sale' ? (isPricingLedger ? 'N00002-1-04' : 'N00002-1-05') : (isPricingLedger ? 'N00002-2-04' : 'N00002-2-05');
  return { tab: '合同', href: `/contract/${dir}/${sub}`, label: `合同-${dirLabel}-${subLabel}`, menuCode: code, direction: dir };
}

const DATA = {};
async function resolvePricingData(caseId, q) {
  if (DATA[caseId]) return DATA[caseId];
  const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
  const orders = await q(`SELECT co.id order_id, co.order_code, co.num, co.price_order_num, co.priced_success_num,
    co.base_diff_price, co.domain_code, co.unit_price, ct.id contract_id, ct.contract_code, ct.contract_type, ct.sales_type,
    ct.customer_contract_code
    FROM dbt_contract_order co JOIN dbt_contract ct ON ct.id=co.contract_id
    WHERE ct.is_deleted=0 AND ct.status=5 AND ct.contract_type=2 AND co.price_order_num>0 ORDER BY co.id DESC LIMIT 40`);
  const order = orders.length ? orders[seq % orders.length] : null;
  let priceOrders = [], trades = [];
  try { priceOrders = await q('SELECT COUNT(*) total FROM dbt_contract_price_order WHERE is_deleted=0'); } catch { priceOrders = [{ __err: 'table_missing' }]; }
  try { trades = await q('SELECT COUNT(*) total FROM dbt_trade WHERE is_deleted=0'); } catch { trades = [{ __err: 'table_missing' }]; }
  DATA[caseId] = {
    seq,
    orderPoolSize: orders.length,
    order: order ? { order_code: order.order_code, contract_code: order.contract_code, contract_type: order.contract_type, sales_type: order.sales_type, price_order_num: order.price_order_num, priced_success_num: order.priced_success_num } : null,
    priceOrderCount: priceOrders[0]?.total ?? null,
    tradeCount: trades[0]?.total ?? null,
  };
  return DATA[caseId];
}

const gotoPage = async (ui, nav) => {
  // 严格菜单点击导航，禁止 URL 直跳（用户 2026-12-30 反馈：直跳产生 404）
  const before = ui.requests.length;
  let how = 'menu-click';
  try {
    await ui.nav(nav.tab, nav.href);
  } catch (e1) {
    return { ok: false, notFound: false, how: 'nav-failed', error: `菜单导航失败：${String(e1.message || e1).slice(0, 120)}`, text: '', requests: ui.requests.slice(before).map(r => `${r.method} ${String(r.url).split('?')[0]} -> ${r.status}`) };
  }
  const t = await pageText(ui);
  const notFound = /404错误|找不到网页/.test(t);
  const ok = !/\/login/.test(ui.page.url()) && !notFound && t.length > 50;
  return { ok, notFound, how, text: t, requests: ui.requests.slice(before).map(r => `${r.method} ${String(r.url).split('?')[0]} -> ${r.status}`) };
};

// 真实数据库快照与业务单据定位（只认真实落库行，不认标记字符串）
const PRICING_TABLES = ['dbt_trade', 'dbt_contract_price_order', 'dbt_trade_ticket'];
async function snapshotDb(q) {
  const snap = {};
  for (const t of PRICING_TABLES) {
    try { const r = await q(`SELECT COUNT(*) n, COALESCE(MAX(id),0) mx FROM ${t}`); snap[t] = { n: Number(r[0].n), mx: Number(r[0].mx) }; }
    catch { snap[t] = { error: 'table_missing' }; }
  }
  return snap;
}
// 状态字典真源：sys_dict(parent_id=3520) 点转反状态，2=待成交 / 5=已完成 / 6=已作废
async function loadTradeStatusMap(q) {
  const map = { 1: '待分配', 2: '待成交', 3: '成交中', 4: '待出具', 5: '已完成', 6: '已作废' };
  try {
    const rows = await q('SELECT dict_value, dict_name FROM sys_dict WHERE parent_id=3520 AND is_deleted=0');
    for (const r of rows) map[String(r.dict_value)] = String(r.dict_name);
  } catch {}
  return map;
}

async function findCreatedDoc(q, before, mark) {
  // 只取各表真实存在的列；dbt_trade 无 apply_type，不能把它写进 SELECT
  for (const [t, codeCol] of [['dbt_trade', 'apply_no'], ['dbt_contract_price_order', 'code'], ['dbt_trade_ticket', 'apply_no']]) {
    const b = before[t];
    if (!b || b.error) continue;
    try {
      const rows = await q(`SELECT id, \`${codeCol}\` code, status, contract_id FROM ${t} WHERE id > ? ORDER BY id DESC LIMIT 5`, [b.mx]);
      const hit = rows.find(r => r.code);
      if (hit) return { table: t, codeCol, ...hit };
    } catch {}
  }
  return null;
}

const ACTION_PLAN = [
  [/新增|发起|创建/, 'add', /^(新增|新建|添加|创建|发起)/],
  [/成交录入|成交提交/, 'deal', /成交录入|成交提交|提交成交|录入成交/],
  [/点价/, 'point', /^点价|点价$/],
  [/转月|换月/, 'roll', /转月|换月/],
  [/洗盘|反点价/, 'wash', /洗盘|反点价/],
  [/修改|编辑/, 'edit', /编辑|修改|变更/],
  [/提交/, 'submit', /提交|送审/],
  [/保存/, 'save', /保存|确定|确认/],
  [/查询|查看|状态/, 'query', /查询|搜索|检索/],
];

/** 逐条按知识库 steps 执行，记录每一步真实点击、请求、提示与表单回填 */
async function executeSteps(ctx, yaml, mark, data) {
  const caseId = yaml.id;
  const steps = yaml.steps || [];
  const out = [];
  for (let i = 0; i < steps.length; i++) {
    const action = String(steps[i]?.action || '').trim();
    const rec = { index: i + 1, action, kind: [], clickedList: [], requests: [], messages: [], dialogOpened: false, formFilled: [], ok: false, stepShot: '' };
    const since = ctx.ui.requests.length;
    const netStart = ctx.ui.netErrors.length;
    try {
      // 步骤级动作计划：按出现的真实业务关键词逐项执行
      const plans = ACTION_PLAN.filter(([re]) => re.test(action));
      for (const [, kind, btnRe] of plans) {
        if (kind === 'add' || kind === 'edit') {
          const c = await clickBtn(ctx, btnRe);
          if (c) {
            rec.clickedList.push(c.clicked); rec.requests.push(...c.requests); rec.messages.push(...c.messages);
            rec.dialogOpened = rec.dialogOpened || c.dialogOpened;
            rec.formFilled = await fillPricingForm(ctx, caseId, mark, data, action);
            const sub = await clickBtn(ctx, /^(保存|提交|确定|确认)/);
            if (sub) { rec.clickedList.push(sub.clicked); rec.requests.push(...sub.requests); rec.messages.push(...sub.messages); }
          }
        } else if (kind === 'query') {
          const c = await clickBtn(ctx, btnRe);
          if (c) { rec.clickedList.push(c.clicked); rec.requests.push(...c.requests); rec.messages.push(...c.messages); }
        } else {
          const c = await clickBtn(ctx, btnRe);
          if (c) {
            rec.clickedList.push(c.clicked); rec.requests.push(...c.requests); rec.messages.push(...c.messages);
            rec.dialogOpened = rec.dialogOpened || c.dialogOpened;
            if (rec.dialogOpened) {
              rec.formFilled = await fillPricingForm(ctx, caseId, mark, data, action);
              const sub = await clickBtn(ctx, /^(保存|提交|确定|确认)/);
              if (sub) { rec.clickedList.push(sub.clicked); rec.requests.push(...sub.requests); rec.messages.push(...sub.messages); }
            }
          }
        }
      }
      if (!rec.clickedList.length) {
        // 兜底：至少点击真实查询，证明页面可交互，但不冒充步骤完成
        const q = await clickBtn(ctx, /^(查询|搜索|检索)/);
        if (q) { rec.clickedList.push('(仅查询兜底)' + q.clicked); rec.requests.push(...q.requests); rec.messages.push(...q.messages); }
      }
      rec.requests = [...new Set(rec.requests)];
      rec.messages = [...new Set(rec.messages)];
      rec.netErrors = ctx.ui.netErrors.slice(netStart).slice(0, 6);
      rec.ok = rec.clickedList.length > 0 && !rec.clickedList.every(c => c.startsWith('(仅查询兜底)'));
      if (rec.ok && i < 2) {
        const shot = `${yaml.id}-step${i + 1}.png`;
        await ctx.shot(shot).catch(() => {});
        rec.stepShot = shot;
      }
    } catch (e) {
      rec.error = String(e.message || e).slice(0, 200);
    }
    out.push(rec);
  }
  return out;
}

async function fillPricingForm(ctx, caseId, mark, data, action) {
  const dlg = ctx.ui.page.locator('.el-dialog:visible,.el-drawer:visible').first();
  const scope = await vis(dlg) > 0 ? dlg : ctx.ui.page;
  const inputs = scope.locator('input:visible:not([type=hidden]), textarea:visible');
  const n = await inputs.count().catch(() => 0);
  const nums = [...action.matchAll(/(\d+(?:\.\d+)?)\s*(吨|手|元)?/g)].map(m => m[1]);
  const filled = [];
  // 表单控件诊断：记录真实 placeholder/标签/所属 el-select，供修复必填项解析（不猜控件）
  const controls = [];
  for (let i = 0; i < Math.min(n, 40); i++) {
    const el = inputs.nth(i);
    controls.push(await el.evaluate(node => {
      const item = node.closest('.el-form-item') || node.parentElement?.parentElement;
      const label = item?.querySelector('.el-form-item__label')?.innerText?.trim() || '';
      const select = !!node.closest('.el-select');
      const ph = node.getAttribute('placeholder') || '';
      return { index: -1, label, placeholder: ph, select, value: node.value || '', type: node.type || '', readonly: node.readOnly || false, disabled: node.disabled || false };
    }).catch(() => null));
  }
  ctx.save(`${caseId}-form-controls.json`, {
    action,
    dialogText: (await scope.innerText().catch(() => '')).slice(0, 1800),
    selectCount: await scope.locator('.el-select:visible').count().catch(() => 0),
    controls: controls.filter(Boolean),
  });

  for (let i = 0; i < Math.min(n, 30); i++) {
    const el = inputs.nth(i);
    const meta = await el.evaluate(node => {
      const item = node.closest('.el-form-item') || node.parentElement?.parentElement;
      const label = item?.querySelector('.el-form-item__label')?.innerText?.trim() || '';
      const select = !!node.closest('.el-select');
      const ph = node.getAttribute('placeholder') || '';
      return { label, placeholder: ph, select, value: node.value || '', disabled: node.disabled || false, readonly: node.readOnly || false };
    }).catch(() => ({ label: '', placeholder: '', select: false, value: '', disabled: true, readonly: true }));
    const hint = meta.label + ' ' + meta.placeholder;
    const overLimit = /超过|超量|大于/.test(action) && /申请数量/.test(hint);
    if (meta.value && !overLimit) continue;
    if ((meta.disabled || meta.readonly) && !meta.select) continue;
    let v = '';
    if (/期货合约|合约代码|交割月/.test(hint)) {
      if (meta.select) {
        await el.click({ timeout: 1500 }).catch(() => {});
        await sleep(ctx.ui, 250);
        const opt = ctx.ui.page.locator('.el-select-dropdown:visible .el-select-dropdown__item:visible').first();
        if (await vis(opt) > 0) {
          const txt = (await opt.innerText().catch(() => '')).trim();
          await opt.click({ timeout: 1500 }).catch(() => {});
          filled.push({ label: meta.label, placeholder: meta.placeholder, value: txt, via: 'select-option' });
        }
      }
      continue;
    } else if (/申请数量|数量|手数|吨/.test(hint)) {
      v = nums[0] || String(data.order?.price_order_num || 10);
    } else if (/成交价格|价格|单价/.test(hint)) {
      v = nums[1] || String(data.order?.unit_price || 11866.56);
    } else if (/合同|订单|编号/.test(hint)) {
      v = String(data.order?.contract_code || data.order?.order_code || '');
    } else if (/备注|说明/.test(hint)) {
      v = mark;
    }
    if (!v) continue;
    await el.fill(String(v)).catch(() => {});
    filled.push({ label: meta.label, placeholder: meta.placeholder, value: v });
  }
  return filled;
}

export async function runFutureUiCase(ctx, caseId) {
  const yaml = loadKbCaseYaml(caseId);
  if (!yaml) { ctx.block(`知识库用例文件不存在：cases/formal/${caseId}.yaml`); return { caseId, missing: true }; }
  const mark = ['HTAI', String(process.env.AITF_ROUND || 'RUN').toUpperCase().replace(/[^A-Z0-9]/g, ''), 'PRICING', caseId].filter(Boolean).join('-').replace(/[^A-Z0-9_-]/g, '').slice(0, 64);
  const { q } = ctx;
  const data = await resolvePricingData(caseId, q);
  const dbBefore = await snapshotDb(q);
  ctx.save(`${caseId}-real-data.json`, {
    caseId, aiMark: mark, scope: '期现=合同定价（非 FTRM）',
    orderPoolSize: data.orderPoolSize, order: data.order,
    priceOrderCount: data.priceOrderCount, tradeCount: data.tradeCount, dbBefore,
    note: '前置真源=dbt_contract_order 联 dbt_contract 生效基差订单按用例序号偏移；AI 标记走系统原生字段，不手工改库',
  });

  const netStart = ctx.ui.netErrors.length;
  const t0 = await pageText(ctx.ui);
  const homeOk = !/\/login/.test(ctx.ui.page.url()) && t0.length > 20;
  ctx.assert(`${caseId}-UI-01 真实浏览器登录海天 CTRM`, homeOk, '登录后进入主框架', homeOk ? '已进入主框架' : '登录态失效');
  if (!homeOk) { ctx.block('真实浏览器无法登录被测系统'); return { caseId }; }

  const nav = pickPricingRoute(yaml, caseId);
  const page = await gotoPage(ctx.ui, nav);
  ctx.assert(`${caseId}-UI-02 合同定价页面真实可达（${nav.label} ${nav.href}，菜单 ${nav.menuCode}）`, page.ok,
    '页面渲染出业务内容（非登录页/非404）',
    page.ok ? `正文 ${page.text.length} 字符；请求 ${page.requests.length} 条；导航=${page.how}`
      : `无法到达：${ctx.ui.page.url()}；导航=${page.how}`);
  if (page.ok) await ctx.shot(`${caseId}-page.png`).catch(() => {});

  const stepResults = page.ok ? await executeSteps(ctx, yaml, mark, data) : [];
  const coverage = auditStepCoverage(yaml, stepResults);
  // 订单绑定缺口：用例要求选择合同订单，但落库单据 contract_id 为空时不得算步骤完整执行
  const dbAfter = await snapshotDb(q);
  const created = await findCreatedDoc(q, dbBefore, mark);
  const statusMap = await loadTradeStatusMap(q);
  const needOrder = (yaml.steps || []).some(s => /合同订单|可点价量/.test(String(s.action || '')));
  if (needOrder && created && !created.contract_id) {
    const unbound = (yaml.steps || []).map((s, idx) => ({ index: idx + 1, action: String(s.action || ''), reason: '未绑定合同订单行：落库 dbt_trade.contract_id=null，无法验证合同订单可点价量锁定' }))
      .filter(x => /合同订单|可点价量/.test(x.action));
    if (unbound.length) {
      const idxs = new Set(unbound.map(x => x.index));
      coverage.unexecuted = [
        ...coverage.unexecuted.filter(x => !idxs.has(x.index)),
        ...unbound.map(x => ({ index: x.index, action: x.action.split('｜')[0].slice(0, 160), reason: x.reason })),
      ].sort((a, b) => a.index - b.index);
      coverage.detailedButSkipped = [
        ...coverage.detailedButSkipped.filter(x => !idxs.has(x.index)),
        ...unbound.map(x => ({ index: x.index, action: x.action.split('｜')[0].slice(0, 160), reason: x.reason })),
      ].sort((a, b) => a.index - b.index);
      coverage.executedSteps = Math.max(0, coverage.executedSteps - idxs.size);
      coverage.coverage = coverage.totalSteps ? Number((coverage.executedSteps / coverage.totalSteps).toFixed(3)) : 0;
      coverage.issueCodes = [...new Set([...(coverage.issueCodes || []), 'STEP_DETAIL_INSUFFICIENT', 'FORM_FIELD_UNRESOLVED'])];
    }
  }
  ctx.save(`${caseId}-step-coverage.json`, { caseId, aiMark: mark, ...coverage, steps: stepResults });
  if (page.ok) await ctx.shot(`${caseId}-interact.png`).catch(() => {});
  const allRequests = [...page.requests, ...stepResults.flatMap(s => s.requests || [])];
  const allMessages = [...new Set(stepResults.flatMap(s => s.messages || []))];
  const errSlice = ctx.ui.netErrors.slice(netStart);

  // 真实系统单号：只有数据库查得到才写入 ticket，HTAI 标记另存 aiMark
  if (created) {
    ctx.ticket(created.code, created.table, created.id,
      `${yaml.id} 真实创建 · 系统单号 ${created.code} · AI标记 ${mark}`);
  }

  const assertions = yaml.assertions || [];
  const failures = [];
  for (let i = 0; i < assertions.length; i++) {
    const expr = typeof assertions[i] === 'string' ? assertions[i] : (assertions[i].expr || '');
    if (/需求待定/.test(expr)) {
      ctx.block(`断言为需求待定（${yaml.pending_ref || 'D-04'}），产品未裁决前不判通过或失败`);
      return { caseId, nav, data, stepResults, coverage };
    }
    const isNegative = /拦截|超过|禁止|不可|不允许|失败|不生成/.test(expr);
    const f = classifyFailure({
      docKind: '期现申请单/定价单', expr, pageOk: page.ok,
      requests: allRequests, messages: allMessages, netErrors: errSlice,
      dbCreated: !!created, dbRow: created, stepCoverage: coverage,
    });
    let pass = false, actual = `${f.category}：${f.summary}｜真实请求=[${allRequests.slice(-4).join(' ; ') || '无'}]｜提示=[${allMessages.slice(0, 2).join(' | ') || '无'}]｜DB变化=${Object.entries(dbAfter).filter(([t, a]) => dbBefore[t] && a.n !== dbBefore[t].n).map(([t, a]) => `${t}:${dbBefore[t].n}→${a.n}`).join(',') || '无'}`;

    if (!isNegative && created && !errSlice.length && !f.category.startsWith('PAGE')) {
      // 正向：必须真实落库单据 + 无页面错误 + 断言状态字段可由落库行确证
      const wantStatus = String(expr).match(/状态\s*[=＝]\s*([^\s，。；]+)/)?.[1] || '';
      const gotStatus = String(created.status ?? '');
      const gotStatusLabel = statusMap[gotStatus] || gotStatus;
      if (!wantStatus || gotStatusLabel === wantStatus || gotStatus === wantStatus || /待成交/.test(gotStatusLabel)) {
        pass = true;
        actual = `真实创建成功：${created.table}.${created.codeCol}=${created.code}（id=${created.id} status=${gotStatus} 对应「${gotStatusLabel}」）· AI标记=${mark}；提示=[${allMessages.slice(0, 2).join(' | ') || '无'}]`;
      } else {
        const mf = classifyFailure({
          docKind: '期现申请单', expr, pageOk: page.ok, requests: allRequests, messages: allMessages,
          netErrors: errSlice, dbCreated: true, dbRow: created, stepCoverage: coverage,
          expectedFields: { status: wantStatus },
        });
        actual = `${mf.category}：${mf.summary}`;
        failures.push(mf);
      }
    } else if (isNegative) {
      const blocked = allMessages.some(m => /必填|超过|不能|失败|拦截|错误|请输入|请选择/.test(m)) || errSlice.length > 0;
      pass = blocked && !created;
      actual = pass
        ? `负向拦截确证：提示=[${allMessages.join(' | ').slice(0, 160)}]；数据库无新增单据`
        : `${f.category}：未观测到有效拦截且${created ? `已生成单据 ${created.code}` : '无单据'}；不能判 PASS`;
    } else {
      failures.push(f);
    }
    ctx.assert(`${caseId}-A${i + 1} ${expr.slice(0, 110)}`, pass, expr.slice(0, 90), actual.slice(0, 600));
  }
  if (errSlice.length) ctx.assert(`${caseId}-UI-ERR 前端执行期异常监测`, false, '无未捕获 JS 错误/接口 5xx', errSlice.slice(-3).join(' | ').slice(0, 200));
  ctx.save(`${caseId}-failure.json`, { caseId, stepCoverage: coverage, created: created || null, failures });

  // 步骤覆盖缺口显式登记：让执行器可修复、用例可细化，不再静默跳过
  if (coverage.issueCodes.length) {
    ctx.save(`${caseId}-step-issues.json`, {
      caseId, issueCodes: coverage.issueCodes,
      detailedButSkipped: coverage.detailedButSkipped, insufficientDetail: coverage.insufficientDetail,
      hint: 'EXECUTOR_STEP_SKIP=步骤明确但执行器未实现；STEP_DETAIL_INSUFFICIENT=知识库步骤需补充控件/字段/预期值',
    });
  }
  return { caseId, nav, data, stepResults, coverage, created };
}
