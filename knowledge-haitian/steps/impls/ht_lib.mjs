// 海天合同模块 AITF 片段公共库：API 调用 + 数据库断言 + 海天 TT 基础报文
// 依赖 caselib 配置（环境/凭据）与 mysql2，不硬编码地址与口令。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CASELIB = path.resolve(here, '../../../caselib');
const require = createRequire(path.join(CASELIB, 'package.json'));
const mysql = require('mysql2/promise');
const REFRESH_AUTH = path.join(CASELIB, 'tools/haitian/refresh_auth.mjs');

function env() {
  const cfg = JSON.parse(fs.readFileSync(path.join(CASELIB, 'config/caselib.config.json'), 'utf8')).profiles['haitian-full'];
  const auth = JSON.parse(fs.readFileSync(path.join(CASELIB, 'raw/haitian_auth.json'), 'utf8'));
  return { api: cfg.systems.CTRM.api, db: cfg.db, token: auth.token };
}

/** AITF 受控执行期内登录态自愈：调用 guard 白名单 refresh_auth.mjs，同步 API token 与浏览器 cookie */
export function refreshAuth() {
  const r = spawnSync(process.execPath, [REFRESH_AUTH], { encoding: 'utf8', timeout: 30000 });
  return r.status === 0;
}
const E = env();

export async function openDb() {
  const conn = await mysql.createConnection({ host: E.db.host, port: E.db.port, user: E.db.user, password: E.db.password, database: E.db.database, charset: 'utf8mb4' });
  const q = async (sql, p = []) => (await conn.query(sql, p))[0];
  return { conn, q };
}

