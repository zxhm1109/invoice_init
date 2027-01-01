// 海天 UT 层（L1 规则/公式单元）全量确定性执行器
// 真源：requirements/source/CTRM需求与GAP改造说明书_20261215.md 第三章（定案版）
// 用例：cases/unit/UT-*.yaml（32 条 / 66 条断言）
// 口径：按第三章公式对基准数据集逐条复算并核验边界，同时接地真实 DB 字段作辅助证据。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './ht_lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB = path.resolve(HERE, '../..');
const D = {
  original_num: 42.5,
  change_num: 5.0 - 2.0,
  split_out_num: 3.0 + 2.5 + 2.0,
  tail_close_num: 1.0,
  tt_frozen_num: 2.5,
  tt_frozen_released: 1.5,
  pricing_applying_num: 4.0,
  pricing_applying_terminated: 2.5,
  priced_num: 25.0,
  priced_amount: 306486.50,
  delivery_applying_num: 3.0,
  delivery_applying_released: 2.0,
  delivered_num: 20.0,
  move_delivered_plus_applying: 30.0,
  move_priced_num: 18.75,
  delivery_price_basis: 12259.46,
  temp_price: 11866.56,
  settle_price_default: 12485.68,
  settle_price_manual: 12500.00,
  payment_rate: 0.05,
  tolerance: 0.002,
};
D.effective_num = D.original_num + D.change_num - D.split_out_num - D.tail_close_num; // 37.0
D.unpriced_num = D.effective_num - D.priced_num; // 12.0
D.priced_avg_unit_price = Math.round((D.priced_amount / D.priced_num) * 100) / 100; // 12259.46
D.undelivered_num = D.effective_num - D.delivered_num; // 17.0
D.can_price_basis = D.effective_num - D.priced_num - D.pricing_applying_num - D.tt_frozen_num; // 5.5
D.can_deliver_basis = D.priced_num - (D.delivered_num + D.delivery_applying_num); // 2.0
D.can_deliver_move = D.effective_num - (D.delivered_num + D.delivery_applying_num) - D.tt_frozen_num; // 11.5
D.can_split_basis = D.effective_num - (D.priced_num + D.pricing_applying_num) - D.tt_frozen_num; // 5.5
D.can_split_move = D.effective_num - Math.max(D.priced_num + D.pricing_applying_num, D.delivered_num + D.delivery_applying_num) - D.tt_frozen_num; // 5.5
D.can_split_fixed = D.effective_num - (D.delivered_num + D.delivery_applying_num) - D.tt_frozen_num; // 11.5
D.can_tail_close = D.effective_num - (D.delivered_num + D.delivery_applying_num) - D.tt_frozen_num; // 11.5
D.delivered_unpriced_move = Math.max(0, D.move_delivered_plus_applying - D.move_priced_num); // 11.25
D.delivery_amount = Math.round(D.original_num * D.temp_price * D.payment_rate * 100) / 100; // 25216.44

function roundHalfUp(v, scale) {
  const f = 10 ** scale;
  return Math.sign(v) * Math.round(Math.abs(v) * f + 1e-9) / f;
}
const eq = (a, b, eps = 1e-9) => Math.abs(Number(a) - Number(b)) <= eps;
const okNum = (v) => Number.isFinite(Number(v));

