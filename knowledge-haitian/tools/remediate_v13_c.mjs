// V1.3 阶段 C：清理一期暂缓项（质检单/电子合同 PDF/独立应收台账）、
// 清零已定案与暂缓关闭的 D-xx，将对应断言升级为 spec/rule。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const STD_EXEC_NOTE = '改造未落地、接口路径与参数待开发提测后由代码分析填入；未填 exec 前不可执行。';
const RETIRE_REF = 'SOURCE-OF-TRUTH.md#2026-12-30 定稿口径裁决；genmini 评审报告 P0-3 / P1-1 / P0-8';

let applied = 0, filesChanged = 0, retiredCount = 0;
const skipped = [];

function read(id) {
  return fs.readFileSync(path.join(DIR, `${id}.yaml`), 'utf8').replace(/\r\n/g, '\n');
}
function write(id, text) {
  fs.writeFileSync(path.join(DIR, `${id}.yaml`), text, 'utf8');
  filesChanged += 1;
}
function patch(id, pairs) {
  let t = read(id);
  const orig = t;
  for (const [from, to] of pairs) {
    if (!t.includes(from)) {
      if (t.includes(to)) continue;
      skipped.push(`${id}: ${from.slice(0, 90)}`);
      continue;
    }
    t = t.split(from).join(to);
    applied += 1;
  }
  if (t !== orig) write(id, t);
}
function retire(id, reason) {
  let t = read(id);
  if (/^status:\s*retired/m.test(t)) return;
  t = t.replace(/^status:\s*.*$/m,
    `status: retired\nretired_reason: "${reason}"\nretired_ref: "${RETIRE_REF}"`);
  t = t.replace(/^pending:\s*.*$/m, 'pending: false').replace(/^pending_ref:\s*.*$/m, 'pending_ref: ""');
  write(id, t);
  retiredCount += 1;
}
function normalize(id, expectExprFragment) {
  let t = read(id);
  const orig = t;
  // 已定案 D-xx 的元数据统一清零
  t = t.split('\n').map(l => l.startsWith('exec_note:') && l.includes('需求待定核心用例')
    ? `exec_note: "${STD_EXEC_NOTE}"` : l).join('\n');
  t = t.replace(/^pending:\s*true\s*$/m, 'pending: false');
  t = t.replace(/^pending_ref:\s*"[^"]*"\s*$/m, 'pending_ref: ""');
  t = t.split('\n').map(l => l.startsWith('tags:')
    ? 'tags: [' + l.replace(/^tags:\s*\[|\]\s*$/g, '').split(',').map(s => s.trim()).filter(s => s && s !== '需求待定').join(', ') + ']'
    : l).join('\n');
  if (expectExprFragment) {
    if (t.includes(expectExprFragment)) throw new Error(`${id}: 仍残留待定断言 ${expectExprFragment}`);
  }
  if (t !== orig) write(id, t);
}
function dropStep(id, needle) {
  let t = read(id);
  const lines = t.split('\n');
  const out = [];
  let removed = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('- action:') && lines[i].includes(needle)) {
      removed += 1;
      if ((lines[i + 1] || '').trim().startsWith('ui:')) i += 1;
      continue;
    }
    out.push(lines[i]);
  }
  if (!removed) { skipped.push(`${id}: STEP ${needle}`); return; }
  write(id, out.join('\n'));
  applied += removed;
}
function dropAssertion(id, needle) {
  let t = read(id);
  const lines = t.split('\n');
  const out = [];
  let removed = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('expr:') && lines[i].includes(needle)) {
      if (i > 0 && /^\s*-\s*kind:/.test(lines[i - 1])) out.pop();
      removed += 1;
      if ((lines[i + 1] || '').trim().startsWith('oracle:')) i += 1;
      continue;
    }
    out.push(lines[i]);
  }
  if (!removed) { skipped.push(`${id}: ASSERT ${needle}`); return; }
  write(id, out.join('\n'));
  applied += removed;
}

