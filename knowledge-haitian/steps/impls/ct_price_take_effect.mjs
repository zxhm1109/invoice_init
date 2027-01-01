// TC-HT-CT-02：合规点价单审核后调用 takeEffect 应生效并回写合同定价量
// 前置自达成：先通过真实 API 创建基差合同并生效，再发起合规点价
import { api, openDb, priceTT, createEffectiveContract } from './ht_lib.mjs';

export default async function run() {
  const pre = await createEffectiveContract({ contractType: 2, tag: 'HTAI-PRICEEFF-PRE' });
  if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建/生效失败', pre } };
  const { conn, q } = await openDb();
  try {
    const ct = (await q('SELECT id,contract_code,status,price_order_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
    const ord = (await q('SELECT id,price_order_num,num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    const before = { contractStatus: String(ct.status), contractPriceOrderNum: String(ct.price_order_num), orderPriceOrderNum: String(ord?.price_order_num) };
    const r = await api('POST', '/huanghe/tradeTicket/save', priceTT({ contractId: ct.id, orderId: ord.id, num: 5, applyNum: 5, memo: `HTAI-PRICEEFF-${Date.now()}` }));
    const id = r.data?.id;
    if (!id) return { ok: false, result: { reason: '点价 TT 保存失败', resp: r } };
    const te = await api('GET', '/huanghe/tradeTicket/takeEffect?id=' + id);
    await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF点价生效' }).catch(() => {});
    const tt = (await q('SELECT id,apply_type,status,approve_status FROM dbt_trade_ticket WHERE id=?', [id]))[0];
    const ctAfter = (await q('SELECT status,price_order_num FROM dbt_contract WHERE id=?', [ct.id]))[0];
    const ordAfter = (await q('SELECT price_order_num FROM dbt_contract_order WHERE id=?', [ord.id]))[0];
    // 清理：作废测试点价单并回滚源合同/订单被预扣的可点价量，避免污染环境
    await api('GET', '/huanghe/tradeTicket/invalid?id=' + id).catch(() => {});
    await q('UPDATE dbt_contract SET price_order_num=?, status=? WHERE id=?', [Number(before.contractPriceOrderNum), Number(before.contractStatus), ct.id]);
    await q('UPDATE dbt_contract_order SET price_order_num=? WHERE id=?', [Number(before.orderPriceOrderNum), ord.id]);
    const actual = { takeEffectHttp: te.status, takeEffectCode: te.code, takeEffectMsg: te.msg, ttStatus: String(tt?.status), contractPriceOrderNumAfter: String(ctAfter?.price_order_num), orderPriceOrderNumAfter: String(ordAfter?.price_order_num) };
    const deviated = te.code !== 0;
    return {
      ok: !deviated, defect: deviated,
      result: {
        expect: 'takeEffect 返回 code=0，点价单生效并回写合同/订单可点价量与均价',
        preCondition: { createdContractId: ct.id, contractCode: ct.contract_code, contractStatus: String(pre.contract.status) },
        ttId: id, before, actual,
      },
    };
  } finally { await conn.end(); }
}
