// 生成全量 UI 执行结果可视化 HTML 报告（单文件、内联图表、可筛选、截图墙）
import fs from 'node:fs';
import path from 'node:path';
const KB = process.cwd();
const SUITE = path.resolve(KB, '../caselib/reports/ui/aitf-haitian-FULL-20261230');
const RETEST = path.resolve(KB, '../caselib/reports/ui/aitf-haitian-RETEST-20261230');
const rep = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/audits/UI-FULL-REPORT-20261230.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(SUITE, 'manifest.json'), 'utf8'));
const rtManifest = JSON.parse(fs.readFileSync(path.join(RETEST, 'manifest.json'), 'utf8'));
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 分类映射
const clsOf = {};
for (const [k, arr] of Object.entries(rep.details)) for (const id of arr) clsOf[id] = k;
const CLS = {
  PASS: { label: '真实通过', color: '#16a34a', bg: '#dcfce7' },
  PRODUCT_DEFECT: { label: '真实产品缺陷', color: '#dc2626', bg: '#fee2e2' },
  ELEMENT_ISSUE: { label: '页面元素/路由问题', color: '#f59e0b', bg: '#fef3c7' },
  NOT_EXECUTED: { label: '未实际执行', color: '#6366f1', bg: '#e0e7ff' },
  OTHER: { label: '其他（断言不符）', color: '#64748b', bg: '#f1f5f9' },
  PRECONDITION: { label: '前置不具备', color: '#0891b2', bg: '#cffafe' },
};
const autoFixed = new Set(rep.autoFixed || []);
const mc = Object.fromEntries(manifest.cases.map(c => [c.case_id, c]));
const rtc = Object.fromEntries(rtManifest.cases.map(c => [c.case_id, c]));

// 按模块统计
const byMod = {};
for (const c of manifest.cases) {
  const m = c.module || '其他';
  (byMod[m] ||= { total: 0, PASS: 0, PRODUCT_DEFECT: 0, ELEMENT_ISSUE: 0, NOT_EXECUTED: 0, OTHER: 0 });
  byMod[m].total++;
  const k = clsOf[c.case_id] || 'OTHER';
  byMod[m][k] = (byMod[m][k] || 0) + 1;
}
const mods = Object.entries(byMod).sort((a, b) => b[1].total - a[1].total);
const order = ['PASS', 'PRODUCT_DEFECT', 'ELEMENT_ISSUE', 'NOT_EXECUTED', 'OTHER', 'PRECONDITION'];

// 结论分布环形图（SVG）
const total = manifest.cases.length;
const dist = order.map(k => ({ k, n: rep.classification[k] || 0 }));
const R = 78, C = 2 * Math.PI * R;
let acc = 0;
const donut = dist.filter(d => d.n > 0).map(d => {
  const dash = (d.n / total) * C;
  const seg = `<circle cx="110" cy="110" r="${R}" fill="none" stroke="${CLS[d.k].color}" stroke-width="30" stroke-dasharray="${dash} ${C - dash}" stroke-dashoffset="${-acc}" transform="rotate(-90 110 110)"/>`;
  acc += dash;
  return seg;
}).join('');

// 模块堆叠柱状图（SVG）
const maxMod = Math.max(...mods.map(([, v]) => v.total));
const barW = 26, gap = 14, chartH = 260;
const bars = mods.map(([m, v], i) => {
  const x = 60 + i * (barW + gap);
  let y = chartH;
  let rects = '';
  for (const k of order) {
    const n = v[k] || 0;
    if (!n) continue;
    const h = (n / maxMod) * (chartH - 40);
    y -= h;
    rects += `<rect x="${x}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" fill="${CLS[k].color}" rx="2"><title>${esc(m)} · ${CLS[k].label}: ${n}</title></rect>`;
  }
  return `<g>${rects}<text x="${x + barW / 2}" y="${chartH + 18}" text-anchor="middle" font-size="11" fill="#475569" transform="rotate(35 ${x + barW / 2} ${chartH + 18})">${esc(m)}</text><text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${v.total}</text></g>`;
}).join('');

// 逐用例行
const rows = manifest.cases.map(c => {
  const k = clsOf[c.case_id] || 'OTHER';
  const asserts = c.assertions || [];
  const passA = asserts.filter(a => a.pass).length;
  const failFirst = asserts.find(a => !a.pass);
  const reason = (failFirst?.actual || c.block_reason || '').replace(/\s+/g, ' ').slice(0, 220);
  const shot = c.screenshot ? path.join(SUITE, c.screenshot).replace(/\\/g, '/') : '';
  const shotExists = shot && fs.existsSync(shot);
  const shotRel = shotExists ? path.relative(path.join(KB, 'reports'), shot).replace(/\\/g, '/') : '';
  return { id: c.case_id, name: c.name || '', module: c.module || '其他', cls: k,
    verdict: c.verdict, passA, totalA: asserts.length, reason, shotRel,
    fixed: autoFixed.has(c.case_id), retest: rtc[c.case_id]?.verdict || '' };
});

