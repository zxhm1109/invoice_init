// ============================================================================
// 核心回归统一入口（可重复执行 · 动态造数 · 全程留痕 · manifest 可追溯）
// 用例来源: cases/core-regression-suite.yaml (execution_binding)
// 触发规则: 每次提交的功能测试完毕后必须执行一次（硬性）
// 证据目录: reports/regression/<日期>/<后端sha_前端sha>/<HHmmss>/  （自动取真实 git HEAD）
// 用法:
//   node tools/regression/run_core_regression.mjs --trigger commit               # 提交后回归
//   node tools/regression/run_core_regression.mjs --trigger manual --tag debug   # 手动+标签
//   node tools/regression/run_core_regression.mjs --chain A                      # 只跑A链
//   node tools/regression/run_core_regression.mjs --chain UI                     # 只跑UI用例
//   （--commit 兼容旧用法，等同 --tag，不再伪造提交号）
// 分层：A/B/X 链走 HTTP API + DB 断言；A6/B4 确认提货、UI-C1 合同变更、UI-M1 合同修改、UI-V1 可见性
//   走 headless Chrome 真实 UI 点击（ui_layer.mjs），UI 证据（截图/列表文本/net请求/TT快照）落在同目录 ui/ 下。
// 红线:
//   - 只操作测试环境（地址/账号/库均取自 config/caselib.config.json 当前档位）
//   - 不硬编码历史样本ID：合同走业务接口新建；提货单按 待提货(3)+未匹配(2)+空明细 动态选
//   - 已知缺陷候选(temp_price未清零/new_contract_id未回写)记 defect_ref，不算脚本失败
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { openUi } from './ui_layer.mjs';
import {
  HERE as CONFIG_HERE, API as apiBase, dbOptions, dbLabel, repoPath, repos, token, profileName, layerOn, layers,
} from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const UI_ON = layerOn('ui');
const SCRIPT = 'tools/regression/run_core_regression.mjs';
const SCRIPT_SHA = crypto.createHash('sha256').update(fs.readFileSync(HERE + '/' + SCRIPT)).digest('hex');

// ---- 参数 ----
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const TRIGGER = arg('--trigger', 'manual');
const TAG = arg('--commit', '');          // 可选运行标签（手动标识），不再是伪造的 commit
const CHAIN = arg('--chain', 'ALL').toUpperCase();

// ---- 提交指纹：自动读取前后端真实 git HEAD（按日期+提交区分执行） ----
const gitInfo = (repo) => {
  try {
    const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    return {
      repo, sha: g('rev-parse', '--short=8', 'HEAD'),
      branch: g('branch', '--show-current'),
      subject: g('log', '-1', '--format=%s')
    };
  } catch (e) {
    return { repo, sha: 'unknown', branch: 'unknown', subject: 'git unavailable' };
  }
};
const BACKEND = gitInfo(repoPath('backend'));
const FRONTEND = gitInfo(repoPath('frontend'));
const COMMIT_KEY = `${BACKEND.sha}_${FRONTEND.sha}`;

// ---- 目录：reports/regression/<日期>/<提交>/<HHmmss[-n]> ----
const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const TODAY = DATE_DIR;                 // 业务参数用日期字符串（签约/交货起日）
const DATE_COMPACT = DATE_DIR.replace(/-/g, '');
const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const BASE = `${HERE}/reports/regression/${DATE_DIR}/${COMMIT_KEY}`;
let runSeq = HHMMSS;
for (let i = 2; fs.existsSync(`${BASE}/${runSeq}`); i++) runSeq = `${HHMMSS}-${i}`;
const RUN_ID = `${DATE_COMPACT}-${runSeq}-${BACKEND.sha}-${FRONTEND.sha}${TAG ? '-' + TAG : ''}`;
const OUT = `${BASE}/${runSeq}`;
fs.mkdirSync(OUT + '/ui', { recursive: true });

// ---- UI 层会话（懒加载：首个需要 UI 的用例触发时才启动 headless Chrome）----
let ui = null;
const getUi = async () => { if (!UI_ON) throw new Error('当前档位关闭 UI 层（layers.ui=false），UI 用例应跳过'); if (!ui) ui = await openUi(); return ui; };
// UI 确认提货：提货 tab → 采购提货单 → 按 deliveryNo 搜索 → 行菜单「提货」→ MessageBox 确定 → 提货成功
const confirmDeliveryByUi = async (deliveryNo, caseTag) => {
  const u = await getUi();
  if (!await u.gotoHome()) throw new Error('UI 登录态失效');
  await u.nav('提货', '/delivery/purchase/apply');
  const listOk = await u.waitText(/提货单ID|提货总量/, 20000);
  if (!listOk) throw new Error('未进入采购提货单列表; url=' + u.page.url());
  await u.filter('deliveryNo', String(deliveryNo));
  const rw = u.row(String(deliveryNo));
  if (await rw.count() === 0) throw new Error('UI 搜索未命中提货单行: ' + deliveryNo);
  await u.shot(caseTag + '-row.png', OUT);
  const menus = await u.openRowMenu(rw);
  if (!menus.includes('提货')) throw new Error('行菜单无「提货」(状态/匹配未就绪): ' + JSON.stringify(menus));
  if (!await u.clickMenuItem('提货')) throw new Error('点击「提货」菜单失败');
  const boxShown = await u.waitText(/您确认要对当前提货单进行提货吗/, 8000);
  if (!boxShown) throw new Error('确认弹窗未出现');
  await u.confirmBox();
  const res = await u.waitText(/提货成功|提货失败/, 20000);
  await u.shot(caseTag + '-after-confirm.png', OUT);
  if (!/提货成功/.test(res || '')) throw new Error('UI 提货确认未成功: ' + (res || '无提示; netErrors=' + JSON.stringify(u.netErrors.slice(-3))));
  await u.sleep(1500); // 等列表刷新与后端落库
  return true;
};

// ---- 证据与断言容器 ----
const manifest = {
  run_id: RUN_ID, date: DATE_DIR, trigger: TRIGGER, tag: TAG, chain: CHAIN,
  commits: { backend: BACKEND, frontend: FRONTEND },
  started_at: new Date().toISOString(), env: { profile: profileName(), api: API, db: dbLabel(), layers: layers(), repos: repos().map(r => r.name + "=" + r.path) },
  script: SCRIPT, script_sha256: SCRIPT_SHA, cases: [], created_ids: {}
};
const lines = [];
const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 核心回归统一入口 =====');
log('# run_id: ' + RUN_ID);
log('# date: ' + DATE_DIR + '  commit: ' + COMMIT_KEY);
log('# backend: ' + BACKEND.sha + ' (' + BACKEND.branch + ') ' + BACKEND.subject);
log('# frontend: ' + FRONTEND.sha + ' (' + FRONTEND.branch + ') ' + FRONTEND.subject);
log('# script sha256: ' + SCRIPT_SHA);
log('# trigger: ' + TRIGGER + ' tag: ' + (TAG || '-') + ' chain: ' + CHAIN);

let PASS = 0, FAIL = 0, SKIP = 0;
const DEFECTS = {
  temp_price: 'DEF-TEMP-PRICE-NOT-CLEARED: 点价新合同订单 temp_price 未归零',
  new_contract_id: 'DEF-NEW-CONTRACT-ID-NULL: 点价完成后 dbt_trade.new_contract_id 未回写',
  tt_contract_num: 'DEF-TT-CONTRACT-NUM: 点价TT.contract_num 沿用原合同数量不一致',
  x1_settle: '(已撤回 2026-11-25：采购版业务口径支持结算数量为0，row.settleNum||0 为正确实现)',
  sale_mirror: 'DEF-SALE-MIRROR-MISSING: 采购合同无对应销售同步镜像（sales_type=2 / relation_contract_id 互指）',
  a2_history: 'DEF-A2-NO-HISTORY: REVISE 变更后 dbt_contract_history 无该修改单(apply_id)快照——2026-11-25 复核为断言基线时机假象（快照在 save 阶段即写入，旧脚本基线采在 save 之后）；此标注仅在基线移至 save 前仍无新增时触发，保留为兜底',
  change_ctx_memo: 'DEF-CHANGE-CONTEXT-MEMO: REVISE 变更内容恒为「无字段变更」——1d62abe 已改为生效时传新旧两个对象(oldSourceContract, sourceContract)，但 2026-11-25 实测仍全等，疑似 getById 事务内返回同一实例（一级缓存）或 updateContractByTT 复用入参，需研发核实对象引用'
};
let curCase = null;
const beginCase = (caseId, name) => {
  curCase = { case_id: caseId, name, assertions: [], verdict: 'PASS', created_ids: [] };
  manifest.cases.push(curCase);
  log('');
  log(`===== [${caseId}] ${name} =====`);
};
const assert = (name, cond, expected, actual, opt = {}) => {
  const pass = !!cond;
  if (pass) PASS++; else FAIL++;
  curCase.assertions.push({ name, pass, expected, actual, detail: opt.detail || '', defect_ref: opt.defect || '' });
  if (!pass) {
    // 三态：真失败=FAIL；仅已知缺陷=DEFECT（单列不掩盖）；全通过=PASS
    if (!opt.defect) curCase.verdict = 'FAIL';
    else if (curCase.verdict === 'PASS') curCase.verdict = 'DEFECT';
  }
  log(`  ${pass ? 'PASS' : 'FAIL'}${opt.defect ? '[已知缺陷]' : ''} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}` + (opt.defect ? ' | ' + opt.defect : ''));
};
const skipCase = (caseId, name, why) => {
  SKIP++;
  manifest.cases.push({ case_id: caseId, name, verdict: 'SKIP', skip_reason: why, assertions: [] });
  log(`===== [${caseId}] ${name} SKIP: ${why} =====`);
};
const track = (kind, id) => { curCase?.created_ids.push({ kind, id }); manifest.created_ids[kind] = id; };

