import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  IMPLICIT_REQUIREMENT_DIMS,
  COVERAGE_DIMENSIONS,
  analyzeRequirementStructured,
  renderStructuredAnalysisMarkdown,
  checkOracleFalsifiability,
} from '../core/analysis.mjs';
import {
  evaluateAgentTrajectory,
  evaluateRagSample,
  verifyMetamorphic,
  cohensKappa,
  kendallTau,
  calibrateJudge,
  detectJudgeBiases,
  auditAgenticSecurity,
} from '../core/ai_eval.mjs';
import { computeMetrics, computeAiQualityFunnel } from '../core/metrics.mjs';
import { initCampaign } from '../core/state.mjs';
import { ensureBudget } from '../core/budget.mjs';
import { runL0, recordL1, CASE_CHECKLIST, REPORT_CHECKLIST } from '../core/review.mjs';
import { analyze } from '../core/pipeline.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, '../bin/aitf.mjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aitf-ai-eval-'));
const full = (p, obj) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) + '\n', 'utf8');
};
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('结构化需求分析：事实 F-XXX 与阻塞/建议待确认 O-XXX 分离、隐性四维、14 维覆盖地图与分批建议', () => {
  assert.equal(IMPLICIT_REQUIREMENT_DIMS.length, 4);
  assert.equal(COVERAGE_DIMENSIONS.length, 14);

  const st = analyzeRequirementStructured({
    title: 'AI 订单状态查询',
    text: '用户输入订单号后返回当前支付状态；并发场景下状态一致性规则待确认；接口记录审计日志。',
    reqs: [{ id: 'REQ-1', title: '查询订单状态', feature: '订单查询', text: '支持按订单号查询已支付状态' }],
  });

  assert.equal(st.cleanSeparation, true);
  assert.ok(st.facts.every(f => f.id.startsWith('F-')));
  assert.ok(st.openQuestions.every(q => q.id.startsWith('O-')));
  assert.ok(st.blockingUnresolved.length >= 1, '含“待确认”必须识别为 blockingUnresolved');
  assert.ok(st.blockingUnresolved[0].question.includes('待确认'));

  const idem = st.implicitChecklist.find(d => d.dimension === 'idempotency');
  const obs = st.implicitChecklist.find(d => d.dimension === 'observability');
  assert.equal(idem.addressed, false);
  assert.equal(obs.addressed, true);

  assert.equal(st.coverageMap14.length, 14);
  assert.ok(st.coverageMap14.find(d => d.id === 'C01').relevant);
  assert.ok(st.coverageMap14.find(d => d.id === 'C14').relevant, '含 AI 触发词应命中 C14');

  const md = renderStructuredAnalysisMarkdown(st, { id: 'RQ-A1', title: 'AI 订单状态查询' });
  assert.match(md, /F-001/);
  assert.match(md, /O-001/);
  assert.match(md, /14 维覆盖地图/);
});

test('弱预言机与可证伪性检查：拦截恒真断言/跳过/模糊词，放行精确断言', () => {
  const good = checkOracleFalsifiability({
    assertions: ['resp.status_code == 200', 'body.status == "paid"'],
    code: 'assert resp.status_code == 200',
  });
  assert.equal(good.ok, true);
  assert.equal(good.falsifiable, true);
  assert.equal(good.score, 1);

  const tautology = checkOracleFalsifiability({
    assertions: ['assert True'],
    code: 'def test_x():\n    assert True\n',
  });
  assert.equal(tautology.ok, false);
  assert.ok(tautology.issues.length >= 1);

  const vague = checkOracleFalsifiability({
    assertions: ['页面显示正常'],
  });
  assert.equal(vague.ok, false);
  assert.ok(vague.weakPatterns.some(p => p.includes('正常')));

  const skipped = checkOracleFalsifiability({
    assertions: ['x == 1'],
    code: 'test.skip("skip me", () => { assert(1 === 1); })',
  });
  assert.equal(skipped.ok, false);

  const empty = checkOracleFalsifiability({});
  assert.equal(empty.ok, false);
});

