import pymysql from 'mysql2/promise';
import fs from 'fs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-B2-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
fs.mkdirSync(OUT, { recursive: true });

const log = (m) => { console.log(m); fs.appendFileSync(OUT + '/exec.log', m + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (name, cond, detail) => {
  if (cond) { PASS++; log('  PASS ' + name + (detail ? ' | ' + detail : '')); }
  else { FAIL++; log('  FAIL ' + name + ' | ' + (detail || '')); }
};
const num = (x) => (x == null ? NaN : Number(x));
const approx = (a, b, eps = 0.01) => Math.abs(num(a) - b) < eps;
const ok = (r) => r.http === 200 && (r.json.code === 200 || r.json.code === 0);
const msg = (r) => ((r.json.message || r.json.msg || '') + '').slice(0, 160);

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

// ======== 既有对象 ========
const contractId = 238324;         // B1 基差合同 20 吨(已生效)
const newContractId = 238328;      // B2 点价新合同 11 吨(已生效)
const mirrorId = 238329;           // 背靠背销售镜像
const tradeId = 76;
const B_NUM = 20, PRICE_NUM = 11, EXP_UNIT = 3021, TEMP_PRICE = 2000, BASE_DIFF = 21;
const DEL_ID = 4892, DEL_NUM = 11;
const taxRate = 9;

const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];

// ============================================================
// B2 断言补录（applyType=4=ContractActionTypeEnum.PRICE，仅查库不再执行）
// ============================================================
log('===== B2 断言补录(点价落库核验, applyType=PRICE=4) =====');
const newTTs = await q('SELECT id,apply_no,apply_type,status,trade_id,contract_id,contract_code,source_contract_id,contract_num,apply_num FROM dbt_trade_ticket WHERE trade_id=? ORDER BY id DESC LIMIT 3', [tradeId]);
log('  DB 点价TT: ' + JSON.stringify(newTTs));
const newTT = newTTs.find(r => num(r.apply_type) === 4) || newTTs[0];
assert('B2-4 生成点价TT(applyType=4 合同点价)', !!newTT && num(newTT.apply_type) === 4 && Number(newTT.source_contract_id) === Number(contractId), JSON.stringify(newTT || {}));
assert('B2-4b TT状态→已完成(5)', newTT && num(newTT.status) === 5, 'status=' + (newTT || {}).status);
assert('B2-4c TT contract_num 应=11(实际为复制原合同20)', newTT && approx(newTT.contract_num, PRICE_NUM), 'contract_num=' + (newTT || {}).contract_num + (approx((newTT || {}).contract_num, PRICE_NUM) ? '' : ' | 缺陷候选:createTT 未覆写 contractNum, TT.contract_num 沿用原合同20与新合同11不一致'));

const nc = (await q('SELECT id,contract_code,customer_contract_code,contract_type,status,contract_num,total_amount,deposit_rate,deposit_amount,parent_id,relation_contract_id FROM dbt_contract WHERE id=?', [newContractId]))[0];
log('  DB 新合同: ' + JSON.stringify(nc));
assert('B2-5 新合同=一口价(1)且数量' + PRICE_NUM, nc && num(nc.contract_type) === 1 && approx(nc.contract_num, PRICE_NUM), JSON.stringify(nc));
assert('B2-6 新合同金额=数量×' + EXP_UNIT + '=' + PRICE_NUM * EXP_UNIT, approx(nc.total_amount, PRICE_NUM * EXP_UNIT), 'total=' + nc.total_amount);
assert('B2-7 新合同指向原合同(parent)', Number(nc.parent_id) === Number(contractId), 'parent_id=' + nc.parent_id);
assert('B2-8 新合同子编号=原编号-01', nc.contract_code === 'JC2026112320113801-01', 'code=' + nc.contract_code);
assert('B2-9 新合同保证金率=点价比例10%', approx(nc.deposit_rate, 10) && approx(nc.deposit_amount, PRICE_NUM * EXP_UNIT * 0.1), 'rate=' + nc.deposit_rate + ' amt=' + nc.deposit_amount);
assert('B2-10 新合同自动生效(5)', nc && num(nc.status) === 5, 'status=' + (nc || {}).status);

const no = await q('SELECT id,order_code,source_order_code,num,unit_price,temp_price,base_diff_price,future_price,domain_code,split_num,price_order_num FROM dbt_contract_order WHERE contract_id=?', [newContractId]);
log('  DB 新订单: ' + JSON.stringify(no));
assert('B2-11 核心价格公式 unit_price=基差+期货成交价=' + EXP_UNIT, no.length === 1 && approx(no[0].unit_price, EXP_UNIT), 'unit_price=' + (no[0] || {}).unit_price);
assert('B2-12 future_price=期货成交价3000', approx((no[0] || {}).future_price, 3000), 'future_price=' + (no[0] || {}).future_price);
assert('B2-13 基差保留=' + BASE_DIFF, approx((no[0] || {}).base_diff_price, BASE_DIFF), 'base_diff=' + (no[0] || {}).base_diff_price);
assert('B2-14 temp_price清零(点价后暂定价应归0)', approx((no[0] || {}).temp_price, 0), 'temp_price=' + (no[0] || {}).temp_price + (approx((no[0] || {}).temp_price, 0) ? '' : ' | 缺陷候选:点价 createTT 通道新合同订单 temp_price=' + (no[0] || {}).temp_price + ' 未清零(源码未归零, 期望0)'));
assert('B2-15 新订单回指原订单(source_order_code)', no.length === 1 && no[0].source_order_code === 'O20261123048', 'source_order_code=' + (no[0] || {}).source_order_code);

const oc = (await q('SELECT id,contract_num,original_num,price_order_num,total_amount,deposit_amount,status,relation_contract_id FROM dbt_contract WHERE id=?', [contractId]))[0];
log('  DB 原合同(点价后): ' + JSON.stringify(oc));
assert('B2-16 原合同数量扣减 ' + B_NUM + '→' + (B_NUM - PRICE_NUM), approx(oc.contract_num, B_NUM - PRICE_NUM), 'contract_num=' + oc.contract_num);
assert('B2-17 原合同金额按暂定价重算=' + (B_NUM - PRICE_NUM) * TEMP_PRICE, approx(oc.total_amount, (B_NUM - PRICE_NUM) * TEMP_PRICE), 'total=' + oc.total_amount);
assert('B2-18 原合同→生效中(5)', num(oc.status) === 5, 'status=' + oc.status);
const oo = await q('SELECT id,num,split_num,price_order_num,temp_price FROM dbt_contract_order WHERE contract_id=?', [contractId]);
log('  DB 原订单(点价后): ' + JSON.stringify(oo));
assert('B2-19 原订单扣量 split_num=' + PRICE_NUM + ' num=' + (B_NUM - PRICE_NUM), oo.length === 1 && approx(oo[0].split_num, PRICE_NUM) && approx(oo[0].num, B_NUM - PRICE_NUM), JSON.stringify(oo[0] || {}));
assert('B2-20 原订单已定价量扣回→0', approx((oo[0] || {}).price_order_num, 0), 'price_order_num=' + (oo[0] || {}).price_order_num);

const tr4 = (await q('SELECT id,status,new_contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
log('  DB 点价单: ' + JSON.stringify(tr4));
assert('B2-21 点价单→已完成(5)', num(tr4.status) === 5, 'status=' + tr4.status);
assert('B2-22 new_contract_id 回写=' + newContractId, tr4.new_contract_id != null && Number(tr4.new_contract_id) === Number(newContractId), 'new_contract_id=' + tr4.new_contract_id + (tr4.new_contract_id != null ? '' : ' | 缺陷候选:点价完成后 dbt_trade.new_contract_id 未回写新合同ID'));

const mirror = (await q('SELECT id,contract_code,customer_contract_code,contract_type,status,sales_type,contract_num,total_amount,relation_contract_id FROM dbt_contract WHERE id=?', [mirrorId]))[0];
log('  DB 背靠背销售镜像: ' + JSON.stringify(mirror));
assert('B2-23 自动生成背靠背销售镜像(采销反转)', mirror && num(mirror.sales_type) === 2 && Number(mirror.relation_contract_id) === Number(newContractId), JSON.stringify(mirror || {}));
if (mirror) {
  const mo = await q('SELECT id,unit_price,num FROM dbt_contract_order WHERE contract_id=?', [mirrorId]);
  log('  DB 镜像订单: ' + JSON.stringify(mo));
  assert('B2-24 镜像单价=点价单价+10(配置加价)', mo.length > 0 && approx(mo[0].unit_price, EXP_UNIT + 10), 'unit_price=' + (mo[0] || {}).unit_price);
  assert('B2-25 镜像数量=' + PRICE_NUM, mo.length > 0 && approx(mo[0].num, PRICE_NUM), 'num=' + (mo[0] || {}).num);
}
const pro13 = await q('SELECT id,protocol_name,status FROM dbt_protocol WHERE apply_id=1513');
log('  DB 点价TT协议: ' + JSON.stringify(pro13));
assert('B2-26 点价TT协议自动置已生效(4)', pro13.length > 0 && pro13.every(p => num(p.status) === 4), JSON.stringify(pro13));
const pay2 = await q('SELECT id,total_amount,ref_biz_action FROM dbp_pay_order WHERE contract_id IN (?,?) ORDER BY id DESC LIMIT 5', [newContractId, contractId]);
log('  DB 生效后支付单: ' + JSON.stringify(pay2));
assert('B2-27 生成拆分保证金差额支付单2223.1', pay2.length > 0 && approx(pay2[0].total_amount, 2223.1), JSON.stringify(pay2[0] || {}));

// ============================================================
// B3 提货单添加点价合同（全量 DEL_NUM 吨）
// ============================================================
log('');
log('===== B3 提货单' + DEL_ID + ' 添加点价合同238328(全量' + DEL_NUM + '吨, 单价' + EXP_UNIT + ') =====');
const del = (await q('SELECT id,delivery_no,goods_name,delivery_num,delivery_status,is_matched FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  前置: ' + JSON.stringify(del));
assert('B3-0 前置(待提货3+未匹配2)', del && num(del.delivery_status) === 3 && num(del.is_matched) === 2, JSON.stringify(del));
const newOrder = (await q('SELECT id,order_code,num,unit_price FROM dbt_contract_order WHERE contract_id=?', [newContractId]))[0];

const r3 = await post('/huanghe/contractDelivery/saveDetail', {
  deliveryId: DEL_ID,
  deliveryDetailAddDTOList: [{
    contractId: newContractId, contractOrderId: newOrder.id,
    goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
    applyNum: DEL_NUM, deliveryPrice: EXP_UNIT, contractCode: nc.contract_code,
    salesType: 1, buyerId: tt.buyer_id, buyerName: tt.buyer_name,
    sellerId: cust.id, sellerName: cust.customer_name, unit: '吨', taxRate: taxRate
  }]
});
log('B3-1 saveDetail: HTTP ' + r3.http + ' code=' + r3.json.code + ' msg=' + msg(r3));
fs.writeFileSync(OUT + '/B3-saveDetail-response.json', JSON.stringify(r3.json));
assert('B3-1 添加提货合同成功', ok(r3), msg(r3));

const dd3 = await q('SELECT id,contract_id,contract_order_id,apply_num,delivery_status,settle_price,settle_num,settle_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
log('  DB 明细: ' + JSON.stringify(dd3));
const d3 = (await q('SELECT id,is_matched,apply_num,delivery_status FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单: ' + JSON.stringify(d3));
assert('B3-2 全量匹配 is_matched=3', d3 && num(d3.is_matched) === 3 && approx(d3.apply_num, DEL_NUM), 'apply_num=' + (d3 || {}).apply_num + ' is_matched=' + (d3 || {}).is_matched);
assert('B3-3 明细指向点价新合同', dd3.length > 0 && Number(dd3[0].contract_id) === Number(newContractId), 'details=' + dd3.length + ' contract_id=' + (dd3[0] || {}).contract_id);
assert('B3-4 结算价=点价成交单价' + EXP_UNIT, dd3.length > 0 && approx(dd3[0].settle_price, EXP_UNIT), 'settle_price=' + (dd3[0] || {}).settle_price);
assert('B3-5 明细申请量=' + DEL_NUM, dd3.length > 0 && approx(dd3[0].apply_num, DEL_NUM), 'apply_num=' + (dd3[0] || {}).apply_num);

// ============================================================
// B4 确认提货
// ============================================================
log('');
log('===== B4 确认提货 confirmBackDelivery ' + DEL_ID + ' =====');
const r4 = await post('/huanghe/contractDelivery/confirmBackDelivery?deliveryId=' + DEL_ID);
log('B4-1 confirmBackDelivery: HTTP ' + r4.http + ' code=' + r4.json.code + ' msg=' + msg(r4));
fs.writeFileSync(OUT + '/B4-confirm-response.json', JSON.stringify(r4.json));
assert('B4-1 确认提货成功(ERP总量校验通过)', ok(r4), msg(r4));

const d4 = (await q('SELECT id,delivery_status,relation_id,relation_code FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单 after confirm: ' + JSON.stringify(d4));
assert('B4-2 状态流转 待提货(3)→待结算(4)', d4 && num(d4.delivery_status) === 4, 'delivery_status=' + (d4 || {}).delivery_status);
const det4 = await q('SELECT id,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
log('  DB 明细 after confirm: ' + JSON.stringify(det4));
assert('B4-3 明细状态→已完成(5)', det4.length > 0 && det4.every(r => num(r.delivery_status) === 5), JSON.stringify(det4.map(r => r.delivery_status)));
const sales4 = await q('SELECT id,delivery_no,sales_type,delivery_status,relation_id FROM dbt_contract_delivery WHERE relation_id=?', [DEL_ID]);
log('  DB 背靠背销售提货单: ' + JSON.stringify(sales4));
assert('B4-4 自动生成销售背靠背提货单', sales4.length > 0, 'sales=' + JSON.stringify(sales4.map(r => ({ id: r.id, no: r.delivery_no, st: r.delivery_status }))));
const od4 = await q('SELECT id,delivered_num,num FROM dbt_contract_order WHERE contract_id=?', [newContractId]);
log('  DB 点价合同订单提货量: ' + JSON.stringify(od4));
assert('B4-5 合同已提货量+' + DEL_NUM, od4.length > 0 && approx(od4[0].delivered_num, DEL_NUM), 'delivered_num=' + (od4[0] || {}).delivered_num);
const odSrc = await q('SELECT id,delivered_num,num FROM dbt_contract_order WHERE contract_id=?', [contractId]);
log('  DB 原基差订单提货量(应不变): ' + JSON.stringify(odSrc));

log('');
log('===== 链路B收尾汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\nnewContract=' + newContractId + ' mirror=' + mirrorId + ' delivery=' + DEL_ID + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
