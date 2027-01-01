// TC-HT-CT-04：针对生效合同发起合同修改申请（applyType=2）应保存为草稿 TT
// 前置自达成：先创建一口价合同并生效（不捞历史合同）
import { api, openDb, baseTT, mkGoods, createEffectiveContract } from './ht_lib.mjs';

export default async function run() {
  const pre = await createEffectiveContract({ contractType: 1, tag: 'HTAI-REVISE-PRE' });
  if (!pre.ok) return { ok: false, result: { reason: '前置一口价合同创建/生效失败', pre } };
  const { conn, q } = await openDb();
  try {
    const ct = (await q('SELECT id,contract_code,contract_type,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const num = Number(ct.contract_num) - 10;
    const payload = baseTT({
      applyType: 2, sourceContractId: ct.id, contractNum: num, applyNum: num, memo: `HTAI-REVISE-${Date.now()}`,
      ttDetailAddDTO: { totalAmount: 270000, taxAmount: 22293.58, notTaxAmount: 247706.42, depositAmount: 27000 },
      ttGoodsAddDTOList: [mkGoods({ num, allocNum: num, balanceNum: num })],
    });
    const r = await api('POST', '/huanghe/tradeTicket/save', payload);
    const id = r.data?.id;
    const tt = id ? (await q('SELECT id,apply_type,status,source_contract_id,contract_num FROM dbt_trade_ticket WHERE id=?', [id]))[0] : null;
    if (id) await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
    const expect = { respCode: 0, applyType: '2', ttStatus: '1', sourceContractId: ct.id };
    const actual = { respCode: r.code, respMsg: r.msg, ttId: id || null, applyType: tt ? String(tt.apply_type) : null, ttStatus: tt ? String(tt.status) : null, sourceContractId: tt ? tt.source_contract_id : null };
    const ok = r.code === 0 && !!id && actual.applyType === expect.applyType && actual.ttStatus === expect.ttStatus && actual.sourceContractId === expect.sourceContractId;
    return {
      ok, defect: !ok,
      result: { expect, actual, preCondition: { createdContractId: ct.id, contractCode: ct.contract_code, contractStatus: String(ct.status) } },
    };
  } finally { await conn.end(); }
}