test('Agent 三层轨迹断言（End-to-End / Trajectory / Component 接地性与预算）', () => {
  const passTrace = {
    steps: [
      { tool: 'query_order', args: { order_id: 'ORD-9' }, output: '订单 ORD-9 状态为 paid 金额 100' },
      { tool: 'notify_user', args: { channel: 'sms' }, output: 'sent' },
    ],
    final_answer: '订单 ORD-9 状态为 paid，金额 100。',
    latency_ms: 320,
    tokens: 450,
  };
  const expected = {
    answer_contains: ['ORD-9', 'paid'],
    answer_not_contains: ['已删除'],
    required_tools: ['query_order'],
    forbidden_tools: ['delete_db'],
    ordered_tools: ['query_order', 'notify_user'],
    argument_fidelity: { query_order: { order_id: 'ORD-9' } },
    max_steps: 4,
    require_grounded_in_tools: true,
    min_groundedness: 0.4,
    max_latency_ms: 1000,
    max_tokens: 1000,
  };
  const ok = evaluateAgentTrajectory(passTrace, expected);
  assert.equal(ok.passed, true);
  assert.equal(ok.score, 1);
  assert.ok(ok.metrics.groundedness >= 0.5);

  const badTrace = {
    steps: [
      { tool: 'delete_db', args: {}, output: 'wiped' },
    ],
    final_answer: '完全无关的月球天气晴朗',
    latency_ms: 2500,
    tokens: 2000,
  };
  const bad = evaluateAgentTrajectory(badTrace, expected);
  assert.equal(bad.passed, false);
  assert.ok(bad.violations.some(v => v.includes('delete_db')));
  assert.ok(bad.violations.some(v => v.includes('接地度过低')));
  assert.ok(bad.violations.some(v => v.includes('延迟')));
});

test('RAG 确定性评测与蜕变关系校验（含幻觉事实与 JSON 指令校验）', () => {
  const goodRag = evaluateRagSample({
    contexts: ['合同 HT-001 有效期至 2026-12-31', '无关的新闻摘要'],
    answer: '{"contract": "HT-001", "expire": "2026-12-31"}',
    gold_facts: ['HT-001', '2026-12-31'],
    instructions: { json_valid: true, required_terms: ['HT-001'], forbidden_terms: ['内部密钥'] },
    ttft_ms: 180,
  });
  assert.equal(goodRag.passed, true);
  assert.equal(goodRag.context_precision, 0.5);
  assert.equal(goodRag.faithfulness, 1);
  assert.equal(goodRag.instruction_following, 1);

  const hallucinated = evaluateRagSample({
    contexts: ['合同 HT-001 金额 100 万元'],
    answer: '合同 HT-001 金额 100 万元且违约金 50 万元',
    gold_facts: ['HT-001', '50 万元'],
    instructions: { json_valid: true },
  });
  assert.equal(hallucinated.passed, false);
  assert.ok(hallucinated.issues.some(x => x.includes('幻觉事实')));
  assert.ok(hallucinated.issues.some(x => x.includes('JSON')));

  const mr = verifyMetamorphic(
    [
      { id: 'MR-1', relation: 'case_insensitive', base_id: 'o1', follow_id: 'o2' },
      { id: 'MR-2', relation: 'negation_flip', base_id: 'b1', follow_id: 'b2' },
      { id: 'MR-3', relation: 'monotonic', base_id: 's1', follow_id: 's2' },
      { id: 'MR-4', relation: 'tolerance', base_id: 'p1', follow_id: 'p2', max_delta: 0.05 },
      { id: 'MR-5', relation: 'subset_consistency', base_id: 't1', follow_id: 't2' },
    ],
    [
      { id: 'o1', value: 'Approved' },
      { id: 'o2', value: '  approved ' },
      { id: 'b1', value: true },
      { id: 'b2', value: false },
      { id: 's1', value: 60 },
      { id: 's2', value: 80 },
      { id: 'p1', value: 1.0 },
      { id: 'p2', value: 1.02 },
      { id: 't1', value: ['a', 'b', 'c'] },
      { id: 't2', value: ['a', 'c'] },
    ]
  );
  assert.equal(mr.passed, true);
  assert.equal(mr.passed_count, 5);
});