// ── 1. 退役 6 条纯质检单用例（05 定稿：通用质检单一期暂不做） ──────────────
const QC_RETIRE = '05_仓储与物流管理 V1.0 定稿：通用质检单（CR-006）一期暂不做，出入库单与库存变更单不做质检单关联/透传及拦截；库存查询、盘点与附件溯源由 TC-ST-003/007/025/027/028 承接';
for (const id of ['TC-ST-004', 'TC-ST-011', 'TC-ST-029', 'TC-ST-033', 'TC-ST-034', 'TC-ST-035']) {
  retire(id, QC_RETIRE);
}

// ── 2. 剥离 4 条混合用例中的质检单内容，保留有效正向逻辑 ────────────────
patch('TC-ST-003', [
  ['- action: "切换四维汇总视图与五维垛位视图"', '- action: "切换四维汇总视图与五维库位视图"'],
  ['expr: "四维汇总（主体+仓库+商品+货物属性聚合在库总吨数）与五维垛位视图（逐垛仓库/垛位号/商品/在库吨数＋质检单类型/编号/PDF/状态）并列切换正确；无手工维护入口"',
   'expr: "四维汇总（主体+仓库+商品+货物属性聚合在库总吨数）与五维库位视图（逐库位仓库/库位/商品/货物属性/在库吨数）并列切换正确；无手工维护入口"'],
]);
patch('TC-ST-007', [
  ['title: "盘点单闭环与不自动迁移质检单"', 'title: "盘点单闭环与禁作废/不冲红"'],
  ['expr: "草稿→待审核→已完成、自动算差异量、明细落 stack_no；盘盈 +ΔQ/盘亏 -ΔQ 并溯源；已完成禁作废/不冲红；盘点不自动迁移或改写质检单关联"',
   'expr: "草稿→待审核→已完成、自动算差异量、明细落 location_id；盘盈 +ΔQ/盘亏 -ΔQ 并溯源；已完成禁作废/不冲红"'],
]);
dropStep('TC-ST-007', '检查盘盈/盘亏出入库单与质检单关联');
patch('TC-ST-025', [
  ['title: "双视图切换与按质检单号/类型查库存含已归零历史"', 'title: "四维汇总与五维库位视图切换及在库总吨数一致"'],
  ['req: [REQ-05-09, REQ-05-10]', 'req: [REQ-05-09]'],
  ['locator: "§3.1 实时库存查询（在库口径 + 垛位视图；在途口径暂缓）"', 'locator: "§3.1 实时库存查询（在库口径 + 库位视图；在途口径暂缓）"'],
  ['needs: ["四维汇总与五维垛位视图数据", "质检单编号与PDF、已归零垛位"]', 'needs: ["四维汇总与五维库位视图数据"]'],
  ['- action: "在四维汇总视图与五维垛位视图间切换核对在库总吨数一致"', '- action: "在四维汇总视图与五维库位视图间切换核对在库总吨数一致"'],
  ['expr: "四维汇总与五维垛位视图并列且切换正确，垛位视图展示仓库/垛位号/商品/在库吨数及关联质检单类型/编号/PDF/状态"',
   'expr: "四维汇总与五维库位视图并列且切换正确、在库总吨数一致，库位视图展示仓库/库位/商品/货物属性/在库吨数"'],
]);
dropStep('TC-ST-025', '输入质检单号与质检单类型');
dropStep('TC-ST-025', '切换查看已归零历史记录');
dropAssertion('TC-ST-025', '按质检单号及类型可定位');
patch('TC-ST-027', [
  ['title: "出入库单附件溯源与不做质检单明细双边扣减"', 'title: "出入库单附件溯源与系统文件记录复用"'],
  ['needs: ["带附件的出入库单", "带明细的质检单"]', 'needs: ["带附件的出入库单"]'],
  ['tags: [核心用例, ST, 附件与不做项]', 'tags: [核心用例, ST, 附件溯源]'],
]);
dropStep('TC-ST-027', '核对出入库单弹窗是否提供勾选质检单明细');
dropAssertion('TC-ST-027', '不做弹窗勾选质检单明细');

