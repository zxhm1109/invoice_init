// 同轮单用例证据同步器：当 UI 套件根因修复后仅重跑了个别用例，
// 把该用例的真实证据/裁决从套件 manifest+evidence 忠实同步到 AITF 轮次 2-execute，
// 并重算 summary；严禁放宽任何判据，同步后必须重新生成 3-report 过 L0 机检。
// 用法：node tools/sync_case_from_suite.mjs --round=RQ-20261230-UI-FULL-004 --case=TC-SY-007
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QA = path.resolve(ROOT, '..');
const AITF = path.resolve(QA, '../ai-test-framework/bin/aitf.mjs');
const arg = (k, d = '') => {
  const a = process.argv.find(x => x.startsWith(k + '='));
  return a ? a.slice(k.length + 1) : d;
};
const round = arg('--round');
const ids = process.argv.filter(x => x.startsWith('--case=')).map(x => x.slice('--case='.length));
if (!round || !ids.length) throw new Error('必须提供 --round 与至少一个 --case');

const dir = path.join(ROOT, 'campaigns', round);
const outDir = path.join(QA, 'caselib/reports/ui/aitf-haitian-' + round);
const mf = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
const resultPath = path.join(dir, '2-execute/result.json');
const res = JSON.parse(fs.readFileSync(resultPath, 'utf8'));

const uiResult = (id) => {
  const rec = (mf.cases || []).find(c => c.case_id === id);
  if (!rec) throw new Error(`manifest 中缺少 ${id}`);
  const src = JSON.parse(fs.readFileSync(path.join(outDir, 'evidence', `${id}.json`), 'utf8'));
  const shotAbs = rec.screenshot ? path.join(outDir, rec.screenshot) : '';
  const ticket = typeof rec.ticket === 'object' ? (rec.ticket?.code || '') : String(rec.ticket || '');
  const sha = rec.shot_sha256 || rec.screenshot_sha256 || '';
  let stepCoverage = null, aiMark = '';
  const covFile = path.join(outDir, `${id}-step-coverage.json`);
  if (fs.existsSync(covFile)) {
    const cov = JSON.parse(fs.readFileSync(covFile, 'utf8'));
    stepCoverage = {
      totalSteps: cov.totalSteps, executedSteps: cov.executedSteps, coverage: cov.coverage,
      issueCodes: cov.issueCodes || [], formUnresolved: cov.formUnresolved || [],
      detailedButSkipped: (cov.detailedButSkipped || []).map(x => ({ index: x.index, reason: x.reason })),
      insufficientDetail: cov.insufficientDetail || [],
    };
    aiMark = cov.aiMark || '';
  }
  const assertions = Array.isArray(rec.assertions) ? rec.assertions : [];
  const ok = rec.verdict === 'PASS' && assertions.length > 0 && assertions.every(a => a.pass);
  const enriched = {
    ...rec, ticket, screenshot: shotAbs, screenshot_sha256: sha, shot_sha256: sha,
    assertions, evidenceRef: rec.evidenceRef || '',
    requests: Array.isArray(rec.requests) ? rec.requests.slice(-60) : rec.requests,
    netErrors: Array.isArray(rec.netErrors) ? rec.netErrors.slice(-30) : rec.netErrors,
    evidenceKind: ticket ? (rec.evidenceKind || 'business-document') : (rec.evidenceKind || 'no-business-document'),
    stepCoverage, aiMark, vars: { __uiOutDir: outDir },
  };
  // 与 ui_result.mjs 一致：外层 result 内层为 enriched（无自引用，避免循环）
  const base = { ...enriched, result: enriched };
  return { rec: src, enriched: base, ok, shotAbs, sha };
};

for (const id of ids) {
  const { rec, enriched, ok, shotAbs, sha } = uiResult(id);
  if (!fs.existsSync(shotAbs) || !/^[a-f0-9]{64}$/i.test(sha)) throw new Error(`${id} 截图或 SHA256 缺失`);
  const idx = res.cases.findIndex(c => c.id === id);
  if (idx < 0) throw new Error(`result.json 中缺少 ${id}`);
  const prev = res.cases[idx];
  const startedMs = Date.parse(rec.started_at || '');
  const finishedMs = Date.parse(rec.finished_at || '');
  const durationMs = Number.isFinite(startedMs) && Number.isFinite(finishedMs) && finishedMs >= startedMs ? finishedMs - startedMs : prev.duration_ms;

  const updated = {
    ...prev,
    verdict: rec.verdict,
    ticket: enriched.ticket,
    screenshot: shotAbs,
    screenshot_sha256: sha,
    evidenceKind: enriched.evidenceKind,
    evidenceRef: enriched.evidenceRef,
    stepCoverage: enriched.stepCoverage,
    assertions: enriched.assertions,
    duration_ms: durationMs,
    uiSuiteMeasured: true,
    reused: false,
    steps: (prev.steps || []).map(s => s.id === 'HT-UI/suite'
      ? { ...s, ok: true, result: { ...s.result, result: { ...s.result?.result, pass: mf.pass, fail: mf.fail, blocked: mf.blocked } } }
      : s.id === 'HT-UI/result' ? { ...s, ok, result: enriched } : s),
  };
  res.cases[idx] = updated;
  const evPath = path.join(dir, '2-execute/evidence', `${id}.json`);
  fs.writeFileSync(evPath, JSON.stringify({
    id, title: updated.title, oracle: updated.oracle, reused: false,
    verdict: updated.verdict, evidence: `2-execute/evidence/${id}.json`,
    steps: updated.steps, layer: updated.layer, module: updated.module,
    priority: updated.priority, criticality: updated.criticality, smoke: updated.smoke,
    kbSource: updated.kbSource, caseStatus: updated.caseStatus,
    ticket: updated.ticket, screenshot: updated.screenshot,
    screenshot_sha256: updated.screenshot_sha256,
    evidenceKind: updated.evidenceKind, evidenceRef: updated.evidenceRef,
    stepCoverage: updated.stepCoverage, assertions: updated.assertions,
    duration_ms: updated.duration_ms, uiSuiteMeasured: true,
  }, null, 2) + '\n', 'utf8');
  console.log(`SYNC ${id}: ${prev.verdict} -> ${updated.verdict} | 断言 ${updated.assertions.filter(a => a.pass).length}/${updated.assertions.length} | 单号=${updated.ticket || '无'}`);
}

const summary = { PASS: 0, FAIL: 0, DEFECT: 0, SKIP: 0, BLOCKED: 0, UNVERIFIED: 0, INCOMPLETE: 0, UNBOUND: 0 };
for (const c of res.cases) if (summary[c.verdict] !== undefined) summary[c.verdict]++;
res.summary = summary;
fs.writeFileSync(resultPath, JSON.stringify(res, null, 2) + '\n', 'utf8');
console.log('SUMMARY', JSON.stringify(summary));

const r = spawnSync(process.execPath, [AITF, 'report', `--root=${ROOT}`, `--id=${round}`], {
  cwd: ROOT, encoding: 'utf8', timeout: 7200000, stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 8 * 1024 * 1024,
});
console.log(`=== aitf:report exit=${r.status} ===`);
if (r.status !== 0) {
  console.error(String(r.stderr || r.stdout).slice(-2000));
  process.exit(r.status || 1);
}
