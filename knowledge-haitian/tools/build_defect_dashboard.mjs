// 生成「海天恒创 CTRM 一期 · 可视化缺陷清单」交互式 HTML（给用户与 AI 共用）
// 用法：node tools/build_defect_dashboard.mjs
// 数据源：DEFECT-REGISTER.json / MODULE-EXEC-ISSUES.json / TICKET-VERIFY.json / MODULE-EXEC-LEDGER.json / 近期轮次证据
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p, d = null) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); } catch { return d; } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const reg = read('evidence/defects/DEFECT-REGISTER.json', { defects: [] });
const clusters = read('evidence/defects/MODULE-EXEC-ISSUES.json', { groups: [] });
const verify = read('evidence/defects/TICKET-VERIFY.json', { rounds: [] });
const ledger = read('evidence/defects/MODULE-EXEC-LEDGER.json', { rounds: [] });
const defects = reg.defects || [];
const groupList = Array.isArray(clusters.groups) ? clusters.groups : (clusters.groups ? Object.values(clusters.groups) : []);
const ticketRounds = verify.rounds || [];

// 收集近期真实失败样例（优先读取已可读化的 failureSummary / failureCategory）
const failureExamples = [];
for (const r of ['RQ-20261229-704', 'RQ-20261229-805', 'RQ-20261229-9201-FP', 'RQ-20261229-9205-DH', 'RQ-20261229-9301-CT', 'RQ-20261230-003']) {
  const res = read(`campaigns/${r}/2-execute/result.json`);
  if (!res) continue;
  for (const c of (res.cases || [])) {
    if (c.layer !== 'ui' || c.verdict !== 'FAIL') continue;
    const bad = (c.assertions || []).find(a => !a.pass);
    if (!bad) continue;
    failureExamples.push({
      round: r, id: c.id, title: c.title || '',
      expected: String(bad.expected || bad.name).slice(0, 200),
      category: bad.failureCategory || '未分类（整改前原始文案）',
      summary: bad.failureSummary || String(bad.actual || '').slice(0, 260),
      ticket: typeof c.ticket === 'object' ? (c.ticket?.code || '') : String(c.ticket || ''),
    });
  }
}

const sevOrder = { '严重': 0, '高': 1, '中': 2, '低': 3 };
const sevCount = {};
const typeCount = {};
const statusCount = {};
for (const d of defects) {
  sevCount[d.severity] = (sevCount[d.severity] || 0) + 1;
  typeCount[d.type] = (typeCount[d.type] || 0) + 1;
  statusCount[d.status] = (statusCount[d.status] || 0) + 1;
}
const barRows = (obj, color = '#2563eb') => {
  const max = Math.max(1, ...Object.values(obj));
  return Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
    `<div class="bar-row"><span class="bar-label">${esc(k)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.round(v / max * 100)}%;background:${color}"></div></div><b>${v}</b></div>`).join('');
};
const sevColor = s => ({ '严重': '#dc2626', '高': '#ea580c', '中': '#d97706', '低': '#0284c7' }[s] || '#64748b');
const statusClass = s => ({ OPEN: 'v-fail', FIXED: 'v-pass', RETEST_PASS: 'v-pass', RETEST_FAIL: 'v-fail' }[s] || 'v-block');

