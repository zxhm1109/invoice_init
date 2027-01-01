// 逐模块执行结果核对：按失败断言聚类，输出问题清单供缺陷台账登记与统一修复
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ledger = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/defects/MODULE-EXEC-LEDGER.json'), 'utf8'));
ledger.rounds = ledger.rounds.filter(r => r.resultFile);

const signatureOf = c => {
  const bad = (c.assertions || []).filter(a => a.pass === false);
  const text = bad.map(a => `${a.name} ${a.actual}`).join(' ') || c.block?.reason || '';
  if (/doesn't exist|Unknown column|SQLSyntaxErrorException|NullPointerException|ref_biz_id|split_num|dbf_asset_change/.test(text)) return '环境/DB schema 与部署版本错位';
  if (/未确证|规则无有效出处|RULE_SOURCE_DOC_ONLY/.test(text)) return '规则出处仅文档/裁决，待业务确证';
  if (/UI_CASE_NOT_EXECUTED|侧边栏链接不存在|404|不可达/.test(text)) return 'UI 路由/菜单权限不可达';
  if (/未观测到拦截|报文口径未登记|缺少.*规格|未登记/.test(text)) return '执行器/接口规格未覆盖';
  if (/控件缺失|定位失败|未渲染|点击失败|超时/.test(text)) return 'UI 控件同步/执行器定位问题';
  if (/业务查询200=false|断言未通过|未通过/.test(text)) return '业务断言未满足';
  if (/需求待定|待裁决/.test(text)) return '产品需求待裁决';
  return '其他执行偏离';
};

const issues = new Map();
const rows = [];
for (const e of ledger.rounds) {
  if (!e.resultFile) continue;
  const res = JSON.parse(fs.readFileSync(path.join(ROOT, e.resultFile), 'utf8'));
  for (const c of res.cases) {
    if (c.verdict === 'PASS' || c.verdict === 'UNBOUND') continue;
    const sig = signatureOf(c);
    const bad = (c.assertions || []).filter(a => a.pass === false);
    const evidence = (bad[0]?.actual || c.block?.reason || '').slice(0, 240);
    const key = `${e.module}|${sig}`;
    if (!issues.has(key)) issues.set(key, { module: e.module, signature: sig, count: 0, cases: [], examples: [] });
    const it = issues.get(key);
    it.count++;
    it.cases.push(c.id);
    if (it.examples.length < 3) it.examples.push({ id: c.id, verdict: c.verdict, evidence });
    rows.push({ module: e.module, round: e.id, id: c.id, layer: c.layer, verdict: c.verdict, signature: sig, evidence });
  }
}
const grouped = [...issues.values()].sort((a, b) => a.module.localeCompare(b.module) || b.count - a.count);
const out = { at: new Date().toISOString(), rounds: ledger.rounds.length,
  totals: ledger.rounds.reduce((a, r) => ({
    cases: a.cases + (r.summary ? Object.values(r.summary).reduce((x, y) => x + y, 0) : 0),
    PASS: a.PASS + (r.summary?.PASS || 0), FAIL: a.FAIL + (r.summary?.FAIL || 0),
    BLOCKED: a.BLOCKED + (r.summary?.BLOCKED || 0),
    reused: a.reused + (r.reuse?.reused || 0),
  }), { cases: 0, PASS: 0, FAIL: 0, BLOCKED: 0, reused: 0 }),
  groups: grouped };
fs.mkdirSync(path.join(ROOT, 'evidence/defects'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/defects/MODULE-EXEC-ISSUES.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
const md = [
  '# 逐模块执行问题核对清单', '',
  `- 生成时间：${out.at}｜轮次数：${out.rounds}`,
  `- 合计：用例 ${out.totals.cases}｜PASS ${out.totals.PASS}｜FAIL ${out.totals.FAIL}｜BLOCKED ${out.totals.BLOCKED}｜证据复用 ${out.totals.reused}`,
  '', '## 模块执行汇总', '',
  '| 模块 | 轮次 | 用例 | PASS | FAIL | BLOCKED | 复用率 | 耗时 | 结论 |',
  '|---|---|---:|---:|---:|---:|---:|---:|---|',
  ...ledger.rounds.map(r => `| ${r.module} | ${r.id} | ${Object.values(r.summary || {}).reduce((a,b)=>a+b,0)} | ${r.summary?.PASS ?? '-'} | ${r.summary?.FAIL ?? '-'} | ${r.summary?.BLOCKED ?? '-'} | ${r.reuse?.rate ?? '-'}% | ${r.wall_s}s | ${r.exit === 0 ? '闸门闭环' : '需核对'} |`),
  '', '## 问题聚类（按模块与根因）', '',
  '| 模块 | 根因聚类 | 数量 | 代表用例 | 实测证据摘录 |',
  '|---|---|---:|---|---|',
  ...grouped.map(g => `| ${g.module} | ${g.signature} | ${g.count} | ${g.cases.slice(0, 6).join(', ')}${g.cases.length > 6 ? '…' : ''} | ${String(g.examples[0]?.evidence || '').replace(/\|/g, '/').slice(0, 160)} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'evidence/defects/MODULE-EXEC-ISSUES.md'), md, 'utf8');
console.log(JSON.stringify({ rounds: out.rounds, totals: out.totals, groups: grouped.length }, null, 2));
