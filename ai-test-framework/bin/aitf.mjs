#!/usr/bin/env node
// AITF — 通用 AI 测试任务流工具单一 CLI 入口（零第三方依赖）
// 用法：node bin/aitf.mjs <command> [--key=value ...]
// 单一入口 next：自动推进到下一个停顿点，人只需在 cases / report 两处点头。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initCampaign, loadState, approve, reject, guard } from '../core/state.mjs';
import { buildRegistry, writeRegistry } from '../core/registry.mjs';
import { registerStep, loadIndex } from '../core/steps.mjs';
import { intake, analyze, design, execute, makeReport, archive, resume, abandon, loadConfig, importKbCases } from '../core/pipeline.mjs';
import { ensureBudget, BudgetTracker } from '../core/budget.mjs';
import { runL0, buildReviewPacket, recordL1, selfReviewStatus, checklistAudit, CASE_CHECKLIST, REPORT_CHECKLIST } from '../core/review.mjs';
import { verifyToken } from '../core/token.mjs';
import { serveForever } from '../core/serve.mjs';
import { checkOracleFalsifiability } from '../core/analysis.mjs';
import {
  evaluateAgentTrajectory,
  evaluateRagSample,
  verifyMetamorphic,
  calibrateJudge,
  detectJudgeBiases,
  auditAgenticSecurity,
} from '../core/ai_eval.mjs';
import { campaignDir, readJson } from '../core/fsutil.mjs';
import { runProbe, probeHistory, PROBE_STAGES } from '../core/probe.mjs';
import { reviewKb, generateCases, applyRoutesToKb } from '../core/casegen.mjs';