const defectCards = defects.slice().sort((a, b) =>
  (sevOrder[a.severity] ?? 9) - (sevOrder[b.severity] ?? 9) || String(a.status).localeCompare(String(b.status))
).map(d => {
  const search = [d.id, d.title, d.type, d.severity, d.status, d.discoveredIn, ...(d.caseIds || []), d.actual, d.expected, d.retestCriteria].join(' ').toLowerCase();
  return `<details class="card" data-tab="defects" data-sev="${esc(d.severity)}" data-status="${esc(d.status)}" data-type="${esc(d.type)}" data-search="${esc(search)}">
    <summary><span class="badge ${statusClass(d.status)}">${esc(d.status)}</span>
      <span class="sev" style="background:${sevColor(d.severity)}">${esc(d.severity)}</span>
      <b>${esc(d.id)}</b><span class="t">${esc(d.title)}</span>
      <span class="meta">${esc(d.type)} · ${esc(d.discoveredIn)}</span></summary>
    <div class="body">
      <div class="kv"><b>实际观测：</b>${esc(d.actual)}</div>
      <div class="kv"><b>期望/口径：</b>${esc(d.expected)}</div>
      <div class="kv"><b>复现/复测步骤：</b>${esc(d.repro)}</div>
      <div class="kv ok"><b>复测判据：</b>${esc(d.retestCriteria)}</div>
      <div class="kv"><b>关联用例：</b>${(d.caseIds || []).map(x => `<code>${esc(x)}</code>`).join(' ') || '—'}</div>
      <div class="kv"><b>证据路径：</b>${(d.evidence || []).map(x => `<code>${esc(x)}</code>`).join('<br>') || '—'}</div>
      <div class="kv muted"><b>归属/下一步：</b>${esc(d.owner || '—')}｜${esc(d.nextAction || '—')}</div>
    </div></details>`;
}).join('');

const clusterCards = groupList.map(g => {
  const search = [g.module, g.cluster || g.reason || g.category, g.cases || (g.sampleCases || []), g.evidence || g.excerpt].join(' ').toLowerCase();
  return `<details class="card" data-tab="clusters" data-sev="" data-status="" data-type="${esc(g.module || '')}" data-search="${esc(search)}">
    <summary><span class="sev" style="background:#475569">${esc(g.module || '—')}</span>
      <b>${esc(g.cluster || g.reason || g.category || '问题聚类')}</b>
      <span class="meta">${esc(g.count ?? g.total ?? '?')} 条 · 代表：${esc(Array.isArray(g.sampleCases) ? g.sampleCases.slice(0, 3).join(', ') : String(g.cases || '').slice(0, 80))}</span></summary>
    <div class="body"><div class="kv">${esc(g.evidence || g.excerpt || JSON.stringify(g).slice(0, 600))}</div></div>
  </details>`;
}).join('');

const ticketRows = ticketRounds.map(t => `<tr>
  <td><b>${esc(t.round)}</b></td><td>${t.ui}</td><td>${t.uiPass}</td>
  <td class="ok">${t.realTicket}</td><td>${t.aiMarkOnly ?? 0}</td>
  <td class="bad">${t.pseudoTicket}</td><td>${t.emptyTicket}</td><td class="bad">${t.notInSystem}</td><td class="bad">${t.passWithBadTicket}</td></tr>`).join('');

const failureRows = failureExamples.map(f => `<tr>
  <td>${esc(f.round)}</td><td><b>${esc(f.id)}</b></td><td>${esc(f.expected)}</td>
  <td><span class="cat">${esc(f.category)}</span></td><td>${esc(f.summary)}</td>
  <td><code>${esc(f.ticket || '无单号')}</code></td></tr>`).join('');

const compareRows = ['TC-FP-001', 'TC-FP-005'].map(id => {
  const oldC = (read('campaigns/RQ-20261229-704/2-execute/result.json')?.cases || []).find(c => c.id === id);
  const newC = (read('campaigns/RQ-20261230-003/2-execute/result.json')?.cases || []).find(c => c.id === id);
  const oldA = (oldC?.assertions || []).find(a => !a.pass);
  const newA = (newC?.assertions || []).find(a => !a.pass);
  return `<tr><td><b>${esc(id)}</b></td><td><code>${esc(oldC?.ticket || '—')}</code><br><span class="muted">${esc(String(oldA?.actual || '').slice(0, 160))}</span></td>
    <td class="ok"><code>${esc(newC?.ticket || '无真实业务单据')}</code><br>${esc(String(newA?.actual || '').slice(0, 280))}</td></tr>`;
}).join('');