// ── 3. 清理 stack_no / stockhouse_id / enable_stack_coa 活跃残留 ───────────
patch('TC-ST-001', [
  ['title: "五维唯一键查询与逻辑垛位编码规则"', 'title: "五维唯一键查询与库位编码规则"'],
  ['locator: "§4 / §8 D-13"', 'locator: "§4 / §8；09 基础主数据 V1.0 库位管理"'],
  ['needs: ["五维唯一键数据"]', 'needs: ["dbb_stock_location 库位主数据", "五维唯一键与四维聚合数据"]'],
  ['expr: "需求待定（物理垛位是否循环复用及逻辑垛位编码规则待确认，见 D-13；已定：五维唯一键唯一确定垛位台账、未用垛位 stack_no=\'\' 四维聚合不裂行、垛位为通用能力无品类开关、无空主体行与负库存）"',
   'expr: "五维唯一键（主体+仓库+库位+商品+货物属性）唯一确定库存台账；无库位仓库 location_id 固定为 0（非 NULL），四维聚合不裂行，库位为通用能力无品类开关、无空主体行与负库存"'],
  ['oracle: {kind: exploratory, ref: "—", note: "逻辑垛位编码规则（物理垛位是否循环复用）"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_基础主数据数据结构与业务流程说明_20261230.md", note: "09 定稿 / REQ-10-11 库位管理"}'],
]);
dropAssertion('TC-ST-001', '待定项 D-13 澄清后补齐可判定预期与断言');
normalize('TC-ST-001', '需求待定');
patch('TC-ST-005', [
  ['- action: "经仓出入库并检查生成单与 dbs_stock_log 及 stack_no"', '- action: "经仓出入库并检查生成单与 dbs_stock_log 及 location_id"'],
  ['- action: "尝试手工新增出入库单\n', '- action: "尝试手工新增出入库单"'],
  ['expr: "仅经仓业务可生成；+Q/-Q 记 dbs_stock_log、明细落 stack_no；来源仅提货单操作与变更/盘点生效；无冲红入口（界面与直调两层）、实库差错另建单据调平"',
   'expr: "仅经仓业务可生成；+Q/-Q 记 dbs_stock_log、明细落 location_id（无库位固定 0）；来源仅提货单操作与变更/盘点生效；无冲红入口（界面与直调两层）、实库差错另建单据调平"'],
]);
patch('TC-ST-006', [
  ['明细落 stack_no', '明细落 location_id'],
]);
patch('TC-MD-025', [
  ['enable_stack_coa 与仓库级开关无入口', '品类垛位开关与仓库级开关无入口'],
]);