const [, , cmd, ...rest] = process.argv;
const arg = (k, def = '') => {
  const hit = rest.find(a => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : def;
};
const argList = k => rest.filter(a => a.startsWith(`--${k}=`)).map(a => a.slice(k.length + 3));
const die = (msg, code = 2) => { console.error(`✗ ${msg}`); process.exit(code); };
const out = o => console.log(JSON.stringify(o, null, 2));
const root = path.resolve(arg('root', process.cwd()));
const id = arg('id');
// B1：轮次 ID 白名单 + 目录包含性校验，路径穿越在入口即拒绝
const dir = (() => {
  if (!id) return '';
  const d = campaignDir(root, id);
  if (!d) die(`非法轮次 ID：${id}（仅允许字母数字与 . _ -，≤64 字符，不得包含 .. 或路径分隔）`, 2);
  return d;
})();
const read = (p, d = null) => readJson(p, d);

function caseCount(d) {
  const p = path.join(d, '1-plan/cases');
  return fs.existsSync(p) ? fs.readdirSync(p).filter(f => f.endsWith('.json') || f.endsWith('.yaml') || f.endsWith('.yml')).length : 0;
}

function showStatus() {
  const s = loadState(dir);
  const g = guard(dir, 'execute');
  const serveInfo = read(path.join(root, '.serve.json'), null);
  out({
    id: s.id, stage: s.stage, contractVersion: s.contractVersion || 1,
    signatures: Object.fromEntries(Object.entries(s.signatures || {}).map(([k, v]) => [k, `${v.by}${v.via ? `@${v.via}` : ''}`])),
    executeGate: g.ok ? 'PASS' : g.reasons,
    selfReview: {
      cases: selfReviewStatus(dir, 'cases').gate.ok,
      report: selfReviewStatus(dir, 'report').gate.ok,
    },
    token: verifyToken(dir, { stage: 'cases' }).ok ? 'VALID' : (s.executionToken?.consumedAt ? 'CONSUMED' : 'ABSENT'),
    budget: new BudgetTracker({ dir, budget: ensureBudget(dir, { config: loadConfig(root) }) }).status(),
    reviewPage: serveInfo ? `${serveInfo.host}:${serveInfo.port}/campaign/${s.id}` : 'node bin/aitf.mjs serve --root=<root>',
    transitions: s.transitions.length,
  });
}

// 单一入口推进逻辑：init/start 与 next 共用；只自动推进，停顿点必须等人（用户裁决后 AI 登记）
async function runNext(root, id) {
  const cdir = path.join(root, 'campaigns', id);
  const s = loadState(cdir);
  const cfg = loadConfig(root);
  const idxFile = path.resolve(root, cfg.baselineIndexFile || 'baseline-index.json');
  const baselineIndex = read(idxFile, { features: {} });
  if (s.stage === 'WAIT_ANALYSIS_REVIEW') {
    analyze({ root, id });
    out({ ok: true, action: 'N1_analyze', await_human: { stage: 'WAIT_ANALYSIS_REVIEW', gate: 'analysis', approve_via: "对话回复（AI 以 --attest 登记用户原话）或审核页" } });
  } else if (s.stage === 'WAIT_CASE_REVIEW') {
    // v2：N1 需求分析与 N2 方案用例都在这一拍内完成，不新增人工停顿
    // N1 完成判据是分析文档与需求条目齐备（只看 requirements 会漏掉 需求分析.md，U01 即阻塞）
    if (!fs.existsSync(path.join(cdir, '0-analysis/requirements.json'))
      || !fs.existsSync(path.join(cdir, '0-analysis/需求分析.md'))) analyze({ root, id });
    if (caseCount(cdir) === 0) design({ root, id, baselineIndex });
    const budget = ensureBudget(cdir, { config: cfg });
    const l0 = runL0({ kind: 'cases', dir: cdir, root });
    buildReviewPacket({ kind: 'cases', dir: cdir, root });
    out({ ok: true, action: 'N2_design_and_self_review', budget: { soft: budget.soft_budget_seconds, hard: budget.hard_wall_seconds },
      l0: { ok: l0.ok, blocking: l0.blocking }, await_human: { stage: 'WAIT_CASE_REVIEW', gate: 'cases', self_review_required: true, approve_via: "对话回复（AI 以 --attest 登记用户原话）或审核页" },
      note: 'L0 机检与 L1 独立评审包已产出。评审通道二选一：①对话评审（默认）——把用例全文在对话里呈给用户，用户明确回复同意后执行 node bin/aitf.mjs approve --root=<root> --id=<id> --stage=cases --attest="<用户原话>"；②审核页——node bin/aitf.mjs serve 后在页面点击确认' });
  } else if (s.stage === 'READY') {
    const res = await execute({ root, id });
    makeReport({ root, id });
    const l0 = runL0({ kind: 'report', dir: cdir, root });
    out({ ok: true, action: 'N4_execute_and_self_review', summary: res.summary,
      l0: { ok: l0.ok, blocking: l0.blocking }, await_human: { stage: 'WAIT_REPORT_REVIEW', gate: 'report', self_review_required: true, approve_via: "对话回复（AI 以 --attest 登记用户原话）或审核页" } });
  } else {
    const reworkGate = s.stage === 'REWORK' ? (s.rework_from || null) : null;
    out({ ok: true, action: 'NOOP', stage: s.stage,
      await_human: ['WAIT_REPORT_REVIEW', 'ARCHIVED', 'REWORK'].includes(s.stage)
        ? { stage: s.stage, gate: s.stage === 'WAIT_REPORT_REVIEW' ? 'report' : reworkGate, approve_via: "对话回复（AI 以 --attest 登记用户原话）或审核页" } : null,
      ...(s.stage === 'REWORK' ? {
        recovery: reworkGate
          ? `已退回至 ${reworkGate} 闸门：修订产物 → 重新登记 L1 结论（旧自检已失效）→ 在对话里重新呈交用户裁决，或 node bin/aitf.mjs serve 后在审核页点击确认`
          : 'REWORK 态缺少 rework_from 记录（旧版本退回所致）：请人工指定恢复闸门，或将轮次按新闸门重做自检',
      } : {}) });
  }
}

// 使用者外壳：一条命令「说测什么」→ 建轮次 → 自动推进到人审停点
function autoId(root, prefix = 'RQ') {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  let n = 1;
  let id;
  do { id = `${prefix}-${stamp}-${String(n).padStart(3, '0')}`; n++; }
  while (fs.existsSync(path.join(root, 'campaigns', id)));
  return id;
}

try {
  switch (cmd) {
    case 'init': {
      fs.mkdirSync(root, { recursive: true });
      const cfg = path.join(root, 'framework.config.json');
      if (!fs.existsSync(cfg)) {
        fs.writeFileSync(cfg, JSON.stringify({
          name: path.basename(root), version: 2,
          api: { baseUrl: '', tokenHeader: 'token', tokenFile: '' },
          sources: { frontend: {}, backend: {}, tables: {} },
          baselineIndexFile: 'baseline-index.json',
        }, null, 2) + '\n', 'utf8');
      }
      initCampaign(dir, { id, title: arg('title', id), ref: arg('ref'), contractVersion: Number(arg('contract', '2')) });
      out({ ok: true, root, campaign: dir });
      break;
    }
    case 'modules': {
      const cfg = loadConfig(root);
      const projectArg = arg('project');
      const projectRoot = projectArg ? path.resolve(root, projectArg) : root;
      const resolveSrcDir = (explicit, cfgDir) => {
        if (explicit) return path.resolve(projectRoot, explicit);
        if (!cfgDir) return '';
        const fromRoot = path.resolve(root, cfgDir);
        if (fs.existsSync(fromRoot)) return fromRoot;
        return path.resolve(projectRoot, cfgDir);
      };
      const reg = buildRegistry(projectRoot, {
        frontend: { dir: resolveSrcDir(arg('frontend'), cfg.sources?.frontend?.dir) },
        backend: { dir: resolveSrcDir(arg('backend'), cfg.sources?.backend?.dir) },
        tables: { dir: resolveSrcDir(arg('tables'), cfg.sources?.tables?.dir) },
        stopWords: argList('stopword').concat(cfg.stopWords || []), // S5：领域停用词外置 config.stopWords
      });
      const file = path.resolve(arg('out', path.join(root, 'module-registry.json')));
      writeRegistry(file, reg);
      out({ ok: true, file, ...reg.summary });
      break;
    }
    case 'step': {
      const sub = rest[0];
      if (sub === 'add') {
        const r = registerStep(root, {
          id: arg('step'), module_id: arg('module'), action: arg('action'),
          layer: arg('layer', 'api'), impl: arg('impl'),
          params: argList('param'), preconditions: argList('pre'), postconditions: argList('post'),
        }, { update: rest.includes('--update') });
        out(r); if (!r.ok) process.exit(r.code);
      } else if (sub === 'list') {
        out(loadIndex(root));
      } else die('step 子命令：add | list');
      break;
    }
    case 'intake': {
      const cfg = loadConfig(root);
      const idxFile = path.resolve(root, cfg.baselineIndexFile || 'baseline-index.json');
      const baselineIndex = readJson(idxFile, { features: {} });
      const r = intake({
        root, id, title: arg('title', id), ref: arg('ref'),
        feature: arg('feature'), text: arg('text'),
        sources: argList('source').filter(Boolean), baselineIndex,
        contractVersion: Number(arg('contract', '1')), // v2 主线用 start/intake --contract=2
      });
      out({ ok: true, id, stage: r.state.stage, reuse: r.reuse });
      break;
    }
    case 'analyze': out(analyze({ root, id })); break;
    case 'probe': {
      // 受控只读采集：需求分析 / 用例设计阶段进入被测系统取事实的唯一正规入口。
      // 存在意义：过去这一步靠临时脚本（node /tmp/xxx.mjs、curl、mysql），命令文本不含正规入口特征，
      // 被流程守卫当成「轮次外访问被测环境」反复拦截。走本命令则天然在守卫白名单内，
      // 且命令内部再做阶段校验 + 只读硬约束 + 审计留痕——比守卫更严，不是绕过守卫。
      if (!id) die('probe 需要 --id=<轮次>（只读采集也必须在轮次内进行）', 2);
      const action = arg('action', 'list');
      // 采集参数两种写法都支持，避免「照文档写却取不到值」：
      //   --arg=k=v （单参数）  与  --arg k=v （空格式，argv 里是相邻两个元素）
      // --json=<对象> 直接给完整参数对象。
      const rawArgs = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--arg') { if (rest[i + 1] !== undefined) { rawArgs.push(rest[i + 1]); i++; } continue; }
        if (a.startsWith('--arg=')) rawArgs.push(a.slice(6));
      }
      const args = {};
      for (const kv of rawArgs) {
        const i = kv.indexOf('=');
        if (i <= 0) continue;
        const k = kv.slice(0, i);
        const v = kv.slice(i + 1);
        args[k] = v === 'true' ? true : v === 'false' ? false : (v !== '' && !Number.isNaN(Number(v)) && !/^0\d/.test(v) ? Number(v) : v);
      }
      const jsonArg = arg('json');
      if (jsonArg) { try { Object.assign(args, JSON.parse(jsonArg)); } catch (e) { die(`--json 解析失败：${e.message}`, 2); } }
      if (rest.includes('--history')) { out({ ok: true, id, stage: loadState(dir).stage, allowed_stages: [...PROBE_STAGES], history: probeHistory(dir) }); break; }
      const r = await runProbe({ root, id, action, args, saveName: arg('save') });
      out(r);
      if (!r.ok) process.exit(r.code || 1);
      break;
    }
    case 'import-cases': {
      // 用例来源硬约束：轮次用例必须逐字导入自质量资产库（需求/方案/用例文档），禁止 AI 自造
      const kbDir = path.resolve(arg('kb', path.join(root)));
      const bindFile = arg('bind');
      const bindings = bindFile ? readJson(path.resolve(bindFile), {}) : {};
      const list = (k) => arg(k) ? arg(k).split(',').map(x => x.trim()).filter(Boolean) : [];
      try {
        const r = importKbCases({
          root, id, kbDir, bindings,
          filter: {
            layers: list('layer'), modules: list('module'), priorities: list('priority'), ids: list('case'),
            smokeOnly: rest.includes('--smoke-only'), coreOnly: rest.includes('--core-only'),
            // 只把已绑定真实可执行实现的用例放进执行集；未绑定的单列成覆盖缺口清单（报告如实展示「没测什么」）
            boundOnly: rest.includes('--bound-only'),
            includeGenerated: rest.includes('--include-generated'),
          },
          featureId: arg('feature-id', 'FEAT-KB'),
        });
        out(r);
        if (rest.includes('--fail-on-unbound') && r.unbound > 0) {
          die(`未绑定真实实现的用例 ${r.unbound} 条（详见 1-plan/未绑定实现的知识库用例.json），--fail-on-unbound 阻断推进`, 2);
        }
      } catch (e) { die(e.message, 2); }
      break;
    }
    case 'approve': case 'reject': {
      // 对话评审通道：AI 在对话里呈交决策视图，用户明确回复后，AI 用 --attest 引用用户原话登记裁决。
      // attest 是留痕凭据：缺失即拒绝——没有用户原话就说明用户还没裁决，AI 不得自行放行。
      const stage = arg('stage');
      const note = arg('note') || '';
      const attest = arg('attest') || '';
      if (!stage) die('approve/reject 需要 --stage=cases|report', 2);
      if (!attest.trim()) {
        die('对话评审必须携带 --attest="<用户明确同意/退回的原话>"。\n' +
          'attest 是人工裁决的留痕凭据：没有用户原话说明用户尚未裁决，AI 不得自行登记。\n' +
          '正确路径：先在对话里向用户呈交决策视图（用例全文/报告全文），等用户明确回复后，再引用其原话执行本命令。', 2);
      }
      const fn = cmd === 'approve' ? approve : reject;
      const r = fn(dir, { stage, by: 'local-user', note: cmd === 'reject' && !note ? attest : note, via: 'chat', attest });
      out(r); if (!r.ok) process.exit(r.code);
      break;
    }
    case 'design': {
      const cfg = loadConfig(root);
      const idxFile = path.resolve(root, cfg.baselineIndexFile || 'baseline-index.json');
      const baselineIndex = readJson(idxFile, { features: {} });
      out(design({ root, id, baselineIndex }));
      break;
    }
    case 'cases-review': {
      // 用例内容质量评审（纯本地真源解析，零副作用；输出评审报告 JSON/MD）
      const cfg = loadConfig(root);
      const backendDir = path.resolve(root, arg('backend', cfg.sources?.backend?.dir || '../repos/ctrm-backend'));
      const frontendDir = path.resolve(root, arg('frontend', cfg.sources?.frontend?.dir || '../repos/ctrm-frontend'));
      const bindingsDefault = path.join(root, 'bindings-haitian-full.json');
      const result = reviewKb(root, { backendDir, frontendDir, backendModule: arg('backend-module', cfg.sources?.backendModule || ''), bindingsFile: arg('bindings', fs.existsSync(bindingsDefault) ? bindingsDefault : '') });
      const outFile = path.join(root, 'evidence', 'CASE-QUALITY-REVIEW-AITF.json');
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(result, null, 2) + '\n', 'utf8');
      const md = [
        '# 知识库用例内容质量评审', '', `- 时间：${result.at}`,
        `- 用例总数：${result.summary.total}｜分层：${JSON.stringify(result.summary.byLayer)}`,
        `- 问题标记频次：${JSON.stringify(result.summary.flagFreq)}`,
        `- 待裁决/探索性 oracle：${result.summary.pendingCount}｜exec 为空：${result.summary.execEmpty}｜routes 为空：${result.summary.routesEmpty}`,
        `- 后端接口 ${result.summary.backendEndpoints} 个，API 契约用例 ${result.summary.apiCases} 条，未覆盖接口 ${result.summary.apiCoverageGap} 个`,
        `- 前端路由 ${result.summary.frontendRoutes} 条，路由覆盖缺口 ${result.summary.routeCoverageGap} 条`,
        `- 场景四类矩阵：${JSON.stringify(result.summary.sceneMatrix || {})}｜场景缺口：${JSON.stringify(result.summary.sceneGaps || [])}`,
        `- 历史失败反推候选：${result.summary.defectDerivedCount ?? 0} 条（近 12 轮 FAIL 用例，评审时逐条裁决是否补用例/修执行器/记产品缺陷）`,
        '', '## 场景四类覆盖缺口（layer × 缺失场景）', '',
        ...(result.sceneGaps || []).map(g => `- ${g.layer}：缺 ${g.missing.join('、')}`),
        '', '## 历史失败反推候选（缺陷 → 补充用例/执行器修复/产品缺陷归档）', '',
        ...(result.defectDerived || []).map(d => `- [${d.round}] ${d.id}（${d.layer}）${(d.title || '').slice(0, 60)}`),
        '', '## 待裁决/探索性 oracle 清单', '',
        ...result.rows.filter(r => r.flags.includes('PENDING_OR_EXPLORATORY_ORACLE')).map(r => `- ${r.id} ${r.title}（${r.file}）`),
        '', '## 规则引用仍为 draft 的用例', '',
        ...result.rows.filter(r => r.draftRules?.length).map(r => `- ${r.id}：${r.draftRules.join(', ')}`),
        '', '## 覆盖缺口（前端路由）', '',
        ...result.routeCoverage.map(r => `- ${r.path} ${r.title}（${r.file}:${r.line}）`),
        '', '## 覆盖缺口（后端接口）', '',
        ...result.apiCoverage.map(e => `- ${e.method} ${e.path}（${e.file}:${e.line}）`),
      ].join('\n');
      fs.writeFileSync(path.join(root, 'evidence', 'CASE-QUALITY-REVIEW-AITF.md'), md, 'utf8');
      out({ ok: true, report: outFile, summary: result.summary });
      break;
    }
    case 'cases-update-routes': {
      // 按前端真实路由表补充现有 UI 用例的 routes 元数据（不改 steps/assertions）
      const cfg = loadConfig(root);
      const frontendDir = path.resolve(root, arg('frontend', cfg.sources?.frontend?.dir || '../repos/ctrm-frontend'));
      const r = applyRoutesToKb(root, frontendDir);
      fs.mkdirSync(path.join(root, 'evidence'), { recursive: true });
      fs.writeFileSync(path.join(root, 'evidence', 'CASE-ROUTES-UPDATE.json'), JSON.stringify(r, null, 2) + '\n', 'utf8');
      out({ ok: true, total: r.total, sample: r.updated.slice(0, 5) });
      break;
    }
    case 'cases-generate': {
      // 基于三源真源生成补充用例草案（draft + 精确出处，绝不伪造 verified/PASS）
      const cfg = loadConfig(root);
      const backendDir = path.resolve(root, arg('backend', cfg.sources?.backend?.dir || '../repos/ctrm-backend'));
      const frontendDir = path.resolve(root, arg('frontend', cfg.sources?.frontend?.dir || '../repos/ctrm-frontend'));
      const index = generateCases({
        kbDir: root, backendDir, frontendDir,
        outDir: path.resolve(root, arg('out', path.join(root, 'cases'))),
        backendModule: arg('backend-module', cfg.sources?.backendModule || ''),
        maxApi: arg('max-api') ? Number(arg('max-api')) : Infinity,
        maxUi: arg('max-ui') ? Number(arg('max-ui')) : Infinity,
        maxUnit: arg('max-unit') ? Number(arg('max-unit')) : Infinity,
      });
      out({ ok: true, ...index });
      break;
    }
    case 'evidence': {
      // 平台问题 #2：摘要读取证据，避免把数百 KB 的 requests/steps 全量塞进上下文
      const brief = rest.includes('--brief') || !rest.includes('--full');
      let p = arg('file');
      if (!p && id) {
        const eid = arg('case');
        if (!eid) die('evidence 需要 --file=<证据路径> 或 --case=<用例ID>', 2);
        p = path.join(dir, '2-execute/evidence', `${eid}.json`);
      }
      if (!p) die('evidence 需要 --file=<证据路径> 或 --id=<轮次> --case=<用例ID>', 2);
      const abs = path.resolve(p);
      if (!fs.existsSync(abs)) die(`证据文件不存在：${abs}`, 2);
      const ev = read(abs, {});
      if (!brief) { out(ev); break; }
      const assertions = Array.isArray(ev.assertions) ? ev.assertions : [];
      const steps = Array.isArray(ev.steps) ? ev.steps : [];
      out({
        file: abs,
        id: ev.id || ev.case_id || path.basename(abs, '.json'),
        verdict: ev.verdict || '',
        layer: ev.layer || '', module: ev.module || '',
        ticket: ev.ticket?.code || ev.ticket || '',
        screenshot: ev.screenshot || '',
        screenshot_sha256: ev.screenshot_sha256 || ev.shot_sha256 || '',
        assertions: { total: assertions.length, passed: assertions.filter(a => a.pass !== false).length,
          failures: assertions.filter(a => a.pass === false).map(a => String(a.name || a.expr || '').slice(0, 200)) },
        steps: steps.length, stepFailures: steps.filter(s => s?.result?.ok === false || s?.ok === false)
          .map(s => String(s.id || s.name || s.use || '').slice(0, 120)),
        requests: Array.isArray(ev.requests) ? ev.requests.length : undefined,
        netErrors: Array.isArray(ev.netErrors) ? ev.netErrors.slice(-5) : undefined,
        block: ev.block || ev.block_reason || '',
        duration_ms: ev.duration_ms,
      });
      break;
    }
    case 'guard': {
      const r = guard(dir, arg('need', 'execute'));
      out(r); if (!r.ok) process.exit(r.code);
      break;
    }
    case 'review': {
      const kind = arg('kind', 'cases');
      const l1File = arg('l1');
      if (l1File) {
        const body = read(path.resolve(l1File));
        const r = recordL1({ kind, dir, ...body });
        out(r); if (!r.ok) process.exit(r.code);
      } else {
        const l0 = runL0({ kind, dir, root });
        const packet = buildReviewPacket({ kind, dir, root });
        out({ ok: true, kind, l0, checklist_audit: checklistAudit(packet.checklist),
          packet: kind === 'cases' ? '1-plan/review-packet.json' : '3-report/review-packet.json',
          instruction: packet.instruction,
          hint: '独立干净会话按 checklist 逐项 yes/no，写五要素发现后用 --l1=<json> 登记结论' });
      }
      break;
    }
    case 'budget': {
      const cfg = loadConfig(root);
      const budget = ensureBudget(dir, { config: cfg, recompute: rest.includes('--recompute') });
      const tracker = new BudgetTracker({ dir, budget });
      out({ ok: true, budget, status: tracker.status(), trace: path.join(dir, '2-execute/budget-trace.jsonl') });
      break;
    }
    case 'next': await runNext(root, id); break;
    case 'start': {
      // 外壳：使用者只说测什么。auto-id → init(v2) → next → 停在人审停点
      fs.mkdirSync(root, { recursive: true });
      const cfgPath = path.join(root, 'framework.config.json');
      if (!fs.existsSync(cfgPath)) {
        fs.writeFileSync(cfgPath, JSON.stringify({
          name: path.basename(root), version: 2,
          api: { baseUrl: '', tokenHeader: 'token', tokenFile: '' },
          sources: { frontend: {}, backend: {}, tables: {} },
          baselineIndexFile: 'baseline-index.json',
        }, null, 2) + '\n', 'utf8');
      }
      const cid = arg('id') || autoId(root);
      const title = arg('title', arg('feature', cid));
      initCampaign(path.join(root, 'campaigns', cid), { id: cid, title, ref: arg('ref'), contractVersion: 2 });
      if (arg('feature')) {
        // 有明确功能名时走 intake 落需求条目与复用判定
        const cfg = loadConfig(root);
        const idxFile = path.resolve(root, cfg.baselineIndexFile || 'baseline-index.json');
        const baselineIndex = readJson(idxFile, { features: {} });
        intake({ root, id: cid, title, ref: arg('ref'), feature: arg('feature'), text: arg('text'), sources: argList('source').filter(Boolean), baselineIndex, contractVersion: 2, featureId: arg('feature-id') });
      }
      await runNext(root, cid);
      console.error(`\n轮次 ${cid} 已建立并推进到人审停点。下一步：node bin/aitf.mjs serve --root=${root} 后在审核页确认。`);
      break;
    }
    case 'serve': await serveForever({ root, extraRoots: argList('root').slice(1), port: Number(arg('port', '0')), host: arg('host', '127.0.0.1') }); break;
    case 'execute': out(await execute({ root, id })); break;
    case 'resume': out(await resume({ root, id, resignCases: rest.includes('--resign-cases'), reason: arg('reason') })); break;
    case 'abandon': out(abandon({ root, id, reason: arg('reason') })); break;
    case 'report': out(makeReport({ root, id })); break;
    case 'archive': out(archive({ root, id, baselineIndexFile: path.resolve(root, loadConfig(root).baselineIndexFile || 'baseline-index.json') })); break;
    case 'eval': {
      // AI 系统 / Agent / RAG / 蜕变 / 裁判标定 / OWASP 安全 零依赖离线确定性评测
      const kind = arg('kind', 'agent');
      const inputPath = arg('input');
      const raw = inputPath ? read(path.resolve(inputPath)) : read(arg('json', ''));
      if (!raw) die('eval 需要 --input=<json文件路径>', 2);
      let res;
      if (kind === 'agent') res = evaluateAgentTrajectory(raw.trace || raw, raw.expected || {});
      else if (kind === 'rag') res = evaluateRagSample(raw);
      else if (kind === 'metamorphic') res = verifyMetamorphic(raw.cases || [], raw.outputs || []);
      else if (kind === 'judge') {
        const cal = calibrateJudge(raw.human_labels || [], raw.judge_labels || [], raw.human_scores, raw.judge_scores, Number(raw.min_kappa ?? 0.6));
        const bias = detectJudgeBiases(raw.bias_samples || []);
        res = { ok: cal.calibrated && bias.ok, calibration: cal, bias_audit: bias };
      } else if (kind === 'security') res = auditAgenticSecurity(raw);
      else if (kind === 'oracle') res = checkOracleFalsifiability(raw, { strictTautology: !!raw.strict });
      else die(`不支持的 eval 类型：${kind}（允许：agent|rag|metamorphic|judge|security|oracle）`, 2);
      out({ ok: true, kind, result: res });
      if (res.passed === false || res.ok === false) process.exit(1);
      break;
    }
    case 'doctor': {
      // 单人本地环境与被测项目根只读体检（零副作用）
      const checks = [];
      const warnings = [];
      const next_actions = [];
      const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]);
      checks.push({ id: 'node_version', ok: nodeMajor >= 20, detail: `Node.js ${process.versions.node} (要求 >= 20)` });
      if (nodeMajor < 20) next_actions.push('升级 Node.js 至 20+');

      const rootExists = fs.existsSync(root) && fs.statSync(root).isDirectory();
      checks.push({ id: 'root_dir', ok: rootExists, detail: root });
      const hasConfig = rootExists && fs.existsSync(path.join(root, 'framework.config.json'));
      const hasStepsIdx = rootExists && fs.existsSync(path.join(root, 'steps/index.json'));
      const cfg = hasConfig ? loadConfig(root) : null;
      const baselineRel = cfg?.baselineIndexFile || 'baseline-index.json';
      const hasBaseline = rootExists && fs.existsSync(path.resolve(root, baselineRel));

      // 检查 config 声明的基线文件、被测源码目录与 API 配置（对真实工程如海天项目做只读体检）
      const apiBaseUrl = String(cfg?.api?.baseUrl || '').trim();
      const sourcesStatus = {};
      let missingSources = 0;
      if (hasConfig && cfg) {
        for (const k of ['frontend', 'backend', 'tables']) {
          const rel = cfg.sources?.[k]?.dir;
          if (!rel) continue;
          const abs = path.resolve(root, rel);
          const exists = fs.existsSync(abs);
          sourcesStatus[k] = { dir: rel, exists };
          if (!exists) {
            missingSources += 1;
            warnings.push(`framework.config.json 声明的 sources.${k}.dir 不存在：${rel}`);
          }
        }
        const declaredSources = Object.keys(sourcesStatus);
        if (declaredSources.length) {
          checks.push({
            id: 'project_sources',
            ok: missingSources === 0,
            detail: missingSources === 0
              ? `已声明 ${declaredSources.length} 个源码目录且全部可读（${declaredSources.join(', ')}）`
              : `声明 ${declaredSources.length} 个源码目录，缺失 ${missingSources} 个`,
          });
        }
        if (!apiBaseUrl) {
          warnings.push('framework.config.json 中 api.baseUrl 为空；执行 API 类片段前需在受控环境配置基地址');
        }
        const tokenFile = String(cfg?.api?.tokenFile || '').trim();
        if (tokenFile && !fs.existsSync(path.resolve(root, tokenFile))) {
          warnings.push(`framework.config.json 声明的 api.tokenFile 不存在：${tokenFile}`);
        }
      }

      // 检查片段库断链
      let stepsCount = 0;
      const missingStepImpls = [];
      if (hasStepsIdx) {
        const idx = loadIndex(root);
        const entries = Object.values(idx.steps || idx || {});
        stepsCount = entries.length;
        for (const st of entries) {
          if (st && st.impl) {
            const abs = path.resolve(root, st.impl);
            if (!fs.existsSync(abs)) missingStepImpls.push(st.impl);
          }
        }
      }
      if (missingStepImpls.length) warnings.push(`片段库存在 ${missingStepImpls.length} 个缺失实现文件：${missingStepImpls.join(', ')}`);
      checks.push({ id: 'step_registry_integrity', ok: missingStepImpls.length === 0, detail: `已登记 ${stepsCount} 个片段，缺失实现 ${missingStepImpls.length} 个` });

      // 扫描 campaigns 轮次分布与待人工处理项
      const campDir = path.join(root, 'campaigns');
      const stageCounts = {};
      const pendingHuman = [];
      let totalCampaigns = 0;
      if (rootExists && fs.existsSync(campDir)) {
        for (const name of fs.readdirSync(campDir)) {
          const sf = path.join(campDir, name, 'state.json');
          if (!fs.existsSync(sf)) continue;
          totalCampaigns += 1;
          const st = read(sf, null);
          const stage = st?.stage || 'UNKNOWN';
          stageCounts[stage] = (stageCounts[stage] || 0) + 1;
          if (['WAIT_CASE_REVIEW', 'WAIT_REPORT_REVIEW', 'READY', 'EXECUTING', 'REWORK', 'WAIT_ANALYSIS_REVIEW'].includes(stage)) {
            pendingHuman.push({ id: name, stage });
          }
        }
      }
      checks.push({ id: 'campaigns_readable', ok: true, detail: `共 ${totalCampaigns} 个轮次，待关注 ${pendingHuman.length} 个` });
      if (!hasConfig && rootExists) warnings.push(`目录尚未初始化 framework.config.json（可执行 node bin/aitf.mjs start --root=${root} 自动创建）`);
      if (pendingHuman.length) next_actions.push(`有 ${pendingHuman.length} 个轮次处于待评审/待推进状态，可用 node bin/aitf.mjs serve --root=${root} 打开本地工作台处理`);

      // 检查同仓单人本地测试平台（platform/）状态
      const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      const platformMain = path.join(repoRoot, 'platform/app/main.py');
      const platformSchema = path.join(repoRoot, 'platform/db/schema.sqlite.sql');
      const platformStart = path.join(repoRoot, 'platform/start_local.py');
      const platformDb = path.resolve(process.env.PLATFORM_DATA_DIR || path.join(repoRoot, 'platform/data'), 'aitf_local.db');
      const platformReady = fs.existsSync(platformMain) && fs.existsSync(platformSchema) && fs.existsSync(platformStart);
      checks.push({ id: 'platform_local_files', ok: platformReady, detail: platformReady ? '单人本地平台文件齐全（SQLite + 工作台 + 启动脚本）' : '未找到完整 platform/ 本地组件' });

      // 探测本机 Python 解释器
      let pythonBin = '';
      let pythonVer = '';
      for (const cand of ['python', 'py']) {
        try {
          const v = execFileSync(cand, cand === 'py' ? ['-3', '--version'] : ['--version'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
          if (v) { pythonBin = cand; pythonVer = v; break; }
        } catch { /* try next */ }
      }
      checks.push({ id: 'python_available', ok: Boolean(pythonBin), detail: pythonBin ? `${pythonBin} (${pythonVer})` : 'PATH 中未检测到 python/py（可选；仅运行 platform 本地工作台时需要）' });
      if (!pythonBin) warnings.push('PATH 中未检测到 Python；若需启动单人本地 platform 工作台，请安装 Python 3.10+');
      if (platformReady && pythonBin) next_actions.push('运行 python platform/start_local.py 或双击 start_local.bat 启动单人本地工作台（默认 http://127.0.0.1:8765/）');

      const ok = checks.filter(c => ['node_version', 'root_dir', 'step_registry_integrity'].includes(c.id)).every(c => c.ok);
      out({
        ok,
        mode: 'single-user-local',
        node: process.versions.node,
        root,
        aitf_project: {
          initialized: hasConfig,
          config_name: cfg?.name || '',
          baseline_index_file: baselineRel,
          baseline_index_exists: hasBaseline,
          api_base_url_configured: Boolean(apiBaseUrl),
          sources_status: sourcesStatus,
          steps_registered: stepsCount,
          missing_step_impls: missingStepImpls,
          total_campaigns: totalCampaigns,
          stage_counts: stageCounts,
          pending_attention: pendingHuman,
        },
        platform_local: {
          ready: platformReady,
          db_exists: fs.existsSync(platformDb),
          db_path: platformDb,
          start_command: 'python platform/start_local.py',
        },
        checks,
        warnings,
        next_actions,
      });
      if (!ok) process.exit(1);
      break;
    }
    case 'status': showStatus(); break;
    case 'contract': out(read(path.resolve(arg('file', path.join(path.dirname(fileURLToPath(import.meta.url)), '../core/stage_contract.json'))))); break;
    default: die(`未知命令：${cmd}\n可用：start|init|intake|modules|step|analyze|probe|import-cases|design|guard|review|budget|next|serve|execute|resume|report|archive|eval|doctor|status|contract\n（审批双通道：对话 approve/reject 必须带 --attest=<用户原话>；审核页 serve 后点击；resume 用于 EXECUTING 中断恢复；eval 支持 --kind=agent|rag|metamorphic|judge|security|oracle --input=<json>；doctor 用于单人本地环境体检；probe --root=<root> --id=<轮次> --action=<动作> [--arg k=v ...] [--json=<对象>] 用于需求分析/用例设计阶段的受控只读采集——禁止再写临时探测脚本；import-cases --root=<root> --id=<轮次> --kb=<质量资产库根> [--layer=ut,api,ui] [--module=CT,FP] [--priority=P0] [--smoke-only] [--core-only] [--bind=<绑定json>] 用于把知识库文档里的权威用例导入轮次并携带来源追溯）`);
  }
} catch (e) {
  die(e.message || String(e), e.exitCode || 2);
}
