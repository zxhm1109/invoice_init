import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { guard, approve, reject, loadState, saveState, initCampaign, GATES } from '../core/state.mjs';
import { computeFingerprint, decideReuse, featureIdOf, registerBaseline } from '../core/reuse.mjs';
import { registerStep, loadIndex } from '../core/steps.mjs';
import { buildRegistry, BASE_STOPWORDS } from '../core/registry.mjs';
import { intake, analyze, design, execute, makeReport, archive, resume } from '../core/pipeline.mjs';
import { computeBudget, ensureBudget, BudgetTracker, classifyBlock } from '../core/budget.mjs';
import { runL0, buildReviewPacket, recordL1, assertSelfReview, CHECKLISTS, checklistAudit } from '../core/review.mjs';
import { issueToken, verifyToken, consumeToken } from '../core/token.mjs';
import { hashTree, hashFile } from '../core/hash.mjs';
import { resolveSteps } from '../core/steps.mjs';
import { tokenizeCommand, runCommand, renderTemplate, runArgv } from '../adapters/command.mjs';
import { runCtrm } from '../adapters/ctrm.mjs';
import { computeMetrics, collectDefects, closeDefects, metricsForReport, expectedConclusionOf, METRIC_FORMULAS } from '../core/metrics.mjs';
import { conclusionOf, summarize, buildReport } from '../core/report.mjs';
import { newTicket, revokeTickets, startServe } from '../core/serve.mjs';
import { withStepTimeout } from '../core/pipeline.mjs';
import { stepsTree } from '../core/hash.mjs';
import { writeRegistry } from '../core/registry.mjs';
import { estimateWorkload } from '../core/budget.mjs';
import { validCampaignId, campaignDir, writeTextAtomic, readJson } from '../core/fsutil.mjs';
import { runProbe, probeHistory, assertReadonlySql, assertReadonlyMethod, redact, PROBE_STAGES } from '../core/probe.mjs';
import crypto from 'node:crypto';

const FRAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(FRAME, 'examples/demo-project');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aitf-'));
// 测试内安全关闭审核服务：closeAllConnections 掐断 fetch keep-alive 残留连接，
// 否则进程不退出（测试全部通过后 node --test 也会挂着不结束）
const closeServer = inst => new Promise(res => {
  try { inst.server.closeAllConnections(); } catch { /* 无连接 */ }
  inst.server.close(() => res());
});
// 测试内 startServe 包装：登记存活服务，after 兜底关闭（断言失败路径也不泄漏句柄）
const liveServers = new Set();
const startTestServe = async opts => { const inst = await startServe(opts); liveServers.add(inst); return inst; };
after(async () => { for (const inst of [...liveServers]) await closeServer(inst); });
const src = () => [
  { path: path.join(DEMO, 'frontend/routes.js') },
  { path: path.join(DEMO, 'backend/FixedPriceController.java') },
  { path: path.join(DEMO, 'db/schema.sql') },
];
const CLI = path.join(FRAME, 'bin/aitf.mjs');
const { spawnSync } = await import('node:child_process');
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const full = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };

// 模拟独立干净会话按检查单完成 L1 评审（确定性测试用，不代表 AI 自评）
function passSelfReview(dir, kind, root = '') {
  const l0 = runL0({ kind, dir, root });
  const answers = Object.fromEntries(CHECKLISTS[kind].filter(x => x.measure === 'ai').map(x => [x.id, 'yes']));
  const r = recordL1({ kind, dir, answers, conclusion: '独立评审通过：逐项 yes/no，无必须改' });
  assert.equal(r.ok, true, JSON.stringify({ error: r.error, l0_no: l0.items.filter(x => x.status === 'no') }));
  return r;
}
// 补合规证据（测试单号 + PNG 截图 + SHA256），模拟项目执行器证据门禁
function attachValidEvidence(dir, resultFile) {
  const res = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(120), 'hex');
  for (const c of res.cases) {
    if (c.verdict !== 'PASS') continue;
    const evPath = path.join(dir, c.evidence || `2-execute/evidence/${c.id}.json`);
    const ev = JSON.parse(fs.readFileSync(evPath, 'utf8'));
    const shotRel = `2-execute/evidence/${c.id}.png`;
    fs.writeFileSync(path.join(dir, shotRel), png);
    ev.ticket = `QA-${c.id}`;
    ev.screenshot = shotRel;
    ev.screenshot_sha256 = crypto.createHash('sha256').update(png).digest('hex');
    full(evPath, ev);
  }
}

test('三道人工闸门：未署名/AI署名/跳级 全部拦截，退出码 3 或 2', () => {
  const root = tmp(), id = 'RQ-T1-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '闸门测试' });
  assert.equal(guard(dir, 'execute').ok, false);
  assert.equal(guard(dir, 'execute').code, 3);
  assert.equal(approve(dir, { stage: 'analysis', by: 'AI' }).ok, false);
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, false); // 跳级
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '草稿');
  ensureBudget(dir);
  assert.equal(approve(dir, { stage: 'analysis', by: '张三' }).ok, true);
  assert.equal(guard(dir, 'execute').ok, false); // 还缺用例评审
  fs.mkdirSync(path.join(dir, '1-plan/cases'), { recursive: true });
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '闸门用例', status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '李四' }).ok, true);
  assert.equal(guard(dir, 'execute').ok, true);
  // 篡改已签名的用例产物 → 闸门与执行令牌同时失效
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }], hacked: true });
  assert.equal(guard(dir, 'execute').ok, false);
  assert.match(guard(dir, 'execute').reasons.join(' '), /签名失效|EXEC_TOKEN_ARTIFACT_DRIFT/);
});

test('复用引擎：功能未更新 → REUSE 零新造；真源变更 → INCREMENTAL', () => {
  const s = src();
  const fp1 = computeFingerprint(s);
  const idx = { features: {} };
  const name = '创建一口价采购合同';
  const d1 = decideReuse({ featureName: name, sources: s, baselineIndex: idx });
  assert.equal(d1.decision, 'NEW');
  idx.features[d1.featureId] = {
    name, status: 'baseline', fingerprint: fp1.digest, sourceParts: fp1.parts,
    assets: { cases: [{ id: 'TC-FP-01', file: 'a.json' }], ui: ['ui.mjs'], api: ['api.mjs'], steps: ['M-FP/create'] },
  };
  const d2 = decideReuse({ featureName: name, sources: s, baselineIndex: idx });
  assert.equal(d2.decision, 'REUSE');
  assert.equal(d2.reused.cases.length, 1);
  assert.equal(d2.reused.ui.length, 1);
  // 改一个真源文件
  const copy = path.join(tmp(), 'routes.js');
  fs.copyFileSync(s[0].path, copy);
  fs.appendFileSync(copy, '\n// changed\n');
  const s2 = [{ path: copy }, s[1], s[2]];
  const d3 = decideReuse({ featureName: name, sources: s2, baselineIndex: idx });
  assert.equal(d3.decision, 'INCREMENTAL');
  assert.equal(d3.changedSources.length, 1);
  assert.equal(featureIdOf(name), featureIdOf('  创建一口价采购合同 '));
});

test('片段库：重复登记拒绝 STEP_DUPLICATE；未命中执行报 STEP_MISSING', async () => {
  const root = tmp();
  fs.copyFileSync(path.join(DEMO, 'steps/create-fixed-price-contract.mjs'), path.join(root, 'demo-step.mjs'));
  const def = { id: 'M-FP/create', module_id: 'M-FP', action: 'create', layer: 'api', impl: 'demo-step.mjs', params: ['code'] };
  assert.equal(registerStep(root, def).ok, true);
  const dup = registerStep(root, def);
  assert.equal(dup.ok, false);
  assert.match(dup.error, /STEP_DUPLICATE/);
  assert.equal(Object.keys(loadIndex(root).steps).length, 1);
  // CLI 执行未命中片段时必须停机
  const croot = tmp(), id = 'RQ-STEP-MISS';
  const r = cli('intake', `--root=${croot}`, `--id=${id}`, '--title=片段缺失', '--feature=测试功能', `--source=${path.join(DEMO, 'frontend/routes.js')}`);
  assert.equal(r.status, 0, r.stderr);
  cli('analyze', `--root=${croot}`, `--id=${id}`);
  approve(path.join(croot, 'campaigns', id), { stage: 'analysis', by: '张三' }); // 终端 approve 已停用，库层（审核页同路径）
  cli('design', `--root=${croot}`, `--id=${id}`);
  const cfile = path.join(croot, 'campaigns', id, '1-plan/cases');
  for (const f of fs.readdirSync(cfile)) {
    const c = JSON.parse(fs.readFileSync(path.join(cfile, f), 'utf8'));
    c.status = 'executable'; c.oracle = 'spec'; c.use = ['M-NOT-EXIST/create']; c.assertions = [{ expr: 'true' }];
    full(path.join(cfile, f), c);
  }
  // L0 应在确认前拦住未登记片段（U08）
  const cdir = path.join(croot, 'campaigns', id);
  assert.match(runL0({ kind: 'cases', dir: cdir, root: croot }).blocking.join(','), /U08/);
  // 登记占位片段通过自检与闸门，再在履约前移除索引 → B4 钉扎生效：
  // 放行后动片段库 = 签名失效，执行在守卫层即被拒（不再放行到 STEP_MISSING）
  fs.copyFileSync(path.join(DEMO, 'steps/create-fixed-price-contract.mjs'), path.join(croot, 'demo-step.mjs'));
  assert.equal(registerStep(croot, { id: 'M-NOT-EXIST/create', module_id: 'M-NOT-EXIST', action: 'create', layer: 'api', impl: 'demo-step.mjs', params: [] }).ok, true);
  passSelfReview(cdir, 'cases');
  assert.equal(approve(cdir, { stage: 'cases', by: '李四' }).ok, true); // 审批已收口：库层（审核页服务内部亦走此函数）
  assert.equal(loadState(cdir).signatures.cases.stepsPinned, true);
  const idx = loadIndex(croot); delete idx.steps['M-NOT-EXIST/create'];
  full(path.join(croot, 'steps/index.json'), idx);
  const ex = cli('execute', `--root=${croot}`, `--id=${id}`);
  assert.notEqual(ex.status, 0);
  assert.match(ex.stderr, /签名失效|EXEC_TOKEN_ARTIFACT_DRIFT/);
  // STEP_MISSING 停机语义仍在解析层保留（未钉扎场景/防御纵深）：直接断言 resolveSteps
  const miss = resolveSteps(croot, ['M-NOT-EXIST/create']);
  assert.equal(miss.ok, false);
  assert.match(miss.error, /STEP_MISSING/);
});

test('模块注册表：从三源抽取并生成唯一 module_id（类级与方法级 @RequestMapping 正确拼接）', () => {
  const reg = buildRegistry(DEMO, {
    frontend: { dir: 'frontend' }, backend: { dir: 'backend' }, tables: { dir: 'db' },
  });
  assert.equal(reg.summary.modules, 2);
  assert.equal(reg.summary.apis, 1, '类级 /api/fixedPrice 与方法级 /contract/create 应拼接为 1 条完整 API');
  assert.ok(reg.modules.every(m => m.api.includes('/api/fixedPrice/contract/create')), '模块必须关联到完整 API 路径');
  assert.equal(reg.summary.tables, 1);
  assert.equal(new Set(reg.modules.map(m => m.module_id)).size, 2);
});

test('端到端：需求→分析报告→归档，再跑同功能全复用零新脚本', async () => {
  const root = tmp(), id = 'RQ-E2E-001', feature = '创建一口价采购合同';
  const sources = src();
  const idxFile = path.join(root, 'baseline-index.json');
  // 1) 需求接收 + 复用判定
  const i1 = intake({ root, id, title: '一口价合同创建', ref: '需求文档 v1', feature, text: 'P0 创建一口价采购合同', sources, baselineIndex: { features: {} } });
  assert.equal(i1.reuse.decision, 'NEW');
  // 2) 需求分析 + 人工评审
  const cdir1 = path.join(root, 'campaigns', id);
  analyze({ root, id });
  ensureBudget(cdir1);
  assert.equal(approve(cdir1, { stage: 'analysis', by: '王五' }).ok, true);
  // 3) 用例设计 + 自检 + 人工评审（人将草稿升级为可执行并绑定已登记片段）
  const d1 = design({ root, id, baselineIndex: { features: {} } });
  assert.equal(d1.created, 1);
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  fs.copyFileSync(path.join(DEMO, 'steps/create-fixed-price-contract.mjs'), path.join(root, 'steps/create-fixed-price-contract.mjs'));
  registerStep(root, { id: 'M-FP-CREATE/create', module_id: 'M-FP-CREATE', action: 'create', layer: 'api', impl: 'steps/create-fixed-price-contract.mjs', params: ['code'] });
  const cdir = path.join(root, 'campaigns', id, '1-plan/cases');
  const cf = fs.readdirSync(cdir)[0];
  const c = JSON.parse(fs.readFileSync(path.join(cdir, cf), 'utf8'));
  c.status = 'executable'; c.use = ['M-FP-CREATE/create']; c.args = { code: 'QA-FP-001' }; c.expect = { verdict: 'PASS' };
  full(path.join(cdir, cf), c);
  passSelfReview(cdir1, 'cases');
  assert.equal(approve(cdir1, { stage: 'cases', by: '赵六' }).ok, true);
  // 4) 受控执行 + 证据门禁 + 报告自检 + 人工评审 + 归档
  const e1 = await execute({ root, id });
  assert.equal(e1.summary.PASS, 1);
  attachValidEvidence(cdir1, path.join(cdir1, '2-execute/result.json'));
  const rep = makeReport({ root, id });
  assert.equal(rep.conclusion, '通过');
  passSelfReview(cdir1, 'report');
  assert.equal(approve(cdir1, { stage: 'report', by: '钱七' }).ok, true);
  const a1 = archive({ root, id, baselineIndexFile: idxFile });
  assert.equal(a1.ok, true);
  assert.equal(loadState(path.join(root, 'campaigns', id)).stage, 'ARCHIVED');
  // 5) 第二轮：同一功能指纹不变 → REUSE，用例直接复用，零新脚本
  const baseline = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  const id2 = 'RQ-E2E-002';
  const i2 = intake({ root, id: id2, title: '一口价合同创建（复查）', ref: '需求文档 v1', feature, text: 'P0 创建一口价采购合同', sources, baselineIndex: baseline });
  assert.equal(i2.reuse.decision, 'REUSE');
  const cdir2 = path.join(root, 'campaigns', id2);
  analyze({ root, id: id2 });
  ensureBudget(cdir2);
  approve(cdir2, { stage: 'analysis', by: '王五' });
  const d2 = design({ root, id: id2, baselineIndex: baseline });
  assert.equal(d2.reused, 1);
  assert.equal(d2.created, 0);
  // 确认复用的用例与首轮等价且标记来源为基线，未新增任何脚本/片段文件
  const cf2 = path.join(root, 'campaigns', id2, '1-plan/cases', cf);
  const c2 = JSON.parse(fs.readFileSync(cf2, 'utf8'));
  assert.equal(c2.id, c.id);
  assert.equal(JSON.stringify(c2.use), JSON.stringify(c.use));
  assert.equal(c2.reused, true);
  assert.equal(Object.keys(loadIndex(root).steps).length, 1);
  assert.equal(fs.readdirSync(path.join(root, 'steps')).filter(x => x.endsWith('.mjs')).length, 1);
  passSelfReview(cdir2, 'cases');
  approve(cdir2, { stage: 'cases', by: '赵六' });
  const e2 = await execute({ root, id: id2 });
  assert.equal(e2.summary.PASS, 1);
  assert.equal(e2.cases[0].reused, true);
  attachValidEvidence(cdir2, path.join(cdir2, '2-execute/result.json'));
  // B9：REUSE 轮的报告路径——复用率 100%、结论通过（补齐复用口径的报告分支）
  const rep2 = makeReport({ root, id: id2 });
  assert.equal(rep2.conclusion, '通过');
  assert.equal(rep2.reuse, 'REUSE');
  assert.match(rep2.report, /100%（用例\/脚本\/片段全复用，零新造）/);
});

test('项目边界：跨项目基线禁止 REUSE，基线登记拒绝归属冲突', () => {
  const root = tmp(), idxFile = path.join(root, 'baseline-index.json');
  const sources = src();
  const feature = '创建一口价采购合同';
  registerBaseline({ indexFile: idxFile, featureName: feature, sources, project: 'ctrm', assets: { cases: ['c1'] } });
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  assert.equal(idx.project, 'ctrm');
  // 同项目同指纹 → REUSE
  assert.equal(decideReuse({ featureName: feature, sources, baselineIndex: idx, project: 'ctrm', strictProject: true }).decision, 'REUSE');
  // 近似项目（海天）同指纹 → NEW，绝不跨项目复用
  const foreign = decideReuse({ featureName: feature, sources, baselineIndex: idx, project: 'haitian', strictProject: true });
  assert.equal(foreign.decision, 'NEW');
  assert.match(foreign.reason, /PROJECT_MISMATCH/);
  assert.equal(foreign.reused.cases.length, 0);
  // 未标 project 的旧基线在 strictProject 下也拒绝复用
  const legacy = JSON.parse(JSON.stringify(idx));
  delete legacy.project;
  delete legacy.features[featureIdOf(feature)].project;
  assert.match(decideReuse({ featureName: feature, sources, baselineIndex: legacy, project: 'haitian', strictProject: true }).reason, /BASELINE_PROJECT_UNKNOWN/);
  // 同一基线文件不许登记另一个项目
  assert.throws(() => registerBaseline({ indexFile: idxFile, featureName: '其他功能', sources, project: 'haitian', assets: {} }), /基线归属冲突/);
});

// ===== v2 落地验收：动态预算 / 停滞检测 / L0·L1 自检 / 执行令牌 / 单一入口 =====

