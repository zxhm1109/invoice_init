// ============================================================================
// 最新提交功能测试 · 2026-11-25（后端 1d62abe / 前端 66c879e）
// 提交点：
//   后端 1d62abe「FIX 功能调整」= 业务操作事件表 sys_bussiness_event 埋点（合同增/改/变更/关闭/作废）
//                              + REVISE 变更流水改到生效时按"新旧两个对象"记录
//   后端 5178135/b94de02「业务付款传值」= ESB 付款报文新增 createdBy（取当前用户企业微信账号）
//   前端 66c879e「账单核销计算精度」= PayCommonDialog 金额加减改用 $NP.plus/minus
// 用法: node tools/functional/run_commit_1125_event.mjs
// 证据: reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, logs, dbLabel, token as cfgToken } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_1125_event.mjs';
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
    id: 'CM-E', short: '业务事件-新建',
    name: '新建合同落业务操作事件（CREATE）',
    api: 'POST /huanghe/tradeTicket/save → takeEffect → sys_bussiness_event',
    precondition: '新造一口价采购合同（动态，业务编码含 runSeq）',
    source: 'TtAddService:280/311/403 三处 recordBussinessEvent，Facade try-catch 保护',
    expected: [
      'CONTRACT/CREATE 事件落库，biz_id=合同id、biz_code=HT编号',
      'after_data 为完整合同 JSON，input_type/event_time 有值',
      '待生效 + 生效各一条，不重复刷同状态',
    ],
  },
  {
    id: 'CM-F', short: '业务事件-变更',
    name: '合同变更落事件（CHANGE 父+子）',
    api: 'POST /huanghe/tradeTicket/save(applyType=3) → sys_bussiness_event',
    precondition: 'CM-E 合同生效后按前端全量 payload 提交变更',
    source: 'TtSplitService 两处埋点（原合同「合同变更」/ 子合同「合同变更新增」）',
    expected: [
      '原合同记 CONTRACT/CHANGE「合同变更」',
      '子合同记 CONTRACT/CHANGE「合同变更新增」，biz_id=子合同id',
    ],
  },
  {
    id: 'CM-G', short: '业务事件-修改',
    name: '合同修改落事件（UPDATE）+ 描述正确性',
    api: 'POST /huanghe/tradeTicket/save(applyType=2) → commit',
    precondition: 'CM-E 合同生效后提交修改申请（改备注）',
    source: 'TtReviseService:356 埋点 setStatusDesc("合同作废")',
    expected: [
      'CONTRACT/UPDATE 事件落库，biz_id=原合同id',
      '事件描述必须与实际动作一致（修改 ≠ 作废）；不一致即缺陷',
      '交叉校验：合同 status 仍为生效(5)，未被作废',
    ],
  },
  {
    id: 'CM-H', short: '变更流水修复',
    name: 'REVISE 变更内容按新旧对象比对（上次 UI-M1-4 的修复验证）',
    api: 'commit 后查 dbt_contract_transaction',
    precondition: 'CM-G 修改了备注 memo',
    source: 'TtReviseService:229 注释掉旧的同一对象调用；:341 saveContractTransaction(oldSourceContract, sourceContract, REVISE)',
    expected: [
      'REVISE 流水 apply_type=2 存在',
      'change_context 记录「备注」变化，不再是「无字段变更」',
    ],
  },
  {
    id: 'CM-I', short: '核销精度',
    name: '前端账单核销金额改用 $NP（消除浮点误差）',
    api: '前端源码静态断言',
    precondition: '工作区已 ff 到 66c879e',
    source: 'src/views/payment/components/PayCommonDialog.vue',
    expected: [
      '差额/合计计算全部使用 $NP.plus / $NP.minus',
      '旧 Number() 加减函数 add/sub 已删除',
      '$NP 已在应用入口全局注册',
    ],
  },
  {
    id: 'CM-J', short: '付款报文创建人',
    name: 'ESB 付款报文带 createdBy（企业微信账号）',
    api: '静态链路断言',
    precondition: '后端已包含 5178135/b94de02',
    source: 'PayPaymentService.buildCreatedBy + SyncPayPaymentDTO.createdBy',
    expected: [
      'DTO 新增 createdBy 字段',
      'buildCreatedBy 取当前登录用户 sys_user.wechat_account',
      '付款同步链路调用 buildCreatedBy 并赋值报文',
    ],
  },
  {
    id: 'CM-K', short: '事件表保护',
    name: '事件记录失败不影响主流程 + 表结构完整',
    api: '源码静态 + information_schema',
    precondition: '建表脚本 doc/sql/20261124_create_sys_bussiness_event.sql 已执行',
    source: 'SysBussinessEventFacadeImpl.saveEvent / 表 DDL',
    expected: [
      'saveEvent 全程 try-catch，异常只 log.error 不抛出',
      '表含 biz_id/biz_code/after_data/before_data/diff_data/event_time/status 等关键列',
    ],
  },
];
manifest.groups = [{ key: 'commit_points', label: '提交点验证（每个用例对应一次开发提交的改动范围）', ids: CASE_META.map(x => x.id) }];
manifest.case_meta = CASE_META;

