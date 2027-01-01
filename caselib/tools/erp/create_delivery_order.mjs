// 在下游 ERP 测试环境创建提货单（真实执行），由 ERP 推送至 CTRM
// 用法: node tools/erp/create_delivery_order.mjs [deliveryNum] [contractCode] [memo_tag]
import { erpApi } from './erp_api.mjs';
import fs from 'fs';
import path from 'path';

const deliveryNum = Number(process.argv[2] || 5);
const wantedCode = process.argv[3] || '';
const memoTag = process.argv[4] || 'QA-CORE-ERP-DELIVERY';
const OUT = path.resolve('reports/erp-delivery-order-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });

function fail(stage, r) {
  fs.writeFileSync(path.join(OUT, 'failed-' + stage + '.json'), JSON.stringify(r, null, 2));
  throw new Error(stage + ' failed: ' + JSON.stringify(r).slice(0, 800));
}
function nowStr() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

const cr = await erpApi({
  path: 'home/contract/api/searchSellContractByDelivery',
  data: { page: 1, pageSize: 30, accountBusinessId: 1, customerName: '', contractCode: wantedCode, goodName: '', isFrozen: 0 }
});
if (cr.code !== 0 || !cr.data?.length) fail('searchSellContractByDelivery', cr);
const contract = cr.data.find(c => Number(c.leftNum) >= deliveryNum) || cr.data[0];

const dr = await erpApi({
  path: 'home/delivery/api/searchDriver',
  data: { page: 1, page_size: 20, account_business_id: 1, where: {} }
});
if (dr.code !== 0 || !dr.data?.all_driver?.data?.length) fail('searchDriver', dr);
let driverInfo = null;
for (const d of dr.data.all_driver.data) {
  const link = (d.driver_car || []).find(x => x.car && Number(x.car.car_load) >= deliveryNum);
  if (!link) continue;
  const plate = link.car.plate_numbers;
  const used = await erpApi({ path: 'home/delivery/api/isPlateNumberUsed?plateNumber=' + encodeURIComponent(plate), method: 'get' });
  if (used.code === 0 && used.data !== true) { driverInfo = { d, link }; break; }
}
if (!driverInfo) fail('pickDriver', { message: 'no available driver/car' });

const payload = {
  deliveryType: 2,
  accountBusinessId: 1,
  deliveryTime: nowStr(),
  contractInfoList: [{
    contractId: contract.contractId,
    deliveryNum,
    customerId: contract.customerId,
    depositAmount: 0
  }],
  carInfoList: [{
    driverId: driverInfo.d.id,
    carId: driverInfo.link.car_id,
    deliveryNum,
    carpool: 0,
    isDriverArrange: 0,
    appointmentTime: '',
    appointmentEndTime: ''
  }]
};
const r = await erpApi({ path: 'home/delivery/api/addDeliveryOrderBySystem', data: payload });
fs.writeFileSync(path.join(OUT, 'contract.json'), JSON.stringify(contract, null, 2));
fs.writeFileSync(path.join(OUT, 'driver.json'), JSON.stringify(driverInfo, null, 2));
fs.writeFileSync(path.join(OUT, 'request.json'), JSON.stringify(payload, null, 2));
fs.writeFileSync(path.join(OUT, 'response.json'), JSON.stringify(r, null, 2));
console.log(JSON.stringify({
  ok: r.code === 0, code: r.code, message: r.message,
  contract_code: contract.contractCode, delivery_num: deliveryNum,
  plate: driverInfo.link.car.plate_numbers, data: r.data, out: OUT
}, null, 2).slice(0, 2500));
if (r.code !== 0) process.exit(3);