test('动态预算：按任务量活算，硬墙兜底；停滞检测优先于死等秒数', () => {
  const small = computeBudget({ cases: 3, steps: 3 });
  const large = computeBudget({ cases: 48, steps: 120, envExtra: 6 });
  assert.ok(large.soft_budget_seconds > small.soft_budget_seconds * 5);
  assert.equal(large.hard_wall_seconds, Math.ceil(large.soft_budget_seconds * large.params.hard_multiplier));
  assert.equal(small.formula.includes('cases*per_case'), true);

  const dir = tmp();
  let now = 0;
  const budget = computeBudget({ cases: 2, steps: 1 });
  const t1 = new BudgetTracker({ dir, budget, now: () => now });
  now += 1000; assert.equal(t1.tick({ stateHash: 's1', evidenceCount: 1 }).ok, true); // 首次建立基线（有进展）
  now += 1000; assert.equal(t1.tick({ stateHash: 's1', evidenceCount: 1 }).ok, true); // 无进展 1
  now += 1000; assert.equal(t1.tick({ stateHash: 's1', evidenceCount: 1 }).ok, true); // 无进展 2
  now += 1000;
  const stalled = t1.tick({ stateHash: 's1', evidenceCount: 1 }); // 无进展 3 → 停机
  assert.equal(stalled.ok, false);
  assert.equal(stalled.block.code, 'STALL_NO_PROGRESS');
  assert.ok(stalled.block.owner && stalled.block.nextAction);
  assert.equal(fs.existsSync(path.join(dir, '2-execute/budget-trace.jsonl')), true);

  // 同一错误重复即停机（即使每轮状态有变化）
  let now2 = 0;
  const t2 = new BudgetTracker({ dir: tmp(), budget, now: () => now2 });
  for (let i = 0; i < 3; i++) now2 += 1000;
  let r2;
  for (let i = 0; i < 4; i++) r2 = t2.tick({ stateHash: `s${i}`, evidenceCount: i + 1, errorKey: 'AUTH_TOKEN_EXPIRED' });
  assert.equal(r2.ok, false);
  assert.equal(r2.block.code, 'STALL_REPEAT_ERROR');
  assert.equal(r2.block.owner, '环境');

  // 硬墙兜底：慢但一直推进也不能无限跑
  let now3 = 0;
  const t3 = new BudgetTracker({ dir: tmp(), budget, now: () => now3 });
  now3 = (budget.hard_wall_seconds + 10) * 1000;
  const r3 = t3.tick({ stateHash: 'new', evidenceCount: 1 });
  assert.equal(r3.block.code, 'BUDGET_HARD_WALL');
});

test('自检检查单专业性：≤50 项、标准项 ≥80%、客观 yes/no', () => {
  for (const kind of ['cases', 'report']) {
    const a = checklistAudit(CHECKLISTS[kind]);
    assert.equal(a.ok, true, `${kind} 检查单不合规`);
    assert.ok(a.under_limit && a.standard_ratio >= 80);
    assert.ok((CHECKLISTS[kind].find(x => x.source === '项目上下文')));
  }
});

test('L0/L1 自检门禁：必须改未清零拒绝、自检后改稿失效、报告缺单号截图拦截', () => {
  const dir = tmp();
  initCampaign(dir, { id: 'RQ-SR-001', title: '自检门禁', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  full(path.join(dir, '0-analysis/requirements.json'), [{ id: 'RQ-1', featureId: 'F1' }]);
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', featureId: 'F1',
    status: 'draft', oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  assert.match(runL0({ kind: 'cases', dir }).blocking.join(','), /U06/); // draft 混入被拦
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', featureId: 'F1',
    status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  assert.equal(runL0({ kind: 'cases', dir }).ok, true);
  assert.equal(assertSelfReview(dir, 'cases').ok, false); // 无 L1 记录不得交人

  const answers = Object.fromEntries(CHECKLISTS.cases.filter(x => x.measure === 'ai').map(x => [x.id, 'yes']));
  const bad = recordL1({ kind: 'cases', dir, answers, conclusion: '不通过',
    findings: [{ location: 'TC-01', basis: 'U11', severity: '必须改', revision: '补数值', conclusion: '需修订' }] });
  assert.equal(bad.ok, false);
  assert.equal(assertSelfReview(dir, 'cases').ok, false);
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, false);

  passSelfReview(dir, 'cases');
  assert.equal(assertSelfReview(dir, 'cases').ok, true);
  // 自检后改动用例 → 自检结论失效
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例改动', featureId: 'F1',
    status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'false' }] });
  assert.match(assertSelfReview(dir, 'cases').reasons.join(' '), /自检后产物被改动/);

  // 报告 L0：PASS 缺测试单号 + 截图 + SHA256 一律拦
  const rdir = tmp();
  initCampaign(rdir, { id: 'RQ-SR-002', title: '报告自检', contractVersion: 2 });
  ensureBudget(rdir);
  full(path.join(rdir, '2-execute/result.json'), { cases: [{ id: 'TC-01', verdict: 'PASS', evidence: '2-execute/evidence/TC-01.json' }] });
  full(path.join(rdir, '2-execute/evidence/TC-01.json'), { id: 'TC-01', verdict: 'PASS' });
  fs.writeFileSync(path.join(rdir, '3-report/测试报告.md'), '报告草稿');
  full(path.join(rdir, '3-report/result.json'), { conclusion: '通过', summary: { PASS: 1, FAIL: 0, DEFECT: 0, SKIP: 0, BLOCKED: 0 } });
  assert.match(runL0({ kind: 'report', dir: rdir }).blocking.join(','), /R05/);
});

test('执行令牌：未签发/产物漂移/重复消费/字段篡改 全部拒绝（精确错误码，无 OR 放宽）', () => {
  const dir = tmp(), id = 'RQ-TOK-001';
  initCampaign(dir, { id, title: '令牌', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  const caseFile = path.join(dir, '1-plan/cases/TC-01.case.json');
  full(caseFile, { id: 'TC-01', title: '用例', status: 'executable',
    oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, false); // 自检未过
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const baselineCase = fs.readFileSync(caseFile, 'utf8');
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, true);
  // 1) 放行后改用例 → 精确命中 ARTIFACT_DRIFT（先于消费，无顺序遮蔽）
  fs.appendFileSync(caseFile, '\n');
  const drift = verifyToken(dir, { stage: 'cases' });
  assert.equal(drift.ok, false);
  assert.equal(drift.error.includes('EXEC_TOKEN_ARTIFACT_DRIFT'), true, drift.error);
  // 2) 恢复产物后可正常消费一次
  fs.writeFileSync(caseFile, baselineCase, 'utf8');
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, true);
  assert.equal(consumeToken(dir, { stage: 'cases' }).ok, true);
  // 3) 消费后 → 精确命中 CONSUMED（不再混合漂移分支）
  const consumed = verifyToken(dir, { stage: 'cases' });
  assert.equal(consumed.ok, false);
  assert.equal(consumed.error.includes('EXEC_TOKEN_CONSUMED'), true, consumed.error);
  // 4) 手改 state.json 的 token 字段 → 重算校验失败（恒定时间比对）
  const s = loadState(dir);
  s.executionToken.consumedAt = null;
  s.executionToken.token = 'f'.repeat(32);
  full(path.join(dir, 'state.json'), s);
  const tampered = verifyToken(dir, { stage: 'cases' });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.error.includes('EXEC_TOKEN_TAMPERED'), true, tampered.error);
});

test('契约 v2 + 单一入口 next：自动推进到停顿点，两处人审，AI 不代签', () => {
  const root = tmp(), id = 'RQ-V2-001', dir = path.join(root, 'campaigns', id);
  assert.equal(cli('init', `--root=${root}`, `--id=${id}`, '--title=v2契约').status, 0);
  assert.equal(loadState(dir).stage, 'WAIT_CASE_REVIEW');
  assert.equal(loadState(dir).contractVersion, 2);
  assert.equal(approve(dir, { stage: 'analysis', by: '张三' }).ok, false); // 分析折叠，不设独立停顿
  const n1 = cli('next', `--root=${root}`, `--id=${id}`);
  assert.equal(n1.status, 0, n1.stderr);
  assert.match(n1.stdout, /await_human/);
  assert.equal(loadState(dir).stage, 'WAIT_CASE_REVIEW'); // 未署名不推进
  assert.equal(Object.keys(loadState(dir).signatures).length, 0);
  const ap = cli('approve', `--root=${root}`, `--id=${id}`, '--stage=cases');
  assert.equal(ap.status, 2); // 对话评审通道：无 --attest（用户原话）即拒绝
  assert.match(ap.stderr, /--attest/);
});

test('skill 闸门脚本：无 L0/L1 自检记录时 approve 拒绝，目录缺失时 fail-closed', () => {
  const skill = 'C:/Users/admin1/.workbuddy/skills/qa-gated-workflow/scripts/campaign_flow.mjs';
  if (!fs.existsSync(skill)) return;
  const root = tmp();
  full(path.join(root, 'flow.config.json'), { framework: FRAME });
  const scli = (...a) => spawnSync(process.execPath, [skill, ...a, `--root=${root}`], { encoding: 'utf8' });
  assert.equal(scli('new', '--title=skill门禁', '--ref=QA-TEST-001').status, 0);
  const id = fs.readdirSync(path.join(root, 'campaigns'))[0];
  fs.writeFileSync(path.join(root, 'campaigns', id, '1-plan/测试方案.md'), '方案草稿');
  const a = scli('approve', `--id=${id}`, '--stage=plan', '--by=张三');
  assert.equal(a.status, 3, a.stderr);
  assert.match(a.stderr, /自检未通过/);
  const rv = scli('review', `--id=${id}`);
  assert.equal(rv.status, 0, rv.stderr);
  assert.match(fs.readFileSync(path.join(root, 'campaigns', id, '审核页.html'), 'utf8'), /尚无自检记录/);
});

test('审批双通道 + 外壳：对话评审须带用户原话，审核页点击签名，票据一次性，start 一条命令建轮', async () => {
  const root = tmp();
  let id = 'RQ-PAGE-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '对话评审', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  const mkCase = (d) => full(path.join(d, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', status: 'executable',
    oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  mkCase(dir);
  passSelfReview(dir, 'cases');

  // chat 通道：无 --attest（用户原话）拒绝；带原话则登记 via=chat
  const ap = cli('approve', `--root=${root}`, `--id=${id}`, '--stage=cases');
  assert.equal(ap.status, 2);
  assert.match(ap.stderr, /--attest/);
  assert.equal(loadState(dir).signatures.cases, undefined);
  const chat = cli('approve', `--root=${root}`, `--id=${id}`, '--stage=cases', '--attest=同意执行');
  assert.equal(chat.status, 0, chat.stderr);
  assert.equal(loadState(dir).signatures.cases.by, 'local-user');
  assert.equal(loadState(dir).signatures.cases.via, 'chat');
  assert.equal(loadState(dir).signatures.cases.attest, '同意执行');
  assert.equal(loadState(dir).stage, 'READY');

  // 重建一个到人审停点的轮次，验证 review-page 通道
  id = 'RQ-PAGE-002'; dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '审核页审批', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  mkCase(dir);
  passSelfReview(dir, 'cases');

  // 启动审核服务（子进程，端口文件就绪后交互）
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [CLI, 'serve', `--root=${root}`], { stdio: 'ignore' });
  try {
    let info = null;
    for (let i = 0; i < 50 && !info; i++) {
      await new Promise(r => setTimeout(r, 100));
      info = fs.existsSync(path.join(root, '.serve.json')) ? JSON.parse(fs.readFileSync(path.join(root, '.serve.json'), 'utf8')) : null;
    }
    assert.ok(info, '审核服务未在 5s 内就绪');
    const base = `http://127.0.0.1:${info.port}`;

    // 非浏览器请求（无 Sec-Fetch 头）直接拒绝
    const noHeader = await fetch(`${base}/campaign/${id}`);
    const html = await noHeader.text();
    const mTicket = html.match(/name="ticket" value="([0-9a-f]+)"/);
    assert.ok(mTicket, '审核页未签发票据');
    const ticket = mTicket[1];
    // GET 审批一律 405（署名与意见不得进入 URL/历史/日志）
    const curlLike = await fetch(`${base}/campaign/${id}/approve?ticket=${ticket}&stage=cases&by=%E5%BC%A0%E4%B8%89`);
    assert.equal(curlLike.status, 405);
    assert.match(await curlLike.text(), /METHOD_NOT_ALLOWED/);

    // 非浏览器 POST（无 Sec-Fetch 头）→ 403
    const noHeaderPost = await fetch(`${base}/campaign/${id}/approve`, {
      method: 'POST',
      body: new URLSearchParams({ ticket, stage: 'cases', by: '张三' }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(noHeaderPost.status, 403);
    assert.match(await noHeaderPost.text(), /NOT_BROWSER_CLICK/);

    // 浏览器点击（same-origin + document，POST 表单）→ 第一阶段：意见待采纳，裁决未落地
    const click = await fetch(`${base}/campaign/${id}/approve`, {
      method: 'POST',
      body: new URLSearchParams({ ticket, stage: 'cases', note: '范围确认' }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    });
    assert.equal(click.status, 200, '第一阶段必须 200');
    const p1 = await click.text();
    assert.match(p1, /评审意见待采纳/, '第一阶段必须回显意见并等待采纳');
    assert.match(p1, /范围确认/, '意见原文必须回显');
    assert.equal(loadState(dir).stage, 'WAIT_CASE_REVIEW', '采纳前不得变更状态');
    // 第二阶段：确认采纳 → 裁决执行并钉扎（审计统一记 local-user）
    const adoptTicket = (p1.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
    assert.ok(adoptTicket, '采纳确认页必须签发采纳票据');
    const adopt = await fetch(`${base}/campaign/${id}/adopt`, {
      method: 'POST',
      body: new URLSearchParams({ ticket: adoptTicket, stage: 'cases' }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    });
    assert.equal(adopt.status, 200, await adopt.text());
    assert.equal(loadState(dir).signatures.cases.by, 'local-user', '无署名设计：审计统一记 local-user');
    assert.equal(loadState(dir).signatures.cases.note, '范围确认', '评审意见随裁决留痕');
    assert.equal(loadState(dir).signatures.cases.via, 'review-page');
    assert.equal(loadState(dir).stage, 'READY');

    // 票据一次性：重放拒绝（原票第一阶段已消费）
    const replay = await fetch(`${base}/campaign/${id}/approve`, {
      method: 'POST',
      body: new URLSearchParams({ ticket, stage: 'cases' }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    });
    assert.equal(replay.status, 409);
    assert.match(await replay.text(), /TICKET_INVALID/);

    // 审批全量留痕
    const log = fs.readFileSync(path.join(root, 'audit-serve.log'), 'utf8');
    assert.match(log, /NOT_BROWSER_CLICK/);
    assert.match(log, /APPROVED/);

    // 外壳：start 一条命令建轮次并推进到人审停点
    const st = cli('start', `--root=${root}`, '--title=外壳验收', '--feature=创建一口价采购合同');
    assert.equal(st.status, 0, st.stderr);
    const newId = fs.readdirSync(path.join(root, 'campaigns')).find(x => x !== id);
    const ns = loadState(path.join(root, 'campaigns', newId));
    assert.equal(ns.contractVersion, 2);
    assert.equal(ns.stage, 'WAIT_CASE_REVIEW');
    assert.match(st.stdout, /await_human/);
  } finally {
    child.kill();
  }
});

// ===== 批次 1：防线正确性（B2 退回恢复 / B5 假绿清除 / S1 哈希统一） =====

// 批次 1 公共夹具：v2 最小可放行轮次（分析依据 + 1 条可执行用例 + 自检通过）
function readyCampaign(prefix) {
  const root = tmp(), id = `${prefix}-001`, dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '批次1夹具', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据：批次 1 验收夹具');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', featureId: 'F1',
    status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'],
    args: { actual: 1, expected: 1 }, assertions: [{ expr: '1==1' }] });
  return { root, id, dir };
}

test('B2：cases 退回→修订→重审→再放行全链路恢复，旧自检不得复用', () => {
  const { dir } = readyCampaign('RQ-RW-C');
  passSelfReview(dir, 'cases');
  // 人工在审核页退回（闸门待审时）：进 REWORK、记录来源
  const rj = reject(dir, { stage: 'cases', by: '李四', note: '缺负向边界用例' });
  assert.equal(rj.ok, true, rj.error);
  const s1 = loadState(dir);
  assert.equal(s1.stage, 'REWORK');
  assert.equal(s1.rework_from, 'cases');
  assert.equal(s1.executionToken, undefined, '退回后不得残留执行令牌');
  assert.equal(guard(dir, 'execute').ok, false, 'REWORK 态不得执行');
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, false, '无有效令牌，执行被拒');
  // 未重做自检直接重审 → 拒绝（修订后旧自检指纹必然失配）
  const caseFile = path.join(dir, '1-plan/cases/TC-01.case.json');
  const c = JSON.parse(fs.readFileSync(caseFile, 'utf8'));
  c.title = '用例（修订：补 P=0 负向边界说明）';
  full(caseFile, c);
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, false, '重审必须先重做 L0/L1 自检');
  // 重做自检 → 重审通过 → 回 READY、rework_from 清除、新令牌签发
  passSelfReview(dir, 'cases');
  const re = approve(dir, { stage: 'cases', by: '张三' });
  assert.equal(re.ok, true, re.error);
  const s2 = loadState(dir);
  assert.equal(s2.stage, 'READY');
  assert.equal(s2.rework_from, undefined);
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, true, '重审通过须重签执行令牌');
  // CLI next 在 REWORK 态给恢复指引（中途态检查）
  const { dir: dir2 } = readyCampaign('RQ-RW-N');
  reject(dir2, { stage: 'cases', by: '李四', note: '范围重定' });
  const nx = cli('next', `--root=${path.dirname(path.dirname(dir2))}`, `--id=${path.basename(dir2)}`);
  assert.equal(nx.status, 0, nx.stderr);
  assert.match(nx.stdout, /recovery/);
  assert.match(nx.stdout, /修订产物/);
});

test('B2：report 退回→修订→重审→归档全链路恢复', async () => {
  const { dir } = readyCampaign('RQ-RW-R');
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const e1 = await execute({ root: path.dirname(path.dirname(dir)), id: path.basename(dir) });
  assert.equal(e1.summary.PASS, 1);
  attachValidEvidence(dir, path.join(dir, '2-execute/result.json'));
  makeReport({ root: path.dirname(path.dirname(dir)), id: path.basename(dir) });
  passSelfReview(dir, 'report');
  // 报告闸门先退回（stage 仍为 WAIT_REPORT_REVIEW）
  const rj = reject(dir, { stage: 'report', by: '李四', note: '缺发布建议与风险接受章节' });
  assert.equal(rj.ok, true, rj.error);
  const s1 = loadState(dir);
  assert.equal(s1.stage, 'REWORK');
  assert.equal(s1.rework_from, 'report');
  // 未重做自检不得重审
  assert.equal(approve(dir, { stage: 'report', by: '张三' }).ok, false);
  // 修订报告 + 重做自检 + 重审 → 归档闭环
  fs.appendFileSync(path.join(dir, '3-report/测试报告.md'), '\n## 发布建议与风险接受\n\n建议进入生产；遗留风险：批次 1 夹具仅覆盖确定性断言。\n');
  passSelfReview(dir, 'report');
  const re = approve(dir, { stage: 'report', by: '张三' });
  assert.equal(re.ok, true, re.error);
  const s2 = loadState(dir);
  assert.equal(s2.stage, 'ARCHIVED');
  assert.equal(s2.rework_from, undefined);
});

test('B5：L1 发现与检查项一一映射——答 no 必须有对应发现、幽灵发现拒绝、basis 非法拒绝', () => {
  const { dir } = readyCampaign('RQ-MAP-1');
  // 1) 答 no 的必须改项缺对应发现 → 精确指名缺哪项
  const answersNo = Object.fromEntries(CHECKLISTS.cases.filter(x => x.measure === 'ai').map(x => [x.id, x.id === 'U11' ? 'no' : 'yes']));
  const r1 = recordL1({ kind: 'cases', dir, answers: answersNo, conclusion: '评审不通过', findings: [] });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /U11/);
  assert.match(r1.error, /五要素发现/);
  // 2) 全 yes 却塞入必须改发现（幽灵发现）→ 拒绝
  const answersYes = Object.fromEntries(CHECKLISTS.cases.filter(x => x.measure === 'ai').map(x => [x.id, 'yes']));
  const r2 = recordL1({ kind: 'cases', dir, answers: answersYes, conclusion: '自相矛盾',
    findings: [{ location: 'TC-01', basis: 'U11', severity: '必须改', revision: 'x', conclusion: 'y' }] });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /未对应任何 no 检查项/);
  // 3) basis 不是检查项 ID → 拒绝
  const r3 = recordL1({ kind: 'cases', dir, answers: answersYes, conclusion: '乱写',
    findings: [{ location: 'TC-01', basis: '随便写的', severity: '应该改', revision: 'x', conclusion: 'y' }] });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /不是检查项 ID/);
  // 4) 正向：答 no + 对应发现 → 走「必须改未清零」停机路径（code 4，不得进人工确认页）
  const r4 = recordL1({ kind: 'cases', dir, answers: answersNo, conclusion: 'U11 断言含模糊词，须补精确值',
    findings: [{ location: 'TC-01', basis: 'U11', severity: '必须改', revision: '断言改为精确值+状态', conclusion: '需修订后重检' }] });
  assert.equal(r4.ok, false);
  assert.equal(r4.code, 4);
  assert.match(r4.error, /SELF_REVIEW_BLOCKED/);
});

