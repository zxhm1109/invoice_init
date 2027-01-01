// 全量 UI 逐条核对打勾存档工具
// 用法：node tools/audit_full_ui.mjs --round=RQ-20261230-UI-FULL-003
// 口径（不放水、不降低判据）：
//   ✅ 表示「本用例已真实执行、步骤覆盖已审计、截图/单号/失败原因符合证据契约」
//   这并不等于用例 PASS；FAIL/BLOCKED 只要被真实、可读、可复测地记录，同样打勾 ✅。
//   ⚠️ 表示执行过程或证据契约有问题，必须修复执行器/步骤/记录后重跑。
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
const round = arg('--round');
if (!round) throw new Error('需要 --round=<轮次号>');
// --tag=<后缀>：多轮次清单并存时区分输出文件名，避免覆盖全量 UI 清单
const tag = arg('--tag');
const outName = (base, ext) => tag ? `${base}_${tag}${ext}` : `${base}${ext}`;

const resFile = path.join(ROOT, 'campaigns', round, '2-execute/result.json');
const uiDir = path.join(QA, 'caselib/reports/ui', `aitf-haitian-${round}`);
const uiDirAlt = path.join(uiDir, 'ui');
const res = JSON.parse(fs.readFileSync(resFile, 'utf8'));
const mfPath = path.join(uiDir, 'manifest.json');
const manifest = fs.existsSync(mfPath) ? JSON.parse(fs.readFileSync(mfPath, 'utf8')) : { cases: [] };
const mfById = new Map((manifest.cases || []).map(c => [c.case_id || c.id, c]));
const readSafe = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 真实业务单号真源（与 verify_tickets.mjs 同口径）
process.env.CASELIB_PROFILE = 'haitian-full';
const { dbOptions } = await import(pathToFileURL(path.join(QA, 'caselib/tools/lib/config.mjs')).href);
const mysql = createRequire(path.join(QA, 'caselib/package.json'))('mysql2/promise');
const conn = await mysql.createConnection(dbOptions());
const CODE_COLUMNS = [
  ['dbt_contract', 'customer_contract_code'], ['dbt_contract', 'contract_code'],
  ['dbt_contract_delivery', 'delivery_no'], ['dbt_delivery_bill', 'code'],
  ['dbt_trade_ticket', 'apply_no'], ['dbt_trade_ticket', 'contract_code'],
  ['dbt_trade', 'apply_no'], ['dbp_pay_order', 'code'], ['dbp_pay_payment', 'code'],
  ['dbp_invoice', 'invoice_number'], ['dbb_customer', 'customer_code'],
  ['dbb_stock_house', 'code'], ['sys_user', 'account'], ['sys_user', 'username'],
];
const realCodes = new Set();
for (const [t, col] of CODE_COLUMNS) {
  try {
    const [rows] = await conn.query(`SELECT \`${col}\` code FROM \`${t}\` WHERE \`${col}\` IS NOT NULL AND \`${col}\`<>'' LIMIT 20000`);
    for (const r of rows) realCodes.add(String(r.code).trim());
  } catch {}
}
await conn.end();

const FAILURE_CAT = /^(PAGE_ERROR|PAGE_UNREACHABLE|FORM_VALIDATION|STEP_NOT_EXECUTED|NOT_CREATED|SAVE_NO_DB_ROW|FIELD_MISMATCH|EXECUTOR_STEP_SKIP|STEP_DETAIL_INSUFFICIENT|FORM_FIELD_UNRESOLVED|前置条件不具备|需求待定)/;
const RAW_BOOL = /页面可达=true；业务查询200=/;
// 可读失败判定：拒绝空字符串与「页面可达=true；业务查询200=false」这类布尔堆砌；
// 认可带明确业务对象/期望/实际/原因的中文描述（如「申请单已保存但未生成正式合同：草稿 TT id=…」）。
const isReadableFailure = (a) => {
  const t = String(a?.actual || '').trim();
  const name = String(a?.name || '').trim();
  if (!t || RAW_BOOL.test(t)) return false;
  if (/^(?:页面可达|业务查询200|登录成功|接口返回|pass=false|false)[=:：；;\s0-9]*$/i.test(t)) return false;
  // 短数值结果（如「0 条」「0 行」）本身无语义，但配合含中文业务对象的断言名与期望值可读
  if (/^\d+\s*(条|行|个)$/.test(t) && /[\u4e00-\u9fa5]{4,}/.test(name)) return true;
  if (t.length < 8) return false;
  return FAILURE_CAT.test(t)
    || /申请单|合同|仓库|库存|菜单|报表|页面报错|JS错误|后端5xx|未创建|未生成|不存在|查不到|不可达|被拦|不满足|不具备|期望|断言原文|步骤|提示|失败|异常|拦截|0\s*行|id=|null/.test(t);
};