// ── 4. 退役 TC-CT-015（一期不做电子合同 PDF 在线生成），清理模板匹配表述 ──
retire('TC-CT-015', '01_合同管理 V1.1 定稿：一期不做电子合同 PDF 在线生成与模板 CRUD，年后上线预置模板 0 改表；合同/协议附件在 TT 草稿态手工上传并按三态规则推 OA，D-02 关闭');
patch('TC-CU-001', [
  ['locator: "§4 / §8 D-25"', 'locator: "§4 / §8；09 基础主数据 V1.0 客商企业/个人"'],
  ['expr: "需求待定（客户类型字段枚举与落点待开发给，见 D-25；已定：客户档案手工导入、不再 OA 同步、客户类型供电子合同模板匹配使用、不匹配/缺省按默认规则兜底）"',
   'expr: "客户档案手工导入、不再 OA 同步；dbb_customer.customer_nature 仅 1 企业 / 2 个人，个人客户必填 18 位唯一 id_card_no，customer_type 含「期货交易所」类型并配置默认银行账户"'],
  ['expr: "待定项 D-25 澄清后补齐可判定预期与断言"',
   'expr: "客户类型与企业/个人性质字段落库正确，非法枚举与个人证件号缺失/重复被拒，不提供电子合同模板匹配用途"'],
  ['oracle: {kind: exploratory, ref: "—", note: "客户类型字段枚举与落点"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_基础主数据数据结构与业务流程说明_20261230.md", note: "09 定稿 / CR-009"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-25"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_基础主数据数据结构与业务流程说明_20261230.md", note: "09 定稿 / 客商企业个人"}'],
]);
normalize('TC-CU-001', '需求待定');
patch('TC-CU-002', [
  ['locator: "§4 / §8 D-24"', 'locator: "§4 / §8；CR-009 期货交易所类型客商"'],
  ['expr: "需求待定（交易所客商所需字段集待评审，见 D-24）"',
   'expr: "期货交易所作为「期货交易所」类型客商直接手工录入 dbb_customer，配置默认银行账户，可供仓单 WT 合同按 exchange_code 过滤选取与银行流水 customer_id 关联承载交易所身份"'],
  ['expr: "待定项 D-24 澄清后补齐可判定预期与断言"',
   'expr: "非「期货交易所」类型客商不可被选为仓单合同资金对象或交易所出入金对象；导入必填缺失行被拒"'],
  ['oracle: {kind: exploratory, ref: "—", note: "交易所客商字段集"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md", note: "02 V1.1 / CR-009"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-24"}',
   'oracle: {kind: rule, ref: "rule:Customer.exchangeType.requiredForDepositWithdraw", note: "CR-009"}'],
]);
normalize('TC-CU-002', '需求待定');
patch('TC-CU-010', [
  ['- action: "编辑客户类型并核对电子合同模板匹配条件"', '- action: "编辑客户类型并核对枚举与落库"'],
  ['expr: "客户类型个人(2)/企业(1)合法值可维护，供电子合同模板匹配，不匹配/缺省按默认规则兜底"',
   'expr: "客户类型个人(2)/企业(1)合法值可维护，非法枚举拦截；customer_nature 企业(1)/个人(2) 与个人 18 位唯一 id_card_no 校验生效"'],
]);
patch('TC-CU-027', [
  ['- action: "分别选择企业客户与个人客户新建合同/TT 申请单，观察带出的银行账户、合同模板与集团字段',
   '- action: "分别选择企业客户与个人客户新建合同/TT 申请单，观察带出的银行账户与集团字段"'],
  ['- action: "对两类客户分别发起应付合并付款/付款申请单与销项开票申请，观察带出的开户行、账号、联行号与发票类型',
   '- action: "对两类客户分别发起应付合并付款/付款申请单与销项开票申请，观察带出的开户行、账号、联行号与发票类型"'],
  ['；合同/TT 按 customer_nature 隔离匹配企业/个人预置合同模板', ''],
  ['note: "正向·默认账户带出与模板隔离"', 'note: "正向·默认账户带出"'],
]);

// ── 5. 清理 TC-BL-014/027「应收台账」字样并清零 D-17 ─────────────────────
patch('TC-BL-014', [
  ['title: "收款流水同步导入/归集认领/应收台账一致性"', 'title: "收款流水同步导入/直接拆分认领/账单核销状态同步"'],
  ['locator: "§4 / §8 D-17"', 'locator: "§4 / §8；06 资金管理 V1.1 银行流水 N:N 认领"'],
  ['- action: "归集认领与应收台账一致性核对"', '- action: "按金额拆分认领到待核销账单并核对账单状态"'],
  ['expr: "银行流水页直接选择 1 笔流水按金额拆分认领到 1~N 张待核销账单（无独立应收台账），强校验 Σ认领额≤流水剩余额 且单行≤账单待核销额"',
   'expr: "银行流水页直接选择 1 笔流水按金额拆分认领到 1~N 张待核销账单，强校验 Σ认领额≤流水剩余额 且单行≤账单待核销额；一期不保留独立应收台账"'],
]);
normalize('TC-BL-014', '需求待定');
patch('TC-BL-027', [
  ['title: "收款流水归集认领拆分与应收台账勾稽"', 'title: "收款流水按金额拆分认领与账单核销勾稽"'],
  ['- action: "收款流水归集认领拆分"', '- action: "收款流水按金额拆分认领到多张待核销账单"'],
  ['- action: "应收台账勾稽核对（账单核销）"', '- action: "账单核销状态与流水余量勾稽核对"'],
  ['expr: "收款流水归集：1 笔流水按金额拆分认领到多张待核销账单（无独立应收台账）"',
   'expr: "收款流水直接 N:N 拆分认领：1 笔流水按金额拆分认领到多张待核销账单"'],
]);