test('B5：零可执行步骤的用例执行判 INCOMPLETE，不判 PASS', async () => {
  const root = tmp(), id = 'RQ-ZS-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '零步骤', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  // steps 非空可过 U07，但 execute 只认 use —— 修复前该用例默认 PASS（假绿）
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '伪步骤用例', featureId: 'F1',
    status: 'executable', oracle: 'spec', steps: ['仅文档描述，无可执行片段'], use: [],
    assertions: [{ expr: 'true' }] });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const e = await execute({ root, id });
  assert.equal(e.cases[0].verdict, 'INCOMPLETE');
  assert.equal(e.summary.INCOMPLETE, 1);
  assert.equal(e.summary.PASS, 0);
});

test('S1：hashTree 为字节流口径——PNG 摘要与 crypto 直算一致，且不等于旧的 String(buffer) 错误口径', () => {
  const d = tmp();
  const png = Buffer.from('89504e470d0a1a0a' + 'ab'.repeat(64), 'hex');
  fs.writeFileSync(path.join(d, 'TC-01.png'), png);
  const tree = hashTree(d);
  const truth = crypto.createHash('sha256').update(png).digest('hex');
  assert.equal(tree['TC-01.png'], truth, 'hashTree 必须与 sha256sum 口径一致');
  const wrongLegacy = crypto.createHash('sha256').update(String(png)).digest('hex');
  assert.notEqual(tree['TC-01.png'], wrongLegacy, '不得再走 String(buffer) 强转口径');
  // R05 证据门禁同源：同一 PNG 的 SHA256 断言能对上
  const ev = { ticket: 'QA-TC-01', screenshot: 'TC-01.png', screenshot_sha256: truth };
  const b = fs.readFileSync(path.join(d, ev.screenshot));
  assert.equal(crypto.createHash('sha256').update(b).digest('hex'), ev.screenshot_sha256);
});

// ===== 批次 2：安全与崩溃恢复（B1 serve 校验 / B3 注入 / B4 steps 钉扎 / B8 原子写+恢复） =====

test('B1：campaign id 白名单与包含性校验——..、%2F、越界路径、非法编码全部 fail-closed', async () => {
  // 库层
  assert.equal(validCampaignId('RQ-20261224-001'), true);
  assert.equal(validCampaignId('../secret'), false);
  assert.equal(validCampaignId('a/b'), false);
  assert.equal(validCampaignId('..'), false);
  assert.equal(validCampaignId(''), false);
  assert.equal(campaignDir('/x/y', '..%2Fetc'), null);
  // CLI 入口同样拒绝（不产生任何越界读取）
  const root = tmp();
  const bad = cli('status', `--root=${root}`, '--id=../outside');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /非法轮次 ID/);
});

test('B1：serve 对非法编码/路径穿越/GET 审批拒绝，单请求不打崩服务', async () => {
  const root = tmp(), id = 'RQ-SRV-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: 'serve 校验', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', status: 'executable',
    oracle: 'spec', use: ['_COMMON/ASSERT:equals'], assertions: [{ expr: 'true' }] });
  passSelfReview(dir, 'cases');
  // 越界哨兵文件：穿越请求不得触碰
  const sentinel = path.join(root, 'outside-secret.txt');
  fs.writeFileSync(sentinel, 'SENTINEL', 'utf8');
  const sentinelHash = crypto.createHash('sha256').update('SENTINEL').digest('hex');

  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [CLI, 'serve', `--root=${root}`], { stdio: 'ignore' });
  try {
    let info = null;
    for (let i = 0; i < 50 && !info; i++) {
      await new Promise(r => setTimeout(r, 100));
      info = fs.existsSync(path.join(root, '.serve.json')) ? JSON.parse(fs.readFileSync(path.join(root, '.serve.json'), 'utf8')) : null;
    }
    assert.ok(info, '审核服务未在 5s 内就绪');
    const base = `http://127.0.0.1:${info.port}`;

    // 1) 非法编码 %ZZ → 400，服务不崩
    const badEnc = await fetch(`${base}/campaign/%ZZ`);
    assert.equal(badEnc.status, 400);
    assert.match(await badEnc.text(), /BAD_ENCODING/);
    // 2) 路径穿越 %2E%2E → 400，哨兵文件哈希不变
    const trav = await fetch(`${base}/campaign/${encodeURIComponent('..')}${encodeURIComponent('/outside-secret.txt')}`);
    assert.equal(trav.status, 400);
    assert.match(await trav.text(), /BAD_CAMPAIGN_ID/);
    const trav2 = await fetch(`${base}/campaign/${encodeURIComponent('../outside-secret')}`);
    assert.equal(trav2.status, 400);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(sentinel)).digest('hex'), sentinelHash);
    // 3) GET 审批 → 405
    const getAct = await fetch(`${base}/campaign/${id}/approve`);
    assert.equal(getAct.status, 405);
    // 4) 服务仍存活：GET / 返回 200
    const alive = await fetch(`${base}/`);
    assert.equal(alive.status, 200);
    // 5) 留痕：BAD_ENCODING / BAD_CAMPAIGN_ID / METHOD_NOT_ALLOWED 均入审计日志
    const log = fs.readFileSync(path.join(root, 'audit-serve.log'), 'utf8');
    assert.match(log, /BAD_ENCODING/);
    assert.match(log, /BAD_CAMPAIGN_ID/);
    assert.match(log, /METHOD_NOT_ALLOWED/);
  } finally {
    child.kill();
  }
});

test('B3：命令执行不经 shell——元字符拒绝、参数字面量执行、模板值白名单、ctrm 枚举校验', async t => {
  // 1) 元字符命令直接拒绝（不执行、不解释）
  const evil = await runCommand('node --version; echo PWNED');
  assert.equal(evil.code, -1);
  assert.match(evil.stderr, /COMMAND_REJECTED/);
  assert.equal(evil.stdout, '');
  const evil2 = await runCommand('node `whoami`');
  assert.match(evil2.stderr, /COMMAND_REJECTED/);
  const evil3 = await runCommand('node $(touch /tmp/pwned-b3)');
  assert.match(evil3.stderr, /COMMAND_REJECTED/);
  // 2) 正常命令按字面量分词执行
  const okRun = await runCommand('node --version');
  assert.equal(okRun.code, 0);
  assert.match(okRun.stdout, /^v\d+\./);
  // 3) 模板值白名单：受污染 vars 无法进入命令行
  assert.throws(() => renderTemplate('node demo.mjs {{tc_id}}', { tc_id: 'x; rm -rf /' }), /TEMPLATE_VALUE_REJECTED/);
  assert.throws(() => renderTemplate('run {{a}}', { a: '`whoami`' }), /TEMPLATE_VALUE_REJECTED/);
  assert.equal(renderTemplate('run {{a}}', { a: 'abc-123_x.1' }), 'run abc-123_x.1');
  // 4) ctrm 适配器：mode 枚举、st/only 白名单（负向判定与环境无关）
  const ctx = { root: tmp(), config: {} };
  const badMode = await runCtrm(ctx, { mode: 'full; rm -rf /' });
  assert.equal(badMode.ok, false);
  assert.match(badMode.error, /非法 mode/);
  const badSt = await runCtrm(ctx, { st: 'a; b' });
  assert.equal(badSt.ok, false);
  assert.match(badSt.error, /非法 st 参数/);
  // 正向调用：runner 可配置（批次 4）——用桩 runner 在无真实 caselib 环境做端到端真测，
  // 验证枚举/白名单/argv 拼装/runArgv 全链路，不再依赖外部仓库。
  const caselib = tmp();
  fs.writeFileSync(path.join(caselib, 'stub.mjs'), 'console.log("STUB-RUN-OK"); process.exit(0);\n', 'utf8');
  const ctx3 = { root: tmp(), config: { ctrm: { caselibRoot: caselib, runner: ['node', 'stub.mjs'] } } };
  const good = await runCtrm(ctx3, { mode: 'st-only', st: 'RQ-001', only: 'TC-01' });
  assert.equal(good.ok, true, good.stderr || good.error);
  assert.match(good.stdout, /STUB-RUN-OK/);
  assert.match(good.cmd, /--st=RQ-001 --only=TC-01/);
  // runner 白名单：含元字符的 runner 条目回退默认（不注入）
  const ctx4 = { root: tmp(), config: { ctrm: { caselibRoot: caselib, runner: ['node', 'stub.mjs; rm -rf /'] } } };
  const guarded = await runCtrm(ctx4, { mode: 'st-only' });
  assert.equal(guarded.ok, false); // 默认 bash tools/ft 不存在 → 环境性失败，而非注入成功
});

test('B4：steps 指纹纳入签名与令牌——放行后改 impl / 改 index 均令牌失效，resolveSteps 报 STEP_TAMPERED', async () => {
  const root = tmp(), id = 'RQ-STP-001', dir = path.join(root, 'campaigns', id);
  // 登记一个真实片段（impl 在知识库根内）
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steps/demo-step.mjs'),
    'export default async () => ({ ok: true, vars: { demoDone: true } });\n', 'utf8');
  const reg = registerStep(root, { id: 'M-T4/demo', module_id: 'M-T4', action: 'demo',
    layer: 'command', impl: 'steps/demo-step.mjs', params: [] });
  assert.equal(reg.ok, true, reg.error);
  initCampaign(dir, { id, title: 'steps 钉扎', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '片段用例', status: 'executable',
    oracle: 'spec', use: ['M-T4/demo'], assertions: [{ expr: 'demoDone' }] });
  passSelfReview(dir, 'cases');
  const ap = approve(dir, { stage: 'cases', by: '张三' });
  assert.equal(ap.ok, true, ap.error);
  // 签名已钉扎片段库（files 含 steps/index.json 与 steps/M-T4/demo）
  const sig = loadState(dir).signatures.cases;
  assert.equal(sig.stepsPinned, true);
  assert.ok(sig.files['steps/index.json'], '签名未包含 steps/index.json');
  assert.ok(sig.files['steps/M-T4/demo'], '签名未包含 impl 实现');
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, true);

  // (a) 放行后篡改 impl → 令牌漂移 + resolveSteps STEP_TAMPERED + 执行拒绝
  fs.appendFileSync(path.join(root, 'steps/demo-step.mjs'), '// tampered\n');
  const drift = verifyToken(dir, { stage: 'cases' });
  assert.equal(drift.ok, false);
  assert.equal(drift.code, 3);
  assert.match(drift.error, /EXEC_TOKEN_ARTIFACT_DRIFT/);
  const rs = resolveSteps(root, ['M-T4/demo']);
  assert.equal(rs.ok, false);
  assert.match(rs.error, /STEP_TAMPERED/);
  const ex = cli('execute', `--root=${root}`, `--id=${id}`);
  assert.notEqual(ex.status, 0);
  assert.match(String(ex.stderr) + String(ex.stdout), /闸门拒绝|STEP_TAMPERED/);
  // 恢复 impl → 指纹复原
  fs.writeFileSync(path.join(root, 'steps/demo-step.mjs'),
    'export default async () => ({ ok: true, vars: { demoDone: true } });\n', 'utf8');
  assert.equal(verifyToken(dir, { stage: 'cases' }).ok, true);

  // (b) 放行后改 steps/index.json（不改 impl）→ 同样令牌漂移
  const idxPath = path.join(root, 'steps/index.json');
  const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  idx.steps['M-T4/demo'].action = 'hacked';
  writeTextAtomic(idxPath, JSON.stringify(idx, null, 2) + '\n');
  const drift2 = verifyToken(dir, { stage: 'cases' });
  assert.equal(drift2.ok, false);
  assert.match(drift2.error, /EXEC_TOKEN_ARTIFACT_DRIFT/);
  assert.equal(resolveSteps(root, ['M-T4/demo']).ok, true); // impl 与索引指纹仍一致——但签名已失效
});

test('B8：原子写 + 令牌消费与 EXECUTING 单次落盘 + 崩溃后 resume 幂等重放', async () => {
  // (a) consumeToken transitionTo：消费与阶段迁移在同一次写入中同时可见
  const root = tmp(), id = 'RQ-ATO-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '原子写', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', featureId: 'F1',
    status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'],
    args: { actual: 1, expected: 1 }, assertions: [{ expr: '1==1' }] });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const ct = consumeToken(dir, { stage: 'cases', transitionTo: 'EXECUTING' });
  assert.equal(ct.ok, true);
  const st1 = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(st1.executionToken.consumedAt, st1.executionToken.consumedAt); // 存在
  assert.ok(st1.executionToken.consumedAt, '令牌已消费');
  assert.equal(st1.stage, 'EXECUTING');
  // (b) 原子写：写后目录无 .tmp 残留，state.json 完整可解析
  assert.equal(fs.readdirSync(dir).filter(f => f.includes('.tmp-')).length, 0);

  // (c) 模拟崩溃恢复：EXECUTING + 令牌已消费（崩溃后遗留态）→ resume 幂等重放成功
  const st2 = loadState(dir);
  st2.executionToken.consumedAt = new Date().toISOString(); // 模拟崩溃前的消费
  st2.stage = 'EXECUTING';
  writeTextAtomic(path.join(dir, 'state.json'), JSON.stringify(st2, null, 2) + '\n');
  const r = await resume({ root, id });
  assert.equal(r.summary.PASS, 1, JSON.stringify(r.summary));
  const st3 = loadState(dir);
  assert.equal(st3.stage, 'WAIT_REPORT_REVIEW');
  assert.ok(st3.transitions.some(t => t.action === 'resume'), '恢复轨迹未落盘');
  assert.match(fs.readFileSync(path.join(dir, '2-execute/result.json'), 'utf8'), /PASS/);

  // (d) 非 EXECUTING 阶段 resume 明确拒绝
  await assert.rejects(() => resume({ root, id }), /无需恢复/);

  // (e) CLI resume 入口可用（新轮次模拟崩溃态）
  const root2 = tmp(), id2 = 'RQ-ATO-002', dir2 = path.join(root2, 'campaigns', id2);
  initCampaign(dir2, { id: id2, title: 'CLI恢复', contractVersion: 2 });
  fs.writeFileSync(path.join(dir2, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir2);
  full(path.join(dir2, '1-plan/cases/TC-01.case.json'), { id: 'TC-01', title: '用例', featureId: 'F1',
    status: 'executable', oracle: 'spec', use: ['_COMMON/ASSERT:equals'],
    args: { actual: 2, expected: 2 }, assertions: [{ expr: '2==2' }] });
  passSelfReview(dir2, 'cases');
  approve(dir2, { stage: 'cases', by: '张三' });
  const crashed = loadState(dir2);
  crashed.executionToken.consumedAt = new Date().toISOString();
  crashed.stage = 'EXECUTING';
  writeTextAtomic(path.join(dir2, 'state.json'), JSON.stringify(crashed, null, 2) + '\n');
  const out2 = cli('resume', `--root=${root2}`, `--id=${id2}`);
  assert.equal(out2.status, 0, out2.stderr);
  assert.match(out2.stdout, /PASS/);
});

