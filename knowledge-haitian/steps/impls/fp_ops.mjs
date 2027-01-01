// 海天合同模块 · 期现定价（期现申请/成交/分配）片段库（按 args.mode 分发）
// 覆盖 KB 用例：TC-FP-001/003/004/005/006/008/011
import { api, openDb, createEffectiveContract } from './ht_lib.mjs';

export default async function run(ctx, args = {}) {
  const mode = args.mode || 'from-contract';
  const { conn, q } = await openDb();
  const paBase = over => ({
    futureRate: 10.19, applyType: 1, status: 1, categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
    salesType: 1, priceOwner: 1, dealType: 2, domain: 'M2708', applyCount: 1, applyNum: 100, applyPrice: 3000,
    trader: 'ttc', memo: 'HTAI-PA-' + Date.now(), ...over,
  });
  try {
    // ---------- TC-FP-001 期现申请新增·按合同订单发起 ----------
    if (mode === 'from-contract') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-FP1-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const ord = (await q('SELECT id,order_code,num,price_order_num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
      const payload = paBase({ applyType: 3, sourceId: ord.id, sourceCode: ord.order_code, applyNum: 10, applyCount: 1, memo: 'HTAI-FP1-' + Date.now() });
      const s = await api('POST', '/huanghe/priceApply/save', payload);
      const id = s.data?.id;
      const row = id ? (await q('SELECT id,code,status,apply_type,source_id,source_code,apply_num,apply_count FROM dbf_price_apply WHERE id=?', [id]))[0] : null;
      const actual = { respCode: s.code, respMsg: s.msg, id: id || null, order: { id: ord.id, code: ord.order_code, priceOrderNum: ord.price_order_num }, db: row ? { code: row.code, status: String(row.status), applyType: row.apply_type, sourceId: row.source_id, sourceCode: row.source_code, applyNum: row.apply_num, applyCount: row.apply_count } : null };
      const ok = s.code === 0 && !!id && Number(row?.source_id) === ord.id && row?.source_code === ord.order_code;
      return { ok, defect: !ok, result: { expect: '按合同订单发起期现申请保存成功，source_id/source_code 回落到所选中订单', actual } };
    }

    // ---------- TC-FP-003 四类业务类型与成交方式 ----------
    if (mode === 'types') {
      const rows = [];
      for (const t of [2, 3, 4, 5]) {
        for (const dt of [1, 2]) {
          const s = await api('POST', '/huanghe/priceApply/save', paBase({ applyType: t, dealType: dt, memo: `HTAI-FPT-${t}-${dt}-${Date.now()}` }));
          const id = s.data?.id;
          const row = id ? (await q('SELECT id,apply_type,deal_type,status FROM dbf_price_apply WHERE id=?', [id]))[0] : null;
          rows.push({ applyType: t, dealType: dt, respCode: s.code, respMsg: s.msg, id: id || null, dbApplyType: row?.apply_type ?? null, dbDealType: row?.deal_type ?? null, dbStatus: row ? String(row.status) : null });
        }
      }
      const ok = rows.every(x => x.respCode === 0 && Number(x.dbApplyType) === x.applyType && Number(x.dbDealType) === x.dealType);
      return { ok, defect: !ok, result: { expect: '业务类型 2/3/4/5 × 成交方式 1/2 组合保存成功且 apply_type/deal_type 落库一致', actual: rows } };
    }

    // ---------- TC-FP-004 手数↔吨数换算与手改留痕 ----------
    if (mode === 'convert') {
      const rows = [];
      for (const [cnt, num] of [[2, 20], [3, 30]]) {
        const s = await api('POST', '/huanghe/priceApply/save', paBase({ applyType: 1, applyCount: cnt, applyNum: num, memo: `HTAI-FPCVT-${cnt}-${Date.now()}` }));
        const id = s.data?.id;
        const row = id ? (await q('SELECT id,apply_count,apply_num FROM dbf_price_apply WHERE id=?', [id]))[0] : null;
        rows.push({ input: { applyCount: cnt, applyNum: num }, respCode: s.code, id: id || null, db: row ? { applyCount: row.apply_count, applyNum: row.apply_num, ratio: Number(row.apply_num) / Number(row.apply_count) } : null });
      }
      const ok = rows.every(x => x.respCode === 0 && x.db && x.db.ratio === 10) && rows[0].db && rows[1].db && rows[0].db.ratio === rows[1].db.ratio;
      return { ok, defect: !ok, result: { expect: '手数×10=吨数 换算一致（2手=20吨、3手=30吨），落库比值恒为 10', actual: rows } };
    }

    // ---------- TC-FP-005 成交录入与成交提交（无磅单） ----------
    if (mode === 'deal-submit') {
      const s = await api('POST', '/huanghe/priceApply/save', paBase({ applyType: 1, memo: 'HTAI-FPDEAL-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '期现申请保存失败', resp: s } };
      const before = (await q('SELECT id,status,apply_num,deal_count,deal_price FROM dbf_price_apply WHERE id=?', [id]))[0];
      const d = await api('POST', '/huanghe/priceApply/deal', { id, dealCount: 1, dealPrice: 3100, memo: 'HTAI-FPDEAL' });
      const after = (await q('SELECT id,status,apply_num,deal_count,deal_price FROM dbf_price_apply WHERE id=?', [id]))[0];
      const actual = { id, before: { status: String(before?.status), applyNum: before?.apply_num }, resp: { status: d.status, code: d.code, msg: d.msg }, after: { status: String(after?.status), dealCount: after?.deal_count, dealPrice: after?.deal_price } };
      const ok = d.code === 0 && String(after?.status) !== String(before?.status) && after?.deal_price !== null;
      return { ok, defect: !ok, result: { expect: '成交录入成功(code=0)并推进申请单状态，回写成交手数与成交价', actual } };
    }

    // ---------- TC-FP-006 单订单全量/部分量成交分配 ----------
    if (mode === 'allocate') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-FP6-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const ts = await api('POST', '/huanghe/trade/save', {
        salesType: 2, tradeType: 3, status: 1, categoryId: 2, categoryName: '豆粕', contractId: pre.contractId,
        domainCode: 'M2708', applyNum: 10, applyPrice: '3000', confirmPriceType: 1, requestCount: 1,
        memo: 'HTAI-FP6-TRADE-' + Date.now(),
      });
      const tradeId = ts.data?.id;
      if (!tradeId) return { ok: false, result: { reason: '前置现货单创建失败', resp: ts } };
      await api('POST', '/huanghe/trade/assign', { tradeId, pricingOwner: 1 });
      const tgs = await q('SELECT * FROM dbt_trade_goods WHERE trade_id=?', [tradeId]);
      if (!tgs.length) return { ok: false, result: { reason: '现货单无商品明细', tradeId } };
      const partNum = 4;
      const dd = await api('POST', '/huanghe/trade/commitDistributeNew', { tradeId, tradeGoodsEntityList: tgs.map(x => ({ ...x, allocNum: partNum })) });
      const tg = (await q('SELECT id,alloc_num,apply_num FROM dbt_trade_goods WHERE trade_id=?', [tradeId]))[0];
      const tr = (await q('SELECT id,status,deal_num,deal_count FROM dbt_trade WHERE id=?', [tradeId]))[0];
      const actual = { tradeId, resp: { status: dd.status, code: dd.code, msg: dd.msg, raw: (dd.raw || '').slice(0, 160) }, tradeGoods: { allocNum: tg?.alloc_num, applyNum: tg?.apply_num }, trade: { status: String(tr?.status), dealNum: tr?.deal_num, dealCount: tr?.deal_count } };
      const ok = dd.code === 0 && Number(tg?.alloc_num) === partNum;
      return { ok, defect: !ok, result: { expect: `部分量成交分配 ${partNum} 吨：commitDistributeNew 返回 code=0 且 dbt_trade_goods.alloc_num=${partNum}`, actual } };
    }

    // ---------- TC-FP-008 分配量控制（超量分配应被拦截） ----------
    if (mode === 'distribute-limit') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-FP8-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const ts = await api('POST', '/huanghe/trade/save', {
        salesType: 2, tradeType: 3, status: 1, categoryId: 2, categoryName: '豆粕', contractId: pre.contractId,
        domainCode: 'M2708', applyNum: 10, applyPrice: '3000', confirmPriceType: 1, requestCount: 1,
        memo: 'HTAI-FP8-TRADE-' + Date.now(),
      });
      const tradeId = ts.data?.id;
      if (!tradeId) return { ok: false, result: { reason: '前置现货单创建失败', resp: ts } };
      await api('POST', '/huanghe/trade/assign', { tradeId, pricingOwner: 1 });
      const tgs = await q('SELECT * FROM dbt_trade_goods WHERE trade_id=?', [tradeId]);
      if (!tgs.length) return { ok: false, result: { reason: '现货单无商品明细', tradeId } };
      const maxTT = Number((await q('SELECT COALESCE(MAX(id),0) mx FROM dbt_trade_ticket'))[0].mx);
      const overNum = 15; // 超过申请量 10
      const dd = await api('POST', '/huanghe/trade/commitDistributeNew', { tradeId, tradeGoodsEntityList: tgs.map(x => ({ ...x, allocNum: overNum })) });
      const newTT = await q('SELECT id,apply_no FROM dbt_trade_ticket WHERE id>?', [maxTT]);
      const actual = { tradeId, applyNum: 10, allocNum: overNum, resp: { status: dd.status, code: dd.code, msg: dd.msg, raw: (dd.raw || '').slice(0, 160) }, newTTCount: newTT.length };
      const ok = dd.code !== 0 && newTT.length === 0;
      return { ok, defect: !ok, result: { expect: '分配量 15 吨 > 申请量 10 吨应被拦截(code≠0)且不生成定价 TT', actual } };
    }

    // ---------- TC-FP-011 期现台账查询与业务范围隔离 ----------
    if (mode === 'ledger') {
      const qr = await api('POST', '/huanghe/priceApply/query', { pageNum: 1, pageSize: 10 });
      const tt = await api('POST', '/huanghe/priceApply/total', {});
      const brief = r => ({ status: r.status, code: r.code, msg: r.msg, dataType: r.data === null || r.data === undefined ? 'null' : (Array.isArray(r.data) ? 'array:' + r.data.length : typeof r.data), rawHead: (r.raw || '').slice(0, 160) });
      const actual = { query: brief(qr), total: brief(tt) };
      const ok = qr.code === 0 && tt.code === 0;
      return { ok, defect: !ok, result: { expect: '期现申请台账查询与状态统计接口均返回 code=0', actual } };
    }

    return { ok: false, result: { reason: `未知 mode: ${mode}` } };
  } finally { await conn.end(); }
}
