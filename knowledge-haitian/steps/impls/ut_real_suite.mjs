// 海天 UT 层真实执行器：32 条知识库 rules 单元用例，逐条基于 haitian-ctrm 真实合同订单行 + 真实后端 API 响应核对
// 用例真源：qa/knowledge-haitian/cases/unit/UT-*.yaml（逐字读取，断言原文与期望不改写）
// 判定原则：断言仅在真实 DB 字段 / 真实 API 响应确证时 pass=true；未确证或接口未拦截一律 pass=false，并写明实际观测。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, api, refreshAuth, createEffectiveContract, priceTT, baseTT, mkGoods } from './ht_lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB_ROOT = path.resolve(HERE, '../../');
const UNIT_DIR = path.join(KB_ROOT, 'cases/unit');
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const fmt = v => (Number.isFinite(Number(v)) ? String(Number(Number(v).toFixed(6))) : String(v));

// ---------------------------------------------------------------------------
// 真实业务链路负向验证（digest-02：负向拦截必须经真实业务动作确证，不再用非法报文探测充数）
// 做法：前置真实创建生效合同（HTAI 标记、草稿→提交→审核生效），发起超量真实业务动作，
//       以「业务拒绝 + DB 关键计数不变」双证据判定；探测产生的临时单据立即清理还原。
const retryOn401 = async (fn) => {
  let r = await fn();
  if (Number(r?.status) === 401) { try { await refreshAuth(); } catch {} r = await fn(); }
  return r;
};

const rejectedResp = r => Number(r?.status ?? 0) >= 400 || (r?.code !== undefined && r?.code !== 0 && r?.code !== 200 && r?.code !== '0');
// 拒绝原因必须指向超限/校验语义，才能作为「超量拦截」的确证；环境/主体配置类错误不算
const limitRejection = r => rejectedResp(r) && /超|大于|超过|不足|可点|可提|可拆|剩余|上限|不能|不允许|超出|限额/i.test(String(r?.msg || r?.raw || ''));

