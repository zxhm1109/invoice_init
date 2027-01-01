// ============================================================================
// 提交点复测 · 后端 d5125ca3 + 7bfc8661（2026-12-17 晚，HEAD 7bfc8661）
//   - DbpContractDepositDao.queryContractDepositList：查询新增 ref_biz_id/ref_biz_no 等值过滤
//   - CrossFacadeService.calcParentChildDepositBalance：refBizId 由父合同ID 改为父账户ID
//   → 目标：客户补缴不再计入父子往来净额（仅父子往来划入/划出进入净额）
// 未改动：TtInvalidService Step3a-3c
//   - Step3a 应退原合同=父子往来净额【全额】（不设 min(净额,余额) 上限）
//   - Step3b 净额>0 直接划父；Step3c diff=子账户定金−净额：
//       diff>0（客户补缴多于父子往来）→ action=4 退客户；
//       diff<0（拆分时多退客户，余额不足净额）→ action=14 补缴，客户把多退部分补回，
//       使父子往来全额退回原合同（用户 2026-12-18 确认此为正确口径，样本 237155）
// 入口：POST /huanghe/tradeTicket/save {status:2, applyType:5, sourceContractId, sourceContractCode,
//       ttCloseAddDTO:{closeType:2, memo}}（非 ADD/SPLIT 自动 takeEffect）
// 用例：RQ-20261218-001 1-plan/cases：RT-UT-001 / RT-API-001 ~ 005
// 用法：bash tools/ft tools/functional/run_commit_20261218_deposit_retest.mjs [--only=RT-API-001]
// 证据：reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import fs from 'fs';
import { execFileSync } from 'child_process';
import { initRun } from './ftlib.mjs';
import { repoPath } from '../lib/config.mjs';

const BE = repoPath('backend');
const P_INVALID = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/tthandler/TtInvalidService.java';
const P_CROSS = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/crossfacade/CrossFacadeService.java';
const P_DAO = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/dao/DbpContractDepositDao.java';

const CASE_META = [
  { id: 'RT-UT-001', short: '父子往来净额查询源码核对', layer: '静态',
    name: '父子往来净额查询已按父合同账户关联方过滤（源码；退原合同按净额全额、差额多退少补为正确口径）',
    api: '（纯源码静态断言 + git 对象校验）',
    precondition: '后端仓库 HEAD=7bfc8661，3 个源文件可读',
    source: 'DbpContractDepositDao#queryContractDepositList / CrossFacadeService#calcParentChildDepositBalance / TtInvalidService#takeEffectTradeTicket',
    expected: ['DAO 查询新增 ref_biz_id/ref_biz_no 等值过滤', 'CrossFacade 传 setRefBizId(parentAccount.getId()) 而非 parentContractId',
      '净额仍仅按 income_type=3/4 求和，未纳入 income_type=2 扣减',
      'Step3 按净额全额划父，diff>0 退客户/diff<0 补缴（拆分多退客户部分作废时收回，为正确口径）'] },
  { id: 'RT-API-001', short: '客户补缴退客户', layer: 'API',
    name: '客户补缴入账的子合同作废：补缴部分退客户账户而非原合同',
    api: 'POST /huanghe/tradeTicket/save（applyType=5,status=2）+ DB 对账',
    precondition: 'SQL 动态选：父账户关联划入=0、支付单补缴入账>0、无未作废子合同/支付中账单/已作废关联合同',
    source: 'd5125ca3+7bfc8661 净额过滤；TtInvalidService Step3c diff>0 分支',
    expected: ['父子往来净额=0，父合同账户无新增划入', '生成 action=4 退款单且金额=作废前子账户定金，pay_status=2',
      '客户账户入账=退款金额且回写 pay_order_id/no', '无 action=14 补缴单，子账户定金归零'] },
  { id: 'RT-API-002', short: '净额大于定金时多退少补', layer: 'API',
    name: '父子净额大于子账户定金（拆分时多退客户）时，作废按净额全额退原合同并从客户收回差额',
    api: 'POST /huanghe/tradeTicket/save + DB 对账',
    precondition: 'SQL 动态选：父账户关联划入>子账户定金>0、无未作废子合同/支付中账单/已作废关联合同',
    source: 'TtInvalidService Step3a-3c（本次未改动）；用户 2026-12-18 口径确认',
    expected: ['父合同账户保证金增量=父子往来净额（全额）', '子账户划出净额后为负、由 action=14 补缴单补平，金额=净额−子账户定金',
      '客户账户余额减少=净额−子账户定金（把拆分时多退的部分补回）'] },
  { id: 'RT-API-003', short: '变更已退客户收回差额', layer: 'API',
    name: '变更时已退客户的子合同作废：按净额全额退原合同、客户补回已退金额',
    api: 'POST /huanghe/tradeTicket/save + DB 对账',
    precondition: 'SQL 动态选：父账户关联划入>余额且存在 income_type=2 变更退客户明细的干净子合同',
    source: 'CrossFacadeService 净额口径仅 income_type=3/4；用户口径§1',
    expected: ['父账户增量=父子往来净额（全额）', '客户账户减少=净额−余额（收回历史已退客户金额），生成 action=14 补缴单'] },
  { id: 'RT-API-004', short: '无父合同全退客户', layer: 'API',
    name: '非子合同作废时定金全额退回客户账户（回归保护）',
    api: 'POST /huanghe/tradeTicket/save + DB 对账',
    precondition: 'SQL 动态选无父合同、定金>0、预付款=0、可作废',
    source: 'TtInvalidService Step4 contractAccountRefund（未改动）',
    expected: ['合同 status=7 且账户定金归零', '客户余额增量=作废前定金，无 action=4/14 新单'] },
  { id: 'RT-API-005', short: '零定金跳过', layer: 'API',
    name: '零定金子合同作废不产生定金划转或收付单（回归保护）',
    api: 'POST /huanghe/tradeTicket/save + DB 对账',
    precondition: 'SQL 动态选定金=0、预付款=0、有父合同、可作废',
    source: 'TtInvalidService Step3 守卫 subDeposit>0（未改动）',
    expected: ['子合同 status=7 且父合同数量加回', '父子账户无新增明细、无 action=4/14 新单、客户余额不变'] },
];

