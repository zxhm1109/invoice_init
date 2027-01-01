// ============================================================================
// 提交点功能测试 · 后端 e580e2ca（2026-12-10）子合同作废定金退还口径修复
// 提交 e580e2ca（/f/ctrm-src/backend feature_20260929，已为 HEAD 祖先）：
//   - TtInvalidService.takeEffectTradeTicket Step3a：应返还父合同定金由旧公式
//     （子数量 × 父定金率 × 父单价 ÷ 100）改为 crossFacadeService.calcParentChildDepositBalance(
//       contract.getId(), contract.getParentId())（子合同账户 income_type=3 合计 − 4 合计 净额），旧公式注释停用；
//   - 划转前新增 shouldReturnDeposit > 0 守卫；
//   - CrossFacadeService 新增 calcParentChildDepositBalance；ContractDepositFacade 新增列表查询。
// 入口：POST /huanghe/tradeTicket/save {status:2, applyType:5, sourceContractId, sourceContractCode,
//       ttCloseAddDTO:{closeType:2, memo}}（非 ADD/SPLIT 自动 takeEffect，12-02 已实证）
// 用例（对应 RQ-20261217-003 1-plan/cases）：UT-CT-001 / API-CT-001 ~ 006 / UI-CT-001
// 用法：bash tools/ft tools/functional/run_commit_20261217_deposit.mjs [--only=API-CT-001]
// 证据：reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import fs from 'fs';
import { execFileSync } from 'child_process';
import { initRun } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs';
import { repoPath } from '../lib/config.mjs';

const BE = repoPath('backend');
const P_INVALID = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/tthandler/TtInvalidService.java';
const P_CROSS = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/crossfacade/CrossFacadeService.java';
const P_FACADE = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/facade/ContractDepositFacade.java';
const P_FACADE_IMPL = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/facade/impl/ContractDepositFacadeImpl.java';
const P_DEP_DAO = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/dao/DbpContractDepositDao.java';
const P_DEP_SVC = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/service/ContractDepositService.java';

const CASE_META = [
  {
    id: 'UT-CT-001', short: '作废定金返还款源码核对', layer: '静态',
    name: '子合同作废定金返还改为按实际划转净额且旧公式已停用（源码）',
    api: '（纯源码静态断言 + git 对象校验）',
    precondition: '后端仓库可读且含 e580e2ca（HEAD 祖先）；读取 4 个源文件',
    source: 'TtInvalidService#takeEffectTradeTicket 3a-3b / CrossFacadeService#calcParentChildDepositBalance / ContractDepositFacade(Impl) / DbpContractDepositDao#queryContractDepositList',
    expected: [
      '作废生效方法以 shouldReturnDeposit = calcParentChildDepositBalance(contract.getId(), contract.getParentId()) 取值',
      '旧公式（subContractNum×parentDepositRatio×parentContractUnit÷100）去注释后不再作为应返还金额赋值',
      '向父合同划转前有 shouldReturnDeposit > 0 守卫',
      'calcParentChildDepositBalance 按 incomeType 3 合计 − 4 合计，无账户/无记录返回 0',
      '门面链路 queryContractDepositList 已贯通 Facade→Impl→Service→DAO',
      '（exploratory）DAO.queryContractDepositList 未应用 refBizId/refBizNo 过滤条件',
    ],
  },
  {
    id: 'API-CT-001', short: '核心：净额≠旧公式判别', layer: 'API',
    name: '最后一笔抵扣类子合同作废：父合同按实际划转净额收回定金（不再按公式重算）',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2 自动 takeEffect）+ DB 逐项对账',
    precondition: 'SQL 动态选可作废子合同（status=5/parent>0/未提货/无未作废子合同/无支付中单/净额>0/净额≠旧公式）',
    source: 'TtInvalidService.takeEffectTradeTicket Step3a-3c（e580e2ca）',
    expected: [
      '作废申请生效：apply_type=5 status=5；子合同 status=7；父合同 contract_num 加回子合同数量',
      '★父合同账户保证金增量 = 实际划转净额（income_type=3 合计 − 4 合计），且 ≠ 旧公式值',
      '★子合同账户新增划出明细 income_type=4 金额=净额；父合同账户新增划入明细 income_type=3 金额=净额',
      '作废完成后子合同账户 contract_deposit=0',
      '差额按 diff 方向生成收付单（diff<0 补缴 action=14 已支付 / diff>0 退款 action=4 已支付 / diff=0 无单）',
      '客户账户余额变动与账户流水回写（pay_order_id/no）与 diff 一致',
    ],
  },
  {
    id: 'API-CT-002', short: '净额>定金自动补缴', layer: 'API',
    name: '净额大于子合同账户定金时差额由客户账户自动补缴',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选净额>账户定金且客户余额≥|diff| 的可作废子合同（与 001 串行不抢样）',
    source: 'TtInvalidService Step3c diff<0 分支（CONTRACT_CHANGE_RECOVERY + payWithAccount）',
    expected: [
      '★生成补缴账单 ref_biz_action=14、contract_id=子合同、total_amount=|diff|、pay_status=2（自动已支付）',
      '★客户账户扣款流水金额=|diff|，pay_order_id/no 回写补缴账单',
      '子合同账户新增补缴入账明细 income_type=3 金额=|diff|，作废后子账户定金=0',
      '父合同账户保证金增量=净额',
    ],
  },
  {
    id: 'API-CT-003', short: '净额<定金退款客户', layer: 'API',
    name: '划转净额小于账户定金时差额退回客户账户',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选净额<账户定金（diff>0）的可作废干净子合同；库内 0 条则按 BLOCKED 记录',
    source: 'TtInvalidService Step3c diff>0 分支（CONTRACT_RETURN）',
    expected: [
      '生成退款账单 ref_biz_action=4、金额=diff、pay_status=2',
      '客户账户入账流水金额=diff 且回写退款账单编号',
      '父合同账户增加净额；子合同账户定金=0',
    ],
  },
  {
    id: 'API-CT-004', short: '净额≤0不划转守卫', layer: 'API',
    name: '保证金划转净额小于等于 0 时不向父合同划转',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选净额<=0 的可作废干净子合同；库内 0 条则按 BLOCKED 记录',
    source: 'TtInvalidService Step3b 新增守卫 shouldReturnDeposit > 0 才 contractAccountTransfer',
    expected: [
      '父合同账户无新增划入保证金明细（收入类型=3）',
      '子合同 status=7、父合同数量加回子合同数量',
      'diff 方向对应收付单仅作观察（Q2 待裁决）',
    ],
  },
  {
    id: 'API-CT-005', short: '无父合同作废全额退回', layer: 'API',
    name: '非子合同作废仍全额退回客户账户且不生成退款/补缴类收付账单（回归保护）',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选无父合同、未提货、账户保证金>0 且无预付款、无未作废子合同、无待支付账单的合同',
    source: 'TtInvalidService Step3 跳过（hasParent=false）→ Step4 contractAccountRefund/contractAccountWithdraw',
    expected: [
      '合同 status=7；合同账户 contract_deposit=0 且 contract_prepayment=0',
      '客户账户余额增加=作废前保证金+预付款',
      '无新增 ref_biz_action=4/14 的收付账单',
      '保证金明细新增提现划出记录（income_type=4 金额=作废前保证金）',
    ],
  },
  {
    id: 'API-CT-006', short: '零定金子合同作废跳过', layer: 'API',
    name: '子合同账户无定金时跳过定金划转且不产生收付账单',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选可作废且账户保证金=0、预付款=0 的子合同',
    source: 'TtInvalidService Step3 守卫 subDeposit > 0 && hasParent（e580e2ca 上下文）',
    expected: [
      '作废申请生效；子合同 status=7；父合同 contract_num 加回子合同数量',
      '子/父合同账户均无新增保证金明细',
      '无新增 ref_biz_action=4/14 的收付账单；客户账户余额不变',
    ],
  },
  {
    id: 'UI-CT-001', short: '详情页作废状态与保证金可见性', layer: 'UI',
    name: '子合同作废后合同详情页状态为已作废、保证金余额归零且保证金明细可见划出记录',
    api: 'headless Chrome：合同列表筛选→合同详情→合同账单→作废(API)→刷新→账户明细弹窗',
    precondition: 'UI 登录态有效；动态选净额=账户定金>0 的干净子合同（contractCode 唯一）',
    source: 'frontend 合同列表/详情页 billInfo.vue + contractDeposit.vue（本提交无前端改动，作废结果可见性回归）',
    expected: [
      '列表按合同编号筛选命中目标子合同，点击进入详情页',
      '作废前合同账单「保证金」余额=DB contract_deposit（页面可见、截图留痕）',
      '作废后刷新：状态标签=已作废，保证金余额=0',
      '保证金明细弹窗可见新增「划出」记录（金额=净额、变更后金额=0）',
    ],
  },
];

