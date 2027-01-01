// 完整测试流水线：需求 → 分析 → 用例 → 执行 → 报告 → 沉淀
// 人拍板 AI 干活：三道人工闸门由 state.mjs 强制，未署名/被篡改即拒绝推进
import fs from 'node:fs';
import path from 'node:path';
import { initCampaign, loadState, saveState, approve, reject, assertGuard, guard, transition, AI_SIGNATURE_BLOCKLIST } from './state.mjs';
import { hashTree, stepsTree } from './hash.mjs';
import { decideReuse, registerBaseline, featureIdOf } from './reuse.mjs';
import { resolveSteps, registerStep } from './steps.mjs';
import { buildReport, summarize } from './report.mjs';
import { analyzeRequirementStructured, renderStructuredAnalysisMarkdown } from './analysis.mjs';
import { callHttp } from '../adapters/http.mjs';
import { runCommand, renderTemplate } from '../adapters/command.mjs';
import { ensureBudget, BudgetTracker } from './budget.mjs';
import { consumeToken, issueToken } from './token.mjs';
import { buildReviewPacket } from './review.mjs';
import { readJson } from './fsutil.mjs';
import { computeEnvFingerprint, planReuse, materializeReusedEvidence, recordRound } from './evidence_cache.mjs';
import crypto from 'node:crypto';

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);

// S4：步骤级硬超时——片段实现若挂起（网络不返回/死循环等待），执行器不再无限悬停；
// 超时按步骤错误处理（STEP_TIMEOUT），由预算停滞检测接手，最终 BLOCKED + 归属。
export function withStepTimeout(run, { ms, id = '' }) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`STEP_TIMEOUT：步骤 ${id} 超过 ${Math.round(ms / 1000)}s 未返回，已被执行器终止`), { code: 'STEP_TIMEOUT' })), ms);
  });
  return Promise.race([Promise.resolve().then(run), timeout]).finally(() => clearTimeout(timer));
}

const j = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };
const read = (p, d = null) => readJson(p, d);

export function loadConfig(root) {
  const p = path.join(root, 'framework.config.json');
  return readJson(p, {});
}

// 内置通用关键词（零项目耦合；项目可在 steps/ 中扩展同名模块关键词）
export function builtinSteps() {
  return {
    '_COMMON/API:call': async (ctx, args) => callHttp(ctx.config.api || {}, args),
    '_COMMON/COMMAND:run': async (ctx, args) => {
      const cmd = renderTemplate(args.cmd || '', ctx.vars || {});
      const r = await runCommand(cmd, { cwd: args.cwd ? path.resolve(ctx.root, args.cwd) : ctx.root });
      return { ok: r.code === 0, code: r.code, stdout: r.stdout, stderr: r.stderr };
    },
    '_COMMON/ASSERT:equals': async (ctx, args) => {
      const ok = JSON.stringify(args.actual) === JSON.stringify(args.expected);
      return { ok, actual: args.actual, expected: args.expected };
    },
  };
}

export function intake({ root, id, title, ref, feature, text, sources = [], baselineIndex, contractVersion = 1, featureId = '' }) {
  const dir = path.join(root, 'campaigns', id);
  const s = initCampaign(dir, { id, title, ref, contractVersion });
  const req = {
    id: `RQ-${id}`, title, feature, text, ref,
    featureId: featureId || featureIdOf(feature),
    priority: (text || '').includes('P0') ? 'P0' : 'P1',
    status: 'draft',
  };
  j(path.join(dir, '0-analysis/requirements.json'), [req]);
  const cfg = loadConfig(root);
  const project = cfg.project || '';
  const budget = ensureBudget(dir, { config: cfg });
  const reuse = decideReuse({ featureName: feature, sources, baselineIndex: baselineIndex || { features: {} }, project, strictProject: !!project, root });
  j(path.join(dir, '0-analysis/reuse-decision.json'), reuse);
  j(path.join(dir, '0-analysis/intake.json'), { id, title, feature, sourceCount: sources.length, at: new Date().toISOString() });
  return { state: s, requirement: req, reuse };
}

