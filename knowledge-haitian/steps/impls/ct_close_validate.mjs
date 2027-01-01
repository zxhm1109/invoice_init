// TC-HT-CT-03：生效中合同调用尾量关闭校验 closeValidate 应通过
// 前置自达成：先创建一口价合同并生效（不捞历史合同）
import { api, openDb, createEffectiveContract } from './ht_lib.mjs';

export default async function run() {
  const pre = await createEffectiveContract({ contractType: 1, tag: 'HTAI-CLOSEVAL-PRE' });
  if (!pre.ok) return { ok: false, result: { reason: '前置一口价合同创建/生效失败', pre } };
  const { conn, q } = await openDb();
  try {
    const ct = (await q('SELECT id,contract_code,status,contract_type FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const r = await api('GET', '/huanghe/contract/closeValidate?id=' + ct.id);
    const failed = r.code !== 0;
    return {
      ok: !failed, defect: failed,
      result: {
        expect: '生效中合同 closeValidate 返回 code=0（校验通过）',
        preCondition: { createdContractId: ct.id, contractCode: ct.contract_code, contractStatus: String(ct.status) },
        respStatus: r.status, respCode: r.code, respMsg: r.msg, respData: r.data,
      },
    };
  } finally { await conn.end(); }
}
