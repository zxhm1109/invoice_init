// 盲测数据包准备（2026-12-31）
// 实验1：17 条 SMOKE-006 失败证据 → 诊断员盲测数据包（隐去缺陷台账结论）
// 实验2：10 条 PASS/证据样本（3 已知问题 + 7 已确证）→ 审计员盲测数据包（中性编号 S1..S10 打乱）
import fs from 'node:fs';
import path from 'node:path';

const QA = path.resolve(process.cwd());
const KH = path.join(QA, 'knowledge-haitian');
const SMOKE = path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-SMOKE-006');
const OUT = path.join(KH, 'evidence/audits/blindtest-20261231');
fs.mkdirSync(path.join(OUT, 'exp1'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'exp2'), { recursive: true });

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const trim = (s, n = 220) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

// 从 YAML 提取 title 与 steps(action+ui)
function parseYaml(id) {
  const t = fs.readFileSync(path.join(KH, 'cases/formal', id + '.yaml'), 'utf8');
  const title = trim((t.match(/^title:\s*(.+)$/m) || [])[1], 80);
  const stepSeg = (t.split(/^steps:\s*$/m)[1] || '');
  const actions = [...stepSeg.matchAll(/\n  - action: "?([^"\n]*)"?/g)].map(m => trim(m[1], 120));
  const uis = [...stepSeg.matchAll(/ui: (\{[^\n]*\})/g)].map(m => m[1]);
  const steps = actions.map((action, i) => ({ index: i + 1, action, ui: uis[i] || '(无)' }));
  return { title, steps };
}

// 找 steps 明细文件（root 或 __w0..2）
function findStepsFile(id) {
  for (const d of ['.', '__w0', '__w1', '__w2']) {
    const p = path.join(SMOKE, d, id + '-steps.json');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolveShot(evidenceJson, baseDir) {
  const rel = evidenceJson.screenshot;
  if (!rel) return null;
  const abs = path.resolve(baseDir, rel);
  return fs.existsSync(abs) ? abs : null;
}

// ===== 实验 1 =====
const EXP1_IDS = ['TC-ST-005', 'TC-ST-012', 'TC-ST-019', 'TC-BL-004', 'TC-BL-008', 'TC-BL-012', 'TC-CU-003', 'TC-DH-004', 'TC-DH-005', 'TC-DH-006', 'TC-IN-002', 'TC-IN-007', 'TC-MD-001', 'TC-SY-002', 'TC-WL-002', 'TC-WL-006', 'TC-RG-001'];
for (const id of EXP1_IDS) {
  const ev = readJson(path.join(SMOKE, 'evidence', id + '.json'));
  const y = parseYaml(id);
  const stepsFile = findStepsFile(id);
  const stepResults = stepsFile
    ? readJson(stepsFile).map(s => ({
        index: s.index,
        action: trim(s.action, 100),
        clicked: s.clickedList || [],
        ok: s.ok,
        submit: s.submit || null,
        error: trim(s.error, 260),
        messages: (s.messages || []).slice(0, 4).map(m => trim(m, 80)),
      }))
    : [];
  const failed = (ev.assertions || []).filter(a => !a.pass).slice(0, 3).map(a => ({
    name: trim(a.name, 80), expected: trim(a.expected, 160), actual: trim(a.actual, 400),
  }));
  const shot = resolveShot(ev, SMOKE);
  const bundle = {
    caseId: id, module: ev.module, title: y.title, verdict: ev.verdict,
    stepsPlanned: y.steps, stepResults, failedAssertions: failed,
    blockReason: trim(ev.block_reason, 200),
    netErrors: (ev.netErrors || []).slice(0, 4).map(trim),
    requestsTail: (ev.requests || []).slice(-8),
    screenshot: shot,
  };
  fs.writeFileSync(path.join(OUT, 'exp1', id + '.json'), JSON.stringify(bundle, null, 1));
}

// ===== 实验 2 =====
const EXP2_SRC = [
  ['S1', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-CT-019.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004')],
  ['S2', path.join(KH, 'evidence/audits/ui/TC-SY-007.false-green.bak.json'), path.join(KH, 'evidence/audits/ui')],
  ['S3', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-CT-048.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004')],
  ['S4', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261228-006/evidence/TC-CT-049.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261228-006')],
  ['S5', path.join(QA, 'caselib/reports/ui/debug-ct-smoke7/evidence/TC-CT-007.json'), path.join(QA, 'caselib/reports/ui/debug-ct-smoke7')],
  ['S6', path.join(KH, 'evidence/audits/ui/TC-CU-006.pseudo-ticket.bak.json'), path.join(KH, 'evidence/audits/ui')],
  ['S7', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-CT-021.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004')],
  ['S8', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-FP-022.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004')],
  ['S9', path.join(QA, 'caselib/reports/ui/debug-syrg/evidence/TC-SY-002.json'), path.join(QA, 'caselib/reports/ui/debug-syrg')],
  ['S10', path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-CT-017.json'), path.join(QA, 'caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004')],
];
for (const [sid, src, baseDir] of EXP2_SRC) {
  const ev = readJson(src);
  const y = parseYaml(ev.case_id || 'TC-CT-049');
  const shot = resolveShot(ev, baseDir);
  const bundle = {
    sampleId: sid,
    caseTitle: y.title,
    verdict: ev.verdict,
    ticket: { code: ev.ticket?.code ?? null, kind: ev.ticket?.kind ?? null, label: trim(ev.ticket?.label, 120) },
    evidenceRef: ev.evidenceRef || null,
    executed: ev.executed,
    startedAt: ev.started_at, finishedAt: ev.finished_at,
    screenshot: shot,
    assertions: (ev.assertions || []).slice(0, 15).map(a => ({
      name: trim(a.name, 90), pass: a.pass, expected: trim(a.expected, 140), actual: trim(a.actual, 260),
    })),
  };
  fs.writeFileSync(path.join(OUT, 'exp2', sid + '.json'), JSON.stringify(bundle, null, 1));
}
console.log('exp1:', fs.readdirSync(path.join(OUT, 'exp1')).length, 'bundles; exp2:', fs.readdirSync(path.join(OUT, 'exp2')).length, 'bundles');
// 校验截图存在性
const missing = [];
for (const d of ['exp1', 'exp2']) {
  for (const f of fs.readdirSync(path.join(OUT, d))) {
    const b = readJson(path.join(OUT, d, f));
    if (!b.screenshot || !fs.existsSync(b.screenshot)) missing.push(d + '/' + f);
  }
}
console.log('缺截图的包:', missing.length ? missing.join(', ') : '无');