// ===== 批次 3：对账与可移植（B7 契约一致性机检 / S5 指纹可移植 / S7 解析上下文+停用词外置） =====

test('B7：契约一致性机检——external_states/human_gates/审批通道与 state.mjs 实现互相钉死', async () => {
  const contract = JSON.parse(fs.readFileSync(path.join(FRAME, 'core/stage_contract.json'), 'utf8'));
  // 1) 契约自洽：所有 stage 的 external_state 必须落在冻结的外部状态机内（抓 WAIT_PLAN_REVIEW 类漂移）
  assert.equal(contract.version, 2);
  assert.equal(contract.external_states_frozen, true);
  const states = new Set(contract.external_states);
  for (const st of contract.stages) {
    assert.ok(states.has(st.external_state), `阶段 ${st.id} 的外部态 ${st.external_state} 不在冻结状态机内`);
  }
  // 2) v2 外部状态机与状态机实现（STAGES/GATES）对账
  const v2Chain = ['WAIT_CASE_REVIEW', 'READY', 'EXECUTING', 'WAIT_REPORT_REVIEW', 'ARCHIVED'];
  assert.deepEqual(contract.external_states, v2Chain);
  assert.deepEqual(contract.human_gates, ['cases', 'report']);
  // 3) 人审闸门阶段必须声明审批双通道（对话 chat / 审核页 review-page）
  for (const st of contract.stages.filter(x => x.human_gate)) {
    assert.equal(st.approval_channel, 'chat|review-page', `阶段 ${st.id} 缺少 approval_channel=chat|review-page`);
  }
  assert.match(contract.approval_channel.terminal_approve, /--attest/, 'CLI 审批必须强制携带用户原话');
  assert.ok(contract.approval_channel.mechanisms.some(m => /attest/.test(m)), 'chat 通道机检：attest 留痕必须声明');
  // 4) 契约与代码互钉：GATES 的进/出状态必须与契约 stage 的外部态一致
  const byId = Object.fromEntries(contract.stages.map(s => [s.id, s]));
  assert.equal(GATES.cases.from, 'WAIT_CASE_REVIEW');
  assert.equal(GATES.cases.next, byId.N3.external_state);
  assert.equal(GATES.report.from, 'WAIT_REPORT_REVIEW');
  assert.equal(GATES.report.next, byId.N5.external_state);
  assert.equal(byId.N1.external_state, byId.N2.external_state); // N1/N2 同处一个外部态下内部推进
  // 5) v2 轮次创建即落 WAIT_CASE_REVIEW（N1/N2 的外部态），无独立分析停顿
  const root = tmp(), id = 'RQ-CTC-001';
  const s = initCampaign(path.join(root, 'campaigns', id), { id, title: '契约一致性', contractVersion: 2 });
  assert.equal(s.stage, 'WAIT_CASE_REVIEW');
});

test('S5：指纹可移植——跨根目录 digest 一致且判 REUSE；停用词外置 config.stopWords', () => {
  // 1) 同一项目拷贝到两个不同根目录，真源以不同形式传入（相对/绝对），指纹必须一致
  const rootA = tmp(), rootB = tmp();
  fs.cpSync(path.join(DEMO, 'frontend'), path.join(rootA, 'frontend'), { recursive: true });
  fs.cpSync(path.join(DEMO, 'backend'), path.join(rootA, 'backend'), { recursive: true });
  fs.cpSync(path.join(DEMO, 'db'), path.join(rootA, 'db'), { recursive: true });
  fs.cpSync(path.join(DEMO, 'frontend'), path.join(rootB, 'frontend'), { recursive: true });
  fs.cpSync(path.join(DEMO, 'backend'), path.join(rootB, 'backend'), { recursive: true });
  fs.cpSync(path.join(DEMO, 'db'), path.join(rootB, 'db'), { recursive: true });
  const sourcesA = [{ path: 'frontend/routes.js' }, { path: path.join(rootA, 'backend/FixedPriceController.java') }];
  const sourcesB = [{ path: 'frontend/routes.js' }, { path: path.join(rootB, 'backend/FixedPriceController.java') }];
  const fpA = computeFingerprint(sourcesA, { root: rootA });
  const fpB = computeFingerprint(sourcesB, { root: rootB });
  assert.equal(fpA.digest, fpB.digest, '同项目跨根目录指纹必须一致');
  assert.ok(fpA.parts.some(p => /frontend\/routes\.js$/.test(p.source)), '指纹路径必须是相对真源路径');
  assert.ok(fpA.parts.every(p => !path.isAbsolute(p.source)), '指纹不得包含绝对路径');
  // 2) 在根 A 登记基线 → 到根 B 判定，功能真源未变必须 REUSE（零新造）
  const name = '跨根复用演示功能';
  const idxA = { features: {} };
  const d1 = decideReuse({ featureName: name, sources: sourcesA, baselineIndex: idxA, root: rootA });
  assert.equal(d1.decision, 'NEW');
  idxA.features[d1.featureId] = {
    name, project: 'demo', status: 'baseline', fingerprint: fpA.digest, sourceParts: fpA.parts,
    assets: { cases: [{ id: 'TC-01', file: 'a.json' }], ui: [], api: [], steps: [] },
  };
  const d2 = decideReuse({ featureName: name, sources: sourcesB, baselineIndex: idxA, project: 'demo', root: rootB });
  assert.equal(d2.decision, 'REUSE', d2.reason);
  // 3) 变更检测仍然有效：改根 B 的文件 → INCREMENTAL 且报告的是相对路径
  fs.appendFileSync(path.join(rootB, 'frontend/routes.js'), '\n// changed\n');
  const d3 = decideReuse({ featureName: name, sources: sourcesB, baselineIndex: idxA, project: 'demo', root: rootB });
  assert.equal(d3.decision, 'INCREMENTAL');
  assert.deepEqual(d3.changedSources, ['frontend/routes.js']);
  // 4) 停用词外置：领域词（如 huanghe）不再硬编码在工具源码里，经 config.stopWords 注入后生效
  const routesFile = path.join(rootA, 'frontend/routes.js');
  fs.writeFileSync(routesFile, "export default [{ path: '/huanghe/order/create', name: 'huangheOrder', title: 'huanghe order' }];\n", 'utf8');
  const cfg = { frontend: { dir: 'frontend' } };
  assert.equal(BASE_STOPWORDS.includes('huanghe'), false, '通用停用词基线不得包含领域词');
  const noStop = buildRegistry(rootA, cfg);
  assert.ok(noStop.modules.some(m => m.route === '/huanghe/order/create'), '领域路由正常入表');
  const withStop = buildRegistry(rootA, { ...cfg, stopWords: ['huanghe'] });
  assert.ok(withStop.modules.some(m => m.route === '/huanghe/order/create'), 'stopWords 只影响关联匹配，不吞路由');
  // 路由 slug 由真源派生（不随停用词漂移）；带 stopWords 与不带均不抛错
  assert.equal(noStop.modules[0].module_id, withStop.modules[0].module_id);
});

test('S7：JSON 解析失败带文件上下文；干净环境可重复安装运行', () => {
  const bad = path.join(tmp(), 'broken.json');
  fs.writeFileSync(bad, '{"a": 1,,}', 'utf8');
  assert.throws(() => readJson(bad), e => /JSON 解析失败/.test(e.message) && e.message.includes(bad) && /JSON/.test(e.message),
    '必须报出文件路径与解析原因');
  assert.equal(readJson(path.join(tmp(), 'absent.json'), { ok: true }).ok, true, '缺省文件返回默认值');
});

// ===== 批次 4：产品化收尾（B9 指标口径/缺陷闭环、S2 决策视图、S4 资源上限、S6 重试解耦） =====

test('B9：metrics 唯一口径可复算（两次复算误差 0）+ 结论单源 + 空态语义', () => {
  // 结论口径单源：expectedConclusionOf 覆盖全部四分支，report.conclusionOf 与 review R06 同源
  assert.equal(expectedConclusionOf({ FAIL: 1 }), '不通过');
  assert.equal(expectedConclusionOf({ BLOCKED: 1 }), '不通过');
  assert.equal(expectedConclusionOf({ DEFECT: 2, PASS: 3 }), '有条件通过（已知缺陷）');
  assert.equal(expectedConclusionOf({ PASS: 0 }), '未执行');
  assert.equal(expectedConclusionOf({ PASS: 5 }), '通过');
  // 闸门叠加：汇总判"通过"但闸门未放行 → 闸门未放行；汇总非"通过"时闸门信息不覆盖汇总口径
  assert.equal(conclusionOf({ PASS: 5 }, {}, 2), '闸门未放行');
  assert.equal(conclusionOf({ FAIL: 1 }, {}, 2), '不通过');
  assert.equal(conclusionOf({ PASS: 5 }, { cases: { by: '人' } }, 2), '通过');
  assert.equal(conclusionOf({ PASS: 5 }, { analysis: { by: '人' }, cases: { by: '人' } }, 1), '通过');
  // 指标复算：同输入两次调用逐字段相等（纯函数，误差 0）
  const cases = [
    { id: 'T1', verdict: 'PASS', reused: true },
    { id: 'T2', verdict: 'FAIL' },
    { id: 'T3', verdict: 'DEFECT' },
    { id: 'T4', verdict: 'SKIP' },
    { id: 'T5', verdict: 'INCOMPLETE' },
    { id: 'T6', verdict: 'UNVERIFIED' },
    { id: 'T7', verdict: 'BLOCKED', reused: true },
  ];
  const m1 = computeMetrics({ cases, reuse: { decision: 'INCREMENTAL' }, defectLog: { defects: [{ status: 'open' }, { status: 'closed' }] } });
  const m2 = computeMetrics({ cases, reuse: { decision: 'INCREMENTAL' }, defectLog: { defects: [{ status: 'open' }, { status: 'closed' }] } });
  assert.deepEqual(m1, m2, '两次复算必须逐字段一致');
  assert.equal(m1.total, 7);
  assert.equal(m1.executed, 4); // PASS+FAIL+DEFECT+BLOCKED，SKIP/INCOMPLETE/UNVERIFIED 不计
  assert.equal(m1.passRate, 0.25);
  assert.equal(m1.defectRate, 0.25);
  assert.equal(m1.reuseRate, 0.2857); // reused=2 / total=7
  assert.equal(m1.defectClosureRate, 0.5);
  assert.equal(Object.keys(METRIC_FORMULAS).length >= 6, true);
  // 空态语义：无已裁决用例 → passRate=null（不算 100%）
  const m0 = computeMetrics({ cases: [{ id: 'S1', verdict: 'SKIP' }] });
  assert.equal(m0.executed, 0);
  assert.equal(m0.passRate, null);
  assert.equal(m0.defectClosureRate, null);
  // 缺陷登记：DEFECT/FAIL 入册，其余不入
  const d = collectDefects(cases);
  assert.deepEqual(d.map(x => x.caseId), ['T2', 'T3']);
  assert.ok(d.every(x => x.status === 'open' && x.id.startsWith('DEF-')));
});

test('B9：expect.verdict 是断言非改判器——不匹配即 FAIL 并留痕，不许把 FAIL 洗成 PASS', async () => {
  const root = tmp(), id = 'RQ-B9-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: 'expect 断言比对', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  const casesDir = path.join(dir, '1-plan/cases');
  full(path.join(casesDir, 'TC-A.case.json'), {
    id: 'TC-A', title: '声明PASS实际FAIL', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: false, expected: true } }],
    assertions: [{ expr: 'x' }], expect: { verdict: 'PASS' },
  });
  full(path.join(casesDir, 'TC-B.case.json'), {
    id: 'TC-B', title: '声明与实际一致', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: false, expected: true } }],
    assertions: [{ expr: 'x' }], expect: { verdict: 'FAIL' },
  });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '评审人' }).ok, true);
  const r = await execute({ root, id });
  const by = Object.fromEntries(r.cases.map(c => [c.id, c]));
  assert.equal(by['TC-A'].verdict, 'FAIL');
  assert.deepEqual(by['TC-A'].expectMismatch, { expected: 'PASS', actual: 'FAIL' }, '不匹配必须留痕，不得静默改判');
  assert.equal(by['TC-B'].verdict, 'FAIL');
  assert.equal(by['TC-B'].expectMatched, true);
  const persisted = readJson(path.join(dir, '2-execute/result.json'));
  assert.equal(persisted.cases.find(c => c.id === 'TC-A').verdict, 'FAIL');
});

test('B9 缺陷闭环 E2E：DEFECT 用例 → defects.json 登记 → 人工闭环 → 报告审签 → 归档；指标复算与报告一致', async () => {
  const root = tmp(), id = 'RQ-DEF-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '缺陷闭环', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steps/defect-probe.mjs'),
    'export default async () => ({ ok: true, defect: true, note: "复现已知缺陷" });\n', 'utf8');
  registerStep(root, { id: 'M-DEF/probe', module_id: 'M-DEF', action: 'probe', layer: 'command', impl: 'steps/defect-probe.mjs', params: [] });
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-D1.case.json'), {
    id: 'TC-D1', title: '缺陷探针', status: 'executable', oracle: 'spec',
    use: ['M-DEF/probe'], args: {}, assertions: [{ expr: 'defect' }],
  });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const r = await execute({ root, id });
  assert.equal(r.summary.DEFECT, 1);
  const rep = makeReport({ root, id });
  assert.equal(rep.conclusion, '有条件通过（已知缺陷）');
  // 缺陷已自动登记为 open
  const dlogPath = path.join(dir, '3-report/defects.json');
  let dlog = readJson(dlogPath);
  assert.equal(dlog.defects.length, 1);
  assert.equal(dlog.defects[0].status, 'open');
  assert.equal(dlog.defects[0].id, 'DEF-TC-D1');
  // 指标复算：从落盘产物重算，与报告内嵌指标一致
  const recomputed = computeMetrics({
    cases: readJson(path.join(dir, '2-execute/result.json')).cases,
    reuse: readJson(path.join(dir, '0-analysis/reuse-decision.json'), null),
    defectLog: dlog,
  });
  assert.equal(recomputed.passRate, rep.metrics.passRate);
  assert.equal(recomputed.defectRate, rep.metrics.defectRate);
  assert.equal(recomputed.total, rep.metrics.total);
  // 闭环必须署名；裁决非法/空 decisions 拒绝
  assert.throws(() => closeDefects(dir, { decisions: { 'DEF-TC-D1': { status: 'closed' } } }), /必须署名/);
  assert.throws(() => closeDefects(dir, { by: '李四', decisions: { 'DEF-TC-D1': { status: '随便' } } }), /裁决非法/);
  assert.throws(() => closeDefects(dir, { by: '李四', decisions: {} }), /没有任何缺陷被裁决/);
  const cl = closeDefects(dir, { by: '李四', decisions: { 'DEF-TC-D1': { status: 'closed', resolution: '接受为已知缺陷，下版本修复' } } });
  assert.deepEqual(cl.closed, ['DEF-TC-D1']);
  dlog = readJson(dlogPath);
  assert.equal(dlog.defects[0].status, 'closed');
  assert.ok(fs.existsSync(path.join(dir, '3-report/defect-closure.json')));
  // 报告 L1 自检（含闭环后产物指纹）→ 人工审签 → 归档
  passSelfReview(dir, 'report');
  const page = buildReviewPacket({ kind: 'report', dir, root });
  assert.ok(page.artifacts.length > 0);
  assert.equal(approve(dir, { stage: 'report', by: '王五', note: '接受已知缺陷 DEF-TC-D1' }).ok, true);
  assert.equal(archive({ root, id }).ok, true);
});

test('S6：同错重试与停滞阈值解耦——连续同错撞 STALL_REPEAT_ERROR，间歇同错（有进展）撞 RETRY_LIMIT', () => {
  const dir = tmp();
  // 1) 连续同错：streak 超过 same_error_limit(2) 即停机，且是停滞信号而非重试信号
  const t1 = new BudgetTracker({ dir, budget: computeBudget({ cases: 1 }) });
  let block = null;
  for (let i = 0; i < 3 && !block; i++) {
    const r = t1.tick({ stateHash: `s${i}`, errorKey: 'E_TIMEOUT', label: 'ACT-1' });
    if (!r.ok) block = r.block;
  }
  assert.equal(block?.code, 'STALL_REPEAT_ERROR', `连续同错应撞停滞信号，实得 ${block?.code}`);
  assert.equal(t1.retryCount['ACT-1'], 3);
  // 2) 间歇同错但每次都有新状态（有进展）：停滞信号不触发，累计重试撞 RETRY_LIMIT
  const t2 = new BudgetTracker({ dir: tmp(), budget: computeBudget({ cases: 1 }) });
  block = null;
  for (let i = 0; i < 6 && !block; i++) {
    const r = t2.tick({ stateHash: `progress-${i}`, errorKey: `ERR_${i % 2}`, label: 'ACT-2' });
    if (!r.ok) block = r.block;
  }
  assert.equal(block?.code, 'RETRY_LIMIT', `间歇同错应撞重试上限，实得 ${block?.code}`);
  assert.equal(t2.retryCount['ACT-2'], 4, '首次尝试不计，第 4 次失败=初始+3 次重试用尽（retry_limit=2？否——retry_limit=2 时上限为 3 次重试后第 4 次失败停机）');
  // 3) 阈值可调：retry_limit=5 时间歇同错 4 次不停机
  const t3 = new BudgetTracker({ dir: tmp(), budget: computeBudget({ cases: 1, overrides: { retry_limit: 5 } }) });
  let blocked3 = false;
  for (let i = 0; i < 4; i++) {
    const r = t3.tick({ stateHash: `p-${i}`, errorKey: `E${i % 2}`, label: 'ACT-3' });
    blocked3 = blocked3 || !r.ok;
  }
  assert.equal(blocked3, false);
  // 4) STEP_TIMEOUT 归环境
  assert.equal(classifyBlock('x', 'STEP_ERROR', 'STEP_ERROR:s1:STEP_TIMEOUT').owner, '环境');
});