const R = await initRun({
  script: 'tools/functional/run_commit_20261218_deposit_retest.mjs',
  title: '12-17 晚提交复测：父子往来过滤与定金上限（d5125ca3+7bfc8661）',
  case_meta: CASE_META,
});

const r2 = (x) => Math.round(Number(x) * 100) / 100;
const f2 = (x) => Number(x).toFixed(2);
const nEq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
const rr = (rows) => (rows && rows[0]) || null;

const CLEAN = `
  AND NOT EXISTS(SELECT 1 FROM dbt_contract cc WHERE cc.parent_id=c.id AND cc.is_deleted=0 AND cc.status NOT IN (7,8))
  AND NOT EXISTS(SELECT 1 FROM dbp_pay_order po WHERE po.contract_id=c.id AND po.is_deleted=0 AND po.pay_status=4)
  AND NOT EXISTS(SELECT 1 FROM dbt_contract rc WHERE rc.id=c.relation_contract_id AND rc.is_deleted=0 AND rc.status IN (7,8))`;

const postInvalid = async (tag, s) => {
  const payload = {
    status: 2, applyType: 5, sourceContractId: Number(s.sub_id || s.id), sourceContractCode: s.sub_code || s.contract_code,
    ttCloseAddDTO: { closeType: 2, memo: `QA-1218-${tag}-${R.RUN_ID}` },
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

const maxIds = async () => ({
  maxDep: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_contract_deposit'))[0].m,
  maxPO: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_pay_order'))[0].m,
  maxAI: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbp_account_item'))[0].m,
  maxTT: (await R.q('SELECT COALESCE(MAX(id),0) m FROM dbt_trade_ticket'))[0].m,
});

const baseSnap = async (s) => {
  const sid = Number(s.sub_id || s.id), pid = Number(s.parent_id);
  return {
    sid, pid,
    parent: pid ? rr(await R.q('SELECT id,contract_num,status FROM dbt_contract WHERE id=?', [pid])) : null,
    parentAcc: pid ? rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [pid])) : null,
    subAcc: rr(await R.q('SELECT id,contract_deposit,contract_prepayment,account_id FROM dbp_contract_account WHERE contract_id=?', [sid])),
    account: rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [s.account_id])),
    ...(await maxIds()),
  };
};

