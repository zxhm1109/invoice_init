// TC-HT-FP-03：现货定价分配提交 commitDistributeNew → 应生成定价 TT 并回写分配量
// 前置自达成：自建基差合同 → 现货定价申请(trade/save) → 分配定价权(assign) → 分配提交
import { api, openDb, createEffectiveContract } from './ht_lib.mjs';

export default async function run() {
  const pre = await createEffectiveContract({ contractType: 2, tag: 'HTAI-DIST-PRE' });
  if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建/生效失败', pre } };
  const { conn, q } = await openDb();
  try {
    const ctId = pre.contractId;
    const ts = await api('POST', '/huanghe/trade/save', {
      salesType: 2, tradeType: 3, status: 1, categoryId: 2, categoryName: '豆粕', contractId: ctId,
      domainCode: 'M2708', applyNum: 10, applyPrice: '3000', confirmPriceType: 1, requestCount: 1,
      memo: `HTAI-DIST-TRADE-${Date.now()}`,
    });
    const tradeId = ts.data?.id;
    if (!tradeId) return { ok: false, result: { reason: '前置现货单创建失败', resp: ts, preCondition: { contractId: ctId } } };
    const as = await api('POST', '/huanghe/trade/assign', { tradeId, pricingOwner: 1 });
    const tr = (await q('SELECT id,apply_no,status,pricing_owner,apply_num,contract_id FROM dbt_trade WHERE id=?', [tradeId]))[0];
    const tgs = await q('SELECT * FROM dbt_trade_goods WHERE trade_id=?', [tradeId]);
    if (!tgs.length) return { ok: false, result: { reason: '现货单无商品明细', tradeId, assignResp: as } };
    const maxTT = Number((await q('SELECT COALESCE(MAX(id),0) mx FROM dbt_trade_ticket'))[0].mx);
    const dd = await api('POST', '/huanghe/trade/commitDistributeNew', { tradeId, tradeGoodsEntityList: tgs.map(x => ({ ...x, allocNum: 1 })) });
    const tradeAfter = (await q('SELECT id,status,deal_count,deal_aver_price,deal_num FROM dbt_trade WHERE id=?', [tradeId]))[0];
    const newTT = await q('SELECT id,apply_no,apply_type,status,source_contract_id,contract_id FROM dbt_trade_ticket WHERE id>? ORDER BY id DESC LIMIT 3', [maxTT]);
    const deviated = dd.code !== 0;
    return {
      ok: !deviated, defect: deviated,
      result: {
        expect: 'commitDistributeNew 返回 code=0，新增定价 TT，现货单状态推进',
        preCondition: { createdContractId: ctId, contractCode: pre.contract.contract_code, tradeId, applyNo: tr.apply_no, tradeStatusBefore: String(tr.status), pricingOwner: tr.pricing_owner, assignRespCode: as.code },
        respStatus: dd.status, respCode: dd.code, respMsg: dd.msg, raw: (dd.raw || '').slice(0, 200),
        tradeAfter: { status: String(tradeAfter?.status), dealCount: tradeAfter?.deal_count, dealNum: tradeAfter?.deal_num, dealAverPrice: tradeAfter?.deal_aver_price },
        newTTCount: newTT.length, newTT: newTT.map(x => ({ id: x.id, applyNo: x.apply_no, applyType: x.apply_type, status: String(x.status) })),
      },
    };
  } finally { await conn.end(); }
}
