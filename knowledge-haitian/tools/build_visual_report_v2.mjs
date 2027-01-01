// 全量 UI 测试可视化报告 v2：对齐旧版丰富度（测试名称 / 执行步骤 / 逐断言期望实际 / base64 内嵌截图）
import fs from 'node:fs';
import path from 'node:path';
const KB = process.cwd();
const SUITE = path.resolve(KB, '../caselib/reports/ui/aitf-haitian-FULL-20261230');
const ELEMENT_RT = path.resolve(KB, '../caselib/reports/ui/aitf-haitian-ELEMENT-RETEST-20261230');
const SHOT_RT = JSON.parse(fs.readFileSync(path.join(KB,'evidence/audits/ui/UI-SHOTS-ELEMENT-RETEST-20261230.json'),'utf8'));
const UI = path.join(SUITE, 'ui');
const rep = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/audits/ui/UI-FULL-REPORT-20261230.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(SUITE, 'manifest.json'), 'utf8'));
const SHOT_B64 = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/audits/ui/UI-SHOTS-B64-20261230.json'), 'utf8'));
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const b64 = p => { try { return fs.existsSync(p) ? 'data:image/png;base64,' + fs.readFileSync(p).toString('base64') : ''; } catch { return ''; } };
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

const CLS = {
  PASS: { label: '真实通过', color: '#16a34a', bg: '#dcfce7' },
  PRODUCT_DEFECT: { label: '真实产品缺陷', color: '#dc2626', bg: '#fee2e2' },
  ELEMENT_ISSUE: { label: '页面元素/路由问题', color: '#f59e0b', bg: '#fef3c7' },
  NOT_EXECUTED: { label: '未实际执行', color: '#6366f1', bg: '#e0e7ff' },
  OTHER: { label: '其他（断言不符）', color: '#64748b', bg: '#f1f5f9' },
  PRECONDITION: { label: '前置不具备', color: '#0891b2', bg: '#cffafe' },
};
const order = ['PASS', 'PRODUCT_DEFECT', 'ELEMENT_ISSUE', 'NOT_EXECUTED', 'OTHER', 'PRECONDITION'];
const clsOf = {}; for (const [k, a] of Object.entries(rep.details)) for (const id of a) clsOf[id] = k;
const autoFixed = new Set([...(rep.autoFixed || []), ...(rep.elementRetest?.autofix?.changed || [])]);
const total = manifest.cases.length;