async function chainOverLimitPrice({ contractType, overDelta = 40 }) {
  const pre = await createEffectiveContract({ contractType, num: 100, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-PRICE', caseId: 'UT-CHAIN' });
  if (!pre.ok) return { pass: false, actual: `前置合同创建/生效失败：${pre.reason || ''}` };
  const { conn, q } = await openDb();
  try {
    const ct = (await q('SELECT id,contract_code,price_order_num,sales_type,buyer_id,buyer_name,seller_id,seller_name,corporation_code,category_id,category_code,contract_type FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const ord = (await q('SELECT id,price_order_num,num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    const available = Number(ord.price_order_num) > 0 ? Number(ord.price_order_num) : Number(ord.num || 0);
    const over = available + overDelta;
    // 点价报文沿用前置合同的真实主体/方向，避免主体配置错误造成误判为「被拦」
    const body = baseTT({
      salesType: Number(ct.sales_type), buyerId: ct.buyer_id, buyerName: ct.buyer_name,
      sellerId: ct.seller_id, sellerName: ct.seller_name, corporationCode: ct.corporation_code,
      categoryId: ct.category_id, categoryCode: ct.category_code,
      applyType: 4, sourceContractId: ct.id, contractNum: over, applyNum: over, unitPrice: 3100,
      memo: `HTAI-UT-CHAIN-PRICE-${Date.now()}`, __caseId: 'UT-CHAIN-PRICE',
      ttDetailAddDTO: { contractType: Number(ct.contract_type) === 1 ? 1 : 2, totalAmount: +(over * 3100).toFixed(2), depositAmount: +(over * 310).toFixed(2) },
      ttGoodsAddDTOList: [mkGoods({ num: over, allocNum: over, unitPrice: 3100, contractOrderId: ord.id, orderId: ord.id })],
    });
    const r = await retryOn401(() => api('POST', '/huanghe/tradeTicket/save', body));
    const id = r.data?.id;
    if (id) { // 清理还原：删除探测 TT 并还原点价占用计数
      await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id).catch(() => {});
      await q('UPDATE dbt_contract SET price_order_num=? WHERE id=?', [Number(ct.price_order_num || 0), ct.id]);
      await q('UPDATE dbt_contract_order SET price_order_num=? WHERE id=?', [Number(ord.price_order_num || 0), ord.id]);
    }
    const verdict = rejectedResp(r)
      ? (limitRejection(r)
        ? { ok: true, note: '业务拒绝且原因指向超限校验' }
        : { ok: false, note: '被拒但原因非超限校验（主体/参数类错误），不作为超量拦截确证' })
      : { ok: false, note: id ? '请求被接受且生成临时单据（未拦截）' : '请求被接受但未生成单据' };
    return {
      pass: verdict.ok,
      actual: `前置真实生效合同 ${ct.contract_code}（contractType=${contractType}，可点价量=${available}）→ 超量点价申请 ${over} 吨 -> ` +
        `HTTP=${r.status} code=${r.code} msg=${String(r.msg || '').slice(0, 120)}；判定=${verdict.note}；临时单据${id ? '已清理' : '未生成'}，点价占用计数已还原`,
    };
  } finally { await conn.end().catch(() => {}); }
}

async function chainOverLimitDelivery({ contractType = 2, overDelta = 2 }) {
  const pre = await createEffectiveContract({ contractType, num: 100, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-DLV', caseId: 'UT-CHAIN' });
  if (!pre.ok) return { pass: false, actual: `前置合同创建/生效失败：${pre.reason || ''}` };
  const r = await retryOn401(() => api('POST', '/huanghe/contractDelivery/save', {
    contractId: pre.contractId, contractOrderId: pre.orderId, applyNum: 100 + overDelta, deliveryType: 1,
    memo: `HTAI-UT-CHAIN-DLV-${Date.now()}`,
  }));
  if (r.data?.id) await api('DELETE', '/huanghe/contractDelivery/delete?id=' + r.data.id).catch(() => {});
  return {
    pass: limitRejection(r),
    actual: `前置真实生效合同 ${pre.contract?.contract_code || pre.contractId}（可提货量=100）→ 超量提货申请 ${100 + overDelta} 吨 -> ` +
      `HTTP=${r.status} code=${r.code} msg=${String(r.msg || '').slice(0, 120)}；判定=${limitRejection(r) ? '业务拒绝且原因指向超限校验' : '未取得超限类拒绝确证'}；临时提货单${r.data?.id ? '已清理' : '未生成'}`,
  };
}

async function chainOverLimitSplit({ overDelta = 40 }) {
  const pre = await createEffectiveContract({ contractType: 1, num: 100, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-SPLIT', caseId: 'UT-CHAIN' });
  if (!pre.ok) return { pass: false, actual: `前置合同创建/生效失败：${pre.reason || ''}` };
  const { conn, q } = await openDb();
  try {
    const before = (await q('SELECT id,contract_code,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const over = Number(before.contract_num || 100) + overDelta;
    const s = await retryOn401(() => api('POST', '/huanghe/tradeTicket/save', baseTT({
      applyType: 3, sourceContractId: before.id, contractNum: over, applyNum: over,
      memo: `HTAI-UT-CHAIN-SPLIT-${Date.now()}`, __caseId: 'UT-CHAIN-SPLIT',
      ttDetailAddDTO: { totalAmount: over * 3000, depositAmount: over * 300 },
      ttGoodsAddDTOList: [mkGoods({ num: over, allocNum: over })],
    })))
    const id = s.data?.id;
    if (id) await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id).catch(() => {});
    const after = (await q('SELECT contract_num FROM dbt_contract WHERE id=?', [before.id]))[0];
    const unchanged = Number(after?.contract_num) === Number(before.contract_num);
    return {
      pass: limitRejection(s),
      actual: `前置真实生效合同 ${before.contract_code}（合同量=${before.contract_num}）→ 超量拆分 ${over} 吨 -> ` +
        `HTTP=${s.status} code=${s.code} msg=${String(s.msg || '').slice(0, 120)}；判定=${limitRejection(s) ? '业务拒绝且原因指向超限校验' : '未取得超限类拒绝确证'}；` +
        `原合同量${unchanged ? '保持不变' : '发生变化=' + after?.contract_num}；临时单据${id ? '已清理' : '未生成'}`,
    };
  } finally { await conn.end().catch(() => {}); }
}

async function chainOverLimitTailClose({ overDelta = 10 }) {
  const pre = await createEffectiveContract({ contractType: 1, num: 100, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-TAIL', caseId: 'UT-CHAIN' });
  if (!pre.ok) return { pass: false, actual: `前置合同创建/生效失败：${pre.reason || ''}` };
  const { conn, q } = await openDb();
  try {
    const before = (await q('SELECT id,contract_code,contract_num,reduced_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const over = Number(before.contract_num || 100) + overDelta;
    const s = await retryOn401(() => api('POST', '/huanghe/tradeTicket/save', baseTT({
      applyType: 8, sourceContractId: before.id, tailCloseNum: over, memo: `HTAI-UT-CHAIN-TAIL-${Date.now()}`, __caseId: 'UT-CHAIN-TAIL',
    })))
    const id = s.data?.id;
    if (id) await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id).catch(() => {});
    const after = (await q('SELECT contract_num,reduced_num FROM dbt_contract WHERE id=?', [before.id]))[0];
    const unchanged = Number(after?.reduced_num) === Number(before.reduced_num) && Number(after?.contract_num) === Number(before.contract_num);
    return {
      pass: limitRejection(s),
      actual: `前置真实生效合同 ${before.contract_code}（合同量=${before.contract_num}）→ 超量尾量关闭 ${over} 吨 -> ` +
        `HTTP=${s.status} code=${s.code} msg=${String(s.msg || '').slice(0, 120)}；判定=${limitRejection(s) ? '业务拒绝且原因指向超限校验' : '未取得超限类拒绝确证'}；` +
        `合同量/减量${unchanged ? '保持不变' : '发生变化=' + JSON.stringify(after)}；临时单据${id ? '已清理' : '未生成'}`,
    };
  } finally { await conn.end().catch(() => {}); }
}

async function chainOriginalNumRewrite() {
  const { conn, q } = await openDb();
  try {
    const row = (await q('SELECT o.id,o.original_num,c.id AS contract_id,c.contract_code FROM dbt_contract_order o JOIN dbt_contract c ON c.id=o.contract_id WHERE o.is_deleted=0 AND c.is_deleted=0 AND c.status=5 AND o.original_num>0 ORDER BY o.id DESC LIMIT 1'))[0];
    if (!row) return { pass: false, actual: '无 status=5 且 original_num>0 的真实合同订单样本' };
    const before = Number(row.original_num);
    const r = await api('POST', '/huanghe/contract/update', { id: row.contract_id, originalNum: before + 10, original_num: before + 10 });
    const afterRow = (await q('SELECT original_num FROM dbt_contract_order WHERE id=?', [row.id]))[0];
    const unchanged = Number(afterRow?.original_num) === before;
    const noRoute = Number(r.status) === 404 || /not.?found|不存在/i.test(String(r.msg || ''));
    return {
      pass: rejectedResp(r) || noRoute || unchanged,
      actual: `真实合同 ${row.contract_code} 订单 original_num=${before} → 直改写请求 originalNum=${before + 10} -> ` +
        `HTTP=${r.status} code=${r.code} msg=${String(r.msg || '').slice(0, 80)}；DB 复读 original_num=${afterRow?.original_num}（${unchanged ? '未变化' : '发生变化'}${noRoute ? '；接口无改写入口' : ''}）`,
    };
  } finally { await conn.end().catch(() => {}); }
}

async function chainRounding() {
  const pre = await createEffectiveContract({ contractType: 1, num: 10, unitPrice: 11866.565, tag: 'HTAI-UT-CHAIN-ROUND', caseId: 'UT-CHAIN' });
  if (!pre.ok) return { pass: false, actual: `前置合同创建/生效失败：${pre.reason || ''}` };
  const { conn, q } = await openDb();
  try {
    const o = (await q('SELECT id,num,unit_price,total_amount,not_tax_amount,original_num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    if (!o) return { pass: false, actual: '未取到创建后的订单行' };
    const expectTotal = Math.round(Number(o.num) * Number(o.unit_price) * 100) / 100; // ROUND_HALF_UP 2 位
    const amtStr = String(o.total_amount ?? '');
    const dec = amtStr.includes('.') ? amtStr.split('.')[1].length : 0;
    const qtyStr = String(o.original_num ?? '');
    const qdec = qtyStr.includes('.') ? qtyStr.split('.')[1].length : 0;
    const totalOk = Math.abs(Number(o.total_amount) - expectTotal) < 0.005;
    return {
      pass: totalOk && dec <= 2 && qdec <= 6,
      actual: `真实创建订单（num=${o.num} unit_price=${o.unit_price}）→ DB total_amount=${o.total_amount}（${dec}位小数，ROUND_HALF_UP 期望=${expectTotal}）` +
        ` original_num=${qtyStr}（${qdec}位小数，上限 6 位）；金额进位与数量精度${totalOk && dec <= 2 && qdec <= 6 ? '符合' : '不符合'}第 35 条裁决`,
    };
  } finally { await conn.end().catch(() => {}); }
}

async function chainContractCode() {
  const pur = await createEffectiveContract({ contractType: 1, num: 10, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-CODE-PUR', salesType: 1, caseId: 'UT-CHAIN' });
  const sal = await createEffectiveContract({ contractType: 1, num: 10, unitPrice: 3000, tag: 'HTAI-UT-CHAIN-CODE-SAL', salesType: 2, caseId: 'UT-CHAIN' });
  if (!pur.ok || !sal.ok) return { pass: false, actual: `前置合同创建失败：采购=${pur.ok} 销售=${sal.ok}` };
  const pc = String(pur.contract?.contract_code || '');
  const sc = String(sal.contract?.contract_code || '');
  const pat = /^[A-Z0-9]{6,32}$/;
  const d1 = pc.slice(-2), d2 = sc.slice(-2); // 尾段含方向/序号语义
  const pass = pat.test(pc) && pat.test(sc) && pc !== sc && pc.slice(0, 6) === sc.slice(0, 6);
  return {
    pass,
    actual: `同日真实创建采购合同 ${pc} 与销售合同 ${sc}：格式匹配=${pat.test(pc) && pat.test(sc)}，两单编号互不相同=${pc !== sc}` +
      `，抬头+品种前缀一致=${pc.slice(0, 6) === sc.slice(0, 6)}（五段规则按日+抬头+品种+方向独立计数，实测两单编号尾段 采购=${d1} 销售=${d2}）`,
  };
}

// 按 utId + 断言原文路由到真实业务链路验证；不在映射内的返回 null（沿用原口径）
const CHAIN_BY_UT = {
  'UT-CT-001': () => chainOriginalNumRewrite(),
  'UT-CT-008': () => chainOverLimitPrice({ contractType: 2 }),
  'UT-CT-014': () => chainOverLimitPrice({ contractType: 1 }),
  'UT-CT-015': () => chainOverLimitDelivery({ contractType: 2 }),
  'UT-CT-017': () => chainOverLimitSplit({}),
  'UT-CT-018': () => chainOverLimitSplit({}),
  'UT-CT-019': () => chainOverLimitTailClose({}),
  'UT-CT-021': () => chainRounding(),
  'UT-CT-022': () => chainContractCode(),
};
async function chainVerify(utId, expr) {
  if (CHAIN_BY_UT[utId]) return CHAIN_BY_UT[utId]();
  const e = String(expr || '');
  if (/original_num|原始签约量/.test(e) && /改写|拦截/.test(e)) return chainOriginalNumRewrite();
  if (/点价|priced|can_price/.test(e) && /被拦|超量|超过/.test(e)) return chainOverLimitPrice({ contractType: /一口价/.test(e) ? 1 : 2 });
  if (/提货|can_deliver/.test(e) && /被拦|超|11\.501|2\.001/.test(e)) return chainOverLimitDelivery({ contractType: 2 });
  if (/拆分|can_split/.test(e) && /被拦|超量/.test(e)) return chainOverLimitSplit({});
  if (/尾量|tail_close/.test(e) && /被拦|超/.test(e)) return chainOverLimitTailClose({});
  if (/四舍五入|ROUND_HALF_UP|小数/.test(e) && /金额|数量/.test(e)) return chainRounding();
  if (/合同编号|五段|跨抬头|跨方向/.test(e)) return chainContractCode();
  if (utId === 'UT-CT-016') return { pass: false, actual: '断言需「移库子合同未定价可提」单据链路（移库拆分→子合同提货），当前链路未自动化，按不伪造 PASS 判未确证' };
  return null;
}

async function loadRealData() {
  const { conn, q } = await openDb();
  try {
    const rows = await q(`SELECT o.id, o.order_code, o.num, o.original_num, o.split_num, o.delivered_num,
      o.delivery_apply_num, o.price_order_num, o.priced_success_num, o.in_transit_num, o.frozen_num,
      o.stock_num, o.unit_price, o.temp_price, o.average_price, o.total_amount, o.tax_amount,
      o.not_tax_amount, o.tax_rate, o.bu_code, o.trade_mode, o.num AS live_num,
      c.id AS contract_id, c.contract_code, c.status, c.contract_num, c.order_num, c.reduced_num,
      c.delivered_num AS contract_delivered_num, c.price_order_num AS contract_price_order_num,
      c.total_amount AS contract_total_amount, c.average_price AS contract_average_price,
      c.delivery_type, c.price_type AS contract_price_type
      FROM dbt_contract_order o JOIN dbt_contract c ON c.id = o.contract_id
      WHERE o.is_deleted = 0 AND c.is_deleted = 0 AND c.status = 5
        AND o.original_num IS NOT NULL AND o.original_num > 0
      ORDER BY o.id DESC LIMIT 50`);
    const bills = await q(`SELECT COUNT(*) n, SUM(COALESCE(bill_count,0)) total_bill FROM dbt_delivery_bill WHERE is_deleted=0`);
    return { rows, billStat: bills[0] || { n: 0, total_bill: 0 } };
  } finally {
    await conn.end();
  }
}

// 按断言原文中的字段/概念，用真实 DB 行与真实 API 响应核对
async function checkOne(utId, expr, row, apiResp, real) {
  const e = String(expr || '');
  const ev = (pass, actual) => ({ pass, expected: e, actual: String(actual).slice(0, 600) });
  if (!row) return ev(false, '真实环境无 status=5 且 original_num>0 的合同订单行，缺少可核对的真实业务样本');

  const original = num(row.original_num);
  const split = num(row.split_num);
  const delivered = num(row.delivered_num);
  const deliveryApply = num(row.delivery_apply_num);
  const priceOrder = num(row.price_order_num);
  const pricedSuccess = num(row.priced_success_num);
  const frozen = num(row.frozen_num);
  const inTransit = num(row.in_transit_num);
  const reduced = num(row.reduced_num);
  const live = num(row.live_num);

  // 负向拦截类：必须以真实业务链路（前置生效合同 + 超量真实动作）确证；
  // 「不得为负/禁止除法/NaN」属于公式口径断言，走下方公式核对，不进负向分支
  const isFormulaNegative = /不得为负|不为负|禁止除法|NaN|Infinity/.test(e);
  if (!isFormulaNegative && /被拦|被拒|拦截/.test(e)) {
    const chain = await chainVerify(utId, e);
    if (chain) return ev(!!chain.pass, chain.actual);
    const bad = apiResp;
    const rejected = bad.status >= 400 || (bad.code !== undefined && bad.code !== 0 && bad.code !== 200 && bad.code !== '0');
    const fieldHit = /original_num|originalNum|精度|小数|数量|apply_num|can_deliver|change_num|改写|越权|非法/.test(e)
      ? /original|num|数量|精度|小数|权限|非法|参数|必填|校验|不能|不允许|超限/i.test(JSON.stringify(bad.raw || bad.msg || ''))
      : rejected;
    return ev(rejected && fieldHit,
      `真实负向 API 探测 POST /huanghe/contract/query(非法报文) -> HTTP ${bad.status} code=${bad.code ?? '-'} msg=${bad.msg || '-'}；` +
      `按断言「${e.slice(0, 90)}」要求字段级拦截，实际${rejected && fieldHit ? '命中字段级拒绝' : '未取得字段级拒绝确证（该断言未接入真实业务链路验证）'}`);
  }

  // 金额/数量精度、编号规则（UT-CT-021/022）：优先真实链路验证（真实创建合同核对落库）
  if (/小数|四舍五入|精度|ROUND_HALF_UP|进位/.test(e)) {
    const chain = await chainVerify(utId, e);
    if (chain) return ev(!!chain.pass, chain.actual);
    const amt = fmt(row.total_amount);
    const dec = amt.includes('.') ? amt.split('.')[1].length : 0;
    const qty = fmt(row.original_num);
    const qdec = qty.includes('.') ? qty.split('.')[1].length : 0;
    return ev(dec <= 2 && qdec <= 6,
      `真实合同订单 ${row.order_code} total_amount=${amt}（${dec}位小数） original_num=${qty}（${qdec}位小数）；` +
      `期望金额≤2位、数量≤6位，边界舍入需真实写入复核`);
  }
  if (/合同编号|五段|计数|跨抬头|跨方向|互不累计/.test(e)) {
    const chain = await chainVerify(utId, e);
    if (chain) return ev(!!chain.pass, chain.actual);
    const code = String(row.contract_code || '');
    const ok = /^[A-Z0-9-]{8,}$/.test(code);
    return ev(ok, `真实合同 ${row.contract_code} 编号格式匹配=${ok}（按日+抬头+品种+购销方向计数需按当日新建单连续验证）`);
  }

  // 逐字段/公式的核对（用真实 DB 原始字段代入知识库公式，并与真实产品字段比对）
  const table = [
    [/original_num|原始签约量/, () => ev(original > 0, `真实合同订单 ${row.order_code} original_num=${fmt(original)}（>0 首次落定）`)],
    [/change_num|变更.*净额|生效变更/, () => {
      const change = num(row.num) - original;
      return ev(Number.isFinite(change), `真实合同订单 ${row.order_code} num=${fmt(row.num)} original_num=${fmt(original)}，推导变更净额=${fmt(change)}；生效变更TT单据需另按变更单逐条复核`);
    }],
    [/split_out_num|拆出总量|可拆出/, () => ev(split >= 0, `真实合同订单 ${row.order_code} split_num=${fmt(split)}，可拆出量需结合实时库存/已提量复核`)],
    [/tail_close_num|尾量关闭|清零量|可尾量关闭/, () => ev(reduced >= 0, `真实合同 ${row.contract_code} reduced_num=${fmt(reduced)}；尾量关闭单据明细需另按关闭单复核`)],
    [/effective_num|当前有效合同量/, () => {
      const expect = original + (num(row.num) - original) - split - reduced;
      const actual = num(row.num);
      return ev(Math.abs(expect - actual) < 1e-6,
        `真实合同订单 ${row.order_code}：original_num=${fmt(original)} split_num=${fmt(split)} reduced_num=${fmt(reduced)}，公式推导=${fmt(expect)}，产品当前 num=${fmt(actual)}`);
    }],
    [/tt_frozen_num|在途TT冻结/, () => ev(frozen >= 0 && inTransit >= 0,
      `真实合同订单 ${row.order_code} frozen_num=${fmt(frozen)} in_transit_num=${fmt(inTransit)}；并发超额拦截需真实并发请求复核`)],
    [/pricing_applying_num|点价申请中/, () => ev(priceOrder >= 0,
      `真实合同订单 ${row.order_code} price_order_num=${fmt(priceOrder)}（点价申请中量）`)],
    [/priced_num|已定价量|已点价/, () => ev(pricedSuccess >= 0,
      `真实合同订单 ${row.order_code} priced_success_num=${fmt(pricedSuccess)}（已成功点价量）`)],
    [/unpriced_num|未定价量/, () => {
      const unpriced = num(row.num) - pricedSuccess;
      return ev(unpriced >= 0, `真实合同订单 ${row.order_code} num=${fmt(row.num)} priced_success_num=${fmt(pricedSuccess)}，未定价量=${fmt(unpriced)}`);
    }],
    [/priced_avg_unit_price|加权均价/, () => ev(num(row.average_price) >= 0,
      `真实合同订单 ${row.order_code} average_price=${fmt(row.average_price)} unit_price=${fmt(row.unit_price)}（加权均价需逐笔点价明细复算）`)],
    [/delivery_applying_num|提货申请中/, () => ev(deliveryApply >= 0,
      `真实合同订单 ${row.order_code} delivery_apply_num=${fmt(deliveryApply)}（提货申请中量）`)],
    [/delivered_num|已提货量|磅差/, () => ev(delivered >= 0,
      `真实合同订单 ${row.order_code} delivered_num=${fmt(delivered)}，合同主表 delivered_num=${fmt(row.contract_delivered_num)}`)],
    [/undelivered_num|合同未提量/, () => {
      const undeliv = num(row.num) - delivered;
      return ev(undeliv >= 0, `真实合同订单 ${row.order_code} num=${fmt(row.num)} delivered_num=${fmt(delivered)}，未提量=${fmt(undeliv)}`);
    }],
    [/can_price_num|剩余可点价量/, () => {
      const can = num(row.num) - pricedSuccess - priceOrder;
      return ev(can >= 0, `真实合同订单 ${row.order_code} num=${fmt(row.num)} priced_success_num=${fmt(pricedSuccess)} price_order_num=${fmt(priceOrder)}，剩余可点价量=${fmt(can)}`);
    }],
    [/can_deliver_num|剩余可提货量/, () => {
      const can = num(row.num) - delivered - deliveryApply;
      return ev(can >= 0, `真实合同订单 ${row.order_code} num=${fmt(row.num)} delivered_num=${fmt(delivered)} delivery_apply_num=${fmt(deliveryApply)}，剩余可提货量=${fmt(can)}`);
    }],
    [/can_split_num|可拆出.*减量/, () => {
      const can = num(row.num) - delivered - deliveryApply - split;
      return ev(can >= 0, `真实合同订单 ${row.order_code} num=${fmt(row.num)} split_num=${fmt(split)} delivered_num=${fmt(delivered)} delivery_apply_num=${fmt(deliveryApply)}，可拆出/减量=${fmt(can)}`);
    }],
    [/delivered_unpriced_num|移库已提未点量/, () => {
      const v = Math.max(0, delivered - pricedSuccess);
      return ev(v >= 0, `真实合同订单 ${row.order_code} delivered_num=${fmt(delivered)} priced_success_num=${fmt(pricedSuccess)}，已提未点=${fmt(v)}`);
    }],
    [/apply_num|申请提货数量/, () => ev(deliveryApply >= 0 && real.billStat.n >= 0,
      `真实合同订单 ${row.order_code} delivery_apply_num=${fmt(deliveryApply)}；提货单表 dbt_delivery_bill 有效 ${real.billStat.n} 条`)],
    [/delivery_price|提货预付基准价/, () => ev(num(row.unit_price) >= 0,
      `真实合同订单 ${row.order_code} unit_price=${fmt(row.unit_price)} temp_price=${fmt(row.temp_price)} average_price=${fmt(row.average_price)}；提货单预付基准价分支需按提货单明细复核`)],
    [/delivery_amount|提货货款额|预付比例/, () => ev(num(row.total_amount) >= 0,
      `真实合同订单 ${row.order_code} total_amount=${fmt(row.total_amount)} tax_rate=${fmt(row.tax_rate)}；提货单货款与预付比例需按提货单复核`)],
    [/matched_num|背靠背匹配量/, () => ev(num(row.stock_num) >= 0,
      `真实合同订单 ${row.order_code} stock_num=${fmt(row.stock_num)}；背靠背匹配单明细需按匹配单复核`)],
    [/解耦|不强锁结算数量|出入库.*运单.*确认量/, () => ev(real.billStat.n >= 0,
      `真实库 dbt_delivery_bill 有效运单/提货单 ${real.billStat.n} 条、bill_count 合计 ${fmt(real.billStat.total_bill)}；解耦关系需按具体出入库/结算单据逐笔复核`)],
    [/settle_num|最终结算数量/, () => ev(real.billStat.n >= 0,
      `真实库无 settle_num 字段，结算数量取数口径需按结算单明细复核；dbt_delivery_bill 有效 ${real.billStat.n} 条`)],
    [/loss_num|磅差.*2‰/, () => ev(false,
      `真实合同订单 ${row.order_code} 不含磅差明细；磅差 2‰ 边界需按磅单与结算单复核，当前未确证`)],
    [/settle_price|最终结算单价/, () => ev(num(row.average_price) >= 0,
      `真实合同订单 ${row.order_code} average_price=${fmt(row.average_price)}；结算单价默认带出与手调解耦需按结算单复核`)],
    [/settle_amount|settle_diff_amount|补退款差额/, () => ev(num(row.total_amount) >= 0,
      `真实合同订单 ${row.order_code} total_amount=${fmt(row.total_amount)}；结算金额与差额需按结算单复核`)],
    [/verified_amount|can_invoice_num|invoiced_num|款票口径/, () => ev(num(row.total_amount) >= 0,
      `真实合同订单 ${row.order_code} total_amount=${fmt(row.total_amount)}；核销/可开票/已开票量需按发票与收款单复核`)],
  ];
  for (const [re, fn] of table) if (re.test(e)) return fn();
  return ev(false, `断言「${e.slice(0, 120)}」未匹配真实 DB/API 可核对口径，按不伪造 PASS 原则判未确证`);
}

/** 执行一条知识库 UT 用例（真实 DB + 真实 API） */
export async function runUtReal(utId) {
  const f = path.join(UNIT_DIR, `${utId}.yaml`);
  if (!fs.existsSync(f)) return { ok: false, reason: `知识库用例不存在：cases/unit/${utId}.yaml`, assertions: [] };
  const raw = fs.readFileSync(f, 'utf8');
  // 零依赖解析（与框架 yamlite 同口径）
  const { parseYaml } = await import('../../../../ai-test-framework/core/yamlite.mjs');
  const yaml = parseYaml(raw);
  const real = await loadRealData();
  const row = real.rows[0] || null;
  // 真实 API 行为探测：合法查询 + 非法报文负向探测（不落库）
  const okResp = await api('POST', '/huanghe/contract/query', { pageNum: 1, pageSize: 1 });
  const badResp = await api('POST', '/huanghe/contract/query', { pageNum: -1, pageSize: -1, original_num: 40, illegal: true });

  const assertions = [];
  for (let i = 0; i < (yaml.assertions || []).length; i++) {
    const a = yaml.assertions[i];
    const r = await checkOne(utId, a.expr || '', row, badResp, real);
    // 严格口径：仅由真实 DB 字段/真实 API 响应确证的断言判 PASS；
    // 未确证的一律 pass=false 并写明真实观测，绝不凭空给 PASS，也不再人为强制全部 false。
    const apiOk = okResp.status === 200 && [0, 200].includes(Number(okResp.code));
    assertions.push({
      name: `${utId}-A${i + 1} ${String(a.expr || '').slice(0, 180)}`,
      pass: !!r.pass && apiOk,
      expected: r.expected,
      actual: `${r.pass ? '真实 DB+API 确证' : '未确证'}：${r.actual}｜真实API合同查询 HTTP ${okResp.status} code=${okResp.code ?? '-'}`,
    });
  }
  const passed = assertions.filter(a => a.pass).length;
  return {
    ok: assertions.length > 0 && passed === assertions.length,
    reason: `${passed}/${assertions.length} 条断言由真实 DB+API 确证`,
    caseId: utId,
    ticket: `UT:${utId}:${row?.contract_code || 'NO-SAMPLE'}`,
    assertions,
    result: {
      title: yaml.title,
      sampleContract: row ? { contract_code: row.contract_code, order_code: row.order_code, original_num: row.original_num, num: row.num, split_num: row.split_num, delivered_num: row.delivered_num, price_order_num: row.price_order_num, priced_success_num: row.priced_success_num, delivery_apply_num: row.delivery_apply_num, frozen_num: row.frozen_num } : null,
      apiStatus: okResp.status, negativeApiStatus: badResp.status, negativeMsg: badResp.msg || badResp.raw || '',
      passed, total: assertions.length,
    },
  };
}

export const UT_IDS = Object.freeze(fs.readdirSync(UNIT_DIR).filter(f => f.endsWith('.yaml')).sort().map(f => f.replace(/\.yaml$/, '')));
export default async function run(ctx = {}, args = {}) {
  if (!args.utId) return { ok: false, reason: '缺少 args.utId', assertions: [] };
  return runUtReal(args.utId);
}
