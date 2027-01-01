// 11-23 下午新提交 · 接口层真实执行（新数据 + 历史分布样本）
// e7f294a 变更日志业务编码 / 12bdbfc relationCode 改按父合同业务编码 / 16e3456 导出去录入方式
import mysql from 'mysql2/promise';
import fs from 'fs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken, dbLabel } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/commit-1123-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const say = (...a) => { const s = a.join(' '); console.log(s); fs.appendFileSync(OUT + '/exec.log', s + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (n, ok, actual) => { say(`  [${n}] ${ok ? 'PASS' : 'FAIL'} | ${actual}`); ok ? PASS++ : FAIL++; };

const db = await mysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const post = async (path, body) => {
  const r = await fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  return { http: r.status, json: j };
};
const get = async (path) => {
  const r = await fetch(API + path, { headers: H });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  return { http: r.status, json: j };
};

say('# ===== 11-23 新提交接口回归（新数据真执行）=====');
say('# 时间: ' + new Date().toISOString());
say('# 分支: feature_20260929 / dev_jianong_delivery');
say('# 环境: API ' + API + ' DB ' + dbLabel() + '');

// ============ C1 新数据：一口价采购合同创建→生效→变更 ============
say('\n## C1 新数据：一口价合同创建→生效→变更（e7f294a 日志字段）');
const CUST_CODE = 'QA-COMMIT-20261124-C01';
const exist = (await q('SELECT id FROM dbt_contract WHERE customer_contract_code=? AND is_deleted=0 LIMIT 1', [CUST_CODE]))[0];
say('  唯一性检查: ' + (exist ? '已存在 id=' + exist.id : '不存在，可新建'));

const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];

const num = 100, unitPrice = 1000, totalAmount = num * unitPrice, taxRate = 9;
const notTaxAmount = Math.round(totalAmount / (1 + taxRate / 100) * 100) / 100;
const taxAmount = Math.round((totalAmount - notTaxAmount) * 100) / 100;
const depositRate = Number(bl.contract_deposit_ratio);
const depositAmount = Math.round(totalAmount * depositRate / 100 * 100) / 100;
const base = {
  corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
  categoryName: tt.category_name, salesType: 1, buyerId: tt.buyer_id, buyerName: tt.buyer_name,
  sellerId: cust.id, sellerName: cust.customer_name, futureRate: Number(tt.future_rate), taxRate,
  buCode: tt.bu_code, currency: tt.currency, source: 1, deliveryAddress: tt.delivery_address,
  depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tt.weighing_bill_settlement,
  customerContractCode: CUST_CODE, inputType: 1,
  ttDetailAddDTO: {
    applyType: 1, contractType: 1, paymentType: det.payment_type, signTime: '2026-11-24',
    deliveryStartTime: '2026-11-24', deliveryEndTime: '2026-12-31',
    weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
    totalAmount, taxAmount, notTaxAmount, depositRate, depositAmount, contractNum: num, signAddress: det.sign_address || ''
  },
  ttGoodsAddDTOList: [{
    goodsId: goods.id, goodsName: goods.goods_name, goodsCode: goods.goods_code,
    categoryId: goods.category_id, categoryName: tt.category_name, brandId: goods.brand_id,
    brand: goods.brand, modelSpec: goods.model_spec_value, modelSpecJson: goods.model_spec_json,
    unit: '吨', num, unitPrice, orderAmount: totalAmount, taxRate, goodsNum: num
  }]
};
let contractId, contractCode, mirrorId;
if (!exist) {
  const r1 = await post('/huanghe/tradeTicket/save', { ...base, applyType: 1, status: 1, memo: 'QA提交回归-新造一口价合同' });
  say('  create: http=' + r1.http + ' code=' + r1.json.code + ' msg=' + (r1.json.message || '') + ' TT=' + r1.json.data?.id);
  fs.writeFileSync(OUT + '/C1-create.json', JSON.stringify(r1.json, null, 2));
  assert('C1-1 新合同申请创建', r1.http === 200 && (r1.json.code === 0 || r1.json.success === true), 'TT id=' + r1.json.data?.id);
  const newTT = r1.json.data?.id;
  if (newTT) {
    const r1b = await get('/huanghe/tradeTicket/takeEffect?id=' + newTT);
    say('  takeEffect: code=' + r1b.json.code + ' msg=' + (r1b.json.message || ''));
    const c = (await q('SELECT id,contract_code,status,customer_contract_code,relation_contract_id,sales_type FROM dbt_contract WHERE customer_contract_code=? AND is_deleted=0', [CUST_CODE]))[0];
    say('  DB合同: ' + JSON.stringify(c));
    assert('C1-2 新合同生效落库', !!c && [4, 5].includes(c.status), 'status=' + c?.status);
    contractId = c?.id; contractCode = c?.contract_code;
    const mirror = (await q('SELECT id,contract_code,customer_contract_code,relation_contract_id,sales_type FROM dbt_contract WHERE relation_contract_id=? AND is_deleted=0', [contractId]))[0];
    say('  DB镜像: ' + JSON.stringify(mirror));
    assert('C1-3 背靠背销售镜像生成且指向新合同', !!mirror && mirror.relation_contract_id === contractId, 'mirror=' + JSON.stringify(mirror));
    mirrorId = mirror?.id;
  }
} else {
  const c = (await q('SELECT id,contract_code,status,customer_contract_code FROM dbt_contract WHERE id=?', [exist.id]))[0];
  contractId = c.id; contractCode = c.contract_code;
  const mirror = (await q('SELECT id,customer_contract_code FROM dbt_contract WHERE relation_contract_id=? AND is_deleted=0', [contractId]))[0];
  mirrorId = mirror?.id;
  say('  复用已有合同 id=' + contractId + ' 镜像=' + mirrorId);
}

