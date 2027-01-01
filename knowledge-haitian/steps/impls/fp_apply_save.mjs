// TC-HT-FP-01：期现申请单新增保存 → 落库为待成交
import { api, openDb } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const memo = 'HTAI-PA-' + Date.now();
    const payload = { futureRate: 10.19, applyType: 1, status: 1, categoryId: 2, categoryCode: 'DP', categoryName: '豆粕', salesType: 1, priceOwner: 1, dealType: 2, domain: 'M2708', applyCount: 1, applyNum: 100, applyPrice: 3000, trader: 'ttc', memo };
    const r = await api('POST', '/huanghe/priceApply/save', payload);
    const id = r.data?.id;
    if (!id) return { ok: false, result: { reason: 'priceApply/save 未返回 id', resp: r } };
    const row = (await q('SELECT id,code,status,apply_type,apply_count,apply_num,apply_price,deal_type FROM dbf_price_apply WHERE id=?', [id]))[0];
    const expect = { respCode: 0, status: '1' };
    const actual = { respCode: r.code, respMsg: r.msg, id, code: row?.code, status: String(row?.status), applyType: row?.apply_type, applyNum: row?.apply_num, applyPrice: row?.apply_price };
    const ok = r.code === 0 && actual.status === expect.status;
    return { ok, result: { expect, actual } };
  } finally { await conn.end(); }
}
