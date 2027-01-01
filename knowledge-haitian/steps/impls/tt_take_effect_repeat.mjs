// TC-HT-TT-05：已生效 TT 再次调用 takeEffect → 应幂等成功（非业务报错）
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const tag = 'HTAI-IDEMPOTENT-' + Date.now();
    const s = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
    const id = s.data?.id;
    if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
    await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
    await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 审核通过' });
    const tt = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const te = await api('GET', '/huanghe/tradeTicket/takeEffect?id=' + id);
    const ct = tt.contract_id ? (await q('SELECT id,status FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
    const expect = { ttStatus: '5', repeatTakeEffectCode: 0 };
    const actual = { ttStatus: String(tt.status), repeatTakeEffectStatus: te.status, repeatTakeEffectCode: te.code, repeatTakeEffectMsg: te.msg, contractStatus: ct ? String(ct.status) : null, ttId: id, contractId: tt.contract_id };
    const deviated = te.code !== 0;
    return { ok: !deviated, defect: deviated, result: { expect, actual } };
  } finally { await conn.end(); }
}