// 读取知识库用例原文（步骤/预期）与执行证据（逐步骤结果/覆盖审计）
const kbOf = id => {
  for (const d of ['cases/formal', 'cases/generated', 'cases/unit', 'cases/contract']) {
    const p = path.join(KB, d, id + '.yaml');
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  return '';
};
const stepEvidence = id => {
  const p = path.join(UI, id + '-steps.json');
  const j = readJson(p);
  return Array.isArray(j) ? j : (j?.stepResults || j?.steps || []);
};
const coverageOf = id => readJson(path.join(UI, id + '-step-coverage.json'));

// 收集每张截图 base64（去重，一次存），详情通过 data-shot 引用
const shots = new Map();
for (const c of manifest.cases) {
  if (c.screenshot) {
    const p = path.join(SUITE, c.screenshot);
    const s = SHOT_RT[c.case_id] || SHOT_B64[c.case_id] || b64(p);
    if (s) shots.set(c.case_id, s);
  }
}

// 环形图 & 模块柱状图
const dist = order.map(k => ({ k, n: rep.classification[k] || 0 }));
const R = 78, C = 2 * Math.PI * R; let acc = 0;
const donut = dist.filter(d => d.n).map(d => {
  const dash = d.n / total * C;
  const seg = `<circle cx="110" cy="110" r="${R}" fill="none" stroke="${CLS[d.k].color}" stroke-width="30" stroke-dasharray="${dash} ${C - dash}" stroke-dashoffset="${-acc}" transform="rotate(-90 110 110)"/>`;
  acc += dash; return seg;
}).join('');
const byMod = {};
for (const c of manifest.cases) {
  const m = c.module || '其他';
  (byMod[m] ||= { total: 0 }); byMod[m].total++;
  const k = clsOf[c.case_id] || 'OTHER'; byMod[m][k] = (byMod[m][k] || 0) + 1;
}
const mods = Object.entries(byMod).sort((a, b) => b[1].total - a[1].total);
const maxMod = Math.max(...mods.map(([, v]) => v.total));
const barW = 26, gap = 14, chartH = 260;
const bars = mods.map(([m, v], i) => {
  const x = 60 + i * (barW + gap); let y = chartH, rects = '';
  for (const k of order) {
    const n = v[k] || 0; if (!n) continue;
    const h = n / maxMod * (chartH - 40); y -= h;
    rects += `<rect x="${x}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" fill="${CLS[k].color}" rx="2"><title>${esc(m)} · ${CLS[k].label}: ${n}</title></rect>`;
  }
  return `<g>${rects}<text x="${x + barW/2}" y="${chartH+18}" text-anchor="middle" font-size="11" fill="#475569" transform="rotate(35 ${x+barW/2} ${chartH+18})">${esc(m)}</text><text x="${x+barW/2}" y="${y-6}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${v.total}</text></g>`;
}).join('');

// 逐用例详情卡（折叠）：名称 + 知识库步骤 + 实际执行步骤 + 逐断言期望/实际 + 截图
const cards = manifest.cases.map(c => {
  const id = c.case_id, k = clsOf[id] || 'OTHER', cl = CLS[k];
  const yaml = kbOf(id);
  const title = yaml.match(/^title:\s*"?([^"\r\n]+)/m)?.[1] || c.name || '';
  const kbSteps = [...yaml.matchAll(/^  - action:\s*"?([^"\r\n]+)/gm)].map(m => m[1].replace(/"\s*$/, ''));
  const sev = stepEvidence(id);
  const cov = coverageOf(id);
  const asserts = c.assertions || [];
  const shot = shots.get(id);
  const search = (id + ' ' + title + ' ' + (c.block_reason || '') + ' ' + asserts.map(a => a.name + ' ' + a.actual).join(' ')).toLowerCase().slice(0, 4000);
  const stepsHtml = kbSteps.length ? '<ol class="steps">' + kbSteps.map((s, i) => {
    const sr = sev[i]; const st = sr ? (sr.ok ? '<span class="ok">已执行</span>' : '<span class="bad">' + esc((sr.error || '未执行').slice(0, 120)) + '</span>') : '<span class="muted">—</span>';
    return `<li>${esc(s)} <div class="step-res">执行结果：${st}</div></li>`;
  }).join('') + '</ol>' : '<div class="muted">无知识库步骤记录</div>';
  const assertHtml = asserts.length ? '<table class="ass"><thead><tr><th style="width:44%">断言</th><th>期望</th><th>实际</th></tr></thead><tbody>' +
    asserts.map(a => `<tr class="${a.pass ? '' : 'bad'}"><td>${a.pass ? '✓' : '✗'} ${esc(a.name)}</td><td>${esc(a.expected)}</td><td>${!a.pass && a.failureSummary ? '<div class="fail-head"><span class="badge">'+esc(a.failureCategory||'失败')+'</span> '+esc(a.failureSummary)+'</div>' : ''}${esc(a.actual)}</td></tr>`).join('') +
    '</tbody></table>' : '<div class="muted">无断言记录</div>';
  const covHtml = cov ? `<div class="kv">步骤覆盖：<b>${cov.executedSteps}/${cov.totalSteps}</b> (${Math.round((cov.coverage||0)*100)}%) · 问题：${esc((cov.issueCodes||[]).join(', ') || '无')}</div>` : '';
  return `<details class="card" data-cls="${k}" data-mod="${esc(c.module||'其他')}" data-fixed="${autoFixed.has(id)?1:0}" data-search="${esc(search)}">
  <summary><span class="chip" style="color:${cl.color};background:${cl.bg}">${cl.label}</span> <b>${esc(id)}</b> <span class="ttl">${esc(title)}</span>${autoFixed.has(id)?' <span class="tag-fix">已自动修复</span>':''}<span class="meta">${esc(c.module||'')} · ${c.verdict} · 断言 ${asserts.filter(a=>a.pass).length}/${asserts.length}</span></summary>
  <div class="body">
    <div class="kv"><b>用例名称：</b>${esc(title)}</div>
    ${covHtml}
    ${c.block_reason ? `<div class="kv"><b>阻塞/失败结论：</b>${esc(c.block_reason)}</div>` : ''}
    <div class="kv"><b>执行步骤（知识库步骤 + 实际执行结果）：</b>${stepsHtml}</div>
    <div class="kv"><b>逐断言（期望 / 实际）：</b>${assertHtml}</div>
    ${shot ? `<div class="kv"><b>真实浏览器截图：</b><button class="btn-shot" data-shot="${esc(id)}">查看截图</button></div>` : ''}
  </div></details>`;
}).join('');