const rows = [];
for (const c of res.cases || []) {
  const id = c.id;
  const rec = mfById.get(id);
  const cov = readSafe(path.join(uiDir, `${id}-step-coverage.json`));
  const fail = readSafe(path.join(uiDir, `${id}-failure.json`));
  const ticket = typeof c.ticket === 'object' ? (c.ticket?.code || '') : String(c.ticket || '');
  const shotPath = c.screenshot && fs.existsSync(c.screenshot) ? c.screenshot
    : (rec?.screenshot && fs.existsSync(path.join(uiDirAlt, rec.screenshot)) ? path.join(uiDirAlt, rec.screenshot) : '');
  const shotOk = !!shotPath;
  const pseudo = /^(REQ|EVIDENCE):/i.test(ticket) || /nullnull/.test(ticket) || /^[a-z_]+#\d+$/i.test(ticket);
  const aiOnly = /^HTAI-/.test(ticket);
  const ticketInDb = ticket ? realCodes.has(ticket.trim()) : false;
  const ticketOk = !ticket ? (c.verdict !== 'PASS') : (!pseudo && !aiOnly && ticketInDb);
  // BLOCKED 用例同样是真实浏览器执行留痕（started_at/finished_at/断言/截图/网络留痕齐全）；
  // manifest.executed=false 仅表示「业务操作未完成」，不得误判为「UI 套件未真实执行」。
  const executed = !!rec && !!rec.started_at && !!rec.finished_at && shotOk
    && Array.isArray(rec.assertions) && rec.assertions.length > 0;
  const stepsAudited = !!cov;
  const stepCoverage = cov ? Number(cov.coverage || 0) : null;
  const issueCodes = cov?.issueCodes || [];
  const failedAssertions = (c.assertions || []).filter(a => !a.pass);
  const readableFailures = c.verdict === 'PASS' || failedAssertions.length === 0
    ? true
    : failedAssertions.every(a => isReadableFailure(a));
  const passStrict = c.verdict !== 'PASS' || (
    executed && stepsAudited && stepCoverage === 1 && issueCodes.length === 0 && shotOk && ticketOk && readableFailures
  );
  const checks = { executed, stepsAudited, shotOk, ticketOk, readableFailures, passStrict };
  const ok = Object.values(checks).every(Boolean);
  const problems = [];
  if (!executed) problems.push('UI套件未真实执行该用例');
  if (!stepsAudited) problems.push('缺步骤覆盖审计');
  else if (stepCoverage < 1 || issueCodes.length) problems.push(`步骤覆盖 ${Math.round(stepCoverage * 100)}%（${issueCodes.join('/') || '未完整执行'}）`);
  if (!shotOk) problems.push('缺真实截图');
  if (!ticketOk) problems.push(pseudo ? '伪单号/含null' : aiOnly ? 'AI标记冒充业务单号' : (ticket ? '系统真源查不到该单号' : 'PASS但无业务单号'));
  if (!readableFailures) problems.push('失败原因不可读或残留原始布尔堆砌');
  rows.push({
    id, title: c.title, module: c.module, verdict: c.verdict,
    ok: ok && passStrict, checks, ticket, pseudo, aiOnly, ticketInDb,
    stepCoverage, issueCodes, shot: shotPath ? path.relative(ROOT, shotPath) : '',
    failureCategory: fail?.failures?.[0]?.category || '',
    failureSummary: fail?.failures?.[0]?.summary || '',
    problems,
    assertionCount: (c.assertions || []).length,
    failedAssertionCount: failedAssertions.length,
  });
}

