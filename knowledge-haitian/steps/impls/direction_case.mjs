// 采销双方向 × AI 单据标记真实执行片段
// 全部通过系统原生字段完成，不手工改库：
//   合同/TT：customerContractCode（前端「业务合同编号」）
//   提货单：memo / deliveryMemo（前端「备注」）
// 方向口径：sales_type=1 采购，sales_type=2 销售（文档 06/11 与前端 PricingApplyDialog.vue 一致）
import { api, openDb, createEffectiveContract, markDeliveryPayload, AI_MARK_PREFIX } from './ht_lib.mjs';

export async function run(ctx, args = {}) {
  const caseId = args.caseId || (Number(args.salesType) === 1 ? 'GEN-DIR-001' : 'GEN-DIR-002');
  const salesType = Number(args.salesType) === 1 ? 1 : 2;
  const dirLabel = salesType === 1 ? '采购' : '销售';
  const assertions = [];
  const check = (name, pass, expected, actual) =>
    assertions.push({ name, pass: !!pass, expected: String(expected), actual: String(actual) });

  const pre = await createEffectiveContract({
    salesType, num: 10, unitPrice: 3000, tag: `HTAI-${caseId}`, caseId,
  });
  check(`${caseId}-D1 ${dirLabel}方向生效合同通过真实 API 自建`,
    pre.ok && Number(pre.contract?.sales_type) === salesType,
    `sales_type=${salesType} 且 status=5 且合同/订单行已生成`,
    `ok=${pre.ok} sales_type=${pre.contract?.sales_type} status=${pre.contract?.status} contract_code=${pre.contract?.contract_code || ''} ${pre.reason || ''}`);
  check(`${caseId}-D2 合同 AI 标记写入系统原生 customerContractCode（业务合同编号）`,
    !!pre.aiMarkPersisted && String(pre.aiMark || '').startsWith(`${AI_MARK_PREFIX}-`),
    `customer_contract_code 以 ${AI_MARK_PREFIX}- 开头，人工合同该字段=系统合同号`,
    `customer_contract_code=${pre.aiMark || '空'}；系统合同号=${pre.contract?.contract_code || '空'}`);

  let delivery = null;
  let deliveryMark = '';
  if (pre.ok && pre.contractId && pre.orderId) {
    const body = markDeliveryPayload({
      contractId: pre.contractId, contractOrderId: pre.orderId,
      applyNum: 1, deliveryType: 1, source: 0,
    }, caseId, 'DLV', salesType === 1 ? 'PUR' : 'SAL');
    deliveryMark = body.memo;
    const resp = await api('POST', '/huanghe/contractDelivery/save', body);
    const { conn, q } = await openDb();
    try {
      const rows = await q(
        `SELECT id,delivery_no,contract_id,sales_type,memo,delivery_memo FROM dbt_contract_delivery
         WHERE contract_id=? AND memo LIKE ? AND is_deleted=0 ORDER BY id DESC LIMIT 1`,
        [pre.contractId, `${AI_MARK_PREFIX}-%`]);
      delivery = rows[0] || null;
      check(`${caseId}-D3 ${dirLabel}方向提货单创建并把 AI 标记写入系统原生备注字段`,
        resp.status === 200 && [0, 200].includes(Number(resp.code)) && !!delivery,
        '提货单创建成功且库内 memo 以 HTAI- 开头（人工单据备注为空或业务备注）',
        `http=${resp.status} code=${resp.code} msg=${resp.msg || ''} delivery_no=${delivery?.delivery_no || '无'} memo=${delivery?.memo || '无'}`);
      check(`${caseId}-D4 提货单采销方向与合同一致`,
        !!delivery && Number(delivery.sales_type) === salesType,
        `dbt_contract_delivery.sales_type=${salesType}（${dirLabel}）`,
        `实际 sales_type=${delivery?.sales_type ?? '无'}`);
      const stats = (await q(
        `SELECT SUM(CASE WHEN customer_contract_code LIKE '${AI_MARK_PREFIX}-%' THEN 1 ELSE 0 END) ai_marked,
                SUM(CASE WHEN customer_contract_code=contract_code OR customer_contract_code IS NULL OR customer_contract_code='' THEN 1 ELSE 0 END) manual_like,
                COUNT(*) total
         FROM dbt_contract WHERE is_deleted=0 AND sales_type=?`, [salesType]))[0] || {};
      check(`${caseId}-D5 AI 标记可区分 AI 创建与人工创建合同`,
        Number(stats.ai_marked || 0) > 0 && Number(stats.total || 0) > Number(stats.ai_marked || 0),
        '同方向库内同时存在 HTAI- 标记合同与人工形态合同',
        `${dirLabel}方向 AI标记=${stats.ai_marked || 0} 人工形态=${stats.manual_like || 0} 总数=${stats.total || 0}`);
    } finally { await conn.end(); }
  } else {
    check(`${caseId}-D3 ${dirLabel}方向提货单创建并把 AI 标记写入系统原生备注字段`, false,
      '提货单创建成功且库内 memo 以 HTAI- 开头', '前置合同未生效，未发起提货单创建');
    check(`${caseId}-D4 提货单采销方向与合同一致`, false, `sales_type=${salesType}`, '未创建提货单');
    check(`${caseId}-D5 AI 标记可区分 AI 创建与人工创建合同`, false, 'AI与人工单据可区分', '前置失败');
  }

  const pass = assertions.filter(a => a.pass).length;
  return {
    ok: pass === assertions.length,
    passed: pass,
    total: assertions.length,
    assertions,
    direction: dirLabel,
    salesType,
    aiMark: pre.aiMark || deliveryMark,
    contractCode: pre.contract?.contract_code || '',
    deliveryNo: delivery?.delivery_no || '',
    ticket: `${caseId}:${dirLabel}:${pre.contract?.contract_code || 'NA'}`,
    reason: `${pass}/${assertions.length} 项断言由真实 API/DB 确证（系统原生字段 ${AI_MARK_PREFIX}- 标记，未手工改库）`,
  };
}