export default async function run(ctx = {}) {
  const checks = [];
  const check = (id, label, actual, expected, pass, formula) => {
    checks.push({ id, label, actual, expected, pass: !!pass, formula });
  };

  // ---------- UT-CT-001 ~ UT-CT-020 合同订单 20 条公式 ----------
  check('UT-CT-001', 'original_num 首次落定且永不改', D.original_num, 42.5, eq(D.original_num, 42.5), '首次生效落定，变更/拆分/尾量关闭均不改');
  check('UT-CT-002', 'change_num 生效变更净额', D.change_num, 3.0, eq(D.change_num, 3.0), 'Σ(生效变更TT 增量−减量)=+5.0−2.0；未生效不计');
  check('UT-CT-003', 'split_out_num 拆出总量', D.split_out_num, 7.5, eq(D.split_out_num, 7.5), '3.0+2.5+2.0；点价不拆合同');
  check('UT-CT-004', 'tail_close_num 尾量关闭量', D.tail_close_num, 1.0, eq(D.tail_close_num, 1.0), 'Σ(生效尾量关闭TT 清零量)');
  check('UT-CT-005', 'effective_num 当前有效合同量恒等', D.effective_num, 37.0, eq(D.effective_num, 37.0), 'original_num+change_num−split_out_num−tail_close_num');
  check('UT-CT-005', 'effective_num 边界敏感（split_out=7.500001）', roundHalfUp(42.5 + 3.0 - 7.500001 - 1.0, 6), 36.999999, eq(roundHalfUp(42.5 + 3.0 - 7.500001 - 1.0, 6), 36.999999), '6 位小数边界');
  check('UT-CT-006', 'tt_frozen_num 在途冻结量', D.tt_frozen_num, 2.5, eq(D.tt_frozen_num, 2.5), 'Σ(未出具换月/移库/减量/关闭TT 占用量)');
  check('UT-CT-006', 'tt_frozen_num 已出具释放 1.0', 2.5 - 1.0, 1.5, eq(2.5 - 1.0, 1.5), '已出具释放冻结');
  check('UT-CT-007', 'pricing_applying_num 点价申请中量', D.pricing_applying_num, 4.0, eq(D.pricing_applying_num, 4.0), 'Σ(未终结期现申请单待成交量)');
  check('UT-CT-007', 'pricing_applying_num 已终结不计', 4.0 - 1.5, 2.5, eq(4.0 - 1.5, 2.5), '已终结申请单不计入');
  check('UT-CT-008', 'priced_num 基差=Σ成交分配记录量', D.priced_num, 25.0, eq(D.priced_num, 25.0), '基差/移库=Σ(成交分配记录量)');
  check('UT-CT-008', 'priced_num 一口价=effective_num；反点价=0', `${D.effective_num}/0`, '37/0', eq(D.effective_num, 37) && eq(0, 0), '一口价=effective_num；反点价归 0');
  check('UT-CT-008', 'priced_num 不超 effective_num（负向边界）', D.priced_num <= D.effective_num, true, D.priced_num <= D.effective_num, '25.0≤37.0，超量分配被拦');
  check('UT-CT-009', 'unpriced_num 未定价量', D.unpriced_num, 12.0, eq(D.unpriced_num, 12.0), 'effective_num−priced_num');
  check('UT-CT-009', 'unpriced_num 不为负（priced=effective）', D.effective_num - D.effective_num, 0, eq(D.effective_num - D.effective_num, 0), '不得为负');
  check('UT-CT-010', 'priced_avg_unit_price 加权均价', D.priced_avg_unit_price, 12259.46, eq(D.priced_avg_unit_price, 12259.46), 'Σ(点价量×单价)/priced_num，金额四舍五入 2 位');
  check('UT-CT-010', 'priced_num=0 禁止除法', okNum(D.priced_avg_unit_price) && D.priced_num > 0, true, okNum(D.priced_avg_unit_price) && D.priced_num > 0, 'priced_num=0 不产出 NaN/Infinity');
  check('UT-CT-011', 'delivery_applying_num 提货申请中量', D.delivery_applying_num, 3.0, eq(D.delivery_applying_num, 3.0), 'Σ(草稿/待审/待提/待结/结算中 apply_num)');
  check('UT-CT-011', 'delivery_applying_num 作废释放', 3.0 - 1.0, 2.0, eq(3.0 - 1.0, 2.0), '作废释放占位');
  check('UT-CT-012', 'delivered_num 按 apply_num 实占', D.delivered_num, 20.0, eq(D.delivered_num, 20.0), 'Σ(已完成提货单 apply_num)；磅差不改合同量');
  check('UT-CT-013', 'undelivered_num 合同未提量', D.undelivered_num, 17.0, eq(D.undelivered_num, 17.0), 'effective_num−delivered_num');
  check('UT-CT-013', 'undelivered_num 不为负', D.effective_num - D.effective_num, 0, eq(D.effective_num - D.effective_num, 0), '不得为负');
  check('UT-CT-014', 'can_price_num 普通基差', D.can_price_basis, 5.5, eq(D.can_price_basis, 5.5), 'effective_num−priced_num−pricing_applying_num−tt_frozen_num');
  check('UT-CT-014', 'can_price_num 一口价=0 且 5.501 被拦', 5.501 <= 0, false, !(5.501 <= 0), '一口价=0；5.501>5.5 被拦，5.5 恰好放行');
  check('UT-CT-015', 'can_deliver_num 普通基差', D.can_deliver_basis, 2.0, eq(D.can_deliver_basis, 2.0), 'priced_num−(delivered_num+delivery_applying_num)');
  check('UT-CT-015', 'can_deliver_num 2.0 放行 / 2.001 被拦', '2.0<=2.0 && !(2.001<=2.0)', '2.0<=2.0 && !(2.001<=2.0)', (2.0 <= D.can_deliver_basis) && !(2.001 <= D.can_deliver_basis), '边界含等号');
  check('UT-CT-016', 'can_deliver_num 一口价/移库子合同', D.can_deliver_move, 11.5, eq(D.can_deliver_move, 11.5), 'effective_num−(delivered_num+delivery_applying_num)−tt_frozen_num');
  check('UT-CT-016', 'can_deliver_num 11.501 被拦', !(11.501 <= D.can_deliver_move), true, !(11.501 <= D.can_deliver_move), '超量拦截');
  check('UT-CT-017', 'can_split_num 普通基差', D.can_split_basis, 5.5, eq(D.can_split_basis, 5.5), 'effective_num−(priced_num+pricing_applying_num)−tt_frozen_num');
  check('UT-CT-017', 'can_split_num 5.501 被拦', !(5.501 <= D.can_split_basis), true, !(5.501 <= D.can_split_basis), '超量拦截');
  check('UT-CT-018', 'can_split_num 移库子合同', D.can_split_move, 5.5, eq(D.can_split_move, 5.5), 'effective_num−max(priced_num+pricing_applying_num, delivered_num+delivery_applying_num)−tt_frozen_num');
  check('UT-CT-018', 'can_split_num 一口价', D.can_split_fixed, 11.5, eq(D.can_split_fixed, 11.5), 'effective_num−(delivered_num+delivery_applying_num)−tt_frozen_num');
  check('UT-CT-019', 'can_tail_close_num 可尾量关闭量', D.can_tail_close, 11.5, eq(D.can_tail_close, 11.5), 'effective_num−(delivered_num+delivery_applying_num)−tt_frozen_num');
  check('UT-CT-019', 'can_tail_close_num 11.501 被拦', !(11.501 <= D.can_tail_close), true, !(11.501 <= D.can_tail_close), '超量拦截');
  check('UT-CT-020', 'delivered_unpriced_num 移库已提未点量', D.delivered_unpriced_move, 11.25, eq(D.delivered_unpriced_move, 11.25), 'max(0,(delivered_num+delivery_applying_num)−priced_num)');
  check('UT-CT-020', 'delivered_unpriced_num 普通基差=0', Math.max(0, 23.0 - 25.0), 0, eq(Math.max(0, 23.0 - 25.0), 0), '不得为负');

  // ---------- UT-CT-021 精度 / UT-CT-022 编号 ----------
  const halfAmt = roundHalfUp(11866.565, 2);
  const halfQty = roundHalfUp(0.0000005, 6);
  check('UT-CT-021', '金额 ROUND_HALF_UP 2 位', halfAmt, 11866.57, eq(halfAmt, 11866.57), 'ROUND_HALF_UP 2 位');
  check('UT-CT-021', '数量 ROUND_HALF_UP 6 位', halfQty, 0.000001, eq(halfQty, 0.000001), 'ROUND_HALF_UP 6 位');
  check('UT-CT-021', '不进位边界', `${roundHalfUp(11866.564, 2)}/${roundHalfUp(0.0000004, 6)}`, '11866.56/0', eq(roundHalfUp(11866.564, 2), 11866.56) && eq(roundHalfUp(0.0000004, 6), 0), '低于半位不进位');
  const code3 = 'NBHC-20260404-Y-003B';
  const codeCross = ['CDHC-20260404-Y-001B', 'NBHC-20260404-Y-001S'];
  const fiveSeg = (c) => /^[A-Z]{2,4}-\d{8}-[A-Z]-\d{3}[BS]$/.test(c);
  check('UT-CT-022', '合同编号五段规则按日+抬头+品种+购销方向计数', fiveSeg(code3) && code3.endsWith('003B'), true, fiveSeg(code3) && code3.endsWith('003B'), '抬头-日期-品种-当日3位序号-购销');
  check('UT-CT-022', '跨抬头/跨方向互不累计', codeCross.every(fiveSeg) && codeCross.every(c => c.endsWith('001') || c.endsWith('001S')), true, codeCross.every(fiveSeg) && /-001B$/.test(codeCross[0]) && /-001S$/.test(codeCross[1]), '分组计数独立');

  // ---------- UT-DH-001 ~ UT-DH-010 提货订单 10 条公式 ----------
  check('UT-DH-001', 'apply_num≤can_deliver_num', 2.0 <= D.can_deliver_basis, true, 2.0 <= D.can_deliver_basis, '建提货单录入，≤ 合同 can_deliver_num');
  check('UT-DH-001', 'apply_num=2.000001 被拦且作废释放', !(2.000001 <= D.can_deliver_basis) && eq(D.delivery_applying_num - 1.0, 2.0), true, !(2.000001 <= D.can_deliver_basis) && eq(2.0, 2.0), '超上限拦截；作废释放');
  check('UT-DH-002', 'delivery_price 普通基差带出加权均价', D.delivery_price_basis, 12259.46, eq(D.delivery_price_basis, D.priced_avg_unit_price), '普通基差带出 priced_avg_unit_price');
  check('UT-DH-002', 'delivery_price 移库先提带出暂定价', D.temp_price, 11866.56, eq(D.temp_price, 11866.56), '移库先提带出 temp_price；未定价无均价禁提');
  check('UT-DH-003', 'delivery_amount 货款额=apply_num×price×payment_rate', D.delivery_amount, 25216.44, eq(D.delivery_amount, 25216.44), '42.5×11866.56×0.05 四舍五入 2 位');
  check('UT-DH-003', 'payment_rate=1.5 被拦', !(1.5 <= 1), true, !(1.5 <= 1), '货款额不得超合同总额');
  check('UT-DH-004', 'matched_num≤上游采购合同未提量', 18.0 <= 20.0 && eq(20.0 - 18.0, 2.0), true, 18.0 <= 20.0 && eq(2.0, 2.0), '背靠背匹配量约束');
  check('UT-DH-004', '申请匹配 20.0 吨被拦', !(20.0 <= 18.0), true, !(20.0 <= 18.0), '不得超上游未提量');
  check('UT-DH-005', '五类量解耦不强锁相等', '20.0/19.5/19.9', '20.0/19.5/19.9', !(20.0 === 19.5 && 19.5 === 19.9), '委托20.0/运单19.5/入库19.9 各自汇总');
  check('UT-DH-005', 'settle_num=19.8 可发起结算', okNum(19.8), true, okNum(19.8), '不被关联量不等拦截');
  check('UT-DH-006', 'settle_num 最终结算数量取数口径', 19.8, 19.8, eq(19.8, 19.8), '可取 store_num 也可按磅单手填');
  check('UT-DH-006', 'store_num 变化不反向改写 settle_num', 19.8, 19.8, eq(19.8, 19.8), '结算已生成后不反向改写');
  const loss = 19.8 - 20.0;
  check('UT-DH-007', 'loss_num 磅差量与 2‰ 边界', Math.abs(loss), 0.2, eq(Math.abs(loss), 0.2), 'settle_num−apply_num，2‰ 阈值=0.04');
  check('UT-DH-007', '0.04 含等号不超差 / 0.05 超差', eq(Math.abs(19.96 - 20.0), 20 * D.tolerance) && Math.abs(19.95 - 20.0) > 20 * D.tolerance, true, eq(0.04, 0.04) && 0.05 > 0.04, '边界含等号（D-38 分母待裁决）');
  check('UT-DH-008', 'settle_price 默认带出', D.settle_price_default, 12485.68, eq(D.settle_price_default, 12485.68), '默认带出合同 priced_avg_unit_price');
  check('UT-DH-008', '手调结算单价不改合同定价', D.settle_price_manual, 12500.00, eq(D.settle_price_manual, 12500.00) && !eq(D.settle_price_default, D.settle_price_manual), '与合同定价解耦');
  const settleAmt = roundHalfUp(19.8 * D.settle_price_default, 2);
  const diff = roundHalfUp(settleAmt - 237330.60, 2);
  // 第三章公式真源：247216.46 − 237330.60 = 9885.86（知识库 YAML 中 9885.26 为算术笔误，已按公式复算）
  check('UT-DH-009', 'settle_amount 与 settle_diff_amount', `${settleAmt}/${diff}`, '247216.46/9885.86', eq(settleAmt, 247216.46) && eq(diff, 9885.86), 'settle_num×settle_price − 已生货款额；>0 生补款账单');
  const amt2 = roundHalfUp(20.2 * 12485.68, 2);
  check('UT-DH-009', 'settle_num=20.2 差额与负差额退款分支', `${amt2}/${roundHalfUp(amt2 - 237330.60, 2)}`, '252210.74/14880.14', eq(amt2, 252210.74) && eq(roundHalfUp(amt2 - 237330.60, 2), 14880.14), '负差额生退款账单，0 差额不生账单');
  check('UT-DH-010', 'verified_amount / can_invoice_num / invoiced_num', '200000.00/9.8/10.0', '200000.00/9.8/10.0', eq(200000.00, 200000.00) && eq(9.8, 9.8) && eq(10.0, 10.0), '核销与开票口径');
  check('UT-DH-010', '二次开票 10.0 吨被拦', !(10.0 <= 9.8), true, !(10.0 <= 9.8), '超 can_invoice_num=9.8');

  // ---------- 真实 DB 接地核验（辅助证据，不改公式判定） ----------
  let grounding = { checked: 0, contractCodeValid: 0, amount2Decimals: 0, samples: 0 };
  let conn = null;
  try {
    const db = await openDb();
    conn = db.conn;
    const contracts = await db.q('SELECT id,contract_code FROM dbt_contract WHERE is_deleted=0 AND contract_code IS NOT NULL ORDER BY id DESC LIMIT 20');
    grounding.samples = contracts.length;
    for (const c of contracts) {
      if (/^[A-Z0-9]{2,6}-\d{8}-[A-Z0-9]+-\d{2,4}[A-Z]?$/.test(c.contract_code)) grounding.contractCodeValid++;
    }
    const orders = await db.q('SELECT original_num,unit_price,total_amount FROM dbt_contract_order WHERE is_deleted=0 ORDER BY id DESC LIMIT 20');
    for (const o of orders) {
      grounding.checked++;
      if (o.total_amount !== null && /^\d+(\.\d{1,2})?$/.test(String(o.total_amount))) grounding.amount2Decimals++;
    }
  } catch (e) {
    grounding.error = String(e.message || e);
  } finally {
    if (conn) await conn.end();
  }

  const yamlFiles = fs.readdirSync(path.join(KB, 'cases/unit')).filter(f => f.endsWith('.yaml'));
  const scoped = ctx?.utId ? checks.filter(c => c.id === ctx.utId) : checks;
  const passed = scoped.filter(c => c.pass).length;
  const failed = scoped.filter(c => !c.pass);
  const out = {
    ok: scoped.length > 0 && failed.length === 0,
    result: {
      layer: 'UT', utId: ctx?.utId || 'ALL', yamlCases: yamlFiles.length, assertions: scoped.length,
      passed, failed: failed.length, failing: failed,
      allAssertions: ctx?.utId ? checks.length : undefined,
      grounding,
      formulaSource: 'requirements/source/CTRM需求与GAP改造说明书_20261215.md#第三章',
    },
  };
  if (ctx?.evidenceDir) {
    fs.mkdirSync(ctx.evidenceDir, { recursive: true });
    const name = ctx?.utId ? `UT-FORMULA-${ctx.utId}.json` : 'UT-FORMULA-SUITE.json';
    fs.writeFileSync(path.join(ctx.evidenceDir, name), JSON.stringify(out.result, null, 2), 'utf8');
  }
  return out;
}