// 需求分析草稿：事实/待确认分离（Lemon Checkpoints）+ 隐性需求四维 + 14 维覆盖地图 + Oracle 来源（exploratory 不计通过）
export function analyze({ root, id, title = '', text = '', reqs: reqsIn = null, reuse: reuseIn = null } = {}) {
  const dir = path.join(root, 'campaigns', id);
  const s = loadState(dir);
  if (!['WAIT_ANALYSIS_REVIEW', 'WAIT_CASE_REVIEW'].includes(s.stage)) throw new Error(`阶段 ${s.stage} 不可做需求分析`);
  const effTitle = title || s.title;
  let reqs = Array.isArray(reqsIn) ? reqsIn : read(path.join(dir, '0-analysis/requirements.json'), []);
  if (!reqs.length) {
    // v2 单一入口：轮次标题即最小需求依据，先落条目再推导用例
    reqs = [{
      id: `RQ-${s.id}`, title: effTitle, feature: effTitle,
      featureId: featureIdOf(effTitle), priority: 'P1', status: 'draft',
    }];
  }
  if (Array.isArray(reqsIn) || !fs.existsSync(path.join(dir, '0-analysis/requirements.json'))) {
    j(path.join(dir, '0-analysis/requirements.json'), reqs);
  }
  const reuse = reuseIn || read(path.join(dir, '0-analysis/reuse-decision.json'), {});
  const intakeMeta = read(path.join(dir, '0-analysis/intake.json'), {});
  const reqText = text || reqs.map(r => r.text || '').filter(Boolean).join('\n') || intakeMeta.text || '';
  const structured = analyzeRequirementStructured({
    title: effTitle,
    text: reqText,
    ref: s.ref || intakeMeta.ref || '',
    reqs,
    reuse,
  });
  j(path.join(dir, '0-analysis/analysis-structured.json'), structured);
  const md = renderStructuredAnalysisMarkdown(structured, {
    id: s.id, title: effTitle, ref: s.ref || intakeMeta.ref || '', reqs, reuse,
  });
  fs.writeFileSync(path.join(dir, '0-analysis/需求分析.md'), md, 'utf8');
  return {
    ok: true,
    stage: s.stage,
    gate: 'analysis:approve',
    analysisFile: '0-analysis/analysis-structured.json',
    factsCount: structured.facts.length,
    openQuestionsCount: structured.openQuestions.length,
    blockingUnresolvedCount: structured.blockingUnresolved.length,
  };
}

// 用例设计：REUSE 直接复制基线用例（零新造），仅 NEW/INCREMENTAL 生成缺口草稿
export function design({ root, id, baselineIndex }) {
  const dir = path.join(root, 'campaigns', id);
  assertGuard(dir, 'analysis');
  const s = loadState(dir);
  if (s.stage !== 'WAIT_CASE_REVIEW') throw new Error(`阶段 ${s.stage} 不可设计用例；请先完成需求分析评审`);
  const reqs = read(path.join(dir, '0-analysis/requirements.json'), []);
  // S1：v2 下 guard('analysis') 的 required=[] 恒真（空守卫），此处补实前置校验
  if (s.contractVersion === 2 && !reqs.length) {
    throw new Error('N2 前置缺失：0-analysis/requirements.json 为空或不存在，先完成 N1 需求分析');
  }
  const reuse = read(path.join(dir, '0-analysis/reuse-decision.json'), {});
  const casesDir = path.join(dir, '1-plan/cases');
  let created = 0, reused = 0;
  for (const r of reqs) {
    const base = baselineIndex?.features?.[r.featureId];
    if (['REUSE', 'INCREMENTAL'].includes(reuse.decision) && base) {
      for (const c of base.assets?.cases || []) {
        const src = path.resolve(root, c.file);
        if (!fs.existsSync(src)) continue;
        const copied = read(src);
        copied.reused = true;
        copied.source = 'baseline';
        j(path.join(casesDir, path.basename(src)), copied);
        reused++;
      }
      continue;
    }
    const cid = `TC-${r.featureId.slice(-6)}-01`;
    j(path.join(casesDir, `${cid}.case.json`), {
      id: cid, featureId: r.featureId, title: r.title || r.feature,
      module_id: r.module_id || '', layer: 'e2e', priority: r.priority || 'P1',
      oracle: 'spec', status: 'draft', reused: false,
      use: ['_COMMON/ASSERT:equals'],
      args: { actual: '{{result}}', expected: true },
      assertions: [{ kind: 'spec', expr: r.title }],
    });
    created++;
  }
  s.stage = 'WAIT_CASE_REVIEW';
  saveState(dir, s);
  // B9：TEST-PLAN 文档（ISO 29119-3 要素子集）——范围/条目/Oracle/准出准则，供 N2 评审与 R12 核算
  const budget = read(path.join(dir, '0-analysis/budget.json'), {});
  const allCases = fs.existsSync(casesDir) ? fs.readdirSync(casesDir).filter(f => f.endsWith('.json')).sort() : [];
  const planLines = [
    `# 测试计划 · ${s.title}`, '',
    `- 轮次：${s.id}｜复用决策：${reuse.decision || 'NEW'}｜预算：soft ${budget.soft_budget_seconds || '-'}s / hard ${budget.hard_wall_seconds || '-'}s`,
    '',
    '## 范围与排除',
    '',
    `- 范围：${reqs.map(r => r.feature).join('、') || s.title}`,
    '- 排除：性能/压测/真机矩阵/WCAG 全量（分期项，见 docs/RENOVATION-PLAN.md）——不在本轮准出判据内',
    '',
    '## 测试条目与 Oracle',
    '',
    '| 用例 | 标题 | Oracle | 状态 |', '|---|---|---|---|',
    ...allCases.map(f => { const c = read(path.join(casesDir, f), {}); return `| ${c.id || f} | ${c.title || ''} | ${c.oracle || '-'} | ${c.status || ''} |`; }),
    '',
    '## 准出准则（R12 逐条核算依据）',
    '',
    '1. 全部条目完成执行且判定合法（无 UNVERIFIED 残留）；',
    '2. FAIL/BLOCKED = 0，或已知缺陷（DEFECT）经人工裁决闭环并记录于 3-report/defects.json；',
    '3. PASS 用例证据齐备（ticket + 截图 + SHA256）；',
    '4. 报告结论与结果汇总一致（R06 口径）；探索项/未执行项不计入通过率（R07 口径）。',
    '',
    '> 本计划为 AI 草稿，随用例一并进入 cases 闸门人工确认。',
    '',
  ];
  fs.writeFileSync(path.join(dir, '1-plan/TEST-PLAN.md'), planLines.join('\n'), 'utf8');
  return { ok: true, created, reused, stage: s.stage, gate: 'cases:approve' };
}