const afterSnap = async (pre) => {
  const sid = pre.sid;
  return {
    sub: rr(await R.q('SELECT id,status FROM dbt_contract WHERE id=?', [sid])),
    parentAfter: pre.pid ? rr(await R.q('SELECT id,contract_num FROM dbt_contract WHERE id=?', [pre.pid])) : null,
    parentAccAfter: pre.pid ? rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [pre.pid])) : null,
    subAccAfter: rr(await R.q('SELECT id,contract_deposit,contract_prepayment FROM dbp_contract_account WHERE contract_id=?', [sid])),
    acctAfter: rr(await R.q('SELECT id,account_balance FROM dbp_account WHERE id=?', [pre.account && pre.account.id])),
    newDeps: await R.q('SELECT id,contract_account_id,ref_biz_type,ref_biz_id,ref_biz_no,amount,income_type,before_amount,ofter_amount FROM dbp_contract_deposit WHERE id>? ORDER BY id', [pre.maxDep]),
    newPOs: await R.q('SELECT id,pay_order_no,contract_id,ref_biz_action,total_amount,pay_status FROM dbp_pay_order WHERE id>? AND contract_id=? ORDER BY id', [pre.maxPO, sid]),
    newAIs: await R.q('SELECT id,account_id,ref_biz_type,ref_biz_id,pay_order_id,pay_order_no,amount,income_type FROM dbp_account_item WHERE id>? ORDER BY id', [pre.maxAI]),
  };
};

const calcNet = async (s) => {
  const row = rr(await R.q(`
    SELECT COALESCE(SUM(CASE WHEN d.income_type=3 THEN d.amount WHEN d.income_type=4 THEN -d.amount ELSE 0 END),0) net
    FROM dbp_contract_deposit d
    WHERE d.contract_account_id=? AND d.is_deleted=0 AND d.ref_biz_id=? AND d.ref_biz_no=?`,
    [s.acc_id, s.parent_acc_id, s.parent_acc_no]));
  return r2(row.net);
};

