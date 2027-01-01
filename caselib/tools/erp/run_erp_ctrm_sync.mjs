// ERP 造提货单 → 触发同步 → CTRM DB 断言（HTTP + DB 双断言，证据落盘）
// 用法: node tools/erp/run_erp_ctrm_sync.mjs [deliveryNum]
import { erpApi } from './erp_api.mjs';
import { dbOptions, dbLabel, erpUrl, erpApiBase } from '../lib/config.mjs';
import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const num = Number(process.argv[2] || 5);
const RUN_ID = 'erp-sync-' + new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19) + '-' + process.pid;
const OUT = path.resolve('reports/erp-sync', new Date().toISOString().slice(0, 10), RUN_ID);
fs.mkdirSync(OUT, { recursive: true });
const assertions = [];
function assert(name, ok, actual, expect) {
  assertions.push({ name, result: ok ? 'PASS' : 'FAIL', actual, expect });
  if (!ok) throw new Error(name + ' FAIL: actual=' + JSON.stringify(actual) + ' expect=' + JSON.stringify(expect));
}
function nowStr() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
function dump(name, obj) { fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(obj, null, 2)); }

const listBefore = await erpApi({ path: 'home/delivery/api/searchDeliveryOrder', data: { page: 1, page_size: 5, where: {}, type: '2', is_export: 0 } });
assert('ERP提货单查询', listBefore.code === 0, listBefore.code, 0);
const maxIdBefore = Math.max(...(listBefore.data?.all_driver_order_list?.data || []).map(x => x.id));

const cr = await erpApi({ path: 'home/contract/api/searchSellContractByDelivery', data: { page: 1, pageSize: 30, accountBusinessId: 1, customerName: '', contractCode: '', goodName: '', isFrozen: 0 } });
assert('ERP可提货合同查询', cr.code === 0 && cr.data?.length > 0, { code: cr.code, total: cr.data?.length }, { code: 0, total: '>0' });
const contract = cr.data.find(c => Number(c.leftNum) >= num) || cr.data[0];

const dr = await erpApi({ path: 'home/delivery/api/searchDriver', data: { page: 1, page_size: 20, account_business_id: 1, where: {} } });
assert('ERP司机车辆查询', dr.code === 0 && dr.data?.all_driver?.data?.length > 0, dr.code, 0);
let pick = null;
for (const d of dr.data.all_driver.data) {
  const link = (d.driver_car || []).find(x => x.car && Number(x.car.car_load) >= num);
  if (!link) continue;
  const used = await erpApi({ path: 'home/delivery/api/isPlateNumberUsed?plateNumber=' + encodeURIComponent(link.car.plate_numbers), method: 'get' });
  if (used.code === 0 && used.data !== true) { pick = { d, link }; break; }
}
assert('ERP可用司机车辆', !!pick, !!pick, true);

const createPayload = {
  deliveryType: 2, accountBusinessId: 1, deliveryTime: nowStr(),
  contractInfoList: [{ contractId: contract.contractId, deliveryNum: num, customerId: contract.customerId, depositAmount: 0 }],
  carInfoList: [{ driverId: pick.d.id, carId: pick.link.car_id, deliveryNum: num, carpool: 0, isDriverArrange: 0, appointmentTime: '', appointmentEndTime: '' }]
};
const created = await erpApi({ path: 'home/delivery/api/addDeliveryOrderBySystem', data: createPayload });
assert('ERP创建提货单', created.code === 0, { code: created.code, message: created.message }, { code: 0 });
dump('erp_create_request', createPayload);
dump('erp_create_response', created);

const listAfter = await erpApi({ path: 'home/delivery/api/searchDeliveryOrder', data: { page: 1, page_size: 5, where: {}, type: '2', is_export: 0 } });
const fresh = (listAfter.data?.all_driver_order_list?.data || []).find(x => x.id > maxIdBefore);
assert('ERP新单可核验', !!fresh, fresh || null, 'id>' + maxIdBefore);
const erpDeliveryNo = String(fresh.id);
dump('erp_delivery', fresh);

const step = await erpApi({
  path: 'home/delivery/api/deliveryOrderNextStep',
  data: { deliveryOrderId: fresh.id, remark: 'QA-CORE-ERP-SYNC-' + RUN_ID, syncToCtrm: true, isSyn: 1 }
});
assert('ERP触发同步CTRM', step.code === 0, { code: step.code, message: step.message }, { code: 0 });
dump('erp_sync_step', step);

const db = await mysql.createConnection(dbOptions());
const [rows] = await db.query('SELECT id,delivery_no,contract_code,sales_type,source,delivery_status,is_matched,apply_num,delivery_num,created_at FROM dbt_contract_delivery WHERE delivery_no=? ORDER BY id DESC LIMIT 1', [erpDeliveryNo]);
await db.end();
const row = rows[0];
dump('ctrm_delivery', row || null);
assert('CTRM收到同步提货单', !!row, row || null, 'delivery_no=' + erpDeliveryNo);
assert('CTRM采购方向(sales_type=1)', Number(row.sales_type) === 1, row.sales_type, 1);
assert('CTRM来源=下游推送', String(row.source) === '1', row.source, '1');
assert('CTRM状态=待提货(3)', Number(row.delivery_status) === 3, row.delivery_status, 3);
assert('CTRM未匹配(is_matched=2)', Number(row.is_matched) === 2, row.is_matched, 2);
assert('CTRM数量一致', Number(row.delivery_num) === num, row.delivery_num, num);

const scriptSha = crypto.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex');
const manifest = {
  run_id: RUN_ID, started_at: new Date().toISOString(),
  env: { erp: erpUrl(), erp_api: erpApiBase() + '/', ctrm_db: dbLabel() },
  script_sha256: scriptSha,
  created_ids: { erp_delivery_id: fresh.id, erp_delivery_code: fresh.delivery_code, ctrm_delivery_id: row.id, erp_contract_id: contract.contractId },
  cases: [{ id: 'ERP-SYNC-01', name: 'ERP造提货单→同步CTRM→DB断言', result: 'PASS' }],
  assertions
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, 'summary.md'), '# ERP→CTRM 提货单同步验证\n\n- run_id: ' + RUN_ID + '\n- ERP提货单: ' + fresh.delivery_code + ' (id=' + fresh.id + ')\n- CTRM提货单: id=' + row.id + ' delivery_no=' + row.delivery_no + ' status=' + row.delivery_status + ' is_matched=' + row.is_matched + ' sales_type=' + row.sales_type + '\n- ' + assertions.length + ' 项断言全部 PASS\n');
console.log(JSON.stringify({ ok: true, out: OUT, erp_delivery: fresh.delivery_code, ctrm_id: row.id, assertions: assertions.length }, null, 2));