// ── 6. 清零 21 项已定案 D-xx，断言升级为 spec/rule ───────────────────────
// D-01 CR-008 独立银行账户默认带出
patch('TC-CT-012', [
  ['title: "TT 新增·客户银行账户选择与全链路透传（待定 D-01）"', 'title: "TT 新增·客户银行账户选择与全链路透传"'],
  ['expr: "需求待定（D-01：客户多银行账户的选择规则、默认账户与字段落点未明确，确认前不判通过或失败）"',
   'expr: "客户名下启用中银行账户自动带出唯一默认账户，支持切换其他启用账户；停用账户不可选，历史单据账户快照不变"'],
  ['oracle: {kind: exploratory, ref: "—", note: "D-01 多银行账户选择规则；确认后补可判定预期并升级 spec/rule"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_客商主档与银行账户数据结构及状态操作说明_20261229.md#§2.4 启停、个人/企业与默认账户对下游单据的影响汇总", note: "CR-008 独立银行账户默认带出"}'],
]);
normalize('TC-CT-012', '需求待定');

// D-05 提货方式带默认可改选、提交审核锁量、payment_rate 生效
patch('TC-DH-001', [
  ['title: "提货单新增（选择合同订单）·申请量锁定、提货方式带出与货款账单（待定 D-05）"',
   'title: "提货单新增（选择合同订单）·提交审核锁量、提货方式可改选与预付比例货款账单"'],
  ['expr: "申请量 20 吨≤合同订单可提量 42.5 吨保存成功，合同订单可提量由 42.5 吨变为 22.5 吨（提货单生成即锁定 20 吨）"',
   'expr: "申请量 20 吨≤合同订单可提量 42.5 吨保存成功，草稿态不锁量；提交审核时锁定 20 吨，合同订单可提量由 42.5 吨变为 22.5 吨"'],
  ['expr: "提货方式=自提由合同订单对应合同只读带出且不可修改；提货模式=经仓/不经仓二选一必填"',
   'expr: "提货方式=自提由合同订单对应合同带出且可改选；提货模式=经仓/不经仓二选一必填"'],
  ['expr: "审核通过后提货单=待提货，自动生成货款账单 1 条 237331.20 元（11866.56×20、按合同单价×提货量，无预付比例拆分）"',
   'expr: "审核通过后提货单=待提货，按 payment_rate 自动生成货款账单 1 条：delivery_amount = HALF_UP(apply_num × delivery_price × payment_rate, 2)；payment_rate=100% 时为 237331.20 元（11866.56×20）"'],
]);
dropAssertion('TC-DH-001', '需求待定（D-05');
normalize('TC-DH-001', '需求待定');

// D-07 彻底移除 settleMethod=2 退还合同
patch('TC-DH-008', [
  ['title: "结算两段流转/单价数量解耦/不支持再次结算（待定 D-07）"', 'title: "结算两段流转/单价数量解耦/不支持再次结算与退还合同"'],
  ['expr: "已完成提货单无再次结算入口，重复发起结算被拦截；界面对已完成单不露出「退还合同」入口"',
   'expr: "已完成提货单无再次结算入口，重复发起结算被拦截；「退还合同」分支前端隐藏、后端接口移除并对直调返回拒绝（settleMethod=2 已彻底移除）"'],
]);
dropAssertion('TC-DH-008', '需求待定（D-07');
normalize('TC-DH-008', '需求待定');

