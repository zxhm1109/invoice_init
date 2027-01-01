// ============================================================================
// 历史运行索引（脚本化，替代模型逐目录 ls/cat manifest 拼结论）
//   扫描 reports/{version,functional,regression,erp-sync} 全部 manifest/summary，
//   输出：每层最近 N 轮、按提交聚合、基线偏移（最新回归 vs 上一轮）、缺报告缺 manifest 的孤儿目录
// 用法：bash tools/ft tools/functional/history_index.mjs [--n=8] [--layer=version|st|regression|erp]
//        [--commit=<sha前8位>] [--json]
// 证据：reports/history/index-<HHmmss>.json
// ============================================================================
import fs from 'fs';
import path from 'path';
import { HERE } from './ftlib.mjs';
import { project } from '../lib/config.mjs';
import { versionRootDirs, walkVersionReports } from '../lib/report_roots.mjs';

const ARG = process.argv.slice(2);
const opt = (k, d) => { const a = ARG.find(x => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const has = (f) => ARG.includes(f);
const N = Number(opt('n', 8));
const LAYER = opt('layer', '');
const COMMIT = opt('commit', '');

const walk = (dir, acc = []) => {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
};

const runs = [];

// 三种归档结构统一成一套指标：version-summary（分层）、ST/回归 manifest（summary）、ERP（断言数）
const metrics = (m) => {
  if (m.layers) {
    const L = m.layers;
    const all = [L.ut, L.st, L.regression].filter(Boolean);
    const allCases = [...(L.ut?.cases || []), ...(L.st?.cases || []), ...(L.regression?.cases || [])];
    return {
      pass: all.reduce((n, l) => n + (l.pass || 0), 0),
      fail: all.reduce((n, l) => n + (l.fail || 0), 0),
      skip: L.regression?.skip || 0,
      defect: all.reduce((n, l) => n + (l.defect || 0), 0),
      cases: allCases.length || all.reduce((n, l) => n + ((l.cases || []).length), 0),
      hard_fail: allCases.filter(c => c.verdict === 'FAIL').length,
      not_run: all.filter(l => l.ran === false).length ? Object.entries(L).filter(([, l]) => l.ran === false).map(([k]) => k).join(',') : '',
    };
  }
  const cs = m.cases || [];
  const sum = m.summary || {};
  return {
    pass: sum.pass ?? null, fail: sum.fail ?? null, skip: sum.skip ?? null,
    defect: cs.filter(c => c.verdict === 'DEFECT').length,
    cases: cs.length || (m.assertions || []).length,
    hard_fail: cs.filter(c => c.verdict === 'FAIL').length,
    not_run: '',
  };
};

const push = (layer, file, m) => {
  const dir = path.dirname(file);
  const sha = m.commits?.backend?.sha || m.layers?.commits?.backend?.sha || '';
  const mt = metrics(m);
  const rec = {
    layer, dir: path.relative(HERE, dir).replace(/\\/g, '/'), sha, date: m.date || '', run_id: m.run_id || path.basename(dir),
    verdict: m.verdict || '', ...mt,
    report: '',
  };
  // 报告文件探测
  for (const f of ['版本测试总报告.html', '功能测试报告.html', '核心回归报告.html', 'report.html']) {
    if (fs.existsSync(path.join(dir, f))) { rec.report = path.relative(HERE, path.join(dir, f)).replace(/\\/g, '/'); break; }
  }
  runs.push(rec);
};

// version 归档（按当前项目隔离，兼容旧路径）
for (const f of walkVersionReports(HERE, project(), n => n === 'version-summary.json')) {
  try {
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    push('version', f, m);
  } catch { /* 跳过残缺 */ }
}
// ST 归档
for (const f of walk(`${HERE}/reports/functional`)) {
  if (path.basename(f) !== 'manifest.json') continue;
  try { push('st', f, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { /* 跳过 */ }
}
// 回归归档
for (const f of walk(`${HERE}/reports/regression`)) {
  if (path.basename(f) !== 'manifest.json') continue;
  try { push('regression', f, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { /* 跳过 */ }
}
// ERP 同步
for (const f of walk(`${HERE}/reports/erp-sync`)) {
  if (path.basename(f) !== 'manifest.json') continue;
  try { push('erp', f, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { /* 跳过 */ }
}

const filtered = runs.filter(r => (!LAYER || r.layer === LAYER) && (!COMMIT || (r.sha || '').startsWith(COMMIT)));
const byTime = (a, b) => (b.dir > a.dir ? 1 : -1);
const pad = (s, n) => String(s ?? '').padEnd(n);

// 每层最近 N 轮
const groups = {};
for (const r of filtered) (groups[r.layer] ||= []).push(r);
console.log(`\n历史运行索引（共 ${runs.length} 轮，过滤后 ${filtered.length}）\n`);
for (const layer of ['version', 'st', 'regression', 'erp']) {
  const arr = (groups[layer] || []).sort(byTime).slice(0, N);
  if (!arr.length) continue;
  console.log(`## ${layer}（最近 ${arr.length} 轮）`);
  console.log(`  ${pad('commit', 10)}${pad('用例', 6)}${pad('通过', 6)}${pad('FAIL', 6)}${pad('缺陷', 6)}${pad('SKIP', 6)}${pad('判定', 7)}目录`);
  for (const r of arr) console.log(`  ${pad(r.sha, 10)}${pad(r.cases, 6)}${pad(r.pass, 6)}${pad(r.hard_fail, 6)}${pad(r.defect, 6)}${pad(r.skip, 6)}${pad(r.verdict, 7)}${r.dir}${r.report ? '' : '  ⚠缺报告'}${r.not_run ? '  （未跑：' + r.not_run + '）' : ''}`);
  console.log('');
}

// 按提交聚合（version 层）
const byCommit = {};
for (const r of filtered.filter(x => x.layer === 'version')) (byCommit[r.sha] ||= []).push(r);
const commits = Object.entries(byCommit).sort((a, b) => (b[1][0].dir > a[1][0].dir ? 1 : -1));
if (commits.length) {
  console.log(`## 按提交（version 层，${commits.length} 个提交）`);
  for (const [sha, arr] of commits.slice(0, N)) {
    const latest = arr.sort(byTime)[0];
    console.log(`  ${pad(sha, 10)}${arr.length} 轮  最新 ${latest.dir}  通过 ${latest.pass ?? '?'}/${latest.cases ?? '?'}  FAIL ${latest.hard_fail}  缺陷 ${latest.defect}`);
  }
  console.log('');
}

// 基线偏移：最新两轮 regression
const regs = filtered.filter(r => r.layer === 'regression').sort(byTime);
let drift = null;
if (regs.length >= 2) {
  const [now, prev] = regs;
  drift = {
    current: now.dir, previous: prev.dir,
    pass_delta: (now.pass ?? 0) - (prev.pass ?? 0),
    fail_delta: (now.hard_fail ?? 0) - (prev.hard_fail ?? 0),
    defect_delta: (now.defect ?? 0) - (prev.defect ?? 0),
    skip_delta: (now.skip ?? 0) - (prev.skip ?? 0),
  };
  const fmt = (d) => (d > 0 ? `+${d}` : String(d));
  console.log(`## 回归基线偏移`);
  console.log(`  最新 ${now.dir}：${now.pass} 通过 / ${now.hard_fail} FAIL / ${now.defect} 缺陷 / ${now.skip ?? 0} SKIP`);
  console.log(`  上一 ${prev.dir}`);
  console.log(`  偏移 PASS ${fmt(drift.pass_delta)} / FAIL ${fmt(drift.fail_delta)} / 缺陷 ${fmt(drift.defect_delta)} / SKIP ${fmt(drift.skip_delta)}`);
  if (drift.fail_delta > 0) console.log(`  ⚠ FAIL 增加，需定性是本次改动引入还是环境/数据问题`);
  console.log('');
}

// 孤儿目录：有 manifest 无报告 / 目录空
const orphanDirs = [];
const orphanRoots = [
  ...versionRootDirs(HERE, project()),
  ...['reports/functional', 'reports/regression'].map(d => ({ dir: path.join(HERE, d), excludeDirs: [] })),
];
for (const { dir: root, excludeDirs } of orphanRoots) {
  if (!fs.existsSync(root)) continue;
  for (const f of walk(root)) {
    if (excludeDirs.some(x => f.split(/[\\/]/).includes(x))) continue;
    if (path.basename(f) !== 'manifest.json' && path.basename(f) !== 'version-summary.json') continue;
    const dir = path.dirname(f);
    if (!fs.readdirSync(dir).some(n => n.endsWith('.html'))) orphanDirs.push(path.relative(HERE, dir).replace(/\\/g, '/'));
  }
}
console.log(`## 完整性`);
console.log(`  缺 HTML 报告的运行目录：${orphanDirs.length}${orphanDirs.length ? '\n    ' + orphanDirs.slice(0, 10).join('\n    ') : ''}`);

fs.mkdirSync(`${HERE}/reports/history`, { recursive: true });
const ts = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
const out = `${HERE}/reports/history/index-${ts}.json`;
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), total: runs.length, runs: filtered, by_commit: commits.slice(0, N).map(([sha, arr]) => ({ sha, runs: arr.length })), baseline_drift: drift, missing_report: orphanDirs }, null, 2));
console.log(`\n证据: ${path.relative(HERE, out)}`);
