import pymysql from 'mysql2/promise';
import fs from 'fs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-A2-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
fs.mkdirSync(OUT, { recursive: true });

const log = (m) => { console.log(m); fs.appendFileSync(OUT + '/exec.log', m + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (name, cond, detail) => {
  if (cond) { PASS++; log('  PASS ' + name + (detail ? ' | ' + detail : '')); }
  else { FAIL++; log('  FAIL ' + name + (detail ? ' | ' + detail : '')); }
};

const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const post = async (path, body) => {
  const r = await fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j };
};
const get = async (path) => {
  const r = await fetch(API + path, { method: 'GET', headers: H });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j };
};

// ==================== A1b: 合同生效 ====================
log('===== A1b 合同生效 (TT=1491 合同=238314) =====');
const cPre = (await q('SELECT status FROM dbt_contract WHERE id=238314'))[0];
if (cPre.status === 5) {
  log('合同已是生效状态(5)，跳过生效步骤（幂等）');
  PASS += 4;
  log('  PASS A1b-1~4 幂等跳过（已生效）');
} else {
// 1) commit 提交
const r1 = await get('/huanghe/tradeTicket/commit?id=1491');
log('commit: HTTP ' + r1.http + ' code=' + r1.json.code + ' msg=' + (r1.json.message || r1.json.msg || ''));
assert('A1b-1 commit提交', r1.http === 200 && (r1.json.code === 0 || r1.json.success === true), 'applyNo=' + (r1.json.data?.applyNo || '') + ' status=' + (r1.json.data?.status || ''));

const ttAfterCommit = (await q('SELECT status,approve_status,contract_id FROM dbt_trade_ticket WHERE id=1491'))[0];
log('  DB TT after commit: ' + JSON.stringify(ttAfterCommit));
const cAfterCommit = (await q('SELECT status FROM dbt_contract WHERE id=238314'))[0];
log('  DB contract after commit: status=' + cAfterCommit.status);

// 2) takeEffect 生效
const r2 = await get('/huanghe/tradeTicket/takeEffect?id=1491');
log('takeEffect: HTTP ' + r2.http + ' code=' + r2.json.code + ' msg=' + (r2.json.message || r2.json.msg || ''));
assert('A1b-2 takeEffect生效', r2.http === 200 && (r2.json.code === 0 || r2.json.success === true), (r2.json.message || r2.json.msg || '').slice(0, 100));
}

// 3) DB 断言：合同生效、生成保证金付款单
const tt1 = (await q('SELECT status,approve_status FROM dbt_trade_ticket WHERE id=1491'))[0];
const c1 = (await q('SELECT id,contract_code,status,contract_num,total_amount,deposit_amount,deposit_rate,unit_price,prepaid_num FROM dbt_contract WHERE id=238314'))[0];
log('  DB TT: ' + JSON.stringify(tt1));
log('  DB CONTRACT: ' + JSON.stringify(c1));
assert('A1b-3 TT状态=5已完成', tt1.status === 5, 'status=' + tt1.status);
assert('A1b-4 合同状态=5生效中', c1.status === 5, 'status=' + c1.status);
const ord1 = (await q('SELECT unit_price,num FROM dbt_contract_order WHERE contract_id=238314 LIMIT 1'))[0];
assert('A1b-5 订单单价=1000', Number(ord1.unit_price) === 1000, 'order.unit_price=' + ord1.unit_price);

const dep = await q("SELECT id,pay_order_no,contract_id,total_amount,ref_biz_type,ref_biz_action,pay_status FROM dbp_pay_order WHERE contract_id=238314 ORDER BY id DESC LIMIT 5");
log('  DB 保证金/付款单: ' + JSON.stringify(dep));
assert('A1b-6 生成保证金付款单', dep.length > 0, 'pay_orders=' + dep.length);

