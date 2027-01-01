// 本地审核服务：人工签名的唯一入口（审批收口）
// 依据：OWASP Agentic AI Top 10「过度代理」——AI 不得代签，签名必须由人在审核页点击触发。
// 机制：
//   1. 终端 approve/reject 子命令已移除；签名只能通过本服务的确认按钮完成。
//   2. 每次渲染审核页签发一次性点击票据（单次有效、绑定轮次+闸门），重复点击/重放拒绝。
//   3. 确认请求必须携带浏览器的 Sec-Fetch-Site: same-origin 头（页面内表单/链接必然携带；
//      终端脚本默认不带）——阻断脚本化一键代签，让任何越权签名变成需要刻意伪造的动作。
//   4. 全部审批请求（成功或被拒）写入 <root>/audit-serve.log，可审计、可追溯。
// 残余边界（如实声明）：在 AI 拥有完整终端权限的环境里，刻意伪造浏览器头仍可能绕过第 3 条；
// 该防线的目标是「防误签、防脚本代签、强制留痕」，密码学级身份隔离依赖平台侧沙箱。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState, approve, reject } from './state.mjs';
import { selfReviewStatus } from './review.mjs';
import { campaignDir, readJson } from './fsutil.mjs';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtRate = v => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(1)}%`);
// readJson 直接复用 fsutil（S7：解析失败带文件上下文；serve 另有全局异常边界兜底）

function listCampaigns(root) {
  const dir = path.join(root, 'campaigns');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(n => fs.existsSync(path.join(dir, n, 'state.json')))
    .map(n => {
      const cdir = path.join(dir, n);
      const s = readJson(path.join(cdir, 'state.json'), {});
      const info = { id: n, stage: s.stage || '?', title: s.title || '', v: s.contractVersion || 1,
        reworkFrom: s.rework_from || '', updatedAt: s.updatedAt || s.transitions?.at(-1)?.at || '' };
      // 工作台轻量摘要：用例数 / 执行汇总 / 报告结论（缺失不伪造，留空）
      const cd = path.join(cdir, '1-plan/cases');
      if (fs.existsSync(cd)) info.caseCount = fs.readdirSync(cd).filter(f => f.endsWith('.json')).length;
      const exec = readJson(path.join(cdir, '2-execute/result.json'), null);
      if (exec?.summary) info.exec = exec.summary;
      const rep = readJson(path.join(cdir, '3-report/result.json'), null);
      if (rep) { info.conclusion = rep.conclusion || ''; info.metrics = rep.metrics || null; }
      return info;
    });
}

// 工作台流水线：契约阶段 → 可视化步骤（v2 主线 + v1 兼容态 + REWORK 退回态）
const PIPELINE = [
  { key: 'analysis', label: '需求分析' },
  { key: 'cases', label: '用例评审' },
  { key: 'execute', label: '受控执行' },
  { key: 'report', label: '报告评审' },
  { key: 'archive', label: '归档' },
];

function pipelineOf(s) {
  const stage = s.stage || '?';
  const reworkGate = stage === 'REWORK' ? (s.rework_from || '') : '';
  const idx = {
    'WAIT_ANALYSIS_REVIEW': 0, 'WAIT_CASE_REVIEW': 1, 'READY': 2, 'EXECUTING': 2,
    'WAIT_REPORT_REVIEW': 3,
    'REWORK': reworkGate === 'analysis' ? 0 : reworkGate === 'cases' ? 1 : reworkGate === 'report' ? 3 : 2,
    'ARCHIVED': 5,
  }[stage] ?? 2;
  const waiting = ['WAIT_ANALYSIS_REVIEW', 'WAIT_CASE_REVIEW', 'WAIT_REPORT_REVIEW'].includes(stage) || Boolean(reworkGate);
  return PIPELINE.map((st, i) => ({
    ...st,
    status: i < idx || stage === 'ARCHIVED' ? 'done'
      : i === idx ? (waiting && stage !== 'EXECUTING' ? 'wait' : 'active')
      : 'pending',
  }));
}

function pipelineHtml(steps) {
  // 步进器：编号圆点 + 连接线；完成绿点打勾、进行中蓝环、等待琥珀呼吸灯
  return `<div class="pipe">${steps.map((st, i) =>
    `<span class="pstep ${st.status}"><i class="dot">${st.status === 'done' ? '✓' : i + 1}</i><span>${esc(st.label)}</span></span>`
  ).join('')}</div>`;
}

// 用例详情卡：结构化渲染（元信息芯片/步骤链/断言编号列表），替代 JSON dump——
// 断言是评审的核心内容，必须逐条可读；第一条默认展开，其余点开，配合总览表筛选。
function caseDetailHtml(c, i) {
  const meta = [
    c.moduleId ? `模块 ${esc(c.moduleId)}` : '',
    c.layer ? `层 ${esc(c.layer)}` : '',
    c.priority ? `<span class="pri ${esc(c.priority)}">${esc(c.priority)}</span>` : '',
    c.core ? '核心' : '', c.smoke ? '冒烟' : '',
    `oracle=${esc(c.oracle || '-')}`,
    c.reused ? '<span class="ok">复用基线</span>' : '',
    c.dependsOn.length ? `依赖 ${esc(c.dependsOn.join('、'))}` : '',
  ].filter(Boolean).map(x => `<span>${x}</span>`).join('');
  const steps = c.use.length
    ? `<ul class="steps">${c.use.map(u => {
        const code = u && typeof u === 'object' ? u.use : u;
        const args = u && typeof u === 'object' && u.args && Object.keys(u.args).length
          ? `<span class="args">参数 ${esc(JSON.stringify(u.args))}</span>` : '';
        return `<li><code class="step-code">${esc(String(code ?? JSON.stringify(u)))}</code>${args}</li>`;
      }).join('')}</ul>`
    : '<p class="muted">（无——执行引擎只认 use，零步骤将判 INCOMPLETE）</p>';
  const asserts = c.assertions.length
    ? `<ol class="assert-list">${c.assertions.map(a => {
        const kind = a && typeof a === 'object' && a.kind ? `<span class="badge">${esc(a.kind)}</span> ` : '';
        const text = typeof a === 'string' ? a : (a && a.expr) ? a.expr : JSON.stringify(a);
        return `<li>${kind}${esc(text)}</li>`;
      }).join('')}</ol>`
    : '<p class="muted">（无断言）</p>';
  return `<details id="tc-${esc(c.id)}"${i === 0 ? ' open' : ''}>
    <summary><span class="pri ${esc(c.priority)}">${esc(c.priority)}</span> ${esc(c.id)} · ${esc(c.title)} <span class="muted">（${c.assertions.length} 条断言）</span></summary>
    <div class="meta-chips">${meta}</div>
    <h3>步骤链（use）</h3>${steps}
    ${c.args ? `<h3>用例级参数</h3><pre>${esc(JSON.stringify(c.args, null, 1))}</pre>` : ''}
    <h3>断言（逐条评审重点）</h3>${asserts}
    ${c.expect ? `<h3>预期判定（断言性质说明，不参与改判）</h3><pre>${esc(JSON.stringify(c.expect))}</pre>` : ''}
    ${c.oracleRef ? `<p class="muted" style="margin:10px 0 0">依据溯源：${esc(c.oracleRef)}</p>` : ''}
  </details>`;
}

function caseSummary(dir) {
  const d = path.join(dir, '1-plan/cases');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f.endsWith('.json')).sort().map(f => {
    const c = readJson(path.join(d, f), {});
    return {
      id: c.id || path.basename(f, '.json'), title: c.title || '', status: c.status || '',
      priority: c.priority || '', oracle: c.oracle || '', layer: c.layer || '', moduleId: c.module_id || '',
      core: Boolean(c.core), smoke: Boolean(c.smoke), reused: c.reused === true,
      dependsOn: Array.isArray(c.dependsOn) ? c.dependsOn : [], oracleRef: c.oracleRef || '',
      // S2：决策视图需要全文——步骤链、断言、参数直接在审核页可见，不必翻目录
      use: Array.isArray(c.use) ? c.use : [], assertions: Array.isArray(c.assertions) ? c.assertions : [],
      args: c.args || null, expect: c.expect || null,
    };
  });
}

// S2：L1 独立评审发现（五要素）——决策者不必另开会话，页面上直接看评审结论
function l1Findings(dir, gate) {
  const rec = readJson(path.join(dir, gate === 'cases' ? '1-plan/self-review.json' : '3-report/self-review.json'), null);
  if (!rec || !Array.isArray(rec.findings)) return null;
  return { round: rec.round, reviewer: rec.reviewer, conclusion: rec.conclusion, findings: rec.findings, mustFix: rec.must_fix_count ?? 0 };
}

// S2：报告决策视图数据——结论、汇总、逐用例判定与证据索引、缺陷清单
function reportDecision(dir) {
  const rep = readJson(path.join(dir, '3-report/result.json'), null);
  if (!rep) return null;
  const exec = readJson(path.join(dir, '2-execute/result.json'), { cases: [] });
  // 证据明细逐条读出（ticket/截图/SHA256/步骤留痕）——决策者在本页即可核对证据，不必翻目录
  const evidence = (exec.cases || []).map(c => {
    const ev = c.evidence ? readJson(path.join(dir, c.evidence), null) : null;
    return {
      id: c.id, verdict: c.verdict || '',
      ticket: ev?.ticket || null, screenshot: ev?.screenshot || null,
      sha256: ev?.screenshot_sha256 || null,
      steps: Array.isArray(ev?.steps) ? ev.steps : [],
    };
  });
  // 报告全文内嵌——报告闸门裁决依据就是这份报告，必须本页可见
  let reportMd = null;
  try { reportMd = fs.readFileSync(path.join(dir, '3-report/测试报告.md'), 'utf8'); } catch { /* 无报告全文则降级为索引 */ }
  return { rep, cases: exec.cases || [], evidence, reportMd };
}

// 设计系统 v3：工作台是用户端产品面。
// 视觉语言：白底毛玻璃顶栏 + 渐变 logo 方块 + 靛蓝主色 + 四色语义（通过/等待/危险/主色），
// 阶段与判定全部徽标化（中文阶段名），统计数字卡、CTA 按钮、空状态、页脚齐全；
// 全部防线文案锚点与结构类名保持不变（测试钉死：待人工裁决/评审意见待采纳/决策依据 等）。
const STYLE = `:root{
--bg:#f6f7fa;--bg2:#eef0f5;--card:#fff;--bd:#e6e8ef;--bd2:#d5d9e3;
--fg:#181c28;--mut:#697082;--acc:#4f46e5;--acc-d:#4338ca;--acc-bg:#eef0fe;
--ok:#158a46;--ok-bg:#e7f6ec;--wait:#b45309;--wait-bg:#fdf3e2;--bad:#d43b30;--bad-bg:#fdeaea;
--shadow:0 1px 2px rgba(24,28,40,.04),0 3px 12px rgba(24,28,40,.05);
--shadow-h:0 2px 6px rgba(24,28,40,.07),0 10px 24px rgba(24,28,40,.09)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}
/* 顶栏：白底毛玻璃 + 渐变 logo 方块，品牌名即返回首页链接 */
.topbar{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.94);backdrop-filter:blur(10px);border-bottom:1px solid var(--bd)}
.tbar{max-width:1140px;margin:0 auto;padding:11px 24px;display:flex;align-items:center;gap:12px}
.tlogo{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,#4f46e5,#7c5cf0);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;letter-spacing:.5px;flex:0 0 auto;box-shadow:0 2px 6px rgba(79,70,229,.35)}
.tbrand{font-weight:700;font-size:15px;white-space:nowrap;color:var(--fg);display:inline-flex;align-items:center;gap:10px}
.tbrand:hover{color:var(--acc)}
.tsub{flex:1;color:var(--mut);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.troot{display:inline-flex;align-items:center;gap:6px;background:var(--bg2);border-radius:999px;padding:4px 13px;font-size:12.5px;color:var(--mut);white-space:nowrap}
.troot b{color:var(--acc);font-weight:600}
.wrap{max-width:1140px;margin:0 auto;padding:10px 24px 60px}
.back{display:inline-flex;align-items:center;gap:5px;color:var(--mut);font-size:13px;margin-top:18px;transition:color .15s}
.back:hover{color:var(--acc)}
h1{font-size:23px;margin:8px 0 4px;letter-spacing:-.2px}
.sub{color:var(--mut);font-size:13.5px;margin-bottom:18px;display:flex;gap:14px;flex-wrap:wrap;align-items:center}
.meta{color:var(--mut);font-size:13px;margin-bottom:20px}
h2{font-size:15px;margin:0 0 14px;padding-bottom:10px;border-bottom:1px solid var(--bd);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
h2 .cnt{font-size:12px;color:var(--mut);font-weight:500;background:var(--bg2);border-radius:999px;padding:1px 10px}
h3{font-size:13.5px;margin:16px 0 8px}
.card{background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:20px 22px;margin-bottom:16px;box-shadow:var(--shadow)}
.card.camp{padding:16px 20px;margin-bottom:12px}
.card.camp:hover{box-shadow:var(--shadow-h);transform:translateY(-1px);border-color:var(--bd2)}
.card.gate{border:1px solid #ecd9b8;border-left:4px solid var(--wait);background:linear-gradient(180deg,#fffdf6,#fff)}
.ok{color:var(--ok);font-weight:600}.wait{color:var(--wait);font-weight:600}.bad{color:var(--bad);font-weight:600}
.muted{color:var(--mut)}
a{color:var(--acc);text-decoration:none;transition:color .15s}
a:hover{color:var(--acc-d)}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:8px 12px;text-align:left;border-bottom:1px solid var(--bd)}
th{background:var(--bg2);color:var(--mut);font-weight:600;font-size:12px;letter-spacing:.4px}
tr:hover td{background:#f8f9fd}
tr:last-child td{border-bottom:0}
button{background:var(--acc);color:#fff;border:0;border-radius:9px;padding:9px 22px;font-size:14px;font-weight:500;cursor:pointer;transition:background .15s,transform .06s,box-shadow .15s;box-shadow:0 1px 3px rgba(79,70,229,.3)}
button:hover{background:var(--acc-d)}
button:active{transform:translateY(1px)}
button.danger{background:var(--bad);box-shadow:0 1px 3px rgba(212,59,48,.3)}
button.danger:hover{background:#b53228}
button.ghost{background:var(--bg2);color:var(--fg);box-shadow:none}
button.ghost:hover{background:var(--bd2)}
input,textarea{border:1px solid var(--bd2);border-radius:9px;padding:9px 13px;font-size:14px;font-family:inherit;width:220px;background:#fff;transition:border-color .15s,box-shadow .15s}
textarea{width:100%;resize:vertical;line-height:1.6}
input:focus,textarea:focus{outline:0;border-color:var(--acc);box-shadow:0 0 0 3px var(--acc-bg)}
label{color:var(--mut);font-size:13px}
.field{margin-bottom:16px}
.field>label{display:block;font-weight:600;color:var(--fg);font-size:13.5px;margin-bottom:6px}
.field>label i{font-style:normal;font-weight:400;color:var(--mut);font-size:12px;margin-left:8px}
.field>input,.field>textarea{width:100%}
.hint{color:var(--mut);font-size:12.5px;margin-top:8px;line-height:1.7}
code{background:var(--bg2);padding:2px 7px;border-radius:5px;font-size:12.5px;color:#3a4160}
pre{background:var(--bg2);border:1px solid var(--bd);padding:12px 14px;border-radius:10px;overflow:auto;font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
/* 键盘可达性：所有可交互元素必须有清晰焦点指示，无键盘死角 */
button:focus-visible,input:focus-visible,a:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
form.inline{display:inline-block;margin-right:8px}
details{margin:8px 0;border:1px solid var(--bd);border-radius:10px;background:#fbfcfe;overflow:hidden}
details[open]{background:#fff}
summary{cursor:pointer;font-weight:600;padding:11px 14px;user-select:none;list-style:none;display:flex;align-items:center;gap:8px}
summary::-webkit-details-marker{display:none}
summary::before{content:'▸';color:var(--mut);transition:transform .15s;font-style:normal}
details[open]>summary::before{transform:rotate(90deg)}
details>*:not(summary){padding-left:14px;padding-right:14px}
details>*:last-child{padding-bottom:12px}
/* 统计卡：数字仪表盘 */
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:16px 0 20px}
.stat{background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:15px 18px;box-shadow:var(--shadow)}
.stat b{display:block;font-size:29px;line-height:1.25;font-variant-numeric:tabular-nums}
.stat span{font-size:12.5px;color:var(--mut)}
.stat.warn b{color:var(--wait)}.stat.acc b{color:var(--acc)}.stat.ok b{color:var(--ok)}
/* 阶段徽章：中文阶段名 */
.stage{display:inline-flex;align-items:center;padding:3px 13px;border-radius:999px;font-size:12.5px;font-weight:600;white-space:nowrap}
.stage.wait{background:var(--wait-bg);color:var(--wait)}
.stage.active{background:var(--acc-bg);color:var(--acc)}
.stage.ok{background:var(--ok-bg);color:var(--ok)}
.stage.bad{background:var(--bad-bg);color:var(--bad)}
/* 判定徽标（PASS/FAIL/DEFECT…） */
.vd{display:inline-flex;padding:1px 11px;border-radius:999px;font-size:12px;font-weight:700;background:var(--bg2);color:var(--mut);white-space:nowrap}
.vd.ok{background:var(--ok-bg);color:var(--ok)}
.vd.bad{background:var(--bad-bg);color:var(--bad)}
.vd.wait{background:var(--wait-bg);color:var(--wait)}
/* 流水线：编号圆点 + 连接线；等待态呼吸灯 */
.pipe{display:flex;align-items:center;flex-wrap:wrap;margin:4px 0}
.pstep{display:inline-flex;align-items:center;gap:7px;font-size:13px;color:var(--mut);position:relative;padding:4px 24px 4px 0;white-space:nowrap}
.pstep:not(:last-child)::after{content:'';position:absolute;top:50%;margin-top:-1px;right:7px;width:10px;height:2px;background:var(--bd2);border-radius:1px}
.dot{width:22px;height:22px;border-radius:50%;background:#e9ecf4;color:var(--mut);display:inline-flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:700;font-style:normal;flex:0 0 auto}
.pstep.done{color:var(--fg)}.pstep.done .dot{background:var(--ok);color:#fff}
.pstep.active{color:var(--acc);font-weight:600}.pstep.active .dot{background:var(--acc);color:#fff;box-shadow:0 0 0 4px var(--acc-bg)}
.pstep.wait{color:var(--wait);font-weight:600}.pstep.wait .dot{background:var(--wait);color:#fff;animation:pulse 2.2s ease-in-out infinite}
@keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(180,83,9,.28)}50%{box-shadow:0 0 0 7px rgba(180,83,9,0)}}
.badge{display:inline-flex;align-items:center;padding:2.5px 12px;border-radius:999px;font-size:12px;background:var(--bg2);color:var(--mut);font-weight:500;white-space:nowrap}
.badge.wait{background:var(--wait-bg);color:var(--wait);font-weight:600}
.badge.ok{background:var(--ok-bg);color:var(--ok);font-weight:600}
.camp-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.camp-head a{font-size:15px;font-weight:700}
.chips{display:flex;gap:8px;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;padding:5px 16px;border-radius:999px;background:var(--bg2);color:var(--mut);font-size:13px;transition:background .15s,color .15s}
a.chip:hover{background:var(--acc-bg);color:var(--acc)}
.chip.cur{background:var(--acc);color:#fff;font-weight:600}
/* 首页评审区 CTA 按钮 */
.cta{display:inline-flex;align-items:center;gap:7px;background:var(--wait);color:#fff;padding:8px 20px;border-radius:9px;font-weight:600;font-size:13.5px;box-shadow:0 1px 3px rgba(180,83,9,.3);transition:background .15s,transform .06s}
.cta:hover{background:#96450a;color:#fff}
.cta:active{transform:translateY(1px)}
/* 空状态 */
.empty{text-align:center;padding:36px 16px;color:var(--mut)}
.empty b{display:block;font-size:15px;color:var(--fg);margin-bottom:6px;font-weight:600}
/* 用例评审分层视图：筛选条 / 优先级徽标 / 结构化详情 */
.filter-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0 14px}
.filter-bar input{width:320px}
.filter-bar button{background:var(--bg2);color:var(--mut);box-shadow:none;padding:4px 15px;font-size:12.5px;font-weight:600}
.filter-bar button:hover{background:var(--bd2);color:var(--fg)}
.filter-bar button.on{background:var(--acc);color:#fff}
#tc-count{font-size:12.5px}
.pri{display:inline-block;padding:1px 10px;border-radius:999px;font-size:12px;font-weight:600;background:var(--bg2);color:var(--mut)}
.pri.P0{background:var(--bad-bg);color:var(--bad)}
.pri.P1{background:var(--wait-bg);color:var(--wait)}
.pri.P2{background:var(--acc-bg);color:var(--acc)}
.pri.P3{background:var(--bg2);color:var(--mut)}
.meta-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 4px;align-items:center}
.meta-chips span{background:var(--bg2);border-radius:6px;padding:2px 10px;font-size:12px;color:var(--mut)}
ul.steps{margin:6px 0;padding-left:0;list-style:none}
ul.steps li{padding:5px 0;display:flex;gap:10px;flex-wrap:wrap;align-items:center;border-bottom:1px dashed var(--bd)}
ul.steps li:last-child{border-bottom:0}
.step-code{font-weight:600}
.args{color:var(--mut);font-size:12px}
ol.assert-list{margin:8px 0 0;padding-left:0;list-style:none;counter-reset:as}
ol.assert-list li{counter-increment:as;padding:8px 12px;border-left:3px solid var(--acc-bg);background:#fafbff;margin:7px 0;border-radius:0 8px 8px 0;line-height:1.7}
ol.assert-list li::before{content:counter(as);display:inline-block;min-width:20px;height:20px;border-radius:50%;background:var(--acc-bg);color:var(--acc);font-size:12px;font-weight:700;text-align:center;line-height:20px;margin-right:9px}
.foot{color:var(--mut);font-size:12px;text-align:center;margin-top:34px;padding-bottom:10px}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media (max-width:640px){.wrap{padding:10px 14px 50px}.tbar{padding:9px 14px}.tsub{display:none}}`;

// 阶段中文映射 + 徽章渲染（REWORK 徽章附退回来源）
const STAGE_ZH = {
  WAIT_ANALYSIS_REVIEW: ['需求分析评审', 'wait'],
  WAIT_CASE_REVIEW: ['用例评审', 'wait'],
  READY: ['已放行 · 待执行', 'active'],
  EXECUTING: ['受控执行中', 'active'],
  WAIT_REPORT_REVIEW: ['报告评审', 'wait'],
  REWORK: ['退回修订中', 'bad'],
  ARCHIVED: ['已闭环归档', 'ok'],
};
const REWORK_FROM_ZH = { analysis: '需求分析', cases: '用例', report: '报告' };
const stageBadge = (stage, reworkFrom = '') => {
  const [zh, cls] = STAGE_ZH[stage] || [stage, ''];
  const suffix = stage === 'REWORK' && REWORK_FROM_ZH[reworkFrom] ? ` · ${REWORK_FROM_ZH[reworkFrom]}` : '';
  return `<span class="stage ${cls}">${esc(zh + suffix)}</span>`;
};
// 判定徽标：执行判定 / 汇总统计通用
const VERDICT_CLS = { PASS: 'ok', FAIL: 'bad', DEFECT: 'wait', SKIP: '', BLOCKED: 'bad', UNVERIFIED: 'wait', INCOMPLETE: 'bad' };
const vd = v => `<span class="vd ${VERDICT_CLS[String(v || '').toUpperCase()] || ''}">${esc(v || '—')}</span>`;
const vdRow = s0 => [['PASS', 'ok'], ['FAIL', 'bad'], ['DEFECT', 'wait'], ['SKIP', ''], ['BLOCKED', 'bad'], ['UNVERIFIED', 'wait'], ['INCOMPLETE', 'bad']]
  .filter(([k]) => s0?.[k] != null).map(([k, c]) => `<span class="vd ${c}">${k} ${s0[k] || 0}</span>`).join(' ');

const page = (title, body, dataStage, rootName = '') => {
  const brandHref = rootName ? `/?root=${encodeURIComponent(rootName)}` : '/';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body${dataStage ? ` data-stage="${esc(dataStage)}"` : ''}>
<header class="topbar"><div class="tbar"><a class="tbrand" href="${brandHref}"><span class="tlogo">AT</span>AITF 测试工作台</a><span class="tsub">${esc(title)}</span>${rootName ? `<a class="troot" href="${brandHref}">知识库 <b>${esc(rootName)}</b></a>` : ''}</div></header>
<div class="wrap">${body}</div>
<div class="foot">AITF 测试工作台 · 本机服务渲染 · 审批由人工闸门收口，AI 不代签</div>
<script>(function(){
  document.querySelectorAll('form').forEach(function(f){
    if(f.dataset.confirmBound)return;f.dataset.confirmBound='1';
    if(f.querySelector('button.danger'))f.addEventListener('submit',function(e){
      if(!confirm('确认提交？退回将打断当前流程进入修订态（修订后可重审）。'))e.preventDefault();
    });
  });
})();</script>
</body></html>`;
};


// 一次性点击票据：绑定 轮次+闸门+动作，单次消费
// S4：同轮次同闸门同动作再次取票即吊销旧票（重放旧链接必 409）；
//     审批成功后吊销该轮次全部余票（状态已变，旧票决策上下文失效）。
export function newTicket(store, { id, root = '', stage, action }) {
  for (const [k, v] of store) if (v.id === id && v.stage === stage && v.action === action) store.delete(k);
  const t = crypto.randomBytes(16).toString('hex');
  store.set(t, { id, root, stage, action, at: Date.now() });
  // 票据 30 分钟过期，防堆积
  for (const [k, v] of store) if (Date.now() - v.at > 30 * 60 * 1000) store.delete(k);
  return t;
}

// S4：吊销某轮次的全部票据（审批成功/退回后调用——轮次状态已变，余票一律作废）
export function revokeTickets(store, id) {
  for (const [k, v] of store) if (v.id === id) store.delete(k);
}

function isBrowserClick(req) {
  // 浏览器从本站页面发起的导航必然携带 Sec-Fetch-Site: same-origin
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  return site === 'same-origin' && ['document', 'iframe'].includes(dest);
}

export function startServe({ root, extraRoots = [], port = 0, host = '127.0.0.1' } = {}) {
  const tickets = new Map();
  const ROOT_ABS = path.resolve(root);
  // 知识库（项目根）注册表：默认根 + 额外根（CLI serve --root=A --root=B）+ 持久化注册文件。
  // 切换知识库 = URL ?root=<名>；名字必须在注册表内，杜绝任意路径注入。
  const roots = new Map();
  const nameOf = p => path.basename(path.resolve(p)) || '默认';
  const regFile = path.join(ROOT_ABS, '.aitf-roots.json');
  roots.set(nameOf(ROOT_ABS), ROOT_ABS);
  for (const r of extraRoots) {
    const ap = path.resolve(String(r));
    if (ap !== ROOT_ABS && fs.existsSync(ap)) roots.set(nameOf(ap), ap);
  }
  try {
    for (const it of (readJson(regFile, { roots: [] }).roots || [])) {
      if (it?.name && it.path && !roots.has(it.name) && fs.existsSync(it.path)) roots.set(it.name, path.resolve(it.path));
    }
  } catch { /* 注册文件损坏按空处理 */ }
  const persistRoots = () => {
    try { fs.writeFileSync(regFile, JSON.stringify({ roots: [...roots.entries()].map(([name, p]) => ({ name, path: p })) }, null, 2) + '\n', 'utf8'); } catch { /* 持久化失败不阻断服务 */ }
  };
  persistRoots();
  // 工作台动作执行器：页面按钮 → 本机 CLI 子进程（与终端完全同一套受控逻辑，零旁路）。
  // 执行者=本地服务进程，点击者=人；审批裁决（approve/reject）不在此列，仍走人工闸门。
  const CLI = fileURLToPath(new URL('../bin/aitf.mjs', import.meta.url));
  const runCli = (args, timeoutMs = 120000) => new Promise(resolve => {
    let out = '', err = '';
    const child = spawn(process.execPath, [CLI, ...args], { cwd: path.dirname(CLI) });
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已退出 */ } err += '\n[workbench] 动作超时被终止'; }, timeoutMs);
    child.stdout.on('data', d => { out += d; if (out.length > 512 * 1024) out = out.slice(0, 512 * 1024) + '\n…[截断]'; });
    child.stderr.on('data', d => { err += d; if (err.length > 128 * 1024) err = err.slice(0, 128 * 1024) + '\n…[截断]'; });
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: `${err}\n${e.message || e}` }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, out, err }); });
  });
  // 慢动作（受控执行/续跑）后台跑：立即返回，页面轮询阶段号自动跟进。
  // busy 以「知识库名/轮次ID」为键——多知识库下同名轮次互不误伤。
  const busy = new Map(); // "root/id" -> { action, at }
  const busyKey = (rname, id) => `${rname}/${id}`;
  const runCliBg = (bkey, logDir, label, args) => {
    busy.set(bkey, { action: label, at: new Date().toISOString() });
    const logFile = path.join(logDir, 'workbench-actions.log');
    const append = d => { try { fs.appendFileSync(logFile, d, 'utf8'); } catch { /* 日志失败不阻断 */ } };
    append(`\n=== ${label} @ ${new Date().toISOString()} ===\n`);
    const child = spawn(process.execPath, [CLI, ...args], { cwd: path.dirname(CLI) });
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('close', code => { append(`\n=== exit ${code} ===\n`); busy.delete(bkey); });
    child.on('error', e => { append(`\n=== spawn error: ${e.message || e} ===\n`); busy.delete(bkey); });
  };
  // S4：审计日志轮转——超过 1MB 归档为 .1（保留一代），长跑不无限增长
  const auditFile = path.join(root, 'audit-serve.log');
  const audit = (entry) => {
    try {
      if (fs.existsSync(auditFile) && fs.statSync(auditFile).size > 1024 * 1024) {
        fs.renameSync(auditFile, `${auditFile}.1`);
      }
      fs.appendFileSync(auditFile, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8');
    } catch { /* 日志失败不阻断审批 */ }
  };

  // B1：请求体读取带上限（16KB），超限 413；审批意见走 POST body，不进 URL/历史/日志。
  // 溢出时不立刻销毁连接（客户端会收不到响应），改为丢弃剩余数据、读完 body 再拒绝。
  const readBody = req => new Promise((resolve, reject) => {
    let size = 0;
    let overflow = false;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 16384) overflow = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      if (overflow) reject(Object.assign(new Error('请求体超过 16KB 上限'), { code: 413 }));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });

  const server = http.createServer(async (req, res) => {
    // B1：统一响应头（防缓存审批页）+ 全局异常边界——任何未捕获错误返回 500，
    // 服务绝不因单个畸形请求崩溃（审批入口崩溃 = 人工闸门不可用）。
    const send = (code, html) => {
      res.writeHead(code, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(html);
    };
    // 工作台轮询端点用：轻量 JSON（只暴露阶段，无敏感内容）
    const sendJson = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    try {
      const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const p = u.pathname;
      const ua = String(req.headers['user-agent'] || '-');

      // 知识库解析：?root=<名> 必须命中注册表，否则 400（防任意路径注入）。
      // rp 是贯穿全页的根参数后缀，保证切换后所有链接/表单不跳回默认库。
      const qRoot = u.searchParams.get('root') || '';
      let rname = nameOf(ROOT_ABS), R = ROOT_ABS;
      if (qRoot) {
        if (!roots.has(qRoot)) {
          audit({ ip: req.socket.remoteAddress, ua, ok: false, code: 'UNKNOWN_ROOT', root: qRoot });
          return send(400, page('拒绝', '<h1>✗ 未知知识库</h1><div class="card">该名称未注册。请从工作台首页切换或先添加。</div><p><a href="/">← 返回工作台</a></p>'));
        }
        rname = qRoot; R = roots.get(qRoot);
      }
      const rp = qRoot ? `?root=${encodeURIComponent(rname)}` : '';

      if (p === '/' || p === '') {
        const WAITING = ['WAIT_ANALYSIS_REVIEW', 'WAIT_CASE_REVIEW', 'WAIT_REPORT_REVIEW', 'REWORK'];
        const camps = listCampaigns(R)
          .map(c => ({ ...c, waiting: WAITING.includes(c.stage) }))
          .sort((a, b) => (b.waiting ? 1 : 0) - (a.waiting ? 1 : 0) || String(a.id).localeCompare(String(b.id)));
        const active = camps.filter(c => c.stage !== 'ARCHIVED');
        const archived = camps.filter(c => c.stage === 'ARCHIVED');
        const card = c => {
          const url = `/campaign/${encodeURIComponent(c.id)}${rp}`;
          const badge = c.waiting ? '<span class="badge wait">待人工裁决</span>'
            : c.stage === 'ARCHIVED' ? '<span class="badge ok">已闭环</span>' : stageBadge(c.stage);
          const summary = [
            c.caseCount != null ? `用例 ${c.caseCount} 条` : '',
            c.exec ? `执行 PASS ${c.exec.PASS || 0} · FAIL ${c.exec.FAIL || 0} · DEFECT ${c.exec.DEFECT || 0}` : '',
            c.conclusion ? `结论：${c.conclusion}` : '',
            c.metrics ? `通过率 ${esc(fmtRate(c.metrics.passRate))}` : '',
            c.updatedAt ? `最近活动 ${esc(String(c.updatedAt).slice(0, 19).replace('T', ' '))}` : '',
          ].filter(Boolean).join(' · ');
          const goLabel = c.waiting ? '去评审' : c.stage === 'ARCHIVED' ? '查看报告' : '查看详情';
          return `<div class="card camp">
            <div class="camp-head"><a href="${url}"><b>${esc(c.id)}</b></a> <span>${esc(c.title)}</span> ${badge} <span class="muted">契约 v${c.v}</span></div>
            ${pipelineHtml(pipelineOf(c))}
            ${summary ? `<p class="muted" style="margin:6px 0 0">${summary}</p>` : ''}
            <p style="margin:12px 0 0"><a class="${c.waiting ? 'cta' : ''}" href="${url}">${goLabel} →</a></p>
          </div>`;
        };
        const waitCount = active.filter(c => c.waiting).length;
        const runningCount = active.length - waitCount;
        const addRootForm = `<form method="post" action="/roots/add${rp}" style="margin-top:10px">
              <input type="hidden" name="ticket" value="${newTicket(tickets, { id: '*', stage: 'roots', action: 'run:roots-add', root: rname })}">
              <input name="name" placeholder="名称（可空，默认取目录名）" style="width:220px">
              <input name="path" required placeholder="F:\\path\\to\\project-root" style="width:420px">
              <button type="submit" class="ghost" style="padding:8px 18px">添加</button>
            </form><p class="hint">该目录需为 AITF 项目根（含 framework.config.json 或 campaigns/）；添加后自动持久化到 <code>.aitf-roots.json</code>。</p>`;
        // 统计仪表盘 + 待裁决突出区 + 进行中 + 新建 + 历史五段式
        const waitingCards = camps.filter(c => c.waiting).map(card).join('');
        const tStart = newTicket(tickets, { id: '*', stage: 'start', action: 'run:start', root: rname });
        return send(200, page('AITF 测试工作台 · 测试任务', `
          <h1>测试任务</h1>
          <div class="sub"><span>从需求分析到报告归档，全部评审与推进都在页面上完成。</span><a href="/${rp}">↻ 刷新</a></div>
          <div class="stats">
            <div class="stat${waitCount ? ' warn' : ''}"><b>${waitCount}</b><span>待你评审${waitCount ? ' · 优先处理' : ''}</span></div>
            <div class="stat acc"><b>${runningCount}</b><span>进行中</span></div>
            <div class="stat ok"><b>${archived.length}</b><span>已闭环</span></div>
          </div>
          <div class="card" style="padding:14px 20px">
            <div class="camp-head"><span class="muted" style="font-size:13px">知识库</span>
              <div class="chips">${[...roots.keys()].map(n =>
                n === rname ? `<span class="chip cur">${esc(n)}</span>` : `<a class="chip" href="/?root=${encodeURIComponent(n)}">${esc(n)}</a>`).join('')}</div>
              <details style="margin-left:auto"><summary class="muted">添加知识库</summary>${addRootForm}</details>
            </div>
          </div>
          ${waitCount ? `<h2 style="border-bottom:0;margin-bottom:10px">需要你评审 <span class="cnt">${waitCount}</span></h2>${waitingCards}` : ''}
          <h2 style="border-bottom:0;margin-bottom:10px">进行中 <span class="cnt">${runningCount}</span></h2>
          ${active.filter(c => !c.waiting).map(card).join('') || '<div class="card"><div class="empty"><b>暂无进行中的任务</b>新建一个测试任务，或等待当前评审流转到执行阶段。</div></div>'}
          <div class="card"><h2>新建测试任务</h2>
            <form method="post" action="/start${rp}">
              <input type="hidden" name="ticket" value="${tStart}">
              <div class="field"><label>功能名称<i>必填 · 用于复用判定与需求条目</i></label>
                <input name="feature" required placeholder="如：创建一口价采购合同"></div>
              <div class="field"><label>轮次标题<i>可空 · 默认同功能名</i></label>
                <input name="title" placeholder="如：创建一口价采购合同（P0）"></div>
              <div class="field"><label>需求描述<i>可空 · 支持多条，一行一条</i></label>
                <textarea name="text" rows="3" placeholder="P0 创建一口价采购合同……"></textarea></div>
              <div class="field"><label>被测源文件<i>可空 · 每行一个路径，用于源码溯源</i></label>
                <textarea name="sources" rows="3" placeholder="frontend/routes.js&#10;backend/FixedPriceController.java"></textarea></div>
              <button type="submit">▶ 开始测试</button>
            </form>
            <p class="hint">点击后由本机服务自动推进：建轮 → 需求分析 → 用例设计 → L0 机检，然后停在<b>用例评审</b>等你确认。</p></div>
          ${archived.length ? `<h2 style="border-bottom:0;margin:24px 0 10px">历史测试任务 <span class="cnt">已闭环 ${archived.length}</span></h2>${archived.map(card).join('')}` : ''}`, null, rname));
      }

      // ---- 添加知识库：POST + 票据 + 同源点击；路径必须真实存在 ----
      if (p === '/roots/add') {
        const auditReq = { ip: req.socket.remoteAddress, ua, action: 'run:roots-add', method: req.method, root: qRoot };
        if (req.method !== 'POST' || !isBrowserClick(req)) {
          audit({ ...auditReq, ok: false, code: req.method !== 'POST' ? 'METHOD_NOT_ALLOWED' : 'NOT_BROWSER_CLICK' });
          return send(req.method !== 'POST' ? 405 : 403, page('拒绝', '<h1>✗ 添加知识库必须由人在页面表单提交（POST）</h1>'));
        }
        let params;
        try { params = new URLSearchParams(await readBody(req)); } catch (e) {
          audit({ ...auditReq, ok: false, code: 'PAYLOAD_TOO_LARGE' });
          return send(413, page('拒绝', `<h1>✗ ${esc(String(e.message || e))}</h1>`));
        }
        const tk = tickets.get(params.get('ticket') || '');
        if (!tk || tk.id !== '*' || tk.action !== 'run:roots-add') {
          audit({ ...auditReq, ok: false, code: 'TICKET_INVALID' });
          return send(409, page('拒绝', '<h1>✗ 已拒绝（TICKET_INVALID）</h1><div class="card">表单票据无效。请返回首页刷新后重试。</div>'));
        }
        tickets.delete(params.get('ticket'));
        const p2 = (params.get('path') || '').trim();
        const nm = (params.get('name') || '').trim() || nameOf(p2);
        const ap2 = path.resolve(p2);
        if (!p2 || !fs.existsSync(ap2)) {
          audit({ ...auditReq, ok: false, code: 'ROOT_PATH_INVALID', path: ap2 });
          return send(400, page('拒绝', `<h1>✗ 路径不存在：${esc(ap2)}</h1><p><a href="/${rp}">← 返回工作台</a></p>`));
        }
        if (roots.has(nm) && roots.get(nm) !== ap2) {
          return send(400, page('拒绝', `<h1>✗ 名称「${esc(nm)}」已被占用</h1><p><a href="/${rp}">← 返回工作台</a></p>`));
        }
        roots.set(nm, ap2);
        persistRoots();
        audit({ ...auditReq, ok: true, code: 'ROOT_ADDED', added: nm, path: ap2 });
        return send(200, page('知识库已添加', `<h1>✓ 知识库「${esc(nm)}」已添加并持久化</h1><div class="card"><code>${esc(ap2)}</code></div><p><a href="/?root=${encodeURIComponent(nm)}">→ 打开该知识库工作台</a> · <a href="/${rp}">← 返回工作台</a></p>`));
      }

      // ---- 新建轮次（工作台触发）：POST + 同源点击 + 一次性票据，执行者是本机服务 ----
      if (p === '/start') {
        const auditReq = { ip: req.socket.remoteAddress, ua, action: 'run:start', method: req.method };
        if (req.method !== 'POST') {
          audit({ ...auditReq, ok: false, code: 'METHOD_NOT_ALLOWED' });
          return send(405, page('拒绝', '<h1>✗ 新建轮次必须是 POST 表单（METHOD_NOT_ALLOWED）</h1>'));
        }
        if (!isBrowserClick(req)) {
          audit({ ...auditReq, ok: false, code: 'NOT_BROWSER_CLICK' });
          return send(403, page('拒绝', '<h1>✗ 已拒绝（NOT_BROWSER_CLICK）</h1><div class="card">新建轮次必须由人在工作台页面点击触发。</div>'));
        }
        let params;
        try { params = new URLSearchParams(await readBody(req)); } catch (e) {
          audit({ ...auditReq, ok: false, code: 'PAYLOAD_TOO_LARGE' });
          return send(413, page('拒绝', `<h1>✗ ${esc(String(e.message || e))}</h1>`));
        }
        const tk = tickets.get(params.get('ticket') || '');
        if (!tk || tk.id !== '*' || tk.action !== 'run:start' || tk.root !== rname) {
          audit({ ...auditReq, ok: false, code: 'TICKET_INVALID' });
          return send(409, page('拒绝', '<h1>✗ 已拒绝（TICKET_INVALID）</h1><div class="card">表单票据无效或已使用。请返回工作台刷新后重填。</div>'));
        }
        tickets.delete(params.get('ticket'));
        const feature = (params.get('feature') || '').trim();
        if (!feature) return send(400, page('拒绝', `<h1>✗ 功能名称必填</h1><p><a href="/${rp}">← 返回工作台</a></p>`));
        const title = (params.get('title') || '').trim() || feature;
        const text = (params.get('text') || '').trim();
        const sources = (params.get('sources') || '').split('\n').map(x => x.trim()).filter(Boolean);
        const args = ['start', `--root=${R}`, `--title=${title}`, `--feature=${feature}`];
        if (text) args.push(`--text=${text}`);
        for (const src of sources) args.push(`--source=${src}`);
        const r = await runCli(args, 180000);
        // 从 stderr 提示行取轮次 ID；取不到则回退取最新建目录
        let cid = (String(r.err || '').match(/轮次 (\S+) 已建立/) || [])[1];
        if (!cid) {
          try {
            const cdir = path.join(R, 'campaigns');
            cid = fs.readdirSync(cdir).filter(n => fs.statSync(path.join(cdir, n)).isDirectory())
              .sort((a, b) => fs.statSync(path.join(cdir, b)).mtimeMs - fs.statSync(path.join(cdir, a)).mtimeMs)[0];
          } catch { /* 无目录则失败页 */ }
        }
        audit({ ...auditReq, ok: r.code === 0, id: cid || '-', root: rname, code: r.code === 0 ? 'STARTED' : `EXIT_${r.code}` });
        if (r.code !== 0 || !cid) {
          return send(500, page('建轮失败', `<h1>✗ 建轮失败（退出码 ${r.code}）</h1><div class="card"><pre>${esc((r.out || '') + (r.err ? `\n[stderr]\n${r.err}` : ''))}</pre></div><p><a href="/${rp}">← 返回工作台</a></p>`));
        }
        res.writeHead(303, { location: `/campaign/${encodeURIComponent(cid)}${rp}`, 'cache-control': 'no-store' });
        return res.end();
      }

      const m = p.match(/^\/campaign\/([^/]+)(?:\/(approve|reject|adopt|status)|\/run\/([a-z-]+))?$/);
      if (!m) return send(404, page('404', '<h1>404</h1>'));
      // B1：解码失败（如 %ZZ）→ 400；id 白名单 + 目录包含性校验 → 路径穿越一律 400
      let id;
      try { id = decodeURIComponent(m[1]); } catch {
        audit({ ip: req.socket.remoteAddress, ua, id: m[1], ok: false, code: 'BAD_ENCODING' });
        return send(400, page('拒绝', '<h1>✗ 非法编码（BAD_ENCODING）</h1><div class="card">URL 编码无法解码，请求已拒绝并留痕。</div>'));
      }
      const dir = campaignDir(R, id);
      if (!dir) {
        audit({ ip: req.socket.remoteAddress, ua, id, ok: false, code: 'BAD_CAMPAIGN_ID', root: rname });
        return send(400, page('拒绝', '<h1>✗ 非法轮次 ID（BAD_CAMPAIGN_ID）</h1><div class="card">轮次 ID 仅允许字母数字与 . _ -，且不得包含路径分隔或 ..。</div>'));
      }
      if (!fs.existsSync(path.join(dir, 'state.json'))) return send(404, page('404', '<h1>轮次不存在</h1>'));
      const action = m[2] || '';
      const runAct = m[3] || '';
      const bkey = busyKey(rname, id);
      // 派单 AI：把专业工作（改用例/补证据/重写分析）写入 ai-queue.json，由 AI 会话按单作业；
      // 退回裁决后自动调用——用户只需说「不对」，重做链路自动接上。
      const dispatchAi = (task, reason = '') => {
        const qf = path.join(R, 'ai-queue.json');
        const q = readJson(qf, { pending: [] });
        const list = Array.isArray(q.pending) ? q.pending : [];
        if (!list.some(x => x.id === id && x.task === task && x.status === 'pending')) {
          list.push({ id, root: rname, task, at: new Date().toISOString(), status: 'pending', note: reason || undefined });
          fs.writeFileSync(qf, JSON.stringify({ ...q, pending: list }, null, 2) + '\n', 'utf8');
        }
        return task;
      };

      // 工作台轮询端点：GET 只读阶段号+忙碌标记，轮次页据此自动刷新
      if (action === 'status') {
        return sendJson(200, { id, root: rname, stage: readJson(path.join(dir, 'state.json'), {}).stage || '?', busy: busy.get(bkey)?.action || null });
      }

      // ---- 工作台动作台：人在页面点击触发机械操作（推进/机检/登记/归档/派单 AI）----
      // 与审批同一防线：POST-only + 浏览器同源点击 + 一次性票据。执行者是本机服务进程调
      // bin/aitf.mjs 子进程（与终端同一套受控逻辑，零旁路）。审批裁决不在此列。
      if (runAct) {
        const auditReq = { ip: req.socket.remoteAddress, ua, id, root: rname, action: `run:${runAct}`, method: req.method };
        if (req.method !== 'POST') {
          audit({ ...auditReq, ok: false, code: 'METHOD_NOT_ALLOWED' });
          return send(405, page('拒绝', '<h1>✗ 工作台动作必须是 POST 表单（METHOD_NOT_ALLOWED）</h1>'));
        }
        if (!isBrowserClick(req)) {
          audit({ ...auditReq, ok: false, code: 'NOT_BROWSER_CLICK' });
          return send(403, page('拒绝', '<h1>✗ 已拒绝（NOT_BROWSER_CLICK）</h1><div class="card">工作台动作必须由人在页面点击触发，终端/脚本请求一律拒绝并留痕。</div>'));
        }
        let params;
        try { params = new URLSearchParams(await readBody(req)); } catch (e) {
          audit({ ...auditReq, ok: false, code: 'PAYLOAD_TOO_LARGE' });
          return send(413, page('拒绝', `<h1>✗ ${esc(String(e.message || e))}</h1>`));
        }
        const tk = tickets.get(params.get('ticket') || '');
        if (!tk || tk.id !== id || tk.root !== rname || tk.action !== `run:${runAct}`) {
          audit({ ...auditReq, ok: false, code: 'TICKET_INVALID' });
          return send(409, page('拒绝', '<h1>✗ 已拒绝（TICKET_INVALID）</h1><div class="card">点击票据无效或已使用。请返回轮次页刷新重试。</div>'));
        }
        tickets.delete(params.get('ticket'));
        const back = `<p style="margin-top:14px"><a href="/campaign/${encodeURIComponent(id)}${rp}">← 返回轮次页</a> · <a href="/${rp}">← 返回工作台</a></p>`;
        if (busy.has(bkey)) {
          audit({ ...auditReq, ok: false, code: 'BUSY' });
          return send(409, page('忙碌', `<h1>⏳ 该轮次已有动作在执行：${esc(busy.get(bkey).action)}</h1><div class="card">等待当前动作完成（轮次页会自动刷新），日志见 <code>campaigns/${esc(id)}/workbench-actions.log</code>。${back}</div>`));
        }
        const show = (title, r) => send(200, page(title, `<h1>${esc(title)}</h1><div class="card"><pre>${esc((r.out || '').trim() || '（无输出）')}${r.err ? `\n\n[stderr]\n${esc(r.err.trim())}` : ''}</pre><div class="hint" style="margin-top:8px">退出码 ${r.code}</div>${back}</div>`));
        const A = [`--root=${R}`, `--id=${id}`];
        try {
          if (runAct === 'next') {
            runCliBg(bkey, dir, 'next（受控推进/执行）', ['next', ...A]);
            audit({ ...auditReq, ok: true, code: 'NEXT_STARTED' });
            return send(200, page('执行已启动', `<h1>✓ 受控推进已在后台启动</h1><div class="card">轮次页会自动跟随阶段变化，执行完成后报告评审自动亮起。日志写入 <code>campaigns/${esc(id)}/workbench-actions.log</code>。${back}</div>`));
          }
          if (runAct === 'resume') {
            runCliBg(bkey, dir, 'resume（EXECUTING 中断续跑）', ['resume', ...A]);
            audit({ ...auditReq, ok: true, code: 'RESUME_STARTED' });
            return send(200, page('续跑已启动', `<h1>✓ 中断续跑已在后台启动</h1><div class="card">幂等重放剩余步骤，不会重复执行已完成步骤；轮次页会自动跟随阶段变化。日志写入 <code>campaigns/${esc(id)}/workbench-actions.log</code>。${back}</div>`));
          }
          if (runAct === 'rerun') {
            // 重新执行 = 以同一需求参数新建轮次（原轮次保持归档留痕不动）；
            // 复用判定会命中基线，用例自动从历史基线复制。
            const s0 = loadState(dir);
            const r0 = readJson(path.join(dir, '0-analysis/requirements.json'), [])[0] || {};
            const reuse = readJson(path.join(dir, '0-analysis/reuse-decision.json'), {});
            const srcs = (reuse.sources || []).map(x => (typeof x === 'string' ? x : x?.path)).filter(Boolean);
            const args = ['start', `--root=${R}`, `--title=${s0.title || r0.feature || id}`, `--feature=${r0.feature || s0.title || id}`];
            if (r0.text) args.push(`--text=${r0.text}`);
            if (r0.ref) args.push(`--ref=${r0.ref}`);
            for (const src of srcs) args.push(`--source=${src}`);
            const r = await runCli(args, 180000);
            const cid = (String(r.err || '').match(/轮次 (\S+) 已建立/) || [])[1];
            audit({ ...auditReq, ok: r.code === 0, code: r.code === 0 ? 'RERUN_STARTED' : `EXIT_${r.code}`, newId: cid || '-' });
            if (r.code !== 0 || !cid) return show('重新执行失败', r);
            return send(200, page('重新执行已启动', `<h1>✓ 已从历史轮次新建重跑轮次 <a href="/campaign/${encodeURIComponent(cid)}${rp}">${esc(cid)}</a></h1><div class="card">原轮次 <b>${esc(id)}</b> 保持归档留痕不动；新轮次复用判定命中基线时，用例自动从历史复制。${back}</div>`));
          }
          if (runAct === 'check-cases' || runAct === 'check-report') {
            const kind = runAct === 'check-cases' ? 'cases' : 'report';
            const r = await runCli(['review', ...A, `--kind=${kind}`]);
            audit({ ...auditReq, ok: r.code === 0, code: r.code === 0 ? 'CHECK_OK' : `EXIT_${r.code}` });
            return show(`L0 机检 · ${kind}`, r);
          }
          if (runAct === 'register-cases' || runAct === 'register-report') {
            const kind = runAct === 'register-cases' ? 'cases' : 'report';
            const note = params.get('note') || '';
            let body;
            try { body = JSON.parse(note); } catch {
              audit({ ...auditReq, ok: false, code: 'BAD_JSON' });
              return send(400, page('拒绝', `<h1>✗ L1 结论必须是 JSON</h1><div class="card">格式：<code>{"answers": {"检查项id": "yes"}, "conclusion": "结论"}</code>（answers 只需含 checklist 中 measure=ai 的检查项）</div>${back}`));
            }
            const f = path.join(dir, `.workbench-l1-${kind}.json`);
            fs.writeFileSync(f, JSON.stringify(body, null, 2) + '\n', 'utf8');
            const r = await runCli(['review', ...A, `--kind=${kind}`, `--l1=${f}`]);
            audit({ ...auditReq, ok: r.code === 0, code: r.code === 0 ? 'L1_RECORDED' : `EXIT_${r.code}` });
            return show(`L1 结论登记 · ${kind}`, r);
          }
          if (runAct === 'archive') {
            const r = await runCli(['archive', ...A]);
            audit({ ...auditReq, ok: r.code === 0, code: r.code === 0 ? 'BASELINE_REGISTERED' : `EXIT_${r.code}` });
            return show('登记复用基线', r);
          }
          if (runAct === 'ai-cases' || runAct === 'ai-evidence') {
            const task = dispatchAi(runAct === 'ai-cases' ? 'make-cases-executable' : 'attach-report-evidence');
            audit({ ...auditReq, ok: true, code: 'AI_DISPATCHED', task });
            return send(200, page('已派单 AI', `<h1>✓ AI 工作单已派发：${esc(task)}</h1><div class="card">任务写入 <code>ai-queue.json</code>，由 AI 会话按单作业（只做专业产物，裁决闸门仍留在你手里）。AI 完成并通过自检后，评审卡自动亮起。${back}</div>`));
          }
          audit({ ...auditReq, ok: false, code: 'UNKNOWN_ACTION' });
          return send(400, page('拒绝', `<h1>✗ 未知动作：${esc(runAct)}</h1>${back}`));
        } catch (e) {
          audit({ ...auditReq, ok: false, code: 'ERROR', error: String(e.message || e) });
          return send(500, page('错误', `<h1>✗ 动作异常</h1><div class="card bad">${esc(String(e.message || e))}</div>${back}`));
        }
      }

      // ---- 确认/退回（仅 POST；GET 会把评审意见写进 URL/历史/日志，一律 405）----
      // 两阶段裁决：第一阶段提交意见 → 回显「采纳确认页」（裁决不落地）；
      // 第二阶段点「确认采纳」→ 裁决才执行。评审意见必先采纳，才有后续动作。
      if (action) {
        const auditReq = { ip: req.socket.remoteAddress, ua, id, root: rname, action, method: req.method };
        if (req.method !== 'POST') {
          audit({ ...auditReq, ok: false, code: 'METHOD_NOT_ALLOWED' });
          return send(405, page('拒绝', '<h1>✗ 审批请求必须是 POST 表单（METHOD_NOT_ALLOWED）</h1><div class="card">GET 携带评审意见会进入 URL、浏览器历史与访问日志，已禁止。请从审核页点击按钮。</div>'));
        }
        if (!isBrowserClick(req)) {
          audit({ ...auditReq, ok: false, code: 'NOT_BROWSER_CLICK' });
          return send(403, page('拒绝', `<h1>✗ 已拒绝（NOT_BROWSER_CLICK）</h1><div class="card">审批必须由人在浏览器审核页点击触发，终端/脚本请求一律拒绝并留痕。请回到审核页点击按钮。</div>`));
        }
        let params;
        try {
          params = new URLSearchParams(await readBody(req));
        } catch (e) {
          audit({ ...auditReq, ok: false, code: 'PAYLOAD_TOO_LARGE' });
          return send(413, page('拒绝', `<h1>✗ ${esc(String(e.message || e))}</h1><div class="card">请求体超限，已拒绝并留痕。</div>`));
        }
        const stage = params.get('stage') || '';
        const t = params.get('ticket') || '';
        const tk = tickets.get(t);
        // 无署名设计：审计记录统一记 local-user。「AI 不代签」由浏览器同源点击 +
        // 一次性票据保证，不靠姓名字段（姓名可被任意伪造，本就不构成防线）。
        const by = 'local-user';

        // 第二阶段：采纳确认 → 执行裁决（意见在第一阶段已锁存，这里不接受改写）
        if (tk && tk.action === 'adopt') {
          if (tk.id !== id || tk.stage !== stage || tk.root !== rname) {
            audit({ ...auditReq, stage, ok: false, code: 'TICKET_INVALID' });
            return send(409, page('拒绝', '<h1>✗ 已拒绝（TICKET_INVALID）</h1><div class="card">采纳票据与轮次/闸门不匹配。请重新打开审核页。</div>'));
          }
          tickets.delete(t);
          const note = tk.note || '';
          const realAction = tk.approveAction;
          try {
            const r = realAction === 'approve'
              ? approve(dir, { stage: tk.stage, by, note, via: 'review-page' })
              : reject(dir, { stage: tk.stage, by, note });
            audit({ ...auditReq, stage: tk.stage, ok: r.ok, by, code: r.ok ? (realAction === 'approve' ? 'APPROVED' : 'REJECTED') : `EXIT_${r.code}`, adopted: true, error: r.error || '' });
            if (!r.ok) {
              return send(r.code === 3 ? 403 : 400, page('审批被拒', `<h1>✗ 审批被拒</h1><div class="card bad">${esc(r.error || '未知原因')}</div><p><a href="/campaign/${encodeURIComponent(id)}${rp}">← 返回审核页</a></p>`));
            }
            // S4：轮次状态已变——该轮次全部余票一律吊销，旧链接重放必 409
            revokeTickets(tickets, id);
            // 退回即派单：用户说了「不对」，重做链路自动接上——
            // 按被退回的闸门派对应任务（分析/用例/证据），AI 改完并自检通过后评审卡自动亮起。
            let dispatched = '';
            if (realAction === 'reject') {
              const taskMap = { analysis: 'revise-analysis', cases: 'make-cases-executable', report: 'attach-report-evidence' };
              const task = taskMap[tk.stage];
              if (task) dispatched = dispatchAi(task, note);
            }
            const s = loadState(dir);
            const nextHint = s.stage === 'READY'
              ? '范围已放行并签发一次性执行令牌。回轮次页，在操作台点「▶ 受控执行并出报告」。'
              : s.stage === 'ARCHIVED' ? '轮次已归档，全部闸门闭环。可在轮次页操作台登记复用基线。'
              : dispatched ? '已自动把重做任务派给 AI（含你的意见）。AI 改完并自检通过后，轮次页的评审卡会自动亮起——届时你只需再确认一次。' : '';
            const rejectedBanner = dispatched
              ? `<div class="card" style="border-left:4px solid var(--acc)"><b>已通知 AI 重做</b><p class="hint" style="margin:6px 0 0">工作单（${esc(dispatched)}）已写入 <code>ai-queue.json</code>，附你的评审意见。AI 会话按单作业：改产物 → 重跑机检 → 补 L1 评审——全部自动完成，无需你操作；完成后轮次页自动回到评审状态。</p></div>`
              : '';
            return send(200, page('评审意见已采纳', `<h1>✓ 评审意见已采纳 · ${realAction === 'approve' ? '确认放行' : '已退回 AI 重做'}</h1>
              ${rejectedBanner}
              <div class="card"><div>阶段 → <span class="ok">${esc(s.stage)}</span></div>
              ${note.trim() ? `<div style="margin-top:10px"><b>已采纳的评审意见（原文）：</b><pre>${esc(note)}</pre></div>` : '<p class="hint" style="margin-top:10px">（本次未填写评审意见）</p>'}
              ${nextHint ? `<p style="margin-top:10px">${nextHint}</p>` : ''}
              <p style="margin-top:10px"><a href="/campaign/${encodeURIComponent(id)}${rp}">→ 回到轮次页继续</a> · <a href="/${rp}">← 返回工作台</a></p></div>`));
          } catch (e) {
            audit({ ...auditReq, stage: tk.stage, ok: false, by, code: 'ERROR', error: String(e.message || e) });
            return send(500, page('错误', `<h1>✗ 审批异常</h1><div class="card bad">${esc(String(e.message || e))}</div>`));
          }
        }

        // 第一阶段：校验票据 → 锁存评审意见 → 返回采纳确认页（裁决暂不执行）
        if (!tk || tk.id !== id || tk.root !== rname || tk.action !== action || tk.stage !== stage) {
          audit({ ...auditReq, stage, ok: false, code: 'TICKET_INVALID' });
          return send(409, page('拒绝', `<h1>✗ 已拒绝（TICKET_INVALID）</h1><div class="card">点击票据无效或已使用。请重新打开审核页获取新票据，勿重放链接。</div>`));
        }
        const note = params.get('note') || '';
        if (action === 'reject' && !note.trim()) {
          audit({ ...auditReq, stage, ok: false, code: 'REJECT_NEEDS_NOTE' });
          return send(400, page('拒绝', '<h1>✗ 退回必须填写原因</h1><div class="card">退回重做必须写明原因，修订者才知道改什么。</div>'));
        }
        tickets.delete(t); // 消费原票，换发采纳票据（原票不可重放）
        // 交互分层：「通过且无意见」= 决定已明确，一次点击直接生效，不再追加确认页；
        // 「通过但有意见」/「退回」= 意见必须先回显采纳再执行（意见先采纳后执行原则）。
        const adoptT = crypto.randomBytes(16).toString('hex');
        const adoptOrExecute = async () => {
          if (action === 'approve' && !note.trim()) {
            const r = approve(dir, { stage, by, note: '', via: 'review-page' });
            audit({ ...auditReq, stage, ok: r.ok, by, code: r.ok ? 'APPROVED' : `EXIT_${r.code}`, adopted: false, error: r.error || '' });
            if (!r.ok) {
              return send(r.code === 3 ? 403 : 400, page('审批被拒', `<h1>✗ 审批被拒</h1><div class="card bad">${esc(r.error || '未知原因')}</div><p><a href="/campaign/${encodeURIComponent(id)}${rp}">← 返回审核页</a></p>`));
            }
            revokeTickets(tickets, id);
            const s0 = loadState(dir);
            const hint0 = s0.stage === 'READY' ? '回轮次页，在操作台点「▶ 受控执行并出报告」（后台运行，页面自动跟进）。' : '';
            return send(200, page('已放行', `<h1>✓ 已放行 · ${esc(stage)} 闸门</h1>
              <div class="card"><div>阶段 → <span class="ok">${esc(s0.stage)}</span></div>
              ${hint0 ? `<p style="margin-top:10px">${hint0}</p>` : ''}
              <p style="margin-top:10px"><a href="/campaign/${encodeURIComponent(id)}${rp}">→ 回到轮次页继续</a> · <a href="/${rp}">← 返回工作台</a></p></div>`));
          }
          tickets.set(adoptT, { id, root: rname, stage, action: 'adopt', approveAction: action, note, at: Date.now() });
          // 意见原文不进审计日志（与「意见不进 URL」同一原则），只记有无
          audit({ ...auditReq, stage, ok: false, code: 'ADOPT_PENDING', hasNote: Boolean(note.trim()) });
          return send(200, page('评审意见待采纳', `<h1>✎ 评审意见待采纳 · ${esc(stage)} 闸门</h1>
          <div class="card">
            <div>裁决意向：<b>${action === 'approve' ? '✓ 确认放行' : '↩ 退回重做'}</b> —— <span class="wait">尚未执行</span>，采纳后才会生效。</div>
            <h3>你填写的评审意见（原文回显）</h3>
            ${note.trim() ? `<pre>${esc(note)}</pre>` : '<p class="muted">（无评审意见）</p>'}
            <form method="post" action="/campaign/${encodeURIComponent(id)}/adopt${rp}" style="margin-top:14px">
              <input type="hidden" name="ticket" value="${adoptT}"><input type="hidden" name="stage" value="${esc(stage)}">
              <button type="submit">✓ 确认采纳，执行裁决</button>
            </form>
            <p class="hint">你填写了评审意见——按「意见先采纳后执行」原则，采纳确认后意见才随裁决留痕生效。</p>
            <p style="margin-top:8px"><a href="/campaign/${encodeURIComponent(id)}${rp}">← 不采纳，返回审核页</a></p></div>`));
        };
        return await adoptOrExecute();
      }

      // ---- 审核页 ----
      let s;
      try { s = loadState(dir); } catch { return send(500, page('错误', '<h1>state.json 不可读</h1>')); }
    const stage = s.stage;
    const gate = stage === 'WAIT_REPORT_REVIEW' ? 'report'
      : (stage === 'WAIT_CASE_REVIEW' || stage === 'WAIT_ANALYSIS_REVIEW') ? (stage === 'WAIT_CASE_REVIEW' ? 'cases' : 'analysis')
      : (stage === 'REWORK' && s.rework_from) ? s.rework_from : '';
    const sr = (gate === 'cases' || gate === 'report') ? selfReviewStatus(dir, gate) : { gate: { ok: true }, reasons: [] };
    const cases = caseSummary(dir);
    const sigRows = Object.entries(s.signatures || {}).map(([k, v]) =>
      `<tr><td>${esc(k)}</td><td>${esc(v.note || '-')}</td><td>${esc(String(v.at).slice(0, 19).replace('T', ' '))}</td><td>${v.selfReview ? `L1 第${v.selfReview.round}轮` : '-'}</td></tr>`).join('');
    const caseRows = cases.map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c.title)}</td><td>${esc(c.priority)}</td><td>${esc(c.status)}</td><td>${esc(c.oracle)}</td></tr>`).join('');

    // S2：按闸门渲染决策视图——审核页自足，仅凭本页即可完成裁决，不必翻目录/开会话
    const l1 = (gate === 'cases' || gate === 'report') ? l1Findings(dir, gate) : null;
    let decisionCard = '';
    if (gate === 'cases') {
      // 分层评审视图：总览表（搜索/优先级筛选/计数）→ 逐条结构化详情。
      // 用例多时先扫总览定位风险条目，再点开对应详情——不再是一次全展开的 JSON 墙。
      const ovRows = cases.map((c, i) => `<tr data-tc="${esc(c.id)}">
        <td><a href="#tc-${esc(c.id)}">${esc(c.id)}</a></td><td>${esc(c.title)}</td>
        <td><span class="pri ${esc(c.priority)}">${esc(c.priority)}</span></td><td>${esc(c.layer || '-')}</td>
        <td>${esc(c.status)}</td><td>${esc(c.oracle)}</td><td>${c.assertions.length}</td>
        <td>${esc(c.dependsOn.join(' ') || '-')}</td><td>${esc(c.moduleId || '-')}</td></tr>`).join('');
      const filterBar = cases.length ? `<div class="filter-bar">
        <input id="tc-filter" placeholder="搜索：ID / 标题 / 模块 / 断言关键词…" aria-label="筛选用例" autocomplete="off">
        <button type="button" class="pfilter" data-pri="P0">P0</button>
        <button type="button" class="pfilter" data-pri="P1">P1</button>
        <button type="button" class="pfilter" data-pri="P2">P2</button>
        <button type="button" class="pfilter" data-pri="P3">P3</button>
        <span id="tc-count" class="muted">${cases.length} / ${cases.length} 条</span></div>` : '';
      const filterScript = cases.length ? `<script>(function(){
        var bar=document.getElementById('tc-filter'); if(!bar)return;
        var rows=[].slice.call(document.querySelectorAll('#tc-ov tr[data-tc]'));
        var dets=[].slice.call(document.querySelectorAll('#tc-detail details'));
        function curPri(){var on=document.querySelector('.pfilter.on');return on?on.getAttribute('data-pri'):'';}
        function apply(){
          var q=(bar.value||'').trim().toLowerCase(), pri=curPri(), n=0;
          rows.forEach(function(r){
            var ok=(!q||r.textContent.toLowerCase().indexOf(q)>=0)&&(!pri||(r.querySelector('.pri')||{}).textContent===pri);
            r.style.display=ok?'':'none'; if(ok)n++;
          });
          dets.forEach(function(d){
            var id=(d.id||'').replace('tc-','');
            var row=rows.filter(function(r){return r.getAttribute('data-tc')===id;})[0];
            d.style.display=(!q&&!pri)||(row&&row.style.display!=='none')?'':'none';
          });
          var cnt=document.getElementById('tc-count'); if(cnt)cnt.textContent=n+' / '+rows.length+' 条';
        }
        bar.addEventListener('input',apply);
        [].slice.call(document.querySelectorAll('.pfilter')).forEach(function(ch){
          ch.addEventListener('click',function(){
            var was=ch.classList.contains('on');
            [].slice.call(document.querySelectorAll('.pfilter')).forEach(function(x){x.classList.remove('on');});
            if(!was)ch.classList.add('on');
            apply();
          });
        });
      })();</script>` : '';
      decisionCard = `<div class="card"><h2>用例全文（决策依据）</h2>
        ${filterBar}
        ${cases.length ? `<h3 style="margin-top:4px">用例总览（点击 ID 跳详情）</h3>
        <table id="tc-ov"><tr><th>ID</th><th>标题</th><th>优先级</th><th>层</th><th>状态</th><th>Oracle</th><th>断言</th><th>依赖</th><th>模块</th></tr>${ovRows}</table>
        <h3>用例详情（第一条默认展开，其余点击展开）</h3>
        <div id="tc-detail">${cases.map(caseDetailHtml).join('')}</div>${filterScript}`
        : '<p class="muted">（无用例）</p>'}</div>`;
    } else if (gate === 'report' || stage === 'ARCHIVED') {
      const rd = reportDecision(dir);
      if (rd) {
        const verdictRows = rd.cases.map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c.title)}</td><td><b>${vd(c.verdict)}</b></td><td><code>${esc(c.evidence || '-')}</code></td></tr>`).join('');
        const s0 = rd.rep.summary || {};
        const dlog = readJson(path.join(dir, '3-report/defects.json'), { defects: [] });
        const defRows = (dlog.defects || []).map(d => `<tr><td>${esc(d.id)}</td><td>${esc(d.caseId)}</td><td>${esc(d.severity)}</td><td>${d.status === 'open' ? '<span class="bad">open</span>' : `<span class="ok">${esc(d.status)}</span>`}</td><td>${esc(d.resolution || '-')}</td></tr>`).join('');
        decisionCard = `<div class="card"><h2>报告结论（决策依据）</h2>
          <div style="font-size:14px">结论：<b>${esc(rd.rep.conclusion)}</b></div>
          <p style="margin:10px 0;display:flex;gap:7px;flex-wrap:wrap">${vdRow(s0)}</p>
          ${rd.rep.metrics ? `<p class="muted">通过率 ${esc(fmtRate(rd.rep.metrics.passRate))} · 缺陷率 ${esc(fmtRate(rd.rep.metrics.defectRate))} · 缺陷闭环 open ${rd.rep.metrics.defects?.open ?? '-'} / closed ${rd.rep.metrics.defects?.closed ?? '-'}（口径见 3-report/result.json metrics.formulas）</p>` : ''}
          <table><tr><th>用例</th><th>标题</th><th>判定</th><th>证据（明细含 ticket/截图 SHA256）</th></tr>${verdictRows}</table>
          ${(dlog.defects || []).length ? `<h3>缺陷清单（闭环裁决须在报告 L1 自检登记前完成）</h3><table><tr><th>缺陷</th><th>用例</th><th>严重度</th><th>状态</th><th>处置</th></tr>${defRows}</table>` : ''}
          ${(rd.evidence || []).length ? `<h3>证据明细（逐用例）</h3><table><tr><th>用例</th><th>判定</th><th>测试单号</th><th>截图</th><th>SHA256</th><th>步骤留痕</th></tr>${(rd.evidence || []).map(ev => `<tr><td>${esc(ev.id)}</td><td><b>${vd(ev.verdict)}</b></td><td>${esc(ev.ticket || '—')}</td><td>${esc(ev.screenshot || '—')}</td><td style="word-break:break-all">${esc(ev.sha256 || '—')}</td><td><pre>${esc(ev.steps.length ? JSON.stringify(ev.steps, null, 1) : '—')}</pre></td></tr>`).join('')}</table>` : ''}
          ${rd.reportMd ? `<h3>报告全文（3-report/测试报告.md）</h3><pre>${esc(rd.reportMd)}</pre>` : '<p class="muted">报告全文文件缺失，降级为索引模式。</p>'}</div>`;
      }
    }
    const l1Card = l1 ? `<div class="card"><h2>L1 独立评审（第 ${esc(l1.round)} 轮 · ${esc(l1.reviewer)}）</h2>
      <div>评审结论：${esc(l1.conclusion)}${l1.mustFix ? ` · <span class="bad">必须改 ${l1.mustFix} 项</span>` : ' · <span class="ok">必须改已清零</span>'}</div>
      ${l1.findings.length ? `<table><tr><th>位置</th><th>依据</th><th>严重度</th><th>修订形状</th><th>结论</th></tr>${l1.findings.map(f => `<tr><td>${esc(f.location)}</td><td>${esc(f.basis)}</td><td>${esc(f.severity)}</td><td>${esc(f.revision)}</td><td>${esc(f.conclusion)}</td></tr>`).join('')}</table>` : '<p class="muted">（无发现）</p>'}</div>` : '';

    let gateCard;
    if (!gate) {
      gateCard = `<div class="card"><h2>当前状态</h2><div>当前阶段 <b>${esc(stage)}</b>${stage === 'READY' ? ' —— 已放行——在下方操作台点「受控执行并出报告」' : stage === 'EXECUTING' ? ' —— 受控执行中' : stage === 'ARCHIVED' ? ' —— 已归档闭环' : stage === 'REWORK' ? ' —— 处于退回态但未记录退回来源（异常状态，请检查 state.json）' : ''}。</div>
        <p class="hint" style="margin-top:10px">没有等待你确认的事项；此页面仅供查看。</p></div>`;
    } else {
      const GATE_ZH = { analysis: '需求分析', cases: '用例', report: '报告' };
      // S2：展示最近一次人工退回原因——决策者需要知道上一轮为什么被打回
      const lastReject = Array.isArray(s.transitions)
        ? [...s.transitions].reverse().find(t => String(t.action || '').endsWith(':reject')) : null;
      const tA = newTicket(tickets, { id, root: rname, stage: gate, action: 'approve' });
      const tR = newTicket(tickets, { id, root: rname, stage: gate, action: 'reject' });
      // 用户视角只有一件事：看 AI 的产物，答「对 / 不对」。自检未通过时给出等待说明，
      // 不引导用户去点机检/登记——那是 AI 的自动环节。
      const readyLine = sr.gate.ok
        ? '<span class="ok">✓ AI 自检已通过（机检 + 独立评审）</span>——可以裁决。'
        : stage === 'REWORK'
          ? `<span class="wait">⏳ AI 正在按你的意见重做</span>${lastReject?.note ? `（你的意见：${esc(lastReject.note)}）` : ''}——改完并自检通过后，此页自动回到评审状态，无需任何操作。`
          : `<span class="wait">⏳ AI 自检未完成</span>（机检或独立评审还没过）——AI 完成后此页自动更新；此时确认会被拒绝。`;
      gateCard = `<div class="card gate"><h2>待裁决：${esc(gate)} 闸门<span class="badge wait">${esc(GATE_ZH[gate] || gate)} · 需要你确认</span></h2>
        <p style="margin:0 0 4px">AI 生成的${esc(GATE_ZH[gate] || '产物')}全文见上方「决策依据」——你只需要回答一个问题：</p>
        <div style="font-size:15px;font-weight:600;margin-bottom:14px">${readyLine}</div>
        <form method="post" action="/campaign/${encodeURIComponent(id)}/approve${rp}" style="margin-bottom:14px">
          <input type="hidden" name="ticket" value="${tA}"><input type="hidden" name="stage" value="${esc(gate)}">
          <button type="submit">✓ 没问题，继续执行</button>
          <label for="note-a" style="margin-left:12px">想补充说明就写在这里（可空）</label><br>
          <textarea id="note-a" name="note" rows="2" placeholder="例如：范围确认 / 关注 XX 风险……" style="margin-top:8px"></textarea>
        </form>
        <form method="post" action="/campaign/${encodeURIComponent(id)}/reject${rp}" style="padding-top:14px;border-top:1px dashed var(--bd)">
          <input type="hidden" name="ticket" value="${tR}"><input type="hidden" name="stage" value="${esc(gate)}">
          <button type="submit" class="danger">↩ 有问题，让 AI 重做</button>
          <label for="note-r" style="margin-left:12px">告诉 AI 哪里不对（必填）</label><br>
          <textarea id="note-r" name="note" rows="2" required placeholder="哪里不对、期望改成什么样——会原样转给 AI" style="margin-top:8px"></textarea>
        </form>
        <p class="hint">点「让 AI 重做」后自动派单：AI 改产物 → 重跑机检 → 补独立评审，全部自动完成；完成后此页自动亮起，你再确认一次即可。评审意见经你「确认采纳」后才会生效并留痕。</p></div>`;
    }

    // 工作台动作台：按阶段给出可用操作按钮（POST+票据，与审批同防线；执行者是本机服务调 CLI）
    const runBtn = (name, label, opts = {}) => {
      const t = newTicket(tickets, { id, root: rname, stage: gate || stage, action: `run:${name}` });
      return `<form method="post" action="/campaign/${encodeURIComponent(id)}/run/${name}${rp}" style="margin:10px 0 16px">
        <input type="hidden" name="ticket" value="${t}"><input type="hidden" name="stage" value="${esc(gate || stage)}">
        ${opts.note ? `<textarea name="note" rows="6" placeholder="${esc(opts.ph || 'JSON 结论：{"answers":{"检查项id":"yes"},"conclusion":"结论"}')}（answers 只需含 checklist 中 measure=ai 的检查项）" style="width:100%;margin:6px 0"></textarea>` : ''}
        <button type="submit"${opts.danger ? ' class="danger"' : ''}>${esc(label)}</button>
        ${opts.hint ? `<p class="hint">${opts.hint}</p>` : ''}</form>`;
    };
    const acts = [];
    // 高级操作：机检/L1 登记/手动派单——正常流程中由「退回→自动派单→AI 自检」链路自动完成，
    // 用户无需触碰；保留入口仅作排障兜底，默认折叠。
    const adv = [];
    if (gate === 'cases') {
      adv.push(runBtn('check-cases', '⟲ 重新机检 · 用例 L0', { hint: 'AI 改完用例后手动重跑机检（正常流程自动完成）。' }));
      adv.push(runBtn('register-cases', '登记 L1 评审结论 · 用例', { note: true }));
      adv.push(runBtn('ai-cases', '手动派单 AI · 补齐用例可执行态', { danger: true, hint: '正常流程在「退回」时已自动派单，此处仅作兜底。' }));
    }
    if (stage === 'READY') acts.push(runBtn('next', '▶ 受控执行并出报告', { hint: '后台运行，页面会自动跟随阶段变化；执行完成后报告评审自动亮起。' }));
    if (stage === 'EXECUTING') acts.push(runBtn('resume', '↻ 中断续跑', { hint: '幂等重放剩余步骤，不会重复执行已完成的步骤。' }));
    if (gate === 'report') {
      adv.push(runBtn('check-report', '⟲ 重新机检 · 报告 L0', { hint: 'AI 补齐证据后手动重跑机检（正常流程自动完成）。' }));
      adv.push(runBtn('register-report', '登记 L1 评审结论 · 报告', { note: true }));
      adv.push(runBtn('ai-evidence', '手动派单 AI · 补齐报告证据', { danger: true, hint: '正常流程在「退回」时已自动派单，此处仅作兜底。' }));
    }
    if (stage === 'ARCHIVED') {
      acts.push(runBtn('archive', '登记复用基线', { hint: '把本轮用例登记为复用基线，后续同功能轮次可直接复用。' }));
      acts.push(runBtn('rerun', '▶ 重新执行 · 以同一需求新建轮次', { hint: '原轮次保持归档留痕不动；新轮次复用判定命中基线时，用例自动从历史复制。' }));
    }
    const advancedCard = adv.length
      ? `<details class="card" style="padding:14px 20px"><summary>高级操作 <span class="cnt" style="font-size:12px;color:var(--mut);font-weight:500;background:var(--bg2);border-radius:999px;padding:1px 10px">AI 重做时自动完成，一般无需手动</span></summary>${adv.join('')}</details>`
      : '';
    const actionCard = acts.length
      ? `<div class="card"><h2>操作台 <span class="muted" style="font-weight:400;font-size:12.5px">点击即执行 · 本机服务调用 CLI，与终端同一套受控逻辑；裁决不在此列</span></h2>${acts.join('')}${busy.has(bkey) ? `<p class="wait">⏳ 后台动作执行中：${esc(busy.get(bkey).action)}（日志 campaigns/${esc(id)}/workbench-actions.log）</p>` : ''}</div>`
      : '';

    // 流转历史：轮次全生命周期留痕（建轮/机检/裁决/执行/退回/归档），历史任务可追溯
    const histRows = (Array.isArray(s.transitions) ? s.transitions : [])
      .map(t => `<tr><td>${esc(String(t.at || '').slice(0, 19).replace('T', ' '))}</td><td><code>${esc(t.action || '')}</code></td><td>${esc(t.note || '-')}</td></tr>`).join('');
    const histCard = `<details class="card" style="padding:14px 20px"><summary>流转历史 <span class="cnt" style="font-size:12px;color:var(--mut);font-weight:500;background:var(--bg2);border-radius:999px;padding:1px 10px">全生命周期留痕 · ${histRows.length || 0}</span></summary>${histRows
      ? `<table style="margin-top:10px"><tr><th>时间</th><th>动作</th><th>备注</th></tr>${histRows}</table>`
      : '<p class="muted" style="margin-top:10px">（暂无流转记录）</p>'}</details>`;
    const sigCard = `<details class="card" style="padding:14px 20px"><summary>评审记录 <span class="cnt" style="font-size:12px;color:var(--mut);font-weight:500;background:var(--bg2);border-radius:999px;padding:1px 10px">${Object.keys(s.signatures || {}).length} 次裁决</span></summary>${sigRows
      ? `<table style="margin-top:10px"><tr><th>闸门</th><th>评审意见</th><th>时间</th><th>自检</th></tr>${sigRows}</table>`
      : '<p class="muted" style="margin-top:10px">（尚无人工裁决）</p>'}</details>`;

    // 工作台自动刷新：每 4 秒轮询阶段号，状态变化且页面无未提交输入时自动重载——
    // AI 在终端推进（执行/登记自检）后，页面自醒呈现新闸门，用户不必手动 F5。
    const autoRefresh = `<script>(function(){
      var cur=document.body.getAttribute('data-stage');
      setInterval(function(){
        var els=document.querySelectorAll('textarea,input:not([type=hidden])');
        for(var i=0;i<els.length;i++){if(els[i].value&&els[i].value.trim())return;}
        fetch(location.pathname+'/status'+location.search).then(function(r){return r.json()}).then(function(j){
          if(j.stage&&j.stage!==cur)location.reload();
        }).catch(function(){});
      },4000);
    })();</script>`;

    // 用例清单：决策视图已含用例总览/全文时不再重复渲染
    const casesCard = decisionCard ? '' : `<div class="card"><h2>用例清单 <span class="cnt">${cases.length} 条</span></h2>
      ${caseRows ? `<table><tr><th>ID</th><th>标题</th><th>优先级</th><th>状态</th><th>Oracle</th></tr>${caseRows}</table>` : '<p class="muted">（无用例）</p>'}
      <p class="hint" style="margin-top:8px">评审包与产物指纹见轮次目录：1-plan/review-packet.json、3-report/。</p></div>`;

    return send(200, page(`${id} · ${s.title || '测试轮次'}`, `
      <a class="back" href="/${rp}">← 返回工作台</a>
      <h1 style="margin-top:8px">${esc(id)} ${stageBadge(stage, s.rework_from)}</h1>
      <div class="sub"><span>${esc(s.title || '')}</span><span>引用 <code>${esc(s.ref || '-')}</code></span><span>契约 v${s.contractVersion || 1}</span><span>阶段 <code>${esc(stage)}</code></span></div>
      <div class="card" style="padding:14px 20px">${pipelineHtml(pipelineOf(s))}</div>
      ${decisionCard}
      ${l1Card}
      ${gateCard}
      ${actionCard}
      ${advancedCard}
      ${casesCard}
      ${histCard}
      ${sigCard}
      ${autoRefresh}`, stage, rname));
    } catch (e) {
      // B1：全局异常边界——单个畸形请求（非法编码/越界路径/状态损坏）不得击垮审批服务
      try { audit({ ip: req.socket.remoteAddress, ua: String(req.headers['user-agent'] || '-'), url: req.url, ok: false, code: 'ERROR', error: String(e.message || e) }); } catch {}
      try {
        send(500, page('错误', `<h1>✗ 服务器异常（已捕获，服务继续运行）</h1><div class="card bad">${esc(String(e.message || e))}</div><p><a href="/">← 返回工作台</a></p>`));
      } catch { try { res.end(); } catch { /* 连接已断开 */ } }
    }
  });

  return new Promise((resolve) => {
    const serveFile = path.join(root, '.serve.json');
    server.listen(port, host, () => {
      const real = server.address().port;
      fs.writeFileSync(serveFile, JSON.stringify({ port: real, host, pid: process.pid, startedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
      server.once('close', () => {
        try {
          const cur = readJson(serveFile, null);
          if (cur && cur.pid === process.pid && cur.port === real) fs.unlinkSync(serveFile);
        } catch { /* 清理失败不阻断关闭 */ }
      });
      resolve({ server, port: real, url: `http://${host}:${real}/`, pid: process.pid });
    });
  });
}

// 供 CLI：阻塞运行直到外部杀进程
export async function serveForever(opts) {
  const inst = await startServe(opts);
  console.log(`✓ 测试工作台已启动：${inst.url} （pid=${inst.pid}，Ctrl+C 停止）`);
  console.log('  首页=轮次工作台（流水线进度/待裁决置顶）；审批=页面点击或对话 --attest 双通道。');
  return inst;
}
