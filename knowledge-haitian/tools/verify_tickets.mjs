// 证据单号真源核对：逐个把报告中的 ticket 与 haitian-ctrm 真实业务表比对
// 用法：node tools/verify_tickets.mjs [--rounds=RQ-20261229-704,RQ-20261229-805] [--all]
// 输出：evidence/defects/TICKET-VERIFY.json / evidence/defects/TICKET-VERIFY.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const QA = path.resolve(ROOT, '..');
const argv = process.argv.slice(2);
const arg = (k, d = '') => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };

process.env.CASELIB_PROFILE = 'haitian-full';
const { dbOptions } = await import(pathToFileURL(path.join(QA, 'caselib/tools/lib/config.mjs')).href);
const require = createRequire(path.join(QA, 'caselib/package.json'));
const mysql = require('mysql2/promise');

// 真实系统中可作为「业务单据号/主数据编码」查询的字段（全部来自 information_schema 148 表实证）
const CODE_COLUMNS = [
  ['dbt_contract', 'customer_contract_code'], ['dbt_contract', 'contract_code'],
  ['dbt_contract_delivery', 'delivery_no'],
  ['dbt_delivery_bill', 'code'],
  ['dbt_trade_ticket', 'apply_no'], ['dbt_trade_ticket', 'contract_code'],
  ['dbt_trade', 'apply_no'],
  ['dbp_pay_order', 'code'], ['dbp_pay_payment', 'code'],
  ['dbp_invoice', 'invoice_number'],
  ['dbb_customer', 'customer_code'], ['dbb_stock_house', 'code'],
  ['sys_user', 'username'],
];

const conn = await mysql.createConnection(dbOptions());
const realCodes = new Map(); // code -> [{table,column,id}]
const aiMarkToSystemCode = new Map(); // HTAI-* 标记 -> 系统真实可查单号
for (const [table, col] of CODE_COLUMNS) {
  try {
    const [rows] = await conn.query(`SELECT id, \`${col}\` code FROM \`${table}\` WHERE \`${col}\` IS NOT NULL AND \`${col}\`<>'' LIMIT 20000`);
    for (const r of rows) {
      const k = String(r.code).trim();
      if (!k) continue;
      if (!realCodes.has(k)) realCodes.set(k, []);
      realCodes.get(k).push({ table, column: col, id: r.id });
    }
  } catch { /* 列不存在则跳过，不猜表 */ }
}
// HTAI-* 是 AI 单据标记（写在 customer_contract_code/memo），不是系统搜索框可查的单号
for (const [table, codeCol, markCol] of [
  ['dbt_contract', 'contract_code', 'customer_contract_code'],
  ['dbt_contract_delivery', 'delivery_no', 'memo'],
]) {
  try {
    const [rows] = await conn.query(`SELECT \`${codeCol}\` code, \`${markCol}\` mark FROM \`${table}\` WHERE \`${markCol}\` LIKE 'HTAI-%' LIMIT 20000`);
    for (const r of rows) if (r.mark && r.code) aiMarkToSystemCode.set(String(r.mark).trim(), String(r.code).trim());
  } catch {}
}
let nullDelivery = 0;
try {
  const [r] = await conn.query("SELECT COUNT(*) n FROM dbt_contract_delivery WHERE delivery_no LIKE '%null%'");
  nullDelivery = Number(r[0]?.n || 0);
} catch {}
await conn.end();

const rounds = arg('--rounds') ? arg('--rounds').split(',').filter(Boolean)
  : (argv.includes('--all')
    ? fs.readdirSync(path.join(ROOT, 'campaigns')).filter(x => fs.existsSync(path.join(ROOT, 'campaigns', x, '2-execute/result.json')))
    : ['RQ-20261229-704', 'RQ-20261229-805', 'RQ-20261229-501', 'RQ-20261229-9201-FP', 'RQ-20261229-9205-DH', 'RQ-20261229-9301-CT', 'RQ-20261230-003']);

const summary = [];
const pseudo = [];
const unresolved = [];
const markOnly = [];