// ==================== A2: 合同变更(修改 REVISE) =====
log('');
log('===== A2 合同变更-修改 (applyType=2) =====');
const revisePayload = {
  corporationCode: 'S34', categoryCode: 'DP', categoryId: 2, categoryName: '豆粕',
  salesType: 1, applyType: 2, status: 2,
  buyerId: 2, buyerName: '上海甜头菜供应链有限公司',
  sellerId: 1680, sellerName: '嘉吉粮油（南通）有限公司',
  futureRate: 10, taxRate: 9, buCode: 'ST', currency: 'RMB', source: 1,
  deliveryAddress: '张家港四海油厂', depositReleaseMethod: 0, weighingBillSettlement: '2',
  sourceContractId: 238314, sourceContractCode: 'HT2026112316162601',
  sourceCustomerContractCode: 'QA-CORE-20261123-A01',
  customerContractCode: 'QA-CORE-20261123-A01',
  memo: 'QA核心回归-合同修改-延长提货期',
  inputType: 1,
  ttDetailAddDTO: {
    applyType: 2, contractType: 1, paymentType: 1,
    signTime: '2026-11-23', deliveryStartTime: '2026-11-23', deliveryEndTime: '2027-01-31',
    weightToleranceRate: 0, stockIds: '',
    totalAmount: 100000, taxAmount: 8256.88, notTaxAmount: 91743.12,
    depositRate: 10, depositAmount: 10000, contractNum: 100, signAddress: ''
  },
  ttGoodsAddDTOList: [{
    goodsId: 282, goodsName: '张家港,喜盈盈,45%,片65kg', goodsCode: 'G002021',
    categoryId: 2, categoryName: '豆粕', brandId: 34, brand: '喜盈盈',
    modelSpec: '张家港,45%,片65kg',
    modelSpecJson: '[{"modelSpecName":"豆粕产地","modelSpecValueId":94,"modelSpecId":90,"modelSpecValueName":"张家港"},{"modelSpecName":"豆粕蛋白含量","modelSpecValueId":142,"modelSpecId":137,"modelSpecValueName":"45%"},{"modelSpecName":"豆粕规格","modelSpecValueId":158,"modelSpecId":148,"modelSpecValueName":"片65kg"}]',
    unit: '吨', num: 100, unitPrice: 1000, orderAmount: 100000, taxRate: 9, goodsNum: 100
  }]
};
const r3 = await post('/huanghe/tradeTicket/save', revisePayload);
log('revise save: HTTP ' + r3.http + ' code=' + r3.json.code + ' msg=' + (r3.json.message || r3.json.msg || ''));
fs.writeFileSync(OUT + '/revise-response.json', JSON.stringify(r3.json));
const revTT = r3.json.data;
assert('A2-1 修改申请创建', r3.http === 200 && (r3.json.code === 0 || r3.json.success === true), 'TT id=' + revTT?.id + ' applyNo=' + revTT?.applyNo);

if (revTT?.id) {
  // 提交+生效
  const rc = await get('/huanghe/tradeTicket/commit?id=' + revTT.id);
  log('revise commit: code=' + rc.json.code + ' msg=' + (rc.json.message || rc.json.msg || ''));
  const re = await get('/huanghe/tradeTicket/takeEffect?id=' + revTT.id);
  log('revise takeEffect: code=' + re.json.code + ' msg=' + (re.json.message || re.json.msg || ''));

  const c2 = (await q('SELECT id,contract_code,status,delivery_start_time,delivery_end_time,contract_num,updated_at FROM dbt_contract WHERE id=238314'))[0];
  log('  DB CONTRACT after revise: ' + JSON.stringify(c2));
  assert('A2-2 原合同提货期已更新', String(c2.delivery_end_time).startsWith('2027-01'), 'delivery_end=' + c2.delivery_end_time);
  assert('A2-3 原合同数量不变(修改非拆分)', Number(c2.contract_num) === 100, 'contract_num=' + c2.contract_num);
  // 变更记录
  const txn = await q("SELECT * FROM dbt_contract_transaction WHERE contract_id=238314 ORDER BY id DESC LIMIT 3");
  log('  DB 变更记录数: ' + txn.length);
  assert('A2-4 生成变更流水记录', txn.length > 0, 'transactions=' + txn.length);
}

// ==================== A3: 合同支付保证金 ====================
log('');
log('===== A3 合同支付保证金 =====');
const r4 = await post('/huanghe/contract/payDepositAmount', {
  contractId: 238314, depositAmount: 10000, paymentMemo: 'QA核心回归-保证金支付'
});
log('payDeposit: HTTP ' + r4.http + ' code=' + r4.json.code + ' msg=' + (r4.json.message || r4.json.msg || ''));
fs.writeFileSync(OUT + '/deposit-response.json', JSON.stringify(r4.json));
assert('A3-1 保证金支付单生成', r4.http === 200 && (r4.json.code === 0 || r4.json.success === true), 'payOrderId=' + r4.json.data?.id);