await R.run(async () => {
  // RT-UT-001 源码静态断言
  if (R.want('RT-UT-001')) {
    R.beginCase('RT-UT-001', '父子往来净额查询已按父合同账户关联方过滤，且无剩余定金上限约束（源码）', '7bfc8661');
    const git = (...a) => { try { return execFileSync('git', ['-C', BE, ...a], { encoding: 'utf8' }).trim(); } catch { return ''; } };
    const isAnc = (sha) => { try { execFileSync('git', ['-C', BE, 'merge-base', '--is-ancestor', sha, 'HEAD']); return true; } catch { return false; } };
    const head = git('rev-parse', '--short=8', 'HEAD');
    const c1 = git('cat-file', '-t', 'd5125ca3'), c2 = git('cat-file', '-t', '7bfc8661');
    const anc = isAnc('7bfc8661');
    const src = { invalid: R.readSrc(P_INVALID), cross: R.readSrc(P_CROSS), dao: R.readSrc(P_DAO) };
    R.saveResp('RT-UT-001-source.json', { json: { head, c1, c2, anc, lens: Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.length])) } });
    R.log(`  [setup S1 probe] backend HEAD=${head} 7bfc8661=${c2} 祖先=${anc}`);
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:/])\/\/[^\n]*/g, '$1');
    const extract = (s, sig) => {
      const i = s.indexOf(sig); if (i < 0) return '';
      const b = s.indexOf('{', i); if (b < 0) return '';
      let d = 0;
      for (let j = b; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}') { d--; if (d === 0) return s.slice(i, j + 1); } }
      return '';
    };
    const sInvalid = strip(src.invalid), sCross = strip(src.cross), sDao = strip(src.dao);
    const invalidBody = extract(sInvalid, 'public DbtTradeTicketEntity takeEffectTradeTicket(');
    const calcBody = extract(sCross, 'public BigDecimal calcParentChildDepositBalance(');
    const daoBody = extract(sDao, 'public List<DbpContractDepositEntity> queryContractDepositList(');
    R.assert('RT-UT-001-1 前置：两笔提交均为 commit 且 HEAD=7bfc8661，3 个源文件可读',
      c1 === 'commit' && c2 === 'commit' && anc && head === '7bfc8661' && Object.values(src).every((v) => v.length > 0),
      'd5125ca3=commit 7bfc8661=commit HEAD=7bfc8661 祖先；3 文件可读',
      `c1=${c1} c2=${c2} head=${head} anc=${anc}`);
    const daoFilter = (daoBody.match(/getRefBizId\(\)/g) || []).length >= 2 && (daoBody.match(/getRefBizNo\(\)/g) || []).length >= 2;
    R.assert('RT-UT-001-2 ★DAO queryContractDepositList 新增 ref_biz_id/ref_biz_no 等值过滤（含判空）',
      daoFilter, '查询条件含 eq(RefBizId) 与 eq(RefBizNo) 且判空', `daoBody=${daoBody.length}B 匹配=${daoFilter}`);
    const refOwner = /setRefBizId\(\s*parentAccount\.getId\(\)\s*\)/.test(calcBody)
      && !/setRefBizId\(\s*parentContractId\s*\)/.test(calcBody)
      && /setRefBizNo\(\s*parentAccount\.getContractAccountNo\(\)\s*\)/.test(calcBody);
    R.assert('RT-UT-001-3 ★净额查询关联方传父账户ID（非父合同ID）且传父账户编码',
      refOwner, 'setRefBizId(parentAccount.getId()) + setRefBizNo(parentAccount.getContractAccountNo())', `匹配=${refOwner} calcBody=${calcBody.length}B`);
    const netOnly34 = /getIncomeType\(\)\s*==\s*3/.test(calcBody) && /getIncomeType\(\)\s*==\s*4/.test(calcBody)
      && /positive\.subtract\(\s*negative\s*\)/.test(calcBody) && !/getIncomeType\(\)\s*==\s*2/.test(calcBody);
    R.assert('RT-UT-001-4 净额仍仅 income_type=3/4 求和（未纳入变更退客户的 income_type=2 扣减）',
      netOnly34, '仅 3/4 合计且 positive.subtract(negative)', `匹配=${netOnly34}`);
    // 用户 2026-12-18 口径：应退原合同=父子往来净额全额（不设 min(净额,余额) 上限）；
    // 子账户余额不足部分由客户补回（diff<0 → action=14），符合"多退少补"闭环。
    const capOk = /Math\.min\s*\(|\.min\s*\(/i.test(invalidBody);
    R.assert('RT-UT-001-5 ★作废 Step3 按父子往来净额全额划父，未设 min(净额,余额) 上限（符合用户口径）',
      !capOk && /contractAccountTransfer\(\s*contract\.getId\(\),\s*contract\.getParentId\(\),\s*shouldReturnDeposit/.test(invalidBody),
      '无 min(净额,余额) 上限；净额>0 直接划父；差额由 Step3c 多退少补', `capFound=${capOk} invalidBody=${invalidBody.length}B`);
  }

  // RT-API-001 客户补缴入账 → 应退客户
  if (R.want('RT-API-001')) {
    R.beginCase('RT-API-001', '客户补缴入账的子合同作废：补缴部分退客户账户而非原合同', 'd5125ca3+7bfc8661');
    const cands = await R.q(`
      SELECT c.id sub_id, c.contract_code sub_code, c.contract_num sub_num,
        a.id acc_id, a.contract_account_no acc_no, a.account_id, a.contract_deposit dep, a.contract_prepayment prepay,
        pa.id parent_acc_id, pa.contract_account_no parent_acc_no, p.id parent_id,
        (SELECT COALESCE(SUM(d.amount),0) FROM dbp_contract_deposit d
          WHERE d.contract_account_id=a.id AND d.is_deleted=0 AND d.income_type=3 AND d.ref_biz_id=pa.id AND d.ref_biz_no=pa.contract_account_no) pin,
        (SELECT COALESCE(SUM(d.amount),0) FROM dbp_contract_deposit d
          WHERE d.contract_account_id=a.id AND d.is_deleted=0 AND d.income_type=3
            AND d.ref_biz_id IN (SELECT po.id FROM dbp_pay_order po WHERE po.ref_biz_action=14 AND po.pay_status=2)) payin
      FROM dbt_contract c
      JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      JOIN dbt_contract p ON p.id=c.parent_id AND p.is_deleted=0
      JOIN dbp_contract_account pa ON pa.contract_id=p.id AND pa.is_deleted=0
      WHERE c.parent_id>0 AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0 AND a.contract_deposit>0
        ${CLEAN}
      ORDER BY c.id DESC`);
    const s = cands.find((x) => r2(x.pin) === 0 && r2(x.payin) > 0) || null;
    R.log(`  [setup S1 select] 可作废子合同=${cands.length}；补缴且无父划入候选=${cands.filter((x) => r2(x.pin) === 0 && r2(x.payin) > 0).length}`);
    if (!s) {
      R.assert('RT-API-001-0 前置选样：存在客户补缴入账且无父子划入的可作废子合同', false, '至少 1 条', '0 条', { blocked: true });
    } else {
      R.saveResp('RT-API-001-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 5) } });
      const pre = await baseSnap(s); const net = await calcNet(s); pre.net = net;
      R.saveResp('RT-API-001-pre-snapshot.json', { json: { sample: s, pre } });
      R.log(`  [sample] 子合同=${s.sub_id}/${s.sub_code} 定金=${f2(s.dep)} 补缴=${f2(s.payin)} 修复口径净额=${f2(net)} 父账户=${s.parent_acc_id}`);
      const r = await postInvalid('RT-API-001', s); const ok = R.ok(r);
      R.assert('RT-API-001-1 作废申请 save 成功', ok, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (ok) {
        const post = await afterSnap(pre); post.tt = await findTT(r, pre, pre.sid);
        R.saveResp('RT-API-001-post-snapshot.json', { json: post });
        R.track('RT-API-001.tt_id', post.tt && post.tt.id); R.track('RT-API-001.sub_contract_id', pre.sid);
        R.assert('RT-API-001-2 作废生效（apply_type=5/status=5）且子合同 status=7',
          post.tt && Number(post.tt.apply_type) === 5 && Number(post.tt.status) === 5 && post.sub && Number(post.sub.status) === 7,
          'apply_type=5 status=5；sub.status=7', JSON.stringify({ tt: post.tt, sub: post.sub }));
        const parentDelta = pre.parentAcc && post.parentAccAfter ? r2(Number(post.parentAccAfter.contract_deposit) - Number(pre.parentAcc.contract_deposit)) : NaN;
        R.assert('RT-API-001-3 ★父子往来净额=0，父合同账户无新增划入',
          nEq(net, 0) && nEq(parentDelta, 0), 'net=0；父账户 delta=0', `net=${f2(net)} delta=${f2(parentDelta)}`);
        const expectRefund = r2(s.dep);
        const po = post.newPOs.find((p) => Number(p.ref_biz_action) === 4);
        // 退款单金额按系统口径记为负数（-定金），与上轮 API-CT-003 断言一致
        R.assert('RT-API-001-4 ★生成 action=4 退款单，金额=-作废前子账户定金，pay_status=2',
          po && nEq(po.total_amount, -expectRefund) && Number(po.pay_status) === 2,
          `action=4 amount=${f2(-expectRefund)} pay_status=2`, JSON.stringify(po || null));
        const ai = po ? post.newAIs.find((a) => Number(a.pay_order_id) === Number(po.id)) : null;
        R.assert('RT-API-001-5 ★客户账户入账流水=退款金额且回写 pay_order_id/no',
          ai && nEq(ai.amount, expectRefund) && ai.pay_order_no === po.pay_order_no,
          `amount=${f2(expectRefund)} pay_order_id=${po && po.id}`, JSON.stringify(ai || null));
        const delta2 = post.acctAfter && pre.account ? r2(Number(post.acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
        R.assert('RT-API-001-6 客户账户余额增加=退款金额+预付款退回',
          nEq(delta2, r2(expectRefund + Number(s.prepay || 0))), `delta=${f2(expectRefund + Number(s.prepay || 0))}`, `delta=${f2(delta2)}`);
        const recov = post.newPOs.filter((p) => Number(p.ref_biz_action) === 14);
        R.assert('RT-API-001-7 无 action=14 补缴单且子账户定金归零',
          recov.length === 0 && post.subAccAfter && nEq(post.subAccAfter.contract_deposit, 0),
          'action=14 单数=0；子账户定金=0', `recov=${recov.length} sub.deposit=${post.subAccAfter && post.subAccAfter.contract_deposit}`);
      }
    }
  }

  // RT-API-002 / 003 净额>剩余定金（D-02 判别）
  const overPool = async () => {
    const rows = await R.q(`
      SELECT c.id sub_id, c.contract_code sub_code, c.contract_num sub_num,
        a.id acc_id, a.contract_account_no acc_no, a.account_id, a.contract_deposit dep, a.contract_prepayment prepay,
        pa.id parent_acc_id, pa.contract_account_no parent_acc_no, p.id parent_id,
        (SELECT COALESCE(SUM(CASE WHEN d.income_type=3 THEN d.amount WHEN d.income_type=4 THEN -d.amount ELSE 0 END),0)
          FROM dbp_contract_deposit d
          WHERE d.contract_account_id=a.id AND d.is_deleted=0 AND d.ref_biz_id=pa.id AND d.ref_biz_no=pa.contract_account_no) net,
        (SELECT COALESCE(SUM(d.amount),0) FROM dbp_contract_deposit d
          WHERE d.contract_account_id=a.id AND d.is_deleted=0 AND d.income_type=2 AND d.ref_biz_type=8) refunded
      FROM dbt_contract c
      JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      JOIN dbt_contract p ON p.id=c.parent_id AND p.is_deleted=0
      JOIN dbp_contract_account pa ON pa.contract_id=p.id AND pa.is_deleted=0
      WHERE c.parent_id>0 AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0 AND a.contract_deposit>0
        ${CLEAN}
      ORDER BY c.id DESC`);
    return rows.map((x) => ({ ...x, net: r2(x.net), dep: r2(x.dep), refunded: r2(x.refunded) }));
  };
  const USED = new Set();
  const runOver = async (tag, title, wantRefunded) => {
    R.beginCase(tag, title, 'd5125ca3+7bfc8661');
    const rows = await overPool();
    const s = rows.find((x) => x.net > x.dep + 0.01 && !USED.has(x.sub_id) && (wantRefunded ? x.refunded > 0 : true)) || null;
    R.log(`  [setup S1 select] 净额>余额候选=${rows.filter((x) => x.net > x.dep + 0.01).length}，含变更退客户=${rows.filter((x) => x.net > x.dep + 0.01 && x.refunded > 0).length}`);
    if (!s) {
      R.assert(`${tag}-0 前置选样：存在净额>剩余定金的可作废子合同`, false, '至少 1 条', '0 条', { blocked: true });
      return;
    }
    USED.add(s.sub_id);
    R.saveResp(`${tag}-picked-sample.json`, { json: { sample: s, candidates: rows.filter((x) => x.net > x.dep + 0.01).slice(0, 8) } });
    const pre = await baseSnap(s); pre.net = await calcNet(s);
    R.saveResp(`${tag}-pre-snapshot.json`, { json: { sample: s, pre } });
    R.log(`  [sample] 子合同=${s.sub_id}/${s.sub_code} 余额=${f2(s.dep)} 净额=${f2(pre.net)} 变更已退客户=${f2(s.refunded)}`);
    const r = await postInvalid(tag, s); const ok = R.ok(r);
    R.assert(`${tag}-1 作废申请 save 成功`, ok, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
    if (!ok) return;
    const post = await afterSnap(pre); post.tt = await findTT(r, pre, pre.sid);
    R.saveResp(`${tag}-post-snapshot.json`, { json: post });
    R.track(`${tag}.tt_id`, post.tt && post.tt.id);
    R.assert(`${tag}-2 作废生效且子合同 status=7`,
      post.tt && Number(post.tt.apply_type) === 5 && Number(post.tt.status) === 5 && post.sub && Number(post.sub.status) === 7,
      'apply_type=5 status=5；sub.status=7', JSON.stringify({ tt: post.tt, sub: post.sub }));
    const parentDelta = pre.parentAcc && post.parentAccAfter ? r2(Number(post.parentAccAfter.contract_deposit) - Number(pre.parentAcc.contract_deposit)) : NaN;
    // 用户 2026-12-18 口径：应退原合同=父子往来净额全额；子账户余额不足部分由客户补回，
    // 使父合同拿回当初划出的全额（用户例子：父划 4000→子只需 3940→多退客户 60→作废客户补回 60、退父 4000）。
    const expectToParent = pre.net;
    R.assert(`${tag}-3 ★父合同账户保证金增量=父子往来净额全额（=${f2(expectToParent)}）`,
      nEq(parentDelta, expectToParent), `delta=${f2(expectToParent)}（净额=${f2(pre.net)}，余额=${f2(s.dep)}，不设上限）`, `delta=${f2(parentDelta)}`);
    // 余额不足净额时，客户补回差额（净额−余额）；action=14 金额应等于该差额
    const expectRecovery = r2(Math.max(0, pre.net - s.dep));
    const recov = post.newPOs.filter((p) => Number(p.ref_biz_action) === 14);
    if (expectRecovery > 0.01) {
      R.assert(`${tag}-4 ★净额>余额：生成 action=14 补缴单，金额=净额−余额（=${f2(expectRecovery)}），客户补回拆分时多退部分`,
        recov.length === 1 && nEq(recov[0].total_amount, expectRecovery),
        `action14=1 且 amount=${f2(expectRecovery)}`, `action14=${recov.length} amount=${recov[0] && recov[0].total_amount} PO=${JSON.stringify(post.newPOs)}`);
    } else {
      R.assert(`${tag}-4 净额≤余额：无 action=14 补缴单`,
        recov.length === 0, 'action=14 单数=0', `action14=${recov.length} PO=${JSON.stringify(post.newPOs)}`);
    }
    const balDelta = post.acctAfter && pre.account ? r2(Number(post.acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
    const expectBalDelta = -expectRecovery;
    R.assert(`${tag}-5 ★客户余额变动=−(净额−余额)=${f2(expectBalDelta)}（收回拆分/变更时多退客户的部分）`,
      nEq(balDelta, expectBalDelta), `delta=${f2(expectBalDelta)}（净额=${f2(pre.net)}，余额=${f2(s.dep)}${wantRefunded ? `，历史已退=${f2(s.refunded)}` : ''}）`, `delta=${f2(balDelta)}`);
    R.log(`  [observe] 净额=${f2(pre.net)} 子账户定金=${f2(s.dep)} 父账户增量=${f2(parentDelta)} 应补回差额=${f2(expectRecovery)} 新收付单=${JSON.stringify(post.newPOs.map((p) => ({ id: p.id, action: p.ref_biz_action, amt: p.total_amount })))} 客户余额delta=${f2(balDelta)}`);
  };
  if (R.want('RT-API-002')) await runOver('RT-API-002', '父子净额大于子账户定金（拆分多退客户）时，按净额全额退原合同并从客户收回差额', false);
  if (R.want('RT-API-003')) await runOver('RT-API-003', '变更时已退客户的子合同作废：按净额全额退原合同、客户补回历史已退金额', true);

  // RT-API-004 无父合同全退（回归）
  if (R.want('RT-API-004')) {
    R.beginCase('RT-API-004', '非子合同作废时定金全额退回客户账户（回归保护）', 'd5125ca3+7bfc8661');
    const cands = await R.q(`
      SELECT c.id sub_id, c.contract_code sub_code, c.seller_id,
        a.id acc_id, a.account_id, a.contract_deposit dep, a.contract_prepayment prepay
      FROM dbt_contract c JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      WHERE (c.parent_id=0 OR c.parent_id IS NULL) AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0
        AND a.contract_deposit>0 AND (a.contract_prepayment=0 OR a.contract_prepayment IS NULL)
        AND (a.contract_payment_type=1 OR a.contract_payment_type IS NULL)
        ${CLEAN}
      ORDER BY c.id DESC`);
    const s = cands[0] || null;
    R.log(`  [setup S1 select] 无父合同可作废候选=${cands.length}`);
    if (!s) {
      R.assert('RT-API-004-0 前置选样：无父合同账户有定金的可作废合同', false, '至少 1 条', '0 条', { blocked: true });
    } else {
      R.saveResp('RT-API-004-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 5) } });
      const pre = await baseSnap(s);
      R.saveResp('RT-API-004-pre-snapshot.json', { json: { sample: s, pre } });
      const r = await postInvalid('RT-API-004', s); const ok = R.ok(r);
      R.assert('RT-API-004-1 作废申请 save 成功', ok, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (ok) {
        const post = await afterSnap(pre); post.tt = await findTT(r, pre, pre.sid);
        R.saveResp('RT-API-004-post-snapshot.json', { json: post });
        R.track('RT-API-004.tt_id', post.tt && post.tt.id);
        R.assert('RT-API-004-2 合同 status=7 且账户定金归零',
          post.sub && Number(post.sub.status) === 7 && post.subAccAfter && nEq(post.subAccAfter.contract_deposit, 0),
          'status=7；deposit=0', `status=${post.sub && post.sub.status} deposit=${post.subAccAfter && post.subAccAfter.contract_deposit}`);
        const delta = post.acctAfter && pre.account ? r2(Number(post.acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
        R.assert('RT-API-004-3 ★客户账户余额增加=作废前定金+预付款',
          nEq(delta, r2(Number(pre.subAcc.contract_deposit) + Number(pre.subAcc.contract_prepayment || 0))),
          `delta=${f2(Number(pre.subAcc.contract_deposit) + Number(pre.subAcc.contract_prepayment || 0))}`, `delta=${f2(delta)}`);
        const pos = post.newPOs.filter((p) => [4, 14].includes(Number(p.ref_biz_action)));
        R.assert('RT-API-004-4 无新增 action=4/14 收付单', pos.length === 0, '单数=0', JSON.stringify(pos));
      }
    }
  }

  // RT-API-005 零定金子合同作废（回归）
  if (R.want('RT-API-005')) {
    R.beginCase('RT-API-005', '零定金子合同作废不产生定金划转或收付单（回归保护）', 'd5125ca3+7bfc8661');
    const cands = await R.q(`
      SELECT c.id sub_id, c.contract_code sub_code, c.contract_num sub_num,
        a.id acc_id, a.contract_account_no acc_no, a.account_id, a.contract_deposit dep, a.contract_prepayment prepay,
        p.id parent_id, pa.id parent_acc_id
      FROM dbt_contract c
      JOIN dbp_contract_account a ON a.contract_id=c.id AND a.is_deleted=0
      JOIN dbt_contract p ON p.id=c.parent_id AND p.is_deleted=0
      JOIN dbp_contract_account pa ON pa.contract_id=p.id AND pa.is_deleted=0
      WHERE c.parent_id>0 AND c.status=5 AND c.is_deleted=0 AND c.delivered_num=0
        AND (a.contract_deposit=0 OR a.contract_deposit IS NULL) AND (a.contract_prepayment=0 OR a.contract_prepayment IS NULL)
        ${CLEAN}
      ORDER BY c.id DESC`);
    const s = cands.find((x) => !USED.has(x.sub_id)) || null;
    R.log(`  [setup S1 select] 零定金子合同候选=${cands.length}`);
    if (!s) {
      R.assert('RT-API-005-0 前置选样：零定金零预付款的可作废干净子合同', false, '至少 1 条', '0 条', { blocked: true });
    } else {
      R.saveResp('RT-API-005-picked-sample.json', { json: { sample: s, candidates: cands.slice(0, 5) } });
      const pre = await baseSnap(s);
      R.saveResp('RT-API-005-pre-snapshot.json', { json: { sample: s, pre } });
      const r = await postInvalid('RT-API-005', s); const ok = R.ok(r);
      R.assert('RT-API-005-1 作废申请 save 成功', ok, 'http200+code=0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      if (ok) {
        const post = await afterSnap(pre); post.tt = await findTT(r, pre, pre.sid);
        R.saveResp('RT-API-005-post-snapshot.json', { json: post });
        R.track('RT-API-005.tt_id', post.tt && post.tt.id);
        R.assert('RT-API-005-2 作废生效且子合同 status=7、父合同数量加回',
          post.tt && Number(post.tt.apply_type) === 5 && Number(post.tt.status) === 5 && post.sub && Number(post.sub.status) === 7
          && post.parentAfter && nEq(post.parentAfter.contract_num, r2(Number(pre.parent.contract_num) + Number(s.sub_num))),
          `sub.status=7 parent.contract_num=${r2(Number(pre.parent.contract_num) + Number(s.sub_num))}`, JSON.stringify({ tt: post.tt, sub: post.sub, parent: post.parentAfter }));
        const related = post.newDeps.filter((d) => [Number(s.acc_id), Number(s.parent_acc_id)].includes(Number(d.contract_account_id)));
        R.assert('RT-API-005-3 父子账户无新增保证金明细', related.length === 0, '新增明细数=0', JSON.stringify(related));
        const pos = post.newPOs.filter((p) => [4, 14].includes(Number(p.ref_biz_action)));
        R.assert('RT-API-005-4 无新增 action=4/14 收付单', pos.length === 0, '单数=0', JSON.stringify(pos));
        const delta = post.acctAfter && pre.account ? r2(Number(post.acctAfter.account_balance) - Number(pre.account.account_balance)) : NaN;
        R.assert('RT-API-005-5 客户账户余额不变', nEq(delta, 0), 'delta=0', `delta=${f2(delta)}`);
      }
    }
  }
});
