#!/usr/bin/env node
// ============================================================================
// campaign 流程闸门（把 CONVENTIONS.md §5 状态机固化为强制关卡）
//   阶段 0~2（分析/方案/用例草稿）→ WAIT_PLAN_REVIEW
//     ──人 approve plan──▶ READY ──run──▶ EXECUTING ──▶ WAIT_REPORT_REVIEW
//     ──人 approve report──▶ ARCHIVED
//     ──人 reject──▶ REWORK（带原因，退回对应阶段）
//   铁律：state.json 没有对应 transition = 没确认 = 不许进下一拍。
//
// 用法：bash tools/ft tools/qa.mjs campaign <子命令>
//   new      --title=... --sha=... [--id=RQ-YYYYMMDD-001]   建 campaign 骨架
//   status   [--id=...]                                    看流程/闸门/产物状态
//   review   [--id=...] [--stage=plan|report]              生成自包含 HTML 审核页
//   approve  --stage=plan|report --by=<姓名> [--note=...]   人工确认闸门（必须署名）
//   reject   --stage=plan|report --by=<姓名> --note=<原因>  退回重做
//   guard    [--id=...]                                    只校验闸门（外部脚本可调用）
//   run      [--id=...] [-- <run_version_test 参数...>]     闸门放行后才执行版本测试
//
// 不硬编码工作区绝对路径：知识库根从 __file__ 相对推导。
// ============================================================================
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB = path.resolve(HERE, '../../../knowledge');
const CAMPAIGNS = path.join(KB, 'campaigns');
const RUNNER = path.join(HERE, 'run_version_test.mjs');

