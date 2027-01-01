import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/core-chain-A-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
fs.mkdirSync(OUT, { recursive: true });

const say = (m) => { console.log(m); fs.appendFileSync(OUT + '/exec.log', m + '\n'); };

// ---- 1. 从测试库取模板（TT 1454 = 合同238277的申请单，真实落库记录）----
const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];

const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
const gd = (await q('SELECT * FROM dbt_tt_goods WHERE apply_id=1454 LIMIT 1'))[0];
const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0]; // 嘉吉粮油（南通）
const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];

say('模板TT=' + tt.id + ' DETAIL=' + det.id + ' GOODS=' + gd.id);
say('客户=' + cust.id + ' ' + cust.customer_name + ' 业务线depositRule=' + bl.deposit_rule + ' depositRatio=' + bl.contract_deposit_ratio);

// ---- 2. 组装一口价采购合同 payload（QA标记，可识别）----
const num = 100, unitPrice = 1000, totalAmount = num * unitPrice;
const taxRate = 9;
const notTaxAmount = Math.round(totalAmount / (1 + taxRate / 100) * 100) / 100;
const taxAmount = Math.round((totalAmount - notTaxAmount) * 100) / 100;
const depositRate = Number(bl.contract_deposit_ratio);
const depositAmount = Math.round(totalAmount * depositRate / 100 * 100) / 100;

const payload = {
  corporationCode: tt.corporation_code,
  categoryCode: tt.category_code,
  categoryId: tt.category_id,
  categoryName: tt.category_name,
  salesType: 1, // 采购
  applyType: 1, // 新增
  status: 1, // 草稿
  buyerId: tt.buyer_id,
  buyerName: tt.buyer_name,
  sellerId: cust.id,
  sellerName: cust.customer_name,
  futureRate: Number(tt.future_rate),
  taxRate: taxRate,
  buCode: tt.bu_code,
  currency: tt.currency,
  source: 1,
  deliveryAddress: tt.delivery_address,
  depositReleaseMethod: bl.deposit_rule === 2 ? 0 : 1,
  weighingBillSettlement: tt.weighing_bill_settlement,
  customerContractCode: 'QA-CORE-20261123-A01',
  memo: 'QA核心回归-一口价合同创建',
  inputType: 1,
  ttDetailAddDTO: {
    applyType: 1,
    contractType: 1,
    paymentType: det.payment_type,
    signTime: '2026-11-23',
    deliveryStartTime: '2026-11-23',
    deliveryEndTime: '2026-12-31',
    weightToleranceRate: Number(det.weight_tolerance_rate) || 0,
    stockIds: det.stock_ids || '',
    totalAmount: totalAmount,
    taxAmount: taxAmount,
    notTaxAmount: notTaxAmount,
    depositRate: depositRate,
    depositAmount: depositAmount,
    contractNum: num,
    signAddress: det.sign_address || ''
  },
  ttGoodsAddDTOList: [{
    goodsId: goods.id,
    goodsName: goods.goods_name,
    goodsCode: goods.goods_code,
    categoryId: goods.category_id,
    categoryName: tt.category_name,
    brandId: goods.brand_id,
    brand: goods.brand,
    modelSpec: goods.model_spec_value,
    modelSpecJson: goods.model_spec_json,
    unit: '吨',
    num: num,
    unitPrice: unitPrice,
    orderAmount: totalAmount,
    taxRate: taxRate,
    goodsNum: num
  }]
};

fs.writeFileSync(OUT + '/payload.json', JSON.stringify(payload, null, 2));
const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
say('payload SHA256=' + hash);

// ---- 3. 真实调用 POST /huanghe/tradeTicket/save ----
const tok = cfgToken();
const resp = await fetch(API + '/huanghe/tradeTicket/save', {
  method: 'POST',
  headers: { token: tok, 'Content-Type': 'application/json;charset=utf-8' },
  body: JSON.stringify(payload)
});
const respText = await resp.text();
say('HTTP ' + resp.status);
say('RESP: ' + respText.slice(0, 1500));
fs.writeFileSync(OUT + '/response.json', respText);

let created = null;
try {
  const j = JSON.parse(respText);
  if (j.code === 200 || j.code === 0) {
    created = j.data;
    say('创建成功 TT id=' + created?.id + ' applyNo=' + created?.apply_no + ' contractId=' + created?.contract_id + ' contractCode=' + created?.contract_code + ' status=' + created?.status);
  } else {
    say('业务返回 code=' + j.code + ' msg=' + (j.msg || j.message));
  }
} catch (e) { say('响应非JSON'); }

// ---- 4. DB 复查 ----
if (created?.id) {
  const chk = (await q('SELECT id,apply_no,status,contract_id,contract_code,customer_contract_code,sales_type,apply_type,seller_name,created_at FROM dbt_trade_ticket WHERE id=?', [created.id]))[0];
  say('DB复查 TT: ' + JSON.stringify(chk));
  const goodsChk = await q('SELECT id,goods_id,goods_name,num,unit_price,order_amount FROM dbt_tt_goods WHERE apply_id=?', [created.id]);
  say('DB复查 GOODS: ' + JSON.stringify(goodsChk));
  const detChk = await q('SELECT id,contract_type,total_amount,deposit_amount,deposit_rate FROM dbt_tt_detail WHERE apply_id=?', [created.id]);
  say('DB复查 DETAIL: ' + JSON.stringify(detChk));
  if (created.contract_id) {
    const c = (await q('SELECT id,contract_code,status,contract_num,total_amount,deposit_amount,prepaid_num,customer_contract_code FROM dbt_contract WHERE id=?', [created.contract_id]))[0];
    say('DB复查 CONTRACT: ' + JSON.stringify(c));
  }
}

await db.end();
say('证据目录: ' + OUT);
process.exit(0);
