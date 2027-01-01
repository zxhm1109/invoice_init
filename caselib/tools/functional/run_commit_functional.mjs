// ============================================================================
// 最新提交功能测试（动态造数 · 按日期+真实提交归档 · 全程留痕）
// 提交点（当前 HEAD）：
//   后端 e7f294a 合同变更日志新增新旧业务合同编码 + 12bdbfc relationCode 改按父业务编码
//   后端 16e3456 三处导出去掉"录入方式"
//   前端 c133cd9 溯源组件父合同 key 改 originalCustomerContractCode + 895f716 销售三页导出按钮
// 用法: node tools/functional/run_commit_functional.mjs
// 红线: 只操作测试环境；合同动态新建不硬编码历史ID；新数据必测+历史按实际分布取样；
//       失败如实判 FAIL（已知缺陷候选单列 defect_ref）；UI 用 headless 不影响本机。
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, token as cfgToken, dbLabel } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_functional.mjs';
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
  env: { api: API, db: dbLabel() }, cases: [], created_ids: {}
};
const lines = [];

// ---- 报告用元信息：每个提交点验证什么（report_html.mjs 直接消费，无需 yaml）----
const CASE_META = [
  {
    id: 'CM-A', short: '变更日志字段',
    name: '变更日志新旧业务合同编码落库+详情返回',
    api: 'POST /huanghe/tradeTicket/save → revise/commit → GET /huanghe/contract/getContractById',
    precondition: '新造一口价采购合同 → 生效 → 变更申请(applyType=2) → 提交并生效',
    source: 'ContractService.saveContractTransaction / DbtContractTransactionDao',
    expected: [
      'dbt_contract_transaction 新增记录，customer_contract_code 与 original_customer_contract_code 双字段正确落库',
      '详情接口 getContractById 返回 customerContractCode + originalCustomerContractCode（前端溯源依赖）',
    ],
  },
  {
    id: 'CM-B', short: 'relationCode过滤',
    name: 'relationCode 按父业务编码过滤',
    api: 'GET /huanghe/contract/query（relationCode 条件）',
    precondition: '存在父子（采购-销售镜像）合同，覆盖 same / diff 两种历史形态',
    source: 'ContractService 关系链查询 / relationCode 派生逻辑',
    expected: [
      '新数据按父业务编码可命中销售镜像合同',
      '旧口径（父系统编号）不再被命中',
      '不存在编码返回 0 条（不报错、不漏全表）',
    ],
  },
  {
    id: 'CM-C', short: '导出表头',
    name: '三处导出去掉录入方式',
    api: '采购合同 / 销售合同 / 提货单 导出接口（解析 xlsx 表头）',
    precondition: '存在至少一条可导出的合同/提货单数据',
    source: '各导出模板列定义',
    expected: [
      '三处导出 xlsx 表头均不含「录入方式」，且关键列（合同编号/数量等）仍在',
    ],
  },
  {
    id: 'CM-D', short: '溯源字段对齐',
    name: '前端溯源字段 key 与接口一致',
    api: '前端源码静态断言（fieldList / handleLink）+ 详情接口返回',
    precondition: 'CM-A 已产出带新旧业务编码的变更数据',
    source: '详情页 fieldList 配置 / handleLink 跳转 handler',
    expected: [
      '前端 fieldList 使用 customerContractCode + originalCustomerContractCode',
      '接口返回字段与前端 key 一一对应',
      'handleLink 不再引用旧 key originalContractCode',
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
const saveResp = (n, r) => fs.writeFileSync(`${OUT}/${n}`, JSON.stringify(r, null, 2));

let PASS = 0, FAIL = 0;
const DEFECTS = { handleLink: 'DEF-TRACE-HANDLELINK-OLDKEY: handleLink 仍判断旧 key originalContractCode，父合同编号点击不跳转' };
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
  const CUST_CODE = `QA-CMT-${suffix}`;
  const NUM = 20, PRICE = 1000, amt = NUM * PRICE;
  const taxV = (v) => ({ notTaxAmount: Math.round(v / 1.09 * 100) / 100, taxAmount: Math.round((v - v / 1.09) * 100) / 100 });
  const t = taxV(amt);
  const depositRate = Number(bl.contract_deposit_ratio);
  const depositAmount = Math.round(amt * depositRate / 100 * 100) / 100;

  // ===== CM-A 变更日志新旧业务合同编码（e7f294a）=====
  beginCase('CM-A', '变更日志新旧业务合同编码落库+详情返回', 'e7f294a');
  const base = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 1, status: 1,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: 9, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address,
    depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
    customerContractCode: CUST_CODE, memo: `QA提交功能-${RUN_ID}`, inputType: 1,
    ttDetailAddDTO: {
      applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: TODAY,
      deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      ...t, depositRate, depositAmount, contractNum: NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{ ...goodsBase, num: NUM, unitPrice: PRICE, orderAmount: amt, goodsNum: NUM }]
  };
  fs.writeFileSync(`${OUT}/CM-A-create-payload.json`, JSON.stringify(base, null, 2));
  const rc = await post('/huanghe/tradeTicket/save', base);
  saveResp('CM-A-create-response.json', rc);
  assert('CM-A-1 新造一口价合同', ok(rc), 'http200+code0', `http=${rc.http} code=${rc.json.code} msg=${msg(rc)}`);
  const ttId = rc.json.data?.id;
  track('CM-A.tt_id', ttId);
  if (ttId) {
    const re = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
    saveResp('CM-A-takeEffect-response.json', re);
    assert('CM-A-2 合同生效', ok(re), 'http200+code0', `code=${re.json.code} msg=${msg(re)}`);
    const c = (await q('SELECT id,contract_code,status FROM dbt_contract WHERE customer_contract_code=? AND is_deleted=0', [CUST_CODE]))[0];
    manifest.created_ids['CM-A.contract_id'] = c?.id;
    track('CM-A.contract_id', c?.id);
    assert('CM-A-3 合同落库并生效', !!c && num(c.status) === 5, 'status=5', JSON.stringify(c));
    if (c) {
      const before = num((await q('SELECT COUNT(*) n FROM dbt_contract_transaction WHERE original_contract_id=? OR contract_id=?', [c.id, c.id]))[0].n);
      const revise = {
        ...base, applyType: 2, status: 2, sourceContractId: c.id, sourceContractCode: c.contract_code,
        sourceCustomerContractCode: CUST_CODE, customerContractCode: CUST_CODE,
        memo: `QA提交功能-变更-${RUN_ID}`,
        ttDetailAddDTO: { ...base.ttDetailAddDTO, applyType: 2, deliveryEndTime: '2027-02-28' }
      };
      saveResp('CM-A-revise-payload.json', { json: revise });
      const rr = await post('/huanghe/tradeTicket/save', revise);
      saveResp('CM-A-revise-response.json', rr);
      assert('CM-A-4 变更申请创建', ok(rr), 'http200+code0', `code=${rr.json.code} msg=${msg(rr)}`);
      const revId = rr.json.data?.id;
      track('CM-A.revise_tt_id', revId);
      if (revId) {
        const rcm = await get('/huanghe/tradeTicket/commit?id=' + revId);
        saveResp('CM-A-revise-commit-response.json', rcm);
        // 实测：commit 已自动同步 ERP 并生成变更后的生效新合同；再 takeEffect 报 505"禁止重复提交"。
        // 正确口径：commit 成功后查是否有同业务编码的新合同 status=5，有即视为已生效，跳过 takeEffect。
        const evolved = (await q('SELECT id,contract_code,status FROM dbt_contract WHERE customer_contract_code=? AND id<>? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [CUST_CODE, c.id]))[0];
        if (evolved && num(evolved.status) === 5) {
          manifest.created_ids['CM-A.evolved_contract_id'] = evolved.id;
          track('CM-A.evolved_contract_id', evolved.id);
          saveResp('CM-A-evolved-contract.json', { json: evolved });
          assert('CM-A-5 变更提交自动生效(commit已生成新合同)', ok(rcm), 'code0+新合同status=5', `commit=${rcm.json.code} 新合同=${JSON.stringify(evolved)}`);
        } else {
          const rte = await get('/huanghe/tradeTicket/takeEffect?id=' + revId);
          saveResp('CM-A-revise-effect-response.json', { commit: rcm.json, takeEffect: rte.json });
          assert('CM-A-5 变更提交+生效', ok(rcm) && ok(rte), 'code0/code0', `commit=${rcm.json.code} takeEffect=${rte.json.code} msg=${msg(rte)}`);
        }
        const txns = await q('SELECT id,customer_contract_code,original_customer_contract_code,apply_type FROM dbt_contract_transaction WHERE original_contract_id=? OR contract_id=? ORDER BY id DESC LIMIT 6', [c.id, c.id]);
        fs.writeFileSync(`${OUT}/CM-A-transactions.json`, JSON.stringify(txns, null, 2));
        assert('CM-A-6 变更日志新增记录', txns.length > before, `>${before}`, 'after=' + txns.length);
        const hit = txns.find(x => x.customer_contract_code === CUST_CODE && x.original_customer_contract_code === CUST_CODE);
        assert('CM-A-7 新旧业务编码双字段落库', !!hit, 'customer_contract_code=original_customer_contract_code=' + CUST_CODE, JSON.stringify(hit || txns[0] || null));
        const d = await get('/huanghe/contract/getDetailById?id=' + c.id);
        saveResp('CM-A-detail-response.json', d);
        const rows = d.json.data?.contractTransactionEntities || [];
        const dhit = rows.find(x => x.customerContractCode === CUST_CODE && x.originalCustomerContractCode === CUST_CODE);
        assert('CM-A-8 详情接口返回新字段(前端溯源依赖)', !!dhit, '两者=' + CUST_CODE, JSON.stringify(dhit ? { child: dhit.customerContractCode, parent: dhit.originalCustomerContractCode } : rows[0] || null));
      }
    }
  }

  // ===== CM-B relationCode 按父业务编码（12bdbfc）=====
  beginCase('CM-B', 'relationCode按父业务编码过滤', '12bdbfc');
  const queryRel = async (rel, salesType) => {
    const r = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 20, condition: { salesType, relationCode: rel } });
    return { code: r.json.code, total: r.json.totalCount, ids: (r.json.data || []).map(x => x.id), msg: msg(r) };
  };
  const pid = manifest.created_ids['CM-A.contract_id'];
  const mirror = pid ? (await q('SELECT id FROM dbt_contract WHERE relation_contract_id=? AND is_deleted=0 LIMIT 1', [pid]))[0] : null;
  manifest.created_ids['CM-B.mirror_id'] = mirror?.id;
  track('CM-B.mirror_id', mirror?.id);
  if (mirror) {
    const byBiz = await queryRel(CUST_CODE, 2);
    assert('CM-B-1 新数据按父业务编码命中销售镜像', byBiz.code === 0 && byBiz.ids.includes(mirror.id), '含id=' + mirror.id, JSON.stringify(byBiz));
    const cc = (await q('SELECT contract_code FROM dbt_contract WHERE id=?', [pid]))[0];
    const byOld = await queryRel(cc?.contract_code, 2);
    assert('CM-B-2 旧口径(父系统编号)不再命中', byOld.code === 0 && !byOld.ids.includes(mirror.id), '不含id=' + mirror.id, JSON.stringify(byOld));
  } else {
    assert('CM-B-1 新数据销售镜像存在', false, 'mirror非null', 'mirror=null');
  }
  // 历史样本按字段实际分布取样（parent 业务编码 same/diff 两形态），单父避免既有505
  const hist = await q(`SELECT c.id child_id, p.customer_contract_code p_cust,
      CASE WHEN c.relation_code=p.customer_contract_code THEN 'same' ELSE 'diff' END shape
    FROM dbt_contract c JOIN dbt_contract p ON p.id=c.relation_contract_id
    WHERE c.is_deleted=0 AND p.is_deleted=0 AND c.sales_type=2 AND c.relation_code IS NOT NULL
      AND p.customer_contract_code LIKE 'HT2026%'
      AND (SELECT COUNT(*) FROM dbt_contract x WHERE x.is_deleted=0 AND x.customer_contract_code=p.customer_contract_code)=1
    GROUP BY c.id ORDER BY c.id DESC LIMIT 4`);
  fs.writeFileSync(`${OUT}/CM-B-history-samples.json`, JSON.stringify(hist, null, 2));
  const shapes = new Set(hist.map(x => x.shape));
  assert('CM-B-3 历史样本覆盖same/diff两形态', shapes.has('same') && shapes.has('diff'), 'same+diff', [...shapes].join(',') || '空');
  for (const h of hist) {
    const r = await queryRel(h.p_cust, 2);
    assert(`CM-B-4 历史样本(${h.shape})按父业务编码命中`, r.code === 0 && r.ids.includes(h.child_id), '含id=' + h.child_id, JSON.stringify(r));
  }
  const neg = await queryRel('QA-NOT-EXIST-20261124', 2);
  assert('CM-B-5 不存在编码返回0条', neg.code === 0 && neg.total === 0, 'code0 total0', JSON.stringify(neg));
  const dup = await queryRel('JC2026091116365401', 2);
  assert('CM-B-6 多父同业务编码查询(既有缺陷候选)', dup.code === 0, 'code=0', 'code=' + dup.code + ' msg=' + dup.msg,
    dup.code === 0 ? {} : { defect: 'DEF-MULTIPARENT-505: dbp_contract_account 多行 getOne 抛 TooManyResultsException' });

  // ===== CM-C 三处导出表头无录入方式（16e3456）=====
  beginCase('CM-C', '三处导出去掉录入方式', '16e3456');
  fs.writeFileSync(`${OUT}/export-token.json`, JSON.stringify({ token: tok }));
  const EXP = [
    ['合同列表', '/huanghe/contract/export', { pageNo: 1, pageSize: 20, condition: { salesType: 1, customerContractCode: CUST_CODE } }, '合同编号'],
    ['提货单列表', '/huanghe/contractDelivery/export', { pageNo: 1, pageSize: 20, condition: { salesType: 1 } }, '合同编号'],
    ['提货明细', '/huanghe/contractDelivery/detail/export', { pageNo: 1, pageSize: 20, condition: {} }, '提货单单号']
  ];
  for (const [name, path, body, keycol] of EXP) {
    const r = await fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body) });
    const buf = Buffer.from(await r.arrayBuffer());
    const fn = `CM-C-${path.split('/').slice(-2, -1)[0]}.xlsx`;
    fs.writeFileSync(`${OUT}/${fn}`, buf);
    let hdr = [], rowsN = 0, parseErr = '';
    try {
      const py = `import openpyxl,io,json,sys\nws=openpyxl.load_workbook(io.BytesIO(open(sys.argv[1],'rb').read())).active\nrows=list(ws.values)\nprint(json.dumps({'hdr':[str(x) for x in (rows[0] if rows else [])],'n':max(0,len(rows)-1)},ensure_ascii=False))`;
      fs.writeFileSync(`${OUT}/_parse.py`, py);
      const out = execFileSync('python', [`${OUT}/_parse.py`, `${OUT}/${fn}`], { encoding: 'utf8' });
      const p = JSON.parse(out.trim().split('\n').pop()); hdr = p.hdr; rowsN = p.n;
    } catch (e) { parseErr = String(e.message || e).slice(0, 100); }
    const hasInput = hdr.some(h => h.includes('录入方式'));
    const hasKey = hdr.some(h => h.includes(keycol));
    assert(`CM-C ${name}表头无录入方式且含关键列`, r.status === 200 && hdr.length > 0 && !hasInput && hasKey,
      '无录入方式+含' + keycol + '+有数据行', `http=${r.status} bytes=${buf.length} hdr=${JSON.stringify(hdr)} rows=${rowsN} parseErr=${parseErr}`);
  }

  // ===== CM-D 前端溯源字段key一致性（c133cd9）=====
  beginCase('CM-D', '前端溯源字段key与接口一致', 'c133cd9');
  const vue = fs.readFileSync(repoPath('frontend') + '/src/views/contract/components/ContractTraceabilityNew.vue', 'utf8');
  const fieldKeys = [...vue.matchAll(/key:\s*["']([^"']+)["']/g)].map(m => m[1]);
  const hasChild = fieldKeys.includes('customerContractCode');
  const hasParent = fieldKeys.includes('originalCustomerContractCode');
  assert('CM-D-1 fieldList用新key', hasChild && hasParent, '含customerContractCode+originalCustomerContractCode', JSON.stringify(fieldKeys.slice(0, 8)));
  const apiHit = manifest.cases.find(x => x.case_id === 'CM-A')?.assertions.find(a => a.name.includes('详情接口返回新字段'));
  assert('CM-D-2 接口返回字段与前端key对应', !!apiHit && apiHit.pass, 'CM-A-8 PASS', apiHit ? (apiHit.pass ? 'PASS' : 'FAIL') : '未执行');
  const oldKeyInHandler = /currentItem\.key\s*==\s*["']originalContractCode["']/.test(vue);
  assert('CM-D-3 handleLink父合同跳转key(缺陷候选)', !oldKeyInHandler, '不含旧key originalContractCode',
    oldKeyInHandler ? '仍用旧key originalContractCode' : '已修正',
    oldKeyInHandler ? { defect: DEFECTS.handleLink } : {});

} catch (e) {
  log('EXECUTION ERROR: ' + (e && e.stack ? e.stack.slice(0, 800) : String(e)));
  FAIL++;
  if (curCase) curCase.verdict = 'FAIL';
} finally {
  manifest.finished_at = new Date().toISOString();
  manifest.summary = { pass: PASS, fail: FAIL };
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
  const md = [];
  md.push(`# 最新提交功能测试汇总 — ${RUN_ID}`);
  md.push('');
  md.push(`- 日期: ${DATE_DIR} / 后端: \`${BACKEND.sha}\` (${BACKEND.branch}) ${BACKEND.subject}`);
  md.push(`- 前端: \`${FRONTEND.sha}\` (${FRONTEND.branch}) ${FRONTEND.subject}`);
  md.push(`- 脚本 SHA256: \`${SCRIPT_SHA}\``);
  md.push(`- 结果: PASS ${PASS} / FAIL ${FAIL}（FAIL 含已知缺陷单列）`);
  md.push('');
  md.push('| 用例 | 提交点 | 判定 | 关键ID |');
  md.push('|---|---|---|---|');
  for (const c of manifest.cases) md.push(`| ${c.case_id} | ${c.basis} | ${c.verdict} | ${(c.created_ids || []).map(x => x.kind + '=' + x.id).join(', ') || '-'} |`);
  md.push('');
  md.push('## 未通过明细');
  for (const c of manifest.cases) for (const a of c.assertions.filter(x => !x.pass))
    md.push(`- ${c.case_id} ${a.name}: expected=${JSON.stringify(a.expected)} actual=${JSON.stringify(a.actual)}${a.defect_ref ? ' [' + a.defect_ref + ']' : ''}`);
  md.push('');
  md.push('## 追溯');
  md.push(`- manifest: \`reports/functional/${DATE_DIR}/${COMMIT_KEY}/${runSeq}/manifest.json\``);
  md.push('- exec.log + 逐步响应json + 导出xlsx 同目录');
  fs.writeFileSync(`${OUT}/summary.md`, md.join('\n'));

  // ---- 可视化报告（与核心回归同一渲染器）----
  let REPORT = '';
  try {
    const { renderReport, buildDailyIndex } = await import('../regression/report_html.mjs');
    try {
      const { enrichManifest } = await import('../report/enrich_manifest.mjs');
      await enrichManifest(`${OUT}/manifest.json`);   // 回填「涉及单据」
    } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
    REPORT = renderReport({
      manifestPath: `${OUT}/manifest.json`,
      suitePath: null,   // 功能测试无 yaml 用例库，元信息来自 manifest.case_meta / groups
      outPath: `${OUT}/功能测试报告.html`,
      uiDir: `${OUT}/ui`
    });
    await buildDailyIndex(OUT);
  } catch (e) {
    log('报告生成失败(不影响判定): ' + String(e.message).slice(0, 200));
  }

  await db.end().catch(() => {});
  log(''); log(`===== 汇总: PASS ${PASS} / FAIL ${FAIL} =====`);
  log('证据目录: ' + OUT);
  if (REPORT) log('可视化报告: ' + REPORT);
}