// D-06 逆流程按账单状态裁决
patch('TC-DH-012', [
  ['title: "附件管理与提货单作废/作废级联拦截（待定 D-06）"', 'title: "附件管理与提货单作废/作废级联拦截"'],
  ['expr: "A 作废成功=已作废，合同可提量释放（20 吨退回），待核销货款账单 237331.20 元关闭/作废，账单是否核销不作为作废前置"',
   'expr: "A 作废成功=已作废，合同可提量释放（20 吨退回），货款账单按 06 V1.1 状态裁决：10 待核销直接作废、20 核销中强拦、30 已核销执行 4 步（账单作废+明细红冲+账户收支+流水认领直接扣减 verify_amount）"'],
]);
dropAssertion('TC-DH-012', '需求待定（D-06');
normalize('TC-DH-012', '需求待定');

// D-10 仓库/库位停用强校在库归零
patch('TC-ST-010', [
  ['locator: "§4 / §8 D-10"', 'locator: "§4 / §8；09 基础主数据 V1.0 停用强校"'],
  ['expr: "需求待定（仓库停用校验归属待评审，见 D-10；已定：在库>0 禁止停用、在库＝0 放行；在途>0 校验本期不纳入）"',
   'expr: "仓库/库位停用强校 Σ existing_num == 0：在库>0 禁止停用并返回拦截提示，在库=0 放行；在途>0 本期不纳入校验"'],
  ['oracle: {kind: exploratory, ref: "—", note: "仓库停用校验归属"}',
   'oracle: {kind: rule, ref: "rule:Warehouse.disable.requireZeroStock", note: "09 基础主数据 V1.0"}'],
]);
dropAssertion('TC-ST-010', '待定项 D-10 澄清后补齐可判定预期与断言');
normalize('TC-ST-010', '需求待定');

// D-14 合并付款放开同客户限制
patch('TC-BL-009', [
  ['locator: "§4 / §8 D-14"', 'locator: "§4 / §8；06 资金管理 V1.1 合并付款"'],
  ['- action: "勾选不同主体/客户/币种应付尝试合并（应被拦截）"',
   '- action: "勾选不同主体/不同币种应付尝试合并（应被拦截），并勾选同主体同币种不同客户应付验证可合并"'],
]);
normalize('TC-BL-009', '需求待定');

// D-19/D-20 提多少开多少、结算后封口、支持分批
patch('TC-IN-004', [
  ['expr: "需求待定（开票封口取值时点〔结算前按提货量 vs 结算后按结算量〕与分批粒度/余量继续开票边界待评审，见 D-19/D-20；已定：结多少开多少且支持分批提交、开票量≤can_invoice_num、生成草稿/待审核）"',
   'expr: "蓝字开票申请挂销售提货订单，按「提多少开多少、结算后按核定结算量封口」支持分批提交；单行开票量≤剩余可开票量 can_invoice_num，生成草稿/待审核"'],
  ['expr: "待定项 D-19/D-20 澄清后补齐可判定预期与断言"',
   'expr: "先开 4 吨再开 6 吨累计 10 吨，结算后按核定结算量封口；超出剩余可开票量的申请被拦截提示"'],
  ['oracle: {kind: exploratory, ref: "—", note: "开票封口取值时点"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_发票管理功能需求数据结构与业务流程说明_20261228.md", note: "07 发票管理 V1.0"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-20"}',
   'oracle: {kind: rule, ref: "rule:Invoice.apply.qtyLeCanInvoice", note: "07 发票管理 V1.0"}'],
]);
normalize('TC-IN-004', '需求待定');