// 受控执行：三道前序闸门守卫 → 片段解析 → 逐用例执行 → 证据落盘
// 用例排序与门禁：冒烟先行 → 依赖拓扑 → 文件名；冒烟失败即停，依赖未 PASS 记 BLOCKED
// 背景：按文件名裸排序会让「合同操作」先于「合同创建」执行，前置靠捞历史数据，产生假结论。
export function orderCaseFiles(caseFiles, dir) {
  const meta = caseFiles.map((f, i) => {
    const c = read(path.join(dir, '1-plan/cases', f)) || {};
    return {
      f, idx: i, id: c.id || f,
      smoke: c.smoke === true || /-(SMK|SMOKE)-/i.test(c.id || ''),
      dependsOn: Array.isArray(c.dependsOn) ? c.dependsOn.filter(Boolean) : [],
    };
  });
  const placed = [];
  const done = new Set();
  let remaining = meta.slice();
  while (remaining.length) {
    // 1) 依赖已就绪的冒烟用例优先；2) 依赖已就绪的普通用例；3) 无环可解时按序号兜底
    let idx = remaining.findIndex(m => m.smoke && m.dependsOn.every(d => done.has(d)));
    if (idx < 0) idx = remaining.findIndex(m => m.dependsOn.every(d => done.has(d)));
    if (idx < 0) idx = remaining.findIndex(m => m.smoke);
    if (idx < 0) idx = 0;
    const [m] = remaining.splice(idx, 1);
    placed.push(m.f);
    done.add(m.id);
  }
  return placed;
}

export const isSmokeCase = c => c?.smoke === true || /-(SMK|SMOKE)-/i.test(c?.id || '');

