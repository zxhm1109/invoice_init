// ============================================================================
// ★提交盘点脚本（2026-12-07，skill 脚本化改造）——把模型逐条跑的 git 操作收成一条命令
// 用法（一律 bash tools/ft <脚本>）：
//   bash tools/ft tools/functional/scan_commits.mjs                 默认：fetch 双仓库 + 今日提交 + 未测比对
//   bash tools/ft tools/functional/scan_commits.mjs --since=2026-12-01   指定起始日期
//   bash tools/ft tools/functional/scan_commits.mjs --days=7             最近 N 天
//   bash tools/ft tools/functional/scan_commits.mjs --no-fetch           跳过 fetch（离线排障）
//   bash tools/ft tools/functional/scan_commits.mjs --diff=<sha>         输出单提交 diff 三层信号
//   bash tools/ft tools/functional/scan_commits.mjs --json=<path>        指定结构化结果落盘路径
// 输出：stdout 人可读摘要 + 结构化 JSON 落盘 reports/commits/<date>/scan-<HHmmss>.json
// 不做任何写操作（不 merge / 不 checkout / 不改测试环境数据），失败即停不重试。
// ============================================================================
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { HERE as CONFIG_HERE, mainRepos, profileName, project } from '../lib/config.mjs';
import { versionRootDirs } from '../lib/report_roots.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
// 仓库清单来自配置（repos.*），脚本内不再写死路径
const REPOS = Object.fromEntries(mainRepos().map(r => [r.name, r.path]));
const argv = process.argv.slice(2);
const arg = (k, d) => { const p = argv.find(x => x.startsWith(k + '=')); return p ? p.slice(k.length + 1) : d; };
const has = (k) => argv.includes(k);

const p2 = n => String(n).padStart(2, '0');
const now = new Date();
const DATE = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const TS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const noFetch = has('--no-fetch');
const since = arg('--since', arg('--days', '') ? '' : DATE);
const days = arg('--days', '');
const diffSha = arg('--diff', '');

const git = (repo, ...args) => {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} @${repo} 失败: ${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  return r.stdout.trim();
};

// ---------- 1) fetch 双仓库（脚本承担，模型不再逐条跑） ----------
const fetchResult = {};
for (const [name, repo] of Object.entries(REPOS)) {
  if (noFetch) { fetchResult[name] = { skipped: true }; continue; }
  const branch = git(repo, 'branch', '--show-current');
  const r = spawnSync('git', ['-C', repo, 'fetch', 'origin', branch], { encoding: 'utf8', timeout: 60000 });
  fetchResult[name] = { branch, ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim().slice(0, 500) };
  if (r.status !== 0) throw new Error(`fetch ${name}(${branch}) 失败: ${fetchResult[name].out}`);
}

// ---------- 2) HEAD / 远端 / 提交清单 ----------
const range = days ? `--since=${days} days ago` : (since ? `--since=${since} 00:00:00` : '');
const logFmt = '%H|%h|%ad|%an|%s';
const repos = {};
for (const [name, repo] of Object.entries(REPOS)) {
  const branch = git(repo, 'branch', '--show-current');
  const headShort = git(repo, 'rev-parse', '--short=8', 'HEAD');
  const headFull = git(repo, 'rev-parse', 'HEAD');
  const remote = git(repo, 'rev-parse', '--short=8', `origin/${branch}`);
  const logArgs = ['log', '--abbrev=8', '--date=format:%Y-%m-%d %H:%M', `--pretty=format:${logFmt}`];
  if (range) logArgs.splice(1, 0, range);
  const lines = git(repo, ...logArgs).split('\n').filter(Boolean);
  const commits = lines.map(l => {
    const [full, short, date, author, subject] = l.split('|');
    return { sha: short, full, date, author, subject, tested: false };
  });
  repos[name] = { repo, branch, head: headShort, head_full: headFull, remote, ahead: remote !== headShort, commits };
}