// D-22 授信账户主体单选 + 关联客户多选共用额度池
patch('TC-CU-006', [
  ['locator: "§4 / §8 D-22"', 'locator: "§4 / §8；06 资金管理 V1.1 授信账户模型"'],
  ['expr: "需求待定（赊销/赊购/预付账户创建后选关联客户＋主体、支持多选是否符合需求待用户拍板，见 D-22；已定：手工导入/开立与更新额度、不再 OA 同步、集团/客户两级开户）"',
   'expr: "公司主体落主表单选，关联表支持多选客户共用同一额度池（个人客户禁关联集团）；手工导入/开立与更新额度、不再 OA 同步、集团/客户两级开户"'],
  ['expr: "待定项 D-22 澄清后补齐可判定预期与断言"',
   'expr: "个人客户关联集团并提交时被拦截；同一额度池下多选关联客户的占用与释放汇总一致"'],
  ['oracle: {kind: exploratory, ref: "—", note: "赊销/赊购/预付账户创建后选关联客户＋主体并支持多选是否符合需求"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md#L240", note: "06 V1.1 授信账户模型"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-22"}',
   'oracle: {kind: rule, ref: "rule:CreditAccount.multiCustomerPool", note: "06 V1.1"}'],
]);
normalize('TC-CU-006', '需求待定');

// D-23 采购提货单无部分结算，结算审核完成一次性释放
patch('TC-CU-008', [
  ['locator: "§4 / §8 D-23"', 'locator: "§4 / §8；06 资金管理 V1.1 预付额度释放"'],
  ['- action: "部分结算拆分释放"', '- action: "完成结算审核并检查一次性自动释放"'],
  ['expr: "需求待定（预付额度释放时点〔结算完成 vs 完结〕与部分结算拆分释放口径待评审，见 D-23；已定：采购侧付款额度手工导入/维护、额度占用控制采购付款、提货结算时自动释放已占用额度）"',
   'expr: "采购侧付款额度手工导入/维护、额度占用控制采购付款；采购提货单无部分结算，提货单完成结算审核即一次性自动释放已占用预付额度"'],
  ['expr: "待定项 D-23 澄清后补齐可判定预期与断言"',
   'expr: "未完成结算审核前预付保持占用，完成审核后占用归零且释放量等于原占用量"'],
  ['oracle: {kind: exploratory, ref: "—", note: "预付额度释放时点与部分结算拆分释放口径"}',
   'oracle: {kind: rule, ref: "rule:PrepayAmount.releaseOnSettlementApprove", note: "06 V1.1 / §3.5"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-23"}',
   'oracle: {kind: rule, ref: "rule:PrepayAmount.releaseOnSettlementApprove", note: "06 V1.1"}'],
]);
normalize('TC-CU-008', '需求待定');

// D-26 保证金与授信手动并用、不存在自动拆分顺序
patch('TC-CU-007', [
  ['locator: "§4 / §8 D-26"', 'locator: "§4 / §8；06 资金管理 V1.1 额度并用"'],
  ['expr: "需求待定（保证金与授信并用时的额度拆分/核销顺序待评审，见 D-26；已定：两级金额单维控制、先到为准、授信核销货款→1:1 伴生授信还款账单→核销归还额度、降级态允许管理员应急调整留痕）"',
   'expr: "集团/客户两级金额单维控制、先到为准；授信核销货款→1:1 伴生授信还款账单→核销归还额度；降级态允许管理员应急调整留痕"'],
  ['expr: "待定项 D-26 澄清后补齐可判定预期与断言"',
   'expr: "货款/补款允许保证金与授信按需手动并用并填写各自金额，不存在自动拆分顺序问题"'],
  ['oracle: {kind: exploratory, ref: "—", note: "保证金与授信并用时的额度拆分/核销顺序"}',
   'oracle: {kind: spec, ref: "requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md", note: "06 V1.1 两级额度控制"}'],
  ['oracle: {kind: exploratory, ref: "—", note: "需求待定 D-26"}',
   'oracle: {kind: rule, ref: "rule:Fund.useMarginAndCreditManual", note: "06 V1.1"}'],
]);
normalize('TC-CU-007', '需求待定');