const summary = {
  round, at: new Date().toISOString(), total: rows.length,
  checkedOk: rows.filter(r => r.ok).length,
  needFix: rows.filter(r => !r.ok).length,
  verdicts: rows.reduce((a, r) => { a[r.verdict] = (a[r.verdict] || 0) + 1; return a; }, {}),
  gates: Object.fromEntries(['executed', 'stepsAudited', 'shotOk', 'ticketOk', 'readableFailures', 'passStrict']
    .map(k => [k, rows.filter(r => r.checks[k]).length])),
  byModule: Object.fromEntries([...new Set(rows.map(r => r.module))].sort().map(m => {
    const rs = rows.filter(r => r.module === m);
    return [m, { total: rs.length, ok: rs.filter(r => r.ok).length, needFix: rs.filter(r => !r.ok).length,
      PASS: rs.filter(r => r.verdict === 'PASS').length, FAIL: rs.filter(r => r.verdict === 'FAIL').length,
      BLOCKED: rs.filter(r => r.verdict === 'BLOCKED').length }];
  })),
  issueCodeCounts: rows.reduce((a, r) => { for (const k of r.issueCodes) a[k] = (a[k] || 0) + 1; return a; }, {}),
  problemCounts: rows.reduce((a, r) => { for (const p of r.problems) { const k = p.replace(/（.*/, ''); a[k] = (a[k] || 0) + 1; } return a; }, {}),
};

