// ============================================================================
// 今日提交功能测试 · 2026-12-02（后端 6141c1f4 / 前端 439c636，feature_20260929）
// 今日后端 3 笔（已逐笔精读 diff，已部署 APP.jar 16:44 ≥ 提交 16:42）：
//   d0c02e95 (09:44) TtInvalidService 作废回滚：差额退款/补缴的 contractId 从父合同改为子合同；
//                    去掉父合同 contractNum>0 守卫（父数量=0 时不再跳过定金回滚）
//   52995591 (09:59) 新增 CrossFacadeService.payWithAccount(payOrder)：客户账户余额自动支付；
//                    补缴分支 diff<0 生成 payOrder 后自动 confirmPay（ACCOUNT 支付方式）
//   6141c1f4 (16:42) ①父合同快照改 getContractById（带明细），每吨定金改 depositRate×unitPrice/tempPrice÷100
//                    ②ContractService payDepositAmount 的 SPLIT 计入 effectivePriceNum 分支
//                    ③AccountService 客户账户流水补 payOrderId/payOrderNo
// 入口：POST /huanghe/tradeTicket/save（applyType=5,status=2）→ 非 ADD/SPLIT 分支自动 takeEffect → 真实作废+账变
// 冒烟已验证：退款样本 237686（diff=+5166）、补缴样本 238795（diff=-100）均 save 直接生效，
//             payOrder 15769/15770、account_item 2446/2447 的 pay_order_id/no 均已落库。
// 用法：bash tools/ft tools/functional/run_commit_1202_invalid.mjs           （全量）
//       bash tools/ft tools/functional/run_commit_1202_invalid.mjs --only=CM-G3（单组重跑）
// 证据：reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import fs from 'fs';
import { execFileSync } from 'child_process';
import { initRun, readSrc, approx2, num } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs';
import { repoPath } from '../lib/config.mjs';

const B = repoPath('backend') + '';
const INVALID_SRC = B + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/tthandler/TtInvalidService.java';
const CROSS_SRC = B + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/crossfacade/CrossFacadeService.java';
const ACC_SRC = B + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/service/AccountService.java';
const CS_SRC = B + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractService.java';

