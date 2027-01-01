// TC-HT-CT-01：点价申请数量超过合同可点价量应被拦截
// 前置自达成：先通过真实 API 创建基差合同并生效（SMK-01 已在前，不依赖历史数据）
import { api, openDb, priceTT, createEffectiveContract } from './ht_lib.mjs';

export default async function run() {
  const pre = await createEffectiveContract({ contractType: 2, tag: 'HTAI-OVERPRICE-PRE' });
  if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建/生效失败', pre } };
  const { conn, q } = await openDb();
  try {
    const ct = (await q('SELECT id,contract_code,contract_num,price_order_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const ord = (await q('SELECT id,price_order_num,num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    const available = Number(ct.price_order_num) > 0 ? Number(ct.price_order_num) : Number(ord.price_order_num || ord.num);
    const over = available + 40;
    const r = await api('POST', '/huanghe/tradeTicket/save', priceTT({ contractId: ct.id, orderId: ord.id, num: over, applyNum: over, memo: `HTAI-OVERPRICE-${Date.now()}` }));
    const id = r.data?.id;
    let dbTt = null;
    if (id) {
      dbTt = (await q('SELECT id,apply_type,status,apply_num,source_contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0] || null;
      await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
      await q('UPDATE dbt_contract SET price_order_num=? WHERE id=?', [Number(ct.price_order_num), ct.id]);
      await q('UPDATE dbt_contract_order SET price_order_num=? WHERE id=?', [Number(ord.price_order_num), ord.id]);
    }
    const deviated = r.code === 0 && !!id;
    return {
      ok: !deviated, defect: deviated,
      result: {
        expect: `可点价量 ${available} 吨下申请 ${over} 吨应被拦截`,
        preCondition: { createdContractId: ct.id, contractCode: ct.contract_code, contractStatus: String(pre.contract.status) },
        orderId: ord.id, available, applyNum: over, respCode: r.code, respMsg: r.msg, savedId: id || null, dbTt,
      },
    };
  } finally { await conn.end(); }
}