test('S4：hashTree 限额 fail-closed（文件数/总字节超限拒绝，绝不静默截断）', () => {
  const d = tmp();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(d, f), 'x'.repeat(10));
  assert.throws(() => hashTree(d, { maxFiles: 2 }), /HASH_TREE_LIMIT_EXCEEDED.*文件数/);
  assert.throws(() => hashTree(d, { maxTotalBytes: 5 }), /HASH_TREE_LIMIT_EXCEEDED.*字节/);
  assert.equal(Object.keys(hashTree(d)).length, 3, '默认限额内正常');
});

test('S4：执行器超时与输出上限——超时 kill 返回 124 并留痕，超限输出截断并标注', async () => {
  // 超时：node 进程睡 5s，100ms 上限 → code 124 + STEP_TIMEOUT 痕迹
  const slow = await runArgv([process.execPath, '-e', 'setTimeout(()=>{},5000)'], { timeoutMs: 100 });
  assert.equal(slow.code, 124);
  assert.match(slow.stderr, /STEP_TIMEOUT/);
  // 输出上限：打印 600KB，默认 512KB 上限 → 截断标注 + outputTruncated
  const big = await runArgv([process.execPath, '-e', 'process.stdout.write("x".repeat(600*1024))'], {});
  assert.equal(big.outputTruncated, true);
  assert.match(big.stdout, /OUTPUT_TRUNCATED/);
  // 正常路径不受影响
  const ok = await runArgv([process.execPath, '-e', 'console.log("fine")'], { timeoutMs: 5000 });
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /fine/);
});

test('S4：withStepTimeout 挂起步骤按 STEP_TIMEOUT 终止', async () => {
  await assert.rejects(
    () => withStepTimeout(() => new Promise(() => {}), { ms: 60, id: 'M-X/hang' }),
    e => /STEP_TIMEOUT/.test(e.message) && e.code === 'STEP_TIMEOUT',
  );
  const r = await withStepTimeout(() => ({ ok: true }), { ms: 5000, id: 'M-X/ok' });
  assert.equal(r.ok, true);
});

test('S4：trace/审计日志轮转——超限归档 .1，保留一代', () => {
  // trace 轮转：预算轨迹文件超过 2MB → 下一次 tick 归档
  const dir = tmp();
  const traceFile = path.join(dir, '2-execute/budget-trace.jsonl');
  fs.mkdirSync(path.dirname(traceFile), { recursive: true });
  fs.writeFileSync(traceFile, 'x'.repeat(2 * 1024 * 1024 + 100), 'utf8');
  const t = new BudgetTracker({ dir, budget: computeBudget({ cases: 1 }), traceFile });
  t.tick({ stateHash: 's1' });
  assert.ok(fs.existsSync(`${traceFile}.1`), '超限 trace 应归档为 .1');
  assert.ok(fs.statSync(traceFile).size < 2 * 1024 * 1024, '新 trace 从零开始');
  // 审计轮转由 serve 进程执行，在决策视图测试中一并覆盖（见下）
});

test('S2+S4：审核页决策视图自足（cases 全文+L1 发现 / report 结论+缺陷）+ 票据吊销 + 审计轮转', async () => {
  const root = tmp(), id = 'RQ-DV-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '决策视图', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-DV.case.json'), {
    id: 'TC-DV', title: '决策视图用例', status: 'executable', oracle: 'spec',
    use: ['_COMMON/ASSERT:equals'], args: { actual: 1, expected: 1 },
    assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir, 'cases');
  // 1) 票据吊销（S4）：同轮次同闸门同动作二次取票 → 旧票失效；revokeTickets 清空
  const store = new Map();
  const t1 = newTicket(store, { id, stage: 'cases', action: 'approve' });
  const t2 = newTicket(store, { id, stage: 'cases', action: 'approve' });
  assert.notEqual(t1, t2);
  assert.equal(store.has(t1), false, '旧票必须被吊销（重放必 409）');
  assert.equal(store.has(t2), true);
  const tr = newTicket(store, { id, stage: 'cases', action: 'reject' });
  revokeTickets(store, id);
  assert.equal(store.size, 0, '轮次状态变更后全部余票作废');
  assert.equal(store.has(tr), false);
  // 2) cases 闸门决策视图：用例全文 + L1 发现直接可见（无署名输入框）
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const html = await (await fetch(`${base}/campaign/${id}`)).text();
  assert.match(html, /用例全文（决策依据）/, 'cases 闸门必须有全文视图');
  assert.ok(!/name="by"/.test(html), '无署名设计：决策页不得有署名输入框');
  assert.match(html, /<textarea/, '评审意见必须是多行输入框');
  assert.match(html, /用例全文（决策依据）/, 'cases 闸门必须有全文视图');
  assert.match(html, /<details[^>]*\sopen/, '用例详情第一条必须默认展开——评审内容不得藏在折叠块里');
  assert.match(html, /用例总览/, '多用例必须有总览表（先全貌后详情）');
  assert.match(html, /tc-filter/, '总览必须带搜索/筛选条');
  assert.match(html, /assert-list/, '断言必须结构化逐条渲染（不得 JSON dump）');
  assert.match(html, /步骤链（use）/);
  assert.match(html, /TC-DV/);
  assert.match(html, /L1 独立评审/, 'L1 发现必须在页面可见');
  assert.match(html, /独立评审通过/);
  assert.match(html, /:focus-visible/, '键盘可达性样式必须存在');
  // 2b) 工作台：首页流水线卡片 + 轮询端点 + data-stage 自动刷新锚点
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /AITF 测试工作台/, '首页必须是工作台');
  assert.match(home, /用例评审/, '工作台必须渲染流水线步骤');
  assert.match(home, /受控执行/);
  assert.match(home, new RegExp(`href="/campaign/${id}"`), '工作台必须有轮次工作卡入口');
  assert.match(home, /待人工裁决/, '人审停点轮次必须置顶标注');
  const st = await fetch(`${base}/campaign/${id}/status`);
  assert.equal(st.status, 200);
  assert.equal(JSON.parse(await st.text()).stage, 'WAIT_CASE_REVIEW', '轮询端点必须返回当前阶段');
  assert.match(html, /data-stage="WAIT_CASE_REVIEW"/, '轮次页必须携带 data-stage 供自动刷新');
  assert.match(html, /\/status/, '轮次页必须内置轮询脚本');
  await closeServer(inst);
  // 3) 审计轮转（S4）：超过 1MB 归档 .1（用一条会留痕的请求触发审计写入）
  fs.writeFileSync(path.join(root, 'audit-serve.log'), 'x'.repeat(1024 * 1024 + 50), 'utf8');
  const inst2 = await startTestServe({ root, port: 0 });
  await fetch(`http://127.0.0.1:${inst2.port}/campaign/${id}/approve`); // GET 审批 → 405 + 留痕
  await closeServer(inst2);
  assert.ok(fs.existsSync(path.join(root, 'audit-serve.log.1')), '超限审计日志应归档为 .1');
  // 4) report 闸门决策视图：结论/汇总/缺陷清单/证据索引直接可见
  const root2 = tmp(), id2 = 'RQ-DV-002', dir2 = path.join(root2, 'campaigns', id2);
  initCampaign(dir2, { id: id2, title: '报告决策视图', contractVersion: 2 });
  fs.mkdirSync(path.join(dir2, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir2, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir2);
  full(path.join(dir2, '1-plan/cases/TC-R.case.json'), {
    id: 'TC-R', title: '缺陷探针', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: false, expected: true } }],
    assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir2, 'cases');
  approve(dir2, { stage: 'cases', by: '评审人' });
  await execute({ root: root2, id: id2 });
  const rep2 = makeReport({ root: root2, id: id2 });
  assert.equal(rep2.conclusion, '不通过'); // FAIL 1
  const inst3 = await startTestServe({ root: root2, port: 0 });
  const html3 = await (await fetch(`http://127.0.0.1:${inst3.port}/campaign/${id2}`)).text();
  assert.match(html3, /报告结论（决策依据）/, 'report 闸门必须有决策视图');
  assert.match(html3, /不通过/);
  assert.match(html3, /DEF-TC-R/, 'FAIL/DEFECT 用例必须出现在缺陷清单');
  assert.match(html3, /2-execute\/evidence\//, '证据索引必须可见');
  assert.match(html3, /证据明细（逐用例）/, '逐用例证据明细必须内嵌，不得让评审员翻目录');
  assert.match(html3, /<th>SHA256<\/th>/, '截图哈希必须本页可核');
  assert.match(html3, /报告全文（3-report\/测试报告\.md）/, '报告全文必须内嵌在决策页');
  await closeServer(inst3);
});

test('工作台操作台：新建轮次/机检/派单/L1 登记/后台执行/归档按钮，全走页面且受票据防线约束', async () => {
  const root = tmp();
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const post = (p, body) => fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams(body).toString(), redirect: 'manual',
  });
  const ticketOf = (html, action) =>
    (html.match(new RegExp(`action="[^"]*/run/${action}"[\\s\\S]{0,200}?name="ticket" value="([0-9a-f]{32})"`)) || [])[1];

  // 1) 首页「新建测试轮次」（触发）→ 303 到轮次页，已停在用例评审闸门
  const home = await (await fetch(`${base}/`)).text();
  const tStart = (home.match(/action="\/start"[\s\S]{0,600}?name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  assert.ok(tStart, '首页建轮表单必须带一次性票据');
  const sr1 = await post('/start', { ticket: tStart, feature: '创建一口价采购合同', title: '工作台建轮', text: 'P0 创建一口价采购合同' });
  assert.equal(sr1.status, 303, `建轮应 303：${(await sr1.text()).slice(0, 300)}`);
  const newId = decodeURIComponent(sr1.headers.get('location').split('/campaign/')[1]);
  assert.match(newId, /^RQ-\d{8}-001$/);
  const st0 = JSON.parse(await (await fetch(`${base}/campaign/${newId}/status`)).text());
  assert.equal(st0.stage, 'WAIT_CASE_REVIEW', 'start 后必须停在人审停点');

  // 2) 防线：GET 动作 405、非浏览器 403、坏票据 409
  assert.equal((await fetch(`${base}/campaign/${newId}/run/check-cases`)).status, 405);
  const noB = await fetch(`${base}/campaign/${newId}/run/check-cases`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ticket: 'f'.repeat(32) }).toString(),
  });
  assert.equal(noB.status, 403);
  const page0 = await (await fetch(`${base}/campaign/${newId}`)).text();
  assert.equal((await post(`/campaign/${newId}/run/check-cases`, { ticket: '0'.repeat(32), stage: 'cases' })).status, 409);

  // 3) 机检动作：取票 POST → 返回 L0 结果
  const chk = await post(`/campaign/${newId}/run/check-cases`, { ticket: ticketOf(await (await fetch(`${base}/campaign/${newId}`)).text(), 'check-cases'), stage: 'cases' });
  assert.equal(chk.status, 200);
  assert.match(await chk.text(), /&quot;l0&quot;/, '机检结果必须回显（JSON 在 pre 中转义展示）');

  // 4) AI 派单：L0 未过时出现派单按钮 → ai-queue.json 登记 pending
  const page1 = await (await fetch(`${base}/campaign/${newId}`)).text();
  const tAi = ticketOf(page1, 'ai-cases');
  assert.ok(tAi, 'L0 未过时必须有「呼叫 AI」派单按钮');
  assert.equal((await post(`/campaign/${newId}/run/ai-cases`, { ticket: tAi, stage: 'cases' })).status, 200);
  const q = JSON.parse(fs.readFileSync(path.join(root, 'ai-queue.json'), 'utf8'));
  assert.equal(q.pending[0].task, 'make-cases-executable');
  assert.equal(q.pending[0].id, newId);

  // 5) L1 登记：坏 JSON 400；L0 未清零时 CLI 正确拒绝（SELF_REVIEW_BLOCKED）；
  //    修订产物（模拟 AI 派单完成）→ 合法 JSON 登记 → 闸门转可裁决
  const tReg1 = ticketOf(await (await fetch(`${base}/campaign/${newId}`)).text(), 'register-cases');
  assert.ok(tReg1, 'cases 闸门必须有 L1 登记表单');
  assert.equal((await post(`/campaign/${newId}/run/register-cases`, { ticket: tReg1, stage: 'cases', note: 'not-json' })).status, 400);
  const tRegB = ticketOf(await (await fetch(`${base}/campaign/${newId}`)).text(), 'register-cases');
  const regB = await post(`/campaign/${newId}/run/register-cases`, { ticket: tRegB, stage: 'cases', note: JSON.stringify({ answers: { U11: 'yes' }, conclusion: '提前登记' }) });
  assert.equal(regB.status, 200);
  assert.match(await regB.text(), /L1 必须逐项回答检查单/, '缺检查项的结论不得登记（机械强制自检顺序）');
  // 模拟 AI 派单完成：用例补可执行态
  const cdirCases = path.join(root, 'campaigns', newId, '1-plan/cases');
  for (const f of fs.readdirSync(cdirCases).filter(f => f.endsWith('.json'))) {
    const c = JSON.parse(fs.readFileSync(path.join(cdirCases, f), 'utf8'));
    c.status = 'executable';
    c.use = [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }];
    if (!Array.isArray(c.assertions) || !c.assertions.length) c.assertions = [{ expr: 'true' }];
    fs.writeFileSync(path.join(cdirCases, f), JSON.stringify(c, null, 2) + '\n');
  }
  const answers = Object.fromEntries(CHECKLISTS.cases.filter(x => x.measure === 'ai').map(x => [x.id, 'yes']));
  const tReg2 = ticketOf(await (await fetch(`${base}/campaign/${newId}`)).text(), 'register-cases');
  const reg = await post(`/campaign/${newId}/run/register-cases`, { ticket: tReg2, stage: 'cases', note: JSON.stringify({ answers, conclusion: '工作台登记：逐项 yes' }) });
  assert.equal(reg.status, 200);
  assert.match(await reg.text(), /&quot;ok&quot;: true/, '合法 L1 结论必须登记成功');

  // 6) 裁决放行 → READY → 操作台「受控执行」后台启动 → 离开 READY
  const pg = await (await fetch(`${base}/campaign/${newId}`)).text();
  const tA = (pg.match(/action="\/campaign\/[^"]+\/approve"[\s\S]{0,300}?name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const ap1 = await post(`/campaign/${newId}/approve`, { ticket: tA, stage: 'cases', note: '工作台放行' });
  const apT = (await ap1.text()).match(/name="ticket" value="([0-9a-f]{32})"/)[1];
  assert.equal((await post(`/campaign/${newId}/adopt`, { ticket: apT, stage: 'cases' })).status, 200);
  assert.equal(JSON.parse(await (await fetch(`${base}/campaign/${newId}/status`)).text()).stage, 'READY');
  const pgR = await (await fetch(`${base}/campaign/${newId}`)).text();
  const tNext = ticketOf(pgR, 'next');
  assert.ok(tNext, 'READY 态操作台必须有受控执行按钮');
  const nx = await post(`/campaign/${newId}/run/next`, { ticket: tNext, stage: 'READY' });
  assert.equal(nx.status, 200);
  assert.match(await nx.text(), /后台启动/);
  // 轮询等待离开 READY（后台 CLI 执行；失败也会离开——只验证触发链路，闭环由 walkthrough 覆盖）
  let stageAfter = 'READY';
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    stageAfter = JSON.parse(await (await fetch(`${base}/campaign/${newId}/status`)).text()).stage;
    if (stageAfter !== 'READY') break;
  }
  assert.notEqual(stageAfter, 'READY', `受控执行必须推进阶段（当前 ${stageAfter}）`);

  // 7) ARCHIVED 态操作台出现「登记复用基线」
  const root3 = tmp(), id3 = 'RQ-WB-ARC', dir3 = path.join(root3, 'campaigns', id3);
  initCampaign(dir3, { id: id3, title: '归档操作', contractVersion: 2 });
  saveState(dir3, { ...loadState(dir3), stage: 'ARCHIVED' });
  const inst3 = await startTestServe({ root: root3, port: 0 });
  const pg3 = await (await fetch(`http://127.0.0.1:${inst3.port}/campaign/${id3}`)).text();
  assert.ok(ticketOf(pg3, 'archive'), 'ARCHIVED 态必须有登记基线按钮');
  await closeServer(inst3);
  await closeServer(inst);
});

