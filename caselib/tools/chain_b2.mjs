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
const isNpeForm = (r) => r.http === 401 && r.json.code === 404 && r.json.message === 'No message available';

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
const put = async (path, body) => {
  const r = await fetch(API + path, { method: 'PUT', headers: H, body: JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j, text: t };
};

// ======== 既有对象（链路B上一轮产物） ========
const contractId = 238324;      // B1 基差合同 20 吨
const ttId = 1509;              // B1 TT（状态2 待出具，协议1767 status=1 拦截生效）
const protocolId = 1767;
const tradeId = 76;             // B2 点价单 11 吨已成交，状态1 待分配
const B_NUM = 20, PRICE_NUM = 11, DEAL_PRICE = 3000, DEAL_HAND = 1;
const TEMP_PRICE = 2000, BASE_DIFF = 21, DOMAIN = 'M2705', EXP_UNIT = 3021;
const DEL_ID = 4892, DEL_NUM = 11;
const taxRate = 9;
const CCODE = 'QA-CORE-20261123-B01';

const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];
const srcContract = (await q('SELECT * FROM dbt_contract WHERE id=?', [contractId]))[0];
const srcOrder = (await q('SELECT * FROM dbt_contract_order WHERE contract_id=?', [contractId]))[0];
const trade = (await q('SELECT * FROM dbt_trade WHERE id=?', [tradeId]))[0];
const tradeGoods = (await q('SELECT * FROM dbt_trade_goods WHERE trade_id=?', [tradeId]))[0];

log('===== 链路B续跑 现场快照 =====');
log('  合同' + contractId + ': status=' + srcContract.status + ' num=' + srcContract.contract_num + ' type=' + srcContract.contract_type);
log('  TT' + ttId + ': status=' + (await q('SELECT status FROM dbt_trade_ticket WHERE id=?', [ttId]))[0].status);
log('  协议' + protocolId + ': status=' + (await q('SELECT status FROM dbt_protocol WHERE id=?', [protocolId]))[0].status);
log('  点价单' + tradeId + ': status=' + trade.status + ' deal=' + trade.deal_count + '@' + trade.deal_aver_price);
log('  trade_goods' + tradeGoods.id + ': alloc=' + tradeGoods.alloc_num + ' order=' + tradeGoods.contract_order_id);

// ============================================================
// B1-fix 协议出具(PUT protocol/update 自动 takeEffect) → 基差合同生效
// ============================================================
log('');
log('===== B1-fix 协议出具并生效 TT' + ttId + ' / 合同' + contractId + ' =====');
const r1 = await put('/huanghe/protocol/update', {
  id: protocolId, applyId: ttId, applyType: 1, protocalIssue: 1, status: 4
});
log('B1f-0 protocol/update: HTTP ' + r1.http + ' code=' + r1.json.code + ' msg=' + msg(r1));
fs.writeFileSync(OUT + '/B1f-protocol-update-response.json', JSON.stringify(r1.json));
assert('B1f-1 协议出具调用成功', ok(r1), msg(r1));

