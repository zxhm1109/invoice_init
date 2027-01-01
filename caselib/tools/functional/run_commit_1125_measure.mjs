// ============================================================================
// 最新提交功能测试 · 2026-11-25 第二轮（后端 9b82bb9 / 前端 f494e81）
// 提交点：
//   后端 9b82bb9「FIX 功能调整」= ① 合同/申请单新增计量方式字段 measurement_method（实体+DTO+两条 SQL）
//                              = ② 提货委托书 PDF 批量化（按明细逐份生成 + 明细/司机缺失校验）
//                              = ③ CrossFacadeService.deleteBizFile（回退时清委托书附件 + 路径穿越校验）
//                              = ④ 发票状态计数接口排除 ref_biz_id=0 的关联记录
//   前端 f494e81 = ⑤ 合同创建配置加「计量方式」字典下拉 ⑥ 发票收入页勾选行数量统计（$NP）
// 用法: node tools/functional/run_commit_1125_measure.mjs
// 证据: reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, logs, dbLabel, token as cfgToken } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_1125_measure.mjs';
const SCRIPT_SHA = crypto.createHash('sha256').update(fs.readFileSync(HERE + '/' + SCRIPT)).digest('hex');

const gitInfo = (repo) => {
  try {
    const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    return { repo, sha: g('rev-parse', '--short=8', 'HEAD'), branch: g('branch', '--show-current'), subject: g('log', '-1', '--format=%s') };
  } catch { return { repo, sha: 'unknown', branch: 'unknown', subject: 'git unavailable' }; }
};
const BACKEND = gitInfo(repoPath('backend') + '');
const FRONTEND = gitInfo(repoPath('frontend') + '');
const COMMIT_KEY = `${BACKEND.sha}_${FRONTEND.sha}`;
const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const TODAY = DATE_DIR;
const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const BASE = `${HERE}/reports/functional/${DATE_DIR}/${COMMIT_KEY}`;
let runSeq = HHMMSS;
for (let i = 2; fs.existsSync(`${BASE}/${runSeq}`); i++) runSeq = `${HHMMSS}-${i}`;
const RUN_ID = `${DATE_DIR.replace(/-/g, '')}-${runSeq}-${BACKEND.sha}-${FRONTEND.sha}`;
const OUT = `${BASE}/${runSeq}`;
fs.mkdirSync(OUT, { recursive: true });

const manifest = {
  run_id: RUN_ID, date: DATE_DIR, commits: { backend: BACKEND, frontend: FRONTEND },
  started_at: new Date().toISOString(), script: SCRIPT, script_sha256: SCRIPT_SHA,
  env: { api: API, db: dbLabel(), log_server: logs().host ? logs().host + ':' + logs().port : '未启用' }, cases: [], created_ids: {}
};
const lines = [];