const R = await initRun({
  script: 'tools/functional/run_commit_20261217_deposit.mjs',
  title: '2026-12-10 提交功能测试（子合同作废定金退还口径修复 · e580e2ca）',
  case_meta: CASE_META,
});

const r2 = (x) => Math.round(Number(x) * 100) / 100;
const f2 = (x) => Number(x).toFixed(2);
const nEq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

// 可作废子合同候选（干净：生效+未提货+无未作废子合同+无支付中账单）
const SUB_SQL = `
SELECT c.id sub_id, c.contract_code sub_code, c.customer_contract_code, c.contract_num sub_num, c.seller_id,
  a.id acc_id, a.contract_account_no acc_no, a.account_id, a.contract_deposit, a.contract_prepayment, a.contract_payment_type,
  p.id parent_id, p.deposit_rate, p.contract_type, p.contract_code parent_code,
  pa.id parent_acc_id, pa.contract_account_no parent_acc_no,
  (SELECT o.unit_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) unit_price,
  (SELECT o.temp_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) temp_price,
  (SELECT COALESCE(SUM(CASE WHEN d.income_type=3 THEN d.amount WHEN d.income_type=4 THEN -d.amount ELSE 0 END),0)
     FROM dbp_contract_deposit d WHERE d.contract_account_id=a.id AND d.is_deleted=0) net,
  (SELECT COUNT(*) FROM dbp_contract_deposit d WHERE d.contract_account_id=a.id AND d.is_deleted=0) dep_cnt,
  (SELECT account_balance FROM dbp_account WHERE id=a.account_id) balance
FROM dbt_contract c
JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
JOIN dbt_contract p ON p.id=c.parent_id AND p.is_deleted=0
LEFT JOIN dbp_contract_account pa ON pa.contract_id=p.id AND pa.is_deleted=0
WHERE c.parent_id>0 AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0 AND a.contract_deposit>0
  AND NOT EXISTS(SELECT 1 FROM dbt_contract cc WHERE cc.parent_id=c.id AND cc.is_deleted=0 AND cc.status NOT IN (7,8))
  AND NOT EXISTS(SELECT 1 FROM dbp_pay_order po WHERE po.contract_id=c.id AND po.is_deleted=0 AND po.pay_status=4)
  AND NOT EXISTS(SELECT 1 FROM dbt_contract rc WHERE rc.id=c.relation_contract_id AND rc.is_deleted=0 AND rc.status IN (7,8))
ORDER BY c.id DESC`;

const enrich = (r) => {
  const price = Number(r.contract_type) === 1 ? Number(r.unit_price || 0) : Number(r.temp_price || 0);
  const oldF = r2(Number(r.sub_num || 0) * Number(r.deposit_rate || 0) * price / 100);
  const net = r2(r.net);
  const dep = r2(r.contract_deposit);
  return { ...r, oldF, net, dep, diff: r2(dep - net), netOldGap: r2(net - oldF), bal: Number(r.balance || 0) };
};
const pickSubs = async () => (await R.q(SUB_SQL)).map(enrich);

const USED = new Set();
const short = (s) => s ? `id=${s.sub_id}/${s.sub_code} dep=${f2(s.dep)} net=${f2(s.net)} oldF=${f2(s.oldF)} diff=${f2(s.diff)} parent=${s.parent_id} bal=${f2(s.bal)}` : '无候选';