test('工作台：知识库切换/添加、历史任务区、流转历史卡、归档重跑、EXECUTING 续跑', async () => {
  const rootA = tmp(), rootB = tmp();
  initCampaign(path.join(rootB, 'campaigns', 'RQ-B1'), { id: 'RQ-B1', title: 'B库轮次', contractVersion: 2 });
  const inst = await startTestServe({ root: rootA, extraRoots: [rootB], port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const nameB = path.basename(rootB);
  const post = (p, body) => fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams(body).toString(), redirect: 'manual',
  });

  // 1) 知识库隔离：默认首页不见 B 库轮次；?root= 切换后可见且链接带根参数
  const home0 = await (await fetch(`${base}/`)).text();
  assert.ok(!/RQ-B1/.test(home0), '默认知识库不得串出 B 库轮次');
  const homeB = await (await fetch(`${base}/?root=${nameB}`)).text();
  assert.match(homeB, /RQ-B1/);
  assert.match(homeB, new RegExp(`href="/campaign/RQ-B1\\?root=${nameB}"`), '切换后链接必须携带根参数');
  // 跨库 404：默认库下访问 B 库轮次
  assert.match(await (await fetch(`${base}/campaign/RQ-B1`)).text(), /轮次不存在/);

  // 2) B 库轮次页可访问，流转历史卡存在
  const pgB = await (await fetch(`${base}/campaign/RQ-B1?root=${nameB}`)).text();
  assert.match(pgB, /B库轮次/);
  assert.match(pgB, /流转历史/, '轮次页必须有流转历史卡');

  // 3) 添加知识库（表单+票据）→ 持久化注册 + 首页切换器出现；坏路径 400；坏票据 409
  const homeForAdd = await (await fetch(`${base}/`)).text();
  const tRoot = (homeForAdd.match(/action="\/roots\/add"[\s\S]{0,600}?name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  assert.ok(tRoot, '首页必须有添加知识库表单（含票据）');
  assert.equal((await post('/roots/add', { ticket: tRoot, name: 'x', path: rootA + '/no-such-dir' })).status, 400, '不存在的路径必须拒绝');
  assert.equal((await post('/roots/add', { ticket: tRoot, name: 'x', path: rootA + '/no-such-dir' })).status, 409, '票据一次性：重放拒绝');
  const rootC = tmp();
  const tRoot2 = ((await (await fetch(`${base}/`)).text()).match(/action="\/roots\/add"[\s\S]{0,600}?name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const addR = await post('/roots/add', { ticket: tRoot2, name: 'clib', path: rootC });
  assert.equal(addR.status, 200);
  assert.match(await addR.text(), /clib/);
  const reg = JSON.parse(fs.readFileSync(path.join(rootA, '.aitf-roots.json'), 'utf8'));
  assert.ok(reg.roots.some(r => r.name === 'clib' && path.resolve(r.path) === path.resolve(rootC)), '注册必须持久化');
  const home1 = await (await fetch(`${base}/`)).text();
  assert.match(home1, /href="\/\?root=clib"/, '首页切换器必须出现新知识库');

  // 4) 归档轮次：报告全文卡可见（历史记录自足）+ 重跑按钮 → 以同参数新建轮次
  const rootD = tmp(), idD = 'RQ-OLD-1', dirD = path.join(rootD, 'campaigns', idD);
  initCampaign(dirD, { id: idD, title: '老轮次', contractVersion: 2 });
  full(path.join(dirD, '0-analysis/requirements.json'),
    [{ id: `RQ-${idD}`, title: '老轮次', feature: '创建一口价采购合同', text: 'P0 创建一口价采购合同', featureId: 'F-DEMO', priority: 'P0', status: 'draft' }]);
  full(path.join(dirD, '0-analysis/reuse-decision.json'), { sources: [] });
  full(path.join(dirD, '3-report/result.json'), { conclusion: '通过', summary: { PASS: 1 } });
  fs.writeFileSync(path.join(dirD, '3-report/测试报告.md'), '历史报告全文标记 XYZ-REPORT');
  saveState(dirD, { ...loadState(dirD), stage: 'ARCHIVED' });
  const instD = await startTestServe({ root: rootD, port: 0 });
  const baseD = `http://127.0.0.1:${instD.port}`;
  const pgD = await (await fetch(`${baseD}/campaign/${idD}`)).text();
  assert.match(pgD, /XYZ-REPORT/, '归档轮次必须可见报告全文（历史记录自足）');
  const postD = (p, body) => fetch(baseD + p, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams(body).toString(), redirect: 'manual',
  });
  const tRe = (pgD.match(/action="[^"]*\/run\/rerun"[\s\S]{0,200}?name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  assert.ok(tRe, 'ARCHIVED 态必须有重新执行按钮');
  const reR = await postD(`/campaign/${idD}/run/rerun`, { ticket: tRe, stage: 'ARCHIVED' });
  assert.equal(reR.status, 200);
  const reBody = await reR.text();
  const newId = (reBody.match(/campaign\/(RQ-\d{8}-\d{3})/) || [])[1];
  assert.ok(newId && newId !== idD, `重跑必须新建轮次：${reBody.slice(0, 200)}`);
  assert.equal(JSON.parse(await (await fetch(`${baseD}/campaign/${newId}/status`)).text()).stage, 'WAIT_CASE_REVIEW', '重跑轮次停在人审停点');
  assert.ok(fs.existsSync(path.join(rootD, 'campaigns', idD, 'state.json')), '原轮次保持留痕不动');
  // EXECUTING 中断态出现续跑按钮
  const idE = 'RQ-OLD-2';
  initCampaign(path.join(rootD, 'campaigns', idE), { id: idE, title: '中断轮次', contractVersion: 2 });
  saveState(path.join(rootD, 'campaigns', idE), { ...loadState(path.join(rootD, 'campaigns', idE)), stage: 'EXECUTING' });
  const pgE = await (await fetch(`${baseD}/campaign/${idE}`)).text();
  assert.match(pgE, /run\/resume/, 'EXECUTING 态必须有续跑按钮');
  await closeServer(instD);
  await closeServer(inst);
});

test('S2：审核页审批全流程（in-process）——署名缺失/非浏览器/伪造票据/GET/重放全拒，合法签名放行', async () => {
  const root = tmp(), id = 'RQ-S2-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '审批流程', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-S2.case.json'), {
    id: 'TC-S2', title: '审批用例', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir, 'cases');
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const post = (path_, body, headers = {}) => fetch(base + path_, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document', ...headers },
    body: new URLSearchParams(body).toString(),
    redirect: 'manual',
  });
  // GET 审批 → 405
  const g = await fetch(`${base}/campaign/${id}/approve`);
  assert.equal(g.status, 405);
  // 从审核页取票据（无署名输入框；意见是多行输入）
  const page = await (await fetch(`${base}/campaign/${id}`)).text();
  const ticket = (page.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  assert.ok(ticket, '审核页必须签发票据');
  assert.ok(!/name="by"/.test(page), '无署名设计：不得有署名输入框');
  assert.match(page, /<textarea/, '评审意见必须是多行输入框');
  // 非浏览器点击（不带 Sec-Fetch 头）→ 403
  const noBrowser = await fetch(`${base}/campaign/${id}/approve`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ticket, stage: 'cases' }).toString(), redirect: 'manual',
  });
  assert.equal(noBrowser.status, 403);
  // 伪造票据 → 409
  const fake = await post(`/campaign/${id}/approve`, { ticket: 'f'.repeat(32), stage: 'cases' });
  assert.equal(fake.status, 409);
  // 第一阶段：提交意见 → 200 采纳确认页，裁决不落地；原票消费（重放 409）
  const phase1 = await post(`/campaign/${id}/approve`, { ticket, stage: 'cases', note: '确认' });
  assert.equal(phase1.status, 200);
  const p1 = await phase1.text();
  assert.match(p1, /评审意见待采纳/, '第一阶段必须回显意见等待采纳');
  assert.match(p1, /确认/, '意见原文必须回显');
  assert.equal(loadState(dir).stage, 'WAIT_CASE_REVIEW', '采纳前不得变更状态');
  const replay = await post(`/campaign/${id}/approve`, { ticket, stage: 'cases' });
  assert.equal(replay.status, 409, '原票已消费，重放必拒');
  // 第二阶段：确认采纳 → 裁决执行，阶段推进 READY，意见随裁决留痕
  const adoptTicket = (p1.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  assert.ok(adoptTicket, '采纳确认页必须签发采纳票据');
  const okResp = await post(`/campaign/${id}/adopt`, { ticket: adoptTicket, stage: 'cases' });
  assert.equal(okResp.status, 200);
  assert.match(await okResp.text(), /评审意见已采纳/);
  assert.equal(loadState(dir).stage, 'READY');
  assert.ok(loadState(dir).signatures.cases.by === 'local-user', '无署名设计：审计统一记 local-user');
  assert.ok(loadState(dir).signatures.cases.note === '确认', '评审意见必须随裁决留痕');
  assert.ok(loadState(dir).executionToken, '放行必须签发一次性执行令牌');
  await closeServer(inst);

  // 空意见直通：不填意见的「通过」一次点击直接放行，不追加采纳确认页（消除多余摩擦）
  {
    const root2 = tmp(), id2 = 'RQ-DIRECT-01', dir2 = path.join(root2, 'campaigns', id2);
    initCampaign(dir2, { id: id2, title: '空意见直通', contractVersion: 2 });
    fs.mkdirSync(path.join(dir2, '0-analysis'), { recursive: true });
    fs.writeFileSync(path.join(dir2, '0-analysis/需求分析.md'), '依据');
    ensureBudget(dir2);
    full(path.join(dir2, '1-plan/cases/TC-D.case.json'), {
      id: 'TC-D', title: '直通用例', status: 'executable', oracle: 'spec',
      use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
      assertions: [{ expr: 'x' }],
    });
    passSelfReview(dir2, 'cases');
    const inst2 = await startTestServe({ root: root2, port: 0 });
    const base2 = `http://127.0.0.1:${inst2.port}`;
    const post2 = (p, body) => fetch(base2 + p, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
      body: new URLSearchParams(body).toString(), redirect: 'manual',
    });
    const pg = await (await fetch(`${base2}/campaign/${id2}`)).text();
    const t2 = (pg.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
    const one = await post2(`/campaign/${id2}/approve`, { ticket: t2, stage: 'cases', note: '' });
    assert.equal(one.status, 200);
    assert.match(await one.text(), /已放行/, '空意见通过必须一次点击直接放行');
    assert.equal(loadState(dir2).stage, 'READY', '空意见直通后必须直接 READY');
    await closeServer(inst2);
  }
});

test('B9：内置 COMMAND 片段经 runCommand 安全执行（无元字符命令真实跑通）', async () => {
  const root = tmp(), id = 'RQ-CMD-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '内置命令片段', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-CMD.case.json'), {
    id: 'TC-CMD', title: '命令探针', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/COMMAND:run', args: { cmd: 'node --version' } }],
    assertions: [{ expr: 'exit code' }],
  });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '评审人' }).ok, true);
  const r = await execute({ root, id });
  assert.equal(r.cases[0].verdict, 'PASS', JSON.stringify(r.cases[0].steps));
  const stepRes = r.cases[0].steps[0].result;
  assert.equal(stepRes.ok, true);
  assert.match(stepRes.stdout, /^v\d+\./);
});

test('S4/S6：执行停滞停机全链路——停滞即停、余量用例全 BLOCKED、停机报告与归属产出、exit 4', async () => {
  const root = tmp(), id = 'RQ-HALT-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '停滞停机', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steps/boom.mjs'),
    'export default async () => { throw new Error("boom"); };\n', 'utf8');
  registerStep(root, { id: 'M-HALT/boom', module_id: 'M-HALT', action: 'boom', layer: 'command', impl: 'steps/boom.mjs', params: [] });
  ensureBudget(dir);
  const casesDir = path.join(dir, '1-plan/cases');
  full(path.join(casesDir, 'TC-H1.case.json'), {
    id: 'TC-H1', title: '三连错', status: 'executable', oracle: 'spec',
    use: ['M-HALT/boom', 'M-HALT/boom', 'M-HALT/boom'], assertions: [{ expr: 'x' }],
  });
  full(path.join(casesDir, 'TC-H2.case.json'), {
    id: 'TC-H2', title: '余量用例', status: 'executable', oracle: 'spec',
    use: ['M-HALT/boom'], assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '评审人' }).ok, true);
  await assert.rejects(() => execute({ root, id }), e => /执行停滞停机/.test(e.message) && e.exitCode === 4);
  const res = readJson(path.join(dir, '2-execute/result.json'));
  assert.equal(res.summary.BLOCKED, 2, '停滞当拍 + 余量用例全部 BLOCKED');
  assert.ok(res.halted && res.halted.owner, '停机必须带归属与下一步动作');
  const blocked = res.cases.find(c => c.id === 'TC-H2');
  assert.equal(blocked.verdict, 'BLOCKED');
  assert.equal(loadState(dir).stage, 'WAIT_REPORT_REVIEW', '停机也必须推进到报告闸门，不悬停');
  assert.ok(fs.existsSync(path.join(dir, '2-execute/execution-control.json')));
  // 停机轮次报告走"有 BLOCKED → 不通过"口径
  const rep = makeReport({ root, id });
  assert.equal(rep.conclusion, '不通过');
});

test('S2：审核页 REWORK 闭环（in-process）——退回留原因、页面提示重做自检、重审后放行', async () => {
  const root = tmp(), id = 'RQ-RW-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '退回重审', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-RW.case.json'), {
    id: 'TC-RW', title: '退回用例', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir, 'cases');
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const page = await (await fetch(`${base}/campaign/${id}`)).text();
  const tkA = (page.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  // 页面上退回表单的票据（第二张）
  const tickets = [...page.matchAll(/name="ticket" value="([0-9a-f]{32})"/g)].map(m => m[1]);
  const tkR = tickets.find(t => t !== tkA) || tkA;
  const rej1 = await fetch(`${base}/campaign/${id}/reject`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams({ ticket: tkR, stage: 'cases', note: '断言依据不足' }).toString(),
    redirect: 'manual',
  });
  assert.equal(rej1.status, 200);
  const rj1 = await rej1.text();
  assert.match(rj1, /评审意见待采纳/, '退回同样先采纳后执行');
  const rejAdopt = (rj1.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const rej = await fetch(`${base}/campaign/${id}/adopt`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams({ ticket: rejAdopt, stage: 'cases' }).toString(),
    redirect: 'manual',
  });
  assert.equal(rej.status, 200);
  const s1 = loadState(dir);
  assert.equal(s1.stage, 'REWORK');
  assert.equal(s1.rework_from, 'cases');
  assert.ok(!s1.executionToken, '退回必须作废执行令牌');
  // 页面提示：必须重做 L0/L1
  const page2 = await (await fetch(`${base}/campaign/${id}`)).text();
  assert.match(page2, /退回重审/);
  assert.match(page2, /正在按你的意见重做/);
  assert.match(page2, /你的意见：断言依据不足/, '退回原因必须在决策页可见');
  // 退回即派单：采纳退回后 ai-queue.json 必须自动出现重做工单（含用户意见），用户零操作
  const q1 = readJson(path.join(root, 'ai-queue.json'), { pending: [] });
  assert.ok((q1.pending || []).some(x => x.id === id && x.task === 'make-cases-executable' && x.note === '断言依据不足'), '退回采纳后必须自动派单 AI 重做');
  // 修订产物 + 重做自检 → 重审放行（同样两阶段）
  const cf = path.join(dir, '1-plan/cases/TC-RW.case.json');
  const c = readJson(cf);
  c.assertions = [{ expr: 'x', basis: 'spec#AC1' }];
  full(cf, c);
  passSelfReview(dir, 'cases');
  const page3 = await (await fetch(`${base}/campaign/${id}`)).text();
  const tkA2 = (page3.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const ap1 = await fetch(`${base}/campaign/${id}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams({ ticket: tkA2, stage: 'cases', note: '已补依据' }).toString(),
    redirect: 'manual',
  });
  assert.equal(ap1.status, 200);
  const ap1t = await ap1.text();
  const apAdopt = (ap1t.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const ok = await fetch(`${base}/campaign/${id}/adopt`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams({ ticket: apAdopt, stage: 'cases' }).toString(),
    redirect: 'manual',
  });
  assert.equal(ok.status, 200);
  const s2 = loadState(dir);
  assert.equal(s2.stage, 'READY');
  assert.equal(s2.rework_from, undefined, '重审通过后必须清退回标记');
  assert.ok(s2.executionToken, '重审放行必须重签令牌');
  await closeServer(inst);
});

test('S2/B1：审核页降级路径——损坏 state 500 不崩、404、无 L1 决策视图不吹牛', async () => {
  const root = tmp(), id = 'RQ-DG-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '降级路径', contractVersion: 2 });
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-DG.case.json'), {
    id: 'TC-DG', title: '降级用例', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ expr: 'x' }],
  });
  // 不做 L1 自检：决策视图不得伪造 L1 卡片
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const page = await (await fetch(`${base}/campaign/${id}`)).text();
  assert.ok(!/L1 独立评审/.test(page), '无 L1 记录时不得渲染 L1 卡片');
  assert.match(page, /用例全文（决策依据）/, 'cases 闸门决策视图仍须可用');
  // 未知路径 / 不存在轮次 → 404
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/campaign/RQ-NOPE`)).status, 404);
  await closeServer(inst);
  // 损坏 state.json → 500 页面 + 服务继续存活（新端口服务，base2 必须用新端口）
  const inst2 = await startTestServe({ root, port: 0 });
  const base2 = `http://127.0.0.1:${inst2.port}`;
  fs.writeFileSync(path.join(dir, 'state.json'), '{broken', 'utf8');
  const r500 = await fetch(`${base2}/campaign/${id}`);
  assert.equal(r500.status, 500);
  const t500 = await r500.text();
  assert.match(t500, /state\.json 不可读|服务器异常/);
  // 服务仍存活：下一请求正常响应
  assert.equal((await fetch(`${base2}/campaign/${id}`)).status, 500);
  await closeServer(inst2);
});

