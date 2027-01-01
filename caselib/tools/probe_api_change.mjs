// 验证：按前端真实拼装口径（getContractById 全量 + ttDetailAddDTO + goods.splitNum）调用变更 save
import fs from 'fs';
import mysql from 'mysql2/promise';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/api-change-probe-' + Date.now();
fs.mkdirSync(OUT, { recursive: true });
const log = (s) => { console.log(s); fs.appendFileSync(OUT + '/probe.log', String(s) + '\n'); };
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const post = async (p, b) => { const r = await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } return { http: r.status, json: j }; };
const get = async (p) => { const r = await fetch(API + p, { headers: H }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } return { http: r.status, json: j }; };

const tpl = JSON.parse(fs.readFileSync(HERE + '/reports/regression/2026-11-24/16e3456c_895f716d/171158/A1-create-payload.json', 'utf8'));
const suffix = String(Date.now()).slice(-10);
const CODE = 'QA-CORE-APIC-' + suffix;
const create = await post('/huanghe/tradeTicket/save', {
  ...tpl, customerContractCode: CODE, memo: 'QA核心-API变更实测-' + suffix,
  ttDetailAddDTO: { ...tpl.ttDetailAddDTO, depositRate: 0, depositAmount: 0 }
});
log('CREATE code=' + create.json.code + ' id=' + create.json.data?.id);
if (create.json.data?.id) log('TAKEEFFECT code=' + (await get('/huanghe/tradeTicket/takeEffect?id=' + create.json.data.id)).json.code);

const db = await mysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const src = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [CODE]))[0];
log('SRC=' + JSON.stringify(src));

// —— 对齐前端：详情全量作为 form，再覆盖变更字段 ——
const det = (await get('/huanghe/contract/getContractById?id=' + src.id)).json.data;
const SPLIT_NUM = Math.floor(Number(src.contract_num) / 2);
const PRICE = Number(det.unitPrice || 1000);
const amt = SPLIT_NUM * PRICE;
const tax = { totalAmount: amt, notTaxAmount: Math.round(amt / 1.09 * 100) / 100, taxAmount: Math.round((amt - amt / 1.09) * 100) / 100 };
const g0 = (det.orderEntityList || [])[0];
const detailDto = {
  id: det.id, paymentType: det.paymentType, contractType: det.contractType,
  ...tax, depositRate: 0, depositAmount: 0,
  deliveryType: det.deliveryType, invoiceMethod: det.invoiceMethod,
  stockInStartTime: det.stockInStartTime || '', stockInEndTime: det.stockInEndTime || '',
  invoiceStartTime: det.invoiceStartTime || '', invoiceEndTime: det.invoiceEndTime || '',
  deliveryStartTime: det.deliveryStartTime, deliveryEndTime: det.deliveryEndTime,
  weightToleranceRate: det.weightToleranceRate, paymentMethod: det.paymentMethod,
  signAddress: det.signAddress, stockIds: det.stockIds || '', stockId: det.stockId,
  stockAddress: det.stockAddress, deliveryLinkman: det.deliveryLinkman, deliveryPhone: det.deliveryPhone,
  sellerAccountNo: det.sellerAccountNo, sellerInvoiceTitle: det.sellerInvoiceTitle,
  buyerAccountNo: det.buyerAccountNo, buyerInvoiceTitle: det.buyerInvoiceTitle,
  signTime: det.signTime, prepaymentTransferAmount: 0, depositTransferNum: 0
};
const payload = {
  ...det, applyType: 3, status: 2, memo: 'QA核心-API变更实测-' + suffix,
  sourceContractId: det.id, sourceContractCode: det.contractCode,
  originCustomerContractCode: CODE, customerContractCode: '',
  ttDetailAddDTO: detailDto,
  ttGoodsAddDTOList: [{ ...g0, num: SPLIT_NUM, splitNum: SPLIT_NUM, originalNum: Number(src.contract_num),
    unitPrice: PRICE, domainCode: null, baseDiffPrice: null, futurePrice: 0, ...tax }]
};
fs.writeFileSync(OUT + '/change-payload.json', JSON.stringify(payload, null, 2));
const rs = await post('/huanghe/tradeTicket/save', payload);
fs.writeFileSync(OUT + '/change-response.json', JSON.stringify(rs.json, null, 2));
log('CHANGE code=' + rs.json.code + ' msg=' + (rs.json.message || rs.json.msg || '') + ' ttId=' + rs.json.data?.id);
const child = await q('SELECT id,contract_code,customer_contract_code,contract_source,parent_id,status,contract_num FROM dbt_contract WHERE parent_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 2', [src.id]);
log('CHILD=' + JSON.stringify(child));
await db.end();
log('证据目录: ' + OUT);