const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 最新提交功能测试 =====');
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
const msg = (r) => String(r.json.message || r.json.msg || r.json.raw || '').slice(0, 120);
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
const track = (k, v) => { if (curCase) curCase.created_ids.push({ kind: k, id: v }); };
const assert = (name, pass, expected, actual, opt = {}) => {
  const verdict = pass ? 'PASS' : (opt.defect ? 'DEFECT' : 'FAIL');
  if (pass) PASS++; else FAIL++;
  curCase.assertions.push({ name, pass, expected, actual, defect_ref: opt.defect || '' });
  if (!pass && !opt.defect) curCase.verdict = 'FAIL';
  if (!pass && opt.defect) curCase.verdict = curCase.verdict === 'FAIL' ? 'FAIL' : 'DEFECT';
  log(`  ${pass ? 'PASS' : (opt.defect ? 'FAIL[已知缺陷]' : 'FAIL')} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}${opt.defect ? ' | ' + opt.defect : ''}`);
};

const DEFECTS = {
  revise_desc: 'DEF-EVENT-REVISE-DESC: 合同修改(REVISE)生效后写入的业务事件描述为「合同作废」(TtReviseService:356 setStatusDesc/setEventDesc)，与实际动作不符，审计/溯源会误判合同被作废',
  revise_txn_dup: 'DEF-REVISE-TXN-DUP: 一次合同修改生成两条 apply_type=2 变更流水（实测间隔 1s，如 1714/1716、1699/1701），溯源列表会出现重复变更记录',
  revise_stuck: 'DEF-REVISE-EFFECT-STUCK: 修改生效首次因 ERP 同步节流报 505「禁止重复提交」，重试 takeEffect 返回 code=0「处理成功」但合同仍停在修改中(2)、TT 仍为 2，状态与返回值不一致，需靠后续其他操作才恢复生效',
  change_ctx_memo: 'DEF-CHANGE-CONTEXT-MEMO: REVISE 变更内容恒为「无字段变更」——1d62abe 已改为生效时 saveContractTransaction(oldSourceContract, sourceContract)，但实测仍全等，疑似 getById 一级缓存返回同一实例',
};