for (const id of rounds) {
  const f = path.join(ROOT, 'campaigns', id, '2-execute/result.json');
  if (!fs.existsSync(f)) continue;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const cases = j.cases || [];
  const ui = cases.filter(c => String(c.layer || '').toLowerCase() === 'ui');
  const uiPass = ui.filter(c => c.verdict === 'PASS');
  let uiReal = 0, uiPseudo = 0, uiEmpty = 0, uiUnresolved = 0, uiMarkOnly = 0, passBad = 0;
  for (const c of ui) {
    const t = String(c.ticket || '').trim();
    if (!t) { uiEmpty++; if (c.verdict === 'PASS') passBad++; continue; }
    if (/^(REQ|EVIDENCE):/i.test(t)) {
      uiPseudo++; pseudo.push({ round: id, caseId: c.id, verdict: c.verdict, ticket: t });
      if (c.verdict === 'PASS') passBad++;
      continue;
    }
    const candidates = [t, ...t.split(':').reverse().slice(0, 3)];
    const hit = candidates.find(x => realCodes.has(x));
    if (hit) { uiReal++; continue; }
    const mark = candidates.find(x => /^HTAI-/.test(x) && aiMarkToSystemCode.has(x));
    if (mark) {
      uiMarkOnly++;
      markOnly.push({ round: id, caseId: c.id, verdict: c.verdict, ticket: t, aiMark: mark, systemCode: aiMarkToSystemCode.get(mark) });
      if (c.verdict === 'PASS') passBad++;
      continue;
    }
    uiUnresolved++;
    unresolved.push({ round: id, caseId: c.id, verdict: c.verdict, ticket: t, layer: c.layer });
    if (c.verdict === 'PASS') passBad++;
  }
  summary.push({
    round: id, ui: ui.length, uiPass: uiPass.length,
    realTicket: uiReal, aiMarkOnly: uiMarkOnly, pseudoTicket: uiPseudo,
    emptyTicket: uiEmpty, notInSystem: uiUnresolved, passWithBadTicket: passBad,
  });
}

const out = {
  at: new Date().toISOString(), db: dbOptions().database,
  codeColumns: CODE_COLUMNS, realCodeCount: realCodes.size, aiMarkCount: aiMarkToSystemCode.size,
  nullContaminatedDeliveryNo: nullDelivery,
  rounds: summary,
  pseudoExamples: pseudo.slice(0, 50), pseudoTotal: pseudo.length,
  markOnlyExamples: markOnly.slice(0, 50), markOnlyTotal: markOnly.length,
  unresolvedExamples: unresolved.slice(0, 80), unresolvedTotal: unresolved.length,
};
fs.mkdirSync(path.join(ROOT, 'evidence/defects'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/defects/TICKET-VERIFY.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');

const md = [
  '# 证据单号真源核对结果',
  '',
  `- 生成时间：${out.at}｜库：${out.db}｜真源业务编码数：${realCodes.size}`,
  `- 异常提货单号（含字面 null）：${nullDelivery} 条`,
  `- 伪单号 REQ:/EVIDENCE: 合计：${pseudo.length}｜系统查不到的其他单号：${unresolved.length}`,
  '',
  '| 轮次 | UI 用例 | UI PASS | 系统真单号 | 仅AI标记(可映射真单号) | 伪单号 | 空单号 | 系统查不到 | PASS 但单号异常 |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...summary.map(s => `| ${s.round} | ${s.ui} | ${s.uiPass} | ${s.realTicket} | ${s.aiMarkOnly} | ${s.pseudoTicket} | ${s.emptyTicket} | ${s.notInSystem} | ${s.passWithBadTicket} |`),
  '',
  '## 仅 AI 标记、非系统可查单号样例（应改用系统单号展示，AI 标记另列）',
  ...markOnly.slice(0, 10).map(x => `- ${x.round} ${x.caseId} \`${x.aiMark}\` → 系统真单号 \`${x.systemCode}\`（当前报告误写 \`${x.ticket}\`）`),
  '',
  '## 伪单号样例（不得作为业务单据展示）',
  ...pseudo.slice(0, 12).map(x => `- ${x.round} ${x.caseId} [${x.verdict}] \`${x.ticket}\``),
  '',
  '## 系统查不到样例',
  ...unresolved.slice(0, 12).map(x => `- ${x.round} ${x.caseId} [${x.verdict}] \`${x.ticket}\``),
];
fs.writeFileSync(path.join(ROOT, 'evidence/defects/TICKET-VERIFY.md'), md.join('\n') + '\n', 'utf8');
console.log(JSON.stringify({ rounds: summary.length, pseudo: pseudo.length, unresolved: unresolved.length, nullDelivery }, null, 2));