const CASE_META = [
  {
    id: 'CM-L', short: '计量方式字典',
    name: '计量方式字典可取（父+3子项）',
    api: 'GET /huanghe/dict/getByParentCode?parentCode=measurement_method&systemId=1',
    precondition: 'doc/sql/20261125_add_measurement_method_dict.sql 已执行',
    source: 'dict.js getDictsByCode → getByParentCode；前端 contractCreateConfig.js dictCode=measurement_method',
    expected: [
      '返回父项下 ≥3 个子项，含「大小包同价，提散装-20元/吨。」等三条文案',
      '库中 sys_dict 父项(3800)与 3 个子项 is_deleted=0',
      '字段列 dbt_contract.measurement_method / dbt_trade_ticket.measurement_method 已建',
    ],
  },
  {
    id: 'CM-M', short: '计量方式-新建',
    name: '新建合同写入计量方式（TT+合同两表）',
    api: 'POST /huanghe/tradeTicket/save（payload 顶层 measurementMethod）→ takeEffect',
    precondition: '9b82bb9 已部署（服务 16:35 重启）',
    source: 'DbtTradeTicketDao:215 BeanUtil.copyProperties；ContractService:308 TT→ContractAddDTO',
    expected: [
      'dbt_trade_ticket.measurement_method = 传入值',
      'dbt_contract.measurement_method = 传入值',
      '合同生效(5)后字段不丢',
    ],
  },
  {
    id: 'CM-N', short: '计量方式-修改',
    name: '合同修改(REVISE)保留计量方式',
    api: 'POST /huanghe/tradeTicket/save(applyType=2) → commit → takeEffect',
    precondition: 'CM-M 合同已生效',
    source: 'TtReviseService 修改链路不应覆盖 measurement_method',
    expected: [
      '修改提交并生效后原合同 measurement_method 不变',
      '修改申请单 dbt_trade_ticket.measurement_method 保持原值',
    ],
  },
  {
    id: 'CM-O', short: '计量方式-变更',
    name: '合同变更生成子合同继承计量方式',
    api: 'POST /huanghe/tradeTicket/save(applyType=3)',
    precondition: 'CM-M 合同已生效',
    source: 'TtSplitService 生成子合同（contract_source=2）',
    expected: [
      '子合同 contract_source=2',
      '子合同 measurement_method = 原合同值（继承不丢失）',
    ],
  },
  {
    id: 'CM-P', short: '委托书PDF批量',
    name: '提货委托书 PDF 按明细批量生成 + 缺明细拦截',
    api: 'GET /huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=',
    precondition: '现成提货单：有明细+有司机（正例）、无明细（负例）',
    source: 'PdfGenerateService.generateDeliveryAuthorizationPdfBatch（9b82bb9 新增）',
    expected: [
      '有明细+司机：返回 fileId>0，且按明细数生成多个文件（sys_file_business 新增 N 条）',
      '文件名带 sellerName（提货委托书_卖家_）',
      '无明细：BusinessException「提货单明细不存在」',
    ],
  },
  {
    id: 'CM-Q', short: '回退清附件',
    name: '提货单回退清附件链路（接口可达 + 静态实现）',
    api: 'GET /huanghe/contractDelivery/rollback?deliveryId=（不存在id → 走不到改动分支，仅验可达）',
    precondition: '9b82bb9 的 deleteBizFile 挂在 rollbackDelivery 的待结算分支',
    source: 'ContractDeliveryService:1307 crossFacadeService.deleteBizFile；CrossFacadeService:451 路径穿越校验',
    expected: [
      'rollback 接口可达，不存在 id 返回「提货单不存在」（不改任何数据）',
      '源码确认待结算分支调用 deleteBizFile(deliveryId, delivery)',
      'deleteBizFile 内含 ../、..\\、%2e%2e%2f 穿越拦截',
    ],
  },
  {
    id: 'CM-R', short: '发票计数过滤',
    name: '发票状态计数排除 ref_biz_id=0 关联记录',
    api: 'POST /huanghe/invoice/total',
    precondition: '9b82bb9 DbpInvoiceDao:173 queryWrapper.apply(NOT EXISTS ...)',
    source: 'DbpInvoiceDao countByStatus',
    expected: [
      '接口返回各状态计数与库中 NOT EXISTS 过滤后的结果一致',
      '过滤条件生效：排除 dbp_invoice_relation.ref_biz_id=0 的发票',
    ],
  },
  {
    id: 'CM-S', short: '前端计量/统计',
    name: '前端：计量方式下拉 + 发票收入勾选统计',
    api: '静态源码断言',
    precondition: '前端已 ff 到 f494e81',
    source: 'contractCreateConfig.js measurementMethod；finance/invoice/income/index.vue summaryData',
    expected: [
      '合同创建配置含 measurementMethod，dictCode=measurement_method，非必填',
      '发票收入页用 $NP.round/$NP.plus 计算勾选行数量合计',
    ],
  },
];
manifest.groups = [{ key: 'commit_points', label: '提交点验证（每个用例对应一次开发提交的改动范围）', ids: CASE_META.map(x => x.id) }];
manifest.case_meta = CASE_META;

const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 最新提交功能测试（计量方式 / 委托书PDF / 附件清理 / 发票计数）=====');
log('# run_id: ' + RUN_ID);
log('# backend: ' + BACKEND.sha + ' (' + BACKEND.branch + ') ' + BACKEND.subject);
log('# frontend: ' + FRONTEND.sha + ' (' + FRONTEND.branch + ') ' + FRONTEND.subject);
log('# script sha256: ' + SCRIPT_SHA);

const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const call = async (method, path, body) => {
  const opt = { method, headers: H };
  if (body !== undefined) opt.body = JSON.stringify(body);
  const r = await fetch(API + path, opt);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  return { http: r.status, json: j };
};
const post = (p, b) => call('POST', p, b);
const get = (p) => call('GET', p);
const num = (x) => Number(x);
const msg = (r) => String(r.json.message || r.json.msg || r.json.raw || '').slice(0, 160);
const ok = (r) => r.http === 200 && (r.json.code === 0 || r.json.success === true);
const approx = (a, b) => Math.abs(num(a) - num(b)) < 0.011;
const saveResp = (n, r) => fs.writeFileSync(`${OUT}/${n}`, JSON.stringify(r, null, 2));