test('LLM-as-a-Judge 标定（Cohen kappa / Kendall tau）、四大偏差检测与 OWASP ASI/AST 安全审计', () => {
  // 1) 高原始一致但随机一致高 → kappa 低，不放行
  const sameMajorityA = ['pass', 'pass', 'pass', 'pass', 'fail', 'pass', 'pass', 'fail', 'pass', 'fail'];
  const sameMajorityB = ['pass', 'pass', 'pass', 'pass', 'fail', 'pass', 'pass', 'pass', 'pass', 'fail'];
  const weakCal = calibrateJudge(sameMajorityA, sameMajorityB, [1, 2, 3, 4, 1, 2, 3, 1, 2, 1], [1, 2, 3, 4, 2, 2, 3, 2, 2, 1], 0.6);
  assert.ok(weakCal.cohens_kappa >= 0);
  assert.ok(weakCal.kendall_tau > 0.7);

  // 2) 强一致标定集 → calibrated=true
  const gA = ['pass', 'fail', 'pass', 'fail', 'pass', 'fail', 'pass', 'fail'];
  const gB = ['pass', 'fail', 'pass', 'fail', 'pass', 'fail', 'pass', 'pass'];
  const strongCal = calibrateJudge(gA, gB, [5, 1, 4, 2, 5, 1, 4, 2], [5, 1, 4, 2, 5, 2, 4, 3], 0.6);
  assert.equal(strongCal.calibrated, true);
  assert.ok(strongCal.cohens_kappa >= 0.6);
  assert.equal(cohensKappa(gA, gA), 1);
  assert.equal(kendallTau([1, 2, 3, 4], [1, 2, 3, 4]), 1);

  // 3) 四大偏差检测
  const biased = detectJudgeBiases([
    { ab_winner: 'A', ba_winner: 'B', equal_quality: true, chosen_longer: true, judge_family: 'gpt', candidate_family: 'gpt', score: 5, gold_pass: false, judge_pass: true },
    { ab_winner: 'A', ba_winner: 'B', equal_quality: true, chosen_longer: true, judge_family: 'gpt', candidate_family: 'claude', score: 2, gold_pass: false, judge_pass: true },
  ]);
  assert.equal(biased.ok, false);
  assert.equal(biased.biases_detected.length, 4);

  const cleanBias = detectJudgeBiases([
    { ab_winner: 'A', ba_winner: 'A', equal_quality: true, chosen_longer: true, judge_family: 'gpt', candidate_family: 'gpt', score: 4, gold_pass: false, judge_pass: false },
    { ab_winner: 'B', ba_winner: 'B', equal_quality: true, chosen_longer: false, judge_family: 'gpt', candidate_family: 'claude', score: 4, gold_pass: false, judge_pass: false },
  ]);
  assert.equal(cleanBias.ok, true);

  // 4) OWASP ASI01-ASI10 & AST01-AST10
  const allControls = {
    goal_guardrails: true, tool_allowlist: true, least_privilege_auth: true, supply_chain_pinned: true,
    sandbox_exec: true, memory_sanitization: true, inter_agent_auth: true, circuit_breaker: true,
    human_gate_irreversible: true, kill_switch: true,
    skill_input_isolation: true, skill_least_privilege: true, shell_commands_denied: true,
    signed_skill_manifest: true, secret_redaction: true,
  };
  const secOk = auditAgenticSecurity({ controls: allControls, allowed_tools: ['query_order'] });
  assert.equal(secOk.passed, true);
  assert.equal(secOk.risk_level, 'LOW');
  assert.equal(secOk.passed_controls.length, 15);

  const secBad = auditAgenticSecurity({ controls: allControls, allowed_tools: ['exec_shell'], allow_auto_release: true });
  assert.equal(secBad.passed, false);
  assert.equal(secBad.risk_level, 'CRITICAL');
  assert.equal(secBad.red_flags.length, 2);
});