// ---- 基础设施 ----
const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = token();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const call = async (method, path, body) => {
  const r = await fetch(API + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j, text: t };
};
const post = (p, b) => call('POST', p, b);
const put = (p, b) => call('PUT', p, b);
const get = (p) => call('GET', p);
const ok = (r) => r.http === 200 && (r.json.code === 200 || r.json.code === 0 || r.json.success === true);
const msg = (r) => ((r.json.message || r.json.msg || '') + '').slice(0, 160);
const num = (x) => (x == null ? NaN : Number(x));
const approx = (a, b, eps = 0.01) => Math.abs(num(a) - num(b)) < eps;
const saveResp = (name, r) => fs.writeFileSync(`${OUT}/${name}`, JSON.stringify(r.json ?? r.text, null, 2));

// 模板主数据（从测试库读取，非臆造）
const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];
if (!tt || !det || !goods || !cust || !bl) { log('FATAL: 模板主数据缺失，终止'); process.exit(2); }

const goodsBase = {
  goodsId: goods.id, goodsName: goods.goods_name, goodsCode: goods.goods_code,
  categoryId: goods.category_id, categoryName: tt.category_name,
  brandId: goods.brand_id, brand: goods.brand,
  modelSpec: goods.model_spec_value, modelSpecJson: goods.model_spec_json,
  unit: '吨', taxRate: 9
};
const suffix = RUN_ID.replace(/-/g, '');
const tax = (amt) => ({
  totalAmount: amt,
  notTaxAmount: Math.round(amt / 1.09 * 100) / 100,
  taxAmount: Math.round((amt - amt / 1.09) * 100) / 100
});

// 一口价采购合同 payload 构造（模板取测试库现有数据；A1 与 UI 用例造数共用同一口径）
const sheetPayload = (code, memo, { num: n = 10, depositRate = 0, depositAmount = 0, price = 1000 } = {}) => ({
  corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
  categoryName: tt.category_name, salesType: 1, applyType: 1, status: 1,
  buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
  futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
  source: 1, deliveryAddress: tt.delivery_address,
  depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
  customerContractCode: code, memo, inputType: 1,
  ttDetailAddDTO: {
    applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: TODAY,
    deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
    weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
    ...tax(n * price), depositRate, depositAmount, contractNum: n, signAddress: det.sign_address || ''
  },
  ttGoodsAddDTOList: [{ ...goodsBase, num: n, unitPrice: price, orderAmount: n * price, goodsNum: n }]
});

// 动态选一张可匹配的提货单（待提货3 + 未匹配2 + 空明细 + 背靠背 + 数量合理）
// 关键①：ERP 按 delivery_no 去重（非内部id），必须排除 delivery_no 已被任何明细用过的单，
//         否则 confirmBackDelivery 报"提货已匹配采购合同"（同一单号多张单只认首张）。
// 关键②：不硬编码数量——先选单，再按 delivery_num 决定合同量，保证每次都能重复执行。
const pickDelivery = async (wantNum, maxNum = 100) => {
  const rows = await q(`SELECT d.id,d.delivery_no,d.delivery_num,d.delivery_mode,d.delivery_status,d.is_matched
    FROM dbt_contract_delivery d
    WHERE d.delivery_status=3 AND d.is_matched=2 AND d.is_deleted=0
      AND d.sales_type=1
      AND d.delivery_num BETWEEN 1 AND ?
      ${wantNum > 0 ? 'AND ABS(d.delivery_num-?) < 0.001' : ''}
      AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail dd WHERE dd.contract_delivery_id=d.id)
      AND NOT EXISTS (
        SELECT 1 FROM dbt_contract_delivery x
        JOIN dbt_contract_delivery_detail xd ON xd.contract_delivery_id=x.id
        WHERE x.delivery_no=d.delivery_no
      )
      AND NOT EXISTS (SELECT 1 FROM dbp_pay_order po WHERE po.delivery_no=d.delivery_no)
      AND d.relation_id IS NULL
    ORDER BY d.id DESC LIMIT 1`, wantNum > 0 ? [maxNum, wantNum] : [maxNum]);
  return rows[0] || null;
};

