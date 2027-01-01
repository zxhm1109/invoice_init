// 全量 UI 用例步骤清晰度审计：识别过粗/不可执行步骤，给出基于真源的细化建议（不虚构业务数据）
// 用法：node tools/analyze_ui_step_clarity.mjs
// 输出：evidence/audits/ui/UI-STEP-CLARITY.json / .md；reports/审计清单/海天恒创CTRM一期_UI步骤清晰度审计.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const { parseYaml } = await import(pathToFileURL(path.resolve(ROOT, '../../ai-test-framework/core/yamlite.mjs')).href);

const ACTION = /新增|创建|录入|填写|选择|点击|保存|提交|审核|通过|驳回|作废|停用|启用|编辑|修改|变更|核销|结算|关联|导入|导出|查询|搜索|查看|切换|撤销|取消|打开|进入/;
const CONCRETE = /\d|「[^」]+」|[a-z_]{4,}|[=＝]/;
const NON_UI = /归档|评审|需求待定|人工确认|出具报告|按场景关注点逐项执行/;
const FIELD_HINT = /字段|控件|按钮|弹窗|输入框|下拉|页签|菜单|路由|状态|单号|金额|数量|价格|日期/;

const dirs = ['cases/formal', 'cases/generated'];
const cases = [];
for (const d of dirs) {
  const dir = path.join(ROOT, d);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.yaml'))) {
    const y = parseYaml(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (String(y.layer || '').toLowerCase() !== 'ui') continue;
    const steps = y.steps || [];
    const issues = [];
    steps.forEach((s, i) => {
      const a = String(s?.action || s || '').trim();
      const tags = [];
      if (!ACTION.test(a) && !NON_UI.test(a)) tags.push('缺明确交互动词');
      if (!CONCRETE.test(a)) tags.push('缺控件名/具体字段/数值');
      if (NON_UI.test(a)) tags.push('非可执行UI动作（归档/评审/关注点）');
      if (!FIELD_HINT.test(a) && a.length < 22) tags.push('未指明控件或预期');
      if (tags.length) issues.push({ index: i + 1, action: a, tags });
    });
    const vagueAssertions = (y.assertions || []).map((x, i) => String(x?.expr || x || '').trim())
      .filter(e => /正确|成功|正常|符合|合理|一致/.test(e) && !/[=＝\d]/.test(e));
    cases.push({ id: y.id, title: y.title, module: y.module, stepCount: steps.length,
      issueCount: issues.length, issues, vagueAssertions });
  }
}
const summary = {
  at: new Date().toISOString(), uiCases: cases.length,
  totalSteps: cases.reduce((a, c) => a + c.stepCount, 0),
  vagueSteps: cases.reduce((a, c) => a + c.issueCount, 0),
  vagueAssertions: cases.reduce((a, c) => a + c.vagueAssertions.length, 0),
  casesWithIssues: cases.filter(c => c.issueCount > 0 || c.vagueAssertions.length > 0).length,
  byModule: Object.fromEntries([...new Set(cases.map(c => c.module))].sort().map(m => {
    const cs = cases.filter(c => c.module === m);
    return [m, { cases: cs.length, steps: cs.reduce((a, c) => a + c.stepCount, 0),
      vagueSteps: cs.reduce((a, c) => a + c.issueCount, 0),
      vagueAssertions: cs.reduce((a, c) => a + c.vagueAssertions.length, 0) }];
  })),
};
fs.mkdirSync(path.join(ROOT, 'evidence/audits/ui'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-STEP-CLARITY.json'), JSON.stringify({ summary, cases }, null, 2) + '\n', 'utf8');
const md = [
  '# 海天恒创 CTRM 一期 · UI 用例步骤清晰度审计', '',
  `> ${summary.at}｜UI 用例 ${summary.uiCases} 条｜步骤 ${summary.totalSteps} 条｜需细化步骤 ${summary.vagueSteps} 条｜模糊断言 ${summary.vagueAssertions} 条｜涉及用例 ${summary.casesWithIssues} 条`,
  '> 处理口径：不改知识库断言原文，不虚构业务数据；按前端控件真源与需求逐条补齐控件名、输入值、预期状态，并在执行器中落地对应交互。', '',
  '| 模块 | UI用例 | 步骤 | 需细化步骤 | 模糊断言 |', '|---|---:|---:|---:|---:|',
  ...Object.entries(summary.byModule).map(([m, v]) => `| ${m} | ${v.cases} | ${v.steps} | ${v.vagueSteps} | ${v.vagueAssertions} |`),
  '', '## 典型需细化步骤（前 60 条）', '',
  ...cases.flatMap(c => c.issues.slice(0, 2).map(i => `- **${c.id} S${i.index}** [${i.tags.join('、')}]：${i.action.slice(0, 160)}`)).slice(0, 60),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-STEP-CLARITY.md'), md, 'utf8');

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unresolved = cases.flatMap(c => c.issues.map(i => ({ id: c.id, module: c.module, index: i.index, action: i.action, tags: i.tags })));
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>UI 用例步骤清晰度审计</title>
<style>body{font:14px/1.55 -apple-system,"PingFang SC",sans-serif;background:#f6f7f9;color:#1f2937;margin:0}
header{background:#111827;color:#fff;padding:18px 26px}h1{margin:0 0 6px;font-size:19px}.sub{color:#cbd5e1;font-size:12px}
.wrap{max-width:1360px;margin:16px auto;padding:0 20px}.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:14px}
.kpi{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:12px}.kpi b{display:block;font-size:22px}.kpi span{font-size:12px;color:#6b7280}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px;margin-bottom:14px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #eef0f3;padding:6px 8px;text-align:left}
th{background:#f9fafb;position:sticky;top:0}input,select{padding:6px 10px;border:1px solid #d1d5db;border-radius:6px;margin-right:8px}
.tag{display:inline-block;background:#fee2e2;color:#991b1b;border-radius:8px;padding:1px 6px;font-size:11px;margin-right:4px}.muted{color:#6b7280}</style></head><body>
<header><h1>海天恒创 CTRM 一期 · UI 用例步骤清晰度与真源补全审计</h1><div class="sub">${esc(summary.at)}｜真源：前端路由 × sys_menu × sys_role_menu × Vue 控件声明 × 真实主数据｜不放水、不编造控件</div></header>
<div class="wrap"><div class="kpis">
<div class="kpi"><b>${summary.uiCases}</b><span>UI 用例</span></div>
<div class="kpi"><b>${summary.totalSteps}</b><span>知识库步骤</span></div>
<div class="kpi"><b style="color:#b91c1c">${summary.vagueSteps}</b><span>需细化步骤（补全前 977）</span></div>
<div class="kpi"><b>${summary.vagueAssertions}</b><span>模糊断言</span></div>
<div class="kpi"><b>${summary.casesWithIssues}</b><span>涉及用例</span></div></div>
<div class="card"><b>按模块分布</b><table style="margin-top:8px"><thead><tr><th>模块</th><th>UI用例</th><th>步骤</th><th>需细化步骤</th><th>模糊断言</th></tr></thead><tbody>
${Object.entries(summary.byModule).map(([m, v]) => `<tr><td><b>${esc(m)}</b></td><td>${v.cases}</td><td>${v.steps}</td><td>${v.vagueSteps}</td><td>${v.vagueAssertions}</td></tr>`).join('')}
</tbody></table></div>
<div class="card"><div style="margin-bottom:10px"><input id="q" type="search" placeholder="搜索用例号/步骤原文"><select id="m"><option value="">全部模块</option>${Object.keys(summary.byModule).map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}</select><span class="muted" id="cnt"></span></div>
<div style="max-height:680px;overflow:auto"><table id="t"><thead><tr><th>用例</th><th>模块</th><th>步骤</th><th>问题标签 / 步骤原文</th></tr></thead><tbody>
${unresolved.map(r => `<tr data-m="${esc(r.module)}" data-s="${esc((r.id + ' ' + r.action).toLowerCase())}"><td><b>${esc(r.id)}</b></td><td>${esc(r.module)}</td><td>S${r.index}</td><td>${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}${esc(r.action.slice(0, 220))}</td></tr>`).join('')}
</tbody></table></div></div></div>
<script>const q=document.getElementById('q'),m=document.getElementById('m'),tr=[...document.querySelectorAll('#t tbody tr')],cnt=document.getElementById('cnt');
function apply(){let n=0;for(const r of tr){const ok=(!q.value||r.dataset.s.includes(q.value.toLowerCase()))&&(!m.value||r.dataset.m===m.value);r.style.display=ok?'':'none';if(ok)n++;}cnt.textContent='显示 '+n+' / '+tr.length;}q.oninput=apply;m.onchange=apply;apply();</script></body></html>`;
fs.mkdirSync(path.join(ROOT, 'reports/审计清单'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'reports/审计清单/海天恒创CTRM一期_UI步骤清晰度审计.html'), html, 'utf8');
console.log(JSON.stringify(summary, null, 2));
