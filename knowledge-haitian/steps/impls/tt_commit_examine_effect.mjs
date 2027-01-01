// TC-HT-TT-02：TT 提交 → 无 OA 降级下页面审核通过 → TT 与合同生效
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const tag = 'HTAI-EFFECT-' + Date.now();
    const s = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
    const id = s.data?.id;
    if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
    const c = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
    const afterCommit = (await q('SELECT id,status,contract_id,oa_request_id,approve_status FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const ct = afterCommit.contract_id ? (await q('SELECT id,contract_code,status,contract_type,trade_mode,exchange_code FROM dbt_contract WHERE id=?', [afterCommit.contract_id]))[0] : null;
    const e = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 审核通过' });
    const afterExamine = (await q('SELECT id,status,contract_id,approve_status,oa_request_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const ctAfter = ct ? (await q('SELECT id,contract_code,status FROM dbt_contract WHERE id=?', [ct.id]))[0] : null;
    const accountCount = ct ? Number((await q('SELECT COUNT(*) n FROM dbp_contract_account WHERE contract_id=?', [ct.id]))[0].n) : 0;
    const payOrderCount = ct ? Number((await q('SELECT COUNT(*) n FROM dbp_pay_order WHERE contract_id=?', [ct.id]))[0].n) : 0;
    const expect = { commitCode: 0, ttAfterCommit: '2', contractAfterCommit: '1', examineCode: 0, ttAfterExamine: '5', contractAfterExamine: '5' };
    const actual = {
      commitCode: c.code, ttAfterCommit: String(afterCommit?.status), contractAfterCommit: ct ? String(ct.status) : null,
      examineCode: e.code, ttAfterExamine: String(afterExamine?.status), contractAfterExamine: ctAfter ? String(ctAfter.status) : null,
      oaRequestId: afterCommit?.oa_request_id || null, approveStatus: afterExamine?.approve_status,
      contractAccountCount: accountCount, payOrderCount, ttId: id, contractId: ct?.id, contractCode: ct?.contract_code,
    };
    const ok = c.code === 0 && actual.ttAfterCommit === expect.ttAfterCommit && actual.contractAfterCommit === expect.contractAfterCommit
      && e.code === 0 && actual.ttAfterExamine === expect.ttAfterExamine && actual.contractAfterExamine === expect.contractAfterExamine;
    return { ok, result: { expect, actual } };
  } finally { await conn.end(); }
}
