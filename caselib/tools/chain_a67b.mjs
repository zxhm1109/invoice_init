import pymysql from 'mysql2/promise';
import fs from 'fs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-A67b-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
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
  const r = await fetch(API + path, { method: 'POST', headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j };
};

// 提货单4919 (4711): 待提货(3) 未匹配(2) delivery_num=11 背靠背(2) — 全量匹配以通过ERP总量校验
const DEL_ID = 4919;
const ORDER_ID = 178236; // 合同238314的订单
const CONTRACT_ID = 238314;

log('===== A5b 提货单添加合同(全量11吨) 提货单=4919 =====');
const del = (await q('SELECT id,delivery_no,goods_name,delivery_num,delivery_mode,delivery_status,is_matched FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  前置: ' + JSON.stringify(del));
assert('A5b-0 前置(待提货+未匹配+背靠背)', del.delivery_status === 3 && del.is_matched === 2 && del.delivery_mode === 2, JSON.stringify(del));

const fullNum = Number(del.delivery_num);
const r1 = await post('/huanghe/contractDelivery/saveDetail', {
  deliveryId: DEL_ID,
  deliveryDetailAddDTOList: [{
    contractId: CONTRACT_ID, contractOrderId: ORDER_ID,
    goodsId: 282, goodsName: '张家港,喜盈盈,45%,片65kg',
    categoryId: 2, categoryName: '豆粕',
    applyNum: fullNum, deliveryPrice: 1000,
    contractCode: 'HT2026112316162601',
    salesType: 1, buyerId: 2, buyerName: '上海甜头菜供应链有限公司',
    sellerId: 1680, sellerName: '嘉吉粮油（南通）有限公司',
    unit: '吨', taxRate: 9
  }]
});
log('saveDetail: HTTP ' + r1.http + ' code=' + r1.json.code + ' msg=' + (r1.json.message || r1.json.msg || ''));
fs.writeFileSync(OUT + '/saveDetail-response.json', JSON.stringify(r1.json));
assert('A5b-1 添加提货合同成功', r1.http === 200 && (r1.json.code === 0 || r1.json.success === true), (r1.json.message || r1.json.msg || '').slice(0, 80));

const dd = await q('SELECT id,contract_id,contract_order_id,apply_num,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
log('  DB 明细: ' + JSON.stringify(dd));
const d1 = (await q('SELECT id,is_matched,apply_num,apply_amount,delivery_status FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单: ' + JSON.stringify(d1));
assert('A5b-2 is_matched=3且全量匹配', d1.is_matched === 3 && Number(d1.apply_num) === fullNum, 'apply_num=' + d1.apply_num + ' expect=' + fullNum);
assert('A5b-3 明细落库', dd.length > 0 && Number(dd[0].contract_id) === CONTRACT_ID, 'details=' + dd.length);

// ==================== A6 确认提货 ====================
log('');
log('===== A6 确认提货 (confirmBackDelivery, 匹配总量=提货单总量' + fullNum + ') =====');
const r2 = await post('/huanghe/contractDelivery/confirmBackDelivery?deliveryId=' + DEL_ID);
log('confirmBackDelivery: HTTP ' + r2.http + ' code=' + r2.json.code + ' msg=' + (r2.json.message || r2.json.msg || ''));
fs.writeFileSync(OUT + '/confirmBackDelivery-response.json', JSON.stringify(r2.json));
assert('A6-1 确认提货成功(ERP匹配总量校验通过)', r2.http === 200 && (r2.json.code === 0 || r2.json.success === true), (r2.json.message || r2.json.msg || '').slice(0, 100));

const d2 = (await q('SELECT id,delivery_status,relation_id,relation_code FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单 after confirm: ' + JSON.stringify(d2));
assert('A6-2 状态流转 待提货(3)→待结算(4)', d2.delivery_status === 4, 'delivery_status=' + d2.delivery_status);
const det2 = await q('SELECT id,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
assert('A6-3 明细状态→已完成(5)', det2.every(r => r.delivery_status === 5), JSON.stringify(det2.map(r => r.delivery_status)));
const salesDel = await q('SELECT id,delivery_no,sales_type,delivery_status,relation_id FROM dbt_contract_delivery WHERE relation_id=?', [DEL_ID]);
log('  DB 自动生成销售背靠背提货单: ' + JSON.stringify(salesDel));
assert('A6-4 自动生成销售背靠背提货单', salesDel.length > 0, 'sales=' + JSON.stringify(salesDel.map(r => ({ id: r.id, no: r.delivery_no, st: r.delivery_status }))));

// ==================== A7 提货结算 ====================
log('');
log('===== A7 提货结算 (settleApply ' + fullNum + '吨/' + fullNum * 1000 + '元, 量差0自动审核) =====');
const det3 = (await q('SELECT id,apply_num,settle_price FROM dbt_contract_delivery_detail WHERE contract_delivery_id=? AND contract_id=?', [DEL_ID, CONTRACT_ID]))[0];
const r3 = await post('/huanghe/contractDelivery/settleApply', [{
  deliveryId: DEL_ID,
  deliveryDetailId: det3.id,
  deliveryNo: del.delivery_no,
  contractId: CONTRACT_ID,
  contractCode: 'HT2026112316162601',
  settleNum: Number(det3.apply_num),
  settleAmount: Number(det3.apply_num) * Number(det3.settle_price),
  settleMethod: 1,
  totalAmount: Number(det3.apply_num) * Number(det3.settle_price),
  salesType: 1
}]);
log('settleApply: HTTP ' + r3.http + ' code=' + r3.json.code + ' msg=' + (r3.json.message || r3.json.msg || ''));
fs.writeFileSync(OUT + '/settleApply-response.json', JSON.stringify(r3.json));
assert('A7-1 结算申请成功', r3.http === 200 && (r3.json.code === 0 || r3.json.success === true), (r3.json.message || r3.json.msg || '').slice(0, 80));

const d3 = (await q('SELECT id,delivery_status,settle_num,settle_amount FROM dbt_contract_delivery WHERE id=?', [DEL_ID]))[0];
log('  DB 提货单 after settle: ' + JSON.stringify(d3));
assert('A7-2 结算数量金额落库', Number(d3.settle_num) === fullNum && Number(d3.settle_amount) === fullNum * 1000, 'settle_num=' + d3.settle_num + ' settle_amount=' + d3.settle_amount);
assert('A7-3 量差0≤0.5自动审核→完成(5)', d3.delivery_status === 5, 'delivery_status=' + d3.delivery_status);
const det4 = await q('SELECT id,settle_num,settle_status,weight_tolerance_num FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [DEL_ID]);
log('  DB 明细 after settle: ' + JSON.stringify(det4));
assert('A7-4 明细已结算(settle_status=2)', det4.every(r => Number(r.settle_status) === 2), JSON.stringify(det4.map(r => r.settle_status)));
const pay = await q('SELECT id,pay_order_no,total_amount,ref_biz_type,pay_status FROM dbp_pay_order WHERE delivery_id=? ORDER BY id DESC LIMIT 5', [DEL_ID]);
log('  DB 支付单: ' + JSON.stringify(pay));
assert('A7-5 生成结算款支付单(2000+)', pay.some(r => Number(r.total_amount) > 0), JSON.stringify(pay.map(r => r.total_amount)));

log('');
log('===== 干净链路A6/A7汇总(提货单4919全量' + fullNum + '吨): PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