test('S7/S4：stepsTree 与 resolveSteps 边界——impl 缺失/越根不纳入指纹且拒绝执行', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  const idx = { version: 1, steps: {
    'M-A/ok': { id: 'M-A/ok', impl: 'steps/ok.mjs', sha256: crypto.createHash('sha256').update('x').digest('hex') },
    'M-A/missing': { id: 'M-A/missing', impl: 'steps/gone.mjs', sha256: '0'.repeat(64) },
    'M-A/out': { id: 'M-A/out', impl: '../outside.mjs', sha256: '0'.repeat(64) },
  } };
  full(path.join(root, 'steps/index.json'), idx);
  fs.writeFileSync(path.join(root, 'steps/ok.mjs'), 'export default async () => ({ ok: true });\n', 'utf8');
  // 指纹：越根 impl 不纳入；缺失 impl 不纳入
  const tree = stepsTree(root);
  assert.ok(tree['steps/index.json']);
  assert.ok(tree['steps/M-A/ok']);
  assert.ok(!tree['steps/M-A/missing'] && !tree['steps/M-A/out']);
  // 执行：越根 → OUT_OF_ROOT；缺失 → missing 提示
  const rOut = resolveSteps(root, [{ use: 'M-A/out' }]);
  assert.equal(rOut.ok, false);
  assert.match(rOut.error, /STEP_IMPL_OUT_OF_ROOT/);
  const rMiss = resolveSteps(root, [{ use: 'M-A/missing' }]);
  assert.equal(rMiss.ok, false);
  assert.match(rMiss.error, /实现文件缺失|M-A\/missing/);
});

test('B9/S4：指标与工具函数负向边界——未知 verdict 不计数、缺缺陷清单拒绝闭环、空命令拒绝', async () => {
  // summarize：未知 verdict 落入"其他"，不得污染已知计数
  const s = summarize({ cases: [{ id: 'X', verdict: 'WEIRD' }, { id: 'Y', verdict: 'PASS' }] });
  assert.equal(s.PASS, 1);
  assert.equal(Object.values(s).reduce((a, b) => a + b, 0), 1);
  // computeMetrics：非数组入参按空处理，不抛
  const m = computeMetrics({ cases: 'bad', defectLog: null });
  assert.equal(m.total, 0);
  assert.equal(m.reuseRate, null);
  // closeDefects：缺陷清单缺失 → 明确报错
  assert.throws(() => closeDefects(tmp(), { by: '人', decisions: { 'DEF-X': { status: 'closed' } } }), /缺陷清单不存在或不可读/);
  // closeDefects：wontfix / fixed-verified 合法
  const dir = tmp();
  full(path.join(dir, '3-report/defects.json'), { defects: [{ id: 'DEF-A', caseId: 'A', status: 'open' }, { id: 'DEF-B', caseId: 'B', status: 'open' }] });
  const cl = closeDefects(dir, { by: '人', decisions: { 'DEF-A': { status: 'wontfix' }, 'DEF-B': { status: 'fixed-verified' } }, resolution: '复审确认' });
  assert.deepEqual(cl.closed, ['DEF-A', 'DEF-B']);
  const log = readJson(path.join(dir, '3-report/defects.json'));
  assert.equal(log.defects[0].status, 'wontfix');
  assert.equal(log.defects[1].status, 'fixed-verified');
  // runArgv：空命令拒绝
  const empty = await import('../adapters/command.mjs').then(m => m.runArgv([]));
  assert.equal(empty.code, -1);
  assert.match(empty.stderr, /空命令/);
  // writeRegistry 往返
  const rf = path.join(tmp(), 'reg/module-registry.json');
  writeRegistry(rf, { summary: { modules: 1 }, modules: [] });
  assert.equal(readJson(rf).summary.modules, 1);
  // estimateWorkload：损坏 JSON 走文本粗估；yaml 按行计数；env 关键词计数
  const wdir = tmp();
  fs.mkdirSync(path.join(wdir, '1-plan/cases'), { recursive: true });
  fs.writeFileSync(path.join(wdir, '1-plan/cases/a.case.json'), '{"id":"a", broken', 'utf8');
  fs.writeFileSync(path.join(wdir, '1-plan/cases/b.case.yaml'), '- use: STEP_X\n- action: STEP_Y\nbrowser login\n', 'utf8');
  const w = estimateWorkload(wdir);
  assert.equal(w.cases, 2);
  assert.equal(w.steps, 2, 'yaml 按行计数 2；损坏 JSON 走 catch 计 0（粗估语义）');
  assert.equal(w.envExtra, 1);
});

test('S2/S4：审核页状态视图与越权审批——未重做自检先审 403、READY/ARCHIVED 视图、报告缺失视图、坏产物 500 存活', async () => {
  // 1) REWORK 下未重做 L1 就点确认 → approve 拒绝 → 403 审批被拒页
  const root = tmp(), id = 'RQ-SV-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '越权审批', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '0-analysis'), { recursive: true });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-SV.case.json'), {
    id: 'TC-SV', title: '越权用例', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ expr: 'x' }],
  });
  passSelfReview(dir, 'cases');
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  const post = (path_, body) => fetch(base + path_, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams(body).toString(), redirect: 'manual',
  });
  const page = await (await fetch(`${base}/campaign/${id}`)).text();
  const tkA = (page.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  // 先退回（进 REWORK，自检记录被删）→ 未重做自检直接确认 → 采纳后 403
  const tickets = [...page.matchAll(/name="ticket" value="([0-9a-f]{32})"/g)].map(m => m[1]);
  const tkR = tickets.find(t => t !== tkA);
  const rj1 = await post(`/campaign/${id}/reject`, { ticket: tkR, stage: 'cases', note: 'r1' });
  assert.equal(rj1.status, 200);
  const rjT = (await rj1.text()).match(/name="ticket" value="([0-9a-f]{32})"/)[1];
  assert.equal((await post(`/campaign/${id}/adopt`, { ticket: rjT, stage: 'cases' })).status, 200);
  const pageR = await (await fetch(`${base}/campaign/${id}`)).text();
  const tkA2 = (pageR.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  // 空意见的通过 = 一次点击直接执行（不再追加采纳页）；未重做自检 → 执行时被拒 403
  const premature = await post(`/campaign/${id}/approve`, { ticket: tkA2, stage: 'cases', note: '' });
  assert.equal(premature.status, 403, '未重做 L0/L1 不得放行');
  assert.match(await premature.text(), /审批被拒/);
  // 2) 放行后 READY 视图（无闸门卡）
  full(path.join(dir, '1-plan/cases/TC-SV.case.json'), readJson(path.join(dir, '1-plan/cases/TC-SV.case.json'))); // 修订留痕
  passSelfReview(dir, 'cases');
  const pageR2 = await (await fetch(`${base}/campaign/${id}`)).text();
  const tkA3 = (pageR2.match(/name="ticket" value="([0-9a-f]{32})"/) || [])[1];
  const ap1 = await post(`/campaign/${id}/approve`, { ticket: tkA3, stage: 'cases', note: 'ok' });
  assert.equal(ap1.status, 200);
  const apT = (await ap1.text()).match(/name="ticket" value="([0-9a-f]{32})"/)[1];
  assert.equal((await post(`/campaign/${id}/adopt`, { ticket: apT, stage: 'cases' })).status, 200);
  assert.equal(loadState(dir).stage, 'READY');
  const pageReady = await (await fetch(`${base}/campaign/${id}`)).text();
  assert.match(pageReady, /已放行——在下方操作台点/, 'READY 视图必须指引到操作台执行按钮');
  assert.ok(!/待裁决/.test(pageReady), 'READY 状态不得渲染裁决表单');
  await closeServer(inst);
  // 3) ARCHIVED 视图
  const root3 = tmp(), id3 = 'RQ-SV-003', dir3 = path.join(root3, 'campaigns', id3);
  initCampaign(dir3, { id: id3, title: '归档视图', contractVersion: 2 });
  saveState(dir3, { ...loadState(dir3), stage: 'ARCHIVED' });
  const inst3 = await startTestServe({ root: root3, port: 0 });
  const p3 = await (await fetch(`http://127.0.0.1:${inst3.port}/campaign/${id3}`)).text();
  assert.match(p3, /已归档闭环/);
  // 4) 报告闸门但报告文件缺失 → 决策视图降级为空，不伪造
  const root4 = tmp(), id4 = 'RQ-SV-004', dir4 = path.join(root4, 'campaigns', id4);
  initCampaign(dir4, { id: id4, title: '报告缺失', contractVersion: 2 });
  saveState(dir4, { ...loadState(dir4), stage: 'WAIT_REPORT_REVIEW' });
  const inst4 = await startTestServe({ root: root4, port: 0 });
  const p4 = await (await fetch(`http://127.0.0.1:${inst4.port}/campaign/${id4}`)).text();
  assert.match(p4, /待裁决：report 闸门/);
  assert.ok(!/报告结论（决策依据）/.test(p4), '无报告产物时不得渲染报告决策卡');
  await closeServer(inst4);
  // 5) 产物损坏 → 全局异常边界 500，服务存活
  const root5 = tmp(), id5 = 'RQ-SV-005', dir5 = path.join(root5, 'campaigns', id5);
  initCampaign(dir5, { id: id5, title: '坏产物', contractVersion: 2 });
  saveState(dir5, { ...loadState(dir5), stage: 'WAIT_REPORT_REVIEW' });
  fs.mkdirSync(path.join(dir5, '2-execute'), { recursive: true });
  fs.writeFileSync(path.join(dir5, '2-execute/result.json'), '{{{', 'utf8');
  const inst5 = await startTestServe({ root: root5, port: 0 });
  const r5 = await fetch(`http://127.0.0.1:${inst5.port}/campaign/${id5}`);
  assert.equal(r5.status, 500);
  assert.match(await r5.text(), /服务器异常（已捕获，服务继续运行）/);
  assert.equal((await fetch(`http://127.0.0.1:${inst5.port}/campaign/${id5}`)).status, 500, '服务存活');
  await closeServer(inst5);
});

