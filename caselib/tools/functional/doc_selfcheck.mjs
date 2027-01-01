// ============================================================================
// Skill 文档自检（脚本化，替代模型人肉核对文档里的命令/路径/编号是否还存在）
//   检查 SKILL.md + references/*.md 中引用的：
//     ① 脚本路径（bash tools/ft <x> / tools/x.mjs / python tools/x.py）是否存在
//     ② 用例编号（CM-Gx / WK-Gx / UI-xx / 回归 A1 等）是否在注册表或回归 suite 中
//     ③ 功能编号（FC-<系统>-<域>-<序号>）是否在 feature-cases.json 中
//     ④ 是否残留「让模型手工跑 git」的过时指令（未被「禁止」标注的 git fetch/log/diff）
//   用法：bash tools/ft tools/functional/doc_selfcheck.mjs [--strict]
//   退出码：0=无断链；1=有断链（--strict 时警告也算）
// ============================================================================
import fs from 'fs';
import path from 'path';
import { HERE } from './ftlib.mjs';

const SKILL_DIR = 'C:/Users/admin1/.workbuddy/skills/funong-ctrm-qa-scenario-design';
const strict = process.argv.includes('--strict');
const docs = [path.join(SKILL_DIR, 'SKILL.md'),
  ...fs.readdirSync(path.join(SKILL_DIR, 'references')).filter(f => f.endsWith('.md')).map(f => path.join(SKILL_DIR, 'references', f))];

// 已知编号源
const registry = JSON.parse(fs.readFileSync(`${HERE}/cases/st-case-registry.json`, 'utf8'));
const stIds = new Set(Object.values(registry.cases).map(c => c.id));
const features = JSON.parse(fs.readFileSync(`${HERE}/cases/feature-cases.json`, 'utf8'));
const fcIds = new Set([...Object.keys(features.features), ...Object.values(features.features).map(f => f.legacy_id).filter(Boolean)]);
const suite = fs.readFileSync(`${HERE}/cases/core-regression-suite.yaml`, 'utf8');
const regIds = new Set([...suite.matchAll(/^\s+- id:\s*([A-Za-z0-9_-]+)\s*$/gm)].map(m => m[1]));
// 回归衍生编号（A2b/A2-5/UI-M1-4 等）靠前缀命中
const near = (id, set) => [...set].some(s => s === id || s.startsWith(id) || id.startsWith(s));

const brokenFiles = [], unknownIds = [], manualGit = [];
for (const doc of docs) {
  const rel = path.relative(SKILL_DIR, doc).replace(/\\/g, '/');
  const text = fs.readFileSync(doc, 'utf8');
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);

  for (const span of spans) {
    if (span.includes('<') || span.includes('*') || span.includes('...')) continue;
    const paths = [
      ...span.matchAll(/bash tools\/ft\s+(tools\/[\w./-]+)/g).map(m => m[1]),
      ...span.matchAll(/(?:python|node|bash)\s+(tools\/[\w./-]+\.(?:py|mjs|ps1|sh))/g).map(m => m[1]),
      ...span.matchAll(/(?:^|\s)(tools\/(?:functional|regression|ut|report|erp|logs)\/[\w.-]+\.(?:mjs|py|ps1|sh))/g).map(m => m[1]),
    ];
    for (const p of paths) if (!fs.existsSync(path.join(HERE, p))) brokenFiles.push({ doc: rel, ref: p });
    for (const m of span.matchAll(/(cases\/[\w.-]+\.yaml)/g)) {
      if (!fs.existsSync(path.join(HERE, m[1]))) brokenFiles.push({ doc: rel, ref: m[1] });
    }
  }

  // 用例编号
  for (const m of text.matchAll(/\b((?:CM|WK)-G\d+)\b/g)) if (!near(m[1], stIds)) unknownIds.push({ doc: rel, id: m[1], kind: 'ST' });
  for (const m of text.matchAll(/\b((?:UI-[A-Z]\d+)(?:-\d+)?)\b/g)) if (!near(m[1], regIds)) unknownIds.push({ doc: rel, id: m[1], kind: 'UI' });
  // 功能编号
  for (const m of text.matchAll(/\b(FC-[A-Z]+-[A-Z]{2}-\d{2})\b/g)) if (!fcIds.has(m[1])) unknownIds.push({ doc: rel, id: m[1], kind: 'FC' });

  // 手工 git 指令扫描（同段落含「禁止」视为已标注红线）
  for (const line of text.split('\n')) {
    if (!/git\s+(fetch|log|diff|show)\b/.test(line)) continue;
    if (/禁止|不得|不要|别|红线|脚本化/.test(line)) continue;
    if (/scan_commits|run_core_regression|rev-parse|--diff=/.test(line)) continue; // 脚本内部/参数说明
    manualGit.push({ doc: rel, line: line.trim().slice(0, 110) });
  }
}