const legend = order.filter(k => (rep.classification[k] || 0) > 0).map(k =>
  `<div class="lg-item"><span class="dot" style="background:${CLS[k].color}"></span>${CLS[k].label} <b>${rep.classification[k]}</b> <small>(${((rep.classification[k]||0)/total*100).toFixed(1)}%)</small></div>`).join('');
const shotTiles = [...shots.keys()].map(id => `<button class="shot-tile" data-shot="${esc(id)}"><img data-lazy="${esc(id)}" alt="${esc(id)}" loading="lazy"><div><b>${esc(id)}</b></div></button>`).join('');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>海天恒创 CTRM 一期·全量 UI 测试可视化报告（完整版）</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;background:#f1f5f9;color:#1e293b;font-size:14px}
.wrap{max-width:1400px;margin:0 auto;padding:22px}
header{background:linear-gradient(120deg,#0f172a,#1e3a8a);color:#fff;border-radius:14px;padding:24px 28px;margin-bottom:18px}
header h1{margin:0 0 8px;font-size:24px}header .sub{opacity:.85;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:18px}
.kpi{background:#fff;border-radius:12px;padding:16px;box-shadow:0 1px 3px #0001;border-top:4px solid var(--c)}
.kpi .n{font-size:28px;font-weight:700;color:var(--c)}.kpi .l{color:#64748b;font-size:12px;margin-top:4px}
.panel{background:#fff;border-radius:12px;padding:18px;box-shadow:0 1px 3px #0001;margin-bottom:18px}
.panel h2{margin:0 0 12px;font-size:16px}
.grid2{display:grid;grid-template-columns:340px 1fr;gap:18px}@media(max-width:900px){.grid2{grid-template-columns:1fr}}
.chart-wrap{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.lg-item{display:flex;align-items:center;gap:6px;font-size:13px;margin:5px 0}.dot{width:11px;height:11px;border-radius:3px;display:inline-block}
.mid{font-size:26px;font-weight:700;text-anchor:middle}
.controls{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.controls select,.controls input{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px}.controls input{min-width:260px}
.card{border:1px solid #e2e8f0;border-radius:9px;margin-bottom:8px;background:#fff}
.card summary{padding:10px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;flex-wrap:wrap;list-style:none}
.card summary::-webkit-details-marker{display:none}.card summary:hover{background:#f8fafc}
.ttl{color:#334155;font-size:13px;flex:1;min-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta{color:#94a3b8;font-size:11.5px}.chip{display:inline-block;padding:2px 8px;border-radius:99px;font-weight:600;font-size:11.5px;white-space:nowrap}
.tag-fix{background:#dbeafe;color:#1d4ed8;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600}
.body{padding:4px 16px 16px;border-top:1px solid #f1f5f9}
.kv{margin:10px 0;line-height:1.6}.muted{color:#94a3b8}
ol.steps{margin:6px 0;padding-left:22px}ol.steps li{margin:6px 0}.step-res{font-size:12px;color:#64748b}
.ok{color:#16a34a;font-weight:600}.bad{color:#dc2626}
table.ass{width:100%;border-collapse:collapse;font-size:12px;margin-top:6px}
table.ass th,table.ass td{padding:6px 8px;border:1px solid #e2e8f0;text-align:left;vertical-align:top}
table.ass th{background:#f8fafc}table.ass tr.bad{background:#fef2f2}
.fail-head{margin-bottom:4px}.badge{display:inline-block;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:4px;font-size:10.5px;font-weight:600}
.btn-shot{padding:5px 12px;border:1px solid #2563eb;color:#2563eb;background:#eff6ff;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600}
.fixbox{background:#eff6ff;border-left:4px solid #2563eb;padding:14px 18px;border-radius:8px;line-height:1.75}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.shot-tile{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:6px;cursor:pointer;text-align:left}
.shot-tile img{width:100%;height:100px;object-fit:cover;object-position:top;border-radius:4px;background:#f1f5f9}
.shot-tile div{margin-top:5px;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.modal{position:fixed;inset:0;background:#000c;display:none;align-items:center;justify-content:center;z-index:99}
.modal.show{display:flex}.modal img{max-width:92vw;max-height:90vh;border-radius:6px;box-shadow:0 10px 40px #0008}
.modal .close{position:fixed;top:18px;right:26px;color:#fff;font-size:28px;cursor:pointer}
.count{color:#64748b;font-size:12px}
</style></head><body><div class="wrap">
<header><h1>海天恒创 CTRM 一期 · 全量 UI 测试可视化报告（完整版）</h1>
<div class="sub">生成 ${esc(rep.at)} · 真实浏览器 4 worker 并行 · 用例总数 ${total} · 截图 ${shots.size} 张（JPEG 内嵌，离线可看）· 证据源 <code>aitf-haitian-FULL-20261230</code></div></header>
<div class="kpis">
${order.filter(k => (rep.classification[k] || 0) > 0).map(k => `<div class="kpi" style="--c:${CLS[k].color}"><div class="n">${rep.classification[k]}</div><div class="l">${CLS[k].label}</div></div>`).join('')}
<div class="kpi" style="--c:#2563eb"><div class="n">${autoFixed.size}</div><div class="l">自动修复用例</div></div>
</div>
<div class="grid2">
<div class="panel"><h2>结论分布</h2><div class="chart-wrap"><svg width="220" height="220">${donut}<text x="110" y="106" class="mid">${total}</text><text x="110" y="126" text-anchor="middle" font-size="12" fill="#64748b">用例总数</text></svg><div>${legend}</div></div></div>
<div class="panel"><h2>各模块结论分布（堆叠柱状图）</h2><div style="overflow-x:auto"><svg width="${60 + mods.length * (barW + gap) + 20}" height="305">${bars}</svg></div>
<div style="margin-top:6px">${order.filter(k => dist.some(d => d.k === k && d.n)).map(k => `<span class="lg-item" style="display:inline-flex;margin-right:14px"><span class="dot" style="background:${CLS[k].color}"></span>${CLS[k].label}</span>`).join('')}</div></div>
</div>
<div class="panel"><h2>自动修复与复测验证</h2><div class="fixbox">
<b>执行器路由真源校正</b>：银行流水 <code>/finance/account/bank-satement</code>、入库/出库单 <code>/warehouse/inoutbound/{inbound,outbound}</code>、用户管理 <code>/system/user</code>、客户/集团 <code>/setting/client_manage/*</code>、品类/型号规格 <code>/setting/basic/*</code>，并为 CP/PERF/REL/A11Y/GEN 模块补齐真实可达菜单。<br>
<b>用例自动修复</b>：按真源控件目录归一化路由/按钮/字段，共修复 ${rep.elementRetest.autofix.changed.length} 条（路由 ${rep.elementRetest.autofix.routeFixed} 处、按钮 ${rep.elementRetest.autofix.btnFixed} 处、解除 unresolved ${rep.elementRetest.autofix.unresFixed} 处）。<br>
<b>109 条复测</b>：「模块菜单页真实不可达」<b>${rep.elementRetest.menuUnreachableBefore} → ${rep.elementRetest.menuUnreachableAfter}</b>、PASS +${rep.elementRetest.passGain}、断言改善 +${rep.elementRetest.assertGain}、STEP_NAV_FAIL ${rep.elementRetest.stepNavFailBefore} → ${rep.elementRetest.stepNavFailAfter}。<br>
<b>如实保留</b>：依赖未实现功能（OA 回调 / CBS 同步 / 角色隔离 / 标记无需认领）的 <code>unresolved:true</code> 诚实阻塞保留；38 条真实 <code>JS_ERROR (setting 'suffix')</code> 归产品缺陷待开发修复。
</div></div>
<div class="panel"><h2>逐用例详情（名称 / 执行步骤 / 逐断言期望实际 / 截图）<span class="count" id="cnt"></span></h2>
<div class="controls">
<select id="fCls"><option value="">全部结论</option>${order.map(k => `<option value="${k}">${CLS[k].label} (${rep.classification[k]||0})</option>`).join('')}</select>
<select id="fMod"><option value="">全部模块</option>${mods.map(([m,v]) => `<option value="${esc(m)}">${esc(m)} (${v.total})</option>`).join('')}</select>
<select id="fFix"><option value="">全部</option><option value="1">仅已自动修复</option></select>
<input id="fQ" placeholder="搜索用例 ID / 名称 / 断言 / 失败原因…">
</div>${cards}</div>
<div class="panel"><h2>真实浏览器截图墙（${shots.size} 张，点击放大）</h2><div class="shots">${shotTiles}</div></div>
</div>
<div class="modal" id="modal"><span class="close" id="close">×</span><img id="mimg" alt="screenshot"></div>
<script>
const cards=[...document.querySelectorAll('.card')];
function filt(){let n=0;const c=document.getElementById('fCls').value,m=document.getElementById('fMod').value,f=document.getElementById('fFix').value,q=document.getElementById('fQ').value.trim().toLowerCase();
for(const r of cards){const ok=(!c||r.dataset.cls===c)&&(!m||r.dataset.mod===m)&&(!f||r.dataset.fixed===f)&&(!q||r.dataset.search.includes(q));r.style.display=ok?'':'none';if(ok)n++;}
document.getElementById('cnt').textContent='显示 '+n+' / '+cards.length;}
for(const id of ['fCls','fMod','fFix','fQ'])document.getElementById(id).addEventListener('input',filt);
filt();
const modal=document.getElementById('modal'),mimg=document.getElementById('mimg');
const shots=${JSON.stringify(Object.fromEntries(shots))};
document.querySelectorAll('img[data-lazy]').forEach(i=>{i.src=shots[i.dataset.lazy]||'';});
document.addEventListener('click',e=>{const b=e.target.closest('[data-shot]');if(!b)return;
 const src=shots[b.dataset.shot];if(!src)return;mimg.src=src;modal.classList.add('show');});
document.getElementById('close').onclick=()=>modal.classList.remove('show');
modal.onclick=e=>{if(e.target===modal)modal.classList.remove('show');};
</script></body></html>`;
const out = path.join(KB, 'reports/执行报告/海天恒创CTRM一期_全量UI测试可视化报告_完整版_20261230.html');
fs.writeFileSync(out, html, 'utf8');
console.log('written', out, 'size', (html.length/1024/1024).toFixed(2)+'MB', 'cards', manifest.cases.length, 'shots', shots.size);