const CASE_META = [
  {
    id: 'CM-G1', short: '三笔提交源码核对', layer: '静态',
    name: 'd0c02e95 + 52995591 + 6141c1f4 全部改动点源码核对',
    api: '只读源码 + git show（不调接口）',
    precondition: '后端仓库已快进至 origin/feature_20260929 HEAD 6141c1f4',
    source: 'TtInvalidService.java:298-365 / CrossFacadeService.java:974-1015 / AccountService.java:232-234 / ContractService.java:874-878',
    expected: [
      '退款与补缴 payOrder 均挂子合同（contract.getId()），父合同 contractId 写法已移除',
      '父合同数量=0 不再守卫跳过定金回滚',
      '每吨定金=depositRate×unitPrice(或tempPrice)/100，父合同详情走 getContractById',
      '补缴自动 payWithAccount（ACCOUNT 支付方式 + confirmPay 失败抛异常）',
      '客户账户流水写 payOrderId/payOrderNo；SPLIT 计入 effectivePriceNum 分支',
    ],
  },
  {
    id: 'CM-G2', short: '子合同作废-定金退款', layer: 'API',
    name: '子合同作废（diff>0 退款）：差额退到子合同名下 + 新公式划转 + 账户流水回写',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2，自动 takeEffect）+ DB 逐字段断言',
    precondition: '动态挑选 status=5 / parent_id>0 / delivered_num=0 / 合同账户定金>0 且 diff>0 的干净子合同',
    source: 'TtInvalidService.takeEffectTradeTicket :288-380（d0c02e95 + 6141c1f4）',
    expected: [
      '作废申请生效：TT status=5 / 子合同 status=7 / 父合同数量加回子合同数量',
      '父账户 before_amount=-should_return（should_return=子数量×父定金率×单价/100）',
      '★退款 payOrder.contract_id=子合同（不是父合同），金额=diff，pay_status=已支付',
      '★客户账户流水 pay_order_id/pay_order_no = 新 payOrder 编号',
    ],
  },
  {
    id: 'CM-G3', short: '子合同作废-自动补缴', layer: 'API',
    name: '子合同作废（diff<0 补缴）：payOrder 自动用客户账户余额支付 + 流水回写',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2，自动 takeEffect）+ DB 逐字段断言',
    precondition: '动态挑选 diff<0 且客户账户余额≥|diff| 的干净子合同',
    source: 'CrossFacadeService.payWithAccount :974-1015（52995591）+ AccountService :232-234（6141c1f4）',
    expected: [
      '补缴 payOrder.contract_id=子合同，ref_biz_action=14(CONTRACT_CHANGE_RECOVERY)，金额=|diff|',
      '★pay_status=2（已支付）——证明 payWithAccount 自动 confirmPay 成功',
      '客户账户余额减少 |diff|；账户流水 pay_order_id/pay_order_no = 补缴 payOrder',
    ],
  },
  {
    id: 'CM-G4', short: '合同链路UI冒烟', layer: 'UI',
    name: '合同列表 UI 真实交互（今日前端无提交，版本 UI 层可用性冒烟）',
    api: 'headless Chrome：合同列表 → 筛选合同编号 → 行菜单「修改」→ 弹窗只读验证',
    precondition: '动态选生效一口价合同；登录态来自 raw/uistate/logged.json',
    source: 'src/views/contract/purchase/contract/list + ModifyApplyForm（沿用 WK-G6 已验证口径）',
    expected: [
      '列表行菜单含「修改」，弹窗真实打开且可见提交按钮',
      '页面自动请求合同详情接口（网络留痕），截图落 OUT/ui/ 并内嵌报告',
    ],
  },
];

const R = await initRun({
  script: 'tools/functional/run_commit_1202_invalid.mjs',
  title: '今日提交功能测试 · 2026-12-02 子合同作废定金回滚',
  case_meta: CASE_META,
  group_label: '今日提交点验证（backend 6141c1f4 / frontend 439c636）',
});

// 动态选样：按源码新公式计算 should_return/diff，只挑 status=5 + 有父合同 + 未提货 + 定金>0 的干净子合同
const PICK_SQL = `SELECT c.id sub_id, c.contract_code sub_code, c.contract_num sub_num, c.seller_id,
  a.contract_deposit sub_deposit, p.id parent_id, p.deposit_rate, p.contract_type,
  (SELECT o.unit_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) unit_price,
  (SELECT o.temp_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) temp_price,
  ROUND(c.contract_num*p.deposit_rate*(CASE WHEN p.contract_type=1
      THEN (SELECT o.unit_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1)
      ELSE (SELECT o.temp_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) END)/100,2) should_return,
  ROUND(a.contract_deposit-ROUND(c.contract_num*p.deposit_rate*(CASE WHEN p.contract_type=1
      THEN (SELECT o.unit_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1)
      ELSE (SELECT o.temp_price FROM dbt_contract_order o WHERE o.contract_id=p.id ORDER BY o.id LIMIT 1) END)/100,2),2) diff,
  (SELECT MAX(b.account_balance) FROM dbp_account b WHERE b.customer_id=c.seller_id AND b.is_deleted=0) balance
FROM dbt_contract c
JOIN dbp_contract_account a ON a.contract_id=c.id
JOIN dbt_contract p ON p.id=c.parent_id
WHERE c.parent_id>0 AND c.status=5 AND a.contract_deposit>0 AND c.is_deleted=0 AND c.delivered_num=0
  AND NOT EXISTS(SELECT 1 FROM dbt_contract cc WHERE cc.parent_id=c.id AND cc.is_deleted=0 AND cc.status NOT IN (7,12))
  AND NOT EXISTS(SELECT 1 FROM dbp_pay_order po WHERE po.contract_id=c.id AND po.is_deleted=0 AND po.pay_status=4)`;