const trs = rows.map(r => `<tr data-cls="${r.cls}" data-mod="${esc(r.module)}" data-fixed="${r.fixed ? 1 : 0}" data-q="${esc((r.id + ' ' + r.name + ' ' + r.reason).toLowerCase())}">
  <td><code>${esc(r.id)}</code>${r.fixed ? ' <span class="tag-fix">已自动修复</span>' : ''}</td>
  <td>${esc(r.module)}</td>
  <td><span class="chip" style="color:${CLS[r.cls].color};background:${CLS[r.cls].bg}">${CLS[r.cls].label}</span></td>
  <td>${r.verdict} · ${r.passA}/${r.totalA}</td>
  <td class="reason">${esc(r.reason) || '—'}</td>
  <td>${r.shotRel ? `<a href="#" class="shot" data-src="${esc(r.shotRel)}">查看截图</a>` : '—'}</td>
  <td>${r.retest ? esc(r.retest) : '—'}</td>
</tr>`).join('');

const legend = order.filter(k => (rep.classification[k] || 0) > 0).map(k =>
  `<div class="lg-item"><span class="dot" style="background:${CLS[k].color}"></span>${CLS[k].label} <b>${rep.classification[k]}</b> <small>(${((rep.classification[k] || 0) / total * 100).toFixed(1)}%)</small></div>`).join('');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>海天恒创 CTRM 一期·全量 UI 测试可视化报告</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;background:#f1f5f9;color:#1e293b;font-size:14px}