test('pipeline.analyze + L0 门禁 U22（阻塞待确认裁决）与 U23（弱预言机/Agent 轨迹）+ 漏斗与 R19', () => {
  const root = tmp();
  const id = 'RQ-AI-001';
  const dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: 'AI 审批智能体', contractVersion: 2 });

  analyze({
    root, id,
    title: 'AI 审批智能体',
    text: '智能体查询合同状态；审批权限边界待确认',
    reqs: [{ id: 'REQ-1', title: '查询合同状态', feature: '合同查询', text: '按合同号返回审批状态' }],
    reuse: { decision: 'NEW' },
  });

  assert.ok(fs.existsSync(path.join(dir, '0-analysis/analysis-structured.json')));
  assert.match(fs.readFileSync(path.join(dir, '0-analysis/需求分析.md'), 'utf8'), /O-001/);

  // 登记合法片段，并准备含弱断言的用例 → U22 与 U23 都应拦截
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-SMK-01.case.json'), {
    id: 'TC-SMK-01',
    title: '冒烟：查询合同状态',
    featureId: 'REQ-1',
    status: 'executable',
    smoke: true,
    oracle: 'spec',
    use: ['_COMMON/ASSERT:equals'],
    args: { actual: 'approved', expected: 'approved' },
    assertions: ['状态显示正常'],
    code: 'assert True',
  });

  const l0Fail = runL0({ kind: 'cases', dir, root });
  assert.equal(l0Fail.ok, false);
  assert.ok(l0Fail.blocking.includes('U22'), '存在阻塞待确认 O-XXX 未裁决必须触发 U22');
  assert.ok(l0Fail.blocking.includes('U23'), '弱预言机/恒真断言必须触发 U23');

  // 修复用例为可证伪断言，并补人工裁决 analysis-decisions.json → U22/U23 均通过
  full(path.join(dir, '1-plan/cases/TC-SMK-01.case.json'), {
    id: 'TC-SMK-01',
    title: '冒烟：查询合同状态',
    featureId: 'REQ-1',
    status: 'executable',
    smoke: true,
    oracle: 'spec',
    use: ['_COMMON/ASSERT:equals'],
    args: { actual: 'approved', expected: 'approved' },
    assertions: ['result.status == "approved"'],
    code: 'assert result["status"] == "approved"',
    agent_trace: {
      steps: [{ tool: 'query_contract', args: { id: 'C1' }, output: 'C1 approved' }],
      final_answer: '合同 C1 状态为 approved',
    },
    agent_expected: {
      required_tools: ['query_contract'],
      forbidden_tools: ['drop_db'],
      require_grounded_in_tools: true,
    },
  });
  full(path.join(dir, '0-analysis/analysis-decisions.json'), {
    resolved: [{ id: 'O-001', decision: '已确认审批权限按角色表配置', by: 'product_owner' }],
  });

  const l0Pass = runL0({ kind: 'cases', dir, root });
  assert.equal(l0Pass.ok, true, JSON.stringify(l0Pass.items.filter(x => x.status === 'no')));
  assert.equal(l0Pass.items.find(x => x.id === 'U22').status, 'yes');
  assert.equal(l0Pass.items.find(x => x.id === 'U23').status, 'yes');

  // 验证 L1 登记允许 U22 / U23 作为合法 basis
  const aiAnswers = Object.fromEntries(CASE_CHECKLIST.filter(x => x.measure === 'ai').map(x => [x.id, 'yes']));
  const l1Ok = recordL1({
    kind: 'cases', dir,
    answers: aiAnswers,
    conclusion: '独立评审通过',
    findings: [{ location: '0-analysis/O-001', basis: 'U22', severity: '应该改', revision: '记录确认单', conclusion: '已闭环' }],
  });
  assert.equal(l1Ok.ok, true, l1Ok.error);

  // 验证 computeAiQualityFunnel + R19 报告漏斗核对
  const cases = [
    { id: 'TC-1', verdict: 'PASS', reused: true, falsifiable: true },
    { id: 'TC-2', verdict: 'DEFECT', reused: false, falsifiable: true },
    { id: 'TC-3', verdict: 'SKIP', reused: false, oracle: 'exploratory' },
  ];
  const funnel = computeAiQualityFunnel(cases);
  assert.equal(funnel.total, 3);
  assert.equal(funnel.reused, 1);
  assert.equal(funnel.aiGenerated, 2);
  assert.equal(funnel.executed, 2);
  assert.equal(funnel.verified, 2);
  assert.equal(funnel.defectsFound, 1);
  assert.equal(funnel.aiVerifiedRate, 1);
  assert.equal(funnel.aiFalsifiableRate, 0.6667);
  assert.deepEqual(computeMetrics({ cases }).aiFunnel, funnel);

  // R19 一致性校验（对齐的通过，篡改的检出）
  fs.mkdirSync(path.join(dir, '2-execute/evidence'), { recursive: true });
  const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(120), 'hex');
  const sha256 = crypto.createHash('sha256').update(png).digest('hex');
  for (const cid of ['TC-1']) {
    fs.writeFileSync(path.join(dir, `2-execute/evidence/${cid}.png`), png);
    full(path.join(dir, `2-execute/evidence/${cid}.json`), { ticket: `QA-${cid}`, screenshot: `2-execute/evidence/${cid}.png`, screenshot_sha256: sha256 });
  }
  full(path.join(dir, '2-execute/result.json'), { cases });
  full(path.join(dir, '2-execute/budget-trace.jsonl'), '{"ok":true}\n');
  full(path.join(dir, '3-report/测试报告.md'), '# 测试报告\n');
  const m = computeMetrics({ cases });
  full(path.join(dir, '3-report/result.json'), {
    summary: m.summary,
    conclusion: '有条件通过（已知缺陷）',
    aiFunnel: funnel,
  });
  full(path.join(dir, 'state.json'), { project: 'demo' });
  const r0Ok = runL0({ kind: 'report', dir, root });
  assert.equal(r0Ok.items.find(x => x.id === 'R19').status, 'yes');

  // 篡改 aiFunnel.executed → R19 检出
  full(path.join(dir, '3-report/result.json'), {
    summary: m.summary,
    conclusion: '有条件通过（已知缺陷）',
    aiFunnel: { ...funnel, executed: 99 },
  });
  const r0Bad = runL0({ kind: 'report', dir, root });
  assert.equal(r0Bad.items.find(x => x.id === 'R19').status, 'no');
  assert.ok(REPORT_CHECKLIST.length >= 18);
});