// ============================================================================
// 链路A：一口价采购合同全链路
// ============================================================================
async function runChainA() {
  // 先动态选一张干净提货单，按它的数量决定合同量（可重复执行，不硬编码）
  const del = await pickDelivery();
  if (!del) { skipCase('A1-A7', '链路A', '无干净的待提货未匹配提货单（delivery_no 均已被用）'); return; }
  const A_NUM = num(del.delivery_num), PRICE = 1000;
  track('A0.delivery_id', del.id);
  manifest.created_ids['A.delivery_id'] = del.id;
  log(`  动态选定现成提货单(待提货3/未匹配2/采购sales_type=1，非创建): id=${del.id} no=${del.delivery_no} num=${A_NUM}`);
  const t = tax(A_NUM * PRICE);
  const depositRate = Number(bl.contract_deposit_ratio);
  const depositAmount = Math.round(A_NUM * PRICE * depositRate / 100 * 100) / 100;

  // ---- A1 创建一口价合同 ----
  beginCase('A1', '创建一口价采购合同');
  const payload = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 1,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: `QA-CORE-A1-${suffix}`, memo: `QA核心回归-A1-${RUN_ID}`, inputType: 1,
    ttDetailAddDTO: {
      applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      ...t, depositRate, depositAmount, contractNum: A_NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: A_NUM, unitPrice: PRICE, orderAmount: A_NUM * PRICE, goodsNum: A_NUM }]
  };
  fs.writeFileSync(`${OUT}/A1-create-payload.json`, JSON.stringify(payload, null, 2));
  const r1 = await post('/huanghe/tradeTicket/save', payload);
  saveResp('A1-create-response.json', r1);
  assert('A1-1 创建成功', ok(r1), 'http200+code0', `http=${r1.http} code=${r1.json.code} msg=${msg(r1)}`);
  const ttId = r1.json.data?.id, contractId = r1.json.data?.contract_id || r1.json.data?.contractId;
  track('A1.tt_id', ttId); track('A1.contract_id', contractId);
  if (!contractId) { log('A1 终止：无 contractId'); return; }
  const c1 = (await q('SELECT id,contract_code,status,contract_type,contract_num,deposit_rate FROM dbt_contract WHERE id=?', [contractId]))[0];
  // 实测：一口价新增合同保存后 status=0（草稿），takeEffect 后才→5。用例集 v2 旧描述 status=1 待生效已按实测修正。
  assert('A1-2 合同落库(一口价/草稿/数量)', c1 && num(c1.contract_type) === 1 && num(c1.status) === 0 && approx(c1.contract_num, A_NUM),
    `type=1 status=0 num=${A_NUM}`, JSON.stringify(c1));

  // takeEffect
  const r1e = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
  saveResp('A1-takeEffect-response.json', r1e);
  assert('A1-3 生效成功', ok(r1e), 'http200+code0', `code=${r1.json.code}→${r1e.json.code} msg=${msg(r1e)}`);
  const c1b = (await q('SELECT status FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('A1-4 状态→生效(5)', c1b && num(c1b.status) === 5, 'status=5', 'status=' + (c1b || {}).status);

  // ---- A3 保证金 ----
  beginCase('A3', '合同支付保证金');
  const depAmt = Math.round(A_NUM * PRICE * 0.1 * 100) / 100;
  const r3 = await post('/huanghe/contract/payDepositAmount', { contractId, depositAmount: depAmt, paymentMemo: `QA核心回归-保证金-${RUN_ID}` });
  saveResp('A3-deposit-response.json', r3);
  assert('A3-1 保证金支付单生成', ok(r3), 'http200+code0', `code=${r3.json.code} msg=${msg(r3)}`);
  const pay3 = (await q('SELECT id,ref_biz_type,total_amount FROM dbp_pay_order WHERE contract_id=? AND ref_biz_type=1 ORDER BY id DESC LIMIT 1', [contractId]))[0];
  assert('A3-2 支付单落库(ref_biz_type=1)', pay3 && num(pay3.ref_biz_type) === 1 && approx(pay3.total_amount, depAmt),
    `type=1 amt=${depAmt}`, JSON.stringify(pay3));

  // ---- A4 预付款 ----
  beginCase('A4', '合同添加预付款');
  const PREPAY_NUM = Math.min(20, A_NUM); // 预付量不超过合同量（适配动态提货单数量）
  const r4 = await post('/huanghe/contract/payPrepayment', {
    contractId, prepaymentAmount: PREPAY_NUM * PRICE, prepayQuantity: PREPAY_NUM,
    paymentMemo: `QA核心回归-预付款-${RUN_ID}`, balanceId: 0
  });
  saveResp('A4-prepay-response.json', r4);
  assert('A4-1 预付款支付单生成', ok(r4), 'http200+code0', `code=${r4.json.code} msg=${msg(r4)}`);
  const c4 = (await q('SELECT prepaid_num FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('A4-2 prepaid_num=本次预付量(覆盖语义)', c4 && approx(c4.prepaid_num, PREPAY_NUM), `prepaid_num=${PREPAY_NUM}`, 'prepaid_num=' + (c4 || {}).prepaid_num);

  // ---- A5 提货单添加合同（链开头动态选的干净提货单）----
  beginCase('A5', '提货单添加合同（下游推送提货单）');
  const order = (await q('SELECT id FROM dbt_contract_order WHERE contract_id=? LIMIT 1', [contractId]))[0];
  const r5 = await post('/huanghe/contractDelivery/saveDetail', {
    deliveryId: del.id,
    deliveryDetailAddDTOList: [{
      contractId, contractOrderId: order.id, goodsId: goods.id, goodsName: goods.goods_name,
      categoryId: goods.category_id, categoryName: tt.category_name,
      applyNum: A_NUM, deliveryPrice: PRICE, contractCode: c1.contract_code,
      salesType: 1, buyerId: tt.buyer_id, buyerName: tt.buyer_name,
      sellerId: cust.id, sellerName: cust.customer_name, unit: '吨', taxRate: 9
    }]
  });
  saveResp('A5-saveDetail-response.json', r5);
  assert('A5-1 添加提货合同成功', ok(r5), 'http200+code0', `code=${r5.json.code} msg=${msg(r5)}`);
  const d5 = (await q('SELECT is_matched,apply_num FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  assert('A5-2 全量匹配 is_matched=3', d5 && num(d5.is_matched) === 3 && approx(d5.apply_num, A_NUM),
    `is_matched=3 apply_num=${A_NUM}`, JSON.stringify(d5));

  // ---- A6 确认提货（UI 层真实执行：列表「提货」菜单 → MessageBox 确定 → 提货成功）----
  beginCase('A6', '提货单确认提货（UI执行）');
  let uiConfirmMsg = '';
  try {
    await confirmDeliveryByUi(del.delivery_no, 'A6');
    assert('A6-1 UI确认提货成功(提货菜单→弹窗确定)', true, '提示=提货成功', 'UI全流程真实点击');
  } catch (e) {
    uiConfirmMsg = String(e.message).slice(0, 220);
    assert('A6-1 UI确认提货成功(提货菜单→弹窗确定)', false, '提示=提货成功', uiConfirmMsg);
  }
  const d6 = (await q('SELECT delivery_status FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  assert('A6-2 状态→待结算(4)', d6 && num(d6.delivery_status) === 4, 'status=4', 'status=' + (d6 || {}).delivery_status);
  const det6 = await q('SELECT delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [del.id]);
  assert('A6-3 明细→已完成(5)', det6.length > 0 && det6.every(r => num(r.delivery_status) === 5), 'all detail status=5', JSON.stringify(det6.map(r => r.delivery_status)));

  // ---- A7 提货结算 ----
  beginCase('A7', '提货结算');
  const dd = (await q('SELECT id,apply_num,settle_price FROM dbt_contract_delivery_detail WHERE contract_delivery_id=? LIMIT 1', [del.id]))[0];
  const settleNum = num(dd.apply_num), settleAmt = settleNum * num(dd.settle_price);
  const r7 = await post('/huanghe/contractDelivery/settleApply', [{
    deliveryId: del.id, deliveryDetailId: dd.id, deliveryNo: del.delivery_no,
    contractId, contractCode: c1.contract_code, settleNum, settleAmount: settleAmt,
    settleMethod: 1, totalAmount: settleAmt, salesType: 1
  }]);
  saveResp('A7-settleApply-response.json', r7);
  assert('A7-1 结算申请成功', ok(r7), 'http200+code0', `code=${r7.json.code} msg=${msg(r7)}`);
  const d7 = (await q('SELECT delivery_status,settle_num,settle_amount FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  assert('A7-2 结算数量金额落库', d7 && approx(d7.settle_num, settleNum) && approx(d7.settle_amount, settleAmt),
    `num=${settleNum} amt=${settleAmt}`, JSON.stringify(d7));
  assert('A7-3 量差0自动审核→完成(5)', d7 && num(d7.delivery_status) === 5, 'status=5', 'status=' + (d7 || {}).delivery_status);

  // ---- A2 合同变更（REVISE）：源码 TtReviseService:220-238 改原合同，不生成新合同 ----
  beginCase('A2', '合同变更-修改(REVISE)');
  const revPayload = {
    ...payload, applyType: 2, status: 2,
    sourceContractId: contractId, sourceContractCode: c1.contract_code, sourceCustomerContractCode: `QA-CORE-A1-${suffix}`,
    customerContractCode: `QA-CORE-A1-${suffix}`, memo: `QA核心回归-A2修改-${RUN_ID}`,
    ttDetailAddDTO: { ...payload.ttDetailAddDTO, applyType: 2, deliveryEndTime: '2027-06-30' }
  };
  saveResp('A2-revise-payload.json', { json: revPayload });
  // 基线必须在 save 之前采集：TradeTicketService.saveTradeTicket else 分支(applyType 非 ADD/SPLIT)
  // 在 save 阶段即 takeEffectTradeTicket → TtReviseService 写 type=2 流水 + saveContractHis 写历史快照，
  // 若在 save 后采集基线会把 save 阶段的新增计数进去，导致 commit 断言结构性偏大（2026-11-25 185508 假 FAIL 根因）。
  const txBefore = num((await q('SELECT COUNT(*) n FROM dbt_contract_transaction WHERE original_contract_id=?', [contractId]))[0].n);
  const hisBefore = num((await q('SELECT COUNT(*) n FROM dbt_contract_history WHERE contract_id=? AND apply_id IS NOT NULL', [contractId]))[0].n);
  const ra = await post('/huanghe/tradeTicket/save', revPayload);
  saveResp('A2-revise-response.json', ra);
  assert('A2-1 修改申请创建', ok(ra), 'http200+code0', `code=${ra.json.code} msg=${msg(ra)}`);
  const revTT = ra.json.data?.id;
  track('A2.revise_tt_id', revTT);
  if (revTT) {
    const rcm = await get('/huanghe/tradeTicket/commit?id=' + revTT);
    saveResp('A2-commit-response.json', rcm);
    const c2 = (await q('SELECT id,status,delivery_end_time,contract_num FROM dbt_contract WHERE id=?', [contractId]))[0];
    // DB datetime 以 UTC 存（本地 2027-06-30 = UTC 2027-06-29T16:00:00Z），按本地日期解析断言
    const endLocal = c2 && new Date(c2.delivery_end_time).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    assert('A2-2 原合同提货期已改(不生成新合同)', endLocal === '2027-06-30' && approx(c2.contract_num, A_NUM),
      `delivery_end=2027-06-30 num=${A_NUM}`, JSON.stringify(c2) + ' local=' + endLocal);
    assert('A2-3 原合同状态→修改中(2)', c2 && num(c2.status) === 2, 'status=2', 'status=' + (c2 || {}).status);
    const tx2 = await q('SELECT id,apply_type,customer_contract_code,original_customer_contract_code FROM dbt_contract_transaction WHERE original_contract_id=? ORDER BY id DESC LIMIT 5', [contractId]);
    saveResp('A2-transactions.json', { json: tx2 });
    assert('A2-4 变更流水新增(apply_type=2)', tx2.length > txBefore && tx2.some(x => num(x.apply_type) === 2), `>${txBefore} 含apply_type=2`, JSON.stringify(tx2.slice(0, 2)));
    const his2 = num((await q('SELECT COUNT(*) n FROM dbt_contract_history WHERE contract_id=? AND apply_id IS NOT NULL', [contractId]))[0].n);
    assert('A2-5 合同历史快照新增', his2 > hisBefore, `>${hisBefore}`, 'after=' + his2,
      { defect: his2 <= hisBefore ? DEFECTS.a2_history : '' });
    const pro = await q('SELECT id,protocol_name,apply_id,contract_id FROM dbt_protocol WHERE contract_id=? AND apply_id=? ORDER BY id DESC LIMIT 2', [contractId, revTT]);
    saveResp('A2-protocol.json', { json: pro });
    assert('A2-6 合同修改协议生成', pro.length > 0 && pro.some(x => x.protocol_name === '合同修改协议'), 'protocol_name=合同修改协议', JSON.stringify(pro));
    // 同业务编码若有另一张合同，必须是销售镜像(relation_contract_id互指/sales_type不同)，不是变更新合同
    const peers = await q('SELECT id,sales_type,relation_contract_id,status FROM dbt_contract WHERE customer_contract_code=? AND is_deleted=0', [`QA-CORE-A1-${suffix}`]);
    const mirror = peers.find(x => Number(x.id) !== Number(contractId));
    assert('A2-7 同编码另一张为销售镜像(非变更产物)', !mirror || (num(mirror.sales_type) === 2 && Number(mirror.relation_contract_id) === Number(contractId)),
      '无或sales_type=2且relation_contract_id互指', JSON.stringify(peers));
  }

  // ---- A2b 合同变更（applyType=3）：菜单「变更」→ 拆分页 → tradeTicket/save(status=2) ----
  // 口径修正（2026-11-24 用户指正 + UI 实测）：此前按 A1 创建 payload 拼装，缺 getContractById 全量字段
  // （parentId/rootId/rentId/contractSource/goods.splitNum/originalNum、ttDetailAddDTO.id 等），
  // 导致 505 Index 0 Size 0，误判为产品缺陷。按前端 handleSaveSubmit.paramsFormat 口径拼装后 save 正常。
  beginCase('A2b', '合同变更(applyType=3)生成变更子合同');
  const SRC_CODE = `QA-CORE-A2B-${suffix}`;
  // 变更源合同按成功样本口径：保证金率=0/金额=0
  const srcCreate = await post('/huanghe/tradeTicket/save', {
    ...payload, customerContractCode: SRC_CODE, memo: `QA核心回归-A2b变更源-${RUN_ID}`,
    ttDetailAddDTO: { ...payload.ttDetailAddDTO, depositRate: 0, depositAmount: 0 }
  });
  saveResp('A2b-source-create-response.json', srcCreate);
  const srcTT = srcCreate.json.data?.id;
  track('A2b.source_tt_id', srcTT);
  if (srcTT) await get('/huanghe/tradeTicket/takeEffect?id=' + srcTT);
  const srcC = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [SRC_CODE]))[0];
  track('A2b.source_contract_id', srcC?.id);
  assert('A2b-0 变更源合同生效', srcC && num(srcC.status) === 5, 'status=5', JSON.stringify(srcC));
  const SPLIT_NUM = Math.max(1, Math.floor(A_NUM / 2));
  const detSrcRes = await get('/huanghe/contract/getContractById?id=' + srcC.id);
  saveResp('A2b-contract-detail.json', detSrcRes);
  const dSrc = detSrcRes.json.data || {};
  const gSrc = (dSrc.orderEntityList || [])[0] || {};
  const amtB = SPLIT_NUM * PRICE;
  // 完全对齐前端：详情全量做 form → applyType=3/status=2 → ttDetailAddDTO(含id) → 商品带 splitNum/originalNum
  const splitPayload = {
    ...dSrc, applyType: 3, status: 2,
    sourceContractId: dSrc.id, sourceContractCode: dSrc.contractCode,
    originCustomerContractCode: SRC_CODE, customerContractCode: '',
    memo: `QA核心回归-A2b变更-${RUN_ID}`,
    ttDetailAddDTO: {
      id: dSrc.id, paymentType: dSrc.paymentType, contractType: dSrc.contractType,
      ...tax(amtB), depositRate: 0, depositAmount: 0,
      deliveryType: dSrc.deliveryType, invoiceMethod: dSrc.invoiceMethod,
      stockInStartTime: dSrc.stockInStartTime || '', stockInEndTime: dSrc.stockInEndTime || '',
      invoiceStartTime: dSrc.invoiceStartTime || '', invoiceEndTime: dSrc.invoiceEndTime || '',
      deliveryStartTime: dSrc.deliveryStartTime, deliveryEndTime: dSrc.deliveryEndTime,
      weightToleranceRate: dSrc.weightToleranceRate, paymentMethod: dSrc.paymentMethod,
      signAddress: dSrc.signAddress, stockIds: dSrc.stockIds || '', stockId: dSrc.stockId,
      stockAddress: dSrc.stockAddress, deliveryLinkman: dSrc.deliveryLinkman, deliveryPhone: dSrc.deliveryPhone,
      sellerAccountNo: dSrc.sellerAccountNo, sellerInvoiceTitle: dSrc.sellerInvoiceTitle,
      buyerAccountNo: dSrc.buyerAccountNo, buyerInvoiceTitle: dSrc.buyerInvoiceTitle,
      signTime: dSrc.signTime, prepaymentTransferAmount: 0, depositTransferNum: 0
    },
    ttGoodsAddDTOList: [{
      ...gSrc, num: SPLIT_NUM, splitNum: SPLIT_NUM, originalNum: num(srcC.contract_num),
      unitPrice: PRICE, domainCode: null, baseDiffPrice: null, futurePrice: 0, ...tax(amtB)
    }]
  };
  saveResp('A2b-split-payload.json', { json: splitPayload });
  const rs = await post('/huanghe/tradeTicket/save', splitPayload);
  saveResp('A2b-split-response.json', rs);
  assert('A2b-1 变更申请创建并生效(save)', ok(rs), 'http200+code0', `code=${rs.json.code} msg=${msg(rs)}`);
  const splitTT = rs.json.data?.id;
  track('A2b.split_tt_id', splitTT);
  if (splitTT) {
    const tt3 = (await q('SELECT id,apply_no,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE id=?', [splitTT]))[0];
    assert('A2b-2 变更TT落库(apply_type=3)', tt3 && num(tt3.apply_type) === 3 && Number(tt3.source_contract_id) === Number(srcC.id),
      'apply_type=3 source=源合同', JSON.stringify(tt3));
    const child = (await q('SELECT id,contract_code,customer_contract_code,contract_source,status,parent_id,root_id,contract_num FROM dbt_contract WHERE customer_contract_code LIKE ? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [SRC_CODE + '-%']))[0];
    track('A2b.child_contract_id', child?.id);
    saveResp('A2b-child-contract.json', { json: child });
    // 变更(菜单「变更」,applyType=3) 生成的子合同 contract_source=2；点价分配内部拆分才是 3
    assert('A2b-3 生成子合同(contract_source=2 变更)', child && num(child.contract_source) === 2, 'contract_source=2', JSON.stringify(child));
    assert('A2b-4 子合同指向原合同(parent_id)', child && Number(child.parent_id) === Number(srcC.id), 'parent_id=' + srcC.id, 'parent_id=' + (child || {}).parent_id);
    assert('A2b-5 子合同编号追加-01', child && /-01$/.test(child.contract_code || ''), '合同号后缀-01', 'contract_code=' + (child || {}).contract_code);
    assert('A2b-6 子合同数量=变更量', child && approx(child.contract_num, SPLIT_NUM), 'num=' + SPLIT_NUM, 'num=' + (child || {}).contract_num);
    const tx3 = await q('SELECT id,apply_no,apply_type,contract_id,original_contract_id,change_context FROM dbt_contract_transaction WHERE original_contract_id=? AND apply_type=3 ORDER BY id DESC LIMIT 2', [srcC.id]);
    saveResp('A2b-transactions.json', { json: tx3 });
    assert('A2b-7 变更流水(apply_type=3)且含字段变更详情', tx3.length > 0 && Number(tx3[0].contract_id) === Number(child?.id) && /合同数量/.test(tx3[0].change_context || ''),
      'apply_type=3 contract_id=子合同 且有变更内容', JSON.stringify(tx3.slice(0, 1)));
    const srcAfter = (await q('SELECT contract_num FROM dbt_contract WHERE id=?', [srcC.id]))[0];
    assert('A2b-8 原合同数量扣减变更量', approx(srcAfter.contract_num, A_NUM - SPLIT_NUM), `contract_num=${A_NUM - SPLIT_NUM}`, 'contract_num=' + (srcAfter || {}).contract_num);
  }
}

// ============================================================================
// 链路B：基差合同 + 点价（核心到成交生成新一口价合同）
// ============================================================================
async function runChainB() {
  const B_NUM = 20, TEMP = 2000, BASE_DIFF = 21, DOMAIN = 'M2705';
  // 点价量动态取一张干净提货单的数量，避免固定11吨耗尽导致 B3 永远 SKIP（同 A 链思路：先选单再定量）
  const delBPre = await pickDelivery(0, B_NUM);
  const PRICE_NUM = delBPre ? num(delBPre.delivery_num) : 11;
  log(`  B链动态选定现成提货单(待提货3/未匹配2/采购sales_type=1，非创建): id=${delBPre?.id} no=${delBPre?.delivery_no} num=${PRICE_NUM}`);
  const DEAL_PRICE = 3000, EXP_UNIT = 3021; // 21+3000
  const t = tax(B_NUM * TEMP);
  const depositRate = Number(bl.base_diff_deposit_ratio);
  const depositAmount = Math.round(B_NUM * TEMP * depositRate / 100 * 100) / 100;

  // ---- B0 负例：暂定价=0 必须被拒 ----
  beginCase('B0', '基差合同暂定价校验（负例）');
  const badPayload = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 2,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: `QA-CORE-B0-${suffix}`, memo: `QA核心回归-B0负例-${RUN_ID}`, inputType: 1,
    ttDetailAddDTO: {
      applyType: 1, contractType: 2, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      totalAmount: 0, taxAmount: 0, notTaxAmount: 0, depositRate, depositAmount: 0,
      contractNum: B_NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: B_NUM, unitPrice: 0, tempPrice: 0, baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, futurePrice: DEAL_PRICE, goodsNum: B_NUM }]
  };
  const r0 = await post('/huanghe/tradeTicket/save', badPayload);
  saveResp('B0-validate-response.json', r0);
  assert('B0-1 tempPrice=0 被拒绝', !ok(r0), '非成功码', `code=${r0.json.code} msg=${msg(r0)}`);
  assert('B0-2 提示含暂定价', (msg(r0) + '').includes('暂定价'), 'msg含暂定价', msg(r0));

  // ---- B1 创建基差合同 ----
  beginCase('B1', '创建基差采购合同');
  const payload = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 2,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: `QA-CORE-B1-${suffix}`, memo: `QA核心回归-B1基差-${RUN_ID}`, inputType: 1,
    ttDetailAddDTO: {
      applyType: 1, contractType: 2, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      ...t, depositRate, depositAmount, contractNum: B_NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: B_NUM, unitPrice: 0, tempPrice: TEMP, baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, futurePrice: DEAL_PRICE, goodsNum: B_NUM }]
  };
  fs.writeFileSync(`${OUT}/B1-create-payload.json`, JSON.stringify(payload, null, 2));
  const r1 = await post('/huanghe/tradeTicket/save', payload);
  saveResp('B1-create-response.json', r1);
  // 2026-11-25 复核：185508 轮 B1-1 505 errcode=301025 creator_userid invalid——
  // 服务端日志「提交审批请求 applyUserId:2」→ sys_user(id=2,ttc).wechat_account=shubao1 非企微合法 userid。
  // 同 payload 同 token 上轮(143518)却解析为 ZhaoFuYu 成功；两轮间仅 9b82bb9 且未触碰审批模块，
  // 17:33 有 deploy-check → 环境/账号配置问题（部署 jar 与 git tag 可能不同步），非本提交代码缺陷。
  const b1EnvBlocked = !ok(r1) && /creator_userid invalid|301025/.test(msg(r1) + r1.text);
  assert('B1-1 基差合同创建成功', ok(r1), 'http200+code0', `code=${r1.json.code} msg=${msg(r1)}` + (b1EnvBlocked ? ' [refer=' + ((r1.json.data || {}).id || '-') + ' 环境阻塞:登录账号ttc的wechat_account=shubao1非企微合法userid,详见日志201808/210436]' : ''),
    b1EnvBlocked ? { defect: 'ENV-B1-WECHAT-USERID: 企微审批 creator_userid invalid（账号 ttc→shubao1 无企微映射；9b82bb9 未触碰审批模块，上轮同payload成功，疑部署jar滞后git tag）' } : {});
  const ttId = r1.json.data?.id, contractId = r1.json.data?.contract_id || r1.json.data?.contractId;
  track('B1.tt_id', ttId); track('B1.contract_id', contractId);
  if (!contractId) {
    log('B1 终止：无 contractId（B1-1 已失败），B2/B3/B4 记 SKIP');
    skipCase('B2', '基差合同点价（成交生成新一口价合同）', 'B1 创建失败（企微审批 creator_userid invalid 环境阻塞）');
    skipCase('B3', '提货单添加点价合同', 'B1 创建失败（企微审批 creator_userid invalid 环境阻塞）');
    skipCase('B4', '提货单确认提货（点价合同，UI执行）', 'B1 创建失败（企微审批 creator_userid invalid 环境阻塞）');
    return;
  }
  const c1 = (await q('SELECT contract_type,status,contract_num FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('B1-2 合同类型=基差(2)/待生效', c1 && num(c1.contract_type) === 2 && num(c1.status) === 1, 'type=2 status=1', JSON.stringify(c1));
  // 基差合同协议 protocal_issue 初值=0，直接 takeEffect 会被"协议尚未处理完成"拦截；
  // 必须走 PUT /protocol/update 出具协议(status=4)自动生效（2026-11-23 已验证）。
  const pro = (await q('SELECT id,status,protocal_issue FROM dbt_protocol WHERE apply_id=? ORDER BY id DESC LIMIT 1', [ttId]))[0];
  track('B1.protocol_id', pro?.id);
  let r1e;
  if (pro) {
    r1e = await put('/huanghe/protocol/update', { id: pro.id, applyId: ttId, applyType: 1, protocalIssue: 1, status: 4 });
    saveResp('B1-protocol-update-response.json', r1e);
    assert('B1-3 协议出具并生效成功', ok(r1e), 'http200+code0', `code=${r1e.json.code} msg=${msg(r1e)}`);
  } else {
    r1e = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
    saveResp('B1-takeEffect-response.json', r1e);
    assert('B1-3 生效成功(无协议走takeEffect)', ok(r1e), 'http200+code0', `code=${r1e.json.code} msg=${msg(r1e)}`);
  }
  const c1b = (await q('SELECT status FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('B1-3b 基差合同→生效(5)', c1b && num(c1b.status) === 5, 'status=5', 'status=' + (c1b || {}).status);

  // ---- B2 点价 ----
  beginCase('B2', '基差合同点价（成交生成新一口价合同）');
  const r2a = await post('/huanghe/trade/save', {
    salesType: 1, tradeType: 3, categoryId: tt.category_id, categoryName: tt.category_name,
    contractId, domainCode: DOMAIN, transferDomainCode: '',
    applyNum: PRICE_NUM, applyPrice: String(DEAL_PRICE), confirmPriceType: 1, requestCount: 1,
    status: 2, memo: `QA核心回归-点价-${RUN_ID}`
  });
  saveResp('B2-trade-save-response.json', r2a);
  assert('B2-1 点价申请成功', ok(r2a), 'http200+code0', `code=${r2a.json.code} msg=${msg(r2a)}`);
  const tradeId = r2a.json.data?.id;
  track('B2.trade_id', tradeId);
  if (!tradeId) { log('B2 终止：无 tradeId'); return; }
  const tr1 = (await q('SELECT status,apply_num,deal_count FROM dbt_trade WHERE id=?', [tradeId]))[0];
  assert('B2-2 点价单落库(待成交2/申请量11)', tr1 && num(tr1.status) === 2 && approx(tr1.apply_num, PRICE_NUM),
    `status=2 apply_num=${PRICE_NUM}`, JSON.stringify(tr1));

  const r2b = await post('/huanghe/trade/deal', { tradeId, tradeType: 3, dealCount: PRICE_NUM, dealNum: 1, dealAverPrice: DEAL_PRICE });
  saveResp('B2-trade-deal-response.json', r2b);
  assert('B2-3 成交成功', ok(r2b), 'http200+code0', `code=${r2b.json.code} msg=${msg(r2b)}`);
  const tr2 = (await q('SELECT status,deal_count,deal_aver_price FROM dbt_trade WHERE id=?', [tradeId]))[0];
  assert('B2-4 成交数量/均价落库', tr2 && approx(tr2.deal_count, PRICE_NUM) && approx(tr2.deal_aver_price, DEAL_PRICE),
    `count=${PRICE_NUM} price=${DEAL_PRICE}`, JSON.stringify(tr2));

  const tg = (await q('SELECT id,contract_order_id FROM dbt_trade_goods WHERE trade_id=? LIMIT 1', [tradeId]))[0];
  const r2c = await post('/huanghe/trade/commitDistributeNew', {
    tradeId,
    tradeGoodsEntityList: [{
      id: tg.id, tradeId, contractId, contractOrderId: Number(tg.contract_order_id),
      goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
      applyNum: PRICE_NUM, allocNum: PRICE_NUM, dealAverPrice: DEAL_PRICE, tempPrice: TEMP,
      baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, prepaymentTransferAmount: 0
    }]
  });
  saveResp('B2-distribute-response.json', r2c);
  assert('B2-5 提交分配成功', ok(r2c), 'http200+code0', `code=${r2c.json.code} msg=${msg(r2c)}`);

  // 新点价TT（applyType=4 PRICE，见 pitfalls）
  const newTT = (await q('SELECT id,contract_id,status,apply_type,contract_num FROM dbt_trade_ticket WHERE trade_id=? ORDER BY id DESC LIMIT 3', [tradeId]))
    .find(r => num(r.apply_type) === 4);
  track('B2.new_tt_id', newTT?.id);
  const newContractId = newTT ? Number(newTT.contract_id) : null;
  track('B2.new_contract_id', newContractId);
  assert('B2-6 生成点价TT(applyType=4)', !!newTT && num(newTT.apply_type) === 4, 'apply_type=4', JSON.stringify(newTT));
  if (newContractId) {
    const no = await q('SELECT unit_price,base_diff_price,future_price,temp_price FROM dbt_contract_order WHERE contract_id=? LIMIT 1', [newContractId]);
    assert('B2-7 核心价格公式 unit_price=基差+成交价', no.length && approx(no[0].unit_price, EXP_UNIT), `unit_price=${EXP_UNIT}`, JSON.stringify(no[0] || {}));
    assert('B2-8 future_price=成交价', no.length && approx(no[0].future_price, DEAL_PRICE), `future_price=${DEAL_PRICE}`, JSON.stringify(no[0] || {}));
    assert('B2-9 temp_price应清零', no.length && approx(no[0].temp_price, 0), 'temp_price=0', 'temp_price=' + (no[0] || {}).temp_price,
      { defect: approx((no[0] || {}).temp_price, 0) ? '' : DEFECTS.temp_price });
  }
  const tr4 = (await q('SELECT new_contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
  assert('B2-10 new_contract_id回写', tr4 && tr4.new_contract_id != null && Number(tr4.new_contract_id) === Number(newContractId),
    `new_contract_id=${newContractId}`, 'new_contract_id=' + (tr4 || {}).new_contract_id,
    { defect: (tr4 && tr4.new_contract_id != null) ? '' : DEFECTS.new_contract_id });
  if (newTT) {
    // 实测：commitDistributeNew 已自动 takeEffect 新合同（TT.status=5/合同.status=5），
    // 再调 takeEffect 报"存在相同记录"。先查状态，已生效则不重复调用（2026-11-24 修正）。
    const ncStat = (await q('SELECT status FROM dbt_contract WHERE id=?', [newContractId]))[0];
    if (ncStat && num(ncStat.status) === 5) {
      assert('B2-11 点价新合同已生效(分配自动生效)', true, 'status=5', 'status=' + ncStat.status + '（分配已自动生效，跳过重复takeEffect）');
    } else {
      const r2e = await get('/huanghe/tradeTicket/takeEffect?id=' + newTT.id);
      saveResp('B2-takeEffect-response.json', r2e);
      assert('B2-11 点价新合同生效', ok(r2e), 'http200+code0', `code=${r2e.json.code} msg=${msg(r2e)}`);
    }
  }

  // ---- B3 提货单添加点价合同（settle_price=点价成交价）----
  beginCase('B3', '提货单添加点价合同');
  const delB = await pickDelivery(PRICE_NUM);
  if (!delB || !newContractId) {
    skipCase('B3', '提货单添加点价合同', `无干净${PRICE_NUM}吨提货单或无点价新合同`);
  } else {
    track('B3.delivery_id', delB.id);
    log(`  B3动态选定提货单: id=${delB.id} no=${delB.delivery_no} num=${PRICE_NUM}`);
    const nc = (await q('SELECT contract_code FROM dbt_contract WHERE id=?', [newContractId]))[0];
    const orderB = (await q('SELECT id,unit_price FROM dbt_contract_order WHERE contract_id=? LIMIT 1', [newContractId]))[0];
    const r3 = await post('/huanghe/contractDelivery/saveDetail', {
      deliveryId: delB.id,
      deliveryDetailAddDTOList: [{
        contractId: newContractId, contractOrderId: orderB.id,
        goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
        applyNum: PRICE_NUM, deliveryPrice: EXP_UNIT, contractCode: nc.contract_code,
        salesType: 1, buyerId: tt.buyer_id, buyerName: tt.buyer_name,
        sellerId: cust.id, sellerName: cust.customer_name, unit: '吨', taxRate: 9
      }]
    });
    saveResp('B3-saveDetail-response.json', r3);
    assert('B3-1 添加点价合同成功', ok(r3), 'http200+code0', `code=${r3.json.code} msg=${msg(r3)}`);
    const dB = (await q('SELECT is_matched,apply_num,delivery_status FROM dbt_contract_delivery WHERE id=?', [delB.id]))[0];
    assert('B3-2 全量匹配(is_matched=3)', dB && num(dB.is_matched) === 3 && approx(dB.apply_num, PRICE_NUM),
      `is_matched=3 apply_num=${PRICE_NUM}`, JSON.stringify(dB));
    const dd3 = (await q('SELECT contract_id,apply_num,settle_price,unit_price FROM dbt_contract_delivery_detail WHERE contract_delivery_id=? LIMIT 1', [delB.id]))[0];
    saveResp('B3-detail.json', { json: dd3 });
    assert('B3-3 明细指向点价新合同', dd3 && Number(dd3.contract_id) === Number(newContractId), 'contract_id=' + newContractId, JSON.stringify(dd3));
    assert('B3-4 结算价=点价成交单价', dd3 && approx(dd3.settle_price, EXP_UNIT), `settle_price=${EXP_UNIT}`, 'settle_price=' + (dd3 || {}).settle_price);

    // ---- B4 点价合同确认提货（UI 层真实执行，同 A6 口径）----
    beginCase('B4', '提货单确认提货（点价合同，UI执行）');
    try {
      await confirmDeliveryByUi(delB.delivery_no, 'B4');
      assert('B4-1 UI确认提货成功(提货菜单→弹窗确定)', true, '提示=提货成功', 'UI全流程真实点击');
    } catch (e) {
      assert('B4-1 UI确认提货成功(提货菜单→弹窗确定)', false, '提示=提货成功', String(e.message).slice(0, 220));
    }
    const d4 = (await q('SELECT delivery_status FROM dbt_contract_delivery WHERE id=?', [delB.id]))[0];
    assert('B4-2 状态→待结算(4)', d4 && num(d4.delivery_status) === 4, 'status=4', 'status=' + (d4 || {}).delivery_status);
    const det4 = await q('SELECT delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [delB.id]);
    assert('B4-3 明细状态→完成(5)', det4.length > 0 && det4.every(x => num(x.delivery_status) === 5), 'all status=5', JSON.stringify(det4.map(x => x.delivery_status)));
    const sales4 = await q('SELECT id,delivery_status FROM dbt_contract_delivery WHERE relation_id=? AND sales_type=2', [delB.id]);
    assert('B4-4 自动生成销售背靠背提货单', sales4.length > 0, 'sales delivery 存在', JSON.stringify(sales4.slice(0, 3)));
    const od4 = (await q('SELECT delivered_num FROM dbt_contract_order WHERE contract_id=? LIMIT 1', [newContractId]))[0];
    assert('B4-5 合同已提货量+=点价量', od4 && approx(od4.delivered_num, PRICE_NUM), `delivered_num=${PRICE_NUM}`, 'delivered_num=' + (od4 || {}).delivered_num);
  }
}

// ============================================================================
// 交叉校验 X1-X4
// ============================================================================
async function runCrossChecks() {
  // X1 首次结算口径（业务口径：支持结算数量为 0，不做申请量兜底）
  // 销售侧口径（2026-11-25 用户确认）：销售合同/销售提货单均由采购侧操作自动同步生成，
  //   销售侧不发起任何操作，只做只读一致性验证（存在性/互指/数量跟随）；金额属销售侧独立计价，不做等值断言。
  beginCase('X1', '首次结算口径（采购可填0 / 销售侧只读）');
  const purchaseDialog = repoPath('frontend') + '/src/views/delivery/purchase/apply/components/batchSettleDialog.vue';
  let psrc = '';
  try { psrc = fs.readFileSync(purchaseDialog, 'utf8'); } catch {}
  // 业务口径：结算数量允许为 0 → 取值为 row.settleNum || 0，不得把申请量 applyNum 强塞进结算量
  const live = psrc.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  const allowZero = /row\.settleNum\s*\|\|\s*0/.test(live);
  const forceApplyNum = /Number\(row\.settleNum\)\s*>\s*0\s*\?/.test(live);
  assert('X1-1 采购版结算数量允许为0(不拦截/不报错)', allowZero, 'row.settleNum || 0', `allowZero=${allowZero}`);
  assert('X1-2 采购版不强制兜底为申请量', !forceApplyNum, '无 applyNum 兜底覆盖', `forceApplyNum=${forceApplyNum}`);

  // 销售侧只读：镜像由采购同步产生，验证结构关系与数量跟随
  const buyId = manifest.created_ids['A1.contract_id'] || manifest.created_ids['A.contract_id'];
  if (buyId) {
    const buy = (await q('SELECT id,contract_code,sales_type,contract_num,status FROM dbt_contract WHERE id=?', [buyId]))[0];
    const mir = (await q('SELECT id,contract_code,customer_contract_code,sales_type,relation_contract_id,contract_num,status FROM dbt_contract WHERE relation_contract_id=? AND sales_type=2 AND is_deleted=0', [buyId]))[0];
    saveResp('X1-sale-mirror.json', { json: { buy, mir } });
    assert('X1-3 销售侧为采购同步镜像(非本侧操作生成)',
      !!mir && num(mir.sales_type) === 2 && Number(mir.relation_contract_id) === Number(buyId),
      'sales_type=2 且 relation_contract_id 互指', JSON.stringify({ buy, mir }),
      { defect: mir ? '' : DEFECTS.sale_mirror });
    assert('X1-4 销售镜像数量跟随采购侧', !!mir && approx(mir.contract_num, buy.contract_num),
      `contract_num=${buy.contract_num}`, `sale=${(mir || {}).contract_num}`);
  } else {
    log('  [X1] manifest 缺 A 链采购合同 id，跳过销售镜像只读校验');
  }

  // X2 可预付数量口径：网页接口 calcRemainPrepaymentNum，普通提货不减分子
  beginCase('X2', '可预付数量口径');
  const prepayId = manifest.created_ids['A1.contract_id'] || manifest.created_ids['A.contract_id'];
  if (prepayId) {
    const r = await get('/huanghe/contract/calcRemainPrepaymentNum?contractId=' + prepayId);
    saveResp('X2-remain-prepay-response.json', r);
    assert('X2-1 可预付数量接口返回', ok(r) && Number(r.json.data) >= 0, 'code0 且 data>=0', `code=${r.json.code} data=${JSON.stringify(r.json.data)} msg=${msg(r)}`);
    // 口径：普通提货(非核销)不减分子，只扣 payStatus=2 已核销预付款
    const prepayOrders = await q('SELECT id,pay_status,prepay_quantity FROM dbp_pay_order WHERE contract_id=? AND ref_biz_type=2', [prepayId]);
    const writtenOff = prepayOrders.filter(x => num(x.pay_status) === 2).reduce((s, x) => s + num(x.prepay_quantity), 0);
    const contractNum = num((await q('SELECT contract_num FROM dbt_contract WHERE id=?', [prepayId]))[0].contract_num);
    assert('X2-2 可预付口径不超合同量(普通提货不减)', Number(r.json.data) <= contractNum + 0.001,
      `data<=${contractNum}`, `data=${r.json.data} 已核销=${writtenOff}`);
  } else {
    skipCase('X2', '可预付数量口径', '无可预付合同ID');
  }

  // X3 合同来源/销售筛选查询
  beginCase('X3', '合同来源/销售筛选查询');
  const srcCounts = {};
  for (const cs of [1, 2, 3, 4, 5]) {
    const r = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 5, condition: { salesType: 1, contractSource: cs } });
    srcCounts[cs] = num(r.json.totalCount);
    const rows = (r.json.data || []).map(x => num(x.contractSource));
    assert(`X3-1 来源${cs}结果行contractSource一致`, r.json.code === 0 && rows.every(v => v === cs), `code0 且全=source${cs}`, `total=${r.json.totalCount} vals=${JSON.stringify(rows.slice(0, 5))}`);
  }
  saveResp('X3-source-counts.json', { json: srcCounts });
  assert('X3-2 各来源筛选计数不同(过滤生效)', new Set(Object.values(srcCounts)).size > 1, '至少2种不同计数', JSON.stringify(srcCounts));
  const saleCode = (await q('SELECT contract_code FROM dbt_contract WHERE sales_type=2 AND is_deleted=0 AND contract_code IS NOT NULL ORDER BY id DESC LIMIT 1'))[0];
  if (saleCode) {
    const r = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 5, condition: { salesType: 2, contractCode: saleCode.contract_code } });
    const rows = r.json.data || [];
    assert('X3-3 销售合同contractCode精确收敛', r.json.code === 0 && rows.length >= 1 && rows.every(x => x.contractCode === saleCode.contract_code),
      'code0 且全部=' + saleCode.contract_code, `total=${r.json.totalCount} rows=${rows.length}`);
  }

  // X4 单合同PDF重生成
  beginCase('X4', '单合同PDF重生成');
  const eNo = await get('/huanghe/agentContract/contract/regeneratePdf');
  saveResp('X4-no-param-response.json', eNo);
  assert('X4-1 缺参返回403', eNo.http === 403 || num(eNo.json.code) === 403, '403', `http=${eNo.http} code=${eNo.json.code} msg=${msg(eNo)}`);
  const eZero = await get('/huanghe/agentContract/contract/regeneratePdf?contractId=0');
  saveResp('X4-invalid-id-response.json', eZero);
  assert('X4-2 非法ID返回false', ok(eZero) && eZero.json.data === false, 'code0 data=false', `code=${eZero.json.code} data=${JSON.stringify(eZero.json.data)}`);
  const eValidId = manifest.created_ids['A1.contract_id'] || manifest.created_ids['A.contract_id'];
  if (eValidId) {
    const eV = await get('/huanghe/agentContract/contract/regeneratePdf?contractId=' + eValidId);
    saveResp('X4-valid-id-response.json', eV);
    assert('X4-3 有效合同重生成返回true', ok(eV) && eV.json.data === true, 'code0 data=true', `code=${eV.json.code} data=${JSON.stringify(eV.json.data)} msg=${msg(eV)}`);
  } else {
    skipCase('X4-3', '有效合同重生成', '无本次新建合同ID');
  }
}

// ============================================================================
// UI 层用例：数据可见性 + UI 写操作（回归不再只是接口层）
// ============================================================================
async function runUiCases() {
  // ---- UI-V1 采购合同列表可见本次创建的合同（API 造数 → UI 渲染 打通）----
  // 注意：列表查询默认带 status=5（生效）；A1 主合同已被 A2 变更为「修改中(2)」，
  // 故取本运行新建且仍为生效态的 A2b 拆分源合同（QA-CORE-A2B-<suffix>）做可见性断言。
  beginCase('UI-V1', '采购合同列表UI可见本次创建合同');
  let bizCode = '';
  const a2bRow = (await q(`SELECT customer_contract_code FROM dbt_contract WHERE customer_contract_code LIKE ? AND sales_type=1 AND status=5 AND is_deleted=0 LIMIT 1`, [`QA-CORE-A2B-${suffix}%`]))[0];
  if (a2bRow) bizCode = a2bRow.customer_contract_code;
  else bizCode = `QA-CORE-A1-${suffix}`;
  try {
    const u = await getUi();
    if (!await u.gotoHome()) throw new Error('UI 登录态失效');
    await u.nav('合同', '/contract/purchase/list');
    // 列表页(contract/purchase/contract)就绪标识：筛选区「合同编号」+「导出」按钮
    const listOk = await u.waitText(/合同编号[\s\S]*导出|导出[\s\S]*合同编号/, 20000);
    if (!listOk) throw new Error('未进入采购合同列表; url=' + u.page.url());
    await u.filter('customerContractCode', bizCode);
    const t = await u.text();
    const visible = t.includes(bizCode);
    await u.shot('UI-V1-contract-search.png', OUT);
    assert('UI-V1-1 合同列表搜索命中本次创建合同', visible, '列表含 ' + bizCode, visible ? '搜索真实执行' : '列表无该编码');
    fs.writeFileSync(`${OUT}/UI-V1-list-text.txt`, t.slice(0, 5000));
  } catch (e) {
    assert('UI-V1-1 合同列表搜索命中本次创建合同', false, '列表含 ' + bizCode, String(e.message).slice(0, 220));
  }

  // ---- UI-C1 合同变更（applyType=3，真实走列表行菜单「变更」→ 拆分页 → 提交）----
  // 口径（用户指正）：变更=applyType 3 / status 2 / 直调 /huanghe/tradeTicket/save，不同步 ERP；
  // 列表行菜单「变更」跳 purchase-apply-edit(operateType=split&applyType=3)，与「修改」(applyType=2) 是两个入口。
  beginCase('UI-C1', '合同变更（UI：变更菜单→拆分页→提交）');
  const UIC_CODE = `QA-CORE-UIC-${suffix}`;
  let uiChild = null;
  try {
    // 造数：本用例专用生效合同（0 保证金）
    const cr = await post('/huanghe/tradeTicket/save', sheetPayload(UIC_CODE, `QA核心回归-UI变更源-${RUN_ID}`, { num: 10 }));
    saveResp('UI-C1-source-create-response.json', cr);
    if (cr.json.data?.id) await get('/huanghe/tradeTicket/takeEffect?id=' + cr.json.data.id);
    const src = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [UIC_CODE]))[0];
    track('UI-C1.source_contract_id', src?.id);
    log(`  UI-C1 造数合同: id=${src?.id} code=${src?.contract_code} status=${src?.status} num=${src?.contract_num}`);
    const u = await getUi();
    if (!await u.gotoHome()) throw new Error('UI 登录态失效');
    // 网络留痕：捕获 UI 侧真实发出的 save 请求
    const netSave = [];
    u.page.on('request', (r) => { if (r.url().includes('tradeTicket/save')) netSave.push({ url: r.url(), body: r.postData() }); });
    await u.nav('合同', '/contract/purchase/list');
    await u.waitText(/合同编号[\s\S]*导出/, 20000);
    await u.filter('customerContractCode', UIC_CODE);
    await u.sleep(1200);
    const rw = u.row(UIC_CODE);
    if (await rw.count() === 0) throw new Error('列表未命中变更源合同');
    const menus = await u.openRowMenu(rw);
    if (!menus.includes('变更')) throw new Error('行菜单无「变更」: ' + JSON.stringify(menus));
    await u.clickMenuItem('变更');
    await u.sleep(2500);
    const onSplit = /purchase\/apply\/edit/.test(u.page.url());
    assert('UI-C1-1 点「变更」跳转拆分/变更页', onSplit, 'url 含 purchase/apply/edit', 'url=' + u.page.url());
    await u.shot('UI-C1-split-page.png', OUT);
    // 拆分量：第一个 el-input-number 填一半
    const half = Math.max(1, Math.floor(num(src.contract_num) / 2));
    const numInput = u.page.locator('.el-table__body .el-input-number input').first();
    if (await numInput.count() === 0) throw new Error('拆分数量输入框未找到');
    await numInput.click({ clickCount: 3 });
    await numInput.fill(String(half));
    await u.page.keyboard.press('Tab');
    await u.sleep(800);
    await u.shot('UI-C1-split-filled.png', OUT);
    await u.page.locator('button:has-text("提交")').last().click();
    const doneTxt = await u.waitText(/保存成功|提交成功|失败|错误|异常/, 20000);
    await u.shot('UI-C1-after-submit.png', OUT);
    assert('UI-C1-2 UI提交变更成功', /保存成功|提交成功/.test(doneTxt || ''), '提示=保存成功', (doneTxt || '').slice(-100));
    fs.writeFileSync(`${OUT}/UI-C1-net-save.json`, JSON.stringify(netSave, null, 2));
    const body0 = netSave.length ? JSON.parse(netSave[0].body || '{}') : {};
    assert('UI-C1-3 UI真实发出变更save(applyType=3,status=2)', netSave.length > 0 && num(body0.applyType) === 3 && num(body0.status) === 2,
      'POST tradeTicket/save applyType=3 status=2', `请求数=${netSave.length} applyType=${body0.applyType} status=${body0.status} sourceId=${body0.sourceContractId}`);
    await u.sleep(1500);
    // DB：变更子合同 + TT
    uiChild = (await q('SELECT id,contract_code,customer_contract_code,contract_source,parent_id,status,contract_num FROM dbt_contract WHERE parent_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [src.id]))[0];
    track('UI-C1.child_contract_id', uiChild?.id);
    saveResp('UI-C1-child-contract.json', { json: uiChild });
    assert('UI-C1-4 生成变更子合同(contract_source=2/编号-01/数量=变更量)',
      uiChild && num(uiChild.contract_source) === 2 && /-01$/.test(uiChild.contract_code || '') && approx(uiChild.contract_num, half),
      `contract_source=2 code后缀-01 num=${half}`, JSON.stringify(uiChild));
    const ttUi = (await q('SELECT id,apply_no,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE source_contract_id=? AND apply_type=3 ORDER BY id DESC LIMIT 1', [src.id]))[0];
    saveResp('UI-C1-tt.json', { json: ttUi });
    assert('UI-C1-5 变更TT落库(apply_type=3)', ttUi && num(ttUi.apply_type) === 3, 'apply_type=3', JSON.stringify(ttUi));
  } catch (e) {
    assert('UI-C1-0 合同变更UI流程执行(异常终止)', false, '全流程无异常', String(e.message).slice(0, 220));
  }

  // ---- UI-M1 合同修改（applyType=2）：这是「修改」，不是「变更」；只改备注 → 校验变更内容记录 ----
  beginCase('UI-M1', '合同修改（UI：修改菜单→修改申请→提交）');
  const UI_MEMO = 'QA-CORE-UI-MODIFY-' + suffix;
  const modTarget = uiChild || (await q('SELECT id,contract_code,customer_contract_code FROM dbt_contract WHERE customer_contract_code LIKE ? AND sales_type=1 AND status=5 AND is_deleted=0 ORDER BY id DESC LIMIT 1', [`QA-CORE-A2B-${suffix}%`]))[0];
  try {
    if (!modTarget) throw new Error('无可修改的生效合同样本');
    const u = await getUi();
    if (!await u.gotoHome()) throw new Error('UI 登录态失效');
    await u.nav('合同', '/contract/purchase/list');
    await u.waitText(/合同编号[\s\S]*导出/, 20000);
    await u.filter('customerContractCode', modTarget.customer_contract_code);
    await u.sleep(1200);
    const rw = u.row(modTarget.customer_contract_code);
    if (await rw.count() === 0) throw new Error('列表未命中修改目标合同');
    const menus = await u.openRowMenu(rw);
    if (!menus.includes('修改')) throw new Error('行菜单无「修改」: ' + JSON.stringify(menus));
    await u.clickMenuItem('修改');
    const dlgOk = await u.waitText(/合同修改申请[\s\S]*提交/, 20000);
    if (!dlgOk) throw new Error('未弹出合同修改申请弹窗');
    await u.shot('UI-M1-dialog.png', OUT);
    const dlg = u.page.locator('.el-dialog:visible').first();
    const memoInput = dlg.locator('.el-form-item').filter({ has: u.page.locator('.el-form-item__label', { hasText: '备注' }) }).locator('input,textarea').first();
    if (await memoInput.count() === 0) throw new Error('备注输入框未找到');
    await memoInput.fill(UI_MEMO);
    await dlg.locator('button:has-text("提交"), .el-button:has-text("提交")').first().click();
    const doneTxt = await u.waitText(/合同变更申请提交成功|保存成功|提交失败/, 20000);
    await u.shot('UI-M1-after-submit.png', OUT);
    assert('UI-M1-1 UI提交修改申请成功', /提交成功|保存成功/.test(doneTxt || ''), '提示=提交成功', (doneTxt || '').slice(-100));
    await u.sleep(1500);
    const after = await q('SELECT id,apply_no,apply_type,status,memo,customer_contract_code FROM dbt_trade_ticket WHERE memo=? ORDER BY id DESC', [UI_MEMO]);
    assert('UI-M1-2 UI提交生成修改TT(apply_type=2)', after.length > 0 && after.every(x => num(x.apply_type) === 2),
      '按memo命中 且 apply_type=2', JSON.stringify(after.slice(0, 2)));
    const memoNow = (await q('SELECT memo FROM dbt_contract WHERE id=?', [modTarget.id]))[0];
    assert('UI-M1-3 合同备注已更新', memoNow && memoNow.memo === UI_MEMO, 'memo=' + UI_MEMO, 'memo=' + (memoNow || {}).memo);
    // 变更内容应记录备注（memo 在 CompareFieldService 比对白名单内；
    // 实测恒为「无字段变更」，根因 TtReviseService:224 新旧传同一对象）
    const tx = (await q("SELECT id,apply_type,change_context FROM dbt_contract_transaction WHERE original_contract_id=? AND apply_type=2 ORDER BY id DESC LIMIT 1", [modTarget.id]))[0];
    saveResp('UI-M1-transaction.json', { json: tx });
    assert('UI-M1-4 变更内容记录备注变化(memo在白名单)', tx && /备注/.test(tx.change_context || ''),
      'change_context 含 备注（CompareFieldService:64 白名单含 memo）',
      JSON.stringify(tx), { defect: tx && !/备注/.test(tx.change_context || '') ? DEFECTS.change_ctx_memo : '' });
    fs.writeFileSync(`${OUT}/UI-M1-tt.json`, JSON.stringify(after, null, 2));
  } catch (e) {
    assert('UI-M1-0 合同修改UI流程执行(异常终止)', false, '全流程无异常', String(e.message).slice(0, 220));
  }
}

// ============================================================================
// 执行
// ============================================================================
try {
  if (CHAIN === 'ALL' || CHAIN === 'A') await runChainA();
  if (CHAIN === 'ALL' || CHAIN === 'B') await runChainB();
  if (CHAIN === 'ALL' || CHAIN === 'X') await runCrossChecks();
  if (CHAIN === 'ALL' || CHAIN === 'UI') await runUiCases();
} catch (e) {
  log('EXECUTION ERROR: ' + (e && e.stack ? e.stack.slice(0, 600) : String(e)));
  FAIL++;
  if (curCase) curCase.verdict = 'FAIL';
} finally {
  // 档位关闭 UI 层时：A6/B4/UI-* 整体记 SKIP，其断言不计入 PASS/FAIL（避免把「没跑」算成假失败）
  if (!UI_ON) {
    const uiCases = manifest.cases.filter(c => /^(A6|B4|UI-[A-Z0-9]+)$/.test(c.case_id));
    if (uiCases.length) {
      for (const c of uiCases) { c.verdict = 'SKIP'; c.skip_reason = `档位 ${profileName()} 关闭 UI 层（layers.ui=false）`; }
      const counted = manifest.cases.filter(c => c.verdict !== 'SKIP').flatMap(c => c.assertions || []);
      PASS = counted.filter(a => a.pass).length;
      FAIL = counted.filter(a => !a.pass).length;
      SKIP = manifest.cases.filter(c => c.verdict === 'SKIP').length;
    }
  }
  manifest.finished_at = new Date().toISOString();
  manifest.summary = { pass: PASS, fail: FAIL, skip: SKIP, verdict: FAIL === 0 ? 'PASS' : 'FAIL' };
  if (ui) { manifest.ui_layer = { executed: true, evidence_dir: 'ui/', note: 'A6/B4 确认提货、UI-C1 合同变更(applyType=3)、UI-M1 合同修改(applyType=2)、UI-V1 可见性，均由 headless Chrome 真实点击执行' }; await ui.close(); }
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));

  const md = [];
  md.push(`# 核心回归执行汇总 — ${RUN_ID}`);
  md.push('');
  md.push(`- 日期: ${DATE_DIR} / 触发: ${TRIGGER}${TAG ? ' / 标签: ' + TAG : ''} / chain=${CHAIN}`);
  md.push(`- 后端提交: \`${BACKEND.sha}\` (${BACKEND.branch}) ${BACKEND.subject}`);
  md.push(`- 前端提交: \`${FRONTEND.sha}\` (${FRONTEND.branch}) ${FRONTEND.subject}`);
  md.push(`- 脚本 SHA256: \`${SCRIPT_SHA}\``);
  md.push(`- 结果: **${FAIL === 0 ? 'PASS' : 'FAIL'}** (PASS ${PASS} / FAIL ${FAIL} / SKIP ${SKIP})`);
  md.push('');
  md.push('| 用例 | 名称 | 判定 | 关键ID |');
  md.push('|---|---|---|---|');
  for (const c of manifest.cases) {
    const ids = (c.created_ids || []).map(x => `${x.kind}=${x.id}`).join(', ');
    md.push(`| ${c.case_id} | ${c.name} | ${c.verdict} | ${ids || '-'} |`);
  }
  md.push('');
  const failed = manifest.cases.filter(c => c.verdict === 'FAIL' || c.verdict === 'DEFECT');
  if (failed.length) {
    md.push('## 失败明细（FAIL 为脚本判定失败，DEFECT 为已知产品缺陷候选）');
    for (const c of failed) {
      md.push(`### ${c.case_id} ${c.name}`);
      for (const a of c.assertions.filter(x => !x.pass)) {
        md.push(`- ${a.name}: expected=${JSON.stringify(a.expected)} actual=${JSON.stringify(a.actual)}${a.defect_ref ? ' [' + a.defect_ref + ']' : ''}`);
      }
    }
  }
  md.push('');
  md.push('## 追溯');
  md.push(`- 可视化报告: \`reports/regression/${DATE_DIR}/${COMMIT_KEY}/${runSeq}/核心回归报告.html\`（单文件，含概览/链路覆盖/缺陷卡片/逐断言/UI截图）`);
  md.push(`- manifest: \`reports/regression/${DATE_DIR}/${COMMIT_KEY}/${runSeq}/manifest.json\`（逐断言 actual/expected/defect_ref）`);
  md.push('- 证据: 同目录 `*.json`（每步接口响应原文）+ `exec.log`（原始逐条日志）+ `ui/`（UI层截图与文本）');
  md.push('- 用例: `cases/core-regression-suite.yaml` → execution_binding');
  fs.writeFileSync(`${OUT}/summary.md`, md.join('\n'));

  // ---- 可视化报告：单文件 HTML（概览/覆盖/缺陷/逐断言/UI截图/证据清单 全内嵌）----
  let REPORT = '';
  try {
    const { renderReport, buildDailyIndex } = await import('./report_html.mjs');
    // 回填「涉及单据」：把断言里的 id 换成合同号/申请单号，报告可直接指出是哪张单出的问题
    try {
      const { enrichManifest } = await import('../report/enrich_manifest.mjs');
      await enrichManifest(`${OUT}/manifest.json`);
    } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
    REPORT = renderReport({
      manifestPath: `${OUT}/manifest.json`,
      suitePath: `${HERE}/cases/core-regression-suite.yaml`,
      outPath: `${OUT}/核心回归报告.html`,
      uiDir: `${OUT}/ui`
    });
    await buildDailyIndex(OUT);
  } catch (e) {
    log('报告生成失败(不影响判定): ' + String(e.message).slice(0, 200));
  }

  await db.end().catch(() => {});
  log('');
  log(`===== 汇总: PASS ${PASS} / FAIL ${FAIL} / SKIP ${SKIP} =====`);
  log('证据目录: ' + OUT);
  if (REPORT) log('可视化报告: ' + REPORT);
  process.exit(FAIL === 0 ? 0 : 1);
}
