// TC-HT-FD-02：付款方式扩展枚举（2电汇/3承兑/4 D/P/5 LC即期/6 LC远期）保存后落库一致
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const cases = [2, 3, 4, 5, 6];
    const rows = [];
    for (const pm of cases) {
      const r = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: `HTAI-PM-${pm}-${Date.now()}`, ttDetailAddDTO: { paymentMethod: pm } }));
      const id = r.data?.id;
      let dbPm = null;
      if (id) {
        const d = (await q('SELECT payment_method FROM dbt_tt_detail WHERE apply_id=?', [id]))[0];
        dbPm = d ? String(d.payment_method) : null;
        await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
      }
      rows.push({ paymentMethod: pm, respCode: r.code, dbPaymentMethod: dbPm, matched: dbPm === String(pm) });
    }
    const ok = rows.every(x => x.respCode === 0 && x.matched);
    return { ok, result: { expect: '每个枚举保存成功且 dbt_tt_detail.payment_method 与入参一致', rows } };
  } finally { await conn.end(); }
}