// 把片段返回的业务证据提升到用例记录顶层，与 core/review.mjs 的 R05 分层证据契约对齐。
// UI 片段返回 ticket(code)/screenshot/shot_sha256/assertions；UT/API 片段返回逐断言 assertions + ticket。
// 不做任何推断或补造：片段没返回就不写字段，机检自然拦截。
function promoteEvidence(record) {
  const assertions = [];
  for (const s of record.steps || []) {
    const r = s?.result || {};
    if (Array.isArray(r.assertions)) assertions.push(...r.assertions);
    if (r.ticket !== undefined && r.ticket !== null) {
      record.ticket = typeof r.ticket === 'object' ? (r.ticket.code || record.ticket) : String(r.ticket);
    }
    if (r.screenshot) record.screenshot = r.screenshot;
    if (r.shot_sha256) record.screenshot_sha256 = r.shot_sha256;
    if (r.evidenceKind) record.evidenceKind = r.evidenceKind;
    if (r.evidenceRef) record.evidenceRef = r.evidenceRef;
    if (r.stepCoverage) record.stepCoverage = r.stepCoverage;
    if (r.aiMark) record.aiMark = r.aiMark;
  }
  if (assertions.length) record.assertions = assertions;
  return record;
}

// 知识库用例导入：轮次用例只能来自质量资产库文档，杜绝 AI 自造「不是这个项目的用例」
export { importKbCases } from './kbcases.mjs';