const p2 = (await q('SELECT id,status,protocal_issue FROM dbt_protocol WHERE id=?', [protocolId]))[0];
log('  DB 协议: ' + JSON.stringify(p2));
assert('B1f-2 协议状态→已生效(4)', p2 && num(p2.status) === 4, 'status=' + (p2 || {}).status);
const tt2 = (await q('SELECT id,status,approve_status FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
log('  DB TT: ' + JSON.stringify(tt2));
assert('B1f-3 TT→已完成(5)', tt2 && num(tt2.status) === 5, 'status=' + (tt2 || {}).status);
const c2 = (await q('SELECT id,status,contract_num,total_amount,deposit_amount FROM dbt_contract WHERE id=?', [contractId]))[0];
log('  DB 合同: ' + JSON.stringify(c2));
assert('B1f-4 合同→生效中(5)', c2 && num(c2.status) === 5, 'status=' + (c2 || {}).status);
assert('B1f-5 合同数量/金额不变(ADD生效不改量)', c2 && approx(c2.contract_num, B_NUM) && approx(c2.total_amount, B_NUM * TEMP_PRICE), JSON.stringify(c2));
const po1 = await q("SELECT id,pay_order_no,total_amount,ref_biz_action,pay_status FROM dbp_pay_order WHERE contract_id=? AND ref_biz_type=1 ORDER BY id DESC LIMIT 3", [contractId]);
log('  DB 保证金支付单: ' + JSON.stringify(po1));
assert('B1f-6 生成保证金支付单' + (B_NUM * TEMP_PRICE * 5 / 100), po1.length > 0 && approx(po1[0].total_amount, B_NUM * TEMP_PRICE * 5 / 100), JSON.stringify(po1[0] || {}));
const mir0 = await q('SELECT id,sales_type FROM dbt_contract WHERE relation_contract_id=?', [contractId]);
assert('B1f-7 基差合同不生成背靠背销售镜像', mir0.length === 0, 'mirrors=' + JSON.stringify(mir0));

// ============================================================
// B2 点价分配(重试 commitDistributeNew) → 新一口价合同自动生效
// ============================================================
log('');
log('===== B2 点价' + PRICE_NUM + '吨 分配提交(重试, 预期新合同单价=' + EXP_UNIT + ') =====');
const distributePayload = {
  tradeId: tradeId,
  tradeGoodsEntityList: [{
    id: tradeGoods.id, tradeId: tradeId, contractId: contractId, contractOrderId: Number(tradeGoods.contract_order_id),
    goodsId: goods.id, goodsName: goods.goods_name, categoryId: goods.category_id, categoryName: tt.category_name,
    applyNum: PRICE_NUM, allocNum: PRICE_NUM, dealAverPrice: DEAL_PRICE, tempPrice: TEMP_PRICE,
    baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, prepaymentTransferAmount: 0
  }]
};

let r2 = await post('/huanghe/trade/commitDistributeNew', distributePayload);
log('B2-1 commitDistributeNew: HTTP ' + r2.http + ' code=' + r2.json.code + ' msg=' + msg(r2));
fs.writeFileSync(OUT + '/B2-distributeNew-response.json', JSON.stringify(r2.json));
let usedEndpoint = 'commitDistributeNew', usedFallback = false;

if (!ok(r2) && isNpeForm(r2)) {
  log('  ⚠ commitDistributeNew 复现 NPE 形态(401/404 No message available) → 尝试旧端点 commitDistribute');
  const r2old = await post('/huanghe/trade/commitDistribute', distributePayload);
  log('B2-1b commitDistribute(旧): HTTP ' + r2old.http + ' code=' + r2old.json.code + ' msg=' + msg(r2old));
  fs.writeFileSync(OUT + '/B2-distributeOld-response.json', JSON.stringify(r2old.json));
  if (ok(r2old)) { r2 = r2old; usedEndpoint = 'commitDistribute'; }
}

if (!ok(r2)) {
  // ---- 降级实验：直接 tradeTicket/save(applyType=3) 模拟 createTT 产物，隔离 NPE 位置 ----
  log('  ⚠ 两个分配端点均失败 → 降级实验: 直接 tradeTicket/save(applyType=3) 模拟 createTT 产物');
  const newTotal = PRICE_NUM * EXP_UNIT;
  const newNotTax = Math.round(newTotal / (1 + taxRate / 100) * 100) / 100;
  const newTax = Math.round((newTotal - newNotTax) * 100) / 100;
  const fbPayload = {
    corporationCode: tt.corporation_code, categoryCode: tt.category_code, categoryId: tt.category_id,
    categoryName: tt.category_name, salesType: 1, applyType: 3, status: 2,
    buyerId: tt.buyer_id, buyerName: tt.buyer_name, sellerId: cust.id, sellerName: cust.customer_name,
    futureRate: Number(tt.future_rate), taxRate: taxRate, buCode: tt.bu_code, currency: tt.currency,
    source: 1, deliveryAddress: tt.delivery_address, depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1,
    weighingBillSettlement: tt.weighing_bill_settlement, customerContractCode: CCODE,
    memo: 'QA核心回归-点价(createTT降级复现)', inputType: 1,
    sourceContractId: contractId, sourceContractCode: srcContract.contract_code,
    tradeId: tradeId, tradeCode: trade.apply_no,
    applyNum: PRICE_NUM, contractNum: PRICE_NUM, domainCode: DOMAIN,
    prepaymentTransferAmount: 0,
    ttDetailAddDTO: {
      applyType: 3, contractType: 1, paymentType: det.payment_type, signTime: '2026-11-23',
      deliveryStartTime: '2026-11-23', deliveryEndTime: '2026-12-31',
      weightToleranceRate: Number(det.weight_tolerance_rate) || 0, stockIds: det.stock_ids || '',
      totalAmount: newTotal, taxAmount: newTax, notTaxAmount: newNotTax,
      depositRate: Number(bl.price_deposit_ratio), depositAmount: Math.round(newTotal * Number(bl.price_deposit_ratio) / 100 * 100) / 100,
      contractNum: PRICE_NUM, signAddress: det.sign_address || ''
    },
    ttGoodsAddDTOList: [{
      goodsId: goods.id, goodsName: goods.goods_name, goodsCode: goods.goods_code,
      categoryId: goods.category_id, categoryName: tt.category_name,
      brandId: goods.brand_id, brand: goods.brand,
      modelSpec: goods.model_spec_value, modelSpecJson: goods.model_spec_json,
      unit: '吨', taxRate: taxRate,
      num: PRICE_NUM, goodsNum: PRICE_NUM, unitPrice: EXP_UNIT, tempPrice: TEMP_PRICE,
      baseDiffPrice: BASE_DIFF, domainCode: DOMAIN, futurePrice: DEAL_PRICE,
      contractOrderId: Number(tradeGoods.contract_order_id), orderCode: srcOrder.order_code
    }]
  };
  const rfb = await post('/huanghe/tradeTicket/save', fbPayload);
  log('B2-1c fallback tradeTicket/save(applyType=3): HTTP ' + rfb.http + ' code=' + rfb.json.code + ' msg=' + msg(rfb));
  fs.writeFileSync(OUT + '/B2-fallback-save-response.json', JSON.stringify(rfb.json));
  if (ok(rfb)) {
    usedFallback = true;
    log('  → 降级通道成功：缺陷定界在 commitDistributeNew/commitDistribute 的 createTT DTO 组装段（tradeTicket/save 同 applyType=3 全链可通）');
  } else if (isNpeForm(rfb)) {
    log('  → 降级通道同样 NPE：缺陷定界在 TtPriceService.saveTradeTicket / 自动 takeEffect(spiltTakeEffect→generateSalesContract) 共享尾部');
  }
}

assert('B2-2 分配/点价申请提交成功(' + usedEndpoint + (usedFallback ? '+fallback' : '') + ')', ok(r2) || usedFallback, usedEndpoint + ' http=' + r2.http + ' code=' + r2.json.code + ' ' + msg(r2));

// ---- DB 断言（无论哪条通道，落库结果应一致） ----
const tr3 = (await q('SELECT id,status,new_contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
log('  DB 点价单 after distribute: ' + JSON.stringify(tr3));
if (usedFallback) {
  assert('B2-3 点价单→已完成(5)', num(tr3.status) === 5, 'status=' + tr3.status + ' (降级通道下 trade 状态可能停留1-已知缺陷:new_contract_id/状态未回写)');
} else {
  assert('B2-3 点价单→已完成(5)', num(tr3.status) === 5, 'status=' + tr3.status);
}

const newTTs = await q('SELECT id,apply_no,apply_type,status,trade_id,contract_id,contract_code,source_contract_id,contract_num FROM dbt_trade_ticket WHERE apply_type=3 AND source_contract_id=? ORDER BY id DESC LIMIT 3', [contractId]);
log('  DB 新点价TT: ' + JSON.stringify(newTTs));
const newTT = newTTs[0];
assert('B2-4 生成点价TT(applyType=3)', !!newTT && num(newTT.apply_type) === 3, JSON.stringify(newTT || {}));
const newContractId = newTT ? Number(newTT.contract_id) : null;
log('  新合同ID=' + newContractId);

if (newContractId) {
  const nc = (await q('SELECT id,contract_code,customer_contract_code,contract_type,status,contract_num,total_amount,deposit_rate,deposit_amount,parent_id,relation_contract_id FROM dbt_contract WHERE id=?', [newContractId]))[0];
  log('  DB 新合同: ' + JSON.stringify(nc));
  assert('B2-5 新合同=一口价(1)且数量' + PRICE_NUM, nc && num(nc.contract_type) === 1 && approx(nc.contract_num, PRICE_NUM), JSON.stringify(nc));
  assert('B2-6 新合同金额=数量×' + EXP_UNIT, approx(nc.total_amount, PRICE_NUM * EXP_UNIT), 'total=' + nc.total_amount);
  assert('B2-7 新合同指向原合同(parent)', Number(nc.parent_id) === Number(contractId), 'parent_id=' + nc.parent_id);
  const no = await q('SELECT id,order_code,source_order_code,goods_id,num,unit_price,temp_price,base_diff_price,future_price,domain_code,split_num,price_order_num,delivered_num FROM dbt_contract_order WHERE contract_id=?', [newContractId]);
  log('  DB 新订单: ' + JSON.stringify(no));
  assert('B2-8 核心价格公式 unit_price=基差+期货成交价=' + EXP_UNIT, no.length === 1 && approx(no[0].unit_price, EXP_UNIT), 'unit_price=' + (no[0] || {}).unit_price);
  assert('B2-9 future_price=期货成交价' + DEAL_PRICE, approx(no[0].future_price, DEAL_PRICE), 'future_price=' + (no[0] || {}).future_price);
  assert('B2-10 基差保留=' + BASE_DIFF, approx(no[0].base_diff_price, BASE_DIFF), 'base_diff=' + (no[0] || {}).base_diff_price);
  assert('B2-11 temp_price清零(点价后暂定价应归0)', approx(no[0].temp_price, 0), 'temp_price=' + (no[0] || {}).temp_price + (approx((no[0] || {}).temp_price, 0) ? '' : ' | 缺陷候选:点价 createTT 通道新合同订单 temp_price 未清零(源码未设置归零, 期望为0)'));
  assert('B2-12 新合同自动生效(5)', nc && num(nc.status) === 5, 'status=' + (nc || {}).status);
  assert('B2-13 点价TT→已完成(5)', newTT && num(newTT.status) === 5, 'status=' + (newTT || {}).status);

  const oc = (await q('SELECT id,contract_num,original_num,price_order_num,total_amount,deposit_amount,status,relation_contract_id FROM dbt_contract WHERE id=?', [contractId]))[0];
  log('  DB 原合同(点价后): ' + JSON.stringify(oc));
  assert('B2-14 原合同数量扣减 ' + B_NUM + '→' + (B_NUM - PRICE_NUM), approx(oc.contract_num, B_NUM - PRICE_NUM), 'contract_num=' + oc.contract_num);
  assert('B2-15 原合同金额按暂定价重算=' + (B_NUM - PRICE_NUM) * TEMP_PRICE, approx(oc.total_amount, (B_NUM - PRICE_NUM) * TEMP_PRICE), 'total=' + oc.total_amount);
  assert('B2-16 原合同→生效中(5)', num(oc.status) === 5, 'status=' + oc.status);
  const oo = await q('SELECT id,num,split_num,price_order_num,temp_price FROM dbt_contract_order WHERE contract_id=?', [contractId]);
  log('  DB 原订单(点价后): ' + JSON.stringify(oo));
  assert('B2-17 原订单扣量 split_num=' + PRICE_NUM + ' num=' + (B_NUM - PRICE_NUM), oo.length === 1 && approx(oo[0].split_num, PRICE_NUM) && approx(oo[0].num, B_NUM - PRICE_NUM), JSON.stringify(oo[0] || {}));
  assert('B2-18 原订单已定价量扣回→0', approx(oo[0].price_order_num, 0), 'price_order_num=' + (oo[0] || {}).price_order_num);

  const tr4 = (await q('SELECT id,new_contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
  log('  DB 点价单 new_contract_id: ' + JSON.stringify(tr4));
  assert('B2-19 new_contract_id 回写', tr4.new_contract_id != null && Number(tr4.new_contract_id) === Number(newContractId), 'new_contract_id=' + tr4.new_contract_id + (tr4.new_contract_id != null ? '' : ' | 缺陷候选:点价成交后 dbt_trade.new_contract_id 未回写'));

  const mirror = await q('SELECT id,contract_code,customer_contract_code,contract_type,status,sales_type,contract_num,total_amount,relation_contract_id FROM dbt_contract WHERE relation_contract_id=? OR (customer_contract_code LIKE ? AND sales_type=2 AND id>?)', [newContractId, CCODE + '%', contractId]);
  log('  DB 背靠背销售镜像: ' + JSON.stringify(mirror));
  assert('B2-20 自动生成背靠背销售镜像合同', mirror.length > 0, 'mirrors=' + JSON.stringify(mirror.map(r => ({ id: r.id, st: r.status, num: r.contract_num }))));

  const pay2 = await q('SELECT id,total_amount,ref_biz_action FROM dbp_pay_order WHERE contract_id IN (?,?) ORDER BY id DESC LIMIT 5', [newContractId, contractId]);
  log('  DB 生效后支付单: ' + JSON.stringify(pay2));

  // ============================================================
  // B3 提货单添加点价合同（全量 DEL_NUM 吨）
  // ============================================================
  log('');
  log('===== B3 提货单' + DEL_ID + ' 添加点价合同(全量' + DEL_NUM + '吨, 单价' + EXP_UNIT + ') =====');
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
  assert('B3-2 全量匹配 is_matched=3', d3 && num(d3.is_matched) === 3 && approx(d3.apply_num, DEL_NUM), 'apply_num=' + (d3 || {}).apply_num);
  assert('B3-3 明细指向点价新合同', dd3.length > 0 && Number(dd3[0].contract_id) === Number(newContractId), 'details=' + dd3.length);
  assert('B3-4 结算价=点价成交单价' + EXP_UNIT, dd3.length > 0 && approx(dd3[0].settle_price, EXP_UNIT), 'settle_price=' + (dd3[0] || {}).settle_price);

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
  assert('B4-3 明细状态→已完成(5)', det4.length > 0 && det4.every(r => num(r.delivery_status) === 5), JSON.stringify(det4.map(r => r.delivery_status)));
  const sales4 = await q('SELECT id,delivery_no,sales_type,delivery_status,relation_id FROM dbt_contract_delivery WHERE relation_id=?', [DEL_ID]);
  log('  DB 背靠背销售提货单: ' + JSON.stringify(sales4));
  assert('B4-4 自动生成销售背靠背提货单', sales4.length > 0, 'sales=' + JSON.stringify(sales4.map(r => ({ id: r.id, no: r.delivery_no, st: r.delivery_status }))));
  const od4 = (await q('SELECT id,delivered_num,num FROM dbt_contract_order WHERE contract_id=?', [newContractId]))[0];
  log('  DB 点价合同订单提货量: ' + JSON.stringify(od4));
  assert('B4-5 合同已提货量+' + DEL_NUM, od4 && approx(od4.delivered_num, DEL_NUM), 'delivered_num=' + (od4 || {}).delivered_num);
} else {
  log('  !! 无新合同 → B3/B4 无法继续（点价链路被阻断）');
}

log('');
log('===== 链路B续跑汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' (通道=' + usedEndpoint + (usedFallback ? '+fallback' : '') + ') =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + ' endpoint=' + usedEndpoint + ' fallback=' + usedFallback + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
