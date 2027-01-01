// ============================================================================
// ST 用例注册表 · 每轮提交测试的用例自动回流，跨轮可发现/可重跑/可复用
// 归档：cases/st-case-registry.json（按 case_id 聚合，元数据取 CASE_META，执行结果取 cases）
// 用法（统一经 bash tools/ft）：
//   bash tools/ft tools/functional/st_case_registry.mjs build            全量重建（扫描历史 manifest）
//   bash tools/ft tools/functional/st_case_registry.mjs list             列出全部用例
//   bash tools/ft tools/functional/st_case_registry.mjs match <关键词>    找出可复用用例 + 重跑命令
// 自动回流：ftlib 的 R.run 收尾调 upsertManifest()，无需改每个 ST 脚本。
// 重跑：bash tools/ft <注册表里的 script> --only=<case_id>
// ============================================================================
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const REG = `${HERE}/cases/st-case-registry.json`;

const load = () => fs.existsSync(REG) ? JSON.parse(fs.readFileSync(REG, 'utf8')) : { updated_at: '', cases: {} };
const save = (r) => { r.updated_at = new Date().toISOString(); fs.writeFileSync(REG, JSON.stringify(r, null, 2)); };

export function upsertManifest(manifest, evidenceDir, syncAssets = true) {
  const reg = load();
  const meta = {};
  for (const m of (manifest.case_meta || [])) meta[m.id] = m;
  const results = {};
  for (const c of (manifest.cases || [])) results[c.case_id] = c;
  const ids = new Set([...Object.keys(meta), ...Object.keys(results)]);
  // 复合键 = 脚本#用例ID：不同脚本重复用 CM-G1 这类短 ID，单纯按 id 聚合会串台
  const script = manifest.script || '';
  let executed = 0;
  for (const id of ids) {
    const key = `${script}#${id}`;
    const m = meta[id] || {}, c = results[id] || {};
    const prev = reg.cases[key] || {};
    const didRun = !!results[id];   // --only 单组重跑时只给实际执行的用例累加，其余仅登记定义
    if (didRun) executed++;
    reg.cases[key] = {
      id,
      key,
      name: m.name || c.name || prev.name || id,
      short: m.short || prev.short || '',
      layer: m.layer || prev.layer || '',
      script: script || prev.script || '',
      api: m.api || prev.api || '',
      source: m.source || prev.source || '',
      precondition: m.precondition || prev.precondition || '',
      expected: m.expected || prev.expected || [],
      defect_ref: m.defect_ref || c.defect_ref || prev.defect_ref || '',
      first_seen: prev.first_seen || manifest.date || '',
      last_seen: didRun ? (manifest.date || prev.last_seen) : prev.last_seen,
      runs: num(prev.runs) + (didRun ? 1 : 0),
      last_verdict: didRun ? (c.verdict || prev.last_verdict) : prev.last_verdict,
      last_commit: didRun ? (manifest.commits?.backend?.sha || prev.last_commit) : prev.last_commit,
      last_evidence: didRun ? (evidenceDir || '').replace(/\\/g, '/').replace(HERE + '/', '') : prev.last_evidence,
      assertion_count: didRun ? (c.assertions || []).length : prev.assertion_count || 0,
    };
  }
  save(reg);
  // 联动刷新统一用例资产库（YAML + ST 合并），失败不影响回流
  if (syncAssets) try {
    execFileSync(process.execPath, [`${HERE}/tools/functional/case_assets.mjs`, 'build'], { cwd: HERE, encoding: 'utf8', stdio: 'pipe' });
  } catch { /* 资产库刷新失败不影响 ST 回流 */ }
  return { registered: ids.size, executed };
}
const num = (x) => Number(x) || 0;

const walkManifests = (dir, acc = []) => {
  if (!fs.existsSync(dir)) return acc;
  for (const n of fs.readdirSync(dir)) {
    const p = `${dir}/${n}`;
    if (fs.statSync(p).isDirectory()) walkManifests(p, acc);
    else if (n === 'manifest.json') acc.push(p);
  }
  return acc;
};

export function build() {
  fs.writeFileSync(REG, JSON.stringify({ updated_at: '', cases: {} }, null, 2));
  let n = 0;
  for (const p of walkManifests(`${HERE}/reports/functional`)) {
    try {
      const m = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!m.script) continue;
      upsertManifest(m, path.dirname(p), false);   // build 内不逐条刷新资产库，末尾统一刷一次
      n++;
    } catch { /* 坏 manifest 跳过 */ }
  }
  try {
    execFileSync(process.execPath, [`${HERE}/tools/functional/case_assets.mjs`, 'build'], { cwd: HERE, encoding: 'utf8', stdio: 'pipe' });
  } catch { /* 资产库刷新失败不影响注册表重建 */ }
  return n;
}

const pad = (s, w) => String(s == null ? '' : s).slice(0, w).padEnd(w);
export function formatList(reg, filter = '') {
  const rows = Object.values(reg.cases)
    .filter(c => !filter || [c.id, c.name, c.short, c.layer, c.api, c.source, c.precondition, c.script, ...(c.expected || [])].join(' ').toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => pad(a.id, 20).localeCompare(pad(b.id, 20)));
  const head = `${pad('用例ID', 18)} ${pad('层', 7)} ${pad('次数', 5)} ${pad('最近判定', 9)} ${pad('名称', 40)} 脚本`;
  return [`共 ${rows.length} 条可复用用例`, head, ...rows.map(c => `${pad(c.id, 18)} ${pad(c.layer, 7)} ${pad(c.runs, 5)} ${pad(c.last_verdict, 9)} ${pad(c.name, 40)} ${c.script}   # bash tools/ft ${c.script} --only=${c.id}`)].join('\n');
}
export function replayCommand(key) {
  const c = load().cases[key];
  if (!c) return '';
  return `bash tools/ft ${c.script} --only=${c.id}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'build') {
    const n = build();
    console.log(`注册表重建完成：扫描 ${n} 份 manifest，产出 ${REG}`);
    console.log(formatList(load()));
  } else if (cmd === 'list') {
    console.log(formatList(load(), rest[0] || ''));
  } else if (cmd === 'match') {
    const kw = rest.join(' ');
    if (!kw) { console.log('用法: st_case_registry.mjs match <关键词>'); process.exitCode = 2; }
    else console.log(formatList(load(), kw));
  } else {
    console.log('用法: build | list [过滤] | match <关键词>');
    process.exitCode = 2;
  }
}