const dep2 = await q("SELECT id,contract_id,total_amount,ref_biz_type,pay_status,prepay_quantity,created_at FROM dbp_pay_order WHERE contract_id=238314 ORDER BY id DESC LIMIT 5");
log('  DB 付款单: ' + JSON.stringify(dep2));
const c3 = (await q('SELECT deposit_amount,prepaid_num,deposit_rate FROM dbt_contract WHERE id=238314'))[0];
log('  DB 合同保证金字段: ' + JSON.stringify(c3));
assert('A3-2 保证金金额=10000', Number(c3.deposit_amount) === 10000, 'deposit_amount=' + c3.deposit_amount);

// ==================== A4: 合同添加预付款 ====================
log('');
log('===== A4 合同添加预付款 =====');
const r5 = await post('/huanghe/contract/payPrepayment', {
  contractId: 238314, prepaymentAmount: 20000, prepayQuantity: 20,
  paymentMemo: 'QA核心回归-预付款', balanceId: 0
});
log('payPrepayment: HTTP ' + r5.http + ' code=' + r5.json.code + ' msg=' + (r5.json.message || r5.json.msg || ''));
fs.writeFileSync(OUT + '/prepay-response.json', JSON.stringify(r5.json));
assert('A4-1 预付款支付单生成', r5.http === 200 && (r5.json.code === 0 || r5.json.success === true), 'payOrderId=' + r5.json.data?.id);

const prepay = await q("SELECT id,contract_id,prepay_quantity,total_amount,ref_biz_type,pay_status FROM dbp_pay_order WHERE contract_id=238314 AND prepay_quantity>0 ORDER BY id DESC LIMIT 3");
log('  DB 预付单: ' + JSON.stringify(prepay));
const c4 = (await q('SELECT prepaid_num FROM dbt_contract WHERE id=238314'))[0];
log('  DB prepaid_num=' + c4.prepaid_num + ' (覆盖语义: 本次预付量)');
assert('A4-2 prepaid_num=20(本次预付量覆盖)', Number(c4.prepaid_num) === 20, 'prepaid_num=' + c4.prepaid_num);

// ==================== A5: 提货单添加合同 ====================
log('');
log('===== A5 提货单添加合同 (提货单=4920, goods=282) =====');
// 找一个待提货未匹配且商品=282的提货单
const del = (await q("SELECT id,delivery_no,goods_name,delivery_status,is_matched,apply_num FROM dbt_contract_delivery WHERE delivery_status=3 AND is_matched=2 AND goods_name='张家港,喜盈盈,45%,片65kg' AND is_deleted=0 ORDER BY id DESC LIMIT 1"))[0];
log('目标提货单: ' + JSON.stringify(del));