async function callApi(method, p, body, retried = false) {
  try {
    const token = env().token;
    const r = await fetch(E.api + p, {
      method,
      headers: { token, 'Content-Type': 'application/json;charset=utf-8' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch {}
    const expired = r.status === 401 || /登录已过期|登录超时|token.*expired/i.test(text);
    if (expired && !retried && refreshAuth()) return callApi(method, p, body, true);
    return { status: r.status, ok: r.ok, code: j?.code, msg: j?.message, data: j?.data, raw: text.slice(0, 600) };
  } catch (e) {
    return { status: 0, ok: false, error: String(e.message || e) };
  }
}
export async function api(method, p, body) {
  return callApi(method, p, body, false);
}

// ===== 系统原生 AI 单据标记（禁止手动改库） =====
// 1) 合同 / TT：customerContractCode → 前端「业务合同编号」/ 库 dbt_contract.customer_contract_code、dbt_trade_ticket.customer_contract_code
// 2) 提货单：memo / deliveryMemo → 前端「备注」/ 库 dbt_contract_delivery.memo、delivery_memo
// 3) 库内虽有 input_type(1-人工录入 2-AI录入) 列，但后端 DTO/前端表单未暴露该字段，故不手工改库，统一走系统字段。
// 标记格式：HTAI-<轮次>-<方向>-<用例/场景>（HTAI = 海天项目本测试平台专属，避免与其他 AI 的 AITF-/QA-CT- 标记混淆），可从页面与库中直接区分 AI 创建与人工创建（人工合同该字段=系统合同号）。
export const AI_MARK_PREFIX = 'HTAI';
export const AI_MARK_ROUND = String(process.env.AITF_ROUND || process.env.HT_AI_ROUND || 'RUN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
export const DIRECTION = { PURCHASE: 1, SALE: 2, nameOf: (v) => Number(v) === 1 ? '采购' : Number(v) === 2 ? '销售' : '未知' };

export function aiMark(scope = 'AUTO', caseId = '', direction = '') {
  const dir = direction ? String(direction).toUpperCase().slice(0, 4) : '';
  const parts = [AI_MARK_PREFIX, AI_MARK_ROUND || 'RUN', dir, String(caseId || scope || 'AUTO')];
  return parts.filter(Boolean).join('-').replace(/[^A-Z0-9_-]/g, '').slice(0, 64);
}
export const aiContractCode = (caseId, scope = 'CT', direction = '') => aiMark(scope, caseId, direction);
export const aiDeliveryMemo = (caseId, scope = 'DLV', direction = '') => aiMark(scope, caseId, direction);

/** 用系统原生字段给合同/TT 报文打 AI 标记，保留调用方显式覆盖值 */
export function markContractPayload(body, caseId, scope = 'CT', direction = '') {
  const mark = aiContractCode(caseId, scope, direction);
  const out = { ...body };
  if (out.customerContractCode === undefined || out.customerContractCode === null || out.customerContractCode === '') out.customerContractCode = mark;
  if (out.memo === undefined) out.memo = mark;
  else if (out.memo && !String(out.memo).includes(AI_MARK_PREFIX)) out.memo = `${out.memo} | ${mark}`;
  return out;
}

/** 用系统原生备注字段给提货单报文打 AI 标记 */
export function markDeliveryPayload(body, caseId, scope = 'DLV', direction = '') {
  const mark = aiDeliveryMemo(caseId, scope, direction);
  const out = { ...body };
  // 后端 DbtContractDeliveryDao.saveContractDelivery 用
  // corporationCode + categoryCode + salesType 拼提货单号业务线码（LD...）。
  // 缺这 3 个字段会生成 LDnullnullnull* 异常单号（BUG-20261230-115）。
  // 真源：dbb_corporation.code='S34'、dbb_category.code='DP'、sales_type 1=采购 2=销售。
  if (!out.corporationCode) out.corporationCode = 'S34';
  if (!out.categoryCode) out.categoryCode = 'DP';
  if (out.salesType === undefined || out.salesType === null) {
    out.salesType = String(direction).toUpperCase() === 'PUR' ? 1 : 2;
  }
  const tagMemo = (v) => (v === undefined || v === null || v === '') ? mark
    : (String(v).includes(AI_MARK_PREFIX) ? String(v) : `${v} | ${mark}`);
  out.memo = tagMemo(out.memo);
  out.deliveryMemo = tagMemo(out.deliveryMemo);
  return out;
}

export const mkGoods = (over = {}) => ({
  // 主数据真源：dbb_goods.id=282（UI 套件 templateMaster 与 pointPrice 同口径）
  goodsId: 282, goodsName: '豆粕,惠禹,广西,43%,50kg', categoryId: 2, categoryName: '豆粕', unit: '吨',
  taxRate: 9, unitPrice: 3000, num: 100, allocNum: 100, baseDiffPrice: 30, domainCode: 'M2708', brand: '惠禹', build: 1, ...over,
});

export const baseTT = (over = {}) => {
  const dir = Number(over.salesType) === 1 ? 'PUR' : 'SAL';
  const mark = aiMark('TT', over.__caseId || over.memo, dir);
  const p = {
    salesType: 2, source: 1, isGoods: 1, currency: 'RMB', applyType: 1, status: 1,
    corporationCode: 'S34', categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
    buyerId: 1829, buyerName: '#上海虹口粒粒面', sellerId: 2, sellerName: '上海甜头菜供应链有限公司',
    buCode: 'ST', tradeMode: 1, deliveryAddress: '多对多', taxRate: 9, unit: '吨', unitPrice: 3000,
    contractNum: 100, applyNum: 100, futureRate: 10.19, domainCode: 'M2708', area: '华南',
    weighingBillSettlement: '2', depositReleaseMethod: 1, inputType: 1, measurementMethod: '1', memo: mark,
    customerContractCode: mark,
    contractTemplateOwner: 1, exchangeCode: 'EXCH-001',
    ttDetailAddDTO: {
      paymentType: 1, contractType: 1, totalAmount: 300000, taxAmount: 24770.64, notTaxAmount: 275229.36,
      depositRate: 10, depositAmount: 30000, signTime: '2026-12-24T09:00:00.000Z', deliveryType: 1,
      paymentMethod: 1, invoiceMethod: 1, deliveryStartTime: '2026-12-16T09:00:00.000Z',
      deliveryEndTime: '2027-01-10T09:00:00.000Z', signAddress: '宁波',
    },
    ttGoodsAddDTOList: [mkGoods()],
  };
  const { __caseId, ...rest } = over;
  const out = { ...p, ...rest, ttDetailAddDTO: { ...p.ttDetailAddDTO, ...(over.ttDetailAddDTO || {}) } };
  return markContractPayload(out, __caseId || over.memo, 'TT', dir);
};

// 点价/货权类 TT 报文（指向既有基差合同订单）
export const priceTT = ({ contractId, orderId, num = 5, applyNum = 5, memo = '', caseId = '', salesType = 1 }) => markContractPayload({
  salesType, source: 1, isGoods: 1, currency: 'RMB', applyType: 4, status: 1,
  corporationCode: 'S34', categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
  buyerId: 2, buyerName: '上海甜头菜供应链有限公司', sellerId: 1890, sellerName: '北京林源铭盛商贸有限公司',
  buCode: 'ST', tradeMode: 1, deliveryAddress: 'a', taxRate: 9, unit: '吨', unitPrice: 3100,
  contractNum: num, applyNum, futureRate: 10.19, domainCode: 'M2703', area: '华东',
  weighingBillSettlement: '2', depositReleaseMethod: 0, inputType: 1, measurementMethod: 1,
  sourceContractId: contractId, memo,
  customerContractCode: aiMark('PRICE', caseId || memo, salesType === 1 ? 'PUR' : 'SAL'),
  ttDetailAddDTO: {
    paymentType: 1, contractType: 2, totalAmount: 60000, taxAmount: 4954.13, notTaxAmount: 55045.87,
    depositRate: 10, depositAmount: 6000, signTime: '2026-12-10T09:00:00.000Z', deliveryType: 1, paymentMethod: 1,
    invoiceMethod: 1, deliveryStartTime: '2026-12-10T09:00:00.000Z', deliveryEndTime: '2027-01-10T09:00:00.000Z', signAddress: '北京',
  },
  ttGoodsAddDTOList: [{
    goodsId: 278, goodsName: '广西,惠禹,43%,50kg', categoryId: 2, categoryName: '豆粕', unit: '吨', taxRate: 9,
    unitPrice: 3100, num, allocNum: num, baseDiffPrice: 30, domainCode: 'M2703', brandId: 29, brand: '惠禹',
    modelSpec: '广西,43%,50kg', contractOrderId: orderId, orderId,
  }],
}, caseId || memo, 'PRICE', salesType === 1 ? 'PUR' : 'SAL');

// 前置自达成：通过真实 API 走完「草稿→提交→审核通过」，返回生效合同与订单行
// 禁止用例从库里捞历史合同充当前置（历史数据状态不可控，且违反「合同先创建再验证操作」的顺序）
// salesType=1 采购 / salesType=2 销售；AI 标记通过系统字段 customerContractCode + memo 写入。
// 合同类型轮转：默认不传 contractType 时按 caseId 尾号轮转 1/2/3（一口价/基差/暂定价），杜绝造数全是一口价
export const pickContractType = (caseId = '') => {
  const n = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
  return [1, 2, 3][n % 3];
};

export async function createEffectiveContract({ contractType, num = 100, unitPrice = 3000, tag = 'HTAI-PRE', salesType = 2, caseId = '' } = {}) {
  const ct = contractType === undefined || contractType === null ? pickContractType(caseId || tag) : Number(contractType);
  contractType = ct;
  const total = unitPrice * num;
  const dir = Number(salesType) === 1 ? 'PUR' : 'SAL';
  const party = Number(salesType) === 1
    ? { buyerId: 2, buyerName: '上海甜头菜供应链有限公司', sellerId: 1829, sellerName: '#上海虹口粒粒面' }
    : { buyerId: 1829, buyerName: '#上海虹口粒粒面', sellerId: 2, sellerName: '上海甜头菜供应链有限公司' };
  const payload = baseTT({
    salesType: Number(salesType), ...party,
    contractNum: num, applyNum: num, unitPrice, memo: `${tag}-${Date.now()}`, __caseId: caseId || tag,
    ttDetailAddDTO: { contractType: ct, totalAmount: total, taxAmount: +(total / 1.09 * 0.09).toFixed(2), notTaxAmount: +(total / 1.09).toFixed(2), depositAmount: +(total * 0.1).toFixed(2) },
    ttGoodsAddDTOList: [mkGoods({ num, allocNum: num, unitPrice, ...(ct === 2 || ct === 3 ? { tempPrice: unitPrice } : {}) })],
  });
  const s = await api('POST', '/huanghe/tradeTicket/save', payload);
  const ttId = s.data?.id;
  if (!ttId) return { ok: false, reason: '前置 TT 保存失败', resp: s };
  const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + ttId);
  if (cm.code !== 0) return { ok: false, ttId, reason: '前置 TT 提交失败', resp: cm };
  const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: ttId, examineStatus: 1, examineContext: 'AITF 前置审核通过' });
  const { conn, q } = await openDb();
  try {
    const tt = (await q('SELECT id,status,contract_id,contract_code,customer_contract_code,memo,oa_request_id FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
    const contract = tt?.contract_id ? (await q('SELECT * FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
    const orders = contract ? await q('SELECT * FROM dbt_contract_order WHERE contract_id=? AND is_deleted=0', [contract.id]) : [];
    return {
      ok: !!(contract && orders.length && String(contract.status) === '5'),
      ttId, resp: ex, tt, contract, order: orders[0] || null,
      contractId: contract?.id || null, orderId: orders[0]?.id || null,
      direction: dir, directionLabel: DIRECTION.nameOf(contract?.sales_type ?? salesType),
      aiMark: contract?.customer_contract_code || tt?.customer_contract_code || payload.customerContractCode,
      aiMarkPersisted: !!(contract?.customer_contract_code && String(contract.customer_contract_code).startsWith(AI_MARK_PREFIX)),
    };
  } finally { await conn.end(); }
}