// 作废前快照（统一时点口径）
const snap = async (s) => {
  const sid = Number(s.sub_id), pid = Number(s.parent_id);
  const parent = (await R.q('SELECT id,contract_num,status FROM dbt_contract WHERE id=?', [pid]))[0];
  const parentAcc = (await R.q('SELECT id,contract_deposit,contract_prepayment,before_amount FROM dbp_contract_account WHERE contract_id=?', [pid]))[0];
  const subAcc = (await R.q('SELECT id,contract_deposit,contract_prepayment,before_amount,account_id FROM dbp_contract_account WHERE contract_id=?', [sid]))[0];
  const acctId = Number(s.account_id || (subAcc && subAcc.account_id));
  const account = (await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [acctId]))[0];
  const netRow = (await R.q("SELECT COALESCE(SUM(CASE WHEN income_type=3 THEN amount WHEN income_type=4 THEN -amount ELSE 0 END),0) net FROM dbp_contract_deposit WHERE contract_account_id=? AND is_deleted=0", [s.acc_id]))[0];
  const maxDep = (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_contract_deposit'))[0].m;
  const maxPO = (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_pay_order'))[0].m;
  const maxAI = (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_account_item'))[0].m;
  const maxTT = (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbt_trade_ticket'))[0].m;
  return { sid, pid, acctId, parent, parentAcc, subAcc, account, net: r2(netRow.net), maxDep, maxPO, maxAI, maxTT };
};

const postInvalid = async (tag, s) => {
  const payload = {
    status: 2, applyType: 5, sourceContractId: Number(s.sub_id), sourceContractCode: s.sub_code,
    ttCloseAddDTO: { closeType: 2, memo: `QA-1217-${tag}-${R.RUN_ID}` },
  };
  R.saveResp(`${tag}-save-payload.json`, { json: payload });
  const r = await R.post('/huanghe/tradeTicket/save', payload);
  R.saveResp(`${tag}-save-response.json`, r);
  return r;
};

const findTT = async (r, pre, sid) => {
  let ttId = r.json && r.json.data ? (typeof r.json.data === 'object' ? r.json.data.id : r.json.data) : null;
  ttId = ttId != null ? Number(ttId) : null;
  let tt = rr(await R.q('SELECT id,apply_no,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE id=?', [ttId]));
  if (!tt) tt = rr(await R.q('SELECT id,apply_no,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE id>? AND source_contract_id=? ORDER BY id DESC LIMIT 1', [pre.maxTT, sid]));
  return tt;
};
const rr = (rows) => (rows && rows[0]) || null;

// 子合同作废通用执行（API-CT-001/002/003 共用；diff 方向自动匹配期望）
const runSubInvalid = async (tag, s, opt = {}) => {
  const pre = await snap(s);
  R.saveResp(`${tag}-pre-snapshot.json`, { json: { sample: s, pre } });
  R.log(`  [${tag}] 样本：子合同=${s.sub_id}/${s.sub_code} 数量=${s.sub_num} 子账户定金=${f2(s.dep)} 净额=${f2(s.net)} 旧公式=${f2(s.oldF)} 父合同=${s.parent_id} 客户余额=${f2(s.bal)}`);
  const r = await postInvalid(tag, s);
  const saveOk = R.ok(r);
  R.assert(`${tag}-1 作废申请 save 成功（自动 takeEffect）`, saveOk, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
  if (!saveOk) return null;

  const tt = await findTT(r, pre, pre.sid);
  R.track(`${tag}.tt_id`, tt && tt.id); R.track(`${tag}.sub_contract_id`, pre.sid); R.track(`${tag}.parent_contract_id`, pre.pid);
  const sub = rr(await R.q('SELECT id,status,contract_num,delivered_num FROM dbt_contract WHERE id=?', [pre.sid]));
  const parentAfter = rr(await R.q('SELECT id,contract_num,status FROM dbt_contract WHERE id=?', [pre.pid]));
  const parentAccAfter = rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [pre.pid]));
  const subAccAfter = rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [pre.sid]));
  const acctAfter = pre.acctId ? rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [pre.acctId])) : null;
  const newDeps = await R.q('SELECT id,contract_account_id,ref_biz_type,ref_biz_id,ref_biz_no,amount,income_type,before_amount,ofter_amount FROM dbp_contract_deposit WHERE id>? ORDER BY id', [pre.maxDep]);
  const newPOs = await R.q('SELECT id,pay_order_no,contract_id,ref_biz_action,ref_biz_type,total_amount,pay_status,customer_amount,contract_amount FROM dbp_pay_order WHERE id>? AND contract_id=? ORDER BY id', [pre.maxPO, pre.sid]);
  const newAIs = await R.q('SELECT id,account_id,ref_biz_type,ref_biz_id,ref_biz_no,pay_order_id,pay_order_no,amount,income_type,before_amount,ofter_amount FROM dbp_account_item WHERE id>? ORDER BY id', [pre.maxAI]);
  const post = { tt, sub, parentAfter, parentAccAfter, subAccAfter, acctAfter, newDeps, newPOs, newAIs };
  R.saveResp(`${tag}-post-snapshot.json`, { json: post });

  R.assert(`${tag}-2 作废申请落库并生效（apply_type=5,status=5,挂子合同）`,
    tt && Number(tt.apply_type) === 5 && Number(tt.status) === 5 && Number(tt.source_contract_id) === pre.sid,
    `apply_type=5 status=5 source_contract_id=${pre.sid}`, JSON.stringify(tt));
  const expectParentNum = r2(Number(pre.parent.contract_num) + Number(s.sub_num));
  R.assert(`${tag}-3 子合同 status=7 且父合同 contract_num 加回子合同数量`,
    sub && Number(sub.status) === 7 && parentAfter && nEq(parentAfter.contract_num, expectParentNum),
    `sub.status=7; parent.contract_num=${expectParentNum}`, `sub=${sub && sub.status}; parent=${parentAfter && parentAfter.contract_num}`);

  const parentDelta = parentAccAfter ? r2(Number(parentAccAfter.contract_deposit) - Number(pre.parentAcc.contract_deposit)) : NaN;
  const oldGapOk = opt.checkOldGap ? (Math.abs(s.netOldGap) > 0.01 && Math.abs(r2(parentDelta - s.oldF)) > 0.01) : true;
  R.assert(`${tag}-4 ★父合同账户保证金增量=实际划转净额${opt.checkOldGap ? `（净额 ${f2(pre.net)} ≠ 旧公式 ${f2(s.oldF)}）` : ''}`,
    parentAccAfter && nEq(parentDelta, pre.net) && oldGapOk,
    `delta=${f2(pre.net)}${opt.checkOldGap ? `（旧公式=${f2(s.oldF)}）` : ''}`,
    `delta=${f2(parentDelta)}（parent.deposit ${pre.parentAcc.contract_deposit} → ${parentAccAfter && parentAccAfter.contract_deposit}）`);

  const childOut = newDeps.find((d) => Number(d.contract_account_id) === Number(s.acc_id) && Number(d.income_type) === 4 && nEq(d.amount, pre.net));
  const parentIn = newDeps.find((d) => Number(d.contract_account_id) === Number(s.parent_acc_id) && Number(d.income_type) === 3 && nEq(d.amount, pre.net));
  R.assert(`${tag}-5 ★子合同新增划出明细(income_type=4,金额=净额) 且父合同新增划入明细(income_type=3,金额=净额)`,
    !!childOut && !!parentIn,
    `子账户 ${s.acc_id} 划出 income_type=4 amount=${f2(pre.net)}；父账户 ${s.parent_acc_id} 划入 income_type=3 amount=${f2(pre.net)}`,
    JSON.stringify({ childOut: childOut || null, parentIn: parentIn || null, newDeps: newDeps.length }));

  R.assert(`${tag}-6 作废完成后子合同账户 contract_deposit=0`,
    subAccAfter && nEq(subAccAfter.contract_deposit, 0), 'contract_deposit=0', 'contract_deposit=' + (subAccAfter && subAccAfter.contract_deposit));

  // 差额收付（diff = 作废前子账户定金 − 净额；diff<0 补缴 / diff>0 退款 / diff=0 无单）
  const diff = r2(Number(pre.subAcc.contract_deposit) - pre.net);
  const prepay = Number(pre.subAcc.contract_prepayment || 0);
  const balDelta = acctAfter && pre.account ? r2(Number(acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
  const pos = newPOs.filter((p) => [4, 14].includes(Number(p.ref_biz_action)));
  if (diff < 0) {
    const absDiff = Math.abs(diff);
    const po = pos.find((p) => Number(p.ref_biz_action) === 14);
    R.assert(`${tag}-7 ★diff<0 生成补缴账单 action=14 金额=|diff|(${f2(absDiff)}) 且已支付 pay_status=2`,
      po && nEq(po.total_amount, absDiff) && Number(po.pay_status) === 2,
      `action=14 amount=${f2(absDiff)} pay_status=2`, JSON.stringify(po || null));
    const ai = po ? newAIs.find((a) => Number(a.pay_order_id) === Number(po.id)) : null;
    R.assert(`${tag}-8 ★客户账户扣款流水金额=|diff| 且回写补缴账单 pay_order_id/no`,
      ai && nEq(ai.amount, absDiff) && ai.pay_order_no === po.pay_order_no && Number(ai.account_id) === pre.acctId,
      `account_item.amount=${f2(absDiff)} pay_order_id=${po && po.id} pay_order_no=${po && po.pay_order_no}`,
      JSON.stringify(ai || null));
    R.assert(`${tag}-9 客户账户余额变化=diff(+子合同预付款退回 ${f2(prepay)})`,
      acctAfter && nEq(balDelta, r2(diff + prepay)), `delta=${f2(diff + prepay)}`, `delta=${f2(balDelta)}`);
    if (opt.checkRecoveryDep) {
      const recDep = newDeps.find((d) => Number(d.contract_account_id) === Number(s.acc_id) && Number(d.income_type) === 3
        && nEq(d.amount, absDiff) && po && Number(d.ref_biz_id) === Number(po.id));
      R.assert(`${tag}-10 子合同账户新增补缴入账明细(income_type=3,金额=|diff|,ref=补缴账单)`,
        !!recDep, `income_type=3 amount=${f2(absDiff)} ref_biz_id=${po && po.id}`, JSON.stringify(recDep || null));
    }
  } else if (diff > 0) {
    const po = pos.find((p) => Number(p.ref_biz_action) === 4);
    R.assert(`${tag}-7 ★diff>0 生成退款账单 action=4 金额=-diff(${f2(-diff)}) 且已支付 pay_status=2`,
      po && nEq(po.total_amount, -diff) && Number(po.pay_status) === 2,
      `action=4 amount=${f2(-diff)} pay_status=2`, JSON.stringify(po || null));
    const ai = po ? newAIs.find((a) => Number(a.pay_order_id) === Number(po.id)) : null;
    R.assert(`${tag}-8 ★客户账户入账流水金额=diff(${f2(diff)}) 且回写退款账单 pay_order_id/no`,
      ai && nEq(ai.amount, diff) && ai.pay_order_no === po.pay_order_no,
      `account_item.amount=${f2(diff)} pay_order_id=${po && po.id}`, JSON.stringify(ai || null));
    R.assert(`${tag}-9 客户账户余额变化=diff(+子合同预付款退回 ${f2(prepay)})`,
      acctAfter && nEq(balDelta, r2(diff + prepay)), `delta=${f2(diff + prepay)}`, `delta=${f2(balDelta)}`);
  } else {
    R.assert(`${tag}-7 diff=0 不产生退款/补缴类收付账单（action 4/14）`,
      pos.length === 0, '新增 action∈{4,14} 收付账单数=0', JSON.stringify(pos));
    R.assert(`${tag}-8 客户账户余额变化=仅子合同预付款退回(${f2(prepay)})`,
      acctAfter && nEq(balDelta, prepay), `delta=${f2(prepay)}`, `delta=${f2(balDelta)}`);
  }
  return { pre, post, tt };
};

await R.run(async () => {
  // ============================================================
  // UT-CT-001 源码静态断言（实现核对）
  // ============================================================
  if (R.want('UT-CT-001')) {
    R.beginCase('UT-CT-001', '子合同作废定金返还改为按实际划转净额且旧公式已停用（源码）', 'e580e2ca');
    const git = (...a) => { try { return execFileSync('git', ['-C', BE, ...a], { encoding: 'utf8' }).trim(); } catch { return ''; } };
    const isAnc = (sha) => { try { execFileSync('git', ['-C', BE, 'merge-base', '--is-ancestor', sha, 'HEAD']); return true; } catch { return false; } };
    const head = git('rev-parse', '--short=8', 'HEAD');
    const ct = git('cat-file', '-t', 'e580e2ca');
    const anc = isAnc('e580e2ca');
    const src = {
      invalid: R.readSrc(P_INVALID), cross: R.readSrc(P_CROSS), facade: R.readSrc(P_FACADE),
      impl: R.readSrc(P_FACADE_IMPL), dao: R.readSrc(P_DEP_DAO), svc: R.readSrc(P_DEP_SVC),
    };
    R.log(`  [setup S1 probe] backend HEAD=${head} e580e2ca cat-file=${ct} 为HEAD祖先=${anc} 源文件长度=${JSON.stringify(Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.length])))}`);
    R.saveResp('UT-CT-001-source.json', { json: { backend_head: head, commit: ct, ancestor: anc, lens: Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.length])) } });

    // 去注释源码（仅去除 // 行注释与 /* */ 块注释）
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:/])\/\/[^\n]*/g, '$1');
    // 提取指定方法体（从方法签名开始的花括号配对）
    const extractMethod = (s, signature) => {
      const i = s.indexOf(signature);
      if (i < 0) return '';
      const b = s.indexOf('{', i);
      if (b < 0) return '';
      let depth = 0;
      for (let j = b; j < s.length; j++) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(i, j + 1); }
      }
      return '';
    };
    const sInvalid = strip(src.invalid), sCross = strip(src.cross), sDao = strip(src.dao);
    const validBody = extractMethod(sInvalid, 'public DbtTradeTicketEntity takeEffectTradeTicket(');
    const calcBody = extractMethod(sCross, 'public BigDecimal calcParentChildDepositBalance(');
    const daoListBody = extractMethod(sDao, 'public List<DbpContractDepositEntity> queryContractDepositList(');

    R.assert('UT-CT-001-1 前置：e580e2ca 为 commit 且是 HEAD 祖先，6 个源文件可读',
      ct === 'commit' && anc && Object.values(src).every((v) => v.length > 0),
      `e580e2ca=commit 且 HEAD(${head}) 祖先；全部源文件可读`, `cat-file=${ct} ancestor=${anc} lens=${JSON.stringify(Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.length])))}`);

    const callRe = /BigDecimal\s+shouldReturnDeposit\s*=\s*crossFacadeService\.calcParentChildDepositBalance\(\s*contract\.getId\(\),\s*contract\.getParentId\(\)\s*\)/;
    R.assert('UT-CT-001-2 ★作废生效方法以 calcParentChildDepositBalance(contract.getId(), contract.getParentId()) 作为应返还金额',
      callRe.test(validBody), 'shouldReturnDeposit = crossFacadeService.calcParentChildDepositBalance(contract.getId(), contract.getParentId())', `匹配=${callRe.test(validBody)} validBody=${validBody.length}B`);

    const oldFormulaStripped = /subContractNum\s*\.\s*multiply\s*\(\s*parentDepositRatio\s*\)\s*\.\s*multiply\s*\(\s*parentContractUnit\s*\)/.test(validBody);
    const oldFormulaCommented = /\/\/\s*BigDecimal\s+shouldReturnDeposit\s*=\s*\(subContractNum\.multiply/.test(src.invalid);
    R.assert('UT-CT-001-3 ★旧公式（子数量×父定金率×父单价÷100）去注释后不再作为应返还金额（已注释停用）',
      !oldFormulaStripped && oldFormulaCommented, '去注释后无旧公式赋值；原文件注释保留旧公式', `去注释后仍存在=${oldFormulaStripped} 注释保留=${oldFormulaCommented}`);

    const guardRe = /if\s*\(\s*BigDecimal\.ZERO\.compareTo\(\s*shouldReturnDeposit\s*\)\s*<\s*0\s*\)\s*\{\s*crossFacadeService\.contractAccountTransfer\(\s*contract\.getId\(\),\s*contract\.getParentId\(\),\s*shouldReturnDeposit\s*,\s*ContractActionTypeEnum\.SPLIT\.getValue\(\)\s*\)\s*;\s*\}/;
    const transferCalls = (validBody.match(/contractAccountTransfer\s*\(/g) || []).length;
    R.assert('UT-CT-001-4 ★向父合同划转前存在 shouldReturnDeposit > 0 守卫（且作废生效方法内仅此一处划转调用）',
      guardRe.test(validBody) && transferCalls === 1, '守卫存在且 transfer 调用数=1', `守卫=${guardRe.test(validBody)} transfer调用数=${transferCalls}`);

    const calcOk = calcBody.length > 0
      && /setContractAccountId\(\s*childAccount\.getId\(\)\s*\)/.test(calcBody)
      && /getIncomeType\(\)\s*==\s*3/.test(calcBody) && /getIncomeType\(\)\s*==\s*4/.test(calcBody)
      && /positive\.subtract\(\s*negative\s*\)/.test(calcBody)
      && (calcBody.match(/return\s+BigDecimal\.ZERO\s*;/g) || []).length >= 4;
    R.assert('UT-CT-001-5 calcParentChildDepositBalance 按 incomeType 3 合计 − 4 合计计算净额，无账户/无记录返回 0',
      calcOk, 'incomeType=3 合计 − 4 合计；4 处 ZERO 返回（子/父账户缺失、空ID、空列表）；返回 positive.subtract(negative)',
      `calcBody=${calcBody.length}B ZERO返回=${(calcBody.match(/return\s+BigDecimal\.ZERO\s*;/g) || []).length}`);

    const chainOk = /queryContractDepositList\s*\(/.test(src.facade)
      && /queryContractDepositList\s*\(/.test(src.impl) && /contractDepositService\.queryContractDeposit\s*\(/.test(src.impl)
      && /queryContractDepositList\s*\(/.test(src.svc) && /queryContractDepositList\s*\(/.test(src.dao);
    R.assert('UT-CT-001-6 保证金明细列表查询链路贯通：Facade.queryContractDepositList → Impl → Service → DAO',
      chainOk, 'Facade/Impl/Service/DAO 均含 queryContractDepositList 且 Impl 调用 service', `chain=${chainOk}`);

    // exploratory（不计通过率）：DAO.queryContractDepositList 未应用 refBizId/refBizNo
    const expNotFiltered = daoListBody.length > 0 && !/getRefBizId|getRefBizNo/.test(daoListBody)
      && /getContractAccountId/.test(daoListBody) && /getIncomeType/.test(daoListBody);
    R.log(`  [exploratory] DAO.queryContractDepositList 未应用 refBizId/refBizNo 过滤=${expNotFiltered}（daoListBody=${daoListBody.length}B；实际口径=子账户全部 income_type 3/4；Q1 待裁决，不计通过率）`);
    R.saveResp('UT-CT-001-exploratory.json', { json: { exploratory: 'DAO.queryContractDepositList_refBiz_filter', observed: expNotFiltered, daoListBody_len: daoListBody.length } });
  }

  // ============================================================
  // API-CT-001 核心：净额≠旧公式判别
  // ============================================================
  if (R.want('API-CT-001')) {
    R.beginCase('API-CT-001', '最后一笔抵扣类子合同作废：父合同按实际划转净额收回定金', 'e580e2ca');
    const all = await pickSubs();
    const cands = all.filter((r) => !USED.has(Number(r.sub_id)) && r.parent_acc_id && r.net > 0.01
      && Math.abs(r.netOldGap) > 0.01 && (r.diff >= 0 || r.bal >= Math.abs(r.diff)));
    R.log(`  [setup S1 probe] 可作废子合同候选=${all.length}；净额≠旧公式且可执行=${cands.length}：${cands.slice(0, 6).map(short).join(' | ')}`);
    const s = cands[0] || null;
    if (!s) {
      R.assert('API-CT-001-0 前置选样：存在净额≠旧公式的可作废干净子合同', false, '至少 1 条（净额>0，净额≠旧公式，余额足够）', `0 条（候选 ${all.length}）`, { blocked: true });
    } else {
      USED.add(Number(s.sub_id));
      R.saveResp('API-CT-001-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 6) } });
      await runSubInvalid('API-CT-001', s, { checkOldGap: true });
    }
  }

  // ============================================================
  // API-CT-002 净额>账户定金 → 客户账户自动补缴
  // ============================================================
  if (R.want('API-CT-002')) {
    R.beginCase('API-CT-002', '净额大于子合同账户定金时差额由客户账户自动补缴', 'e580e2ca');
    const all = await pickSubs();
    const cands = all.filter((r) => !USED.has(Number(r.sub_id)) && r.parent_acc_id && r.net > r.dep + 0.01
      && r.bal >= Math.abs(r.diff));
    R.log(`  [setup S1 probe] 剩余可作废子合同=${all.length}；净额>账户定金且余额足够补缴=${cands.length}：${cands.slice(0, 6).map(short).join(' | ')}`);
    const s = cands[0] || null;
    if (!s) {
      R.assert('API-CT-002-0 前置选样：存在净额>账户定金且客户余额足够的可作废干净子合同', false, '至少 1 条', `0 条（候选 ${all.length}）`, { blocked: true });
    } else {
      USED.add(Number(s.sub_id));
      R.saveResp('API-CT-002-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 6) } });
      await runSubInvalid('API-CT-002', s, { checkRecoveryDep: true });
    }
  }

  // ============================================================
  // API-CT-003 净额<账户定金 → 差额退回客户（预期无样本 BLOCKED）
  // ============================================================
  if (R.want('API-CT-003')) {
    R.beginCase('API-CT-003', '划转净额小于账户定金时差额退回客户账户', 'e580e2ca');
    const all = await pickSubs();
    const cands = all.filter((r) => !USED.has(Number(r.sub_id)) && r.parent_acc_id && r.net > 0.01 && r.net < r.dep - 0.01);
    R.log(`  [setup S1 probe] 剩余可作废子合同=${all.length}；净额<账户定金(diff>0)=${cands.length}`);
    const s = cands[0] || null;
    if (!s) {
      R.assert('API-CT-003-0 前置选样：存在净额<账户定金的可作废干净子合同', false, '至少 1 条净额>0 且 净额<账户定金', `库内 0 条（候选 ${all.length}；Q5 是否造数待裁决）`, { blocked: true });
    } else {
      USED.add(Number(s.sub_id));
      R.saveResp('API-CT-003-picked-sample.json', { json: { sample: s } });
      await runSubInvalid('API-CT-003', s, {});
    }
  }

  // ============================================================
  // API-CT-004 净额<=0 → 不向父合同划转（预期无样本 BLOCKED）
  // ============================================================
  if (R.want('API-CT-004')) {
    R.beginCase('API-CT-004', '保证金划转净额小于等于 0 时不向父合同划转', 'e580e2ca');
    const all = await pickSubs();
    const cands = all.filter((r) => !USED.has(Number(r.sub_id)) && r.parent_acc_id && r.net <= 0.01);
    R.log(`  [setup S1 probe] 剩余可作废子合同=${all.length}；净额<=0 可作废干净子合同=${cands.length}`);
    const s = cands[0] || null;
    if (!s) {
      R.assert('API-CT-004-0 前置选样：存在净额<=0 的可作废干净子合同', false, '至少 1 条净额<=0', `库内 0 条（候选 ${all.length}；Q5 是否造数待裁决）`, { blocked: true });
    } else {
      USED.add(Number(s.sub_id));
      R.saveResp('API-CT-004-picked-sample.json', { json: { sample: s } });
      const pre = await snap(s);
      const r = await postInvalid('API-CT-004', s);
      const saveOk = R.ok(r);
      R.assert('API-CT-004-1 作废申请 save 成功（自动 takeEffect）', saveOk, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (saveOk) {
        const sub = rr(await R.q('SELECT id,status FROM dbt_contract WHERE id=?', [pre.sid]));
        const parentAfter = rr(await R.q('SELECT id,contract_num FROM dbt_contract WHERE id=?', [pre.pid]));
        const newDeps = await R.q('SELECT id,contract_account_id,amount,income_type,ref_biz_type FROM dbp_contract_deposit WHERE id>? ORDER BY id', [pre.maxDep]);
        const parentIn = newDeps.filter((d) => Number(d.contract_account_id) === Number(s.parent_acc_id) && Number(d.income_type) === 3);
        const subOut = newDeps.filter((d) => Number(d.contract_account_id) === Number(s.acc_id) && Number(d.income_type) === 4);
        const post = { pre, sub, parentAfter, newDeps, parentIn, subOut, subAccAfter: rr(await R.q('SELECT contract_deposit FROM dbp_contract_account WHERE contract_id=?', [pre.sid])), newPOs: await R.q('SELECT id,ref_biz_action,total_amount,pay_status FROM dbp_pay_order WHERE id>? AND contract_id=?', [pre.maxPO, pre.sid]) };
        R.saveResp('API-CT-004-post-snapshot.json', { json: post });
        R.assert('API-CT-004-2 父合同账户无新增划入保证金明细（净额<=0 守卫生效）', parentIn.length === 0, '父账户新增 income_type=3 记录数=0', `count=${parentIn.length}`);
        R.assert('API-CT-004-3 子合同 status=7 且父合同 contract_num 加回子合同数量',
          sub && Number(sub.status) === 7 && nEq(parentAfter.contract_num, r2(Number(pre.parent.contract_num) + Number(s.sub_num))),
          `sub.status=7; parent.contract_num=${r2(Number(pre.parent.contract_num) + Number(s.sub_num))}`, JSON.stringify({ sub, parentAfter }));
        R.log(`  [observe Q2] diff=${f2(s.diff)} 子合同账户终态定金=${post.subAccAfter && post.subAccAfter.contract_deposit} 新收付单=${JSON.stringify(post.newPOs)}（Q2 未裁决，不作硬断言）`);
      }
    }
  }

  // ============================================================
  // API-CT-005 无父合同作废全额退回（回归保护）
  // ============================================================
  if (R.want('API-CT-005')) {
    R.beginCase('API-CT-005', '非子合同作废仍全额退回客户账户且不生成退款/补缴类收付账单', 'e580e2ca');
    const cands = await R.q(`
      SELECT c.id, c.contract_code, c.customer_contract_code, c.contract_num, c.seller_id,
        a.id acc_id, a.contract_account_no, a.account_id, a.contract_deposit, a.contract_prepayment,
        (SELECT account_balance FROM dbp_account WHERE id=a.account_id) balance
      FROM dbt_contract c JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      WHERE (c.parent_id=0 OR c.parent_id IS NULL) AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0
        AND a.contract_deposit>0 AND (a.contract_prepayment=0 OR a.contract_prepayment IS NULL)
        AND (a.contract_payment_type=1 OR a.contract_payment_type IS NULL)
        AND NOT EXISTS(SELECT 1 FROM dbt_contract cc WHERE cc.parent_id=c.id AND cc.is_deleted=0 AND cc.status NOT IN (7,8))
        AND NOT EXISTS(SELECT 1 FROM dbp_pay_order po WHERE po.contract_id=c.id AND po.is_deleted=0 AND po.pay_status=4)
        AND NOT EXISTS(SELECT 1 FROM dbt_contract rc WHERE rc.id=c.relation_contract_id AND rc.is_deleted=0 AND rc.status IN (7,8))
      ORDER BY c.id DESC`);
    const s = cands[0] || null;
    R.log(`  [setup S1 probe] 无父合同可作废且有保证金候选=${cands.length}：${cands.slice(0, 5).map((x) => `id=${x.id}/${x.contract_code} dep=${f2(x.contract_deposit)} prepay=${f2(x.contract_prepayment)} bal=${f2(x.balance)}`).join(' | ')}`);
    if (!s) {
      R.assert('API-CT-005-0 前置选样：存在无父合同且账户有保证金的可作废合同', false, '至少 1 条', '0 条', { blocked: true });
    } else {
      R.saveResp('API-CT-005-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 5) } });
      const cid = Number(s.id);
      const pre = {
        contract: rr(await R.q('SELECT id,contract_num,status FROM dbt_contract WHERE id=?', [cid])),
        acc: rr(await R.q('SELECT id,contract_deposit,contract_prepayment,before_amount FROM dbp_contract_account WHERE contract_id=?', [cid])),
        account: rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [s.account_id])),
        maxDep: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_contract_deposit'))[0].m,
        maxPO: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_pay_order'))[0].m,
        maxAI: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_account_item'))[0].m,
        maxTT: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbt_trade_ticket'))[0].m,
      };
      R.saveResp('API-CT-005-pre-snapshot.json', { json: pre });
      const r = await postInvalid('API-CT-005', { sub_id: cid, sub_code: s.contract_code });
      const saveOk = R.ok(r);
      R.assert('API-CT-005-1 作废申请 save 成功（自动 takeEffect）', saveOk, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (saveOk) {
        const tt = await findTT(r, pre, cid);
        R.track('API-CT-005.tt_id', tt && tt.id); R.track('API-CT-005.contract_id', cid);
        const after = rr(await R.q('SELECT id,status FROM dbt_contract WHERE id=?', [cid]));
        const accAfter = rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [cid]));
        const acctAfter = rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [s.account_id]));
        const newDeps = await R.q('SELECT id,contract_account_id,ref_biz_type,ref_biz_id,ref_biz_no,amount,income_type,before_amount,ofter_amount FROM dbp_contract_deposit WHERE id>? ORDER BY id', [pre.maxDep]);
        const newPOs = await R.q('SELECT id,pay_order_no,contract_id,ref_biz_action,total_amount,pay_status FROM dbp_pay_order WHERE id>? AND contract_id=? ORDER BY id', [pre.maxPO, cid]);
        const newAIs = await R.q('SELECT id,account_id,ref_biz_type,ref_biz_id,pay_order_id,pay_order_no,amount,income_type FROM dbp_account_item WHERE id>? AND account_id=? ORDER BY id', [pre.maxAI, s.account_id]);
        const post = { tt, after, accAfter, acctAfter, newDeps, newPOs, newAIs };
        R.saveResp('API-CT-005-post-snapshot.json', { json: post });
        R.assert('API-CT-005-2 作废申请生效（apply_type=5,status=5）且合同 status=7',
          tt && Number(tt.apply_type) === 5 && Number(tt.status) === 5 && after && Number(after.status) === 7,
          'apply_type=5 status=5；contract.status=7', JSON.stringify({ tt, after }));
        R.assert('API-CT-005-3 合同账户 contract_deposit=0 且 contract_prepayment=0',
          accAfter && nEq(accAfter.contract_deposit, 0) && nEq(accAfter.contract_prepayment, 0),
          'contract_deposit=0 contract_prepayment=0', `contract_deposit=${accAfter && accAfter.contract_deposit} contract_prepayment=${accAfter && accAfter.contract_prepayment}`);
        const expectIn = r2(Number(pre.acc.contract_deposit) + Number(pre.acc.contract_prepayment));
        const delta = acctAfter && pre.account ? r2(Number(acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
        R.assert('API-CT-005-4 ★客户账户余额增加=作废前合同账户保证金+预付款',
          nEq(delta, expectIn), `delta=${f2(expectIn)}`, `delta=${f2(delta)}（${pre.account && pre.account.account_balance} → ${acctAfter && acctAfter.account_balance}）`);
        const pos = newPOs.filter((p) => [4, 14].includes(Number(p.ref_biz_action)));
        R.assert('API-CT-005-5 未新增 ref_biz_action=4/14 的退款/补缴收付账单',
          pos.length === 0, '新增 action∈{4,14} 收付单数=0', JSON.stringify(pos));
        const wd = newDeps.find((d) => Number(d.contract_account_id) === Number(s.acc_id) && Number(d.income_type) === 4 && nEq(d.amount, pre.acc.contract_deposit));
        R.assert('API-CT-005-6 保证金明细新增提现划出记录（income_type=4 金额=作废前保证金）',
          !!wd, `income_type=4 amount=${f2(pre.acc.contract_deposit)}`, JSON.stringify(wd || { newDeps: newDeps.length }));
      }
    }
  }

  // ============================================================
  // API-CT-006 零定金子合同作废跳过定金处理
  // ============================================================
  if (R.want('API-CT-006')) {
    R.beginCase('API-CT-006', '子合同账户无定金时跳过定金划转且不产生收付账单', 'e580e2ca');
    const cands = await R.q(`
      SELECT c.id sub_id, c.contract_code sub_code, c.contract_num sub_num, c.seller_id,
        a.id acc_id, a.contract_account_no acc_no, a.account_id, a.contract_deposit, a.contract_prepayment,
        p.id parent_id, pa.id parent_acc_id,
        (SELECT account_balance FROM dbp_account WHERE id=a.account_id) balance
      FROM dbt_contract c
      JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      JOIN dbt_contract p ON p.id=c.parent_id AND p.is_deleted=0
      JOIN dbp_contract_account pa ON pa.contract_id=p.id AND pa.is_deleted=0
      WHERE c.parent_id>0 AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0
        AND (a.contract_deposit=0 OR a.contract_deposit IS NULL)
        AND (a.contract_prepayment=0 OR a.contract_prepayment IS NULL)
        AND NOT EXISTS(SELECT 1 FROM dbt_contract cc WHERE cc.parent_id=c.id AND cc.is_deleted=0 AND cc.status NOT IN (7,8))
        AND NOT EXISTS(SELECT 1 FROM dbp_pay_order po WHERE po.contract_id=c.id AND po.is_deleted=0 AND po.pay_status=4)
        AND NOT EXISTS(SELECT 1 FROM dbt_contract rc WHERE rc.id=c.relation_contract_id AND rc.is_deleted=0 AND rc.status IN (7,8))
      ORDER BY c.id DESC`);
    const s = cands[0] || null;
    R.log(`  [setup S1 probe] 零定金子合同候选=${cands.length}：${cands.slice(0, 5).map((x) => `id=${x.sub_id}/${x.sub_code} dep=${f2(x.contract_deposit)} prepay=${f2(x.contract_prepayment)} parent=${x.parent_id}`).join(' | ')}`);
    if (!s) {
      R.assert('API-CT-006-0 前置选样：存在零定金、零预付款的可作废干净子合同', false, '至少 1 条', '0 条', { blocked: true });
    } else {
      R.saveResp('API-CT-006-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 5) } });
      const sid = Number(s.sub_id), pid = Number(s.parent_id);
      const pre = {
        parent: rr(await R.q('SELECT id,contract_num,status FROM dbt_contract WHERE id=?', [pid])),
        parentAcc: rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [pid])),
        subAcc: rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [sid])),
        account: rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [s.account_id])),
        maxDep: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_contract_deposit'))[0].m,
        maxPO: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_pay_order'))[0].m,
        maxTT: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbt_trade_ticket'))[0].m,
      };
      R.saveResp('API-CT-006-pre-snapshot.json', { json: pre });
      const r = await postInvalid('API-CT-006', s);
      const saveOk = R.ok(r);
      R.assert('API-CT-006-1 作废申请 save 成功（自动 takeEffect）', saveOk, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (saveOk) {
        const tt = await findTT(r, pre, sid);
        R.track('API-CT-006.tt_id', tt && tt.id); R.track('API-CT-006.sub_contract_id', sid);
        const sub = rr(await R.q('SELECT id,status FROM dbt_contract WHERE id=?', [sid]));
        const parentAfter = rr(await R.q('SELECT id,contract_num FROM dbt_contract WHERE id=?', [pid]));
        const newDeps = await R.q('SELECT id,contract_account_id,amount,income_type,ref_biz_type FROM dbp_contract_deposit WHERE id>? ORDER BY id', [pre.maxDep]);
        const newPOs = await R.q('SELECT id,pay_order_no,contract_id,ref_biz_action,total_amount,pay_status FROM dbp_pay_order WHERE id>? AND contract_id=? ORDER BY id', [pre.maxPO, sid]);
        const acctAfter = rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [s.account_id]));
        const post = { tt, sub, parentAfter, newDeps, newPOs, acctAfter };
        R.saveResp('API-CT-006-post-snapshot.json', { json: post });
        R.assert('API-CT-006-2 作废申请生效（apply_type=5,status=5）且子合同 status=7、父合同数量加回子合同数量',
          tt && Number(tt.apply_type) === 5 && Number(tt.status) === 5 && sub && Number(sub.status) === 7 && parentAfter
          && nEq(parentAfter.contract_num, r2(Number(pre.parent.contract_num) + Number(s.sub_num))),
          `apply_type=5 status=5; sub.status=7; parent.contract_num=${r2(Number(pre.parent.contract_num) + Number(s.sub_num))}`,
          JSON.stringify({ tt, sub, parentAfter }));
        const relatedDeps = newDeps.filter((d) => [Number(s.acc_id), Number(s.parent_acc_id)].includes(Number(d.contract_account_id)));
        R.assert('API-CT-006-3 子/父合同账户均无新增保证金明细（零定金跳过定金处理）',
          relatedDeps.length === 0, '子/父账户新增保证金明细数=0', JSON.stringify(relatedDeps));
        const pos = newPOs.filter((p) => [4, 14].includes(Number(p.ref_biz_action)));
        R.assert('API-CT-006-4 无新增 ref_biz_action=4/14 的退款/补缴收付账单',
          pos.length === 0, '新增 action∈{4,14} 收付单数=0', JSON.stringify(pos));
        const delta = acctAfter && pre.account ? r2(Number(acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
        R.assert('API-CT-006-5 客户账户余额未因本次作废变化',
          acctAfter && nEq(delta, 0), 'delta=0', `delta=${f2(delta)}`);
      }
    }
  }

  // ============================================================
  // UI-CT-001 合同详情页作废后状态与保证金可见性（headless Chrome）
  // ============================================================
  if (R.want('UI-CT-001')) {
    R.beginCase('UI-CT-001', '子合同作废后合同详情页状态为已作废、保证金余额归零且保证金明细可见划出记录', 'e580e2ca');
    fs.mkdirSync(`${R.OUT}/ui`, { recursive: true });
    const all = await pickSubs();
    const cands = all.filter((r) => !USED.has(Number(r.sub_id)) && r.parent_acc_id && r.net > 0.01
      && Math.abs(r.diff) <= 0.01 && r.customer_contract_code
      && Number(r.contract_prepayment || 0) === 0);
    let s = null;
    for (const c of cands) {
      const dup = await R.q("SELECT COUNT(*) cnt FROM dbt_contract WHERE is_deleted=0 AND customer_contract_code=? AND status IN (2,5)", [c.customer_contract_code]);
      if (Number(dup[0].cnt) === 1) { s = c; break; }
    }
    R.log(`  [setup S2 select] UI 候选(净额=定金>0)=${cands.length}；选中=${short(s)} 合同编号=${s && s.customer_contract_code}`);
    if (!s) {
      R.assert('UI-CT-001-0 前置选样：存在净额=账户定金>0 且合同编号唯一的干净子合同', false, '至少 1 条', `0 条（候选 ${cands.length}）`, { blocked: true });
    } else {
      USED.add(Number(s.sub_id));
      const sid = Number(s.sub_id), pid = Number(s.parent_id);
      R.saveResp('UI-CT-001-picked-sample.json', { json: { sample: s } });
      let u = null;
      try {
        u = await openUi();
        const home = await u.gotoHome();
        R.log(`  [setup S1 auth] gotoHome=${!!home}`);
        if (!home) {
          R.assert('UI-CT-001-0 UI 登录态有效且首页可打开', false, '首页欢迎信息可见', '首页未等到欢迎信息', { blocked: true });
        } else {
          const apiReqs = [];
          const onReq = (rq) => {
            const url = rq.url();
            if (url.includes('/ctrm-base-01-api') || /\/huanghe\//.test(url)) apiReqs.push({ method: rq.method(), url: url.split('?')[0] });
          };
          u.page.on('request', onReq);
          await u.nav('合同', '/contract/purchase/list');
          await u.waitText(/合同编号/, 20000);
          await u.sleep(1500);
          await u.filter('customerContractCode', s.customer_contract_code);
          await u.sleep(2500);
          const listBody = await u.text();
          const hit = listBody.includes(String(s.customer_contract_code));
          R.assert('UI-CT-001-1 合同列表按合同编号筛选命中目标子合同', hit,
            `列表出现 ${s.customer_contract_code}`, `hit=${hit}`);
          if (hit) {
            // 点击合同编号链接进入详情页
            await u.page.locator('.el-table__body tbody tr').filter({ hasText: String(s.customer_contract_code) }).first()
              .getByText(String(s.customer_contract_code), { exact: true }).first().click();
            await u.sleep(2500);
            const detailText1 = await u.waitText(/合同账单/, 20000);
            const codeTag1 = await u.page.evaluate(() => { const e = document.querySelector('.contract-code'); return e ? (e.innerText || '').trim() : ''; });
            // 切换到合同账单 tab
            await u.page.locator('.el-tabs__item', { hasText: '合同账单' }).first().click();
            await u.sleep(2000);
            const readBal = async () => u.page.evaluate(() => {
              const rows = [...document.querySelectorAll('.balanceTable .el-table__body tbody tr')];
              const r = rows.find((tr) => (tr.innerText || '').includes('保证金'));
              return r ? [...r.querySelectorAll('td')].map((td) => (td.innerText || '').trim()) : null;
            });
            let bal1 = null;
            for (let i = 0; i < 15 && !bal1; i++) { bal1 = await readBal(); if (!bal1) await u.sleep(500); }
            await u.shot('UI-CT-001-detail-before.png', R.OUT);
            const balVal1 = bal1 ? Number(String(bal1[1] || '').replace(/,/g, '')) : NaN;
            R.assert('UI-CT-001-2 作废前合同详情页打开且「合同账单」保证金余额=数据库值',
              !!detailText1 && codeTag1.includes('生效中') && nEq(balVal1, s.dep),
              `详情页状态标签含「生效中」，保证金余额=${f2(s.dep)}`, `statusTag="${codeTag1}" 保证金行=${JSON.stringify(bal1)}`);

            // 调作废接口
            const r = await postInvalid('UI-CT-001', s);
            R.assert('UI-CT-001-3 作废接口 save 成功（自动 takeEffect）', R.ok(r), 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
            if (R.ok(r)) {
              const tt = await findTT(r, { maxTT: 0 }, sid);
              R.track('UI-CT-001.tt_id', tt && tt.id); R.track('UI-CT-001.sub_contract_id', sid); R.track('UI-CT-001.parent_contract_id', pid);
              await u.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
              await u.waitText(/合同账单/, 20000);
              await u.page.locator('.el-tabs__item', { hasText: '合同账单' }).first().click();
              await u.sleep(1500);
              let codeTag2 = '';
              for (let i = 0; i < 15 && !codeTag2.includes('已作废'); i++) {
                codeTag2 = await u.page.evaluate(() => { const e = document.querySelector('.contract-code'); return e ? (e.innerText || '').trim() : ''; });
                if (!codeTag2.includes('已作废')) await u.sleep(500);
              }
              let bal2 = null;
              for (let i = 0; i < 15 && !bal2; i++) { bal2 = await readBal(); if (!bal2) await u.sleep(500); }
              const balVal2 = bal2 ? Number(String(bal2[1] || '').replace(/,/g, '')) : NaN;
              await u.shot('UI-CT-001-detail-after.png', R.OUT);
              R.assert('UI-CT-001-4 ★作废后刷新详情页：状态标签=已作废 且 保证金余额=0',
                codeTag2.includes('已作废') && bal2 && nEq(balVal2, 0),
                '状态标签含「已作废」，保证金余额=0', `statusTag="${codeTag2}" 保证金行=${JSON.stringify(bal2)}`);

              // 打开保证金明细弹窗
              const zrow = u.page.locator('.balanceTable .el-table__body tbody tr').filter({ hasText: '保证金' }).first();
              await zrow.locator('button:has-text("账户明细")').first().click();
              const readDlg = async () => u.page.evaluate(() => {
                const dlgs = [...document.querySelectorAll('.el-dialog')].filter((d) => d.offsetParent && (d.innerText || '').includes('合同账户保证金明细'));
                if (!dlgs.length) return null;
                const d = dlgs[0];
                const hdr = [...d.querySelectorAll('.el-table__header th')].map((x) => (x.innerText || '').trim());
                const rows = [...d.querySelectorAll('.el-table__body tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.innerText || '').trim()));
                return { hdr, rows };
              });
              let dlg = null;
              for (let i = 0; i < 20; i++) {
                dlg = await readDlg();
                if (dlg && dlg.rows.length > 0) break;
                await u.sleep(500);
              }
              await u.shot('UI-CT-001-deposit-dialog.png', R.OUT);
              const iType = dlg ? dlg.hdr.findIndex((h) => h.includes('收支类型')) : -1;
              const iAmt = dlg ? dlg.hdr.findIndex((h) => h === '金额' || h.includes('金额') && !h.includes('变更')) : -1;
              const iAfter = dlg ? dlg.hdr.findIndex((h) => h.includes('变更后')) : -1;
              // 收支类型列可能渲染为字典标签「划出」或原始值 4（income_type=4 划出）
              const isOutType = (v) => { const t = String(v || '').trim(); return t === '4' || t.includes('划出'); };
              const outRow = dlg ? dlg.rows.find((row) => iType >= 0 && isOutType(row[iType])) : null;
              const outAmt = outRow && iAmt >= 0 ? Number(String(outRow[iAmt] || '').replace(/,/g, '')) : NaN;
              const outAfter = outRow && iAfter >= 0 ? Number(String(outRow[iAfter] || '').replace(/,/g, '')) : NaN;
              R.saveResp('UI-CT-001-dialog.json', { json: { dlg: dlg || null, idx: { iType, iAmt, iAfter }, outRow, expectNet: s.net } });
              R.assert('UI-CT-001-5 ★保证金明细弹窗可见新增「划出」记录（收支类型=4/划出，金额=净额、变更后金额=0）',
                !!dlg && !!outRow && nEq(outAmt, s.net) && nEq(outAfter, 0),
                `存在收支类型=划出(4) 金额=${f2(s.net)} 变更后金额=0`,
                dlg ? `hdr=${JSON.stringify(dlg.hdr)} outRow=${JSON.stringify(outRow)} rows=${dlg.rows.length}` : '弹窗未出现');
              const reqPaths = apiReqs.map((x) => x.url).join(' ');
              const keyReqs = /getDetailById/.test(reqPaths) && /contractAccount\/getByContractId/.test(reqPaths) && /contractDeposit\/query/.test(reqPaths);
              fs.writeFileSync(`${R.OUT}/UI-CT-001-network.json`, JSON.stringify(apiReqs, null, 2));
              R.assert('UI-CT-001-6 页面真实交互网络留痕齐全（详情/合同账户/保证金明细接口）且无 JS/网络错误',
                keyReqs && u.netErrors.length === 0,
                '请求含 getDetailById + contractAccount/getByContractId + contractDeposit/query；无网络/JS 错误',
                `keyReqs=${keyReqs} reqs=${apiReqs.length} netErrors=${JSON.stringify(u.netErrors.slice(0, 5))} paths=${[...new Set(apiReqs.map((x) => x.url.split('/').pop()))].join(',')}`);
            }
          }
          u.page.off('request', onReq);
        }
      } catch (e) {
        R.log('  [ui] 执行异常: ' + String(e && e.stack || e));
        R.assert('UI-CT-001 执行未抛异常', false, 'UI 用例顺利执行', String(e && e.message || e).slice(0, 300));
      } finally {
        if (u) await u.close();
      }
    }
  }
});
