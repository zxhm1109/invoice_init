// TC-HT-TT-01：TT 草稿保存 → 仅落 TT 草稿，不生成合同
import { api, openDb, baseTT } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const tag = 'HTAI-DRAFT-' + Date.now();
    const s = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
    const id = s.data?.id;
    if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
    const tt = (await q('SELECT id,apply_no,apply_type,status,contract_id,contract_code,is_deleted FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const ctCount = tt.contract_code ? Number((await q('SELECT COUNT(*) n FROM dbt_contract WHERE contract_code=? AND is_deleted=0', [tt.contract_code]))[0].n) : 0;
    await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
    const expect = { ttStatus: '1', contractIdNull: true, contractGenerated: 0 };
    const actual = { ttStatus: String(tt.status), contractIdNull: tt.contract_id === null, contractGenerated: ctCount };
    const ok = s.code === 0 && actual.ttStatus === expect.ttStatus && actual.contractIdNull && ctCount === 0;
    return { ok, result: { ttId: id, applyNo: tt.apply_no, respCode: s.code, expect, actual } };
  } finally { await conn.end(); }
}
