import pymysql from 'mysql2/promise';
import fs from 'fs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-A67-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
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

// ==================== A5 复核（已通过178236修复，此处固化断言） ====================
log('===== A5 复核 提货单添加合同 (提货单=4920, 合同=238314, 订单=178236) =====');
const d0 = (await q('SELECT id,delivery_no,is_matched,apply_num,apply_amount,delivery_status FROM dbt_contract_delivery WHERE id=4920'))[0];
log('  DB 提货单: ' + JSON.stringify(d0));
const dd0 = await q('SELECT id,contract_id,contract_order_id,apply_num,delivery_price,delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=4920');
log('  DB 提货明细: ' + JSON.stringify(dd0));
assert('A5-2 提货单已匹配合同', dd0.some(r => Number(r.contract_id) === 238314), 'details=' + dd0.length);
assert('A5-3 is_matched=3已匹配', d0.is_matched === 3, 'is_matched=' + d0.is_matched);
assert('A5-4 申请数量已累计', Number(d0.apply_num) >= 2, 'apply_num=' + d0.apply_num);
assert('A5-5 明细落库(contract_order_id=178236)', dd0.some(r => Number(r.contract_order_id) === 178236), JSON.stringify(dd0.map(r => r.contract_order_id)));
const o0 = (await q('SELECT id,delivered_num,delivery_apply_num,in_transit_num,stock_num FROM dbt_contract_order WHERE id=178236'))[0];
log('  DB 合同订单178236: ' + JSON.stringify(o0));
assert('A5-6 合同订单已提量', Number(o0.delivered_num) > 0 || Number(o0.in_transit_num) > 0, 'delivered=' + o0.delivered_num + ' in_transit=' + o0.in_transit_num);

// ==================== A6 确认提货（背靠背 confirmBackDelivery） ====================
log('');
log('===== A6 确认提货 (POST /contractDelivery/confirmBackDelivery?deliveryId=4920) =====');
// 前置校验：delivery_mode=2 背靠背 + delivery_status=3 待提货
const pre = (await q('SELECT id,delivery_mode,delivery_status,sales_type,is_matched FROM dbt_contract_delivery WHERE id=4920'))[0];
log('  前置: delivery_mode=' + pre.delivery_mode + ' (2=背靠背) delivery_status=' + pre.delivery_status + ' (3=待提货)');
assert('A6-0 前置满足(背靠背+待提货)', pre.delivery_mode === 2 && pre.delivery_status === 3, JSON.stringify(pre));

const r6 = await post('/huanghe/contractDelivery/confirmBackDelivery?deliveryId=4920');
log('confirmBackDelivery: HTTP ' + r6.http + ' code=' + r6.json.code + ' msg=' + (r6.json.message || r6.json.msg || ''));
fs.writeFileSync(OUT + '/confirmBackDelivery-response.json', JSON.stringify(r6.json));
assert('A6-1 确认提货HTTP成功', r6.http === 200 && (r6.json.code === 0 || r6.json.success === true), (r6.json.message || r6.json.msg || '').slice(0, 100));

const d1 = (await q('SELECT id,delivery_status,relation_id,relation_code,delivery_num,store_num FROM dbt_contract_delivery WHERE id=4920'))[0];
log('  DB 提货单 after confirm: ' + JSON.stringify(d1));
assert('A6-2 状态流转待提货(3)→待结算(4)', d1.delivery_status === 4, 'delivery_status=' + d1.delivery_status);
const det1 = await q('SELECT id,delivery_status,delivery_num,delivered_num FROM dbt_contract_delivery_detail WHERE contract_delivery_id=4920');
log('  DB 明细 after confirm: ' + JSON.stringify(det1));
assert('A6-3 明细状态流转→已完成(5)', det1.every(r => r.delivery_status === 5), JSON.stringify(det1.map(r => r.delivery_status)));
// 背靠背自动生成销售提货单
const salesDel = await q("SELECT id,delivery_no,sales_type,delivery_status,contract_id,relation_id FROM dbt_contract_delivery WHERE relation_id=4920 OR (relation_code=(SELECT delivery_no FROM dbt_contract_delivery WHERE id=4920))");
log('  DB 关联销售提货单: ' + JSON.stringify(salesDel));
assert('A6-4 自动生成销售背靠背提货单', salesDel.length > 0, 'sales_deliveries=' + salesDel.length);

// ==================== A7 提货结算 ====================
log('');
log('===== A7 提货结算 (settleApply, 申请2吨/2000元, 量差0≤0.5自动审核) =====');
const det2 = (await q('SELECT id,apply_num,settle_price FROM dbt_contract_delivery_detail WHERE contract_delivery_id=4920 AND contract_id=238314'))[0];
const r7 = await post('/huanghe/contractDelivery/settleApply', [{
  deliveryId: 4920,
  deliveryDetailId: det2.id,
  deliveryNo: '4710',
  contractId: 238314,
  contractCode: 'HT2026112316162601',
  settleNum: Number(det2.apply_num),
  settleAmount: Number(det2.apply_num) * Number(det2.settle_price),
  settleMethod: 1,
  totalAmount: Number(det2.apply_num) * Number(det2.settle_price),
  salesType: 1
}]);
log('settleApply: HTTP ' + r7.http + ' code=' + r7.json.code + ' msg=' + (r7.json.message || r7.json.msg || ''));
fs.writeFileSync(OUT + '/settleApply-response.json', JSON.stringify(r7.json));
assert('A7-1 结算申请HTTP成功', r7.http === 200 && (r7.json.code === 0 || r7.json.success === true), (r7.json.message || r7.json.msg || '').slice(0, 100));

const d2 = (await q('SELECT id,delivery_status,settle_num,settle_amount,settle_method FROM dbt_contract_delivery WHERE id=4920'))[0];
log('  DB 提货单 after settleApply: ' + JSON.stringify(d2));
assert('A7-2 结算数量金额落库', Number(d2.settle_num) > 0 && Number(d2.settle_amount) > 0, 'settle_num=' + d2.settle_num + ' settle_amount=' + d2.settle_amount);
assert('A7-3 量差0≤0.5自动审核→完成(5)', d2.delivery_status === 5, 'delivery_status=' + d2.delivery_status + ' (5完成/7结算中)');

const det3 = await q('SELECT id,settle_num,settle_amount,settle_status,weight_tolerance_num FROM dbt_contract_delivery_detail WHERE contract_delivery_id=4920');
log('  DB 明细 after settle: ' + JSON.stringify(det3));
assert('A7-4 明细结算状态→已结算(2)', det3.every(r => r.settle_status === 2), JSON.stringify(det3.map(r => r.settle_status)));

const pay = await q('SELECT id,pay_order_no,contract_id,delivery_id,total_amount,ref_biz_type,pay_status FROM dbp_pay_order WHERE delivery_id=4920 ORDER BY id DESC LIMIT 5');
log('  DB 结算款支付单: ' + JSON.stringify(pay));
assert('A7-5 生成结算款支付单', pay.length > 0, 'pay_orders=' + pay.length);

// ==================== 汇总 ====================
log('');
log('===== 链路A(A5复核+A6+A7)汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
log('证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', 'PASS=' + PASS + ' FAIL=' + FAIL + '\n');
await db.end();
process.exit(FAIL === 0 ? 0 : 1);