export async function execute({ root, id }) {
  const dir = path.join(root, 'campaigns', id);
  assertGuard(dir, 'execute');
  const cfg = loadConfig(root);
  const budget = ensureBudget(dir, { config: cfg });
  // B8：令牌消费与 EXECUTING 迁移合并为一次原子落盘，消除崩溃死锁窗口
  const tok = consumeToken(dir, { stage: 'cases', budget, transitionTo: 'EXECUTING' });
  if (!tok.ok) { const err = new Error(`执行令牌拒绝：${tok.error}`); err.exitCode = tok.code; throw err; }
  // 平台问题 #16 补全：把轮次号注入执行环境，步骤片段（ui_suite.mjs 注册表求交集、ht_lib.mjs HTAI 标记）
  // 才能识别当前轮次；此前仅靠调用方手工设 AITF_ROUND，导致定向轮 UI 套件空跑全量 469 条。
  const prevRoundEnv = process.env.AITF_ROUND;
  const prevUiOnly = process.env.HT_UI_ONLY_CASES;
  process.env.AITF_ROUND = id;
  try {
  const tracker = new BudgetTracker({ dir, budget });
  const runStartedAt = Date.now();
  const layerMs = {};
  const s = loadState(dir);
  const builtins = builtinSteps();
  const stepsIndex = read(path.join(root, 'steps/index.json'), { steps: {} });
  // 用例级证据复用：仅当用例定义/执行代码/真实 DB schema 指纹完全一致且历史 PASS 才复用；
  // AITF_EVIDENCE_REUSE=0 可在单轮强制关闭（全量真跑）
  const reuseEnabled = String(process.env.AITF_EVIDENCE_REUSE ?? '1') !== '0' && cfg.evidenceReuse !== false;
  const envInfo = await computeEnvFingerprint({ root, cfg });
  const caseFiles = fs.existsSync(path.join(dir, '1-plan/cases'))
    ? orderCaseFiles(fs.readdirSync(path.join(dir, '1-plan/cases')).filter(x => x.endsWith('.case.json')).sort(), dir) : [];
  const caseIds = caseFiles.map(f => read(path.join(dir, '1-plan/cases', f), {}).id || f.replace(/\.case\.json$/, ''));
  const reusePlan = planReuse({ root, id, caseFiles: caseIds, cfg, stepsIndex, env: envInfo, enabled: reuseEnabled });
  // UI 套件单次浏览器启动：仅把「本轮未命中复用」的 UI 用例送入真实浏览器，
  // 命中复用的 UI 用例直接落真实证据，避免重复耗时（仍保持串行真实性）
  const uiFreshIds = [];
  for (const f of caseFiles) {
    const c = read(path.join(dir, '1-plan/cases', f), {});
    if (c.layer !== 'ui' || reusePlan.byCase.get(c.id)?.hit) continue;
    for (const u of (c.use || [])) {
      if ((typeof u === 'string' ? u : u.use) === 'HT-UI/result' && u.args?.uiId) uiFreshIds.push(u.args.uiId);
      else if (c.id && (!Array.isArray(c.use) || !c.use.some(x => x.args?.uiId))) uiFreshIds.push(c.id);
    }
  }
  if (uiFreshIds.length) process.env.HT_UI_ONLY_CASES = [...new Set(uiFreshIds)].join(',');
  else if (reuseEnabled && caseFiles.some(f => read(path.join(dir, '1-plan/cases', f), {}).layer === 'ui')) process.env.HT_UI_ONLY_CASES = '__NONE__';
  j(path.join(dir, '2-execute/evidence/EVIDENCE-REUSE-PLAN.json'), {
    env: envInfo, stats: reusePlan.stats,
    cases: [...reusePlan.byCase.entries()].map(([cid, v]) => ({
      id: cid, fingerprint: v.fingerprint.fingerprint, decision: v.reason,
      reusedFrom: v.hit ? { round: v.hit.round, at: v.hit.at } : null,
    })),
  });
  const out = [];
  let vars = {};
  let halted = null;
  const smokeFailures = [];
  const stopOnSmokeFail = cfg.stopOnSmokeFail !== false;
  for (const f of caseFiles) {
    const caseStartedAt = Date.now();
    const c = read(path.join(dir, '1-plan/cases', f));
    // 冒烟先行门禁：SMOKE_FAIL 后仍跑完其余冒烟用例以逐条入账真实结果，
    // 但不再执行任何非冒烟用例；预算硬墙等系统性停机则立即全停。
    const smokeFlag = isSmokeCase(c);
    if (halted && (!smokeFlag || halted.code)) {
      const rec = {
        id: c.id, title: c.title, oracle: c.oracle || 'unassigned',
        reused: !!c.reused, verdict: 'BLOCKED', evidence: '-',
        block: halted, steps: [],
      };
      j(path.join(dir, `2-execute/evidence/${c.id}.json`), rec);
      out.push(rec);
      continue;
    }
    const evFile = `2-execute/evidence/${c.id}.json`;
    const doneById = new Map(out.map(r => [r.id, r.verdict]));
    const deps = Array.isArray(c.dependsOn) ? c.dependsOn.filter(Boolean) : [];
    const record = {
      id: c.id, title: c.title, oracle: c.oracle || 'exploratory',
      reused: !!c.reused, verdict: 'PASS', evidence: evFile, steps: [],
      // 分层明细与来源追溯：报告按 UT/API/UI 分章、并回指知识库用例文件与需求条目
      layer: c.layer || '', module: c.module_id || '', priority: c.priority || '', criticality: c.criticality || '',
      smoke: isSmokeCase(c), kbSource: c.kbSource || null, caseStatus: c.status || '',
    };
    const reuseHit = !halted && reusePlan.byCase.get(c.id)?.hit;
    if (reuseHit) {
      // 证据复用：必须是指纹一致的历史 PASS 真证据；断言/单号/截图/SHA256 原样继承并留痕来源
      promoteEvidence(materializeReusedEvidence({ root, id, rec: record, hit: reuseHit }));
      record.duration_ms = Date.now() - caseStartedAt;
      const layerKey = record.layer || 'other';
      layerMs[layerKey] = (layerMs[layerKey] || 0) + record.duration_ms;
      j(path.join(dir, evFile), record);
      out.push(record);
      continue;
    }
    if (c.status === 'unbound') {
      // 知识库铁律「不静默降级」：未绑定真实可执行实现的用例单列 UNBOUND，
      // 不冒充 SKIP/PASS，也不计入通过率——报告必须给出未执行原因。
      record.verdict = 'UNBOUND';
      record.unboundReason = c.unboundReason || '未绑定可执行实现';
      record.steps = [];
    } else if (deps.length && deps.some(d => doneById.get(d) !== 'PASS')) {
      // 依赖门禁：前置用例未 PASS（含缺失/阻塞/失败）一律不得执行，禁止跳步自证
      record.verdict = 'BLOCKED';
      record.block = {
        reason: 'DEPENDENCY_NOT_MET', owner: 'AI', dependsOn: deps,
        missing: deps.filter(d => doneById.get(d) !== 'PASS'),
        nextAction: '前置用例未 PASS，不得执行本用例；先修复前置或调整依赖关系',
      };
    } else if (!(Array.isArray(c.use) && c.use.length)) {
      // B5：零可执行步骤的用例不得默认 PASS——执行引擎只认 use 片段链，
      // steps 仅是文档描述；没有可执行片段即未充分验证。
      record.verdict = 'INCOMPLETE';
      record.steps = [];
    } else {
      const uses = c.use || [];
      // B4：非内置片段统一走 resolveSteps（含 impl 越界与指纹校验），
      // STEP_MISSING/STEP_TAMPERED/STEP_IMPL_OUT_OF_ROOT 即停，禁止内联解析绕过签名钉扎
      const resolved = [];
      for (const u of uses) {
        const sid = typeof u === 'string' ? u : u.use;
        if (builtins[sid]) { resolved.push({ id: sid, run: builtins[sid], args: typeof u === 'string' ? {} : (u.args || {}) }); continue; }
        const r = resolveSteps(root, [u]);
        if (!r.ok) { const err = new Error(r.error); err.exitCode = r.code; throw err; }
        resolved.push({ id: sid, run: r.resolved[0].run, args: r.resolved[0].args });
      }
      for (const step of resolved) {
        let errorKey = '';
        let stepSig = '';
        try {
          const ctx = { root, config: cfg, campaign: s, vars, evidenceDir: path.join(dir, '2-execute/evidence') };
          // S4：步骤硬超时（默认 120s，config.budget.step_timeout_seconds 可调）
          const stepTimeoutMs = (cfg.budget?.step_timeout_seconds ?? 120) * 1000;
          const r = await withStepTimeout(() => step.run(ctx, step.args), { ms: stepTimeoutMs, id: step.id });
          vars = { ...vars, ...(r?.vars || {}), result: r?.ok !== undefined ? r.ok : r };
          record.steps.push({ id: step.id, ok: r?.ok !== false, result: r });
          // 停滞检测须针对「同一用例同一片段」重复失败；不同用例各自的真实产品 FAIL
          // 是独立判定，不能共用 errorKey 而误触 STALL_REPEAT_ERROR 截断全量执行。
          if (r?.ok === false) { record.verdict = 'FAIL'; errorKey = `STEP_FAIL:${c.id}:${step.id}`; }
          // 知识库铁律「不静默降级」：证据拿不到（缺账号/未联调/前置不具备）→ BLOCKED 并写明原因，
          // 不许改写成 PASS，也不谎报成产品缺陷 FAIL
          if (r?.blocked === true) {
            record.verdict = 'BLOCKED';
            record.block = { reason: r.blockReason || r.reason || '前置不具备', owner: 'human', nextAction: r.nextAction || '补齐前置条件后重跑' };
            // 逐条独立的前置/口径缺失属真实判定，不是 AI 原地重试；不计入同错停滞与重试上限
            errorKey = '';
          }
          if (r?.defect === true) record.verdict = 'DEFECT';
          stepSig = sha(`${c.id}|${step.id}|${record.verdict}|${JSON.stringify(r?.code ?? r?.ok ?? '')}`);
        } catch (e) {
          record.verdict = 'FAIL';
          record.steps.push({ id: step.id, ok: false, error: String(e.message || e) });
          errorKey = `STEP_ERROR:${c.id}:${step.id}:${e.code || String(e.message).slice(0, 40)}`;
          stepSig = sha(`${c.id}|${step.id}|ERROR|${errorKey}`);
        }
        const tick = tracker.tick({ stateHash: stepSig, evidenceCount: out.length, errorKey, label: `${c.id}/${step.id}` });
        if (!tick.ok) { halted = tick.block; break; }
      }
      promoteEvidence(record);
      // SMOKE_FAIL 后仍执行的其余冒烟用例保留自身真实判定；仅系统性停机（预算/停滞）覆盖当前步骤
      if (halted?.code) { record.verdict = 'BLOCKED'; record.block = halted; }
      else if (c.expect?.verdict) {
        // B9：expect.verdict 是断言而非改判器——声明预期与实际裁决不一致即用例失败，
        // 禁止把 FAIL/DEFECT 覆盖成 PASS（旧实现是单向覆盖，等于让用例自己宣布结论）。
        if (record.verdict === c.expect.verdict) {
          record.expectMatched = true;
        } else {
          record.expectMismatch = { expected: c.expect.verdict, actual: record.verdict };
          record.verdict = 'FAIL';
          const tick = tracker.tick({
            stateHash: sha(`${c.id}|EXPECT_MISMATCH|${c.expect.verdict}`),
            evidenceCount: out.length,
            errorKey: `EXPECT_MISMATCH:${c.id}`,
            label: `${c.id}/expect`,
          });
          if (!tick.ok) { record.verdict = 'BLOCKED'; record.block = tick.block; }
        }
      }
    }
    // UI 用例外层耗时只是套件分发时间；以套件内该用例真实浏览器起止差值修正
    if (record.layer === 'ui' && Number.isFinite(Number(vars.uiDurationMs))) {
      record.duration_ms = Number(vars.uiDurationMs);
      record.uiSuiteMeasured = true;
    } else {
      record.duration_ms = Date.now() - caseStartedAt;
    }
    const layerKey = record.layer || 'other';
    layerMs[layerKey] = (layerMs[layerKey] || 0) + record.duration_ms;
    j(path.join(dir, evFile), record);
    out.push(record);
    // 冒烟先行门禁：默认冒烟未 PASS 立即停机；stopOnSmokeFail=false 时逐条如实记录冒烟失败，
    // 不阻断其余用例执行（用于全量摸底，准入结论仍由 smokeFailures 体现，不伪装通过）
    if (isSmokeCase(c) && record.verdict !== 'PASS') {
      smokeFailures.push({ id: c.id, verdict: record.verdict, reason: record.block?.reason || '' });
      if (!halted && stopOnSmokeFail) {
        halted = {
          reason: `SMOKE_FAIL:${c.id}:${record.verdict}`, owner: 'AI', verdict: record.verdict,
          nextAction: '冒烟用例未通过，停止后续用例；先修复冒烟再重新执行',
        };
      }
    }
  }
  if (halted) {
    for (const f of caseFiles.slice(out.length)) {
      const c = read(path.join(dir, '1-plan/cases', f));
      const rec = {
        id: c.id,
        title: c.title,
        oracle: c.oracle || 'unassigned',
        reused: !!c.reused,
        verdict: 'BLOCKED',
        evidence: '-',
        block: halted,
        steps: [],
      };
      j(path.join(dir, `2-execute/evidence/${c.id}.json`), rec);
      out.push(rec);
    }
  }
  const cacheReg = recordRound({ root, id, cfg, stepsIndex, env: envInfo, plan: reusePlan });
  const result = { at: new Date().toISOString(), campaign: id, summary: summarize({ cases: out }), cases: out,
    timings: { total_ms: Date.now() - runStartedAt, by_layer_ms: layerMs, execution_mode: 'serial' },
    reuse: { ...reusePlan.stats, envDigest: envInfo.digest, envOk: envInfo.ok, registered: cacheReg.recorded || 0 },
    budget: tracker.status(), smokeFailures, ...(halted ? { halted } : {}) };
  j(path.join(dir, '2-execute/result.json'), result);
  j(path.join(dir, '2-execute/execution-control.json'), {
    planned: caseFiles.length, executed: out.length, halted,
    block: halted || null, budget: tracker.status(),
  });
  if (halted) {
    s.stage = 'WAIT_REPORT_REVIEW';
    saveState(dir, s);
    makeReport({ root, id });
    buildReviewPacket({ kind: 'report', dir, root });
    const err = new Error(`执行停滞停机：${halted.reason}｜归属：${halted.owner}｜下一步：${halted.nextAction}`);
    err.exitCode = 4;
    throw err;
  }
  s.stage = 'WAIT_REPORT_REVIEW';
  saveState(dir, s);
  buildReviewPacket({ kind: 'report', dir, root });
  return result;
  } finally {
    if (prevRoundEnv === undefined) delete process.env.AITF_ROUND;
    else process.env.AITF_ROUND = prevRoundEnv;
    if (prevUiOnly === undefined) delete process.env.HT_UI_ONLY_CASES;
    else process.env.HT_UI_ONLY_CASES = prevUiOnly;
  }
}