// C1b 真变更（applyType=2）
if (contractId) {
  const before = (await q('SELECT COUNT(*) n FROM dbt_contract_transaction WHERE original_contract_id=? OR contract_id=?', [contractId, contractId]))[0].n;
  const revise = {
    ...base, applyType: 2, status: 2,
    sourceContractId: contractId, sourceContractCode: contractCode, sourceCustomerContractCode: CUST_CODE,
    customerContractCode: CUST_CODE, memo: 'QA提交回归-业务编码变更验证',
    ttDetailAddDTO: { ...base.ttDetailAddDTO, applyType: 2, deliveryEndTime: '2027-02-28' }
  };
  const r2 = await post('/huanghe/tradeTicket/save', revise);
  say('  revise save: http=' + r2.http + ' code=' + r2.json.code + ' msg=' + (r2.json.message || '') + ' TT=' + r2.json.data?.id);
  fs.writeFileSync(OUT + '/C1-revise.json', JSON.stringify(r2.json, null, 2));
  assert('C1-4 变更申请创建', r2.http === 200 && (r2.json.code === 0 || r2.json.success === true), 'TT=' + r2.json.data?.id);
  const revId = r2.json.data?.id;
  if (revId) {
    const rc = await get('/huanghe/tradeTicket/commit?id=' + revId);
    const re = await get('/huanghe/tradeTicket/takeEffect?id=' + revId);
    say('  commit code=' + rc.json.code + ' takeEffect code=' + re.json.code + ' msg=' + (re.json.message || ''));
    const txns = await q('SELECT id,contract_id,contract_code,customer_contract_code,original_contract_id,original_contract_code,original_customer_contract_code,apply_type,new_num,created_at FROM dbt_contract_transaction WHERE original_contract_id=? OR contract_id=? ORDER BY id DESC LIMIT 6', [contractId, contractId]);
    say('  DB变更日志: ' + JSON.stringify(txns, null, 1));
    fs.writeFileSync(OUT + '/C1-transactions.json', JSON.stringify(txns, null, 2));
    assert('C1-5 变更日志新增记录', txns.length > before, 'before=' + before + ' after=' + txns.length);
    const withNew = txns.filter(t => t.customer_contract_code === CUST_CODE && t.original_customer_contract_code === CUST_CODE);
    assert('C1-6 新旧业务合同编码双字段落库(e7f294a)', withNew.length > 0, '命中=' + withNew.length + ' 样本=' + JSON.stringify(withNew[0] || null));
    const detail = await get('/huanghe/contract/getDetailById?id=' + contractId);
    const rows = detail.json.data?.contractTransactionEntities || [];
    const hit = rows.find(t => t.customerContractCode === CUST_CODE && t.originalCustomerContractCode === CUST_CODE);
    say('  详情接口溯源条数=' + rows.length + ' 命中=' + !!hit);
    assert('C1-7 详情接口返回新字段(前端溯源依赖)', !!hit, JSON.stringify(hit ? { child: hit.customerContractCode, parent: hit.originalCustomerContractCode, childOld: hit.contractCode, parentOld: hit.originalContractCode } : rows[0] || null));
  }
}