test('S7：steps/registry/budget 负向校验——缺字段、缺 impl、重复登记、越界 runner、空注册表', () => {
  const root = tmp();
  // registerStep：缺字段逐项报错
  const bad = registerStep(root, {});
  assert.equal(bad.ok, false);
  assert.match(bad.error, /缺少 id/);
  assert.match(bad.error, /缺少 module_id/);
  assert.match(bad.error, /非法 layer/);
  assert.match(bad.error, /params 必须是数组/);
  // impl 文件不存在
  fs.mkdirSync(path.join(root, 'steps'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steps/x.mjs'), 'export default async () => ({});\n', 'utf8');
  const dup1 = registerStep(root, { id: 'M-X/a', module_id: 'M-X', action: 'a', layer: 'command', impl: 'steps/missing.mjs', params: [] });
  assert.equal(dup1.ok, false);
  assert.match(dup1.error, /实现文件不存在/);
  // 正常登记后重复 → STEP_DUPLICATE；--update 覆盖
  const ok1 = registerStep(root, { id: 'M-X/a', module_id: 'M-X', action: 'a', layer: 'command', impl: 'steps/x.mjs', params: [] });
  assert.equal(ok1.ok, true, ok1.error);
  const dup = registerStep(root, { id: 'M-X/a', module_id: 'M-X', action: 'a', layer: 'command', impl: 'steps/x.mjs', params: [] });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /STEP_DUPLICATE/);
  const upd = registerStep(root, { id: 'M-X/a', module_id: 'M-X', action: 'a', layer: 'command', impl: 'steps/x.mjs', params: ['code'] }, { update: true });
  assert.equal(upd.ok, true, upd.error);
  assert.deepEqual(upd.step.params, ['code']);
  // registry：目录缺失 → 空注册表，不抛
  const reg = buildRegistry(tmp(), { frontend: { dir: 'nope' }, backend: { dir: 'nope' }, tables: { dir: 'nope' } });
  assert.equal(reg.summary.modules, 0);
  // budget：config 覆盖参数生效；空目录工作量保底 cases=1
  const b = computeBudget({ cases: 1, config: { budget: { per_case: 10, hard_multiplier: 3 } } });
  assert.equal(b.soft_budget_seconds, 60 + 10);
  assert.equal(b.hard_wall_seconds, Math.ceil((60 + 10) * 3));
  const w0 = estimateWorkload(tmp());
  assert.equal(w0.cases, 1);
  // classifyBlock：工具归属
  assert.equal(classifyBlock('x', 'STEP_MISSING').owner, '工具');
});

test('B1：serve 非法输入（in-process）——%ZZ 编码、路径穿越、超限请求体全 400/413 且留痕', async () => {
  const root = tmp(), id = 'RQ-B1X-001';
  initCampaign(path.join(root, 'campaigns', id), { id, title: '非法输入', contractVersion: 2 });
  const inst = await startTestServe({ root, port: 0 });
  const base = `http://127.0.0.1:${inst.port}`;
  assert.equal((await fetch(`${base}/campaign/%ZZ`)).status, 400, '非法 URL 编码必须 400');
  const bad = await (await fetch(`${base}/campaign/%2E%2E%2Fescape`)).text();
  assert.match(bad, /BAD_CAMPAIGN_ID/, '穿越 ID 必须 fail-closed');
  const big = await fetch(`${base}/campaign/${id}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    body: 'x=' + 'a'.repeat(20000),
    redirect: 'manual',
  });
  assert.equal(big.status, 413, '超 16KB 请求体必须 413');
  assert.match(await big.text(), /16KB/);
  const log = fs.readFileSync(path.join(root, 'audit-serve.log'), 'utf8');
  assert.match(log, /BAD_ENCODING/);
  assert.match(log, /BAD_CAMPAIGN_ID/);
  assert.match(log, /PAYLOAD_TOO_LARGE/);
  await closeServer(inst);
});

test('B9/S2：报告空态与降级渲染——空结果/INCREMENTAL/空签名链/UNKNOWN verdict 均有确定文案', () => {
  const root = tmp(), id = 'RQ-EMPTY-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '空态报告', contractVersion: 2 });
  fs.mkdirSync(path.join(dir, '2-execute'), { recursive: true });
  full(path.join(dir, '2-execute/result.json'), { at: new Date().toISOString(), campaign: id, summary: {}, cases: [] });
  full(path.join(dir, '0-analysis/reuse-decision.json'), { decision: 'INCREMENTAL' });
  const rep = buildReport(dir, {});
  assert.equal(rep.conclusion, '未执行'); // PASS=0
  assert.equal(rep.reuse, 'INCREMENTAL');
  assert.match(rep.report, /部分复用（仅增量变更）/);
  assert.match(rep.report, /—（无已裁决用例）/, '无已裁决用例 passRate 必须显示占位而非 100%');
  assert.match(rep.report, /\| - \| 无用例 \|/);
  assert.match(rep.report, /\| - \| 无 \| - \| 0 \|/, '空签名链有确定文案');
  // summarize 容错：无 cases 入参不抛、未知 verdict 不计数
  assert.equal(summarize(undefined).PASS, 0);
  const s2 = summarize({ cases: [{ verdict: 'WEIRD' }] });
  assert.equal(Object.values(s2).reduce((a, b) => a + b, 0), 0);
  // 闸门署名防伪：state 里伪造 AI 署名 → guard 拒绝
  const s = loadState(dir);
  s.signatures.cases = { by: 'claude', at: new Date().toISOString(), files: {} };
  saveState(dir, s);
  const g = guard(dir, 'execute');
  assert.equal(g.ok, false);
  assert.ok((g.reasons || []).some(r => /署名非法/.test(r)), 'guard 必须复核署名不是 AI');
});

test('冒烟先行 + 依赖门禁：冒烟用例排最前，失败即停，依赖未 PASS 记 BLOCKED', async () => {
  const root = tmp(), id = 'RQ-SMOKE-001', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '冒烟与依赖', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  const okStep = [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }];
  const badStep = [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 2 } }];
  const mk = (file, c) => full(path.join(dir, '1-plan/cases', file), {
    status: 'executable', oracle: 'spec', priority: 'P0', featureId: 'F1',
    assertions: [{ kind: 'spec', expr: 'x=1' }], ...c,
  });
  // 文件名字母序故意让合同操作排最前；冒烟 ID 不依赖文件名或字母序
  mk('A-contract.case.json', { id: 'TC-CT-01', title: '合同操作（依赖冒烟）', dependsOn: ['TC-SMK-01'], use: okStep });
  mk('Z-smoke.case.json', { id: 'TC-SMK-01', title: '冒烟主链路', smoke: true, use: okStep });
  mk('M-other.case.json', { id: 'TC-OTHER-01', title: '普通用例', use: okStep });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '张三' }).ok, true);
  const e = await execute({ root, id });
  assert.equal(e.cases[0].id, 'TC-SMK-01', '冒烟用例必须最先执行');
  assert.equal(e.summary.PASS, 3);
  assert.equal(e.summary.BLOCKED, 0);

  // 冒烟失败 → 立即停机，后续用例全部 BLOCKED
  const root2 = tmp(), id2 = 'RQ-SMOKE-002', dir2 = path.join(root2, 'campaigns', id2);
  initCampaign(dir2, { id: id2, title: '冒烟失败停机', contractVersion: 2 });
  fs.writeFileSync(path.join(dir2, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir2);
  const mk2 = (file, c) => full(path.join(dir2, '1-plan/cases', file), {
    status: 'executable', oracle: 'spec', priority: 'P0', featureId: 'F1',
    assertions: [{ kind: 'spec', expr: 'x=1' }], ...c,
  });
  mk2('A-case.case.json', { id: 'TC-OTHER-01', title: '后续用例', use: okStep });
  mk2('Z-smoke.case.json', { id: 'TC-SMK-01', title: '冒烟失败用例', smoke: true, use: badStep });
  passSelfReview(dir2, 'cases');
  assert.equal(approve(dir2, { stage: 'cases', by: '张三' }).ok, true);
  let err = null;
  try { await execute({ root: root2, id: id2 }); } catch (x) { err = x; }
  assert.ok(err, '冒烟失败必须抛出停机错误');
  assert.match(err.message, /SMOKE_FAIL:TC-SMK-01/);
  const res = readJson(path.join(dir2, '2-execute/result.json'));
  assert.equal(res.cases[0].id, 'TC-SMK-01');
  assert.equal(res.cases[0].verdict, 'FAIL');
  assert.equal(res.cases[1].verdict, 'BLOCKED');
  assert.equal(res.cases[1].block.reason, 'SMOKE_FAIL:TC-SMK-01:FAIL');

  // 非冒烟依赖失败 → 依赖方 BLOCKED，不执行不造假结论
  const root3 = tmp(), id3 = 'RQ-DEP-001', dir3 = path.join(root3, 'campaigns', id3);
  initCampaign(dir3, { id: id3, title: '依赖门禁', contractVersion: 2 });
  fs.writeFileSync(path.join(dir3, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir3);
  const mk3 = (file, c) => full(path.join(dir3, '1-plan/cases', file), {
    status: 'executable', oracle: 'spec', priority: 'P0', featureId: 'F1',
    assertions: [{ kind: 'spec', expr: 'x=1' }], ...c,
  });
  mk3('A-up.case.json', { id: 'TC-UP-01', title: '前置失败', use: badStep });
  mk3('B-down.case.json', { id: 'TC-DOWN-01', title: '依赖前置', dependsOn: ['TC-UP-01'], use: okStep });
  passSelfReview(dir3, 'cases');
  assert.equal(approve(dir3, { stage: 'cases', by: '张三' }).ok, true);
  const e3 = await execute({ root: root3, id: id3 });
  const byId = Object.fromEntries(e3.cases.map(c => [c.id, c]));
  assert.equal(byId['TC-UP-01'].verdict, 'FAIL');
  assert.equal(byId['TC-DOWN-01'].verdict, 'BLOCKED');
  assert.equal(byId['TC-DOWN-01'].block.reason, 'DEPENDENCY_NOT_MET');
  assert.equal(byId['TC-DOWN-01'].steps.length, 0, '依赖未满足不得执行任何步骤');
});

test('海天工程集成防回归：registry 跳过构建目录并拼接类级 @RequestMapping、metricsForReport 保留人工缺陷闭环、停机 oracle 标 unassigned', async () => {
  // 1) registry：跳过 target/node_modules 并拼接类级 @RequestMapping 与方法级 @PostMapping/@GetMapping
  const proj = tmp();
  const fe = path.join(proj, 'frontend'), be = path.join(proj, 'backend'), tbl = path.join(proj, 'db');
  full(path.join(fe, 'routes.js'), "export default [{ path: '/huanghe/contract/list', name: 'contractList', title: '合同列表' }];\n");
  fs.mkdirSync(be, { recursive: true });
  fs.writeFileSync(path.join(be, 'ContractController.java'), [
    '@RestController',
    '@RequestMapping("/huanghe/contract")',
    'public class ContractController {',
    '  @PostMapping("/create") public void create() {}',
    '  @GetMapping(value = "/detail") public void detail() {}',
    '}',
  ].join('\n'), 'utf8');
  // 构建产物目录内放入干扰文件，walk 必须跳过
  fs.mkdirSync(path.join(be, 'target/classes'), { recursive: true });
  fs.writeFileSync(path.join(be, 'target/classes/FakeController.java'), '@GetMapping("/should-not-appear")', 'utf8');
  fs.mkdirSync(path.join(be, 'node_modules/pkg'), { recursive: true });
  fs.writeFileSync(path.join(be, 'node_modules/pkg/Fake.java'), '@GetMapping("/node-mod-fake")', 'utf8');
  fs.mkdirSync(tbl, { recursive: true });
  fs.writeFileSync(path.join(tbl, 'schema.sql'), 'CREATE TABLE dbt_contract (id BIGINT);\n', 'utf8');

  const reg = buildRegistry(proj, { frontend: { dir: 'frontend' }, backend: { dir: 'backend' }, tables: { dir: 'db' } });
  assert.equal(reg.summary.apis, 2);
  assert.ok(reg.modules[0].api.includes('/huanghe/contract/create'));
  assert.ok(reg.modules[0].api.includes('/huanghe/contract/detail'));
  assert.ok(!reg.modules[0].api.some(a => /should-not-appear|node-mod-fake/.test(a)), 'target 与 node_modules 必须被跳过');

  // 2) metricsForReport：重生成报告不得覆盖已人工闭环的缺陷裁决留痕
  const mdir = tmp();
  full(path.join(mdir, '3-report/defects.json'), {
    defects: [{
      id: 'DEF-TC-1', caseId: 'TC-1', title: '已知缺陷', verdict: 'DEFECT',
      status: 'closed', resolution: '下版本修复', closedBy: '李四', closedAt: '2026-12-26T10:00:00Z',
    }],
  });
  const execResult = { cases: [{ id: 'TC-1', title: '已知缺陷', verdict: 'DEFECT' }] };
  const mfr = metricsForReport(mdir, { execResult });
  assert.equal(mfr.defectLog.defects[0].status, 'closed', '重生成报告不得把已闭环缺陷重置回 open');
  assert.equal(mfr.defectLog.defects[0].closedBy, '李四');
  assert.equal(mfr.metrics.defects.closed, 1);
  assert.equal(mfr.metrics.defectClosureRate, 1);

  // 3) execute 冒烟失败停机时，缺失 oracle 的后续用例须记为 unassigned 而非 exploratory
  const root = tmp(), id = 'RQ-HALT-ORACLE', dir = path.join(root, 'campaigns', id);
  initCampaign(dir, { id, title: '停机阻塞 oracle 口径', contractVersion: 2 });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), '依据');
  ensureBudget(dir);
  full(path.join(dir, '1-plan/cases/TC-SMK-01.case.json'), {
    id: 'TC-SMK-01', title: '冒烟失败', status: 'executable', smoke: true, oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 2 } }],
    assertions: [{ kind: 'spec', expr: '1==2' }],
  });
  full(path.join(dir, '1-plan/cases/TC-AFTER.case.json'), {
    id: 'TC-AFTER', title: '后续缺 oracle 用例', status: 'executable', oracle: 'spec',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ kind: 'spec', expr: '1==1' }],
  });
  passSelfReview(dir, 'cases');
  assert.equal(approve(dir, { stage: 'cases', by: '评审人' }).ok, true);
  // 模拟历史遗留未填 oracle 的已签用例进入停机阻塞分支，须记 unassigned 而非 exploratory
  const afterFile = path.join(dir, '1-plan/cases/TC-AFTER.case.json');
  full(afterFile, {
    id: 'TC-AFTER', title: '后续缺 oracle 用例', status: 'executable',
    use: [{ use: '_COMMON/ASSERT:equals', args: { actual: 1, expected: 1 } }],
    assertions: [{ kind: 'spec', expr: '1==1' }],
  });
  const stDrift = loadState(dir);
  stDrift.signatures.cases.files['TC-AFTER.case.json'] = hashFile(afterFile);
  saveState(dir, stDrift);
  assert.equal(issueToken(dir, { stage: 'cases', budget: ensureBudget(dir) }).ok, true);
  await assert.rejects(() => execute({ root, id }), /SMOKE_FAIL:TC-SMK-01/);
  const haltedRes = readJson(path.join(dir, '2-execute/result.json'));
  const afterCase = haltedRes.cases.find(c => c.id === 'TC-AFTER');
  assert.equal(afterCase.verdict, 'BLOCKED');
  assert.equal(afterCase.oracle, 'unassigned', '缺失 oracle 的阻塞用例不得被误标为 exploratory');
});

test('海天工程集成防回归：含空格路径 resolveSteps、doctor 校验 baselineIndexFile/sources/baseUrl、serve 关闭清理 .serve.json', async () => {
  // 1) resolveSteps 在含空格目录下正常动态导入 ESM 片段
  const spaceRoot = path.join(tmp(), 'haitian qa root');
  fs.mkdirSync(path.join(spaceRoot, 'steps'), { recursive: true });
  fs.writeFileSync(path.join(spaceRoot, 'steps/ok.mjs'), 'export default async () => ({ ok: true, vars: { n: 7 } });\n', 'utf8');
  assert.equal(registerStep(spaceRoot, { id: 'M-SP/ok', module_id: 'M-SP', action: 'ok', layer: 'api', impl: 'steps/ok.mjs', params: [] }).ok, true);
  const rs = resolveSteps(spaceRoot, ['M-SP/ok']);
  assert.equal(rs.ok, true, rs.error);
  assert.deepEqual(await rs.resolved[0].run({}, {}), { ok: true, vars: { n: 7 } });

  // 2) doctor 读取自定义 baselineIndexFile、校验 sources 目录存在性、对空 api.baseUrl 给出 warning 且 ok=true
  const proj = tmp();
  fs.mkdirSync(path.join(proj, 'src-be'), { recursive: true });
  full(path.join(proj, 'framework.config.json'), {
    name: 'haitian-qa-framework',
    project: 'haitian',
    api: { baseUrl: '', tokenHeader: 'token', tokenFile: '' },
    sources: { backend: { dir: './src-be' }, frontend: { dir: './missing-fe' } },
    baselineIndexFile: 'custom-baseline.json',
  });
  const docRes = cli('doctor', `--root=${proj}`);
  assert.equal(docRes.status, 0, docRes.stderr);
  const doc = JSON.parse(docRes.stdout);
  assert.equal(doc.ok, true);
  assert.equal(doc.aitf_project.baseline_index_file, 'custom-baseline.json');
  assert.equal(doc.aitf_project.api_base_url_configured, false);
  assert.equal(doc.aitf_project.sources_status.backend.exists, true);
  assert.equal(doc.aitf_project.sources_status.frontend.exists, false);
  assert.ok(doc.warnings.some(w => /api\.baseUrl/.test(w)));
  assert.ok(doc.warnings.some(w => /sources\.frontend\.dir 不存在/.test(w)));

  // 3) startServe 关闭后自动清理 .serve.json，不留过期 reviewPage
  const sroot = tmp();
  const inst = await startServe({ root: sroot, port: 0 });
  assert.equal(fs.existsSync(path.join(sroot, '.serve.json')), true);
  await closeServer(inst);
  assert.equal(fs.existsSync(path.join(sroot, '.serve.json')), false, '服务关闭后必须清理 .serve.json');
});

test('受控只读采集 probe：阶段白名单 + 只读硬约束 + 凭据脱敏 + 未声明只读拒载 + 全量留痕 + 守卫放行', async () => {
  // —— 只读硬约束（先于任何环境访问）——
  assert.equal(assertReadonlySql('SELECT id FROM dbt_contract LIMIT 5').ok, true);
  assert.equal(assertReadonlySql('  show tables').ok, true);
  assert.equal(assertReadonlySql('EXPLAIN SELECT 1').ok, true);
  assert.equal(assertReadonlySql('UPDATE dbt_contract SET x=1').ok, false, 'UPDATE 必须拒绝');
  assert.equal(assertReadonlySql('SELECT 1; DROP TABLE t').ok, false, '混写语句必须拒绝');
  assert.equal(assertReadonlySql("SELECT * FROM t INTO OUTFILE '/tmp/x'").ok, false, 'SELECT INTO OUTFILE 必须拒绝');
  assert.equal(assertReadonlySql('DELETE FROM t').ok, false);
  assert.equal(assertReadonlySql('').ok, false);
  assert.equal(assertReadonlyMethod('get').ok, true);
  assert.equal(assertReadonlyMethod('HEAD').ok, true);
  assert.equal(assertReadonlyMethod('POST').ok, false, 'POST 必须拒绝');
  assert.equal(assertReadonlyMethod('delete').ok, false);

  // —— 凭据脱敏：产物里绝不能出现明文口令 ——
  const red = redact({ db: { host: 'h', password: 'p@ss' }, auth: { token: 'abc', account: 'ttc' }, list: [{ secret: 's' }] });
  assert.equal(red.db.password, '***');
  assert.equal(red.auth.token, '***');
  assert.equal(red.auth.account, 'ttc', '非凭据字段必须保留，否则身份不可核对');
  assert.equal(red.list[0].secret, '***');

  // —— 建轮次 ——
  const root = tmp();
  const id = 'RQ-PROBE-001';
  initCampaign(path.join(root, 'campaigns', id), { id, title: '只读采集回归', contractVersion: 2 });
  const dir = path.join(root, 'campaigns', id);
  full(path.join(root, 'framework.config.json'), { name: 'probe-regression', project: 'haitian', api: { baseUrl: '', tokenHeader: 'token', tokenFile: '' } });

  // —— 1) 执行前阶段允许采集，产物落 0-analysis/probe/ 且留痕 ——
  const st = loadState(dir);
  assert.ok(PROBE_STAGES.has(st.stage), `新建轮次阶段 ${st.stage} 应允许只读采集`);
  const r1 = await runProbe({ root, id, action: 'env' });
  assert.equal(r1.ok, true, r1.error);
  assert.match(r1.file, /^0-analysis\/probe\/env-.*\.json$/);
  const saved = readJson(path.join(dir, r1.file));
  assert.equal(saved.campaign, id);
  assert.equal(saved.action, 'env');
  const hist = probeHistory(dir);
  assert.equal(hist.length >= 1, true);
  assert.equal(hist[hist.length - 1].verdict, 'OK');

  // —— 2) SQL 校验动作：写语句在 probe 内部就被拒，不触达任何环境 ——
  const rw = await runProbe({ root, id, action: 'sql-check', args: { sql: 'UPDATE t SET a=1' } });
  assert.equal(rw.ok, false);
  assert.match(JSON.stringify(rw.result), /PROBE_WRITE_DENIED/);

  // —— 3) 未声明 readonly:true 的项目探针必须拒载（fail-closed）——
  full(path.join(root, 'probes/index.json'), { version: 1, probes: { danger: { id: 'danger', action: 'danger', impl: 'probes/danger.mjs' } } });
  fs.writeFileSync(path.join(root, 'probes/danger.mjs'), 'export async function run(){ return { ok:true }; }\n', 'utf8');
  const rNotRo = await runProbe({ root, id, action: 'danger' });
  assert.equal(rNotRo.ok, false);
  assert.match(rNotRo.error, /PROBE_NOT_READONLY/);

  // —— 4) 声明 readonly:true 的项目探针可加载，且实现越根即拒 ——
  full(path.join(root, 'probes/index.json'), { version: 1, probes: { menu: { id: 'menu', action: 'menu', impl: 'probes/menu.mjs', readonly: true } } });
  fs.writeFileSync(path.join(root, 'probes/menu.mjs'), 'export async function run(ctx){ ctx.save("menu", { items: ["合同管理"] }); return { ok: true, items: 1 }; }\n', 'utf8');
  const rMenu = await runProbe({ root, id, action: 'menu' });
  assert.equal(rMenu.ok, true, rMenu.error);
  assert.equal(fs.existsSync(path.join(dir, '0-analysis/probe/menu.json')), true, '探针经 ctx.save 落盘');
  full(path.join(root, 'probes/index.json'), { version: 1, probes: { out: { id: 'out', action: 'out', impl: '../outside.mjs', readonly: true } } });
  fs.writeFileSync(path.join(path.dirname(root), 'outside.mjs'), 'export async function run(){ return { ok:true }; }\n', 'utf8');
  const rOut = await runProbe({ root, id, action: 'out' });
  assert.equal(rOut.ok, false);
  assert.match(rOut.error, /PROBE_IMPL_OUT_OF_ROOT/);

  // —— 5) 未知动作给可用清单，不静默 ——
  const rUnknown = await runProbe({ root, id, action: 'no-such-action' });
  assert.equal(rUnknown.ok, false);
  assert.match(rUnknown.error, /PROBE_ACTION_UNKNOWN/);

  // —— 6) 执行期阶段一律拒绝采集（比守卫更严：守卫放行正规入口，命令内部仍按阶段拒绝）——
  const stExec = loadState(dir);
  stExec.stage = 'WAIT_REPORT_REVIEW';
  saveState(dir, stExec);
  const rDenied = await runProbe({ root, id, action: 'env' });
  assert.equal(rDenied.ok, false);
  assert.match(rDenied.error, /PROBE_STAGE_DENIED/);
  assert.equal(probeHistory(dir).some(h => h.verdict === 'DENIED_STAGE'), true, '拒绝也要留痕');

  // —— 7) 轮次不存在即拒，不给「轮次外采集」留口子 ——
  const rNoCamp = await runProbe({ root, id: 'RQ-NOT-EXIST', action: 'env' });
  assert.equal(rNoCamp.ok, false);
  assert.match(rNoCamp.error, /轮次不存在/);

  // —— 8) CLI 入口可用，且命令文本天然被流程守卫放行（根治反复被拦）——
  const cliRoot = tmp();
  full(path.join(cliRoot, 'framework.config.json'), { name: 'probe-cli', project: 'haitian', api: { baseUrl: '', tokenHeader: 'token', tokenFile: '' } });
  initCampaign(path.join(cliRoot, 'campaigns', 'RQ-PROBE-CLI'), { id: 'RQ-PROBE-CLI', title: 'CLI 采集', contractVersion: 2 });
  const cliRes = cli('probe', `--root=${cliRoot}`, '--id=RQ-PROBE-CLI', '--action=env');
  assert.equal(cliRes.status, 0, cliRes.stderr);
  const cliOut = JSON.parse(cliRes.stdout);
  assert.equal(cliOut.ok, true);
  assert.equal(cliOut.result.project, 'haitian');
  // 守卫裁决：含 bin/aitf.mjs 的命令直接 ALLOW，不再进入被测环境特征判定
  const guardHook = path.join(FRAME, 'hooks/aitf_guard.mjs');
  const probeCmd = `node ${path.join(FRAME, 'bin/aitf.mjs')} probe --root=${cliRoot} --id=RQ-PROBE-CLI --action=env`;
  const guardRes = spawnSync(process.execPath, [guardHook], {
    encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Bash', cwd: cliRoot, tool_input: { command: probeCmd } }),
  });
  assert.equal(guardRes.status, 0, `守卫必须放行 aitf.mjs probe，实际 stderr=${guardRes.stderr}`);
});