const totalUi = ticketRounds.reduce((s, t) => s + (t.ui || 0), 0);
const totalBadTicket = ticketRounds.reduce((s, t) => s + (t.pseudoTicket || 0) + (t.notInSystem || 0) + (t.aiMarkOnly || 0), 0);
const passBadTicket = ticketRounds.reduce((s, t) => s + (t.passWithBadTicket || 0), 0);
const openCount = defects.filter(d => d.status === 'OPEN').length;
const fixedCount = defects.filter(d => d.status === 'FIXED' || d.status === 'RETEST_PASS').length;

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>海天恒创 CTRM 一期 · 可视化缺陷清单</title>
<style>
:root{--bg:#f6f8fb;--card:#fff;--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--blue:#2563eb;--red:#dc2626;--green:#059669;--amber:#d97706}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 -apple-system,"Microsoft YaHei",sans-serif}
header{background:linear-gradient(120deg,#0f172a,#1e3a8a);color:#fff;padding:26px 30px}
header h1{margin:0;font-size:23px}header p{margin:6px 0 0;color:#cbd5e1;font-size:13px}
.wrap{max-width:1360px;margin:0 auto;padding:20px 26px 60px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;margin-bottom:18px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;box-shadow:0 1px 2px #0f172a0a}
.kpi .n{font-size:27px;font-weight:700;line-height:1.2}.kpi .l{color:var(--muted);font-size:12px;margin-top:3px}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;margin-bottom:18px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.panel h3{margin:0 0 10px;font-size:14px}
.bar-row{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px}
.bar-label{width:110px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar-track{flex:1;height:10px;background:#eef2f7;border-radius:6px;overflow:hidden}
.bar-fill{height:100%;border-radius:6px}.bar-row b{min-width:28px;text-align:right}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;border-bottom:1px solid var(--line);padding-bottom:10px}
.tab{border:1px solid var(--line);background:#fff;border-radius:8px;padding:7px 14px;cursor:pointer;font-size:13px;color:var(--muted)}
.tab.active{background:var(--blue);color:#fff;border-color:var(--blue);font-weight:600}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.bar input,.bar select{border:1px solid var(--line);border-radius:7px;padding:7px 10px;font-size:13px;background:#fff}
.bar input[type=text]{min-width:260px;flex:1}
.bar button{border:1px solid var(--line);background:#f8fafc;border-radius:7px;padding:7px 12px;cursor:pointer}
.card{background:var(--card);border:1px solid var(--line);border-radius:9px;margin:8px 0;overflow:hidden}
.card summary{padding:11px 14px;cursor:pointer;display:flex;align-items:center;gap:9px;flex-wrap:wrap;list-style:none}
.card summary::-webkit-details-marker{display:none}.card summary:hover{background:#f8fafc}
.card .t{font-weight:600;flex:1;min-width:240px}.card .meta{color:var(--muted);font-size:12px}
.card .body{padding:0 16px 14px;border-top:1px solid var(--line)}
.kv{margin:8px 0;font-size:13px}.kv.ok{background:#ecfdf5;border-left:3px solid var(--green);padding:7px 10px;border-radius:4px}
.kv code{background:#f1f5f9;border-radius:4px;padding:1px 5px;font-size:12px;word-break:break-all}
.badge{font-size:11px;padding:2px 7px;border-radius:5px;font-weight:700;white-space:nowrap}
.v-pass{background:#d1fae5;color:#065f46}.v-fail{background:#fee2e2;color:#991b1b}.v-block{background:#fef3c7;color:#92400e}
.sev{font-size:11px;color:#fff;padding:2px 7px;border-radius:5px;font-weight:600}
.cat{background:#f1f5f9;color:#334155;border-radius:5px;padding:2px 6px;font-size:11px;font-weight:600;white-space:nowrap}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:9px;overflow:hidden;font-size:12.5px}
th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:#f8fafc;color:#475569;font-weight:600;position:sticky;top:0}
td.bad{color:#b91c1c;font-weight:600}td.ok{color:#047857;font-weight:600}
.hint{background:#eff6ff;border:1px solid #bfdbfe;border-radius:9px;padding:11px 14px;margin-bottom:14px;font-size:13px;color:#1e40af}
.count{color:var(--muted);font-size:12px;margin:6px 0}
</style></head><body>
<header><h1>海天恒创 CTRM 一期 · 可视化缺陷清单</h1>
<p>生成时间 ${esc(new Date().toISOString())} ｜ 环境 haitian-full / haitian-ctrm ｜ 数据来源：缺陷台账 · 模块问题聚类 · 单号真源核对 · 近期执行证据</p></header>
<div class="wrap">
<div class="hint"><b>怎么用这份清单：</b>①「缺陷台账」给开发/测试按 <code>复测判据</code> 逐条复测；②「证据单号核对」直接列出系统查不到的单号与修复口径；③「失败原因」把原来的「页面可达=true；业务查询200=false」替换为可读业务结论；④「步骤覆盖」记录执行器未做或用例步骤过粗的缺口。</div>
<div class="kpis">
  <div class="kpi"><div class="n">${defects.length}</div><div class="l">缺陷/执行问题总数</div></div>
  <div class="kpi"><div class="n" style="color:var(--red)">${openCount}</div><div class="l">OPEN 待处置</div></div>
  <div class="kpi"><div class="n" style="color:var(--green)">${fixedCount}</div><div class="l">已修复 / 待复测</div></div>
  <div class="kpi"><div class="n" style="color:var(--red)">${totalBadTicket}</div><div class="l">异常业务单号（近期 6 轮 UI）</div></div>
  <div class="kpi"><div class="n" style="color:var(--red)">${passBadTicket}</div><div class="l">PASS 但单号系统不可查</div></div>
  <div class="kpi"><div class="n" style="color:var(--amber)">${verify.nullContaminatedDeliveryNo ?? 0}</div><div class="l">含 null 的异常提货单号</div></div>
  <div class="kpi"><div class="n">${groupList.length}</div><div class="l">模块问题聚类</div></div>
</div>
<div class="panels">
  <div class="panel"><h3>严重度分布</h3>${barRows(sevCount, '#dc2626')}</div>
  <div class="panel"><h3>状态分布</h3>${barRows(statusCount, '#2563eb')}</div>
  <div class="panel"><h3>问题类型分布</h3>${barRows(typeCount, '#0d9488')}</div>
</div>
<div class="tabs">
  <button class="tab active" data-switch="defects">缺陷台账 (${defects.length})</button>
  <button class="tab" data-switch="clusters">模块问题聚类 (${groupList.length})</button>
  <button class="tab" data-switch="tickets">证据单号核对</button>
  <button class="tab" data-switch="failures">失败原因可读化 (${failureExamples.length})</button>
</div>
<div class="bar">
  <input id="q" type="text" placeholder="搜索 ID / 标题 / 用例 / 复测判据 / 失败结论…">
  <select id="sev"><option value="">全部严重度</option>${Object.keys(sevCount).map(k => `<option>${esc(k)}</option>`).join('')}</select>
  <select id="status"><option value="">全部状态</option>${Object.keys(statusCount).map(k => `<option>${esc(k)}</option>`).join('')}</select>
  <select id="type"><option value="">全部类型/模块</option>${[...new Set([...Object.keys(typeCount), ...groupList.map(g => g.module).filter(Boolean)])].map(k => `<option>${esc(k)}</option>`).join('')}</select>
  <button id="clear">清除筛选</button>
  <span class="count" id="cnt"></span>
</div>
<div id="pane-defects">${defectCards}</div>
<div id="pane-clusters" style="display:none">${clusterCards}</div>
<div id="pane-tickets" style="display:none">
  <div class="hint">单号真源：haitian-ctrm 中 <code>dbt_contract.contract_code / customer_contract_code</code>、<code>dbt_contract_delivery.delivery_no</code>、<code>dbt_delivery_bill.code</code> 等 13 个真实编码列（共 ${verify.realCodeCount || 0} 个真源编码）。<code>REQ:</code>/<code>EVIDENCE:</code> 为证据编号，不是业务单号；<code>HTAI-</code> 为 AI 标记，需另列不可当单号。</div>
  <table><thead><tr><th>轮次</th><th>UI 用例</th><th>UI PASS</th><th>系统真单号</th><th>仅 AI 标记</th><th>伪单号</th><th>空单号</th><th>系统查不到</th><th>PASS 但单号异常</th></tr></thead><tbody>${ticketRows}</tbody></table>
  <h3 style="margin-top:18px">伪单号样例（用户点名的 REQ:16409bdee50f:TC-FP-005 在其中）</h3>
  <table><thead><tr><th>轮次</th><th>用例</th><th>结论</th><th>伪单号</th></tr></thead><tbody>${(verify.pseudoExamples || []).slice(0, 25).map(x => `<tr><td>${esc(x.round)}</td><td>${esc(x.caseId)}</td><td>${esc(x.verdict)}</td><td><code>${esc(x.ticket)}</code></td></tr>`).join('')}</tbody></table>
</div>
<div id="pane-failures" style="display:none">
  <div class="hint">整改后每条失败断言均输出 <code>failureCategory + failureSummary</code>（申请单未实际创建 / 页面报错 / 表单校验拦截 / 字段不正确 / 步骤未执行），并附真实请求、页面提示与 DB 变化。下表为整改前留存的原样失败，便于对照。</div>
  <h3>整改前后对照（RQ-20261229-704 → RQ-20261230-003，用户点名用例）</h3>
  <table style="margin-bottom:16px"><thead><tr><th style="width:110px">用例</th><th style="width:42%">整改前（伪单号 + 无语义）</th><th>整改后（无单号 + 可读业务结论）</th></tr></thead><tbody>${compareRows}</tbody></table>
  <table><thead><tr><th>轮次</th><th>用例</th><th>断言期望</th><th>分类</th><th>实际结论</th><th>单号</th></tr></thead><tbody>${failureRows}</tbody></table>
</div>
</div>
<script>
let activeTab='defects';
const all=()=>[...document.querySelectorAll('.card')];
const apply=()=>{
 const q=document.getElementById('q').value.trim().toLowerCase();
 const sev=document.getElementById('sev').value;
 const st=document.getElementById('status').value;
 const ty=document.getElementById('type').value;
 let n=0;
 all().forEach(el=>{
  const okTab=el.dataset.tab===activeTab;
  const okQ=!q||(el.dataset.search||'').includes(q);
  const okSev=!sev||el.dataset.sev===sev;
  const okSt=!st||el.dataset.status===st;
  const okTy=!ty||el.dataset.type===ty;
  el.style.display=(okTab&&okQ&&okSev&&okSt&&okTy)?'':'none';
  if(el.style.display!=='none')n++;
 });
 document.getElementById('cnt').textContent='当前显示 '+n+' 条';
};
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{
 activeTab=b.dataset.switch;
 document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));
 ['defects','clusters','tickets','failures'].forEach(t=>document.getElementById('pane-'+t).style.display=(t===activeTab?'':'none'));
 apply();
});
['q','sev','status','type'].forEach(id=>document.getElementById(id).addEventListener('input',apply));
document.getElementById('clear').onclick=()=>{['q','sev','status','type'].forEach(id=>document.getElementById(id).value='');apply();};
apply();
</script></body></html>`;

const out = path.join(ROOT, 'reports/审计清单/海天恒创CTRM一期_可视化缺陷清单.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, 'utf8');
console.log(JSON.stringify({ out, bytes: Buffer.byteLength(html), defects: defects.length, clusters: groupList.length, failures: failureExamples.length, ticketRounds: ticketRounds.length }));
