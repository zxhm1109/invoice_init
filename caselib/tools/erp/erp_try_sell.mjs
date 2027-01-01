import { erpApi } from './erp_api.mjs';
import fs from 'fs';
import path from 'path';

const OUT = path.resolve('reports/erp-try-sell-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });
const ts = Date.now();
const code = 'QA-ERP-SELL-' + ts;
const day = new Date(ts).toISOString().slice(0, 10);
const end = new Date(ts + 30 * 86400000).toISOString().slice(0, 10);

const payload = {
  is_pay_before_delivery: 0,
  is_deliverytoprice: 0,
  type: '2',
  contract_category_id: 16,
  admin_id: 1,
  pid: 0,
  category_id: 16,
  good_name: '张家港,喜盈盈,45%,片65kg',
  good_id: '282',
  goods_attrs: '[]',
  confirm_price_end_time: end + ' 14:00:00',
  template_info: '',
  delivery_start_time: day,
  delivery_end_time: end,
  delivery_address: '张家港四海油厂',
  sign_time: day,
  sign_address: '上海浦东',
  html: '',
  cash_time: new Date(ts + 3 * 86400000).toISOString().slice(0, 10),
  cash_money: '2500',
  contract_remark: 'QA-CORE-ERP-SELL-' + ts,
  attr: {},
  id_card: '',
  buyer_name: '大富翁',
  buyer_phone: '15618610895',
  buyer_contract_name: '大富翁',
  customers_id: 1,
  customers_name: '舒宝',
  account_business_id: 1,
  trade_buyer_id: 6369,
  buyer_business_id: 7808,
  dominant_contract: '',
  contract_code: code,
  egg_attr: '',
  rmb: '贰万伍仟元整',
  contract_purchase_type: '2',
  earnest_type: '',
  good_price: '2500',
  good_num: 10,
  remain_num: 10,
  contract_total_price: 25000,
  customer_payment_id: 0,
  money_account_id: 2196,
  address_details: '上海市市辖区浦东新区曲阳路999号',
  deliveryType: 1,
  isOption: 0,
  ratioId: 5
};
const r = await erpApi({ path: 'home/contract/api/addSellContract', data: payload });
fs.writeFileSync(path.join(OUT, 'request.json'), JSON.stringify(payload, null, 2));
fs.writeFileSync(path.join(OUT, 'response.json'), JSON.stringify(r, null, 2));
console.log(JSON.stringify({ code: r.code, message: r.message, data: r.data, out: OUT }, null, 2).slice(0, 3000));
