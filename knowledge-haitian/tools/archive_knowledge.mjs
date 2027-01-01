// 海天项目知识库归档整改（幂等、可追溯、不删除任何文件）
// 用法：node tools/archive_knowledge.mjs
// 规则：见 reports/归档规范.md；迁移台账：reports/归档索引.md / reports/归档索引.json
// 安全：正在执行中的 RQ-20261230-UI-FULL-004 相关日志与证据原路径不动。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const rel = f => path.relative(ROOT, f).replace(/\\/g, '/');

// 当前仍在后台执行的轮次；其日志由 run_round.mjs 持续追加，禁止迁移。
// 动态从 campaigns/*/state.json 判定，避免已 ARCHIVED 轮次的日志被永久锁定在原路径。
function detectActiveRound() {
  if (process.env.AITF_ACTIVE_ROUND) return process.env.AITF_ACTIVE_ROUND;
  const campDir = path.join(ROOT, 'campaigns');
  if (!fs.existsSync(campDir)) return '';
  const running = fs.readdirSync(campDir).filter(d => {
    const p = path.join(campDir, d, 'state.json');
    if (!fs.existsSync(p)) return false;
    try { return JSON.parse(fs.readFileSync(p, 'utf8')).stage !== 'ARCHIVED'; } catch { return false; }
  }).sort();
  return running[running.length - 1] || '';
}
const ACTIVE = detectActiveRound();

const reportsRoot = [
  'FP整改终验报告_RQ-20261230-009.html',
  '合同模块全量测试_RQ-20261229-501.html',
  '期现合同定价UI真执行_RQ-20261229-704.html',
  '期现模块UI复测_RQ-20261229-505.html',
  '期现模块全量测试_RQ-20261229-502.html',
  '用例级证据复用验证_RQ-20261229-805.html',
  '全量UI逐条核对打勾清单.html',
].map(f => `reports/海天恒创CTRM一期_${f}`);

const reportsAudit = [
  'reports/海天恒创CTRM一期_可视化缺陷清单.html',
  'reports/海天恒创CTRM一期_UI步骤清晰度审计.html',
  'reports/海天恒创CTRM一期_全量UI逐条核对打勾清单.html',
];

// 显式白名单，避免把现行方案/权威文档误移
const rules = [
  { dest: 'reports/执行报告/', files: reportsRoot, kind: '轮次执行报告' },
  { dest: 'reports/审计清单/', files: reportsAudit, kind: '可视化审计清单' },
  { dest: 'evidence/logs/', match: /^ROUND-.*\.log$|^audit-serve\.log$/, kind: '轮次执行日志' },
  {
    dest: 'evidence/defects/',
    kind: '缺陷台账与核查产物',
    files: [
      'DEFECT-BATCH-20261230-B.json', 'DEFECT-BATCH-20261230.json',
      'DEFECT-REGISTER.json', 'DEFECT-REGISTER.md',
      'TICKET-VERIFY.json', 'TICKET-VERIFY.md',
      'MODULE-EXEC-ISSUES.json', 'MODULE-EXEC-ISSUES.md', 'MODULE-EXEC-LEDGER.json',
      'MODULE-UI-GAP-20261229.md', 'PLATFORM-ISSUES-20261229.md',
      'POSITIVE-COVERAGE-GAP-20261229.md', 'FP-UI-UNREACHABLE-20261229.md',
      'ENV-REGRESSION-20261229-RQ501.md', 'REQ09-CASE-REVIEW-20261229.md',
      'CASE-REVIEW-DECISIONS-20261228.md',
    ].map(f => `evidence/${f}`),
  },
  {
    dest: 'evidence/audits/ui/',
    kind: 'UI 步骤与用例质量审计',
    files: [
      'CASE-QUALITY-REVIEW-AITF.json', 'CASE-QUALITY-REVIEW-AITF.md',
      'CASE-QUALITY-REVIEW.json', 'CASE-ROUTES-UPDATE.json',
      'UI-CONTROL-CATALOG.json', 'UI-CONTROL-CATALOG.md',
      'UI-STEP-CLARITY.json', 'UI-STEP-CLARITY.md',
      'UI-STEPS-ENRICHMENT.json', 'UI-STEPS-ENRICHMENT.md',
      'UI-FULL-CHECKLIST.json', 'UI-FULL-CHECKLIST.md',
      'case-evidence-index.json',
    ].map(f => `evidence/${f}`),
    dirs: ['evidence/UI-STEPS-BACKUP'],
  },
  {
    dest: 'evidence/bindings/',
    kind: '用例绑定与基线索引',
    files: ['baseline-index.json', 'bindings-haitian-full.json', 'bindings-haitian.json'],
  },
  {
    dest: 'evidence/probes/',
    kind: '只读实测探针快照',
    files: [
      'DB-HAITIAN-SCHEMA-20261217.json', 'DB-HAITIAN-TABLES-20261217.json',
      'EV-HAITIAN-INV-20261214.json', 'EV-HAITIAN-PERMISSIONS-20261217.json',
      'EV-HAITIAN-SWAGGER-20261217.json',
    ].map(f => `evidence/${f}`),
  },
];

const moved = [];
const skipped = [];
const conflicts = [];

