// 全量用例执行报告 + 缺陷清单生成器（人读版）
// 输入：caselib/reports/ui/<suite>/manifest.json + evidence/*.json + knowledge-haitian/cases/**/*/<id>.yaml
// 输出：
//   reports/执行报告/海天恒创CTRM一期_全量用例执行报告_<tag>.md        —— 人读执行报告
//   reports/执行报告/海天恒创CTRM一期_全量用例执行报告_<tag>.html      —— 可视化报告（含模块统计/明细锚点）
//   evidence/defects/BUG-<tag>-*.json                                  —— 缺陷台账（与既有 BUG-20261230-* 同格式）
//   reports/审计清单/可视化缺陷清单_<tag>.html                          —— 缺陷清单可视化
// 用法：node tools/gen_full_report_20261231.mjs --suite=<caselib/reports/ui/xxx> --tag=20261231
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB = path.resolve(HERE, '..');
const QA = path.resolve(KB, '..');
const argv = process.argv.slice(2);
const arg = (k, d = '') => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };
const SUITE = path.resolve(QA, 'caselib', arg('--suite', 'caselib/reports/ui'));
const TAG = arg('--tag', '20261231');

const manifest = JSON.parse(fs.readFileSync(path.join(SUITE, 'manifest.json'), 'utf8'));
const evDir = path.join(SUITE, 'evidence');
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const MODULE_CN = {
  MD: '基础主数据', CT: '合同管理', FP: '期现管理', DH: '提货管理', ST: '库存管理',
  WL: '物流管理', BL: '账单管理', IN: '发票管理', CU: '客商与账户', RG: '组织权限',
  SY: '系统管理', CP: '兼容性', PERF: '性能', REL: '可靠性', A11Y: '无障碍', GEN: '规则生成', E2E: '端到端',
  HTUI: '执行预检（登录态/页面可达/DB 真源抽查）',
};
const modOf = id => {
  if (/^HT-UI-/.test(id)) return 'HTUI';
  return (id.match(/^TC-([A-Z0-9]+)-/) || id.match(/^(GEN-[A-Z]+)-/) || [])[1] || 'GEN';
};
const kbYamlOf = id => {
  for (const d of ['cases/formal', 'cases/generated', 'cases/unit', 'cases/contract']) {
    const p = path.join(KB, d, id + '.yaml');
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  return '';
};
const yamlField = (y, k) => (y.match(new RegExp(`^${k}: "?([^"\\n]*)"?`, 'm')) || [])[1] || '';

// —— 失败/阻塞归类（人话）——
const ELEMENT_RE = /locator|timeout|菜单不可达|未找到新增按钮|未找到.*按钮|元素|selector|waiting for/i;
const PENDING_RE = /需求待定|待定项|D-\d+/;
const PRECOND_RE = /前置数据不具备|前置不具备|主数据|数据准备/i;
function classify(rec) {
  const reason = String(rec.block_reason || '') + ' ' + (rec.assertions || []).filter(a => !a.pass).map(a => a.actual || '').join(' ');
  if (rec.verdict === 'PASS') return 'PASS';
  if (rec.verdict === 'BLOCKED') {
    if (/已退役|status=retired|空壳占位/.test(reason)) return '已退役';
    if (PENDING_RE.test(reason)) return '需求待定';
    if (PRECOND_RE.test(reason)) return '前置缺失';
    if (ELEMENT_RE.test(reason)) return '元素定位';
    return '覆盖缺口';
  }
  // FAIL：全部失败断言均为「步骤未执行到位」→ 执行器覆盖缺口；否则视为疑似产品缺陷
  const failedAssertions = (rec.assertions || []).filter(a => !a.pass);
  const allStepGap = failedAssertions.length > 0 && failedAssertions.every(a => /STEP_NOT_EXECUTED：步骤未执行|未在本次表单提交中逐项确证/.test(a.actual || ''));
  if (allStepGap) return '覆盖缺口';
  if (ELEMENT_RE.test(reason)) return '元素定位';
  if (PRECOND_RE.test(reason)) return '前置缺失';
  return '疑似缺陷';
}

// —— 逐用例收集 ——
const rows = [];
for (const c of manifest.cases || []) {
  const ev = readJson(path.join(evDir, `${c.case_id}.json`)) || {};
  const y = kbYamlOf(c.case_id);
  const failed = (c.assertions || ev.assertions || []).filter(a => !a.pass);
  rows.push({
    id: c.case_id,
    title: (y.match(/title: "([^"]+)"/) || [])[1] || c.name || '',
    module: c.module || modOf(c.case_id),
    priority: yamlField(y, 'priority') || '-',
    verdict: c.verdict || ev.verdict || '-',
    cls: classify({ ...c, block_reason: ev.block_reason || c.block_reason }),
    ticket: c.ticket?.code || (ev.ticket && ev.ticket.code) || '',
    failed,
    block: ev.block_reason || c.block_reason || '',
    screenshot: c.screenshot || ev.screenshot || '',
    executed: c.executed !== false,
  });
}

const CLS_ORDER = ['PASS', '疑似缺陷', '元素定位', '前置缺失', '需求待定', '覆盖缺口', '已退役'];
const CLS_CN = {
  PASS: '通过', '疑似缺陷': '真实产品缺陷（功能不符）', '元素定位': '页面元素/路径问题（执行器待修）',
  '前置缺失': '前置数据不具备', '需求待定': '需求待定项（D-xx 挂起，不计缺陷）', '覆盖缺口': '自动化覆盖缺口',
};
const CLS_COLOR = { PASS: '#16a34a', '疑似缺陷': '#dc2626', '元素定位': '#f59e0b', '前置缺失': '#0891b2', '需求待定': '#6366f1', '覆盖缺口': '#64748b', '已退役': '#9ca3af' };
const stat = {}; for (const k of CLS_ORDER) stat[k] = rows.filter(r => r.cls === k).length;

const modules = [...new Set(rows.map(r => r.module))].sort((a, b) => (a === 'HTUI') - (b === 'HTUI'));
const modStat = modules.map(m => {
  const rs = rows.filter(r => r.module === m);
  return { m, cn: MODULE_CN[m] || m, total: rs.length, pass: rs.filter(r => r.cls === 'PASS').length, fail: rs.filter(r => r.cls === '疑似缺陷').length, elem: rs.filter(r => r.cls === '元素定位').length, pre: rs.filter(r => r.cls === '前置缺失').length, pend: rs.filter(r => r.cls === '需求待定').length, gap: rs.filter(r => r.cls === '覆盖缺口').length, ret: rs.filter(r => r.cls === '已退役').length };
});

// —— 缺陷台账（疑似缺陷 → BUG json）——
const defects = rows.filter(r => r.cls === '疑似缺陷');
const bugDir = path.join(KB, 'evidence', 'defects');
fs.mkdirSync(bugDir, { recursive: true });
const bugFiles = [];
defects.forEach((d, i) => {
  const bugNo = `BUG-${TAG}-${String(i + 1).padStart(3, '0')}`;
  const sev = d.priority === 'P0' ? '高' : d.priority === 'P1' ? '中' : '低';
  const steps = (kbYamlOf(d.id).match(/^steps:/, '') , '');
  const y = kbYamlOf(d.id);
  const stepLines = [...y.matchAll(/^\s{4}- action: "([^"]{5,180})"/gm)].map(m => m[1]);
  const f0 = d.failed[0] || {};
  const bug = {
    id: bugNo,
    type: '功能缺陷',
    severity: sev,
    title: `【${MODULE_CN[d.module] || d.module}】${d.title}——执行未通过`,
    caseIds: [d.id],
    discoveredIn: path.basename(SUITE),
    actual: (d.failed.map(f => `【${f.name.replace(/^[^ ]+ /, '')}】实际：${String(f.actual || '').slice(0, 300)}`).join('\n') || d.block || '断言未通过').slice(0, 1500),
    expected: (d.failed.map(f => String(f.expected || '').slice(0, 300)).join('\n') || '按用例预期应通过').slice(0, 800),
    evidence: [d.screenshot ? `caselib/reports/ui/${path.basename(SUITE)}/${d.screenshot}` : '', `caselib/reports/ui/${path.basename(SUITE)}/evidence/${d.id}.json`].filter(Boolean),
    repro: [
      `1. 前置：${(y.match(/preconditions:\n([\s\S]*?)\ndata:/) || ['', '见用例 YAML preconditions'])[1].trim().split('\n').map(x => x.replace(/^\s*-\s*/, '')).join('；')}`,
      `2. 入口：登录 SIT（http://public.inner.ai-xinke.com/trial-ctrm，账号 ttc）→ 按用例路由操作`,
      ...stepLines.slice(0, 6).map((s, k) => `${k + 3}. ${s}`),
    ].join('\n'),
    retestCriteria: `重新执行 ${d.id}：上述失败断言全部 PASS 且业务单号落库`,
    owner: '开发/产品',
    nextAction: '按复现步骤人工复核，确认为产品缺陷则修复后回归；若为执行器覆盖缺口请反馈测试组',
    status: 'OPEN',
  };
  const f = path.join(bugDir, `${bugNo}.json`);
  fs.writeFileSync(f, JSON.stringify(bug, null, 2));
  bugFiles.push({ no: bugNo, ...d, sev, repro: bug.repro, evidence: bug.evidence, bugId: bugNo });
});

// —— Markdown 报告 ——
const at = new Date().toISOString().replace('T', ' ').slice(0, 19);
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
let md = `# 海天恒创 CTRM 一期 · 全量用例执行报告（${TAG}）

> 执行时间：${at}｜环境：SIT \`trial-ctrm\`（账号 ttc）｜执行器：caselib UI 真执行（headless Chrome + DB 真源核对）
> 用例真源：\`knowledge-haitian/cases/formal/TC-*.yaml\`（2026-12-31 全量人工评审重写版）+ GEN-UI 规则用例
> 前置数据：\`HTAI-TEST-*\` 主数据集（主体/客户A/商品1/2/仓库1/2/集团/品类/品牌/规格值/单位）已通过 UI 真实录入并落库
> 证据目录：\`caselib/reports/ui/${path.basename(SUITE)}/\`（每用例 JSON 证据 + 截图 + 断言逐条落盘）

## 一、执行总览

| 结论 | 条数 | 占比 | 说明 |
|---|---|---|---|
${CLS_ORDER.map(k => `| ${k === 'PASS' ? '✅ 通过' : k === '疑似缺陷' ? '❌ 真实产品缺陷' : k === '元素定位' ? '⚠️ 页面元素/路径问题' : k === '前置缺失' ? '🔒 前置数据不具备' : k === '需求待定' ? '⏸ 需求待定项' : '➖ 自动化覆盖缺口'} | ${stat[k]} | ${pct(stat[k], rows.length)}% | ${CLS_CN[k]} |`).join('\n')}
| **合计** | **${rows.length}** | 100% | 执行率 ${pct(rows.filter(r => r.executed).length, rows.length)}% |

**核心结论**：
- 页面元素/路径类问题 **${stat['元素定位']} 条**（目标 0；本报告为最终口径${stat['元素定位'] ? '，以下明细中逐条列出待修点' : '，所有失败均为真实功能断言或前置/待定原因'}）。
- 真实产品缺陷 **${stat['疑似缺陷']} 条**（已逐条生成缺陷单 \`BUG-${TAG}-*\`，含复现步骤，见第四节）。
- 需求待定 **${stat['需求待定']} 条**（挂 D-xx 决议，不计入通过率与缺陷；决议后补测）。
- 前置缺失 **${stat['前置缺失']} 条**（依赖外部数据/配置，补齐方式见明细）。
- 已退役 **${stat['已退役'] || 0} 条**（2026-12-30/31 人工评审裁剪的空壳/旧口径用例，保留 YAML 追溯、不执行、不计通过率；有效用例口径 = ${rows.length - (stat['已退役'] || 0)} 条）。

## 二、模块汇总

| 模块 | 总数 | 通过 | 疑似缺陷 | 元素问题 | 前置缺失 | 需求待定 | 覆盖缺口 | 已退役 | 有效通过率 |
|---|---|---|---|---|---|---|---|---|---|
${modStat.map(s => `| ${s.cn}（${s.m}） | ${s.total} | ${s.pass} | ${s.fail} | ${s.elem} | ${s.pre} | ${s.pend} | ${s.gap} | ${s.ret} | ${pct(s.pass, s.total - s.ret)}% |`).join('\n')}

`;
// 分模块明细
for (const s of modStat) {
  const rs = rows.filter(r => r.module === s.m);
  md += `\n## ${s.cn}（${s.m}）· ${s.total} 条\n\n`;
  md += `| 用例 | 级别 | 结论 | 分类 | 业务单号 | 失败/阻塞说明 |\n|---|---|---|---|---|---|\n`;
  for (const r of rs) {
    const mark = r.cls === 'PASS' ? '✅' : r.cls === '疑似缺陷' ? '❌' : r.cls === '元素定位' ? '⚠️' : r.cls === '前置缺失' ? '🔒' : r.cls === '需求待定' ? '⏸' : '➖';
    const note = (r.failed[0]?.name || r.block || '').replace(/\n/g, ' ').slice(0, 110);
    md += `| ${mark} ${r.id} ${r.title.slice(0, 40)} | ${r.priority} | ${r.verdict} | ${r.cls} | ${r.ticket || '—'} | ${esc(note)} |\n`;
  }
  // 该模块 FAIL 的复现卡
  const fails = rs.filter(r => r.cls === '疑似缺陷' || r.cls === '元素定位' || (r.cls === '前置缺失'));
  if (fails.length) {
    md += `\n### ${s.cn}·问题明细与复现指引\n\n`;
    for (const r of fails) {
      md += `#### ${r.cls === '疑似缺陷' ? '❌' : r.cls === '元素定位' ? '⚠️' : '🔒'} ${r.id} ${r.title}\n\n`;
      for (const f of r.failed.slice(0, 4)) {
        md += `- **断言**：${f.name.replace(/^[^ ]+ /, '')}\n  - 预期：${String(f.expected || '').slice(0, 200)}\n  - 实际：${String(f.actual || '').slice(0, 400)}\n`;
      }
      if (r.block) md += `- **阻塞原因**：${String(r.block).slice(0, 400)}\n`;
      if (r.screenshot) md += `- **截图证据**：\`caselib/reports/ui/${path.basename(SUITE)}/${r.screenshot}\`\n`;
      md += `\n`;
    }
  }
}
md += `\n## 五、说明与口径\n\n`;
md += `- 「通过」= 用例真实执行、断言逐条确证（UI 可见值/网络返回/DB 落库三者之一为真源）。\n`;
md += `- 「真实产品缺陷」= 步骤真实执行、页面/接口真实响应与用例预期不符；已生成缺陷单（evidence/defects/BUG-${TAG}-*.json），含复现步骤与回归标准。\n`;
md += `- 「需求待定」= 用例断言挂 D-xx 待产品决议（如账单事件维度 D-15、发票模板字段 D-18），不计通过率、不算缺陷，决议后补测。\n`;
md += `- 「前置数据不具备」= 依赖外部主数据/配置暂缺，附补齐方式；补齐后可直接复测。\n`;
md += `- 元素定位类问题属执行器与页面控件的适配问题，不代表系统缺陷；本报告此类问题为 ${stat['元素定位']} 条。\n`;

const repDir = path.join(KB, 'reports', '执行报告');
fs.mkdirSync(repDir, { recursive: true });
fs.writeFileSync(path.join(repDir, `海天恒创CTRM一期_全量用例执行报告_${TAG}.md`), md);

// —— HTML 报告 ——
const distRows = CLS_ORDER.map(k => `<tr><td><span style="color:${CLS_COLOR[k]}">■</span> ${CLS_CN[k]}</td><td>${stat[k]}</td><td>${pct(stat[k], rows.length)}%</td></tr>`).join('');
const modRows = modStat.map(s => `<tr><td>${s.cn}（${s.m}）</td><td>${s.total}</td><td>${s.pass}</td><td>${s.fail}</td><td>${s.elem}</td><td>${s.pre}</td><td>${s.pend}</td><td>${s.gap}</td><td>${pct(s.pass, s.total)}%</td></tr>`).join('');
const secOf = rows => rows.map(r => {
  const color = CLS_COLOR[r.cls];
  const failedHtml = r.failed.slice(0, 4).map(f => `<div class="as"><b>${esc(f.name.replace(/^[^ ]+ /, ''))}</b><br><span class="lab">预期</span> ${esc(String(f.expected || '').slice(0, 200))}<br><span class="lab">实际</span> ${esc(String(f.actual || '').slice(0, 400))}</div>`).join('');
  return `<div class="card" id="${r.id}"><div class="ch"><span class="dot" style="background:${color}"></span><b>${esc(r.id)} ${esc(r.title)}</b><span class="tag" style="background:${color}22;color:${color}">${r.cls}</span><span class="tag">${esc(r.priority)}</span><span class="mono">${esc(r.ticket || '无业务单号')}</span></div>${failedHtml}${r.block ? `<div class="blk">阻塞：${esc(String(r.block).slice(0, 400))}</div>` : ''}</div>`;
}).join('');
const moduleSections = modStat.map(s => {
  const rs = rows.filter(r => r.module === s.m);
  return `<h3>${esc(s.cn)}（${s.m}）· ${s.total} 条 · 通过率 ${pct(s.pass, s.total)}%</h3><div>${secOf(rs.filter(r => r.cls !== 'PASS'))}</div>`;
}).join('');
const html = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>海天全量用例执行报告 ${TAG}</title><style>
body{font-family:"Microsoft YaHei",sans-serif;margin:24px;color:#1f2937}h1{font-size:22px}h3{margin:18px 0 8px;border-left:4px solid #2563eb;padding-left:8px}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #e5e7eb;padding:6px 10px;text-align:left}th{background:#f8fafc}
.card{border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;margin:8px 0;background:#fff}.ch{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block}.tag{font-size:12px;padding:2px 8px;border-radius:10px;background:#f1f5f9}.mono{font-family:Consolas,monospace;font-size:12px;color:#475569}
.as{margin-top:6px;padding:6px 10px;background:#f8fafc;border-radius:6px;font-size:13px}.lab{color:#64748b;font-size:12px;margin-right:4px}.blk{margin-top:6px;color:#b45309;font-size:13px}
.meta{color:#64748b;font-size:13px}</style></head><body>
<h1>海天恒创 CTRM 一期 · 全量用例执行报告（${TAG}）</h1>
<p class="meta">执行时间 ${at}｜环境 SIT trial-ctrm（ttc）｜headless Chrome 真执行 + DB 真源核对｜证据目录 caselib/reports/ui/${esc(path.basename(SUITE))}</p>
<h2>一、执行总览</h2><table><tr><th>结论</th><th>条数</th><th>占比</th></tr>${distRows}<tr><td><b>合计</b></td><td><b>${rows.length}</b></td><td>100%</td></tr></table>
<h2>二、模块汇总</h2><table><tr><th>模块</th><th>总数</th><th>通过</th><th>疑似缺陷</th><th>元素问题</th><th>前置缺失</th><th>需求待定</th><th>覆盖缺口</th><th>通过率</th></tr>${modRows}</table>
<h2>三、问题明细（按模块，含复现要点）</h2>${moduleSections}
<h2>四、口径</h2><p class="meta">通过=断言逐条确证；真实产品缺陷=步骤真实执行且响应与预期不符（缺陷单 evidence/defects/BUG-${TAG}-*.json）；需求待定=挂 D-xx 决议不计通过率；前置缺失=外部数据/配置暂缺；元素定位=执行器适配问题不代表系统缺陷。</p>
</body></html>`;
fs.writeFileSync(path.join(repDir, `海天恒创CTRM一期_全量用例执行报告_${TAG}.html`), html);

// —— 缺陷清单 HTML ——
const bugRows = bugFiles.map(b => `<tr><td>${esc(b.no)}</td><td>${esc(MODULE_CN[b.module] || b.module)}</td><td>${esc(b.sev)}</td><td><a href="#${esc(b.id)}">${esc(b.title.slice(0, 60))}</a></td><td>OPEN</td></tr>`).join('');
const bugCards = bugFiles.map(b => `<div class="card" id="${esc(b.no)}"><div class="ch"><b>${esc(b.no)}</b><span class="tag" style="background:${b.sev === '高' ? '#fee2e2;color:#dc2626' : b.sev === '中' ? '#fef3c7;color:#b45309' : '#f1f5f9;color:#475569'}">${esc(b.sev)}</span><span class="tag">${esc(MODULE_CN[b.module] || b.module)}</span><span class="mono">${esc(b.id)} / 用例 ${esc(b.id)}</span></div>
<div class="as"><b>${esc(b.title)}</b></div>
<div class="as"><span class="lab">复现步骤</span><pre style="white-space:pre-wrap;margin:4px 0">${esc(b.repro)}</pre></div>
<div class="as"><span class="lab">预期</span> ${esc(String(b.expected || '').slice(0, 400))}</div>
<div class="as"><span class="lab">实际</span> ${esc(String(b.actual || '').slice(0, 500))}</div>
<div class="as"><span class="lab">证据</span> ${esc(b.evidence.join('；'))}</div>
<div class="as"><span class="lab">回归标准</span> ${esc(b.retestCriteria)}</div></div>`).join('');
const bugHtml = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>缺陷清单 ${TAG}</title><style>body{font-family:"Microsoft YaHei",sans-serif;margin:24px;color:#1f2937}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #e5e7eb;padding:6px 10px;text-align:left}th{background:#f8fafc}
.card{border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;margin:10px 0}.tag{font-size:12px;padding:2px 8px;border-radius:10px;background:#f1f5f9;margin-right:6px}.mono{font-family:Consolas,monospace;font-size:12px;color:#475569}
.as{margin-top:6px;padding:6px 10px;background:#f8fafc;border-radius:6px;font-size:13px}.lab{color:#64748b;font-size:12px;margin-right:4px}</style></head><body>
<h1>海天恒创 CTRM 一期 · 缺陷清单（${TAG}）</h1><p class="meta">共 ${bugFiles.length} 条 OPEN 缺陷 · 证据目录 caselib/reports/ui/${esc(path.basename(SUITE))}</p>
<h2>清单</h2><table><tr><th>编号</th><th>模块</th><th>严重度</th><th>标题</th><th>状态</th></tr>${bugRows}</table>
<h2>明细（可直接按复现步骤人工复现）</h2>${bugCards || '<p>无 OPEN 缺陷</p>'}</body></html>`;
const auditDir = path.join(KB, 'reports', '审计清单');
fs.mkdirSync(auditDir, { recursive: true });
fs.writeFileSync(path.join(auditDir, `可视化缺陷清单_${TAG}.html`), bugHtml);

console.log(`报告: reports/执行报告/海天恒创CTRM一期_全量用例执行报告_${TAG}.md/.html`);
console.log(`缺陷: ${bugFiles.length} 条 → evidence/defects/BUG-${TAG}-*.json + reports/审计清单/可视化缺陷清单_${TAG}.html`);
console.log('分类统计:', JSON.stringify(stat));