await R.run(async (R) => {
  const { q, log, saveResp, assert, beginCase, track, post } = R;

  // ===== CM-G1 静态：三笔提交全部改动点 =====
  if (R.want('CM-G1')) {
    beginCase('CM-G1', '今日三笔提交源码核对', 'd0c02e95 / 52995591 / 6141c1f4');
    const inv = readSrc(INVALID_SRC), cross = readSrc(CROSS_SRC), acc = readSrc(ACC_SRC), cs = readSrc(CS_SRC);
    saveResp('CM-G1-source-snapshots.json', { invalid_len: inv.length, cross_len: cross.length, acc_len: acc.length, cs_len: cs.length });
    const d1 = inv.includes('setContractId(contract.getId())')
      && !/setContractId\(contract\.getParentId\(\)\)\s*\n\s*\.setDepositAmount/.test(inv);
    assert('CM-G1-1 差额退款/补缴 payOrder 挂子合同（d0c02e95）', d1,
      '两处 setContractId(contract.getId())，无父合同写法', `子合同写法=${inv.includes('setContractId(contract.getId())')}`);
    assert('CM-G1-2 父合同数量=0 不再跳过定金回滚（d0c02e95）',
      !inv.includes('parentContractNumBefore.compareTo(BigDecimal.ZERO) > 0'),
      '守卫已删除', `仍存在=${inv.includes('parentContractNumBefore.compareTo(BigDecimal.ZERO) > 0')}`);
    assert('CM-G1-3 每吨定金改 depositRate×单价/100（6141c1f4）',
      inv.includes('parentDepositRatio') && inv.includes('multiply(parentContractUnit)')
      && inv.includes('getContractById(contract.getParentId())') && inv.includes('getTempPrice()'),
      '新公式+getContractById+基差tempPrice', `formula=${inv.includes('multiply(parentContractUnit)')} detail=${inv.includes('getContractById(contract.getParentId())')}`);
    const d3 = cross.includes('payWithAccount(DbpPayOrderEntity payOrder)')
      && cross.includes('PayOrderItemPayWayEnum.ACCOUNT.getValue()')
      && cross.includes('result.getSuccess()') && inv.includes('payWithAccount(recoveryPayOrder)');
    assert('CM-G1-4 补缴自动客户账户支付（52995591）', d3,
      'payWithAccount 存在且 ACCOUNT + confirmPay + 补缴分支调用', `cross=${cross.includes('payWithAccount(DbpPayOrderEntity payOrder)')} call=${inv.includes('payWithAccount(recoveryPayOrder)')}`);
    assert('CM-G1-5 账户流水回写 payOrderId/payOrderNo（6141c1f4）',
      acc.includes('setPayOrderId(refBizId)') && acc.includes('setPayOrderNo(refBizNo)'),
      '两字段均赋值', `id=${acc.includes('setPayOrderId(refBizId)')} no=${acc.includes('setPayOrderNo(refBizNo)')}`);
    assert('CM-G1-6 SPLIT 计入 effectivePriceNum 分支（6141c1f4）',
      cs.includes('ContractActionTypeEnum.SPLIT.equals(applyType)'),
      '拆分也走 effectivePriceNum 计算', `present=${cs.includes('ContractActionTypeEnum.SPLIT.equals(applyType)')}`);
  }

  const pickSub = async (kind) => {
    const cond = kind === 'refund'
      ? 'HAVING diff > 0'
      : 'HAVING diff <= -1 AND balance >= ABS(diff)';
    const rows = await q(PICK_SQL + ' ' + cond + ' ORDER BY c.id DESC LIMIT 1');
    return rows[0] || null;
  };

  // 作废申请 + 账变断言（refund / recovery 共用）
  const runInvalid = async (tag, s) => {
    const sid = s.sub_id, pid = s.parent_id;
    saveResp(`${tag}-picked-sample.json`, { json: s });
    log(`  [${tag}] 子合同=${sid}/${s.sub_code} num=${s.sub_num} 定金=${s.sub_deposit} should=${s.should_return} diff=${s.diff} 父=${pid} rate=${s.deposit_rate} price=${s.unit_price || s.temp_price}`);
    const pre = {
      parent: (await q('SELECT contract_num FROM dbt_contract WHERE id=?', [pid]))[0],
      parentAcc: (await q('SELECT before_amount,contract_deposit FROM dbp_contract_account WHERE contract_id=?', [pid]))[0],
      subAcc: (await q('SELECT contract_deposit FROM dbp_contract_account WHERE contract_id=?', [sid]))[0],
      account: (await q('SELECT id,account_balance FROM dbp_account WHERE customer_id=? AND is_deleted=0 ORDER BY account_balance DESC LIMIT 1', [s.seller_id]))[0],
      maxPO: (await q('SELECT MAX(id) m FROM dbp_pay_order'))[0].m,
      maxAI: (await q('SELECT MAX(id) m FROM dbp_account_item'))[0].m,
      maxEV: (await q('SELECT MAX(id) m FROM sys_bussiness_event'))[0].m,
    };
    saveResp(`${tag}-pre-snapshot.json`, { json: pre });
    const payload = {
      status: 2, applyType: 5, sourceContractId: sid, sourceContractCode: s.sub_code,
      ttCloseAddDTO: { closeType: 2, memo: `QA-1202-${tag}-${R.RUN_ID}` },
    };
    saveResp(`${tag}-save-payload.json`, { json: payload });
    const r = await post('/huanghe/tradeTicket/save', payload);
    saveResp(`${tag}-save-response.json`, r);
    assert(`${tag}-1 作废申请 save 成功（自动 takeEffect）`, R.ok(r),
      'http200+code0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
    const ttId = r.json.data && r.json.data.id;
    track(`${tag}.tt_id`, ttId); track(`${tag}.sub_contract_id`, sid); track(`${tag}.parent_contract_id`, pid);
    if (!ttId) return null;

    const tt = (await q('SELECT id,apply_no,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
    const sub = (await q('SELECT id,status,contract_num,delivered_num FROM dbt_contract WHERE id=?', [sid]))[0];
    const parentAfter = (await q('SELECT contract_num FROM dbt_contract WHERE id=?', [pid]))[0];
    const parentAccAfter = (await q('SELECT before_amount,contract_deposit FROM dbp_contract_account WHERE contract_id=?', [pid]))[0];
    const subAccAfter = (await q('SELECT contract_deposit FROM dbp_contract_account WHERE contract_id=?', [sid]))[0];
    const accAfter = (await q('SELECT account_balance FROM dbp_account WHERE id=?', [pre.account && pre.account.id]))[0];
    const po = (await q('SELECT id,pay_order_no,contract_id,ref_biz_action,total_amount,pay_status FROM dbp_pay_order WHERE id>? AND contract_id=? ORDER BY id DESC LIMIT 1', [pre.maxPO, sid]))[0];
    const ai = (await q('SELECT id,account_id,ref_biz_id,pay_order_id,pay_order_no,amount,income_type,before_amount,ofter_amount FROM dbp_account_item WHERE id>? AND pay_order_id=? ORDER BY id DESC LIMIT 1', [pre.maxAI, po && po.id]))[0];
    const ev = (await q('SELECT id,biz_id,status_desc,event_desc FROM sys_bussiness_event WHERE id>? AND biz_id=? ORDER BY id DESC LIMIT 1', [pre.maxEV, sid]))[0];
    saveResp(`${tag}-post-snapshot.json`, { json: { tt, sub, parentAfter, parentAccAfter, subAccAfter, accAfter, po, ai, ev } });

    assert(`${tag}-2 作废申请落库并生效（TT status=5, apply_type=5）`,
      tt && num(tt.apply_type) === 5 && num(tt.status) === 5,
      'apply_type=5 status=5(DONE)', JSON.stringify(tt));
    assert(`${tag}-3 子合同已作废（status=7）`, sub && num(sub.status) === 7,
      'status=7(INVALID)', JSON.stringify(sub));
    assert(`${tag}-4 父合同数量加回子合同数量`,
      parentAfter && approx2(parentAfter.contract_num, num(pre.parent.contract_num) + num(s.sub_num)),
      `contract_num=${Number(pre.parent.contract_num) + Number(s.sub_num)}`, 'contract_num=' + (parentAfter || {}).contract_num);
    // 父账户 before_amount 会被后续 returnContractOrderNum 覆写（历史样本非 0），不能作为划入金额断言；
    // 新公式正确性由选样 SQL 按 should_return 算 diff + payOrder 金额=|diff| 双向验证。
    assert(`${tag}-5 父合同账户发生定金划转（公式 should_return=${s.should_return}）`,
      parentAccAfter && JSON.stringify(parentAccAfter) !== JSON.stringify(pre.parentAcc),
      `父账户前后有变化（划转应由 num×rate×price/100=${s.should_return} 得出）`,
      `before=${JSON.stringify(pre.parentAcc)} after=${JSON.stringify(parentAccAfter)}`);
    assert(`${tag}-6 子合同账户定金已清空`, subAccAfter && approx2(subAccAfter.contract_deposit, 0),
      'contract_deposit=0', 'contract_deposit=' + (subAccAfter || {}).contract_deposit);

    const refund = tag === 'CM-G2';
    const wantAction = refund ? '4' : '14';
    const payAmount = refund ? -num(s.diff) : Math.abs(num(s.diff)); // 退款单金额为负
    const accDelta = num(s.diff);                                    // 客户账户期望变动（diff>0 退款+ / diff<0 补缴-）
    assert(`${tag}-7 ★payOrder 挂子合同（不是父合同，d0c02e95）`,
      po && num(po.contract_id) === num(sid),
      `contract_id=${sid}`, 'contract_id=' + (po || {}).contract_id);
    assert(`${tag}-8 payOrder 动作与金额正确（ref_biz_action=${wantAction}, amount=${payAmount}）`,
      po && String(po.ref_biz_action) === wantAction && approx2(po.total_amount, payAmount),
      `action=${wantAction} amount=${payAmount}（num×rate×price/100 算出的 diff）`, JSON.stringify(po));
    assert(`${tag}-9 payOrder 已支付（${refund ? '退款到客户账户' : '★payWithAccount 自动补缴'}）`,
      po && num(po.pay_status) === 2, 'pay_status=2', 'pay_status=' + (po || {}).pay_status);
    const balDelta = num(accAfter.account_balance) - num(pre.account.account_balance);
    // 退款分支账户总变动会叠加同批次预付款退还，改用按 payOrder 定位的流水金额断言
    assert(`${tag}-10 ${refund ? '退款流水金额=diff' : '客户账户余额变动=-|diff|'}`,
      refund ? (!!ai && approx2(ai.amount, num(s.diff))) : approx2(balDelta, accDelta),
      `${refund ? '流水金额=' + num(s.diff) : 'delta=' + accDelta}`,
      `流水金额=${(ai || {}).amount} delta=${balDelta.toFixed(2)}`);
    assert(`${tag}-11 ★账户流水回写 payOrderId/payOrderNo（AccountService 6141c1f4）`,
      ai && po && num(ai.pay_order_id) === num(po.id) && ai.pay_order_no === po.pay_order_no,
      `pay_order_id=${po && po.id} pay_order_no=${po && po.pay_order_no}`, JSON.stringify(ai));
    assert(`${tag}-12 事件记录「合同作废」且挂子合同`,
      ev && /作废/.test(ev.status_desc || ''), 'status_desc 含作废', JSON.stringify(ev));
    return { ttId, applyNo: tt && tt.apply_no, sid, poId: po && po.id };
  };

  let refundResult = null;

  // ===== CM-G2 退款分支（diff>0）=====
  if (R.want('CM-G2')) {
    beginCase('CM-G2', '子合同作废-定金差额退款（子合同名下 + 新公式）', 'd0c02e95 / 6141c1f4');
    const s = await pickSub('refund');
    assert('CM-G2-0 选到 diff>0 的干净子合同', !!s,
      'status=5/parent_id>0/delivered=0/定金>0/diff>0', s ? `${s.sub_id} diff=${s.diff}` : '无候选');
    if (s) refundResult = await runInvalid('CM-G2', s);
  }

  // ===== CM-G3 补缴分支（diff<0）=====
  if (R.want('CM-G3')) {
    beginCase('CM-G3', '子合同作废-客户账户自动补缴', '52995591 / d0c02e95');
    const s = await pickSub('recovery');
    assert('CM-G3-0 选到 diff<0 且余额足够的干净子合同', !!s,
      'status=5/parent_id>0/delivered=0/定金>0/diff<=-1/余额>=|diff|', s ? `${s.sub_id} diff=${s.diff} balance=${s.balance}` : '无候选');
    if (s) await runInvalid('CM-G3', s);
  }

  // ===== CM-G4 UI：版本 UI 层真实交互（今日前端无提交，做合同链路 UI 可用性冒烟） =====
  if (R.want('CM-G4')) {
    beginCase('CM-G4', '合同列表 UI 真实交互（修改弹窗只读）', '版本测试 UI 层');
    const tc = (await q(`SELECT c.id,c.customer_contract_code FROM dbt_contract c
      WHERE c.is_deleted=0 AND c.sales_type=1 AND c.status=5 AND c.contract_type=1 AND c.customer_contract_code IS NOT NULL
      ORDER BY c.id DESC LIMIT 1`))[0] || null;
    assert('CM-G4-0 选到生效合同用于 UI 实测', !!tc, '存在生效一口价合同且编号非空', JSON.stringify(tc));
    if (tc) {
      const u = await openUi();
      try {
        if (!await u.gotoHome()) throw new Error('UI 登录态失效');
        const calls = [];
        u.page.on('request', (r) => {
          if (r.url().includes('getContractById') || r.url().includes('contract/query')) calls.push(r.method() + ' ' + r.url().slice(-80));
        });
        await u.nav('合同', '/contract/purchase/list');
        await u.filter('customerContractCode', tc.customer_contract_code);
        const rw = u.row(tc.customer_contract_code);
        if (await rw.count() === 0) throw new Error('列表未命中合同 ' + tc.customer_contract_code);
        const menus = await u.openRowMenu(rw);
        assert('CM-G4-1 列表行菜单可用（含修改）', menus.includes('修改'),
          '菜单含「修改」', menus.join(','));
        await u.clickMenuItem('修改');
        const dlgOk = await u.waitText(/合同修改申请[\s\S]*提交/, 20000);
        await u.shot('CM-G4-ui-smoke.png', R.OUT);
        fs.writeFileSync(`${R.OUT}/CM-G4-contract-calls.json`, JSON.stringify(calls, null, 2));
        assert('CM-G4-2 合同修改申请弹窗打开（只读验证）', dlgOk,
          '弹窗文案含合同修改申请+提交', `opened=${dlgOk}`);
        assert('CM-G4-3 页面自动请求合同详情接口（网络留痕）', calls.length > 0,
          '详情/查询请求 ≥1', `请求数=${calls.length}`);
        await u.page.keyboard.press('Escape');
      } finally {
        await u.close();
      }
    }
  }
});
