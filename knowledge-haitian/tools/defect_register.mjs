#!/usr/bin/env node
// 海天项目缺陷台账 CLI：记录 / 查询 / 更新缺陷与复测判据，供后续 bug 复测直接引用。
// 用法：
//   node tools/defect_register.mjs list [--type=产品缺陷] [--status=OPEN]
//   node tools/defect_register.mjs add --file=<defect.json>
//   node tools/defect_register.mjs update --id=BUG-20261229-001 --status=RETEST_PASS --note="..."
//   node tools/defect_register.mjs md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FILE = path.join(ROOT, 'evidence/defects/DEFECT-REGISTER.json');
const MD = path.join(ROOT, 'evidence/defects/DEFECT-REGISTER.md');
const argv = process.argv.slice(2);
const arg = (k, d = '') => { const key = k.startsWith('--') ? k : '--' + k; const e = argv.find(a => a.startsWith(key + '=')); return e ? e.slice(key.length + 1) : d; };
const cmd = argv[0] || 'list';
const load = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const save = (d) => {
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + '\n', 'utf8');
  const lines = [
    '# 海天恒创 CTRM 一期 · 缺陷与执行问题台账', '',
    `> 维护人：AITF 测试平台｜最近更新：${d.updatedAt}｜总数：${d.defects.length}（OPEN ${d.defects.filter(x => x.status === 'OPEN').length} / FIXED ${d.defects.filter(x => x.status === 'FIXED').length} / RETEST_PASS ${d.defects.filter(x => x.status === 'RETEST_PASS').length} / RETEST_FAIL ${d.defects.filter(x => x.status === 'RETEST_FAIL').length}）`,
    '> 每条缺陷均带**可判定复测判据**与**证据路径**，后续 bug 复测直接按 `retestCriteria` 执行，不凭印象判断。', '',
    '| ID | 类型 | 严重度 | 状态 | 标题 | 关联用例 | 发现轮次 | 复测判据 |',
    '|---|---|---|---|---|---|---|---|',
    ...d.defects.map(x => `| ${x.id} | ${x.type} | ${x.severity} | ${x.status} | ${x.title} | ${(x.caseIds || []).slice(0, 6).join(', ')}${(x.caseIds || []).length > 6 ? '…' : ''} | ${x.discoveredIn} | ${String(x.retestCriteria || '').replace(/\|/g, '\\|').slice(0, 120)} |`),
    '', '## 明细', '',
    ...d.defects.flatMap(x => [
      `### ${x.id} · ${x.title}`, '',
      `- 类型/严重度/状态：${x.type} / ${x.severity} / ${x.status}`,
      `- 发现轮次：${x.discoveredIn}｜关联用例：${(x.caseIds || []).join(', ') || '—'}`,
      `- 实际观测：${x.actual}`,
      `- 期望/口径：${x.expected}`,
      `- 证据：${(x.evidence || []).join('；') || '—'}`,
      `- 复现/复测步骤：${x.repro}`,
      `- 复测判据：${x.retestCriteria}`,
      `- 归属/处置：${x.owner || '—'}｜${x.nextAction || '—'}`,
      ...(x.history || []).map(h => `  - ${h.at} ${h.status}：${h.note}`),
      '',
    ]),
  ];
  fs.writeFileSync(MD, lines.join('\n'), 'utf8');
};

if (cmd === 'add') {
  const d = load();
  const item = JSON.parse(fs.readFileSync(path.resolve(arg('file')), 'utf8'));
  if (!item.id || !item.title || !item.retestCriteria) throw new Error('缺陷必须含 id / title / retestCriteria');
  if (d.defects.some(x => x.id === item.id)) throw new Error(`缺陷已存在：${item.id}`);
  d.defects.push({ ...item, status: item.status || 'OPEN', history: [{ at: new Date().toISOString(), status: item.status || 'OPEN', note: '登记' }] });
  d.updatedAt = new Date().toISOString();
  save(d);
  console.log(JSON.stringify({ ok: true, id: item.id, total: d.defects.length }));
} else if (cmd === 'update') {
  const d = load();
  const x = d.defects.find(v => v.id === arg('id'));
  if (!x) throw new Error(`未找到缺陷：${arg('id')}`);
  if (arg('status')) x.status = arg('status');
  if (arg('note')) x.history = [...(x.history || []), { at: new Date().toISOString(), status: x.status, note: arg('note') }];
  if (arg('evidence')) x.evidence = [...(x.evidence || []), arg('evidence')];
  d.updatedAt = new Date().toISOString();
  save(d);
  console.log(JSON.stringify({ ok: true, id: x.id, status: x.status }));
} else if (cmd === 'md') {
  save(load());
  console.log('md-ok');
} else {
  const d = load();
  let list = d.defects;
  if (arg('type')) list = list.filter(x => x.type === arg('type'));
  if (arg('status')) list = list.filter(x => x.status === arg('status'));
  console.log(JSON.stringify({ updatedAt: d.updatedAt, total: d.defects.length, matched: list.length, defects: list.map(x => ({ id: x.id, type: x.type, severity: x.severity, status: x.status, title: x.title, caseIds: x.caseIds, discoveredIn: x.discoveredIn })) }, null, 2));
}
