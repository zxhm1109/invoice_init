// CLI 全子命令矩阵 + AI 评测边界条件矩阵（覆盖率门禁补测，全部在临时目录内运行）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  evaluateAgentTrajectory,
  evaluateRagSample,
  verifyMetamorphic,
  cohensKappa,
  kendallTau,
  calibrateJudge,
  detectJudgeBiases,
  auditAgenticSecurity,
  OWASP_ASI_CONTROLS,
  OWASP_AST_CONTROLS,
} from '../core/ai_eval.mjs';
import { analyzeRequirementStructured, checkOracleFalsifiability } from '../core/analysis.mjs';

const FRAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(FRAME, 'bin/aitf.mjs');
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: FRAME });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aitf-matrix-'));
const j = r => { try { return JSON.parse(r.stdout); } catch { return {}; } };

test('CLI 全子命令矩阵：初始化/模块/片段/预算/评审/审批/诊断/契约/未知命令与失败路径', () => {
  const root = tmp();
  try {
    // 未知命令与非法 ID 在入口即拒绝
    assert.equal(run('unknown-cmd').status, 2);
    assert.equal(run('status', `--root=${root}`, '--id=../escape').status, 2);

    // init：首次写配置 + 重复调用走已有配置分支
    const i1 = j(run('init', `--root=${root}`, '--id=RQ-1', '--title=矩阵用例'));
    assert.equal(i1.ok, true);
    const i2 = j(run('init', `--root=${root}`, '--id=RQ-1', '--title=矩阵用例'));
    assert.equal(i2.ok, true);
    const cfgPath = path.join(root, 'framework.config.json');
    assert.equal(fs.existsSync(cfgPath), true);
    assert.equal(j(run('init', `--root=${root}`, '--id=RQ-V1', '--contract=1')).ok, true);
    assert.equal(j(run('next', `--root=${root}`, '--id=RQ-V1')).action, 'N1_analyze');

    // contract：默认契约文件与自定义文件
    assert.equal(j(run('contract', `--root=${root}`)).version, 2);
    const custom = path.join(root, 'c.json');
    fs.writeFileSync(custom, JSON.stringify({ external_states: ['X'] }), 'utf8');
    assert.equal(j(run('contract', `--root=${root}`, `--file=${custom}`)).external_states[0], 'X');

    // status：无 .serve.json 分支
    const st1 = j(run('status', `--root=${root}`, '--id=RQ-1'));
    assert.equal(st1.id, 'RQ-1');
    assert.match(st1.reviewPage, /serve/);
    fs.writeFileSync(path.join(root, '.serve.json'), JSON.stringify({ host: 'http://127.0.0.1', port: 12345 }), 'utf8');
    const st2 = j(run('status', `--root=${root}`, '--id=RQ-1'));
    assert.match(st2.reviewPage, /127\.0\.0\.1:12345/);
    fs.rmSync(path.join(root, '.serve.json'));

    // step：add / list / 非法子命令
    fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
    fs.writeFileSync(path.join(root, 'steps/ok.mjs'), 'export async function run(){ return { ok: true }; }\n', 'utf8');
    const sa = j(run('step', 'add', `--root=${root}`, '--step=M-A/create', '--module=M-A', '--action=create', '--layer=api', '--impl=steps/ok.mjs', '--param=code'));
    assert.equal(sa.ok, true);
    assert.equal(j(run('step', 'list', `--root=${root}`)).steps['M-A/create'].id, 'M-A/create');
    assert.equal(run('step', 'bad', `--root=${root}`).status, 2);

    // modules：--project / --out / 显式源目录 / stopword 分支
    fs.mkdirSync(path.join(root, 'src/backend'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/backend/Demo.java'), '@RestController\nclass DemoController { @GetMapping("/demo/ping") String ping(){return "pong";} }\n', 'utf8');
    const outReg = path.join(root, 'reg.json');
    const mr = j(run('modules', `--root=${root}`, '--project=src', `--out=${outReg}`, '--backend=backend', '--frontend=none', '--tables=none', '--stopword=Demo'));
    assert.equal(mr.ok, true);
    assert.equal(fs.existsSync(outReg), true);
    assert.ok(mr.apis >= 1);
    // resolveSrcDir：配置相对 root 存在 / 不存在两条回退分支
    const cfgForModules = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfgForModules.sources.frontend = { dir: './src' };
    cfgForModules.sources.tables = { dir: './missing-tables' };
    fs.writeFileSync(cfgPath, JSON.stringify(cfgForModules, null, 2), 'utf8');
    assert.equal(j(run('modules', `--root=${root}`)).ok, true);

    // budget / guard / review / approve(reject) 失败与成功分支
    assert.equal(j(run('budget', `--root=${root}`, '--id=RQ-1')).ok, true);
    assert.equal(j(run('budget', `--root=${root}`, '--id=RQ-1', '--recompute')).ok, true);
    assert.equal(run('guard', `--root=${root}`, '--id=RQ-1', '--need=execute').status, 3);
    assert.equal(j(run('review', `--root=${root}`, '--id=RQ-1', '--kind=cases')).ok, true);
    assert.equal(j(run('review', `--root=${root}`, '--id=RQ-1', '--kind=report')).ok, true);
    assert.equal(run('approve', `--root=${root}`, '--id=RQ-1', '--stage=cases').status, 2);
    const rj = j(run('reject', `--root=${root}`, '--id=RQ-1', '--stage=cases', '--attest=退回修订'));
    assert.equal(rj.ok, true);

    // intake / analyze / design / next（WAIT_ANALYSIS_REVIEW 分支）
    fs.writeFileSync(path.join(root, 'spec.txt'), 'P0 创建合同\n', 'utf8');
    const intake = j(run('intake', `--root=${root}`, '--id=RQ-2', '--feature=创建合同', '--text=P0 创建合同', `--source=${path.join(root, 'spec.txt')}`, '--contract=1'));
    assert.equal(intake.ok, true);
    assert.equal(j(run('analyze', `--root=${root}`, '--id=RQ-2')).ok, true);
    assert.equal(j(run('approve', `--root=${root}`, '--id=RQ-2', '--stage=analysis', '--attest=同意需求分析')).ok, true);
    const dsn = j(run('design', `--root=${root}`, '--id=RQ-2'));
    assert.equal(dsn.ok, true);
    const nx = j(run('next', `--root=${root}`, '--id=RQ-2'));
    assert.equal(nx.ok, true);

    // start：auto-id（无 --id）+ 显式 --id，两条分支
    const s1 = j(run('start', `--root=${root}`, '--feature=自动编号', '--text=P0 自动编号'));
    assert.equal(s1.ok, true);
    const s2 = j(run('start', `--root=${root}`, '--id=RQ-EXPLICIT', '--title=显式编号'));
    assert.equal(s2.ok, true);
    assert.equal(j(run('next', `--root=${root}`, '--id=RQ-EXPLICIT')).action, 'N2_design_and_self_review');
    const sFile = path.join(root, 'campaigns/RQ-1/state.json');
    const st = JSON.parse(fs.readFileSync(sFile, 'utf8'));
    st.stage = 'REWORK'; st.rework_from = 'cases';
    fs.writeFileSync(sFile, JSON.stringify(st, null, 2), 'utf8');
    const nw = j(run('next', `--root=${root}`, '--id=RQ-1'));
    assert.equal(nw.action, 'NOOP');
    assert.match(nw.recovery, /cases/);

    // doctor：正常配置 + 缺失源目录 + tokenFile 缺失
    const dc = j(run('doctor', `--root=${root}`));
    assert.equal(dc.ok, true);
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.sources.frontend = { dir: './does-not-exist' };
    cfg.api.tokenFile = 'missing.token';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
    const dc2 = j(run('doctor', `--root=${root}`));
    assert.equal(dc2.ok, true);
    assert.ok(dc2.warnings.some(w => w.includes('sources.frontend.dir')));
    assert.ok(dc2.warnings.some(w => w.includes('api.tokenFile')));

    // eval：全部 kind + 非法 kind
    const evalInput = path.join(root, 'eval.json');
    fs.writeFileSync(evalInput, JSON.stringify({
      trace: { steps: [{ tool: 'search', args: { q: 'x' } }], final_answer: 'ok' },
      expected: { answer_contains: ['ok'] },
      contexts: ['c1'], answer: 'c1', gold_facts: ['c1'],
      cases: [{ id: 'MR-1', relation: 'invariant', base_id: 'B', follow_id: 'F' }],
      outputs: [{ id: 'B', value: 'x' }, { id: 'F', value: 'x' }],
      human_labels: ['pass', 'pass'], judge_labels: ['pass', 'pass'],
      controls: Object.fromEntries([...OWASP_ASI_CONTROLS, ...OWASP_AST_CONTROLS].map(([, , k]) => [k, true])),
    }), 'utf8');
    for (const kind of ['agent', 'rag', 'metamorphic', 'judge', 'security', 'oracle']) {
      assert.equal(j(run('eval', `--root=${root}`, `--kind=${kind}`, `--input=${evalInput}`)).ok, true, `eval ${kind}`);
    }
    assert.equal(run('eval', `--root=${root}`, '--kind=bogus', `--input=${evalInput}`).status, 2);
    assert.equal(run('eval', `--root=${root}`, '--kind=agent').status, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AI 评测边界矩阵：三层轨迹/RAG/蜕变/裁判标定/偏差/OWASP 全分支', () => {
  // Agent 三层轨迹：命中与各类违规分支
  const clean = evaluateAgentTrajectory({
    steps: [
      { tool: 'search', args: { q: '海天' }, output: '合同编号 HT-001' },
      { tool: 'read', args: { id: 1 }, observation: 'HT-001 已创建' },
    ],
    final_answer: 'HT-001 已创建', latency_ms: 120, tokens: 80,
  }, {
    answer_contains: ['HT-001'], answer_not_contains: ['FAIL'],
    required_tools: ['search', 'read'], forbidden_tools: ['delete'],
    ordered_tools: ['search', 'read'],
    argument_fidelity: { search: { q: '海天' } },
    max_steps: 3, require_grounded_in_tools: true, min_groundedness: 0.2,
    max_latency_ms: 500, max_tokens: 200,
  });
  assert.equal(clean.passed, true);
  const bad = evaluateAgentTrajectory({ steps: [{ tool: 'delete', args: { q: 'bad' } }], final_answer: '' }, {
    answer_contains: ['缺失'], answer_not_contains: ['bad'],
    required_tools: ['search'], forbidden_tools: ['delete'],
    ordered_tools: ['search', 'read'],
    argument_fidelity: { search: { q: 'x' }, delete: { q: 'wrong' } },
    max_steps: 0, require_grounded_in_tools: true, min_groundedness: 0.9,
    max_latency_ms: 1, max_tokens: 1,
  });
  assert.equal(bad.passed, false);
  assert.ok(bad.violations.length >= 8);
  const badComp = evaluateAgentTrajectory({ steps: [{ tool: 'search', output: '无关证据' }], final_answer: '合同编号 HT-001', latency_ms: 900, tokens: 500 }, {
    require_grounded_in_tools: true, min_groundedness: 0.9, max_latency_ms: 100, max_tokens: 50,
  });
  assert.equal(badComp.passed, false);
  assert.equal(badComp.violations.length, 3);
  assert.equal(evaluateAgentTrajectory({ final_answer: '禁止词' }, {
    answer_not_contains: ['禁止词'], require_non_empty_answer: false,
  }).passed, false);
  assert.equal(evaluateAgentTrajectory({}, { require_non_empty_answer: false }).passed, true);
  assert.equal(evaluateAgentTrajectory({ final_answer: 'a' }, { require_non_empty_answer: false }).layers.component.groundedness, 1);

  // RAG：上下文空、无 goldFacts、回答空、字数/词/JSON 指令双向分支
  assert.equal(evaluateRagSample({ contexts: [], answer: '', gold_facts: ['f'] }).passed, false);
  assert.equal(evaluateRagSample({ contexts: ['c'], answer: '' }).passed, false);
  const ragBad = evaluateRagSample({
    contexts: ['上下文支撑 A'], answer: 'A B', gold_facts: ['A', 'B'],
    instructions: { min_chars: 100, max_chars: 1, required_terms: ['Z'], forbidden_terms: ['A'], json_valid: true },
  });
  assert.equal(ragBad.passed, false);
  assert.ok(ragBad.issues.length >= 6);
  const ragOk = evaluateRagSample({
    contexts: ['合同 A'], answer: '{"a":"合同 A"}', gold_facts: ['合同 A'],
    instructions: { min_chars: 2, max_chars: 100, required_terms: ['合同'], forbidden_terms: ['禁止词'], json_valid: true },
  });
  assert.equal(ragOk.passed, true);

  // 蜕变测试：全部关系 + 失败分支 + 未知关系 + 缺输出
  const outputs = [
    { id: 'B', value: 'Hello World' }, { id: 'F', value: '  hello   world ' },
    { id: 'E1', value: { a: 1 } }, { id: 'E2', value: { a: 1 } },
    { id: 'N1', value: true }, { id: 'N2', value: false },
    { id: 'M1', value: 10 }, { id: 'M2', value: 9 },
    { id: 'T1', value: 100 }, { id: 'T2', value: 100.005 },
    { id: 'S1', value: ['a', 'b', 'c'] }, { id: 'S2', value: 'c, a' },
    { id: 'S3', value: 'z' },
  ];
  const mr = verifyMetamorphic([
    { id: 'MR-1', relation: 'invariant', base_id: 'B', follow_id: 'F' },
    { id: 'MR-2', relation: 'case_insensitive', base_id: 'B', follow_id: 'F' },
    { id: 'MR-3', relation: 'exact_invariant', base_id: 'E1', follow_id: 'E2' },
    { id: 'MR-4', relation: 'negation_flip', base_id: 'N1', follow_id: 'N2' },
    { id: 'MR-5', relation: 'monotonic', base_id: 'M1', follow_id: 'M2', tolerance: 1 },
    { id: 'MR-6', relation: 'tolerance', base_id: 'T1', follow_id: 'T2', max_delta: 0.01 },
    { id: 'MR-7', relation: 'subset_consistency', base_id: 'S1', follow_id: 'S2' },
    { id: 'MR-8', relation: 'exact_invariant', base_id: 'B', follow_id: 'F' },
    { id: 'MR-9', relation: 'negation_flip', base_id: 'N1', follow_id: 'N1' },
    { id: 'MR-10', relation: 'monotonic', base_id: 'M1', follow_id: 'M2' },
    { id: 'MR-11', relation: 'tolerance', base_id: 'T1', follow_id: 'T2', max_delta: 0.0001 },
    { id: 'MR-12', relation: 'subset_consistency', base_id: 'S1', follow_id: 'S3' },
    { id: 'MR-13', relation: 'unknown_relation', base_id: 'B', follow_id: 'F' },
    { id: 'MR-14', relation: 'invariant', base_id: 'B', follow_id: 'MISSING' },
    { id: 'MR-15', base_id: 'B', follow_id: 'F' },
  ], outputs);
  assert.equal(mr.passed, false);
  assert.equal(mr.total, 15);
  assert.equal(mr.results.filter(r => r.passed).length, 8);
  assert.equal(verifyMetamorphic([], []).passed, false);

  // Kappa / Tau / 标定：全一致、全不一致、异常、无分数
  assert.equal(cohensKappa(['p', 'p'], ['p', 'p']), 1);
  assert.equal(cohensKappa(['p', 'p'], ['p', 'f']), 0);
  assert.throws(() => cohensKappa([], []), /RATERS_LENGTH_MISMATCH_OR_EMPTY/);
  assert.equal(kendallTau([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(kendallTau([1, 2, 3], [3, 2, 1]), -1);
  assert.equal(kendallTau([1, 1], [1, 1]), 0);
  assert.throws(() => kendallTau([1], [1]), /RATERS_LENGTH_INVALID/);
  const cal = calibrateJudge(['p', 'p', 'f'], ['p', 'f', 'f'], [1, 2, 3], [1, 3, 3], 0.9);
  assert.equal(cal.calibrated, false);
  assert.equal(calibrateJudge(['p'], ['p']).kendall_tau, null);
  assert.throws(() => calibrateJudge([], []), /CALIBRATION_SET_INVALID/);

  // 四大偏差：无样本 + 各偏差超阈值
  assert.equal(detectJudgeBiases([]).ok, true);
  const biased = detectJudgeBiases([
    { ab_winner: 'A', ba_winner: 'B' },
    { equal_quality: true, chosen_longer: true },
    { judge_family: 'X', candidate_family: 'X', score: 5 },
    { judge_family: 'X', candidate_family: 'Y', score: 1 },
    { gold_pass: false, judge_pass: true },
  ], { maxPositionBias: 0.1, maxVerbosityBias: 0.1, maxSelfEnhancement: 0.1, maxLeniencyBias: 0.1 });
  assert.equal(biased.ok, false);
  assert.equal(biased.biases_detected.length, 4);

  // OWASP ASI/AST：全通过 / 部分缺失 + 红旗
  const allControls = Object.fromEntries([...OWASP_ASI_CONTROLS, ...OWASP_AST_CONTROLS].map(([, , k]) => [k, true]));
  assert.equal(auditAgenticSecurity({ controls: allControls }).passed, true);
  const risky = auditAgenticSecurity({ controls: {}, allowed_tools: ['exec_shell', 'rm_rf', 'drop_db', 'raw_sql_unrestricted', 'read'], allow_auto_release: true, untrusted_memory_write: true });
  assert.equal(risky.passed, false);
  assert.equal(risky.risk_level, 'CRITICAL');
  assert.equal(risky.red_flags.length, 6);

  // 需求分析标题回退与弱预言机边界
  assert.equal(analyzeRequirementStructured({ title: '仅标题无正文' }).facts.length, 1);
  const weak = checkOracleFalsifiability({ falsifiable: false, assertions: ['', 'assert true', '正常'] }, { strictTautology: true });
  assert.equal(weak.ok, false);
  assert.ok(weak.issues.length >= 3);
});