for (const r of rules) {
  const destDir = path.join(ROOT, r.dest);
  fs.mkdirSync(destDir, { recursive: true });

  const candidates = [];
  for (const f of r.files || []) {
    const src = path.join(ROOT, f);
    if (fs.existsSync(src) && fs.statSync(src).isFile()) candidates.push({ src, name: path.basename(src) });
  }
  if (r.match) {
    for (const dir of ['.', 'evidence', 'reports']) {
      const absDir = path.join(ROOT, dir);
      if (!fs.existsSync(absDir)) continue;
      for (const name of fs.readdirSync(absDir)) {
        const src = path.join(absDir, name);
        if (!fs.statSync(src).isFile()) continue;
        if (r.match.test(name)) candidates.push({ src, name });
      }
    }
  }
  for (const { src, name } of candidates) {
    if (ACTIVE && name.includes(ACTIVE)) { skipped.push({ from: rel(src), reason: '当前轮次执行中，保持原路径' }); continue; }
    const dst = path.join(destDir, name);
    if (fs.existsSync(dst)) {
      const same = sha(src) === sha(dst);
      if (same) { skipped.push({ from: rel(src), to: rel(dst), reason: '目标已存在且内容一致' }); continue; }
      conflicts.push({ from: rel(src), to: rel(dst), reason: '目标已存在且内容不同，需人工确认' });
      continue;
    }
    const hash = sha(src);
    fs.renameSync(src, dst);
    if (sha(dst) !== hash) throw new Error(`SHA256 校验失败：${rel(dst)}`);
    moved.push({ from: rel(src), to: rel(dst), sha256: hash, kind: r.kind });
  }
  for (const d of r.dirs || []) {
    const src = path.join(ROOT, d);
    if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) continue;
    const dst = path.join(destDir, path.basename(d));
    if (fs.existsSync(dst)) { skipped.push({ from: rel(src), to: rel(dst), reason: '目标目录已存在' }); continue; }
    fs.renameSync(src, dst);
    moved.push({ from: rel(src), to: rel(dst), kind: `${r.kind}（目录）` });
  }
}

const idxPath = path.join(ROOT, 'reports/归档索引.json');
const rebuild = process.argv.includes('--rebuild-index');
let prev = { moved: [], skipped: [], conflicts: [] };
if (fs.existsSync(idxPath) && !rebuild) {
  try { prev = JSON.parse(fs.readFileSync(idxPath, 'utf8')); } catch { /* ignore */ }
}
const byFrom = new Map();
for (const x of [...(prev.moved || []), ...moved]) byFrom.set(x.from, x);
if (rebuild) {
  // 从归档目录反推原始路径，重建完整迁移台账（用于索引损坏/重跑后补全）
  for (const r of rules) {
    const destDir = path.join(ROOT, r.dest);
    if (!fs.existsSync(destDir)) continue;
    const fileOrigins = new Map((r.files || []).map(f => [path.basename(f), f]));
    for (const name of fs.readdirSync(destDir)) {
      const abs = path.join(destDir, name);
      if (fs.statSync(abs).isFile()) {
        const from = fileOrigins.get(name) || (name.startsWith('ROUND-') ? `evidence/${name}` : name);
        if (r.dest === 'reports/执行报告/' && !reportsRoot.includes(`reports/${name}`)) continue; // 原已在执行报告目录，不记作本次迁移
        byFrom.set(from, { from, to: rel(abs), sha256: sha(abs), kind: r.kind });
      } else if ((r.dirs || []).some(d => path.basename(d) === name)) {
        const from = (r.dirs || []).find(d => path.basename(d) === name);
        byFrom.set(from, { from, to: rel(abs), kind: `${r.kind}（目录）` });
      }
    }
  }
}
const mergedMoved = [...byFrom.values()].sort((a, b) => a.to.localeCompare(b.to));
const activeSkip = ACTIVE ? skipped.filter(x => x.from.includes(ACTIVE)) : [];
const idx = {
  generatedAt: new Date().toISOString(),
  activeRound: ACTIVE,
  moved: mergedMoved,
  skipped: activeSkip,
  conflicts,
};
fs.writeFileSync(idxPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');

const md = [
  '# 海天项目知识库归档迁移索引',
  '',
  `> 生成时间：${idx.generatedAt}；执行中轮次：\`${ACTIVE || '无（均已归档）'}\`（其日志保持原路径，待轮次结束后补迁）。`,
  `> 累计迁移 ${mergedMoved.length} 项，跳过 ${activeSkip.length} 项，冲突 ${conflicts.length} 项；全部采用 rename，零删除，逐项 SHA256 校验。`,
  '',
  '## 迁移明细',
  '',
  '| 类别 | 原路径 | 归档路径 | SHA256(前12) |',
  '|---|---|---|---|',
  ...mergedMoved.map(x => `| ${x.kind} | \`${x.from}\` | \`${x.to}\` | ${(x.sha256 || '—').slice(0, 12)} |`),
  '',
  '## 跳过项',
  '',
  ...activeSkip.map(x => `- \`${x.from}\`${x.to ? ` → \`${x.to}\`` : ''}：${x.reason}`),
  '',
  ...(conflicts.length ? ['## 冲突项（需人工确认）', '', ...conflicts.map(x => `- \`${x.from}\` → \`${x.to}\`：${x.reason}`)] : []),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'reports/归档索引.md'), md, 'utf8');

console.log(JSON.stringify({ moved: moved.length, skipped: skipped.length, conflicts: conflicts.length, conflictsDetail: conflicts }, null, 2));
