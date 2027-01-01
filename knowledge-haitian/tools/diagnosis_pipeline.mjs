// 诊断员管线（2026-12-31 盲测实证后正式化）
// 架构纪律：脚本执行链是唯一裁决源；诊断员只产「意见」，不产 PASS/FAIL；
// 所有真源修复建议必须人审后手工应用，本工具严禁自动写 cases/formal。
//
// 子命令：
//   prepare --round=<id> [--cases=id1,id2] [--out=<dir>]
//       从轮次执行结果提取失败用例诊断数据包（步骤计划/执行结果/失败断言/网络留痕/截图路径）
//       产出：DIAGNOSIS-TASKS.json（待诊断清单）+ bundles/<caseId>.json
//   apply --round=<id> --file=<diagnosis.json> [--reviewer=<名>]
//       消费诊断结果 JSON，按分类路由为动作队列，产出 DIAGNOSIS-REPORT.md
//       FEATURE_MISSING/PRODUCT 自动生成缺陷登记草稿（不自动入台账）
//   status --round=<id>
//
// 分类与路由（与盲测一致）：
//   NAV         -> update-truth   （菜单/路由真源修复建议，需人审）
//   CASE_DEF    -> update-truth   （用例/步骤真源修订建议，需人审）
//   FORM_GAP    -> executor-todo  （专用执行器/表单填写能力待办）
//   DATA        -> data-prep      （造数前置待办）
//   FEATURE_MISSING -> defect-draft（功能未提测，缺陷草稿）
//   PRODUCT     -> defect-draft   （疑似产品缺陷，缺陷草稿）
//   OTHER       -> manual-review
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (k, d = '') => {
  const i = args.indexOf('--' + k);
  if (i >= 0) return args[i + 1];
  const eq = args.find(a => a.startsWith('--' + k + '='));
  return eq ? eq.slice(('--' + k + '=').length) : d;
};
const cmd = args[0];
const ROOT = path.resolve(process.cwd());
if (!cmd || !['prepare', 'apply', 'status'].includes(cmd)) {
  console.error('用法: node tools/diagnosis_pipeline.mjs prepare|apply|status --round=<id> [...]');
  process.exit(1);
}
const round = arg('round');
if (!round) { console.error('缺 --round=<id>'); process.exit(1); }
const campaign = path.join(ROOT, 'campaigns', round);
const readJson = (p, d = null) => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d;
const trim = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

