// TC-HT-FP-02：期现申请单成交 deal → 应成功落成交；不得先改库再抛业务异常
import { api, openDb } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const memo = 'HTAI-FPDEAL-' + Date.now();
    const s = await api('POST', '/huanghe/priceApply/save', { futureRate: 10.19, applyType: 1, status: 1, categoryId: 2, categoryCode: 'DP', categoryName: '豆粕', salesType: 1, priceOwner: 1, dealType: 2, domain: 'M2708', applyCount: 1, applyNum: 100, applyPrice: 3000, trader: 'ttc', memo });
    const id = s.data?.id;
    if (!id) return { ok: false, result: { reason: 'priceApply/save 未返回 id', resp: s } };
    const before = (await q('SELECT id,status,deal_count,deal_price FROM dbf_price_apply WHERE id=?', [id]))[0];
    const d = await api('POST', '/huanghe/priceApply/deal', { id, dealCount: 1, dealPrice: 3100, memo });
    const after = (await q('SELECT id,status,deal_count,deal_price FROM dbf_price_apply WHERE id=?', [id]))[0];
    const deviated = d.code !== 0;
    return {
      ok: !deviated, defect: deviated,
      result: {
        expect: '成交接口返回 code=0 且状态推进为已成交/待分配（失败时不得改动库状态）',
        id, before: { status: String(before?.status), dealCount: before?.deal_count, dealPrice: before?.deal_price },
        respStatus: d.status, respCode: d.code, respMsg: d.msg,
        after: { status: String(after?.status), dealCount: after?.deal_count, dealPrice: after?.deal_price },
        dirtyWrite: d.code !== 0 && (String(after?.status) !== String(before?.status) || String(after?.deal_count) !== String(before?.deal_count)),
      },
    };
  } finally { await conn.end(); }
}