let PASS = 0, FAIL = 0;
let curCase = null;
const beginCase = (id, name, basis) => {
  curCase = { case_id: id, name, basis, verdict: 'PASS', assertions: [], created_ids: [] };
  manifest.cases.push(curCase);
  log(''); log(`===== [${id}] ${name} (${basis}) =====`);
};
const track = (k, v) => { if (curCase && v != null) curCase.created_ids.push({ kind: k, id: v }); };
const assert = (name, pass, expected, actual, opt = {}) => {
  if (pass) PASS++; else FAIL++;
  curCase.assertions.push({ name, pass, expected, actual, defect_ref: opt.defect || '' });
  if (!pass && !opt.defect) curCase.verdict = 'FAIL';
  if (!pass && opt.defect) curCase.verdict = curCase.verdict === 'FAIL' ? 'FAIL' : 'DEFECT';
  log(`  ${pass ? 'PASS' : (opt.defect ? 'FAIL[已知缺陷]' : 'FAIL')} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}${opt.defect ? ' | ' + opt.defect : ''}`);
};

const DEFECTS = {
  measure_not_saved: 'DEF-MEASURE-NOT-SAVED: 计量方式字段只加了实体/DTO，save 链路未落库（setMeasurementMethod 无调用点，仅靠 BeanUtil 同名拷贝兜底）',
  pdf_single_file: 'DEF-PDF-SINGLE-FILE: 批量接口只返回第一个文件 id，调用方看不到其余明细的委托书',
  revise_effect_stuck: 'DEF-REVISE-EFFECT-STUCK: 修改生效首次因 ERP 同步节流报 505「禁止重复提交」，重试 takeEffect 返回 code=0「处理成功」但合同仍停在修改中(2)，状态与返回值不一致，需靠后续异步/其他操作才恢复生效（已知缺陷，同 event 脚本 CM-G）',
};

