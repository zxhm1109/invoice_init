// ============================================================================
// 版本测试总报告 · 把 UT + ST(API/UI/静态) + 核心回归 汇总到一份分层报告
// 输入: 一次 run_version_test 的汇总 JSON（含三层结果 + 各自 manifest 路径 + 证据目录）
// 输出: 版本测试总报告.html（单文件，CSS 内嵌，可离线打开；用例与逐条断言明细直接内嵌）
//
// 单独重出报告（不重跑测试，用已有证据）：
//   node tools/report/version_summary.mjs --summary=reports/version/<日期>/<sha>/<时间>/version-summary.json
// 说明：旧版汇总 JSON 里缺少 assertions 时，会自动从同目录 st/、regression/ 的 manifest.json 补齐再渲染。
// ============================================================================
import fs from 'fs';
import path from 'path';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (x) => Number(x) || 0;
const clip = (s, n) => (String(s == null ? '' : s).length > n ? String(s).slice(0, n) + '…' : String(s == null ? '' : s));
const fmtVal = (v) => (v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)));

const VMETA = {
  PASS: { cls: 'pass', txt: 'PASS' },
  DEFECT: { cls: 'warn', txt: 'DEFECT（已知缺陷）' },
  FAIL: { cls: 'fail', txt: 'FAIL' },
  SKIP: { cls: 'skip', txt: 'SKIP' },
};

/** 一条用例的逐断言明细表（期望 / 实测 / 结果） */
function renderAssertions(c) {
  const as = c.assertions || [];
  if (!as.length) {
    // UT 层来自 node:test TAP，只有用例级结论（详见 ut/method-ut.tap）
    if (c.pass !== undefined) {
      return `<div class="empty">${c.pass === false ? '✗' : '✓'} node:test 用例级结论 ${c.pass === false ? 'FAIL' : 'PASS'}（逐条诊断见 <code>ut/method-ut.tap</code>）</div>`;
    }
    return '<div class="empty">该用例未保存逐条断言（旧证据格式，可看同目录 manifest.json）</div>';
  }
  const rows = as.map(a => {
    const ok = a.pass !== false;
    const actual = fmtVal(a.actual);
    return `<tr class="${ok ? '' : 'bad'}">
      <td>${esc(a.name || '')}</td>
      <td class="exp">${esc(clip(fmtVal(a.expected), 120))}</td>
      <td class="act" title="${esc(clip(actual, 800))}">${esc(clip(actual, 160))}</td>
      <td class="rs"><span class="pill ${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span>${a.defect_ref ? `<div class="dref" title="${esc(a.defect_ref)}">${esc(clip(a.defect_ref, 16))}</div>` : ''}</td>
    </tr>`;
  }).join('');
  const p = as.filter(a => a.pass !== false).length;
  return `<table class="at"><thead><tr><th style="width:24%">断言</th><th style="width:14%">期望</th><th>实测</th><th style="width:132px">结果</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="sub" style="padding:6px 12px 2px">断言 ${p} PASS / ${as.length - p} FAIL</div>`;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const imgData = (f) => {
  try { return `data:${MIME[path.extname(f).slice(1).toLowerCase()] || 'image/png'};base64,${fs.readFileSync(f).toString('base64')}`; } catch { return ''; }
};
/** 扫本报告同目录下的 <layer>/ui/*.png，按用例前缀归组（内嵌进 HTML，预览面板也能看） */
const scanUi = (baseDir, layer) => {
  const d = path.join(baseDir, layer, 'ui');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => /\.(png|jpe?g|webp)$/i.test(f)).map(f => path.join(d, f));
};