// 本轮事件基线：只断言 id 大于该值的新事件，避免被历史数据污染
const EVENT_START_ID = num((await q('SELECT COALESCE(MAX(id),0) m FROM sys_bussiness_event'))[0].m);
log('# 事件基线 max(id)=' + EVENT_START_ID);
const newEvents = async (bizId) => q('SELECT * FROM sys_bussiness_event WHERE id>? AND biz_id=? ORDER BY id', [EVENT_START_ID, bizId]);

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
  const CUST_CODE = `QA-EVT-${suffix}`;
  const NUM = 20, PRICE = 1000, amt = NUM * PRICE;
  const taxV = (v) => ({ notTaxAmount: Math.round(v / 1.09 * 100) / 100, taxAmount: Math.round((v - v / 1.09) * 100) / 100 });
  const tv = taxV(amt);
  const depositRate = Number(bl.contract_deposit_ratio);
  const depositAmount = Math.round(amt * depositRate / 100 * 100) / 100;

  // ===== CM-E 新建合同事件 =====
  beginCase('CM-E', '新建合同落业务事件(CREATE)', '1d62abe');
  const base = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 1,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: CUST_CODE, memo: `QA事件-${RUN_ID}`, inputType: 1,
    ttDetailAddDTO: {
      applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      ...tv, depositRate, depositAmount, contractNum: NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: NUM, unitPrice: PRICE, orderAmount: amt, goodsNum: NUM }]
  };
  fs.writeFileSync(`${OUT}/CM-E-create-payload.json`, JSON.stringify(base, null, 2));
  const rc = await post('/huanghe/tradeTicket/save', base);
  saveResp('CM-E-create-response.json', rc);
  assert('CM-E-1 新造一口价合同保存成功', ok(rc), 'http200+code0', `http=${rc.http} code=${rc.json.code} msg=${msg(rc)}`);
  const ttId = rc.json.data?.id;
  track('CM-E.tt_id', ttId);

  let contract = null;
  if (ttId) {
    const evNew = await q('SELECT * FROM sys_bussiness_event WHERE id>? AND event_type=? AND action_type=? AND biz_code LIKE ? ORDER BY id', [EVENT_START_ID, 'CONTRACT', 'CREATE', 'HT%']);
    saveResp('CM-E-events-after-save.json', { json: evNew.slice(-3) });
    const c0 = (await q('SELECT id,contract_code,status FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [CUST_CODE]))[0];
    contract = c0;
    if (c0) { manifest.created_ids['CM-E.contract_id'] = c0.id; track('CM-E.contract_id', c0.id); }
    const e1 = (await newEvents(c0?.id))[0];
    assert('CM-E-2 保存后写入 CREATE 事件', !!e1, 'CONTRACT/CREATE 存在', e1 ? JSON.stringify({ id: e1.id, desc: e1.status_desc, code: e1.biz_code }) : '无');
    assert('CM-E-3 事件 biz_code 与合同编号一致', !!e1 && e1.biz_code === c0?.contract_code, 'biz_code=' + (c0 || {}).contract_code, 'biz_code=' + (e1 || {}).biz_code);
    let afterJson = null;
    try { afterJson = e1 && e1.after_data ? (typeof e1.after_data === 'string' ? JSON.parse(e1.after_data) : e1.after_data) : null; } catch {}
    assert('CM-E-4 after_data 为完整合同快照', !!afterJson && Number(afterJson.id) === Number(c0?.id), 'after_data.id=合同id', afterJson ? 'keys=' + Object.keys(afterJson).length + ' id=' + afterJson.id : 'after_data 不可解析');
    assert('CM-E-5 事件时间/来源有值', !!e1 && !!e1.event_time && e1.input_type != null, 'event_time+input_type 非空', e1 ? `time=${e1.event_time} inputType=${e1.input_type}` : '无');

    // 生效
    const re = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
    saveResp('CM-E-takeEffect-response.json', re);
    assert('CM-E-6 合同生效', ok(re), 'http200+code0', `code=${re.json.code} msg=${msg(re)}`);
    const c1 = (await q('SELECT id,contract_code,status FROM dbt_contract WHERE id=?', [c0?.id]))[0];
    contract = c1 || c0;
    assert('CM-E-7 合同状态=生效(5)', !!c1 && num(c1.status) === 5, 'status=5', JSON.stringify(c1));
    const evs = await newEvents(contract?.id);
    saveResp('CM-E-events-after-effect.json', { json: evs });
    assert('CM-E-8 生效后新增事件(待生效→生效中)', evs.length >= 2, 'CREATE 事件≥2 条', 'count=' + evs.length + ' desc=' + JSON.stringify(evs.map(x => x.status_desc)));
    const dup = evs.filter(x => x.status_desc === '合同生效中').length;
    assert('CM-E-9 同状态事件不重复刷', dup <= 1, '「合同生效中」≤1 条', 'count=' + dup);
  }

  // ===== CM-G 修改事件 + CM-H 变更流水修复 =====
  beginCase('CM-G', '合同修改落事件(UPDATE)且描述正确', '1d62abe');
  let reviseOk = false;
  if (contract) {
    const revise = {
      ...base, applyType: 2, status: 2, sourceContractId: contract.id, sourceContractCode: contract.contract_code,
      sourceCustomerContractCode: CUST_CODE, customerContractCode: CUST_CODE,
      memo: `QA事件-修改-${RUN_ID}`,
      ttDetailAddDTO: { ...base.ttDetailAddDTO, applyType: 2, deliveryEndTime: '2027-02-28' }
    };
    saveResp('CM-G-revise-payload.json', { json: revise });
    const rr = await post('/huanghe/tradeTicket/save', revise);
    saveResp('CM-G-revise-response.json', rr);
    assert('CM-G-1 修改申请创建', ok(rr), 'http200+code0', `code=${rr.json.code} msg=${msg(rr)}`);
    const revId = rr.json.data?.id;
    track('CM-G.revise_tt_id', revId);
    if (revId) {
      const rcm = await get('/huanghe/tradeTicket/commit?id=' + revId);
      saveResp('CM-G-revise-commit-response.json', rcm);
      // 接口语义：commit=提交（合同置「修改中」2），生效需再调 takeEffect。
      // 注意：takeEffect 会同步 ERP，短时间内重复提交会被拦（505「禁止重复提交，请稍等片刻」），故退避重试。
      let cAfter = (await q('SELECT id,status,memo FROM dbt_contract WHERE id=?', [contract.id]))[0];
      let lastRte = null;
      for (let a = 1; a <= 3 && num(cAfter?.status) !== 5; a++) {
        const rte = await get('/huanghe/tradeTicket/takeEffect?id=' + revId);
        lastRte = rte;
        saveResp(`CM-G-revise-takeEffect-try${a}.json`, rte);
        if (!ok(rte)) log(`  [CM-G] takeEffect 第${a}次未成功: code=${rte.json.code} msg=${msg(rte)}`);
        for (let i = 0; i < 4; i++) {
          await new Promise(r => setTimeout(r, 2500));
          cAfter = (await q('SELECT id,status,memo FROM dbt_contract WHERE id=?', [contract.id]))[0];
          if (num(cAfter?.status) === 5) break;
        }
        if (num(cAfter?.status) !== 5 && a < 3) await new Promise(r => setTimeout(r, 12000));
      }
      reviseOk = !!cAfter && num(cAfter.status) === 5;
      assert('CM-G-2 修改提交并生效后原合同回到生效(5)', reviseOk, 'status=5', JSON.stringify(cAfter),
        { defect: reviseOk ? '' : DEFECTS.revise_stuck });
      const retOk = !!lastRte && ok(lastRte);
      assert('CM-G-6 生效接口返回成功时状态必须已生效', !(retOk && !reviseOk), 'code=0 ⇒ status=5',
        `lastCode=${(lastRte || {}).json?.code} status=${(cAfter || {}).status}`,
        { defect: (retOk && !reviseOk) ? DEFECTS.revise_stuck : '' });
      const evU = (await newEvents(contract.id)).filter(x => x.action_type === 'UPDATE');
      saveResp('CM-G-events-update.json', { json: evU });
      assert('CM-G-3 写入 UPDATE 事件', evU.length > 0, 'CONTRACT/UPDATE 存在', 'count=' + evU.length);
      const desc = evU.length ? String(evU[0].status_desc || '') : '';
      const descOk = /修改|变更|生效/.test(desc) && !/作废/.test(desc);
      assert('CM-G-4 事件描述与实际动作一致(非"作废")', descOk, '描述含修改/变更，不含作废', 'status_desc=' + JSON.stringify(desc), { defect: descOk ? '' : DEFECTS.revise_desc });
      assert('CM-G-5 交叉校验：事件说作废但合同仍生效', !(/作废/.test(desc) && reviseOk), '矛盾应不存在', `desc=${desc} status=${(cAfter || {}).status}`);
    }
  } else {
    assert('CM-G-1 修改申请创建', false, '前置合同存在', 'CM-E 未产出合同');
  }

  beginCase('CM-H', 'REVISE 变更内容按新旧对象比对', '1d62abe');
  if (contract) {
    const tx = await q("SELECT id,apply_type,change_context,customer_contract_code FROM dbt_contract_transaction WHERE original_contract_id=? AND apply_type=2 ORDER BY id DESC LIMIT 3", [contract.id]);
    saveResp('CM-H-transactions.json', { json: tx });
    assert('CM-H-1 REVISE 流水落库(apply_type=2)', tx.length > 0, 'apply_type=2 存在', 'count=' + tx.length);
    const ctx = tx.length ? String(tx[0].change_context || '') : '';
    assert('CM-H-2 变更内容记录备注字段', /备注/.test(ctx), 'change_context 含「备注」', 'change_context=' + JSON.stringify(ctx), { defect: /备注/.test(ctx) ? '' : DEFECTS.change_ctx_memo });
    assert('CM-H-3 不再是「无字段变更」', ctx !== '无字段变更' && ctx.length > 0, '有具体字段差异', 'change_context=' + JSON.stringify(ctx), { defect: ctx !== '无字段变更' ? '' : DEFECTS.change_ctx_memo });
    // 同一次修改不应产生多条 REVISE 流水（实测一次修改落了 2 条，间隔 1s）
    const dupTxn = tx.filter(x => num(x.apply_type) === 2);
    assert('CM-H-4 一次修改只生成一条 REVISE 流水', dupTxn.length <= 1, 'apply_type=2 条数≤1', 'count=' + dupTxn.length + ' ids=' + JSON.stringify(dupTxn.map(x => x.id)),
      { defect: dupTxn.length <= 1 ? '' : DEFECTS.revise_txn_dup });
  }

  // ===== CM-F 变更事件（源合同改完仍生效，可继续变更）=====
  beginCase('CM-F', '合同变更落事件(CHANGE 父+子)', '1d62abe');
  if (contract) {
    const detSrcRes = await get('/huanghe/contract/getContractById?id=' + contract.id);
    saveResp('CM-F-contract-detail.json', detSrcRes);
    const dSrc = detSrcRes.json.data || {};
    const gSrc = (dSrc.orderEntityList || [])[0] || {};
    const SPLIT_NUM = Math.max(1, Math.floor(NUM / 2));
    const amtB = SPLIT_NUM * PRICE;
    const splitPayload = {
      ...dSrc, applyType: 3, status: 2,
      sourceContractId: dSrc.id, sourceContractCode: dSrc.contractCode,
      originCustomerContractCode: CUST_CODE, customerContractCode: '',
      memo: `QA事件-变更-${RUN_ID}`,
      ttDetailAddDTO: {
        id: dSrc.id, paymentType: dSrc.paymentType, contractType: dSrc.contractType,
        ...taxV(amtB), depositRate: 0, depositAmount: 0,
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
        ...gSrc, num: SPLIT_NUM, splitNum: SPLIT_NUM, originalNum: NUM,
        unitPrice: PRICE, domainCode: null, baseDiffPrice: null, futurePrice: 0, ...taxV(amtB)
      }]
    };
    saveResp('CM-F-split-payload.json', { json: splitPayload });
    const rs = await post('/huanghe/tradeTicket/save', splitPayload);
    saveResp('CM-F-split-response.json', rs);
    assert('CM-F-1 变更提交成功', ok(rs), 'http200+code0', `code=${rs.json.code} msg=${msg(rs)}`);
    const child = (await q('SELECT id,contract_code,contract_source,parent_id,contract_num FROM dbt_contract WHERE customer_contract_code LIKE ? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [CUST_CODE + '-%']))[0];
    manifest.created_ids['CM-F.child_contract_id'] = child?.id;
    track('CM-F.child_contract_id', child?.id);
    assert('CM-F-2 生成变更子合同(-01)', !!child && /-01$/.test(child.contract_code || ''), '编号后缀-01', JSON.stringify(child));
    const evAll = await newEvents(contract.id);
    const evChange = evAll.filter(x => x.action_type === 'CHANGE');
    saveResp('CM-F-events-parent.json', { json: evChange });
    assert('CM-F-3 原合同记 CHANGE「合同变更」', evChange.some(x => x.status_desc === '合同变更' && Number(x.biz_id) === Number(contract.id)),
      'biz_id=原合同 desc=合同变更', JSON.stringify(evChange.map(x => ({ id: x.biz_id, desc: x.status_desc }))));
    const evChild = child ? (await newEvents(child.id)).filter(x => x.action_type === 'CHANGE') : [];
    saveResp('CM-F-events-child.json', { json: evChild });
    assert('CM-F-4 子合同记 CHANGE「合同变更新增」', child ? evChild.some(x => x.status_desc === '合同变更新增') : false,
      'biz_id=子合同 desc=合同变更新增', JSON.stringify(evChild.map(x => ({ id: x.biz_id, desc: x.status_desc }))));
  } else {
    assert('CM-F-1 变更提交', false, '前置合同存在', 'CM-E 未产出合同');
  }

  // ===== CM-I 前端核销精度 =====
  beginCase('CM-I', '前端账单核销金额改用 $NP', '66c879e');
  const payVue = repoPath('frontend') + '/src/views/payment/components/PayCommonDialog.vue';
  let pv = '';
  try { pv = fs.readFileSync(payVue, 'utf8'); } catch {}
  const pvLive = pv.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const npPlus = (pvLive.match(/\$NP\.plus\(/g) || []).length;
  const npMinus = (pvLive.match(/\$NP\.minus\(/g) || []).length;
  const legacyAdd = /const\s+add\s*=\s*\(/.test(pvLive) || /const\s+sub\s*=\s*\(/.test(pvLive);
  assert('CM-I-1 合计/差额改用 $NP.plus/minus', npPlus >= 3 && npMinus >= 2, '$NP.plus≥3 且 $NP.minus≥2', `plus=${npPlus} minus=${npMinus}`);
  assert('CM-I-2 旧 Number 加减函数已删除', !legacyAdd, '无 add/sub 定义', `legacyAdd=${legacyAdd}`);
  let mainJs = '';
  for (const f of [repoPath('frontend') + '/src/main.js', repoPath('frontend') + '/src/plugins/index.js']) { try { mainJs += fs.readFileSync(f, 'utf8'); } catch {} }
  assert('CM-I-3 $NP 全局注册存在', /\$NP/.test(mainJs), 'main.js/plugins 挂载 $NP', 'matched=' + /\$NP/.test(mainJs));

  // ===== CM-J 付款报文创建人 =====
  beginCase('CM-J', 'ESB 付款报文带 createdBy', '5178135/b94de02');
  const paySvc = repoPath('backend') + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/service/PayPaymentService.java';
  const dtoFile = repoPath('backend') + '/ctrm-esb/src/main/java/com/funong/ctrm/esb/entity/dto/SyncPayPaymentDTO.java';
  let ps = '', pd = '';
  try { ps = fs.readFileSync(paySvc, 'utf8'); } catch {}
  try { pd = fs.readFileSync(dtoFile, 'utf8'); } catch {}
  assert('CM-J-1 报文 DTO 含 createdBy 字段', /private\s+String\s+createdBy\s*;/.test(pd), 'SyncPayPaymentDTO.createdBy', 'found=' + /createdBy/.test(pd));
  assert('CM-J-2 buildCreatedBy 取企业微信账号', /buildCreatedBy/.test(ps) && /wechat_account|WechatAccount|getWechatAccount/.test(ps), 'walk sys_user.wechat_account', 'found=' + /wechat_account|WechatAccount/.test(ps));
  assert('CM-J-3 报文赋值调用 buildCreatedBy', /setCreatedBy\(buildCreatedBy\(\)\)/.test(ps) || /createdBy,\s*buildCreatedBy/.test(ps), 'setCreatedBy(buildCreatedBy())', 'found=' + /setCreatedBy\(buildCreatedBy\(\)\)/.test(ps));

  // ===== CM-K 事件保护 + 表结构 =====
  beginCase('CM-K', '事件记录失败不影响主流程 + 表结构', '1d62abe');
  const facadeFile = repoPath('backend') + '/ctrm-matrix/src/main/java/com/funong/matrix/biz/system/facade/impl/SysBussinessEventFacadeImpl.java';
  let ff = '';
  try { ff = fs.readFileSync(facadeFile, 'utf8'); } catch {}
  const hasTry = /try\s*\{[\s\S]*?save\(entity\)[\s\S]*?\}\s*catch\s*\(Exception\s+e\)\s*\{[\s\S]*?log\.error/.test(ff);
  assert('CM-K-1 saveEvent 全程 try-catch 且只记日志', hasTry, 'catch 内仅 log.error 不抛出', 'matched=' + hasTry);
  const cols = await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='jianong-ctrm' AND TABLE_NAME='sys_bussiness_event'");
  const colSet = new Set(cols.map(x => x.c));
  const need = ['event_type', 'action_type', 'biz_id', 'biz_code', 'after_data', 'before_data', 'diff_data', 'event_time', 'status_desc', 'input_type'];
  const missing = need.filter(c => !colSet.has(c));
  saveResp('CM-K-columns.json', { json: [...colSet].sort() });
  assert('CM-K-2 事件表关键列齐全', missing.length === 0, need.join(','), missing.length ? 'missing=' + missing.join(',') : 'all present（' + colSet.size + ' 列）');
  const idx = await q("SELECT DISTINCT INDEX_NAME i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='jianong-ctrm' AND TABLE_NAME='sys_bussiness_event'");
  const idxSet = new Set(idx.map(x => x.i));
  assert('CM-K-3 查询索引已建(biz_id/biz_code/event_time)', ['idx_biz', 'idx_biz_code', 'idx_event_time'].every(i => idxSet.has(i)), 'idx_biz/idx_biz_code/idx_event_time', JSON.stringify([...idxSet]));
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
  // 自动渲染可视化报告（复用核心回归同一渲染器）
  try {
    const { renderReport, buildDailyIndex } = await import('./../regression/report_html.mjs');
    try {
      const { enrichManifest } = await import('./../report/enrich_manifest.mjs');
      await enrichManifest(`${OUT}/manifest.json`);   // 回填「涉及单据」：合同号/申请单号
    } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
    const rp = renderReport({ manifestPath: `${OUT}/manifest.json`, suitePath: null, outPath: `${OUT}/功能测试报告.html`, uiDir: null });
    await buildDailyIndex(OUT);
    log('可视化报告: ' + rp);
  } catch (e) { log('报告渲染失败: ' + e.message); }
  await db.end();
}