const [, , sub, ...rest] = process.argv;
const arg = (name, def = '') => {
  const hit = rest.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const has = (flag) => rest.includes(`--${flag}`);
const die = (msg, code = 2) => { console.error(`✗ ${msg}`); process.exit(code); };

const order = { WAIT_PLAN_REVIEW: 1, READY: 2, EXECUTING: 3, WAIT_REPORT_REVIEW: 4, ARCHIVED: 5, REWORK: 0 };

function listCampaigns() {
  if (!fs.existsSync(CAMPAIGNS)) return [];
  return fs.readdirSync(CAMPAIGNS)
    .filter(n => /^RQ-/.test(n) && fs.existsSync(path.join(CAMPAIGNS, n, 'state.json')))
    .map(n => ({ id: n, dir: path.join(CAMPAIGNS, n), m: fs.statSync(path.join(CAMPAIGNS, n)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
}
function locate() {
  const id = arg('id');
  if (id) {
    const dir = path.join(CAMPAIGNS, id);
    if (!fs.existsSync(path.join(dir, 'state.json'))) die(`campaign ${id} 不存在或无 state.json`);
    return { id, dir };
  }
  const all = listCampaigns();
  if (!all.length) die('没有任何 campaign。先用 campaign new 建立。');
  return all[0];
}
function readState(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); }
  catch { die('state.json 损坏，无法读取'); }
}
function writeState(dir, s) {
  s.updated = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(s, null, 2) + '\n', 'utf8');
}
function transition(s, by, action, note, drop = []) {
  s.transitions.push({
    at: new Date().toISOString(), by, action, drop, note: note || '',
  });
}
function confirmed(s, actionPrefix) {
  return (s.transitions || []).some(t => t.action === actionPrefix && t.by);
}
function filesUnder(dir, exts) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (exts.some(e => n.endsWith(e))) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- new ----------
if (sub === 'new') {
  const title = arg('title');
  const sha = arg('sha');
  if (!title) die('必须给 --title=<本轮测试标题>');
  if (!sha) die('必须给 --sha=<后端HEAD短sha>（需求分析从该提交点开始）');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const id = arg('id', `RQ-${stamp}-001`);
  const dir = path.join(CAMPAIGNS, id);
  if (fs.existsSync(dir)) die(`campaign ${id} 已存在`);
  for (const sub2 of ['0-analysis', '1-plan/requirements', '1-plan/cases', '2-execute', '3-report']) {
    fs.mkdirSync(path.join(dir, sub2), { recursive: true });
  }
  const s = {
    id, title, sha, stage: 'WAIT_PLAN_REVIEW',
    created: d.toISOString(), updated: d.toISOString(),
    rework_from: null,
    stages: ['WAIT_PLAN_REVIEW', 'READY', 'EXECUTING', 'WAIT_REPORT_REVIEW', 'ARCHIVED'],
    gates: {
      plan: { stage: 'WAIT_PLAN_REVIEW', need: '人 approve --stage=plan', by: null },
      execute: { need: '前置 plan 已确认', by: null },
      report: { stage: 'WAIT_REPORT_REVIEW', need: '人 approve --stage=report', by: null },
    },
    artifacts: {},
    transitions: [],
    note: 'AI 只产出 draft；未经人工 approve 不执行、不计覆盖率、不出正式报告。',
  };
  writeState(dir, s);
  console.log(`已建立 campaign ${id}`);
  console.log(`  目录 ${path.relative(KB, dir).replace(/\\/g, '/')}`);
  console.log(`  当前闸门 WAIT_PLAN_REVIEW —— 请先产出需求/方案/用例草稿，再待人审核`);
  console.log(`  审核页：bash tools/ft tools/qa.mjs campaign review --id=${id}`);
  process.exit(0);
}

// ---------- status / guard ----------
const { id, dir } = sub === 'new' ? { id: '', dir: '' } : locate();
const s = readState(dir);
const stage = s.stage;
const planOK = confirmed(s, 'plan:approve');
const reportOK = confirmed(s, 'report:approve');
// 执行许可 = 方案已署名确认且阶段已进入 READY 及之后（READY/EXECUTING/WAIT_REPORT_REVIEW/ARCHIVED）
const released = planOK && order[stage] >= 2;

if (sub === 'guard') {
  if (stage !== 'READY' || !planOK) {
    console.error(`✗ 闸门未通过：当前 stage=${stage}，plan 审核记录=${planOK ? '有' : '无'}`);
    console.error('  按 CONVENTIONS.md §5：没有人工确认记录 = 不许执行。');
    console.error(`  请先审阅：bash tools/ft tools/qa.mjs campaign review --id=${id}`);
    process.exit(3);
  }
  console.log(`✓ 闸门通过：${id} stage=READY，plan 已由 ${(s.transitions.find(t => t.action === 'plan:approve') || {}).by} 确认`);
  process.exit(0);
}

if (sub === 'status') {
  console.log(`══════ campaign ${id} ══════`);
  console.log(`标题  ${s.title}`);
  console.log(`提交  ${s.sha}`);
  console.log(`阶段  ${stage}${s.rework_from ? `（退回自 ${s.rework_from}）` : ''}`);
  const mark = (ok) => ok ? '✓' : '✗';
  console.log(`\n闸门`);
  console.log(`  ${mark(planOK)} 方案/用例审核  ${planOK ? `由 ${s.transitions.find(t => t.action === 'plan:approve').by} 确认` : '待人工确认（WAIT_PLAN_REVIEW）'}`);
  console.log(`  ${mark(released)} 执行许可      ${released ? '已放行' : '未放行'}`);
  console.log(`  ${mark(reportOK)} 报告审核      ${reportOK ? `由 ${s.transitions.find(t => t.action === 'report:approve').by} 确认` : '报告生成后待人确认'}`);
  console.log(`\n产物`);
  for (const rel of ['0-analysis', '1-plan/requirements', '1-plan/cases', '2-execute', '3-report']) {
    const fs2 = filesUnder(path.join(dir, rel), ['.md', '.yaml']);
    console.log(`  ${rel.padEnd(24)} ${fs2.length} 个文件`);
  }
  console.log(`\n流转记录（${(s.transitions || []).length}）`);
  if (!s.transitions?.length) console.log('  （无 —— 尚未有任何人工确认）');
  for (const t of s.transitions || []) {
    console.log(`  ${t.at.slice(0, 16).replace('T', ' ')}  ${t.action.padEnd(18)} by ${t.by}${t.note ? ` · ${t.note}` : ''}`);
  }
  console.log(`\n审核页：bash tools/ft tools/qa.mjs campaign review --id=${id}`);
  process.exit(0);
}

// ---------- approve / reject ----------
if (sub === 'approve' || sub === 'reject') {
  const gate = arg('stage');
  const by = arg('by');
  const note = arg('note');
  if (!['plan', 'report'].includes(gate)) die('--stage 只能是 plan 或 report');
  if (!by) die('--by=<姓名> 必填：审核必须署名，没署名不算确认');
  if (sub === 'reject' && !note) die('reject 必须给 --note=<退回原因>');

  if (sub === 'reject') {
    transition(s, by, `${gate}:reject`, note);
    s.rework_from = gate;
    s.stage = 'REWORK';
    s.gates[gate] = { ...(s.gates[gate] || {}), by: null, note: `退回：${note}` };
    writeState(dir, s);
    console.log(`已退回 ${gate} 阶段：${note}`);
    process.exit(0);
  }

  if (gate === 'plan') {
    if (stage !== 'WAIT_PLAN_REVIEW' && !(stage === 'REWORK' && s.rework_from === 'plan')) {
      die(`当前 stage=${stage}，不能确认方案闸门（只允许 WAIT_PLAN_REVIEW 或 plan 退回态）`);
    }
    if (planOK) die('方案已被确认过，无需重复 approve');
    transition(s, by, 'plan:approve', note, filesUnder(path.join(dir, '1-plan'), ['.md', '.yaml']).map(p => path.relative(dir, p).replace(/\\/g, '/')));
    s.stage = 'READY';
    s.rework_from = null;
    s.gates.plan = { stage: 'READY', need: '已确认', by };
    s.gates.execute = { need: 'plan 已确认', by: null };
  } else {
    if (stage !== 'WAIT_REPORT_REVIEW' && !(stage === 'REWORK' && s.rework_from === 'report')) {
      die(`当前 stage=${stage}，不能确认报告闸门（只允许 WAIT_REPORT_REVIEW 或 report 退回态）`);
    }
    if (reportOK) die('报告已被确认过，无需重复 approve');
    transition(s, by, 'report:approve', note, filesUnder(path.join(dir, '3-report'), ['.md', '.html']).map(p => path.relative(dir, p).replace(/\\/g, '/')));
    s.stage = 'ARCHIVED';
    s.rework_from = null;
    s.gates.report = { stage: 'ARCHIVED', need: '已确认', by };
  }
  writeState(dir, s);
  console.log(`✓ ${gate} 闸门已由 ${by} 确认，stage → ${s.stage}`);
  console.log('  确认记录已写入 state.json.transitions（可追溯、可回滚）');
  process.exit(0);
}

// ---------- setupAudit：前置自动化检查（领域无关，纯文本扫描用例 YAML） ----------
function setupAudit(casesDir) {
  const files = filesUnder(casesDir, ['.yaml', '.yml']);
  return files.map(p => {
    const txt = fs.readFileSync(p, 'utf8');
    const name = path.basename(p);
    const barePre = /^preconditions\s*:/m.test(txt);
    const hasSetup = /^setup\s*:/m.test(txt);
    const sm = txt.match(/^setup\s*:\s*\n((?:[ \t]+.*\n|[ \t]*\n)*)/m);
    const body = sm ? sm[1] : '';
    const items = body.split(/^[ \t]{2,}-[ \t]+/m).slice(1);
    let missAuto = 0, missVerify = 0, missOnFail = 0, manual = 0, manualNoReason = 0;
    for (const it of items) {
      if (!/\bauto\s*:/.test(it)) missAuto++;
      if (!/\bverify\s*:/.test(it)) missVerify++;
      if (!/\bon_fail\s*:/.test(it)) missOnFail++;
      if (/\bmanual\s*:\s*true/.test(it)) { manual++; if (!/\breason\s*:\s*\S/.test(it)) manualNoReason++; }
    }
    const reasons = [];
    if (barePre) reasons.push('裸文字 preconditions');
    if (!hasSetup) reasons.push('无 setup');
    if (missAuto) reasons.push(`${missAuto} 项缺 auto`);
    if (missVerify) reasons.push(`${missVerify} 项缺 verify`);
    if (missOnFail) reasons.push(`${missOnFail} 项缺 on_fail`);
    if (manualNoReason) reasons.push(`${manualNoReason} 项 manual 无理由`);
    return { name, n: items.length, manual, bad: reasons.length > 0, reasons };
  });
}

// ---------- 用例业务视图：业务语言卡片，技术 YAML 折叠 ----------
function parseCase(txt) {
  const top = k => {
    const m = txt.match(new RegExp('^' + k + ':\\s*(.*)$', 'm'));
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  };
  const section = key => {
    const out = []; let on = false;
    for (const l of txt.split(/\r?\n/)) {
      if (/^[A-Za-z_]\w*:/.test(l)) { on = l.trim().startsWith(key + ':'); continue; }
      if (!on) continue;
      const m = l.match(/^\s*-\s+(?:action:\s*)?(.*)$/);
      if (m && m[1].trim()) out.push(m[1].trim().replace(/^["']|["']$/g, ''));
    }
    return out;
  };
  const fieldIn = (secKey, field) => {
    const out = []; let on = false;
    const re = new RegExp('^\\s+' + field + ':\\s*(.*)$');
    for (const l of txt.split(/\r?\n/)) {
      if (/^[A-Za-z_]\w*:/.test(l)) { on = l.trim().startsWith(secKey + ':'); continue; }
      if (!on) continue;
      const m = l.match(re);
      if (m && m[1].trim()) out.push(m[1].trim().replace(/^["']|["']$/g, ''));
    }
    return out;
  };
  return {
    id: top('id'), title: top('title'), priority: top('priority'), criticality: top('criticality'),
    setup: fieldIn('setup', 'goal'), steps: section('steps'),
    expect: section('expect'), asserts: fieldIn('assertions', 'expr'),
  };
}

// ---------- review：生成人工审核页 ----------
if (sub === 'review') {
  const pick = (rel, exts) => filesUnder(path.join(dir, rel), exts || ['.md', '.yaml']);
  const sec = (title, rel, exts) => {
    const f = pick(rel, exts);
    return `<section><h2>${esc(title)} <span class="n">${f.length}</span></h2>${
      f.length ? f.map(p => {
        const body = fs.readFileSync(p, 'utf8');
        return `<details open><summary>${esc(path.relative(dir, p).replace(/\\/g, '/'))}</summary><pre>${esc(body)}</pre></details>`;
      }).join('') : '<p class="muted">（暂无产物）</p>'}</section>`;
  };
  const gateBadge = planOK
    ? `<span class="ok">方案已确认 by ${esc(s.transitions.find(t => t.action === 'plan:approve').by)}</span>`
    : '<span class="wait">未确认 · WAIT_PLAN_REVIEW</span>';
  // 前置自动化检查：用例前置必须由程序自动达成，不得甩给人工准备
  const audit = setupAudit(path.join(dir, '1-plan/cases'));
  const badCases = audit.filter(x => x.bad);
  const setupBadge = audit.length === 0
    ? '<span class="wait">无用例</span>'
    : badCases.length === 0
      ? `<span class="ok">✓ ${audit.length}/${audit.length} 用例前置均为自动 setup</span>`
      : `<span class="bad">✗ ${badCases.length}/${audit.length} 用例前置不合规（需在执行阶段自动达成，不得人工准备）</span>`;
  const setupRows = audit.map(x => `<tr><td>${esc(x.name)}</td><td>${x.n}</td><td>${x.manual ? esc(x.manual) : '0'}</td><td class="${x.bad ? 'bad' : 'ok'}">${x.bad ? '✗ ' + esc(x.reasons.join('、')) : '✓ 自动'}</td></tr>`).join('');
  // 用例业务视图：每条用例渲染成业务卡片，YAML 原文折叠备查
  const caseFiles = pick('1-plan/cases', ['.yaml', '.yml']);
  const caseCards = caseFiles.map(p => {
    const txt = fs.readFileSync(p, 'utf8');
    const v = parseCase(txt);
    const ol = arr => arr.length
      ? `<ol>${arr.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`
      : '<p class="muted">—</p>';
    return `<details class="case" open><summary><b>${esc(v.id)}</b> · ${esc(v.title)} <span class="tag">${esc(v.priority)} / ${esc(v.criticality)}</span></summary>
      <div class="cb">
        <div class="fld"><span class="lbl">前置（自动 setup）</span>${ol(v.setup)}</div>
        <div class="fld"><span class="lbl">操作步骤</span>${ol(v.steps)}</div>
        <div class="fld"><span class="lbl">预期结果</span>${ol(v.expect)}</div>
        <div class="fld"><span class="lbl">断言</span>${ol(v.asserts)}</div>
        <details><summary>技术字段（YAML 原文 / Oracle / 源码定位）</summary><pre>${esc(txt)}</pre></details>
      </div></details>`;
  }).join('');
  const caseViewCard = caseFiles.length
    ? `<section class="card"><h2>用例业务视图 <span class="n">${caseFiles.length} 条</span></h2>
       <p class="muted" style="margin:0 0 10px">先看标题 / 步骤 / 预期判断是否覆盖；技术字段（Oracle、源码定位、YAML）点开下方折叠查看。</p>
       ${caseCards}</section>`
    : '';
  const setupCard = `<section class="card"><h2>前置自动化检查 <span class="n">${audit.length} 用例</span></h2>
  <div>${setupBadge}</div>
  ${audit.length ? `<table><thead><tr><th>用例</th><th>setup 项</th><th>manual</th><th>检查</th></tr></thead><tbody>${setupRows}</tbody></table>` : ''}
  <p class="muted" style="margin-top:10px">前置条件属于执行阶段：每项 setup 须含 <code class="k">auto</code>（程序如何自动达成）、<code class="k">verify</code>（就绪判据）、<code class="k">on_fail</code>（只能 BLOCKED/SKIP）；<code class="k">manual: true</code> 必须写明理由并在此逐条裁决。裸 <code class="k">preconditions</code> 文字前置一律不合规。</p>
  </section>`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>审核 · ${esc(id)}</title>
<style>
:root{--bg:#f7f8fa;--card:#fff;--bd:#e3e6ec;--fg:#1f2329;--mut:#8a9099;--acc:#2b5cff;--ok:#0a7f43;--wait:#b26a00}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px 60px}h1{font-size:24px;margin:0 0 6px}
.meta{color:var(--mut);font-size:13px;margin-bottom:20px}.meta code{background:#eef0f4;padding:2px 6px;border-radius:4px}
.card{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:18px 20px;margin-bottom:16px}
.banner{border-left:4px solid var(--acc)}.ok{color:var(--ok);font-weight:600}.wait{color:var(--wait);font-weight:600}
h2{font-size:16px;margin:0 0 12px;border-bottom:1px solid var(--bd);padding-bottom:8px}
h2 .n{font-size:12px;color:var(--mut);font-weight:400}details{margin:8px 0;border:1px solid var(--bd);border-radius:6px;background:#fcfcfd}
summary{padding:8px 12px;cursor:pointer;font-weight:600;color:#334}pre{margin:0;padding:12px;border-top:1px solid var(--bd);white-space:pre-wrap;word-break:break-word;font:12px/1.5 Consolas,monospace;max-height:420px;overflow:auto}
.muted{color:var(--mut)}code.k{background:#eef0f4;padding:2px 6px;border-radius:4px;font-size:12px}
.bad{color:#c0392b;font-weight:600}
table{border-collapse:collapse;width:100%;margin-top:10px;font-size:13px}th,td{border:1px solid var(--bd);padding:6px 9px;text-align:left}th{background:#f0f2f5;font-weight:600}
ol{margin:6px 0;padding-left:22px}li{margin:3px 0}
details.case{margin:10px 0;border:1px solid var(--bd);border-radius:6px;background:#fcfcfd}
details.case>summary{padding:10px 12px;cursor:pointer;font-size:14px}
.tag{display:inline-block;background:#eef0f4;color:var(--mut);font-size:11px;padding:1px 7px;border-radius:10px;margin-left:8px}
.cb{padding:4px 14px 12px;border-top:1px solid var(--bd)}
.fld{margin:8px 0}.fld .lbl{display:inline-block;font-weight:600;color:var(--acc);font-size:12px;margin-bottom:2px}
.cb details{margin-top:8px}.cb details summary{font-size:12px;color:var(--mut);cursor:pointer}
</style></head><body><div class="wrap">
<h1>测试流程审核 · ${esc(id)}</h1>
<div class="meta">${esc(s.title)} · 提交点 <code>${esc(s.sha)}</code> · 阶段 <code>${esc(stage)}</code></div>
<div class="card banner">
  <h2>闸门状态</h2>
  <div>方案/用例审核：${gateBadge}</div>
  <div style="margin-top:8px">执行许可：<span class="${released ? 'ok' : 'wait'}">${released ? '已放行' : '未放行 —— 按规范不得执行测试'}</span></div>
  <ol style="margin-top:14px">
    <li>审阅下方「需求分析 / 测试方案 / 需求条目 / 测试用例草稿」</li>
    <li>确认后执行：<code class="k">bash tools/ft tools/qa.mjs campaign approve --stage=plan --by=你的姓名 --note=审核意见 --id=${esc(id)}</code></li>
    <li>闸门放行后再执行：<code class="k">bash tools/ft tools/qa.mjs campaign run --id=${esc(id)}</code></li>
    <li>报告生成后同样需审核：<code class="k">campaign approve --stage=report --by=…</code></li>
  </ol>
</div>
${setupCard}
${caseViewCard}
${sec('需求分析', '0-analysis')}
${sec('测试方案', '1-plan', ['.md'])}
${sec('需求条目草稿（draft）', '1-plan/requirements')}
${sec('测试用例草稿（draft · YAML 原文）', '1-plan/cases')}
${sec('执行证据（审核通过后才产生）', '2-execute')}
${sec('测试报告', '3-report')}
</div></body></html>`;
  const out = path.join(dir, '审核页.html');
  fs.writeFileSync(out, html, 'utf8');
  console.log(`审核页已生成：${out}`);
  process.exit(0);
}

// ---------- run：闸门放行后才执行 ----------
if (sub === 'run') {
  if (stage !== 'READY' || !planOK) {
    console.error(`✗ 闸门未通过：stage=${stage}，plan 审核=${planOK ? '有' : '无'}`);
    console.error('  按 CONVENTIONS.md §5，没有人工确认记录不许执行。');
    console.error(`  请先审核：bash tools/ft tools/qa.mjs campaign review --id=${id}`);
    process.exit(3);
  }
  const extra = rest.slice(rest.indexOf('--') + 1).filter(a => a && a !== '--');
  transition(s, '(system)', 'execute:start', `依据 plan:approve 放行，提交点 ${s.sha}`);
  s.stage = 'EXECUTING';
  writeState(dir, s);
  console.log(`闸门通过，开始执行 ${id}（提交点 ${s.sha}）…`);
  const r = spawnSync(process.execPath, [RUNNER, ...extra], {
    cwd: path.resolve(HERE, '..'), stdio: 'inherit',
    env: { ...process.env, MSYS_NO_PATHCONV: '1', CASELIB_CAMPAIGN: id },
  });
  const ok = r.status === 0;
  transition(s, '(system)', 'execute:finish', ok ? '版本测试进程正常结束' : `版本测试进程退出码 ${r.status}`);
  s.stage = 'WAIT_REPORT_REVIEW';
  s.gates.report = { stage: 'WAIT_REPORT_REVIEW', need: '人 approve --stage=report', by: null };
  writeState(dir, s);
  console.log(`\n执行结束，stage → WAIT_REPORT_REVIEW。报告需人工审核后才能归档。`);
  process.exit(r.status ?? 0);
}

console.error(`未知 campaign 子命令：${sub}\n运行 bash tools/ft tools/qa.mjs campaign help 或看脚本头部用法`);
process.exit(2);