export function renderVersionSummary(summary, outPath) {
  const { run_id, date, commits, layers, started_at, finished_at, verdict } = summary;
  const BASE_DIR = path.dirname(path.resolve(outPath));
  const UI_FILES = { st: scanUi(BASE_DIR, 'st'), regression: scanUi(BASE_DIR, 'regression') };
  const readRel = (rel) => { try { return fs.readFileSync(path.join(BASE_DIR, String(rel || '')), 'utf8'); } catch { return ''; } };
  const kb = (x) => Math.max(1, Math.round(Buffer.byteLength(String(x || ''), 'utf8') / 1024));
  /** 把证据文件折成页内可展开的纯文本（不用链接，不依赖外部文件） */
  const foldPre = (title, rel, maxH = 240) => {
    const txt = readRel(rel);
    if (!txt) return '<span class="muted">未归档</span>';
    return `<details class="fld"><summary>${esc(title)} · ${kb(txt)} KB</summary><pre class="src" style="max-height:${maxH}px">${esc(txt)}</pre></details>`;
  };
  const L = layers || {};
  const LAYER_ORDER = [
    { key: 'ut', label: 'UT · 方法级单测', desc: 'node:test 原生 runner · 单改动方法输入输出契约（HTTP facade + DB 断言）' },
    { key: 'st', label: 'ST · 提交功能测试', desc: 'API（HTTP+DB 双断言）+ UI（headless Chrome 真实点击）+ 静态（源码核对）' },
    { key: 'regression', label: '核心回归', desc: '20 用例 API+UI 全链路（与 ST 串行执行）' },
  ];
  const pct = (p, t) => t ? Math.round(p / t * 100) : 0;
  const totalPass = LAYER_ORDER.reduce((s, x) => s + num(L[x.key]?.pass), 0);
  const totalAssert = LAYER_ORDER.reduce((s, x) => s + num(L[x.key]?.pass) + num(L[x.key]?.fail), 0);
  const totalCases = LAYER_ORDER.reduce((s, x) => s + (L[x.key]?.cases || []).length, 0);

  const cards = LAYER_ORDER.map(x => {
    const d = L[x.key] || {};
    const pass = num(d.pass), fail = num(d.fail), skip = num(d.skip || 0), defect = num(d.defect || 0);
    const hard = num(d.hard_fail != null ? d.hard_fail : fail);   // 硬失败=verdict FAIL；DEFECT 是已知缺陷不算
    const has = d.ran;
    const st = !has ? '未执行' : (hard === 0 ? (defect ? '通过（含已知缺陷）' : '通过') : '有失败');
    const cls = !has ? 'skip' : (hard === 0 ? (defect ? 'passd' : 'pass') : 'fail');
    const as = d.assert_text || `${pass}/${pass + fail} 断言`;
    return `<div class="card ${cls}">
      <div class="ct">${esc(x.label)}</div>
      <div class="cd">${esc(x.desc)}</div>
      <div class="cm">${has ? `<b>${pass}</b> PASS${fail ? ` · <b class="rx">${fail}</b> FAIL` : ''}${skip ? ` · ${skip} SKIP` : ''}${defect ? ` · ${defect} DEFECT` : ''}` : '<span class="muted">本次未执行</span>'}</div>
      <div class="cs">${esc(st)} · ${esc(as)}</div>
      ${d.evidence ? `<div class="ce">证据 <code>${esc(d.evidence)}</code></div>` : ''}
      ${d.report ? `<div class="ce">明细报告全文已内嵌 ↓ 见〈附录〉</div>` : ''}
    </div>`;
  }).join('');

  const rows = LAYER_ORDER.map(x => {
    const d = L[x.key] || {};
    const pass = num(d.pass), fail = num(d.fail);
    const p = pct(pass, pass + fail);
    return `<tr>
      <td><b>${esc(x.label)}</b><div class="sub">${esc(x.desc)}</div></td>
      <td>${d.ran ? `${pass} / ${pass + fail}` : '-'}</td>
      <td><div class="bar"><i style="width:${d.ran ? p : 0}%"></i></div></td>
      <td>${d.ran ? `${p}%` : '-'}</td>
      <td><span class="pill ${!d.ran ? 'skip' : (num(d.hard_fail != null ? d.hard_fail : fail) === 0 ? 'pass' : 'fail')}">${!d.ran ? '未执行' : (num(d.hard_fail != null ? d.hard_fail : fail) === 0 ? '通过' : '有失败')}</span></td>
    </tr>`;
  }).join('');

  // ---------- 用例明细（按层，逐条可展开看断言）----------
  const caseSections = LAYER_ORDER.map(x => {
    const d = L[x.key] || {};
    if (!d.ran) return `<h3>${esc(x.label)} <span class="sub">本次未执行</span></h3>`;
    const cs = d.cases || [];
    if (!cs.length) return `<h3>${esc(x.label)}</h3><div class="empty">该层没有保存用例清单（看证据目录 <code>${esc(d.evidence || '')}</code> 里的 manifest.json）</div>`;
    const items = cs.map(c => {
      const v = x.key === 'ut' ? (c.pass === false ? 'FAIL' : 'PASS') : (c.verdict || 'PASS');
      const meta = VMETA[v] || { cls: 'skip', txt: v || '-' };
      const as = c.assertions || [];
      const okN = as.length ? as.filter(a => a.pass !== false).length : (v === 'FAIL' ? 0 : 1);
      const tot = as.length || 1;
      const open = (v === 'FAIL' || v === 'DEFECT') ? ' open' : '';
      const shots = (UI_FILES[x.key] || []).filter(f => path.basename(f).startsWith(String(c.id || '') + '-'));
      const shotHtml = shots.length
        ? `<div class="shots">${shots.map(f => `<figure><img src="${imgData(f)}" alt="${esc(path.basename(f))}"><figcaption>${esc(path.basename(f))}</figcaption></figure>`).join('')}</div>`
        : '';
      return `<details class="case"${open}>
        <summary><span class="cid">${esc(c.id || 'CASE')}</span><span class="cname">${esc(c.name || '')}</span>
          ${shots.length ? '<span class="pill ui">含 UI 截图</span>' : ''}<span class="pill ${meta.cls}">${esc(meta.txt)}</span><span class="cas">断言 ${okN}/${tot}</span></summary>
        ${renderAssertions(c)}
        ${shotHtml}
      </details>`;
    }).join('');
    const layerBrief = x.key === 'ut'
      ? `${cs.length} 用例 · ${num(d.pass)}/${num(d.pass) + num(d.fail)} 通过（node:test TAP）`
      : `${cs.length} 用例 · ${num(d.pass)}/${num(d.pass) + num(d.fail)} 断言`;
    return `<h3>${esc(x.label)} <span class="sub">· ${esc(layerBrief)}</span></h3>
      <div class="casewrap">${items}</div>`;
  }).join('');

  const caseBlock = `<h2>本次测试用例与断言明细（共 ${totalCases} 条用例 · 点标题展开期望/实测）</h2>
<div class="hint">默认展开 FAIL / DEFECT 的用例；每条用例下面就是它跑了哪些断言、期望值是多少、实际返回什么。<br>
这里只列<strong>本次实际执行</strong>的用例；完整用例库（YAML API/UI/E2E + ST，共 792 条）用 <code>bash tools/ft tools/qa.mjs cases list</code> 查。</div>
${caseSections}`;

  // ---------- 资产归档（与用例清单区分开）----------
  const assetRows = LAYER_ORDER.filter(x => L[x.key]?.assets).map(x => {
    const a = L[x.key].assets;
    return `<tr>
      <td><b>${esc(x.label)}</b></td>
      <td><code>${esc(a.script)}</code><div class="sub">SHA256 ${esc((a.script_sha256 || '').slice(0, 20))}…</div></td>
      <td>${num(a.case_count)}</td>
      <td>${num(a.evidence_count)}</td>
      <td>${foldPre('asset-manifest.json', a.manifest)}</td>
      <td>${foldPre('脚本源码', a.snapshot)}</td>
    </tr>`;
  }).join('');
  const assetBlock = assetRows ? `<h2>测试资产归档（脚本快照 + 证据指纹，不是用例清单）</h2>
<div class="hint">这一节是给追溯用的：本层跑的哪个脚本、脚本 SHA256、用了多少用例、留了多少证据文件。想看具体用例请看上面「本次测试用例与断言明细」。</div>
<table><thead><tr><th>层</th><th>脚本资产</th><th>用例</th><th>证据文件</th><th>资产清单（已内嵌）</th><th>脚本源码（已内嵌）</th></tr></thead><tbody>${assetRows}</tbody></table>` : '';

  // ---------- 附录：子报告全文内嵌（彻底去掉外部链接，单文件自解释）----------
  const subReports = LAYER_ORDER.filter(x => L[x.key]?.report).map(x => {
    const rel = String(L[x.key].report || '');
    const raw = readRel(rel);
    return { key: x.key, label: x.label, rel, raw, size: kb(raw), b64: raw ? Buffer.from(raw, 'utf8').toString('base64') : '' };
  });
  const utEvidence = [
    ['UT 执行日志 method-ut.tap', 'ut/method-ut.tap'],
    ['UT 汇总 summary.json', 'ut/summary.json'],
    ['UT 资产清单 asset-manifest.json', 'ut/asset-manifest.json'],
  ].map(([t, r]) => foldPre(t, r, 320)).join('');
  const subIndexRows = LAYER_ORDER.map(x => {
    const sd = subReports.find(v => v.key === x.key && v.raw);
    if (sd) return `<tr><td><b>${esc(x.label)}</b></td><td>已内嵌，下方展开即看 · <code>${esc(sd.rel)}</code></td><td>${sd.size} KB</td></tr>`;
    if (x.key === 'ut') return `<tr><td><b>${esc(x.label)}</b></td><td>无单独 HTML 报告；TAP / summary 证据已内嵌在下</td><td>-</td></tr>`;
    return `<tr><td><b>${esc(x.label)}</b></td><td><span class="muted">本次未产出子报告</span></td><td>-</td></tr>`;
  }).join('');
  const appendixBlock = `<h2>附录 · 各层明细报告全文（已内嵌，不需要外部文件或本地服务）</h2>
<div class="hint">明细报告的完整正文（含 UI 截图、请求响应原文）已经打包进本页：<b>展开即渲染</b>，不需要另开窗口、不需要任何服务。想单独留档可点「下载 .html」。</div>
<table class="plain"><thead><tr><th style="width:170px">层</th><th>明细报告</th><th style="width:86px">大小</th></tr></thead><tbody>${subIndexRows}</tbody></table>
${utEvidence ? `<div class="appxplain"><div class="appxhd">UT · 方法级单测证据</div>${utEvidence}</div>` : ''}
${subReports.filter(v => v.raw).map(v => `<details class="appx">
  <summary>展开 ${esc(v.label)} 明细报告全文 · ${v.size} KB</summary>
  <div class="appxbar"><button type="button" data-dl="sub-${esc(v.key)}" data-name="${esc(path.basename(v.rel))}">下载 ${esc(path.basename(v.rel))}</button>
    <span class="fpath">原文件：${esc(path.join(BASE_DIR, v.rel))}</span></div>
  <div class="frame" data-tpl="sub-${esc(v.key)}"></div>
</details>`).join('')}
${subReports.filter(v => v.b64).map(v => `<script type="text/plain" id="sub-${v.key}">${v.b64}</script>`).join('')}`;

  // ---------- 提交盘点 ----------
  const cs = summary.commit_scan;
  const commitRows = cs ? ['backend', 'frontend'].flatMap(sys =>
    (cs.untested?.[sys] || []).map(c => `<tr><td><b>${sys}</b></td><td><code>${esc(c.sha)}</code></td><td>${esc(c.date)}</td><td>${esc(c.author || '')}</td><td>${esc(c.subject)}</td><td><span class="pill fail">未测</span></td></tr>`)
  ).join('') : '';
  const commitBlock = cs ? `<h2>提交盘点（区间 ${esc(cs.since)} · 脚本自动 fetch + 比对 ${num(cs.archives_scanned)} 份归档）</h2>
<table><thead><tr><th>仓库</th><th>提交</th><th>时间</th><th>作者</th><th>说明</th><th>状态</th></tr></thead><tbody>${commitRows || '<tr><td colspan="6" class="muted">区间内提交均已测或无提交</td></tr>'}</tbody></table>
<div class="sub" style="margin-top:6px">明细证据 <code>${esc(cs.evidence || 'commit-scan.json')}</code> · 重新盘点：<code>bash tools/ft tools/functional/scan_commits.mjs</code></div>` : '';

  const notes = (summary.notes || []).map(n => `<li>${esc(n)}</li>`).join('');

  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>版本测试总报告 · ${esc(run_id)}</title>
<style>
:root{--bg:#f7f8fa;--card:#fff;--tx:#1f2329;--tx2:#5f6b7a;--line:#e4e8ee;--ok:#16a34a;--okbg:#e9f7ef;--bad:#dc2626;--badbg:#fdecec;--warn:#b45309;--warnbg:#fdf3e2}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.65 -apple-system,"Segoe UI",Roboto,"Microsoft YaHei",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:32px 24px 64px}
h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:32px 0 10px;padding-left:10px;border-left:3px solid #2563b8}
h3{font-size:14px;margin:22px 0 10px;color:var(--tx)}
.hd{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;flex-wrap:wrap}
.meta{color:var(--tx2);font-size:12.5px}.meta code{background:#eef1f5;padding:1px 6px;border-radius:4px}
.vd{display:inline-block;padding:6px 16px;border-radius:20px;font-weight:600;font-size:14px}
.vd.pass{background:var(--okbg);color:var(--ok)}.vd.fail{background:var(--badbg);color:var(--bad)}.vd.warn{background:var(--warnbg);color:var(--warn)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:22px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
.kpi .k{color:var(--tx2);font-size:12px}.kpi .v{font-size:26px;font-weight:600;margin:2px 0}.kpi .s{color:var(--tx2);font-size:11.5px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;border-top:3px solid #9ca3af}
.card.pass{border-top-color:var(--ok)}.card.passd{border-top-color:#d9a406}.card.fail{border-top-color:var(--bad)}.card.skip{border-top-color:#c8cdd4}
.card .ct{font-size:15px;font-weight:600;margin-bottom:4px}.card .cd{color:var(--tx2);font-size:12px;min-height:38px}
.card .cm{margin:12px 0 4px;font-size:13px}.card .cm b{font-size:17px;color:var(--ok)}.card .cm b.rx{color:var(--bad)}
.card .cs{color:var(--tx2);font-size:12px}.card .ce{font-size:11.5px;color:var(--tx2);margin-top:8px;word-break:break-all}
.card .ce code{background:#eef1f5;padding:1px 5px;border-radius:4px}
.card .cl{display:inline-block;margin-top:10px;color:#2563b8;text-decoration:none;font-size:12.5px}
.muted{color:#9ca3af}td a{color:#2563b8;text-decoration:none}td code{background:#eef1f5;padding:1px 5px;border-radius:4px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{padding:11px 14px;text-align:left;border-bottom:1px solid var(--line);font-size:13px}th{background:#f0f3f7;color:var(--tx2);font-weight:500}
tr:last-child td{border-bottom:none}.sub{color:var(--tx2);font-size:11.5px;margin-top:2px}
.bar{height:8px;background:#eef1f5;border-radius:5px;overflow:hidden;min-width:100px}.bar i{display:block;height:100%;background:var(--ok)}
.pill{padding:2px 10px;border-radius:10px;font-size:11.5px;white-space:nowrap}.pill.pass{background:var(--okbg);color:var(--ok)}.pill.fail{background:var(--badbg);color:var(--bad)}.pill.warn{background:var(--warnbg);color:var(--warn)}.pill.skip{background:#eef1f5;color:var(--tx2)}.pill.ui{background:#e8efff;color:#2451b8}
ul{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 14px 14px 34px;color:var(--tx2);font-size:12.5px}
.hint{color:var(--tx2);font-size:12px;margin:-2px 0 12px}
.casewrap{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
details.case{border-bottom:1px solid var(--line)}
details.case:last-child{border-bottom:none}
details.case>summary{cursor:pointer;padding:11px 14px;display:flex;align-items:center;gap:10px;list-style:none}
details.case>summary::-webkit-details-marker{display:none}
details.case>summary:hover{background:#f7f9fc}
details.case>summary::before{content:"▸";color:#9aa4b2;font-size:11px;width:10px;display:inline-block}
details.case[open]>summary::before{content:"▾"}
.cid{font-family:ui-monospace,Consolas,monospace;font-size:12px;color:#2563b8;background:#eef4ff;padding:1px 7px;border-radius:5px;white-space:nowrap}
.cname{flex:1;font-size:13px}
.cas{color:var(--tx2);font-size:11.5px;white-space:nowrap}
table.at{border:none;border-radius:0;background:#fbfcfe;margin:0;table-layout:fixed}
table.at th{background:#f2f5f9;font-size:11.5px;padding:8px 12px}
table.at td{padding:8px 12px;font-size:12px;vertical-align:top;word-break:break-word}
table.at td.exp{color:var(--tx2)}
table.at td.act{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:#334155;word-break:break-word;overflow-wrap:anywhere;line-height:1.5}
table.at tr.bad td{background:#fff7f7}
table.at td.rs{white-space:normal}
.dref{margin-top:4px;font-size:10.5px;color:var(--warn);background:var(--warnbg);border-radius:4px;padding:1px 5px;display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
table.plain td code{word-break:break-all}
.shots{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;padding:6px 12px 14px;background:#fbfcfe}
.shots figure{margin:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#fff}
.shots img{display:block;width:100%;height:auto}
.shots figcaption{font-size:11px;color:var(--tx2);padding:5px 8px;border-top:1px solid var(--line)}
.empty{padding:12px 14px;color:var(--tx2);font-size:12px;background:#fbfcfe}
.appx{border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:10px 0;background:#fff}
.appx summary{cursor:pointer;padding:11px 14px;background:#f0f3f7;font-size:13px;font-weight:500;list-style:none}
.appx summary::-webkit-details-marker{display:none}
.appx summary::before{content:"▸ ";color:#9aa4b2}
.appx[open] summary::before{content:"▾ "}
.appxbar{display:flex;align-items:center;gap:12px;padding:8px 14px;border-top:1px solid var(--line);flex-wrap:wrap}
.appxbar button{font:inherit;font-size:12px;padding:4px 12px;border:1px solid #c9d3e3;background:#f7f9fc;color:#2451b8;border-radius:6px;cursor:pointer}
.appxbar button:hover{background:#eef4ff}
.appxbar .fpath{font-size:11px;color:var(--tx2);word-break:break-all}
.frame{background:#fff}
.frame iframe{display:block;width:100%;height:880px;border:0;border-top:1px solid var(--line)}
.appxplain{border:1px solid var(--line);border-radius:10px;margin:10px 0;padding:0 14px 12px;background:#fff}
.appxplain .appxhd{padding:11px 0;font-size:13px;font-weight:500}
details.fld{margin:6px 0}
details.fld summary{cursor:pointer;font-size:12px;color:#2451b8;list-style:none}
details.fld summary::-webkit-details-marker{display:none}
details.fld summary::before{content:"▸ ";color:#9aa4b2}
details.fld[open] summary::before{content:"▾ "}
pre.src{background:#f6f8fb;border:1px solid var(--line);border-radius:8px;padding:10px 12px;font-size:11px;line-height:1.5;overflow:auto;white-space:pre-wrap;word-break:break-word;margin:6px 0 0;max-width:100%}
table.plain{table-layout:fixed}
.foot{margin-top:28px;color:var(--tx2);font-size:11.5px;text-align:center}
</style></head><body><div class="wrap">
<div class="hd">
  <div><h1>版本测试总报告</h1>
    <div class="meta">配置档位 <code>${esc(summary.profile || '-')}</code>${summary.tester ? `（测试人 ${esc(summary.tester)}）` : ''}${summary.systems ? ` · 系统 ${esc(Object.entries(summary.systems).filter(([, v]) => v.enabled).map(([k]) => k).join('+') || '-')}` : ''} · run_id <code>${esc(run_id)}</code> · ${esc(date)} · backend <code>${esc(commits?.backend?.sha || '-')}</code> / frontend <code>${esc(commits?.frontend?.sha || '-')}</code><br>
    开始 ${esc(started_at)} · 结束 ${esc(finished_at)}</div></div>
  <div class="vd ${verdict === 'FAIL' ? 'fail' : (verdict === 'PASS*' ? 'warn' : 'pass')}">${verdict === 'FAIL' ? '有失败' : (verdict === 'PASS*' ? '通过（含已知缺陷）' : '全部通过')}</div>
</div>
<div class="kpis">
  <div class="kpi"><div class="k">断言总数</div><div class="v">${totalAssert}</div><div class="s">三层合计</div></div>
  <div class="kpi"><div class="k">断言通过</div><div class="v" style="color:var(--ok)">${totalPass}</div><div class="s">${pct(totalPass, totalAssert)}% 通过率</div></div>
  <div class="kpi"><div class="k">用例数</div><div class="v">${totalCases}</div><div class="s">UT / ST / 回归</div></div>
  <div class="kpi"><div class="k">执行方式</div><div class="v" style="font-size:15px">串行</div><div class="s">UT→ST→回归（禁并行）</div></div>
</div>
<h2>分层结果</h2>
<div class="cards">${cards}</div>
<h2>覆盖汇总</h2>
<table><thead><tr><th>测试层</th><th>通过/总数</th><th>通过率</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table>
${caseBlock}
${appendixBlock}
${assetBlock}
${commitBlock}
${notes ? '<h2>说明</h2><ul>' + notes + '</ul>' : ''}
<div class="foot">版本测试统一入口 · UT + ST + 核心回归一次执行 · 证据按 日期/提交/时间 归档</div>
</div>
<script>
(function () {
  var b64 = function (str) {
    var bin = atob(str), n = bin.length, u8 = new Uint8Array(n);
    for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(u8);
  };
  var src = function (id) {
    var el = document.getElementById(id);
    return el ? b64(el.textContent.trim()) : '';
  };
  // 子报告：展开时才注入，避免一次性渲染上 MB 内容
  Array.prototype.forEach.call(document.querySelectorAll('details.appx'), function (d) {
    d.addEventListener('toggle', function () {
      if (!d.open) return;
      var box = d.querySelector('.frame');
      if (!box || box.firstChild) return;
      var html = src(box.getAttribute('data-tpl'));
      if (!html) return;
      var f = document.createElement('iframe');
      f.setAttribute('title', (d.querySelector('summary') || {}).textContent || '明细报告');
      f.srcdoc = html;
      box.appendChild(f);
    });
  });
  // 下载：从页内 base64 还原成 .html 存盘，不依赖任何外部文件
  Array.prototype.forEach.call(document.querySelectorAll('button[data-dl]'), function (b) {
    b.addEventListener('click', function () {
      var html = src(b.getAttribute('data-dl'));
      if (!html) return;
      var url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      var a = document.createElement('a');
      a.href = url; a.download = b.getAttribute('data-name') || 'report.html';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    });
  });
})();
</script>
</body></html>`;
  fs.writeFileSync(outPath, html);
  return outPath;
}

// ---------------------------------------------------------------------------
// CLI：用已有证据重出报告（不重跑测试）
//   node tools/report/version_summary.mjs --summary=<...>/version-summary.json [--out=<路径>]
// ---------------------------------------------------------------------------
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('version_summary.mjs')) {
  const argv = process.argv.slice(2);
  const arg = (k, d) => { const p = argv.find(x => x.startsWith(k + '=')); return p ? p.slice(k.length + 1) : d; };
  const summaryPath = arg('--summary', argv.find(x => !x.startsWith('--')) || '');
  if (!summaryPath || !fs.existsSync(summaryPath)) {
    console.error('用法: node tools/report/version_summary.mjs --summary=<version-summary.json> [--out=<html>]');
    process.exit(2);
  }
  const dir = path.dirname(path.resolve(summaryPath));
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  // 富化：旧汇总缺 assertions 时，从同目录 st/、regression/ 的 manifest.json 补齐
  for (const key of ['st', 'regression']) {
    const mp = path.join(dir, key, 'manifest.json');
    if (!fs.existsSync(mp)) continue;
    let man;
    try { man = JSON.parse(fs.readFileSync(mp, 'utf8')); } catch { continue; }
    const byId = new Map((man.cases || []).map(c => [c.case_id || c.id, c]));
    for (const c of (summary.layers?.[key]?.cases || [])) {
      const m = byId.get(c.id);
      if (m && (!c.assertions || !c.assertions.length)) c.assertions = m.assertions || [];
    }
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  const out = arg('--out', '') || path.join(dir, '版本测试总报告.html');
  renderVersionSummary(summary, out);
  console.log('re-rendered:', out);
}