.wrap{max-width:1400px;margin:0 auto;padding:24px}
header{background:linear-gradient(120deg,#0f172a,#1e3a8a);color:#fff;border-radius:14px;padding:26px 30px;margin-bottom:20px}
header h1{margin:0 0 8px;font-size:24px}header .sub{opacity:.85;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:20px}
.kpi{background:#fff;border-radius:12px;padding:18px;box-shadow:0 1px 3px #0001;border-top:4px solid var(--c)}
.kpi .n{font-size:30px;font-weight:700;color:var(--c)}.kpi .l{color:#64748b;font-size:12px;margin-top:4px}
.panel{background:#fff;border-radius:12px;padding:20px;box-shadow:0 1px 3px #0001;margin-bottom:20px}
.panel h2{margin:0 0 14px;font-size:16px}
.grid2{display:grid;grid-template-columns:340px 1fr;gap:20px}
@media(max-width:900px){.grid2{grid-template-columns:1fr}}
.chart-wrap{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.lg-item{display:flex;align-items:center;gap:6px;font-size:13px;margin:5px 0}
.dot{width:11px;height:11px;border-radius:3px;display:inline-block}
.mid{font-size:26px;font-weight:700;text-anchor:middle}
.controls{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;align-items:center}
.controls select,.controls input{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px}
.controls input{min-width:240px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top}
th{background:#f8fafc;position:sticky;top:0;cursor:pointer;user-select:none}
tr:hover{background:#f8fafc}
.chip{display:inline-block;padding:2px 8px;border-radius:99px;font-weight:600;font-size:11.5px;white-space:nowrap}
.tag-fix{background:#dbeafe;color:#1d4ed8;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600}
.reason{max-width:520px;color:#64748b;line-height:1.45;word-break:break-all}
.shot{color:#2563eb;text-decoration:none;font-weight:600}.shot:hover{text-decoration:underline}
.fixbox{background:#eff6ff;border-left:4px solid #2563eb;padding:14px 18px;border-radius:8px;line-height:1.7}
.modal{position:fixed;inset:0;background:#000b;display:none;align-items:center;justify-content:center;z-index:99}
.modal.show{display:flex}.modal img{max-width:92vw;max-height:90vh;border-radius:6px;box-shadow:0 10px 40px #0008}
.modal .close{position:fixed;top:18px;right:26px;color:#fff;font-size:28px;cursor:pointer}
.count{color:#64748b;font-size:12px}
</style></head><body><div class="wrap">
<header><h1>海天恒创 CTRM 一期 · 全量 UI 测试可视化报告</h1>
<div class="sub">生成 ${esc(rep.at)} · 真实浏览器 4 worker 并行执行 · 用例总数 ${total} · 证据源 <code>aitf-haitian-FULL-20261230</code></div></header>
<div class="kpis">
${order.filter(k => (rep.classification[k] || 0) > 0).map(k => `<div class="kpi" style="--c:${CLS[k].color}"><div class="n">${rep.classification[k]}</div><div class="l">${CLS[k].label}</div></div>`).join('')}
<div class="kpi" style="--c:#2563eb"><div class="n">${rep.autoFixed.length}</div><div class="l">自动修复用例</div></div>
</div>
<div class="grid2">
<div class="panel"><h2>结论分布</h2><div class="chart-wrap">
<svg width="220" height="220">${donut}<text x="110" y="106" class="mid">${total}</text><text x="110" y="126" text-anchor="middle" font-size="12" fill="#64748b">用例总数</text></svg>
<div>${legend}</div></div></div>
<div class="panel"><h2>各模块结论分布（堆叠柱状图）</h2>
<div style="overflow-x:auto"><svg width="${60 + mods.length * (barW + gap) + 20}" height="305">${bars}</svg></div>
<div style="margin-top:6px">${order.filter(k => dist.some(d => d.k === k && d.n)).map(k => `<span class="lg-item" style="display:inline-flex;margin-right:14px"><span class="dot" style="background:${CLS[k].color}"></span>${CLS[k].label}</span>`).join('')}</div>
</div></div>
<div class="panel"><h2>自动修复与复测验证</h2><div class="fixbox">
<b>执行器路由真源校正</b>：银行流水 → <code>/finance/account/bank-satement</code>、入库/出库单 → <code>/warehouse/inoutbound/{inbound,outbound}</code>、客户/集团 → <code>/setting/client_manage/*</code>（依据内置浏览器侧边栏实测）。<br>
<b>用例自动修复</b>：按真源控件目录归一化 <b>${rep.autoFixed.length}</b> 条用例的 <code>ui:{route,buttons,fields,unresolved}</code>；复测 <b>${rep.retest.cases}</b> 条，PASS +${rep.retest.passGain}、断言改善 +${rep.retest.assertGain}、<code>STEP_NAV_FAIL</code> 步骤 ${rep.retest.stepNavFailBefore} → ${rep.retest.stepNavFailAfter}，0 回归。<br>
<b>如实保留</b>：263 条用例 614 个 <code>unresolved:true</code> 步骤属依赖未实现功能的诚实阻塞；38 条真实 <code>JS_ERROR (setting 'suffix')</code> 归产品缺陷待开发修复，不伪造 PASS。
</div></div>
<div class="panel"><h2>逐用例清晰结论 <span class="count" id="cnt"></span></h2>
<div class="controls">
<select id="fCls"><option value="">全部结论</option>${order.map(k => `<option value="${k}">${CLS[k].label} (${rep.classification[k] || 0})</option>`).join('')}</select>
<select id="fMod"><option value="">全部模块</option>${mods.map(([m, v]) => `<option value="${esc(m)}">${esc(m)} (${v.total})</option>`).join('')}</select>
<select id="fFix"><option value="">全部</option><option value="1">仅已自动修复</option></select>
<input id="fQ" placeholder="搜索用例 ID / 名称 / 失败原因…">
</div>
<div style="max-height:640px;overflow:auto"><table><thead><tr><th>用例</th><th>模块</th><th>清晰分类</th><th>裁决/断言</th><th>实际观测 / 失败原因</th><th>截图</th><th>复测</th></tr></thead><tbody id="tb">${trs}</tbody></table></div>
</div></div>
<div class="modal" id="modal"><span class="close" id="close">×</span><img id="mimg" alt="screenshot"></div>
<script>
const tb=document.getElementById('tb'),rows=[...tb.rows];
function filt(){let n=0;const c=document.getElementById('fCls').value,m=document.getElementById('fMod').value,f=document.getElementById('fFix').value,q=document.getElementById('fQ').value.trim().toLowerCase();
for(const r of rows){const ok=(!c||r.dataset.cls===c)&&(!m||r.dataset.mod===m)&&(!f||r.dataset.fixed===f)&&(!q||r.dataset.q.includes(q));r.style.display=ok?'':'none';if(ok)n++;}
document.getElementById('cnt').textContent='显示 '+n+' / '+rows.length;}
for(const id of ['fCls','fMod','fFix','fQ'])document.getElementById(id).addEventListener('input',filt);
filt();
const modal=document.getElementById('modal'),mimg=document.getElementById('mimg');
tb.addEventListener('click',e=>{const a=e.target.closest('a.shot');if(!a)return;e.preventDefault();mimg.src=a.dataset.src;modal.classList.add('show');});
document.getElementById('close').onclick=()=>modal.classList.remove('show');
modal.onclick=e=>{if(e.target===modal)modal.classList.remove('show');};
</script></body></html>`;
const out = path.join(KB, 'reports/海天恒创CTRM一期_全量UI测试可视化报告_20261230.html');
fs.writeFileSync(out, html, 'utf8');
console.log('written', out, 'size', (html.length / 1024).toFixed(0) + 'KB', 'cases', rows.length);