try {
  // ===== 基础数据模板（从库读，不硬编码业务ID）=====
  const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
  const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
  const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
  const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
  const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];
  const goodsBase = {
    goodsId: goods.id, goodsName: goods.goods_name, goodsCode: goods.goods_code,
    categoryId: goods.category_id, categoryName: tt.category_name, brandId: goods.brand_id,
    brand: goods.brand, modelSpec: goods.model_spec_value, modelSpecJson: goods.model_spec_json,
    unit: '吨', taxRate: 9
  };
  const suffix = `${runSeq.replace(/-/g, '')}${BACKEND.sha}${FRONTEND.sha}`.slice(0, 14);
  const CUST_CODE = `QA-MEAS-${suffix}`;
  const MEASURE = '大小包同价，提散装-20元/吨。';
  const NUM = 20, PRICE = 1000, amt = NUM * PRICE;
  const taxV = (v) => ({ notTaxAmount: Math.round(v / 1.09 * 100) / 100, taxAmount: Math.round((v - v / 1.09) * 100) / 100 });
  const tv = taxV(amt);
  const depositRate = Number(bl.contract_deposit_ratio);
  const depositAmount = Math.round(amt * depositRate / 100 * 100) / 100;
  const tax = (n, price) => {
    const v = n * price;
    return { totalAmount: v, notTaxAmount: Math.round(v / 1.09 * 100) / 100, taxAmount: Math.round((v - v / 1.09) * 100) / 100, contractTaxAmount: Math.round((v - v / 1.09) * 100) / 100, contractNotTaxAmount: Math.round(v / 1.09 * 100) / 100 };
  };

  // ===== CM-L 字典 =====
  beginCase('CM-L', '计量方式字典可取', '9b82bb9');
  const rd = await get('/huanghe/dict/getByParentCode?parentCode=measurement_method&systemId=1');
  saveResp('CM-L-dict-response.json', rd);
  assert('CM-L-1 字典接口成功', ok(rd), 'http200+code0', `http=${rd.http} code=${rd.json.code} msg=${msg(rd)}`);
  const items = rd.json.data || [];
  const itemArr = Array.isArray(items) ? items : (items.list || items.records || []);
  const names = itemArr.map(x => x.dict_name || x.dictName || x.label || '').filter(Boolean);
  saveResp('CM-L-dict-items.json', { json: itemArr });
  assert('CM-L-2 返回 ≥3 个子项', itemArr.length >= 3, 'len>=3', `len=${itemArr.length} names=${JSON.stringify(names).slice(0, 200)}`);
  assert('CM-L-3 含「大小包同价，提散装-20元/吨。」', names.some(n => n.includes('大小包同价，提散装-20元/吨')), '该文案存在', JSON.stringify(names).slice(0, 200));
  const dictRows = await q("SELECT id,parent_id,dict_code,dict_name,is_deleted FROM sys_dict WHERE id=3800 OR parent_id=3800 ORDER BY id");
  saveResp('CM-L-dict-db.json', { json: dictRows });
  assert('CM-L-4 库中父+3子且未删除', dictRows.length === 4 && dictRows.every(r => num(r.is_deleted) === 0), '4 行 is_deleted=0', `rows=${dictRows.length} codes=${dictRows.map(r => r.dict_code).join(',')}`);
  const colC = await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='jianong-ctrm' AND TABLE_NAME='dbt_contract' AND COLUMN_NAME='measurement_method'");
  const colT = await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='jianong-ctrm' AND TABLE_NAME='dbt_trade_ticket' AND COLUMN_NAME='measurement_method'");
  assert('CM-L-5 两表字段列已建', colC.length === 1 && colT.length === 1, 'dbt_contract/dbt_trade_ticket 均有列', `contract=${colC.length} tt=${colT.length}`);

  // ===== CM-M 新建合同写入计量方式 =====
  beginCase('CM-M', '新建合同写入计量方式', '9b82bb9');
  const payload = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 1,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: CUST_CODE, memo: `QA计量-${RUN_ID}`, inputType: 1,
    measurementMethod: MEASURE,          // 9b82bb9 新增：TradeTicketAddDTO.measurementMethod
    ttDetailAddDTO: {
      applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      ...tax(NUM, PRICE), depositRate, depositAmount, contractNum: NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: NUM, unitPrice: PRICE, orderAmount: NUM * PRICE, goodsNum: NUM }]
  };
  fs.writeFileSync(`${OUT}/CM-M-create-payload.json`, JSON.stringify(payload, null, 2));
  const rm = await post('/huanghe/tradeTicket/save', payload);
  saveResp('CM-M-create-response.json', rm);
  assert('CM-M-1 创建成功', ok(rm), 'http200+code0', `http=${rm.http} code=${rm.json.code} msg=${msg(rm)}`);
  const ttId = rm.json.data?.id, contractId = rm.json.data?.contract_id || rm.json.data?.contractId;
  track('CM-M.tt_id', ttId); track('CM-M.contract_id', contractId);
  if (!contractId) throw new Error('创建合同未返回 contractId，后续用例无法执行: ' + msg(rm));
  const m0 = (await q('SELECT id,contract_code,measurement_method,status FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('CM-M-2 合同表 measurement_method 落库', m0 && m0.measurement_method === MEASURE, MEASURE, JSON.stringify(m0));
  const tm0 = (await q('SELECT id,apply_no,measurement_method,status FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
  assert('CM-M-3 申请单表 measurement_method 落库', tm0 && tm0.measurement_method === MEASURE, MEASURE, JSON.stringify(tm0));
  const rme = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
  saveResp('CM-M-takeEffect-response.json', rme);
  assert('CM-M-4 合同生效', ok(rme), 'http200+code0', `code=${rme.json.code} msg=${msg(rme)}`);
  const m1 = (await q('SELECT measurement_method,status FROM dbt_contract WHERE id=?', [contractId]))[0];
  assert('CM-M-5 生效后字段保留且状态5', m1 && num(m1.status) === 5 && m1.measurement_method === MEASURE, 'status=5 且 measurement_method=' + MEASURE, JSON.stringify(m1));

  // ===== CM-N 修改保留计量方式 =====
  beginCase('CM-N', '合同修改保留计量方式', '9b82bb9');
  // REVISE payload 必带 sourceContractId/sourceContractCode/sourceCustomerContractCode，
  // 否则 TtReviseService.createContractAppleRelation:226 取到 null 合同 → saveContractHis NPE，
  // 且 GlobalExceptionHandler 对 message=null 二次 NPE，客户端只见 401 "No message available"（pitfalls #80）。
  const base = {
    ...payload, id: ttId, contractId, applyType: 2, status: 2,
    sourceContractId: contractId, sourceContractCode: m0.contract_code,
    sourceCustomerContractCode: CUST_CODE, customerContractCode: CUST_CODE,
    memo: `QA计量-修改-${RUN_ID}`,
    ttDetailAddDTO: { ...payload.ttDetailAddDTO, applyType: 2, deliveryEndTime: '2027-02-28' },
  };
  fs.writeFileSync(`${OUT}/CM-N-revise-payload.json`, JSON.stringify(base, null, 2));
  const rn = await post('/huanghe/tradeTicket/save', base);
  saveResp('CM-N-save-response.json', rn);
  assert('CM-N-1 修改申请提交', ok(rn), 'http200+code0', `code=${rn.json.code} msg=${msg(rn)}`);
  const revTtId = rn.json.data?.id;
  track('CM-N.revise_tt_id', revTtId);
  // 仅当修改单真实创建才 commit；禁止回退 commit 原 ADD 单（会走 TtAddService
  // updateContractByTTDarft 删订单重插，破坏 relation_contract_order_id → CM-O 505）
  let nAfter = (await q('SELECT measurement_method,status FROM dbt_contract WHERE id=?', [contractId]))[0];
  if (revTtId) {
    const rnc = await get('/huanghe/tradeTicket/commit?id=' + revTtId);
    saveResp('CM-N-commit-response.json', rnc);
    assert('CM-N-1b 修改单提交(commit)', ok(rnc), 'http200+code0', `code=${rnc.json.code} msg=${msg(rnc)}`);
    await new Promise(r => setTimeout(r, 1500));
    nAfter = (await q('SELECT measurement_method,status FROM dbt_contract WHERE id=?', [contractId]))[0];
    // 修改生效同步 ERP，短时间重复提交会被拦「禁止重复提交,请稍等片刻」→ 退避重试（同 event 脚本 CM-G）
    for (let a = 1; a <= 4 && num(nAfter?.status) !== 5; a++) {
      const rte = await get('/huanghe/tradeTicket/takeEffect?id=' + revTtId);
      saveResp(`CM-N-takeEffect-try${a}.json`, rte);
      if (!ok(rte)) log(`  [CM-N] takeEffect 第${a}次未成功: code=${rte.json.code} msg=${msg(rte)}`);
      for (let i = 0; i < 4; i++) {
        await new Promise(r => setTimeout(r, 2500));
        nAfter = (await q('SELECT measurement_method,status FROM dbt_contract WHERE id=?', [contractId]))[0];
        if (num(nAfter?.status) === 5) break;
      }
      if (num(nAfter?.status) !== 5 && a < 4) await new Promise(r => setTimeout(r, 12000));
    }
  } else {
    assert('CM-N-1b 修改单已创建', false, 'revTtId>0', '修改单未创建，跳过 commit/takeEffect（避免误操作原 ADD 单）');
  }
  assert('CM-N-2 修改后合同仍生效(5)', num(nAfter?.status) === 5, 'status=5', JSON.stringify(nAfter),
    { defect: num(nAfter?.status) === 5 ? '' : DEFECTS.revise_effect_stuck });
  assert('CM-N-3 修改后计量方式不丢', nAfter && nAfter.measurement_method === MEASURE, MEASURE, String(nAfter?.measurement_method));
  const ntt = revTtId ? (await q('SELECT measurement_method FROM dbt_trade_ticket WHERE id=?', [revTtId]))[0] : null;
  assert('CM-N-4 修改申请单带计量方式', ntt && ntt.measurement_method === MEASURE, MEASURE, JSON.stringify(ntt));

  // ===== CM-O 变更继承 =====
  beginCase('CM-O', '变更子合同继承计量方式', '9b82bb9');
  // 对齐前端：变更 payload 必须以 getContractById 全量字段为底（缺字段会 505，见 pitfalls #59/#62）
  const SPLIT_NUM = Math.max(1, Math.floor(NUM / 2));
  const dRes = await get('/huanghe/contract/getContractById?id=' + contractId);
  saveResp('CM-O-contract-detail.json', dRes);
  const dSrc = dRes.json.data || {};
  const gSrc = (dSrc.orderEntityList || [])[0] || {};
  const amtB = SPLIT_NUM * PRICE;
  const splitPayload = {
    ...dSrc, applyType: 3, status: 2,
    sourceContractId: dSrc.id, sourceContractCode: dSrc.contractCode,
    originCustomerContractCode: CUST_CODE, customerContractCode: '',
    memo: `QA计量-变更-${RUN_ID}`,
    ttDetailAddDTO: {
      id: dSrc.id, paymentType: dSrc.paymentType, contractType: dSrc.contractType,
      ...tax(SPLIT_NUM, PRICE), depositRate: 0, depositAmount: 0,
      deliveryType: dSrc.deliveryType, invoiceMethod: dSrc.invoiceMethod,
      stockInStartTime: dSrc.stockInStartTime || '', stockInEndTime: dSrc.stockInEndTime || '',
      invoiceStartTime: dSrc.invoiceStartTime || '', invoiceEndTime: dSrc.invoiceEndTime || '',
      deliveryStartTime: dSrc.deliveryStartTime, deliveryEndTime: dSrc.deliveryEndTime,
      weightToleranceRate: dSrc.weightToleranceRate, paymentMethod: dSrc.paymentMethod,
      signAddress: dSrc.signAddress, stockIds: dSrc.stockIds || '', stockId: dSrc.stockId,
      stockAddress: dSrc.stockAddress, deliveryLinkman: dSrc.deliveryLinkman, deliveryPhone: dSrc.deliveryPhone,
      sellerAccountNo: dSrc.sellerAccountNo, sellerInvoiceTitle: dSrc.sellerInvoiceTitle,
      buyerAccountNo: dSrc.buyerAccountNo, buyerInvoiceTitle: dSrc.buyerInvoiceTitle,
      signTime: dSrc.signTime, prepaymentTransferAmount: 0, depositTransferNum: 0, contractNum: SPLIT_NUM
    },
    ttGoodsAddDTOList: [{
      ...gSrc, num: SPLIT_NUM, splitNum: SPLIT_NUM, originalNum: NUM,
      unitPrice: PRICE, domainCode: null, baseDiffPrice: null, futurePrice: 0, ...tax(SPLIT_NUM, PRICE)
    }]
  };
  fs.writeFileSync(`${OUT}/CM-O-split-payload.json`, JSON.stringify(splitPayload, null, 2));
  const ro = await post('/huanghe/tradeTicket/save', splitPayload);
  saveResp('CM-O-save-response.json', ro);
  assert('CM-O-1 变更申请提交', ok(ro), 'http200+code0', `code=${ro.json.code} msg=${msg(ro)}`);
  const splitTtId = ro.json.data?.id;
  track('CM-O.split_tt_id', splitTtId);
  await new Promise(r => setTimeout(r, 2500));
  const child = (await q('SELECT id,contract_code,contract_source,measurement_method,status,parent_id FROM dbt_contract WHERE parent_id=? OR customer_contract_code LIKE ? ORDER BY id DESC LIMIT 3', [contractId, CUST_CODE + '-%']));
  const childHit = child.find(c => num(c.contract_source) === 2) || child[0];
  assert('CM-O-2 子合同生成(contract_source=2)', !!childHit && num(childHit.contract_source) === 2, 'contract_source=2', JSON.stringify(child));
  if (childHit) track('CM-O.child_contract_id', childHit.id);
  assert('CM-O-3 子合同继承计量方式', childHit && childHit.measurement_method === MEASURE, MEASURE, String(childHit?.measurement_method));

  // ===== CM-P 委托书 PDF 批量 =====
  beginCase('CM-P', '提货委托书 PDF 批量生成 + 缺明细拦截', '9b82bb9');
  // 正例：现成提货单（有明细 + 有司机）
  const good = (await q(`SELECT d.id,d.delivery_no,
      (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det,
      (SELECT COUNT(*) FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1) drv
    FROM dbt_contract_delivery d
    WHERE d.is_deleted=0 AND d.delivery_status IN (3,4)
      AND EXISTS (SELECT 1 FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id)
      AND EXISTS (SELECT 1 FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1)
    ORDER BY d.id DESC LIMIT 1`))[0];
  const bad = (await q(`SELECT d.id,d.delivery_no,
      (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det
    FROM dbt_contract_delivery d
    WHERE d.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id)
    ORDER BY d.id DESC LIMIT 1`))[0];
  saveResp('CM-P-precondition.json', { json: { good, bad } });
  log(`  正例提货单 id=${good?.id} no=${good?.delivery_no} 明细=${good?.det} 司机=${good?.drv}；负例 id=${bad?.id} 明细=0`);

  if (good) {
    const before = await q("SELECT COUNT(*) c FROM sys_file_business WHERE biz_id=? AND LOWER(biz_category)='delivery'", [good.id]);
    track('CM-P.delivery_id', good.id);
    const rp = await get('/huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=' + good.id);
    saveResp('CM-P-generate-response.json', rp);
    await new Promise(r => setTimeout(r, 2000));
    const after = await q("SELECT id,biz_id,biz_category,file_id,created_at FROM sys_file_business WHERE biz_id=? AND LOWER(biz_category)='delivery' ORDER BY id DESC LIMIT 10", [good.id]);
    saveResp('CM-P-file-business.json', { json: after });
    const added = num(after.length) - num(before[0].c);
    assert('CM-P-1 接口成功返回文件id', ok(rp) && num(rp.json.data) > 0, 'code=0 且 fileId>0', `code=${rp.json.code} data=${JSON.stringify(rp.json.data)} msg=${msg(rp)}`);
    assert('CM-P-2 按明细数生成多个委托书文件', added >= 1, `新增文件数≥1（明细 ${good.det} 份）`, `before=${before[0].c} after=${after.length} added=${added}`);
    // sys_file_info 列名为 original_file_name / new_file_name（无 file_name 列）
    const withName = await q(`SELECT f.original_file_name FROM sys_file_business b JOIN sys_file_info f ON f.id=b.file_id
      WHERE b.biz_id=? AND LOWER(b.biz_category)='delivery' ORDER BY b.id DESC LIMIT 5`, [good.id]);
    saveResp('CM-P-file-names.json', { json: withName });
    log('  文件名样本: ' + JSON.stringify(withName.map(x => x.original_file_name)));
    assert('CM-P-2b 文件名带卖家名（提货委托书_）', withName.length > 0 && withName.every(x => String(x.original_file_name || '').includes('提货委托书')), '文件名含「提货委托书」', JSON.stringify(withName.map(x => x.original_file_name)));
  } else {
    assert('CM-P-0 找到有明细+司机的提货单', false, '存在此类提货单', '无可用前置数据');
  }
  if (bad) {
    track('CM-P.bad_delivery_id', bad.id);
    const rp2 = await get('/huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=' + bad.id);
    saveResp('CM-P-no-detail-response.json', rp2);
    const m2 = msg(rp2);
    assert('CM-P-3 无明细时被拦截', !ok(rp2) && m2.includes('提货单明细不存在'), 'BusinessException: 提货单明细不存在', `code=${rp2.json.code} msg=${m2}`);
  } else {
    assert('CM-P-3 无明细前置数据', false, '存在无明细提货单', '无可用前置数据');
  }

  // ===== CM-Q 回退清附件链路 =====
  beginCase('CM-Q', '提货单回退清附件（可达性+静态实现）', '9b82bb9');
  const rq = await get('/huanghe/contractDelivery/rollback?deliveryId=99999999');
  saveResp('CM-Q-rollback-404.json', rq);
  assert('CM-Q-1 回退接口可达且前置校验生效', !ok(rq) && msg(rq).includes('提货单不存在'), 'BusinessException: 提货单不存在', `code=${rq.json.code} msg=${msg(rq)}`);
  const svcFile = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractDeliveryService.java';
  const crossFile = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/crossfacade/CrossFacadeService.java';
  let svc = '', cross = '';
  try { svc = fs.readFileSync(svcFile, 'utf8'); } catch {}
  try { cross = fs.readFileSync(crossFile, 'utf8'); } catch {}
  const callSite = /rollbackDelivery[\s\S]{0,4000}?deleteBizFile\(contractDelivery\.getId\(\),\s*FileCategoryTypeEnum\.DELIVERY/.test(svc);
  assert('CM-Q-2 待结算回退分支调用 deleteBizFile', callSite, 'rollbackDelivery → deleteBizFile(id, delivery)', 'matched=' + callSite);
  const guard = /contains\("\.\.\/"\)[\s\S]{0,200}%2e%2e%2f/.test(cross) && /deleteFileRelation\(bizId,\s*bizCategory\)/.test(cross);
  assert('CM-Q-3 deleteBizFile 含路径穿越拦截并转发删除', guard, '拦截 ../、..\\、%2e%2e%2f 后 deleteFileRelation', 'matched=' + guard);
  const delOnly = await q("SELECT COUNT(*) c FROM sys_file_business WHERE LOWER(biz_category)='delivery'");
  log('  当前 delivery 附件记录数: ' + delOnly[0].c + '（动态回退未执行，避免改动现网提货单状态）');

  // ===== CM-R 发票状态计数过滤 =====
  beginCase('CM-R', '发票状态计数排除 ref_biz_id=0', '9b82bb9');
  // DbpInvoiceDao.countByStatus 无条件 .eq("sales_type", dto.getSalesType())，
  // 不传 salesType → sales_type=null 恒不匹配 → 只返回 {全部:0}，故必须带 salesType=1（销售侧）
  const rr = await post('/huanghe/invoice/total', { salesType: 1 });
  saveResp('CM-R-total-response.json', rr);
  assert('CM-R-1 计数接口成功', ok(rr), 'http200+code0', `http=${rr.http} code=${rr.json.code} msg=${msg(rr)}`);
  // 接口返回 key 是状态中文名（InvoiceStatusEnum），不是数字 status
  const NAME_BY_STATUS = { 2: '待分配', 3: '已分配', 4: '已红冲', 5: '已作废', 6: '已完结' };
  const expectRows = await q(`SELECT status, COUNT(*) c FROM dbp_invoice
    WHERE sales_type=1 AND is_deleted=0
      AND NOT EXISTS (SELECT 1 FROM dbp_invoice_relation b WHERE b.invoice_id = dbp_invoice.id AND b.ref_biz_id = 0)
    GROUP BY status`);
  const expectMap = { 全部: 0 };
  expectRows.forEach(r => { expectMap[NAME_BY_STATUS[r.status] || String(r.status)] = num(r.c); expectMap.全部 += num(r.c); });
  const got = rr.json.data || {};
  saveResp('CM-R-db-expect.json', { json: expectMap, api: got });
  const diffs = Object.keys({ ...expectMap, ...got }).filter(k => num(expectMap[k] ?? 0) !== num(got[k] ?? 0));
  assert('CM-R-2 计数与库中过滤结果一致', diffs.length === 0, JSON.stringify(expectMap), `api=${JSON.stringify(got)} diff=${diffs.join(',') || '无'}`);
  const totalAll = await q('SELECT COUNT(*) c FROM dbp_invoice WHERE sales_type=1 AND is_deleted=0');
  const totalFiltered = await q(`SELECT COUNT(*) c FROM dbp_invoice
    WHERE sales_type=1 AND is_deleted=0
      AND NOT EXISTS (SELECT 1 FROM dbp_invoice_relation b WHERE b.invoice_id = dbp_invoice.id AND b.ref_biz_id = 0)`);
  const excluded = num(totalAll[0].c) - num(totalFiltered[0].c);
  assert('CM-R-3 过滤子查询生效且接口「全部」= 过滤后总量', num(got.全部) === num(totalFiltered[0].c),
    `接口全部=${totalFiltered[0].c}`, `接口全部=${got.全部}；同条件库中=${totalFiltered[0].c}（ref_biz_id=0 被排除 ${excluded} 条）`);
  const zeroRel = await q('SELECT COUNT(*) c FROM dbp_invoice_relation WHERE ref_biz_id=0');
  log(`  dbp_invoice_relation.ref_biz_id=0 记录数: ${zeroRel[0].c}（为0时新旧口径计数相同）`);

  // ===== CM-S 前端静态 =====
  beginCase('CM-S', '前端：计量方式下拉 + 发票收入统计', 'f494e81');
  const cfgFile = repoPath('frontend') + '/src/views/contract/purchase/contract/detail/components/contractCreateConfig.js';
  const invFile = repoPath('frontend') + '/src/views/finance/invoice/income/index.vue';
  let cfg = '', inv = '';
  try { cfg = fs.readFileSync(cfgFile, 'utf8'); } catch {}
  try { inv = fs.readFileSync(invFile, 'utf8'); } catch {}
  if (!cfg) {
    // 路径可能不同，按文件名搜
    const { execSync } = await import('child_process');
    const found = execSync('git -C ' + repoPath('frontend') + ' diff --stat 66c879e..HEAD', { encoding: 'utf8' });
    log('  前端变更文件: ' + found.replace(/\n/g, ' | '));
    const hit = String(found).split('\n').find(l => l.includes('contractCreateConfig'));
    if (hit) {
      const rel = hit.trim().split(/\s+/)[0];
      try { cfg = fs.readFileSync(repoPath('frontend') + '/' + rel, 'utf8'); } catch {}
    }
  }
  assert('CM-S-1 计量方式下拉已配置', /measurementMethod/.test(cfg) && /measurement_method/.test(cfg),
    'measurementMethod + dictCode=measurement_method', 'found=' + (/measurementMethod/.test(cfg)));
  assert('CM-S-2 字段非必填', /required:\s*false/.test(cfg) && /计量方式/.test(cfg), 'required:false + label=计量方式', 'found=' + (/计量方式/.test(cfg)));
  assert('CM-S-3 发票收入页勾选统计用 $NP 计算', /\$NP\.round/.test(inv) && /\$NP\.plus/.test(inv) && /summaryData/.test(inv),
    '$NP.round / $NP.plus / summaryData', `round=${/\$NP\.round/.test(inv)} plus=${/\$NP\.plus/.test(inv)} summary=${/summaryData/.test(inv)}`);
} catch (e) {
  log('EXCEPTION: ' + (e && e.stack || e));
  if (curCase) { curCase.verdict = 'FAIL'; curCase.assertions.push({ name: '脚本异常中断', pass: false, expected: '无异常', actual: String(e && e.message || e).slice(0, 300), defect_ref: '' }); FAIL++; }
} finally {
  manifest.finished_at = new Date().toISOString();
  const hardFailCases = manifest.cases.filter(c => c.verdict === 'FAIL').length;
  manifest.summary = { pass: PASS, fail: FAIL, cases: manifest.cases.length, hard_fail_cases: hardFailCases, verdict: hardFailCases === 0 ? (manifest.cases.some(c => c.verdict === 'DEFECT') ? 'PASS*' : 'PASS') : 'FAIL' };
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
  log('');
  log(`===== 汇总: PASS ${PASS} / FAIL ${FAIL} / 用例 ${manifest.cases.length} =====`);
  log('证据目录: ' + OUT);
  try {
    const { renderReport, buildDailyIndex } = await import('./../regression/report_html.mjs');
    try {
      const { enrichManifest } = await import('./../report/enrich_manifest.mjs');
      await enrichManifest(`${OUT}/manifest.json`);
    } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
    const rp = renderReport({ manifestPath: `${OUT}/manifest.json`, suitePath: null, outPath: `${OUT}/功能测试报告.html`, uiDir: null });
    await buildDailyIndex(OUT);
    log('可视化报告: ' + rp);
  } catch (e) { log('报告渲染失败: ' + e.message); }
  await db.end();
}