function outDir() {
  const d = arg('out') ? path.resolve(arg('out')) : path.join(ROOT, 'evidence/diagnosis', round);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function parseYamlSteps(id) {
  const f = path.join(ROOT, 'cases/formal', id + '.yaml');
  if (!fs.existsSync(f)) return { title: '', steps: [] };
  const t = fs.readFileSync(f, 'utf8');
  const title = trim((t.match(/^title:\s*(.+)$/m) || [])[1], 80);
  const seg = t.split(/^steps:\s*$/m)[1] || '';
  const actions = [...seg.matchAll(/\n  - action: "?([^"\n]*)"?/g)].map(m => trim(m[1], 140));
  const uis = [...seg.matchAll(/ui: (\{[^\n]*\})/g)].map(m => m[1]);
  return { title, steps: actions.map((action, i) => ({ index: i + 1, action, ui: uis[i] || '(无)' })) };
}

function findStepsFile(dir, id) {
  for (const d of ['.', '__w0', '__w1', '__w2', '__w3', '__w4']) {
    const p = path.join(dir, d, id + '-steps.json');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// 诊断数据包与执行器证据解耦：同一数据格式既喂给盲测也喂给诊断员
function buildBundle(c, execDir) {
  const y = parseYamlSteps(c.id);
  const ev = readJson(path.join(execDir, 'evidence', c.id + '.json')) || {};
  const stepsFile = findStepsFile(execDir, c.id);
  const stepResults = stepsFile
    ? readJson(stepsFile).map(s => ({
        index: s.index, action: trim(s.action, 110), clicked: s.clickedList || [], ok: s.ok,
        submit: s.submit || null, error: trim(s.error, 280),
        messages: (s.messages || []).slice(0, 4).map(m => trim(m, 90)),
      }))
    : [];
  const failed = (c.assertions || ev.assertions || []).filter(a => !a.pass).slice(0, 3).map(a => ({
    name: trim(a.name, 90), expected: trim(a.expected, 160), actual: trim(a.actual, 420),
  }));
  const shot = ev.screenshot ? path.resolve(execDir, ev.screenshot) : null;
  return {
    caseId: c.id, module: c.module || '', title: y.title, verdict: c.verdict,
    stepsPlanned: y.steps, stepResults, failedAssertions: failed,
    blockReason: trim(c.block_reason || ev.block_reason, 220),
    netErrors: (ev.netErrors || []).slice(0, 4).map(trim),
    requestsTail: (ev.requests || []).slice(-8),
    screenshot: shot && fs.existsSync(shot) ? shot : null,
  };
}

const CATEGORIES = ['NAV', 'CASE_DEF', 'FORM_GAP', 'DATA', 'FEATURE_MISSING', 'PRODUCT', 'OTHER'];
const ROUTE = {
  NAV: 'update-truth', CASE_DEF: 'update-truth', FORM_GAP: 'executor-todo',
  DATA: 'data-prep', FEATURE_MISSING: 'defect-draft', PRODUCT: 'defect-draft', OTHER: 'manual-review',
};

if (cmd === 'prepare') {
  const result = readJson(path.join(campaign, '2-execute/result.json'));
  if (!result) { console.error('缺 2-execute/result.json'); process.exit(1); }
  const only = arg('cases');
  const failed = result.cases.filter(c => c.verdict !== 'PASS' && (!only || only.split(',').includes(c.id)));
  const d = outDir();
  const bundlesDir = path.join(d, 'bundles');
  fs.mkdirSync(bundlesDir, { recursive: true });
  const execDir = path.join(campaign, '2-execute');
  const tasks = [];
  for (const c of failed) {
    const b = buildBundle(c, execDir);
    fs.writeFileSync(path.join(bundlesDir, c.id + '.json'), JSON.stringify(b, null, 1));
    tasks.push({ caseId: c.id, verdict: c.verdict, status: 'pending', bundle: 'bundles/' + c.id + '.json' });
  }
  fs.writeFileSync(path.join(d, 'DIAGNOSIS-TASKS.json'), JSON.stringify({ round, generatedAt: new Date().toISOString(), tasks }, null, 1));
  console.log(`prepare 完成：${tasks.length} 条失败用例数据包 -> ${d}`);
  console.log('下一步：由独立诊断会话逐包产出 JSON（字段=caseId/category/confidence/reason/evidenceCited），再 apply。');
}

if (cmd === 'apply') {
  const d = outDir();
  const tasksFile = path.join(d, 'DIAGNOSIS-TASKS.json');
  const tasks = readJson(tasksFile);
  if (!tasks) { console.error('缺 DIAGNOSIS-TASKS.json，先 prepare'); process.exit(1); }
  const src = arg('file');
  if (!src || !fs.existsSync(src)) { console.error('缺 --file=<诊断结果.json>'); process.exit(1); }
  const reviewer = arg('reviewer', 'anonymous');
  const diagnoses = JSON.parse(fs.readFileSync(src, 'utf8'));
  const byId = new Map(tasks.tasks.map(t => [t.caseId, t]));
  const bad = diagnoses.filter(x => !CATEGORIES.includes(x.category) || !byId.has(x.caseId));
  if (bad.length) { console.error('非法条目（分类不合法或不在待诊断清单）:', bad.map(x => x.caseId).join(',')); process.exit(1); }
  // 归档原始诊断（含评审员署名，可追溯）
  fs.writeFileSync(path.join(d, `DIAGNOSIS-${reviewer}-${Date.now()}.json`), JSON.stringify({ round, reviewer, at: new Date().toISOString(), diagnoses }, null, 1));

  const routed = {};
  for (const x of diagnoses) {
    const t = byId.get(x.caseId);
    t.status = 'diagnosed'; t.diagnosis = { category: x.category, confidence: x.confidence, reason: trim(x.reason, 200), reviewer };
    const action = ROUTE[x.category];
    (routed[action] ||= []).push({ ...x, action });
  }
  fs.writeFileSync(tasksFile, JSON.stringify(tasks, null, 1));

  // 缺陷草稿（不自动入台账；人审后用 defect_register.mjs add 登记）
  const drafts = routed['defect-draft'] || [];
  fs.mkdirSync(path.join(d, 'defect-drafts'), { recursive: true });
  for (const x of drafts) {
    const draft = {
      id: `BUG-DRAFT-${x.caseId}`, type: x.category === 'PRODUCT' ? '疑似产品缺陷' : '功能未提测',
      severity: '待定', title: `[${x.caseId}] ${trim(x.reason, 80)}`,
      caseIds: [x.caseId], discoveredIn: round, source: '诊断员管线（意见，需人审）',
      actual: trim(x.reason, 400), expected: '见诊断依据', evidence: ['evidence/diagnosis/' + round + '/bundles/' + x.caseId + '.json'],
      evidenceCited: trim(x.evidenceCited, 300), status: 'DRAFT',
    };
    fs.writeFileSync(path.join(d, 'defect-drafts', `${x.caseId}.draft.json`), JSON.stringify(draft, null, 1));
  }

  // 路由报告
  const lines = [`# 诊断报告 · ${round}`, '', `- 评审员: ${reviewer} · 时间: ${new Date().toISOString()}`, `- 诊断 ${diagnoses.length}/${tasks.tasks.length} 条`, ''];
  for (const [action, items] of Object.entries(routed)) {
    lines.push(`## 动作队列：${action}（${items.length} 条）`);
    for (const x of items) lines.push(`- **${x.caseId}** [${x.category} conf=${x.confidence}] ${trim(x.reason, 140)}${x.evidenceCited ? '｜证据: ' + trim(x.evidenceCited, 90) : ''}`);
    lines.push('');
  }
  lines.push('> 纪律：本报告全部为诊断意见；裁决唯一来源仍是脚本执行链。update-truth 类修复须人审后手工应用；defect-draft 须人审后用 defect_register.mjs add 登记。');
  const reportPath = path.join(d, 'DIAGNOSIS-REPORT.md');
  fs.writeFileSync(reportPath, lines.join('\n') + '\n');
  console.log(`apply 完成：${diagnoses.length} 条已路由 -> ${reportPath}`);
  for (const [action, items] of Object.entries(routed)) console.log(`  ${action}: ${items.length}`);
}

if (cmd === 'status') {
  const tasks = readJson(path.join(outDir(), 'DIAGNOSIS-TASKS.json'), { tasks: [] });
  const st = {};
  for (const t of tasks.tasks) st[t.status] = (st[t.status] || 0) + 1;
  console.log(JSON.stringify({ round, counts: st }, null, 1));
}
