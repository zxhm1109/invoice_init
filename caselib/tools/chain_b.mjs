import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-B-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
fs.mkdirSync(OUT, { recursive: true });

const log = (m) => { console.log(m); fs.appendFileSync(OUT + '/exec.log', m + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (name, cond, detail) => {
  if (cond) { PASS++; log('  PASS ' + name + (detail ? ' | ' + detail : '')); }
  else { FAIL++; log('  FAIL ' + name + ' | ' + (detail || '')); }
};
const num = (x) => (x == null ? NaN : Number(x));
const approx = (a, b, eps = 0.01) => Math.abs(num(a) - b) < eps;
const dstr = (x) => (x instanceof Date ? x.toISOString().slice(0, 10) : String(x).slice(0, 10));

const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const post = async (path, body) => {
  const r = await fetch(API + path, { method: 'POST', headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j, text: t };
};
const get = async (path) => {
  const r = await fetch(API + path, { method: 'GET', headers: H });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j, text: t };
};

// ================= 模板（同 chain_a_create：TT1454 / 商品282 / 客户1680）=================
const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];

// ======== 业务参数（基差链路） ========
const B_NUM = 20;              // B1 基差合同 20 吨
const TEMP_PRICE = 2000;       // 暂定价
const BASE_DIFF = 21;          // 基差
const DOMAIN = 'M2705';        // 期货合约
const FUT_PRICE = 3000;        // 合同期货参考价
const PRICE_NUM = 11;          // B2 点价 11 吨
const DEAL_PRICE = 3000;       // 期货成交均价
const DEAL_HAND = 1;           // 成交 1 手
const EXP_UNIT = 3021;         // 新合同单价 = 21 + 3000
const DEL_ID = 4892;           // B3 提货单 4701，11 吨，张家港/喜盈盈/45%/片65kg
const DEL_NUM = 11;

const taxRate = 9;
const totalAmount = B_NUM * TEMP_PRICE;
const notTaxAmount = Math.round(totalAmount / (1 + taxRate / 100) * 100) / 100;
const taxAmount = Math.round((totalAmount - notTaxAmount) * 100) / 100;
const depositRate = Number(bl.base_diff_deposit_ratio); // 基差保证金比例 5
const depositAmount = Math.round(totalAmount * depositRate / 100 * 100) / 100;

const goodsBase = {
  goodsId: goods.id, goodsName: goods.goods_name, goodsCode: goods.goods_code,
  categoryId: goods.category_id, categoryName: tt.category_name,
  brandId: goods.brand_id, brand: goods.brand,
  modelSpec: goods.model_spec_value, modelSpecJson: goods.model_spec_json,
  unit: '吨', taxRate: taxRate
};

// ============================================================
// B0 基差合同暂定价校验（负例）：tempPrice=0 必须被拒绝，事务回滚不留数据
// ============================================================
log('===== B0 基差合同暂定价校验(负例, tempPrice=0 应被拒绝) =====');
const badPayload = {
  corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
  categoryName: tt.category_name, salesType: 1, applyType: 1, status: 2,
  buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
  futureRate: Number(tt.future_rate), taxRate: taxRate, buCode: tt.bu_code, currency: tt.currency,
  source: 1, deliveryAddress: tt.delivery_address, depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1,
  weighingBillSettlement: tt.weighing_bill_settlement, customerContractCode: 'QA-CORE-20261123-B00',
  memo: 'QA核心回归-基差暂定价校验负例', inputType: 1,
  ttDetailAddDTO: {
    applyType: 1, contractType: 2, paymentType: det.payment_type, signTime: '2026-11-23',
    deliveryStartTime: '2026-11-23', deliveryEndTime: '2026-12-31',
    weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
    totalAmount: 0, taxAmount: 0, notTaxAmount: 0, depositRate: depositRate, depositAmount: 0,
    contractNum: B_NUM, signAddress: det.sign_address || ''
  },
  ttGoodsAddDTOList: [{ ...goodsBase, num: B_NUM, unitPrice: 0, tempPrice: 0, baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, futurePrice: FUT_PRICE, goodsNum: B_NUM }]
};
const r0 = await post('/huanghe/tradeTicket/save', badPayload);
log('B0 save(tempPrice=0): HTTP ' + r0.http + ' code=' + r0.json.code + ' msg=' + ((r0.json.message || r0.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B0-validate-response.json', JSON.stringify(r0.json));
assert('B0-1 tempPrice=0 被拒绝', !(r0.json.code === 200 || r0.json.code === 0), 'code=' + r0.json.code);
assert('B0-2 提示含[未填写暂定价]', ((r0.json.message || r0.json.msg || '') + '').includes('未填写暂定价') || ((r0.json.message || r0.json.msg || '') + '').includes('暂定价'), (r0.json.message || r0.json.msg || '').slice(0, 100));

// ============================================================
// B1 创建基差合同（contractType=2, tempPrice>0, baseDiffPrice, domainCode）
// ============================================================
log('');
log('===== B1 创建基差合同 ' + B_NUM + '吨 暂定价' + TEMP_PRICE + ' 基差' + BASE_DIFF + ' 合约' + DOMAIN + ' =====');
const payload = {
  corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
  categoryName: tt.category_name, salesType: 1, applyType: 1, status: 2,
  buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
  futureRate: Number(tt.future_rate), taxRate: taxRate, buCode: tt.bu_code, currency: tt.currency,
  source: 1, deliveryAddress: tt.delivery_address, depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1,
  weighingBillSettlement: tt.weighing_bill_settlement, customerContractCode: 'QA-CORE-20261123-B01',
  memo: 'QA核心回归-基差合同创建', inputType: 1,
  ttDetailAddDTO: {
    applyType: 1, contractType: 2, paymentType: det.payment_type, signTime: '2026-11-23',
    deliveryStartTime: '2026-11-23', deliveryEndTime: '2026-12-31',
    weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
    totalAmount: totalAmount, taxAmount: taxAmount, notTaxAmount: notTaxAmount,
    depositRate: depositRate, depositAmount: depositAmount, contractNum: B_NUM, signAddress: det.sign_address || ''
  },
  ttGoodsAddDTOList: [{ ...goodsBase, num: B_NUM, unitPrice: 0, tempPrice: TEMP_PRICE, baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, futurePrice: FUT_PRICE, goodsNum: B_NUM }]
};
fs.writeFileSync(OUT + '/B1-payload.json', JSON.stringify(payload, null, 2));
log('B1 payload SHA256=' + crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
const r1 = await post('/huanghe/tradeTicket/save', payload);
log('B1 save: HTTP ' + r1.http + ' code=' + r1.json.code + ' msg=' + ((r1.json.message || r1.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B1-response.json', JSON.stringify(r1.json));
assert('B1-1 基差合同创建成功', r1.http === 200 && (r1.json.code === 200 || r1.json.code === 0), (r1.json.message || r1.json.msg || '').slice(0, 80));

const ttId = r1.json.data?.id;
const contractId = r1.json.data?.contract_id || r1.json.data?.contractId;
log('B1 TT id=' + ttId + ' contractId=' + contractId);
assert('B1-2 返回TT与合同ID', !!ttId && !!contractId, 'tt=' + ttId + ' contract=' + contractId);

if (ttId) {
  const t1 = (await q('SELECT id,apply_no,apply_type,status,contract_id,contract_code,domain_code,customer_contract_code FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
  log('  DB TT: ' + JSON.stringify(t1));
  const dg = await q('SELECT id,goods_id,goods_name,num,unit_price,temp_price,base_diff_price,domain_code,future_price FROM dbt_tt_goods WHERE apply_id=?', [ttId]);
  log('  DB TT GOODS: ' + JSON.stringify(dg));
  const dd = (await q('SELECT id,contract_type,total_amount,deposit_rate,deposit_amount,contract_num FROM dbt_tt_detail WHERE apply_id=?', [ttId]))[0];
  log('  DB TT DETAIL: ' + JSON.stringify(dd));
  assert('B1-3 TT明细 contract_type=2(基差)', dd && num(dd.contract_type) === 2, 'contract_type=' + (dd || {}).contract_type);
  assert('B1-4 TT商品暂定价/基差/合约落库', dg.length === 1 && approx(dg[0].temp_price, TEMP_PRICE) && approx(dg[0].base_diff_price, BASE_DIFF) && dg[0].domain_code === DOMAIN, JSON.stringify(dg[0] || {}));
  assert('B1-5 保证金比例=基差比例5%', approx(dd.deposit_rate, 5) && approx(dd.deposit_amount, depositAmount), 'rate=' + dd.deposit_rate + ' amt=' + dd.deposit_amount);
}
if (contractId) {
  const c1 = (await q('SELECT id,contract_code,contract_type,status,contract_num,total_amount,deposit_rate,deposit_amount,customer_contract_code FROM dbt_contract WHERE id=?', [contractId]))[0];
  log('  DB CONTRACT(生效前): ' + JSON.stringify(c1));
  assert('B1-6 合同类型=2且待生效', c1 && num(c1.contract_type) === 2 && num(c1.status) === 1, 'type=' + (c1 || {}).contract_type + ' status=' + (c1 || {}).status);
  assert('B1-7 合同数量金额', approx(c1.contract_num, B_NUM) && approx(c1.total_amount, totalAmount), 'num=' + c1.contract_num + ' total=' + c1.total_amount);
  const o1 = await q('SELECT id,order_code,goods_id,num,unit_price,temp_price,base_diff_price,domain_code,future_price,price_order_num FROM dbt_contract_order WHERE contract_id=?', [contractId]);
  log('  DB ORDER: ' + JSON.stringify(o1));
  assert('B1-8 订单行暂定价/基差/合约正确', o1.length === 1 && approx(o1[0].temp_price, TEMP_PRICE) && approx(o1[0].base_diff_price, BASE_DIFF) && o1[0].domain_code === DOMAIN && approx(o1[0].unit_price, 0), JSON.stringify(o1[0] || {}));
}

// B1 生效
log('  -- B1b takeEffect --');
const r1e = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
log('B1b takeEffect: HTTP ' + r1e.http + ' code=' + r1e.json.code + ' msg=' + ((r1e.json.message || r1e.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B1-takeEffect-response.json', JSON.stringify(r1e.json));
assert('B1-9 合同生效成功', r1e.http === 200 && (r1e.json.code === 200 || r1e.json.code === 0), (r1e.json.message || r1e.json.msg || '').slice(0, 80));

const c1b = (await q('SELECT id,contract_code,contract_type,status,contract_num,total_amount,deposit_amount FROM dbt_contract WHERE id=?', [contractId]))[0];
log('  DB CONTRACT(生效后): ' + JSON.stringify(c1b));
assert('B1-10 状态→生效(5)', num(c1b.status) === 5, 'status=' + c1b.status);
const t1b = (await q('SELECT id,status FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
assert('B1-11 TT→已完成(5)', num(t1b.status) === 5, 'tt.status=' + t1b.status);
const pay1 = await q('SELECT id,pay_order_no,total_amount,ref_biz_type FROM dbp_pay_order WHERE contract_id=? ORDER BY id DESC LIMIT 5', [contractId]);
log('  DB 保证金支付单: ' + JSON.stringify(pay1));
assert('B1-12 生成保证金充值记录', pay1.length > 0, 'pays=' + pay1.length);
const mirror1 = await q("SELECT id,contract_code,contract_type,status,sales_type,contract_num FROM dbt_contract WHERE customer_contract_code LIKE 'QA-CORE-20261123-B01%'");
log('  DB 背靠背镜像: ' + JSON.stringify(mirror1));
assert('B1-13 背靠背销售合同已生成', mirror1.some(r => num(r.sales_type) === 2), JSON.stringify(mirror1.map(r => ({ id: r.id, st: r.status, sales: r.sales_type }))));

// ============================================================
// B2 合同点价：trade/save → trade/deal → commitDistributeNew → takeEffect 新合同
// ============================================================
log('');
log('===== B2 合同点价 ' + PRICE_NUM + '吨 期货成交价' + DEAL_PRICE + '(预期新合同单价=' + EXP_UNIT + ') =====');
const r2a = await post('/huanghe/trade/save', {
  salesType: 1, tradeType: 3, categoryId: tt.category_id, categoryName: tt.category_name,
  contractId: contractId, domainCode: DOMAIN, transferDomainCode: '',
  applyNum: PRICE_NUM, applyPrice: String(DEAL_PRICE), confirmPriceType: 1, requestCount: DEAL_HAND,
  status: 2, memo: 'QA核心回归-合同点价'
});
log('B2-1 trade/save: HTTP ' + r2a.http + ' code=' + r2a.json.code + ' msg=' + ((r2a.json.message || r2a.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B2-save-response.json', JSON.stringify(r2a.json));
assert('B2-1 点价申请创建成功', r2a.http === 200 && (r2a.json.code === 200 || r2a.json.code === 0), (r2a.json.message || r2a.json.msg || '').slice(0, 80));

let tradeId = r2a.json.data?.id;
log('  trade id=' + tradeId + ' (contractId=' + contractId + ')' + (tradeId === contractId ? '  ⚠ trade.id 与 contract.id 相同(BeanUtil.copyProperties 复制ID)' : ''));
const tr1 = (await q('SELECT id,apply_no,trade_type,status,contract_id,apply_num,deal_count,deal_aver_price,deal_num,request_count,domain_code,pricing_owner FROM dbt_trade WHERE id=?', [tradeId]))[0];
log('  DB TRADE: ' + JSON.stringify(tr1));
assert('B2-2 点价单落库(待成交2/申请量' + PRICE_NUM + ')', tr1 && num(tr1.status) === 2 && approx(tr1.apply_num, PRICE_NUM) && approx(tr1.deal_count, 0), JSON.stringify(tr1));
const tg1 = await q('SELECT id,trade_id,contract_id,contract_order_id,goods_id,apply_num,alloc_num,base_diff_price,temp_price,domain_code FROM dbt_trade_goods WHERE trade_id=?', [tradeId]);
log('  DB TRADE GOODS: ' + JSON.stringify(tg1));
assert('B2-3 点价商品明细自动复制自合同订单', tg1.length === 1 && approx(tg1[0].apply_num, PRICE_NUM) && Number(tg1[0].contract_id) === Number(contractId), 'rows=' + tg1.length);
const co = (await q('SELECT id,price_order_num FROM dbt_contract WHERE id=?', [contractId]))[0];
assert('B2-4 合同已定价量+' + PRICE_NUM, approx(co.price_order_num, PRICE_NUM), 'price_order_num=' + co.price_order_num);

// ---- 成交 ----
const r2b = await post('/huanghe/trade/deal', {
  tradeId: tradeId, tradeType: 3, dealCount: PRICE_NUM, dealNum: DEAL_HAND, dealAverPrice: DEAL_PRICE
});
log('B2-5 trade/deal: HTTP ' + r2b.http + ' code=' + r2b.json.code + ' msg=' + ((r2b.json.message || r2b.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B2-deal-response.json', JSON.stringify(r2b.json));
assert('B2-5 成交成功', r2b.http === 200 && (r2b.json.code === 200 || r2b.json.code === 0), (r2b.json.message || r2b.json.msg || '').slice(0, 80));
const tr2 = (await q('SELECT id,status,deal_count,deal_num,deal_aver_price FROM dbt_trade WHERE id=?', [tradeId]))[0];
log('  DB TRADE after deal: ' + JSON.stringify(tr2));
assert('B2-6 成交数量/均价/手数落库', approx(tr2.deal_count, PRICE_NUM) && approx(tr2.deal_num, DEAL_HAND) && approx(tr2.deal_aver_price, DEAL_PRICE), JSON.stringify(tr2));
assert('B2-7 状态→待分配(1)', num(tr2.status) === 1, 'status=' + tr2.status);
const tdl = await q('SELECT id,trade_id,deal_count,deal_num,deal_aver_price FROM dbt_trade_deal WHERE trade_id=? ORDER BY id DESC LIMIT 3', [tradeId]);
log('  DB TRADE DEAL: ' + JSON.stringify(tdl));
assert('B2-8 成交流水落库', tdl.length > 0, 'rows=' + tdl.length);

// ---- 分配 → createTT 生成新一口价合同 ----
const tradeGoodsId = tg1[0].id;
const contractOrderId = Number(tg1[0].contract_order_id);
const r2c = await post('/huanghe/trade/commitDistributeNew', {
  tradeId: tradeId,
  tradeGoodsEntityList: [{
    id: tradeGoodsId, tradeId: tradeId, contractId: contractId, contractOrderId: contractOrderId,
    goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
    applyNum: PRICE_NUM, allocNum: PRICE_NUM, dealAverPrice: DEAL_PRICE, tempPrice: TEMP_PRICE,
    baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, prepaymentTransferAmount: 0
  }]
});
log('B2-9 commitDistributeNew: HTTP ' + r2c.http + ' code=' + r2c.json.code + ' msg=' + ((r2c.json.message || r2c.json.msg || '') + '').slice(0, 150));
fs.writeFileSync(OUT + '/B2-distribute-response.json', JSON.stringify(r2c.json));
assert('B2-9 提交分配成功', r2c.http === 200 && (r2c.json.code === 200 || r2c.json.code === 0), (r2c.json.message || r2c.json.msg || '').slice(0, 100));
const tr3 = (await q('SELECT id,status FROM dbt_trade WHERE id=?', [tradeId]))[0];
assert('B2-10 点价单→已完成(5)', num(tr3.status) === 5, 'status=' + tr3.status);

// 新 TT（applyType=3 点价）
const newTTs = await q('SELECT id,apply_no,apply_type,status,trade_id,contract_id,contract_code,source_contract_id,source_contract_code,domain_code,contract_num FROM dbt_trade_ticket WHERE trade_id=? ORDER BY id DESC LIMIT 3', [tradeId]);
log('  DB 新点价TT: ' + JSON.stringify(newTTs));
const newTT = newTTs.find(r => num(r.apply_type) === 3) || newTTs[0];
assert('B2-11 生成点价TT(applyType=3, 关联合同/原合同)', !!newTT && num(newTT.apply_type) === 3 && Number(newTT.source_contract_id) === Number(contractId), JSON.stringify(newTT || {}));
const newContractId = newTT ? Number(newTT.contract_id) : null;
log('  新合同ID=' + newContractId);

if (newContractId) {
  const nc = (await q('SELECT id,contract_code,contract_type,status,contract_num,total_amount,deposit_rate,deposit_amount,parent_id,source_apply_type FROM dbt_contract WHERE id=?', [newContractId]))[0];
  log('  DB 新合同(生效前): ' + JSON.stringify(nc));
  assert('B2-12 新合同=一口价(1)且数量' + PRICE_NUM, num(nc.contract_type) === 1 && approx(nc.contract_num, PRICE_NUM), JSON.stringify(nc));
  assert('B2-13 新合同金额=数量×' + EXP_UNIT, approx(nc.total_amount, PRICE_NUM * EXP_UNIT), 'total=' + nc.total_amount);
  assert('B2-14 新合同指向原合同(parent)', Number(nc.parent_id) === Number(contractId), 'parent_id=' + nc.parent_id);
  const no = await q('SELECT id,order_code,source_order_code,goods_id,num,unit_price,temp_price,base_diff_price,future_price,domain_code FROM dbt_contract_order WHERE contract_id=?', [newContractId]);
  log('  DB 新订单: ' + JSON.stringify(no));
  assert('B2-15 核心价格公式 unit_price=基差+期货成交价=' + EXP_UNIT, no.length === 1 && approx(no[0].unit_price, EXP_UNIT), 'unit_price=' + (no[0] || {}).unit_price);
  assert('B2-16 future_price=期货成交价' + DEAL_PRICE, approx(no[0].future_price, DEAL_PRICE), 'future_price=' + no[0].future_price);
  assert('B2-17 基差保留=' + BASE_DIFF, approx(no[0].base_diff_price, BASE_DIFF), 'base_diff=' + no[0].base_diff_price);
  assert('B2-18 temp_price=0(点价后暂定价应清零)', approx(no[0].temp_price, 0), 'temp_price=' + no[0].temp_price + ' (若≠0为缺陷候选:点价新合同暂定价未归零)');
}

// B2 新合同生效
log('  -- B2b takeEffect 新点价TT ' + (newTT || {}).id + ' --');
const r2e = await get('/huanghe/tradeTicket/takeEffect?id=' + (newTT || {}).id);
log('B2b takeEffect: HTTP ' + r2e.http + ' code=' + r2e.json.code + ' msg=' + ((r2e.json.message || r2e.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B2-takeEffect-response.json', JSON.stringify(r2e.json));
assert('B2-19 新合同生效成功', r2e.http === 200 && (r2e.json.code === 200 || r2e.json.code === 0), (r2e.json.message || r2e.json.msg || '').slice(0, 80));

const nc2 = (await q('SELECT id,contract_code,contract_type,status,contract_num,total_amount,deposit_amount FROM dbt_contract WHERE id=?', [newContractId]))[0];
log('  DB 新合同(生效后): ' + JSON.stringify(nc2));
assert('B2-20 新合同状态→生效(5)', nc2 && num(nc2.status) === 5, 'status=' + (nc2 || {}).status);
const oc = (await q('SELECT id,contract_num,original_num,split_num,price_order_num,total_amount,deposit_amount,status FROM dbt_contract WHERE id=?', [contractId]))[0];
log('  DB 原合同(点价后): ' + JSON.stringify(oc));
assert('B2-21 原合同数量扣减 ' + B_NUM + '→' + (B_NUM - PRICE_NUM), approx(oc.contract_num, B_NUM - PRICE_NUM), 'contract_num=' + oc.contract_num);
assert('B2-22 原合同金额按暂定价重算', approx(oc.total_amount, (B_NUM - PRICE_NUM) * TEMP_PRICE), 'total=' + oc.total_amount);
const oo = (await q('SELECT id,num,original_num,split_num,price_order_num,temp_price FROM dbt_contract_order WHERE contract_id=?', [contractId]))[0];
log('  DB 原订单(点价后): ' + JSON.stringify(oo));
assert('B2-23 原订单扣量 split_num=' + PRICE_NUM, approx(oo.split_num, PRICE_NUM) && approx(oo.num, B_NUM - PRICE_NUM), JSON.stringify(oo));
const tr4 = (await q('SELECT id,new_contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
log('  DB 点价单 new_contract_id: ' + JSON.stringify(tr4));
if (tr4.new_contract_id != null) {
  assert('B2-24 new_contract_id 回写', Number(tr4.new_contract_id) === Number(newContractId), 'new_contract_id=' + tr4.new_contract_id);
} else {
  assert('B2-24 new_contract_id 回写', false, 'new_contract_id=null (缺陷候选:点价成交后 dbt_trade.new_contract_id 未回写, 仅 tradeDealProtocol 注释代码会写)');
}
const ttDone = (await q('SELECT id,status FROM dbt_trade_ticket WHERE id=?', [newTT.id]))[0];
assert('B2-25 点价TT→已完成(5)', num(ttDone.status) === 5, 'status=' + ttDone.status);
const mirror2 = await q("SELECT id,contract_code,contract_type,status,sales_type,contract_num FROM dbt_contract WHERE customer_contract_code LIKE 'QA-CORE-20261123-B01%' AND id>?", [contractId]);
log('  DB 点价后镜像: ' + JSON.stringify(mirror2));

// ============================================================
// B3 提货单添加点价合同（全量 ' + DEL_NUM + ' 吨）
// ============================================================
log('');
log('===== B3 提货单' + DEL_ID + ' 添加点价合同(全量' + DEL_NUM + '吨, 单价' + EXP_UNIT + ') =====');
const del = (await q('SELECT id,delivery_no,goods_name,delivery_num,delivery_mode,delivery_status,is_matched FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  前置: ' + JSON.stringify(del));
assert('B3-0 前置(待提货3+未匹配2)', del && num(del.delivery_status) === 3 && num(del.is_matched) === 2, JSON.stringify(del));
const newOrder = (await q('SELECT id,order_code,num,unit_price FROM dbt_contract_order WHERE contract_id=?', [newContractId]))[0];
const ncCode = (await q('SELECT contract_code FROM dbt_contract WHERE id=?', [newContractId]))[0];

const r3 = await post('/huanghe/contractDelivery/saveDetail', {
  deliveryId: DEL_ID,
  deliveryDetailAddDTOList: [{
    contractId: newContractId, contractOrderId: newOrder.id,
    goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
    applyNum: DEL_NUM, deliveryPrice: EXP_UNIT, contractCode: ncCode.contract_code,
    salesType: 1, buyerId: tt.buyer_id, buyerName: tt.buyer_name,
    sellerId: cust.id, sellerName: cust.customer_name, unit: '吨', taxRate: taxRate
  }]
});
log('B3-1 saveDetail: HTTP ' + r3.http + ' code=' + r3.json.code + ' msg=' + ((r3.json.message || r3.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B3-saveDetail-response.json', JSON.stringify(r3.json));
assert('B3-1 添加提货合同成功', r3.http === 200 && (r3.json.code === 200 || r3.json.code === 0), (r3.json.message || r3.json.msg || '').slice(0, 80));

const dd3 = await q('SELECT id,contract_id,contract_order_id,apply_num,delivery_status,settle_price,settle_num,settle_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
log('  DB 明细: ' + JSON.stringify(dd3));
const d3 = (await q('SELECT id,is_matched,apply_num,delivery_status FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单: ' + JSON.stringify(d3));
assert('B3-2 全量匹配 is_matched=3', num(d3.is_matched) === 3 && approx(d3.apply_num, DEL_NUM), 'apply_num=' + d3.apply_num);
assert('B3-3 明细指向点价新合同', dd3.length > 0 && Number(dd3[0].contract_id) === Number(newContractId), 'details=' + dd3.length);
assert('B3-4 结算价=点价成交单价' + EXP_UNIT, dd3.length > 0 && approx(dd3[0].settle_price, EXP_UNIT), 'settle_price=' + (dd3[0] || {}).settle_price);

// ============================================================
// B4 确认提货
// ============================================================
log('');
log('===== B4 确认提货 confirmBackDelivery ' + DEL_ID + ' (匹配总量=提货单总量' + DEL_NUM + ') =====');
const r4 = await post('/huanghe/contractDelivery/confirmBackDelivery?deliveryId=' + DEL_ID);
log('B4-1 confirmBackDelivery: HTTP ' + r4.http + ' code=' + r4.json.code + ' msg=' + ((r4.json.message || r4.json.msg || '') + '').slice(0, 120));
fs.writeFileSync(OUT + '/B4-confirm-response.json', JSON.stringify(r4.json));
assert('B4-1 确认提货成功(ERP总量校验通过)', r4.http === 200 && (r4.json.code === 200 || r4.json.code === 0), (r4.json.message || r4.json.msg || '').slice(0, 100));

const d4 = (await q('SELECT id,delivery_status,relation_id,relation_code FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单 after confirm: ' + JSON.stringify(d4));
assert('B4-2 状态流转 待提货(3)→待结算(4)', num(d4.delivery_status) === 4, 'delivery_status=' + d4.delivery_status);
const det4 = await q('SELECT id,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
assert('B4-3 明细状态→已完成(5)', det4.every(r => num(r.delivery_status) === 5), JSON.stringify(det4.map(r => r.delivery_status)));
const sales4 = await q('SELECT id,delivery_no,sales_type,delivery_status,relation_id FROM dbt_contract_delivery WHERE relation_id=?', [DEL_ID]);
log('  DB 背靠背销售提货单: ' + JSON.stringify(sales4));
assert('B4-4 自动生成销售背靠背提货单', sales4.length > 0, 'sales=' + JSON.stringify(sales4.map(r => ({ id: r.id, no: r.delivery_no, st: r.delivery_status }))));
const od4 = (await q('SELECT id,delivered_num,num FROM dbt_contract_order WHERE contract_id=?', [newContractId]))[0];
log('  DB 点价合同订单提货量: ' + JSON.stringify(od4));
assert('B4-5 合同已提货量+' + DEL_NUM, od4 && approx(od4.delivered_num, DEL_NUM), 'delivered_num=' + (od4 || {}).delivered_num);

log('');
log('===== 链路B汇总(基差' + B_NUM + '吨→点价' + PRICE_NUM + '吨→提货' + DEL_NUM + '吨): PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\n' +
  'B1 contract=' + contractId + ' tt=' + ttId + '\n' +
  'B2 trade=' + tradeId + ' newTT=' + (newTT || {}).id + ' newContract=' + newContractId + '\n' +
  'B3 delivery=' + DEL_ID + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
