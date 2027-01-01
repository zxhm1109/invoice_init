// TC-HT-FD-01：合同新增 32 字段（TT 级 23 + 商品级 4 抽样）提交保存后应落库
import { api, openDb, baseTT, mkGoods } from './ht_lib.mjs';

const TT_COLS = ['price_term', 'buyer_mailing_address', 'pricing_party', 'payment_invoice_order', 'last_pay_date',
  'credit_period', 'price_deposit_ratio', 'pre_price_delivery_pay_ratio', 'replenish_ratio', 'replenish_benchmark_price',
  'base_diff_replenish_amount', 'invoice_type', 'delivery_receiver_id_card', 'freight_bearer', 'tolerance_ratio',
  'personal_auth_mobile', 'personal_payer_name', 'personal_payer_id_card', 'personal_payer_phone', 'contract_extra_clause',
  'trade_mode', 'exchange_code', 'contract_template_owner'];
const GOODS_COLS = ['quality_standard', 'total_amount', 'not_tax_amount', 'tax_amount'];

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const tag = 'HTAI-FIELDS-' + Date.now();
    const extra = {
      priceTerm: 'CIF', buyerMailingAddress: '徐汇路1号', pricingParty: 2, paymentInvoiceOrder: 3, lastPayDate: '2027-02-01',
      creditPeriod: 45, priceDepositRatio: 0.1, prePriceDeliveryPayRatio: 1.2, replenishRatio: 0.06, replenishBenchmarkPrice: 3300,
      baseDiffReplenishAmount: 200, invoiceType: 2, deliveryReceiverIdCard: '330200199001019999', freightBearer: 2,
      toleranceRatio: 0.03, personalAuthMobile: '13900001111', personalPayerName: '王五', personalPayerIdCard: '330200199203031234',
      personalPayerPhone: '13600002222', contractExtraClause: '补充条款A',
    };
    const g2 = mkGoods({ qualityStandard: '国标一级', totalAmount: 300000, notTaxAmount: 275229.36, taxAmount: 24770.64 });
    const payload = { ...baseTT({ memo: tag }), ...extra, tradeMode: 1, exchangeCode: 'EXCH-001', contractTemplateOwner: 1, ttGoodsAddDTOList: [g2] };
    const r = await api('POST', '/huanghe/tradeTicket/save', payload);
    const id = r.data?.id;
    if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: r } };
    const row = (await q(`SELECT ${TT_COLS.join(',')} FROM dbt_trade_ticket WHERE id=?`, [id]))[0] || {};
    const g = (await q(`SELECT ${GOODS_COLS.join(',')} FROM dbt_tt_goods WHERE apply_id=?`, [id]))[0] || {};
    await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
    const ttNull = TT_COLS.filter(c => row[c] === null || row[c] === undefined);
    const gNull = GOODS_COLS.filter(c => g[c] === null || g[c] === undefined);
    const expect = { ttPersisted: TT_COLS.length, goodsPersisted: GOODS_COLS.length };
    const actual = { ttPersisted: TT_COLS.length - ttNull.length, goodsPersisted: GOODS_COLS.length - gNull.length, ttNullCols: ttNull, goodsNullCols: gNull, respCode: r.code };
    const deviated = actual.ttPersisted < expect.ttPersisted || actual.goodsPersisted < expect.goodsPersisted;
    return { ok: !deviated, defect: deviated, result: { ttId: id, expect, actual } };
  } finally { await conn.end(); }
}