// ---------- 3) 已测提交比对（从归档 manifest 聚合，不靠模型翻目录） ----------
const tested = Object.fromEntries(Object.keys(REPOS).map(k => [k, new Set()]));
const REPO_KEYS = Object.keys(REPOS);
const scanDir = (dir, excludeDirs = []) => {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  // 归档层级不固定：reports/functional/<date>/<sha>/<ts>/manifest.json，
  // 也可能 reports/version/<project>/<date>/<sha>/<ts>/version-summary.json —— 逐层深度遍历
  for (const name of fs.readdirSync(dir)) {
    if (excludeDirs.includes(name)) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) { n += scanDir(p); continue; }
    if (name !== 'manifest.json' && name !== 'version-summary.json') continue;
    try {
      const m = JSON.parse(fs.readFileSync(p, 'utf8'));
      // manifest.json: 顶层 commits；version-summary.json: commits 或 layers 内可能嵌套
      const candidates = [m.commits, m.layers?.commits, m.summary?.commits].filter(Boolean);
      for (const c of candidates) {
        for (const key of REPO_KEYS) {
          const sha = c[key]?.sha;
          if (sha && /^[0-9a-f]{7,40}$/i.test(sha)) tested[key].add(sha.slice(0, 8));
        }
      }
      n++;
    } catch { /* 残缺归档跳过 */ }
  }
  return n;
};
const archives = [
  ...versionRootDirs(HERE, project()).map(x => ({ dir: x.dir, excludeDirs: x.excludeDirs })),
  { dir: path.join(HERE, 'reports/functional'), excludeDirs: [] },
  { dir: path.join(HERE, 'reports/regression'), excludeDirs: [] },
].reduce((n, x) => n + scanDir(x.dir, x.excludeDirs), 0);
for (const name of Object.keys(repos)) {
  for (const c of repos[name].commits) {
    c.tested = [...tested[name]].some(t => t.startsWith(c.sha) || c.sha.startsWith(t));
  }
}

// ---------- 4) 单提交 diff 三层信号（pr-to-case 口径：注释不可靠，看 diff 结构） ----------
let diff = null;
if (diffSha) {
  const repo = Object.values(REPOS).find(r => {
    try { git(r, 'rev-parse', '--verify', diffSha + '^{commit}'); return true; } catch { return false; }
  });
  if (!repo) throw new Error(`--diff=${diffSha} 在已配置仓库（${Object.keys(REPOS).join("/")}）中均不存在`);
  const stat = git(repo, 'show', '--stat', '--pretty=format:', diffSha);
  const files = git(repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', diffSha).split('\n').filter(Boolean);
  const patch = git(repo, 'show', '--format=', '--unified=0', diffSha);
  const signal = (re, label) => {
    const lines = patch.split('\n').filter(l => /^\+/.test(l) && !l.startsWith('+++') && re.test(l));
    return { label, count: lines.length, sample: lines.slice(0, 6).map(s => s.slice(1, 160)) };
  };
  diff = {
    sha: diffSha, repo,
    files,
    signals: [
      signal(/@Rule|@NotNull|@NotBlank|validate|throw new BusinessException/, '字段与校验'),
      signal(/set[A-Z]\w*\(|enum |StatusEnum|= *\d+;/, '状态与枚举/派生'),
      signal(/Mapper\.|\.xml|SELECT |UPDATE |INSERT |DELETE |<select|<update/, 'SQL与映射'),
      signal(/Mcp|mcp|@Tool|pageNo|pageSize|bankCode/, 'MCP入参与分页'),
    ],
    stat: stat.slice(0, 1200),
    note: '注释只做一致性告警，不参与测试范围计算（pr-to-case.md）',
  };
}

// ---------- 5) 输出 ----------
const result = {
  generated_at: now.toISOString(), date: DATE, since: days ? `${days} days ago` : since,
  fetch: fetchResult, archives_scanned: archives,
  repos,
  untested: Object.fromEntries(Object.entries(repos).map(([k, r]) => [k, r.commits.filter(c => !c.tested).map(c => ({ sha: c.sha, date: c.date, subject: c.subject }))])),
  diff,
};
const outPath = arg('--json', `${HERE}/reports/commits/${DATE}/scan-${TS}.json`);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(result, null, 2));

console.log(`# 提交盘点 [${profileName()}] ${DATE} ${days ? '最近' + days + '天' : 'since ' + since} | fetch=${noFetch ? 'skip' : 'done'} | 归档扫描 ${archives} 份`);
for (const [name, r] of Object.entries(repos)) {
  console.log(`## ${name}: HEAD ${r.head} (${r.branch}) 远端 ${r.remote}${r.ahead ? '  ⚠ 本地落后远端' : ''}`);
  console.log(`  区间提交 ${r.commits.length} 条，未测 ${result.untested[name].length} 条`);
  for (const c of r.commits) console.log(`  ${c.tested ? '✓已测' : '○未测'} ${c.sha} ${c.date} ${c.author} | ${c.subject}`);
  if (!r.commits.length) console.log('  （区间无提交）');
}
if (diff) {
  console.log(`\n## diff ${diff.diffSha || diffSha} @${diff.repo}`);
  console.log('  文件: ' + diff.files.join(', '));
  for (const s of diff.signals) console.log(`  ${s.label}: ${s.count} 处` + (s.sample.length ? '\n    ' + s.sample.join('\n    ') : ''));
}
console.log('\n# 结论：' + (
  Object.values(result.untested).every(v => !v.length)
    ? '区间提交均已测'
    : `存在未测提交 ${Object.entries(result.untested).map(([k, v]) => k + "=" + v.length).join(" ")}`
));
console.log('# 结构化结果: ' + path.relative(HERE, outPath).replace(/\\/g, '/'));
