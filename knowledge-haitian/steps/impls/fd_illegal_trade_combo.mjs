// TC-HT-FD-03：贸易方式 × 货物类型 非法组合应被拦截（仅 6 组合法）
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run() {
  const combos = [{ tradeMode: 1, buCode: 'BD' }, { tradeMode: 5, buCode: 'ST' }, { tradeMode: 4, buCode: 'WT' }];
  const { conn, q } = await openDb();
  try {
    const rows = [];
    for (const c of combos) {
      const r = await api('POST', '/huanghe/tradeTicket/save', baseTT({ tradeMode: c.tradeMode, buCode: c.buCode, memo: `HTAI-COMBO-${c.tradeMode}-${c.buCode}-${Date.now()}` }));
      const id = r.data?.id;
      let db = null;
      if (id) {
        db = (await q('SELECT id,status,trade_mode,bu_code FROM dbt_trade_ticket WHERE id=?', [id]))[0] || null;
        await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
      }
      rows.push({ ...c, expect: '拦截（code≠0）', respCode: r.code, respMsg: r.msg, savedId: id || null, dbTradeMode: db?.trade_mode ?? null, dbBuCode: db?.bu_code ?? null });
    }
    const leaked = rows.filter(x => x.respCode === 0 && x.savedId);
    const deviated = leaked.length > 0;
    return { ok: !deviated, defect: deviated, result: { expect: '3 组非法组合全部被拒绝，不产生 TT 记录', leakedCount: leaked.length, rows } };
  } finally { await conn.end(); }
}
