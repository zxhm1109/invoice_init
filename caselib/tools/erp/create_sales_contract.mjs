// 在下游 ERP 测试环境创建销售合同（真实执行，非历史数据冒充）
// 用法: node tools/erp/create_sales_contract.mjs [good_num] [price] [memo_tag]
import { erpApi } from './erp_api.mjs';
import { erpApiBase } from '../lib/config.mjs';
import fs from 'fs';
import path from 'path';

const goodNum = Number(process.argv[2] || 10);
const price = process.argv[3] || '2500';
const memoTag = process.argv[4] || 'QA-CORE-ERP-SELL';
const OUT = path.resolve('reports/erp-sales-contract-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });

function day(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}
function fail(stage, r) {
  fs.writeFileSync(path.join(OUT, 'failed-' + stage + '.json'), JSON.stringify(r, null, 2));
  throw new Error(stage + ' failed: ' + JSON.stringify(r).slice(0, 500));
}

const goodsR = await erpApi({
  path: 'api/goods/base/queryGoods',
  data: { pageNum: 1, pageSize: 10, condition: {} },
  base: erpApiBase() + '/'
});
if (goodsR.code !== 0 || !goodsR.data?.length) fail('queryGoods', goodsR);
const good = goodsR.data[0];

const custR = await erpApi({
  path: 'customer/searchCustomerCompatibleWithPHP',
  data: { page: 1, page_size: 5, account_business_id: 1, where: { status: '0', identity_type: '1' } },
  base: erpApiBase() + '/'
});
if (custR.code !== 0 || !custR.data?.length) fail('queryCustomer', custR);
const cust = custR.data[0];

const tplR = await erpApi({
  path: 'home/template/api/getTemplate',
  data: { categoryType: good.categoryId, contractPurchaseType: 2, contractType: '3', deliveryType: 1 }
});
if (tplR.code !== 0 || !tplR.data?.length) fail('getTemplate', tplR);
const tpl = tplR.data[0];

const ts = Date.now();
const code = 'HTQA' + ts;
const total = (Number(price) * goodNum).toFixed(2);
const goodsAttrs = JSON.parse(good.goodsAttrs || '[]');
const protein = (goodsAttrs.find(a => a.english_name === 'protein') || {}).default_value || '';
const payload = {
  is_pay_before_delivery: 0,
  is_deliverytoprice: 0,
  type: '3',
  contract_category_id: tpl.id,
  admin_id: 1,
  pid: 0,
  category_id: good.categoryId,
  category_name: good.categoryName,
  good_id: String(good.id),
  good_name: good.name,
  good_unit: '吨',
  goods_attrs: good.goodsAttrs || '[]',
  egg_attr: protein,
  delivery_address: good.addressDetails || '',
  address_details: cust.address_details || '',
  confirm_price_end_time: day(30) + ' 14:00:00',
  template_info: '',
  delivery_start_time: day(0),
  delivery_end_time: day(30),
  sign_time: day(0),
  sign_address: '上海浦东',
  html: tpl.detailsHtml || '',
  cash_time: day(3),
  cash_money: (Number(total) * 0.1).toFixed(2),
  contract_remark: memoTag + '-' + ts,
  attr: {},
  id_card: '',
  buyer_name: cust.contact_name || '',
  buyer_phone: cust.contact_phone || '',
  buyer_contract_name: cust.contact_name || '',
  customers_id: cust.id,
  customers_name: cust.name,
  account_business_id: 1,
  trade_buyer_id: cust.trade_buyer_id || 0,
  buyer_business_id: cust.trade_business_id || 0,
  dominant_contract: '',
  contract_code: code,
  rmb: '',
  contract_purchase_type: '2',
  earnest_type: '',
  good_price: price,
  good_num: goodNum,
  remain_num: goodNum,
  contract_total_price: Number(total),
  customer_payment_id: 0,
  money_account_id: 2196,
  deliveryType: 1,
  isOption: 0,
  ratioId: 5
};
const r = await erpApi({ path: 'home/contract/api/addSellContract', data: payload });
fs.writeFileSync(path.join(OUT, 'goods.json'), JSON.stringify(good, null, 2));
fs.writeFileSync(path.join(OUT, 'customer.json'), JSON.stringify(cust, null, 2));
fs.writeFileSync(path.join(OUT, 'template.json'), JSON.stringify(tpl, null, 2));
fs.writeFileSync(path.join(OUT, 'request.json'), JSON.stringify(payload, null, 2));
fs.writeFileSync(path.join(OUT, 'response.json'), JSON.stringify(r, null, 2));
console.log(JSON.stringify({ ok: r.code === 0, code: r.code, message: r.message, contract_code: code, contract_id: r.data?.id || r.data?.contractId || null, out: OUT, err: r.respErrorMessage?.message || null }, null, 2));
if (r.code !== 0) process.exit(3);