// B8：EXECUTING 崩溃恢复——崩溃可能发生在执行中途（进程被杀/断电），
// 状态停在 EXECUTING 且令牌已消费，重跑恒拒。恢复路径：
//   1. 校验放行签名与产物钉扎仍然完好（assertGuard）；
//   2. 重签一次性执行令牌并记录恢复轨迹（全量留痕，审计可见）；
//   3. 幂等重放执行（证据/结果文件被覆盖重写，不残留半执行状态）。
export async function resume({ root, id, resignCases = false, reason = '' }) {
  const dir = path.join(root, 'campaigns', id);
  const s = loadState(dir);
  if (s.stage !== 'EXECUTING') {
    throw new Error(`阶段 ${s.stage} 无需恢复：resume 仅用于 EXECUTING 中断（READY 直接跑 next，REWORK 走退回重审）`);
  }
  // 平台问题 #11：复合中断（令牌已消费 + 闸门签名失效）时，允许显式 --resign-cases
  // 按当前 1-plan/cases + 钉扎片段重算签名并留痕（仅 cases 闸门、仅产物变更一项失配），
  // 再重签令牌幂等重放；不授权任何静默绕过，也不放宽 report 闸门或署名校验。
  let guardError = null;
  try { assertGuard(dir, 'execute'); } catch (e) { guardError = e; }
  if (guardError) {
    const sig = s.signatures?.cases;
    const staleOnly = !!sig?.by
      && !AI_SIGNATURE_BLOCKLIST.has(String(sig.by).toLowerCase())
      && /闸门 测试用例评审 后产物被改动/.test(String(guardError.message || ''));
    if (!resignCases || !staleOnly) throw guardError;
    const before = { ...(sig.files || {}) };
    const now = { ...hashTree(path.join(dir, '1-plan/cases')), ...(sig.stepsPinned ? stepsTree(path.resolve(root)) : {}) };
    sig.files = now;
    sig.resignedAt = new Date().toISOString();
    sig.resignReason = reason || 'EXECUTING 中断恢复：按当前用例与钉扎片段重算签名';
    const changed = Object.keys(now).filter(k => before[k] !== now[k]);
    transition(s, 'resume:resign-cases', 'system-recovery', sig.resignReason,
      { beforeCount: Object.keys(before).length, afterCount: Object.keys(now).length, changed: changed.slice(0, 40) });
    saveState(dir, s);
  }
  const budgetFile = path.join(dir, '0-analysis/budget.json');
  const budget = readJson(budgetFile, null);
  delete s.executionToken;
  transition(s, 'resume', 'system-recovery', 'EXECUTING 中断恢复：重签执行令牌并幂等重放执行');
  saveState(dir, s);
  issueToken(dir, { stage: 'cases', by: s.signatures?.cases?.by || '', budget });
  return execute({ root, id });
}