fs.mkdirSync(path.join(ROOT, 'evidence/audits/ui'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui', outName('UI-FULL-CHECKLIST', '.json')), JSON.stringify({ summary, rows }, null, 2) + '\n', 'utf8');
const md = [
  `# 海天恒创 CTRM 一期 · 全量 UI 逐条核对打勾清单`, '',
  `> 轮次：${round}｜生成：${summary.at}｜总数：${summary.total}｜✅ 合规留痕：${summary.checkedOk}｜⚠️ 待修复：${summary.needFix}`,
  `> 结论分布：${JSON.stringify(summary.verdicts)}`,
  `> 核对口径：✅ 仅表示「真实执行 + 步骤审计 + 截图 + 真源单号 + 可读失败原因」全部合规，不代表用例 PASS；不降低判定标准。`, '',
  '| 模块 | 总数 | ✅合规 | ⚠️待修复 | PASS | FAIL | BLOCKED |', '|---|---:|---:|---:|---:|---:|---:|',
  ...Object.entries(summary.byModule).map(([m, v]) => `| ${m} | ${v.total} | ${v.ok} | ${v.needFix} | ${v.PASS} | ${v.FAIL} | ${v.BLOCKED} |`),
  '', '## 逐条打勾', '',
  '| 勾选 | 用例 | 结论 | 步骤覆盖 | 系统单号 | 失败分类/问题 |', '|---|---|---|---|---|---|',
  ...rows.map(r => `| ${r.ok ? '✅' : '⚠️'} | ${r.id} | ${r.verdict} | ${r.stepCoverage === null ? '—' : Math.round(r.stepCoverage * 100) + '%'} | ${esc(r.ticket || '无')} | ${esc(r.failureCategory || r.problems.join('；') || (r.verdict === 'PASS' ? '合规' : ''))} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui', outName('UI-FULL-CHECKLIST', '.md')), md, 'utf8');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>全量 UI 逐条核对打勾清单 ${esc(round)}</title>
<style>body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;margin:0;background:#f6f7f9;color:#1f2937}
header{background:#111827;color:#fff;padding:20px 28px}header h1{margin:0 0 6px;font-size:20px}header .sub{color:#cbd5e1;font-size:12px}
.wrap{max-width:1400px;margin:18px auto;padding:0 20px}.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:16px}
.kpi{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px}.kpi b{display:block;font-size:24px}.kpi span{color:#6b7280;font-size:12px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px;margin-bottom:14px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #eef0f3;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#f9fafb;position:sticky;top:0;cursor:pointer}tr:hover{background:#fafbfc}code{background:#f3f4f6;padding:1px 4px;border-radius:3px}
.badge{display:inline-block;padding:1px 7px;border-radius:10px;font-size:11px;font-weight:600}
.v-PASS{background:#dcfce7;color:#166534}.v-FAIL{background:#fee2e2;color:#991b1b}.v-BLOCKED{background:#fef3c7;color:#92400e}
.ok{color:#15803d;font-weight:700}.bad{color:#b91c1c;font-weight:700}
input[type=search],select{padding:6px 10px;border:1px solid #d1d5db;border-radius:6px;margin-right:8px}
details summary{cursor:pointer;font-weight:600}.muted{color:#6b7280}</style></head><body>
<header><h1>海天恒创 CTRM 一期 · 全量 UI 逐条核对打勾清单</h1><div class="sub">轮次 ${esc(round)} · ${summary.at} · ✅ 表示执行与证据链条合规（不等于用例 PASS） · 不降低判据、不放水通过</div></header>
<div class="wrap"><div class="kpis">
<div class="kpi"><b>${summary.total}</b><span>UI 用例总数</span></div>
<div class="kpi"><b style="color:#15803d">${summary.checkedOk}</b><span>✅ 合规留痕</span></div>
<div class="kpi"><b style="color:#b91c1c">${summary.needFix}</b><span>⚠️ 待修复</span></div>
<div class="kpi"><b>${summary.verdicts.PASS || 0}</b><span>PASS</span></div>
<div class="kpi"><b>${summary.verdicts.FAIL || 0} / ${summary.verdicts.BLOCKED || 0}</b><span>FAIL / BLOCKED（如实记录）</span></div>
</div>
<div class="card"><b>核对闸门通过数</b><div class="muted" style="margin-top:6px">${Object.entries(summary.gates).map(([k, v]) => `${k}=${v}/${summary.total}`).join(' · ')}</div>
<div style="margin-top:8px"><b>步骤/执行问题码</b>：<code>${JSON.stringify(summary.issueCodeCounts)}</code></div></div>
<div class="card"><details><summary>按模块统计（点击展开）</summary><div style="margin-top:10px"><table><thead><tr><th>模块</th><th>总数</th><th>✅合规</th><th>⚠️待修复</th><th>PASS</th><th>FAIL</th><th>BLOCKED</th></tr></thead><tbody>
${Object.entries(summary.byModule).map(([m, v]) => `<tr><td><b>${esc(m)}</b></td><td>${v.total}</td><td>${v.ok}</td><td>${v.needFix}</td><td>${v.PASS}</td><td>${v.FAIL}</td><td>${v.BLOCKED}</td></tr>`).join('')}
</tbody></table></div></details></div>
<div class="card"><div style="margin-bottom:10px"><input id="q" type="search" placeholder="搜索用例号 / 标题 / 单号 / 失败原因"><select id="f"><option value="">全部</option><option value="ok">✅ 合规</option><option value="bad">⚠️ 待修复</option><option value="PASS">PASS</option><option value="FAIL">FAIL</option><option value="BLOCKED">BLOCKED</option></select><span class="muted" id="cnt"></span></div>
<div style="max-height:720px;overflow:auto"><table id="t"><thead><tr><th>核对</th><th>用例</th><th>结论</th><th>步骤覆盖</th><th>系统业务单号</th><th>截图</th><th>失败分类 / 待修复问题</th></tr></thead><tbody>
${rows.map(r => `<tr data-k="${(r.ok ? 'ok bad ' : 'bad ') + r.verdict}" data-s="${esc((r.id + ' ' + r.title + ' ' + r.ticket + ' ' + r.failureSummary + ' ' + r.problems.join(' ')).toLowerCase())}">
<td class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✅' : '⚠️'}</td><td><b>${esc(r.id)}</b><div class="muted">${esc((r.title || '').slice(0, 70))}</div></td>
<td><span class="badge v-${esc(r.verdict)}">${esc(r.verdict)}</span></td><td>${r.stepCoverage === null ? '—' : Math.round(r.stepCoverage * 100) + '%'}${r.issueCodes.length ? '<div class="muted">' + esc(r.issueCodes.join('/')) + '</div>' : ''}</td>
<td>${r.ticket ? '<code>' + esc(r.ticket) + '</code>' : '<span class="muted">无</span>'}${r.pseudo || r.aiOnly ? '<div class="bad">单号异常</div>' : ''}</td>
<td>${r.shotOk ? '有' : '<span class="bad">缺</span>'}</td><td>${esc(r.failureCategory || '')} ${esc(r.failureSummary || r.problems.join('；') || (r.verdict === 'PASS' ? '合规' : ''))}</td></tr>`).join('')}
</tbody></table></div></div></div>
<script>const q=document.getElementById('q'),f=document.getElementById('f'),tr=[...document.querySelectorAll('#t tbody tr')],cnt=document.getElementById('cnt');
function apply(){let n=0;for(const r of tr){const ok=(!q.value||r.dataset.s.includes(q.value.toLowerCase()))&&(!f.value||r.dataset.k.split(' ').includes(f.value));r.style.display=ok?'':'none';if(ok)n++;}cnt.textContent='显示 '+n+' / '+tr.length;}
q.oninput=apply;f.onchange=apply;apply();</script></body></html>`;
const htmlPath = path.join(ROOT, 'reports/审计清单', outName('海天恒创CTRM一期_全量UI逐条核对打勾清单', '.html'));
fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
fs.writeFileSync(htmlPath, html, 'utf8');
console.log(JSON.stringify({ ...summary, checklistMd: path.join(ROOT, 'evidence/audits/ui', outName('UI-FULL-CHECKLIST', '.md')), htmlPath }, null, 2));
