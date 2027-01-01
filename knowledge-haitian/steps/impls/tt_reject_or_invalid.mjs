// TC-HT-TT-03/04：审核驳回 → TT 与合同作废；已提交 TT 作废 → TT 与合同作废
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run(ctx, args = {}) {
  const mode = args.mode || 'reject';
  const { conn, q } = await openDb();
  try {
    const tag = `HTAI-${mode.toUpperCase()}-` + Date.now();
    const s = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
    const id = s.data?.id;
    if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
    await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
    const before = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    let resp;
    if (mode === 'reject') resp = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 2, examineContext: 'AITF 驳回' });
    else resp = await api('GET', '/huanghe/tradeTicket/invalid?id=' + id);
    const tt = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const ct = before?.contract_id ? (await q('SELECT id,status FROM dbt_contract WHERE id=?', [before.contract_id]))[0] : null;
    const expect = { ttBefore: '2', contractBefore: '1', respCode: 0, ttAfter: '6', contractAfter: '7' };
    const actual = { ttBefore: String(before?.status), contractBefore: ct ? String(ct.status) : null, respCode: resp.code, respMsg: resp.msg, ttAfter: String(tt?.status), contractAfter: ct ? String((await q('SELECT id,status FROM dbt_contract WHERE id=?', [ct.id]))[0]?.status) : null };
    const ok = resp.code === 0 && actual.ttBefore === expect.ttBefore && actual.contractBefore === expect.contractBefore && actual.ttAfter === expect.ttAfter && actual.contractAfter === expect.contractAfter;
    return { ok, result: { ttId: id, mode, expect, actual } };
  } finally { await conn.end(); }
}