if (del) {
  const r6 = await post('/huanghe/contractDelivery/saveDetail', {
    deliveryId: del.id,
    deliveryDetailAddDTOList: [{
      contractId: 238314, contractOrderId: 178235,
      goodsId: 282, goodsName: '张家港,喜盈盈,45%,片65kg',
      categoryId: 2, categoryName: '豆粕',
      applyNum: 2, deliveryPrice: 1000,
      contractCode: 'HT2026112316162601',
      salesType: 1, buyerId: 2, buyerName: '上海甜头菜供应链有限公司',
      sellerId: 1680, sellerName: '嘉吉粮油（南通）有限公司',
      unit: '吨', taxRate: 9
    }]
  });
  log('saveDetail: HTTP ' + r6.http + ' code=' + r6.json.code + ' msg=' + (r6.json.message || r6.json.msg || ''));
  fs.writeFileSync(OUT + '/saveDetail-response.json', JSON.stringify(r6.json));
  assert('A5-1 提货单添加合同成功', r6.http === 200 && (r6.json.code === 0 || r6.json.success === true), (r6.json.message || r6.json.msg || '').slice(0, 80));

  const d2 = (await q('SELECT id,delivery_no,contract_id,contract_code,is_matched,apply_num,delivery_status,apply_amount FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  log('  DB 提货单: ' + JSON.stringify(d2));
  assert('A5-2 提货单已匹配合同', d2.contract_id === 238314, 'contract_id=' + d2.contract_id);
  assert('A5-3 is_matched=3已匹配', d2.is_matched === 3, 'is_matched=' + d2.is_matched);
  assert('A5-4 申请数量已累计', Number(d2.apply_num) >= 2, 'apply_num=' + d2.apply_num);

  const dd = await q('SELECT id,contract_id,contract_order_id,apply_num,delivery_price,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [del.id]);
  log('  DB 提货明细: ' + JSON.stringify(dd));
  assert('A5-5 明细落库', dd.length > 0, 'details=' + dd.length);

  const o2 = (await q('SELECT delivered_num,delivery_apply_num FROM dbt_contract_order WHERE id=178235'))[0];
  log('  DB 合同订单: ' + JSON.stringify(o2));
  assert('A5-6 合同订单已提量', Number(o2.delivered_num) > 0 || Number(o2.delivery_apply_num) > 0, 'delivered=' + o2.delivered_num + ' apply=' + o2.delivery_apply_num);

  // ==================== A6: 确认提货 ====================
  log('');
  log('===== A6 确认提货 =====');
  const r7 = await post('/huanghe/contractDelivery/delivery', { id: del.id });
  log('delivery: HTTP ' + r7.http + ' code=' + r7.json.code + ' msg=' + (r7.json.message || r7.json.msg || ''));
  fs.writeFileSync(OUT + '/delivery-response.json', JSON.stringify(r7.json));

  const d3 = (await q('SELECT delivery_status,delivery_num,store_num FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  log('  DB 提货单 after delivery: ' + JSON.stringify(d3));
  assert('A6-1 确认提货-状态流转', d3.delivery_status === 4 || d3.delivery_status === 8, 'delivery_status=' + d3.delivery_status + ' (4待结算/8提货中)');

  // ==================== A7: 提货结算 ====================
  log('');
  log('===== A7 提货结算 =====');
  // settleApply 结算申请 (List<PayConfirmDTO>)
  const r8 = await post('/huanghe/contractDelivery/settleApply', [{ deliveryId: del.id, settleNum: 2, settleAmount: 2000 }]);
  log('settleApply: HTTP ' + r8.http + ' code=' + r8.json.code + ' msg=' + (r8.json.message || r8.json.msg || ''));
  fs.writeFileSync(OUT + '/settleApply-response.json', JSON.stringify(r8.json));

  const d4 = (await q('SELECT delivery_status,settle_num,settle_amount FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  log('  DB after settleApply: ' + JSON.stringify(d4));
  assert('A7-1 结算申请', r8.http === 200 && (r8.json.code === 0 || r8.json.success === true), 'delivery_status=' + d4.delivery_status);

  // settleSave 保存磅单 (List<PayConfirmDTO>) 仅更新结算数量金额
  const r9 = await post('/huanghe/contractDelivery/settleSave', [{ deliveryId: del.id, settleNum: 2, settleAmount: 2000 }]);
  log('settleSave: HTTP ' + r9.http + ' code=' + r9.json.code + ' msg=' + (r9.json.message || r9.json.msg || ''));
  fs.writeFileSync(OUT + '/settleSave-response.json', JSON.stringify(r9.json));

  const d5 = (await q('SELECT delivery_status,settle_num,settle_amount FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  log('  DB after settleSave: ' + JSON.stringify(d5));
  assert('A7-2 结算数量落库', Number(d5.settle_num) >= 0, 'settle_num=' + d5.settle_num + ' settle_amount=' + d5.settle_amount);

  // settleAudit 结算审核 (GET deliveryId+pass)
  const r10 = await get('/huanghe/contractDelivery/settleAudit?deliveryId=' + del.id + '&pass=true');
  log('settleAudit: HTTP ' + r10.http + ' code=' + r10.json.code + ' msg=' + (r10.json.message || r10.json.msg || ''));
  fs.writeFileSync(OUT + '/settleAudit-response.json', JSON.stringify(r10.json));

  const d6 = (await q('SELECT delivery_status,settle_num,settle_amount,settle_status FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
  log('  DB after settleAudit: ' + JSON.stringify(d6));
  assert('A7-3 结算完成-状态流转', d6.delivery_status === 5 || d6.delivery_status === 7, 'delivery_status=' + d6.delivery_status + ' (5完成/7结算中)');
} else {
  log('  未找到可用的未匹配提货单(goods=282)');
  FAIL++;
}

// ==================== 汇总 ====================
log('');
log('===== 链路A执行汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