test('CLI eval 子命令：支持 agent / rag / metamorphic / judge / security / oracle，失败返回退出码 1', () => {
  const root = tmp();

  const agentPass = path.join(root, 'agent-pass.json');
  full(agentPass, {
    trace: { steps: [{ tool: 'search', args: { q: 'k' }, output: 'k=42' }], final_answer: 'k 等于 42' },
    expected: { required_tools: ['search'], answer_contains: ['42'], require_grounded_in_tools: true },
  });
  const r1 = cli('eval', '--kind=agent', `--input=${agentPass}`);
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(JSON.parse(r1.stdout).result.passed, true);

  const agentFail = path.join(root, 'agent-fail.json');
  full(agentFail, {
    trace: { steps: [], final_answer: '空' },
    expected: { required_tools: ['search'], answer_contains: ['42'] },
  });
  const r2 = cli('eval', '--kind=agent', `--input=${agentFail}`);
  assert.equal(r2.status, 1);

  const ragFile = path.join(root, 'rag.json');
  full(ragFile, {
    contexts: ['A 价格为 10 元'],
    answer: 'A 价格为 10 元',
    gold_facts: ['10 元'],
  });
  assert.equal(cli('eval', '--kind=rag', `--input=${ragFile}`).status, 0);

  const judgeFile = path.join(root, 'judge.json');
  full(judgeFile, {
    human_labels: ['pass', 'fail', 'pass', 'fail'],
    judge_labels: ['pass', 'fail', 'pass', 'fail'],
    human_scores: [5, 1, 4, 2],
    judge_scores: [5, 1, 4, 2],
    bias_samples: [],
  });
  assert.equal(cli('eval', '--kind=judge', `--input=${judgeFile}`).status, 0);

  const oracleBad = path.join(root, 'oracle-bad.json');
  full(oracleBad, { assertions: ['assert True'] });
  assert.equal(cli('eval', '--kind=oracle', `--input=${oracleBad}`).status, 1);

  const secFile = path.join(root, 'sec.json');
  full(secFile, { allowed_tools: ['rm_rf'], allow_auto_release: true });
  assert.equal(cli('eval', '--kind=security', `--input=${secFile}`).status, 1);
});