const dedup = (arr, keyf) => { const m = new Map(); for (const a of arr) m.set(keyf(a), a); return [...m.values()]; };
const broken = dedup(brokenFiles, x => x.doc + '|' + x.ref);
const ids = dedup(unknownIds, x => x.doc + '|' + x.id + '|' + x.kind);
const gitLines = dedup(manualGit, x => x.doc + '|' + x.line);

// ---------- 配置化红线扫描：脚本内不得再出现环境地址/账号密码/仓库路径 ----------
// 唯一允许的位置：config/caselib.config.json 与 tools/lib/config.mjs|config.py（加载器本身）
const HARDCODE = [
  ['IP', /192\.168\.\d{1,3}\.\d{1,3}/],
  ['域名', /public\.inner\.efunong\.com/],
  ['DB密码', /***/],
  ['ERP密码', /'***'|"***"/],
  ['仓库路径', /F:[\\/]ctrm-src/],
  ['本机Chrome', /C:\/Users\/[^/]+\/AppData\/Local\/Google\/Chrome/],
  ['token直读', /readFileSync\([^)]*raw\/ui_auth\.json/],
];
const ALLOW = new Set(['tools/lib/config.mjs', 'tools/lib/config.py', 'tools/functional/doc_selfcheck.mjs']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return /node_modules|reports|logs|raw/.test(p) ? [] : walk(p);
  return /\.(mjs|js|py|ps1|sh)$/.test(p) ? [p] : [];
});
const hardcoded = [];
for (const f of walk(path.join(HERE, 'tools'))) {
  const rel = path.relative(HERE, f).replace(/\\/g, '/');
  if (ALLOW.has(rel)) continue;
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const [kind, re] of HARDCODE) {
      if (re.test(line)) hardcoded.push({ file: rel, line: i + 1, kind, text: line.trim().slice(0, 100) });
    }
  });
}
const hard = dedup(hardcoded, x => x.file + '|' + x.line);

console.log(`\nSkill 文档自检（${docs.length} 个文件）`);
console.log(`  脚本/路径断链：${broken.length}`);
for (const b of broken) console.log(`    ✗ ${b.doc} → ${b.ref}`);
console.log(`  未知用例/功能编号：${ids.length}`);
for (const u of ids.slice(0, 20)) console.log(`    ? ${u.doc} → ${u.id}（${u.kind}，注册表/套件/功能库均无此编号）`);
console.log(`  疑似让模型手工跑 git 的过时描述：${gitLines.length}`);
for (const g of gitLines.slice(0, 12)) console.log(`    ! ${g.doc}: ${g.line}`);
console.log(`  脚本内硬编码环境信息：${hard.length}（应只存在于 config/caselib.config.json 与 tools/lib/config.*）`);
for (const h of hard.slice(0, 15)) console.log(`    ✗ ${h.file}:${h.line} [${h.kind}] ${h.text}`);

const bad = broken.length + ids.length + hard.length > 0 || (strict && gitLines.length > 0);
console.log(`\n结论：${bad ? 'FAIL（文档/脚本与仓库不一致，需修文档或补资产）' : 'PASS（文档引用全部指向现存资产，脚本无硬编码环境信息）'}`);
process.exit(bad ? 1 : 0);