// D-37 基差多商品合同期货合约全行同步
patch('TC-CT-041', [
  ['title: "基差多商品合同·期货合约一致性约束与基差必填（待定 D-37）"', 'title: "基差多商品合同·期货合约一致性约束与基差必填"'],
  ['expr: "需求待定（D-37：同一合同各商品明细期货合约一致性约束——选一行全表同步、改任一行同步全表、新增行继承既有合约——按前端现状登记、需求真源未显式描述，待产品确认；确认前不判通过或失败）"',
   'expr: "同一基差合同各商品明细期货合约强一致：选任一行全表同步、改任一行同步全表、新增行继承既有合约"'],
  ['oracle: {kind: exploratory, ref: "—", note: "D-37 多商品期货合约一致性；确认后补可判定预期并升级 rule"}',
   'oracle: {kind: rule, ref: "rule:ContractOrder.domainCode.sameInOneContract", note: "12-28 实测确认"}'],
  ['exec_note: "需求待定核心用例（D-37）：一致性断言写「需求待定」，待产品确认后补齐预期并升级 rule；规则 `ContractOrder.domainCode.sameInOneContract` 为 draft 待产品确认，若规则推翻则本用例一致性断言同步调整；基差必填断言为已定口径可判定。改造未落地、接口路径与参数待开发提测后由代码分析填入；未填 exec 前不可执行。"',
   `exec_note: "${STD_EXEC_NOTE}"`],
]);
normalize('TC-CT-041', '需求待定');

// D-32 / D-33 / D-34 / D-40 已关闭，仅清理历史编号引用
patch('TC-ST-012', [
  ['05 定稿 1:N 分批调拨入库 / D-32 关闭', '05 定稿 1:N 分批调拨入库'],
]);
patch('TC-ST-016', [
  ['locator: "§4.5 库存变更 / §8 D-32（缩窄重开）"', 'locator: "§4.5 库存变更 / 05 定稿 1:N 分批与超额强拦"'],
  ['05 定稿 1:N 分批 / D-32 关闭', '05 定稿 1:N 分批 / 超额强拦'],
]);
patch('TC-ST-017', [
  ['locator: "§4.5 库存变更状态机 / §8 D-33（已关闭）"', 'locator: "§4.5 库存变更状态机 / 05 定稿在途归零自动完成"'],
  ['用户 2026-12-25 补充裁决（D-33 已关闭）', '05 定稿在途归零自动完成'],
]);
patch('TC-ST-018', [
  ['locator: "§4.5 库存变更 / §8 D-34（已关闭）"', 'locator: "§4.5 库存变更 / 05 定稿审核不走 OA"'],
  ['用户 2026-12-25 补充裁决（D-34 已关闭）', '05 定稿审核不走 OA'],
]);
patch('TC-ST-022', [
  ['locator: "§4.5 库存变更 / §8 D-40"', 'locator: "§4.5 库存变更 / 05 定稿同仓移位 biz_scene=2"'],
]);
patch('TC-E2E-08', [
  ['05 定稿同仓/跨仓自动分支与 1:N 分批 / D-32 关闭', '05 定稿同仓/跨仓自动分支与 1:N 分批'],
]);

// D-28（SSO 反转）已在 TC-SY-004 升级为 spec，清理 locator 中残留编号
for (const id of ['TC-SY-004', 'TC-SY-014']) {
  const p = path.join(DIR, `${id}.yaml`);
  if (!fs.existsSync(p)) continue;
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const n = t.replace(/(\s*\/\s*§8\s*)D-28|(\s*（D-28[^）]*）)/g, '');
  if (n !== t) { write(id, n); applied += 1; }
}

console.log(JSON.stringify({ retired: retiredCount, applied, filesChanged, skipped }, null, 2));