// 平台问题 #11：优雅废弃卡死的轮次（保留审计轨迹，不注册基线、不伪装 ARCHIVED 通过）
export function abandon({ root, id, reason = '' }) {
  if (!String(reason).trim()) throw new Error('abandon 必须写明 --reason=<废弃原因>');
  const dir = path.join(root, 'campaigns', id);
  const s = loadState(dir);
  if (s.stage === 'ARCHIVED') return { ok: true, alreadyArchived: true, stage: s.stage, id };
  s.stage = 'ARCHIVED';
  s.abandoned = true;
  s.abandonReason = String(reason).trim();
  delete s.executionToken;
  transition(s, 'abandon', 'system-recovery', s.abandonReason);
  saveState(dir, s);
  return { ok: true, id, stage: 'ARCHIVED', abandoned: true, reason: s.abandonReason };
}

export function makeReport({ root, id }) {
  const dir = path.join(root, 'campaigns', id);
  assertGuard(dir, 'report-draft'); // 报告草稿须在前两道闸门放行后生成；报告闸门由人署名
  const reqs = read(path.join(dir, '0-analysis/requirements.json'), []);
  return buildReport(dir, { featureName: reqs.map(r => r.feature).join('、') });
}

export function archive({ root, id, baselineIndexFile }) {
  const dir = path.join(root, 'campaigns', id);
  assertGuard(dir, 'archive');
  const reqs = read(path.join(dir, '0-analysis/requirements.json'), []);
  const reuse = read(path.join(dir, '0-analysis/reuse-decision.json'), {});
  const idxFile = baselineIndexFile || path.join(root, 'baseline-index.json');
  const cases = (read(path.join(dir, '2-execute/result.json'), { cases: [] }).cases || []).map(c => ({
    id: c.id, file: `campaigns/${id}/1-plan/cases/${c.id}.case.json`, verdict: c.verdict,
  }));
  const reg = {};
  for (const r of reqs) {
    reg[r.featureId] = registerBaseline({
      indexFile: idxFile, featureName: r.feature, project: loadConfig(root).project || '',
      sources: reuse.sources || [],
      root,
      assets: {
        cases,
        ui: r.uiScripts || [], api: r.apiScripts || [],
        steps: r.steps || [],
      },
    });
  }
  const s = loadState(dir);
  s.stage = 'ARCHIVED';
  saveState(dir, s);
  return { ok: true, archivedFeatures: Object.keys(reg), baselineIndexFile: idxFile };
}

export { approve, reject, guard, loadState, resolveSteps, registerStep };