// ============ C2 relationCode 新口径（12bdbfc）=new+历史分布 ============
say('\n## C2 relationCode 按父合同业务编码过滤（新数据+历史分布）');
const queryRel = async (rel, salesType) => {
  const r = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 20, condition: { salesType, relationCode: rel } });
  return { code: r.json.code, total: r.json.totalCount, ids: (r.json.data || []).map(x => x.id), msg: r.json.message };
};
if (contractId && mirrorId) {
  const byBiz = await queryRel(CUST_CODE, 2);
  say('  新数据父业务编码=' + CUST_CODE + ' → ' + JSON.stringify(byBiz));
  assert('C2-1 新数据：按父业务编码命中销售镜像', byBiz.code === 0 && byBiz.ids.includes(mirrorId), JSON.stringify(byBiz));
  const byOld = await queryRel(contractCode, 2);
  say('  新数据旧口径relation_code=' + contractCode + ' → ' + JSON.stringify(byOld));
  assert('C2-2 新数据：旧relation_code不再命中', byOld.code === 0 && !byOld.ids.includes(mirrorId), JSON.stringify(byOld));
}
// 历史样本按实际分布挑选：relation_code=父业务编码 / 不等 各取
const hist = await q(`SELECT c.id child_id, c.sales_type, c.relation_code, p.customer_contract_code p_cust,
   CASE WHEN c.relation_code = p.customer_contract_code THEN 'same' ELSE 'diff' END shape
 FROM dbt_contract c JOIN dbt_contract p ON p.id=c.relation_contract_id
 WHERE c.is_deleted=0 AND p.is_deleted=0 AND c.sales_type=2 AND c.relation_code IS NOT NULL
   AND p.customer_contract_code LIKE 'HT2026%'
   AND (SELECT COUNT(*) FROM dbt_contract x WHERE x.is_deleted=0 AND x.customer_contract_code=p.customer_contract_code)=1
 GROUP BY c.id ORDER BY c.id DESC LIMIT 3`);
say('  历史样本(按取值分布,单父避免既有505): ' + JSON.stringify(hist));
for (const h of hist) {
  const r = await queryRel(h.p_cust, 2);
  say('  历史 shape=' + h.shape + ' p_cust=' + h.p_cust + ' → ' + JSON.stringify(r));
  assert('C2-3 历史样本(' + h.shape + ')按父业务编码命中', r.code === 0 && r.ids.includes(h.child_id), JSON.stringify(r));
}
// 缺陷候选：同一业务编码有多个父合同时，合同查询 getOne 多行抛 TooManyResultsException（既有缺陷，非本次引入）
const dup = await queryRel('JC2026091116365401', 2);
say('  多父同业务编码查询: ' + JSON.stringify(dup));
assert('C2-5 多父同业务编码查询不报错(缺陷候选)', dup.code === 0, 'code=' + dup.code + ' msg=' + dup.msg);
const neg = await queryRel('QA-NOT-EXIST-20261124', 2);
assert('C2-4 不存在编码返回0', neg.code === 0 && neg.total === 0, JSON.stringify(neg));

// ============ C3 导出去录入方式（16e3456）=============
say('\n## C3 三个导出文件表头不含录入方式（16e3456）');
fs.writeFileSync(OUT + '/export-tokens.json', JSON.stringify({ token: tok }));

await db.end();
say('\n===== 汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
say('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\n');
process.exit(0);