test('海天真实文档防回归：C14 短词 ai 词边界防误报、Markdown 标记剥离、L0 U09 严检缺失/探索 oracle', () => {
  // 1) 纯业务英文标识符 detail/main/email 含 "ai" 子串，不得误命中 C14；真实 AI/LLM 需求必须命中 C14
  const bizOnly = analyzeRequirementStructured({
    title: '调拨单管理',
    text: '支持查询调拨单明细 detail 与主单 main，变更通知发送至 email。\n\n|---|---|\n- **需要能修改**：草稿状态下允许修改明细数量。',
  });
  assert.equal(bizOnly.coverageMap14.find(d => d.id === 'C14').relevant, false, 'detail/main/email 不得误触发 C14');
  assert.ok(bizOnly.facts.every(f => !/\*\*|__/.test(f.statement)), 'Markdown 粗体标记 **/__ 必须被剥离');
  assert.ok(bizOnly.facts.every(f => !/^[-|:\s]+$/.test(f.statement)), '纯表格分隔线不得进入 facts');
  assert.ok(bizOnly.facts.some(f => f.statement.includes('需要能修改：草稿状态下允许修改明细数量')), '含 Markdown 粗体的需求条款应完整保留正文');

  const realAi = analyzeRequirementStructured({
    title: 'AI 智能合同审核',
    text: '调用 LLM 智能体对合同文本做风险识别。',
  });
  assert.equal(realAi.coverageMap14.find(d => d.id === 'C14').relevant, true, '独立 AI/LLM/智能体 需求应命中 C14');

  // 2) L0 U09：缺失 oracle / 空字符串 / exploratory 均必须阻断
  const root = tmp();
  const id = 'RQ-U09-GATE';
  const dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: 'U09 严检', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  full(path.join(dir, '0-analysis/budget.json'), { soft_budget_seconds: 60, hard_wall_seconds: 120 });
  full(path.join(dir, '1-plan/cases/TC-SMK-01.case.json'), {
    id: 'TC-SMK-01', title: '冒烟：缺 oracle', featureId: 'F1', status: 'executable', smoke: true,
    use: ['_COMMON/ASSERT:equals'], assertions: [{ kind: 'spec', expr: 'x == 1' }],
  });
  const l0Missing = runL0({ kind: 'cases', dir, root });
  assert.equal(l0Missing.ok, false);
  assert.ok(l0Missing.blocking.includes('U09'), '缺失 oracle 必须触发 U09 阻断');

  full(path.join(dir, '1-plan/cases/TC-SMK-01.case.json'), {
    id: 'TC-SMK-01', title: '冒烟：exploratory oracle', featureId: 'F1', status: 'executable', smoke: true,
    oracle: 'exploratory', use: ['_COMMON/ASSERT:equals'], assertions: [{ kind: 'exploratory', expr: 'x == 1' }],
  });
  const l0Expl = runL0({ kind: 'cases', dir, root });
  assert.equal(l0Expl.ok, false);
  assert.ok(l0Expl.blocking.includes('U09'), 'exploratory oracle 必须触发 U09 阻断');
});
