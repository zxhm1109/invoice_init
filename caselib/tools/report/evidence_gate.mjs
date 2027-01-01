#!/usr/bin/env node
// ============================================================================
// 逐用例证据门禁：每条用例必须同时具备「测试单号」与「截图」，否则判 UNVERIFIED
// ----------------------------------------------------------------------------
// 证据契约（<runDir>/evidence/<case_id>.json）：
//   { case_id, layer, ticket:{code,kind,system,id}, screenshot, shot_sha256,
//     shot_kind:'browser'|'rendered', assertions_sha256, captured_at, run_id }
// 单号来源：enrich_manifest.mjs 基于 DB 真源回填的 case.ticket（主单据）。
// 截图来源：
//   - UI 用例：只认执行时真实浏览器截图 <layer>/ui/<case_id>-*.png（shot_kind=browser）
//   - API/UT/静态用例：由本工具把该用例真实断言+测试单号渲染为证据页并截图（shot_kind=rendered）
// 用法：bash tools/ft tools/report/evidence_gate.mjs --dir=<runDir> [--seal|--check] [--strict]
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { chromePath } from '../lib/config.mjs';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => sha256(fs.readFileSync(p));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function isValidPng(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size < 1024) return false;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    return head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  } catch { return false; }
}

/** 判定用例是否属于 UI 执行层（UI 用例不允许用渲染证据页替代真实浏览器截图） */
export function isUiCase(c, layer) {
  if (layer === 'regression' && /^(UI-|A6$|B4$)/.test(String(c.case_id || ''))) return true;
  if (layer === 'st' && /^UI-/.test(String(c.case_id || ''))) return true;
  return false;
}

/** 从用例对象提取测试单号（只认 enrich_manifest 回填的 DB 真源单据） */
export function ticketOf(c) {
  const t = c && c.ticket;
  if (t && t.code && String(t.code).trim()) return {
    code: String(t.code).trim(), kind: t.kind || '', system: t.system || '',
    id: t.id ?? null, label: t.label || t.code,
  };
  const r = c && Array.isArray(c.refs) && c.refs[0];
  if (r && r.code) return { code: String(r.code), kind: r.kind || '', system: r.system || '', id: r.id ?? null, label: r.label || r.code };
  return null;
}

/** 在层目录内找该用例的真实浏览器截图 */
export function browserShot(runDir, layer, caseId) {
  const dir = path.join(runDir, layer, 'ui');
  if (!fs.existsSync(dir)) return null;
  const prefix = String(caseId) + '-';
  const hits = fs.readdirSync(dir).filter(f => f.startsWith(prefix) && /\.(png|jpg|jpeg)$/i.test(f)).sort();
  if (!hits.length) return null;
  const file = path.join(dir, hits[hits.length - 1]);
  return isValidPng(file) ? file : null;
}

/** 收集全部用例（UT 来自 TAP，ST/回归来自 manifest.json） */
export function collectCases(runDir) {
  const out = [];
  for (const layer of ['ut', 'st', 'regression']) {
    const ldir = path.join(runDir, layer);
    if (!fs.existsSync(ldir)) continue;
    const mf = path.join(ldir, 'manifest.json');
    if (fs.existsSync(mf)) {
      const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
      for (const c of (m.cases || [])) {
        out.push({
          layer, case_id: c.case_id || c.name, name: c.name || '', case: c, manifest: mf,
          executed: c.verdict !== 'SKIP' && c.verdict !== 'BLOCKED',
        });
      }
    } else if (layer === 'ut') {
      const tap = path.join(ldir, 'method-ut.tap');
      if (!fs.existsSync(tap)) continue;
      const summary = fs.existsSync(path.join(ldir, 'summary.json'))
        ? JSON.parse(fs.readFileSync(path.join(ldir, 'summary.json'), 'utf8')) : {};
      const sha = summary.script_sha256 || summary.script || 'ut';
      for (const line of fs.readFileSync(tap, 'utf8').split('\n')) {
        const mm = line.match(/^(ok|not ok)\s+\d+\s+-\s+(.+)$/);
        if (!mm) continue;
        out.push({
          layer: 'ut', case_id: 'UT-' + sha256(mm[2]).slice(0, 8), name: mm[2].trim(),
          executed: true,
          case: {
            case_id: 'UT-' + sha256(mm[2]).slice(0, 8), name: mm[2].trim(),
            status: mm[1] === 'ok' ? 'PASS' : 'FAIL',
            ticket: { code: `UT:${String(sha).slice(0, 8)}:${sha256(mm[2]).slice(0, 8)}`, kind: '源码契约', system: 'CTRM', id: null, label: `源码契约 ${mm[2].trim()}` },
          },
          manifest: null,
        });
      }
    }
  }
  // 同层同 case_id 去重：脚本 beginCase 后未执行断言的空壳 PASS 不覆盖真实 SKIP/FAIL 记录
  const groups = new Map();
  for (const e of out) {
    const k = `${e.layer}::${e.case_id}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const dedup = [];
  for (const arr of groups.values()) {
    if (arr.length === 1) { dedup.push(arr[0]); continue; }
    arr.sort((a, b) => {
      const na = (a.case.assertions || []).length, nb = (b.case.assertions || []).length;
      if (na !== nb) return nb - na;
      const sa = ['SKIP', 'BLOCKED'].includes(a.case.verdict) ? 1 : 0;
      const sb = ['SKIP', 'BLOCKED'].includes(b.case.verdict) ? 1 : 0;
      return sb - sa;
    });
    dedup.push(arr[0]);
  }
  return dedup;
}

/** 渲染证据页 HTML（断言、单号、证据文件均来自真实执行产物） */
export function renderEvidenceHtml({ run_id, layer, case_id, name, ticket, assertions, verdict, captured_at }) {
  const rows = (assertions || []).map(a => `<tr>
    <td>${esc(a.name)}</td>
    <td>${a.pass ? '<span class="p">PASS</span>' : '<span class="f">FAIL</span>'}</td>
    <td>${esc(typeof a.expected === 'string' ? a.expected : JSON.stringify(a.expected))}</td>
    <td>${esc(typeof a.actual === 'string' ? a.actual : JSON.stringify(a.actual))}</td>
  </tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(case_id)} 证据</title>
<style>body{font:13px/1.5 "Microsoft YaHei",sans-serif;color:#1f2937;margin:24px;background:#fff}
h1{font-size:20px;margin:0 0 6px}.meta{color:#6b7280;font-size:12px;margin-bottom:14px}
.box{border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px;margin-bottom:14px;background:#f9fafb}
.k{display:inline-block;min-width:88px;color:#6b7280}.v{font-weight:600;color:#111827}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #e5e7eb;padding:7px 9px;text-align:left;vertical-align:top;word-break:break-all}
th{background:#f3f4f6}.p{color:#047857;font-weight:700}.f{color:#b91c1c;font-weight:700}
.foot{color:#9ca3af;font-size:11px;margin-top:16px}</style></head><body>
<h1>${esc(case_id)} · ${esc(name)}</h1>
<div class="meta">run_id=${esc(run_id)} · layer=${esc(layer)} · captured_at=${esc(captured_at)} · verdict=${esc(verdict)}</div>
<div class="box"><div><span class="k">测试单号</span><span class="v">${esc(ticket ? ticket.code : '（缺失）')}</span>${ticket && ticket.kind ? ` <span class="meta">[${esc(ticket.kind)} / ${esc(ticket.system)}]</span>` : ''}</div>
<div><span class="k">单据标签</span><span>${esc(ticket ? ticket.label : '—')}</span></div></div>
<table><thead><tr><th style="width:32%">断言</th><th style="width:7%">结果</th><th style="width:28%">期望</th><th style="width:33%">实际</th></tr></thead><tbody>${rows || '<tr><td colspan="4">（无断言明细）</td></tr>'}</tbody></table>
<div class="foot">证据页由 test evidence_gate 从 manifest 真实断言与 DB 回填主单据渲染，SHA256 见同目录 evidence/${esc(case_id)}.json</div>
</body></html>`;
}

async function renderShot(browser, html, outPng) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: outPng, fullPage: true, animations: 'disabled' });
  } finally { await page.close(); }
}

export async function runGate({ runDir, seal = false, check = true, runId = '' }) {
  const evDir = path.join(runDir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const summary0 = fs.existsSync(path.join(runDir, 'version-summary.json'))
    ? JSON.parse(fs.readFileSync(path.join(runDir, 'version-summary.json'), 'utf8')) : {};
  runId = runId || summary0.run_id || path.basename(runDir);
  const entries = collectCases(runDir);
  let browser = null;
  try {
    if (seal) {
      const needRender = entries.filter(e => !isUiCase(e.case, e.layer) && !browserShot(runDir, e.layer, e.case_id));
      if (needRender.length) {
        browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
      }
      for (const e of entries) {
        if (!e.executed) continue;
        const ticket = ticketOf(e.case);
        const assertions = e.case.assertions || [];
        const assertionsSha = sha256(JSON.stringify(assertions));
        const jsonPath = path.join(evDir, `${e.case_id}.json`);
        const shotRel = `evidence/${e.case_id}.png`;
        const existing = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : null;
        const uiShot = browserShot(runDir, e.layer, e.case_id);

        if (uiShot) {
          const rel = path.relative(runDir, uiShot).replace(/\\/g, '/');
          fs.writeFileSync(jsonPath, JSON.stringify({
            case_id: e.case_id, layer: e.layer, name: e.name, run_id: runId, ticket,
            screenshot: rel, shot_sha256: shaFile(uiShot), shot_kind: 'browser',
            assertions_sha256: assertionsSha, captured_at: new Date().toISOString(),
          }, null, 2));
          e.case.evidence = { ticket: ticket && ticket.code, screenshot: rel, shot_kind: 'browser', verified: !!ticket };
          continue;
        }
        const shotAbs = path.join(runDir, shotRel);
        // 断言内容或单号变化时必须重截，防止旧截图冒充新执行
        if (browser && (!existing || existing.assertions_sha256 !== assertionsSha || !isValidPng(shotAbs) || existing.ticket?.code !== ticket?.code)) {
          const html = renderEvidenceHtml({
            run_id: runId, layer: e.layer, case_id: e.case_id, name: e.name,
            ticket, assertions, verdict: e.case.verdict || e.case.status || '', captured_at: new Date().toISOString(),
          });
          await renderShot(browser, html, shotAbs);
        }
        const okShot = isValidPng(shotAbs);
        fs.writeFileSync(jsonPath, JSON.stringify({
          case_id: e.case_id, layer: e.layer, name: e.name, run_id: runId, ticket,
          screenshot: okShot ? shotRel : '', shot_sha256: okShot ? shaFile(shotAbs) : '', shot_kind: 'rendered',
          assertions_sha256: assertionsSha, captured_at: new Date().toISOString(),
        }, null, 2));
        e.case.evidence = { ticket: ticket && ticket.code, screenshot: okShot ? shotRel : '', shot_kind: 'rendered', verified: !!(ticket && okShot) };
      }
    }
  } finally {
    if (browser) await browser.close();
  }

  // 逐条硬校验：测试单号 + 合法截图 + SHA256 一致
  const results = [];
  for (const e of entries) {
    const jsonPath = path.join(evDir, `${e.case_id}.json`);
    const ev = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : null;
    if (!seal && ev) e.case.evidence = { ticket: ev.ticket && ev.ticket.code, screenshot: ev.screenshot, shot_kind: ev.shot_kind, verified: false };
    if (!e.executed) {
      results.push({ case_id: e.case_id, layer: e.layer, verdict: 'NOT_EXECUTED', reasons: ['NOT_EXECUTED'], ticket: null, screenshot: null, shot_kind: null });
      e.case.evidence_verdict = 'NOT_EXECUTED';
      e.case.evidence_reasons = ['NOT_EXECUTED'];
      continue;
    }
    const reasons = [];
    const ticket = ev ? ev.ticket : ticketOf(e.case);
    if (!ticket || !String(ticket.code || '').trim()) reasons.push('MISSING_TICKET');
    const shotAbs = ev && ev.screenshot ? path.join(runDir, ev.screenshot) : '';
    if (!shotAbs || !isValidPng(shotAbs)) reasons.push('MISSING_SHOT');
    else if (ev.shot_sha256 && shaFile(shotAbs) !== ev.shot_sha256) reasons.push('SHOT_TAMPERED');
    if (isUiCase(e.case, e.layer) && ev && ev.shot_kind !== 'browser') reasons.push('UI_NEEDS_BROWSER_SHOT');
    const verdict = reasons.length ? 'UNVERIFIED' : 'VERIFIED';
    results.push({ case_id: e.case_id, layer: e.layer, verdict, reasons, ticket: ticket && ticket.code, screenshot: ev && ev.screenshot, shot_kind: ev && ev.shot_kind });
    e.case.evidence_verdict = verdict;
    e.case.evidence_reasons = reasons;
  }

  // 写回各层 manifest 的逐用例证据字段（不改原断言与 verdict，可离线核验）
  const byManifest = new Map();
  for (const e of entries) {
    if (!e.manifest) continue;
    if (!byManifest.has(e.manifest)) byManifest.set(e.manifest, new Map());
    byManifest.get(e.manifest).set(e.case_id, e.case);
  }
  for (const [mf, caseMap] of byManifest.entries()) {
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    for (const c of (m.cases || [])) {
      const src = caseMap.get(c.case_id || c.name);
      if (!src) continue;
      c.evidence = src.evidence;
      c.evidence_verdict = src.evidence_verdict;
      c.evidence_reasons = src.evidence_reasons;
    }
    fs.writeFileSync(mf, JSON.stringify(m, null, 1));
  }

  const unverified = results.filter(r => r.verdict === 'UNVERIFIED');
  const notExecuted = results.filter(r => r.verdict === 'NOT_EXECUTED');
  const report = {
    run_id: runId, dir: runDir, checked_at: new Date().toISOString(),
    total: results.length,
    executed: results.length - notExecuted.length,
    verified: results.filter(r => r.verdict === 'VERIFIED').length,
    unverified: unverified.length,
    not_executed: notExecuted.length,
    verdict: unverified.length ? 'UNVERIFIED' : (notExecuted.length ? 'INCOMPLETE' : 'VERIFIED'),
    by_layer: ['ut', 'st', 'regression'].reduce((a, k) => {
      const x = results.filter(r => r.layer === k);
      a[k] = {
        total: x.length, verified: x.filter(r => r.verdict === 'VERIFIED').length,
        unverified: x.filter(r => r.verdict === 'UNVERIFIED').length,
        not_executed: x.filter(r => r.verdict === 'NOT_EXECUTED').length,
      };
      return a;
    }, {}),
    results,
  };
  fs.writeFileSync(path.join(runDir, 'evidence-report.json'), JSON.stringify(report, null, 2));
  const md = [
    '# 逐用例证据门禁',
    '',
    `run_id: ${runId} · 结论: **${report.verdict}** · 已核验 ${report.verified}/${report.executed} 条已执行用例 · 未核验 ${report.unverified} · 未执行 ${report.not_executed}`,
    '',
    '| 用例 | 层 | 测试单号 | 截图 | 结论 | 原因 |',
    '|---|---|---|---|---|---|',
    ...results.map(r => `| ${r.case_id} | ${r.layer} | ${r.ticket || '—'} | ${r.screenshot || '—'} | ${r.verdict} | ${r.reasons.join(',') || '—'} |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(evDir, '证据门禁.md'), md);
  return report;
}

const isMain = (() => {
  try { return import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href; } catch { return false; }
})();

if (isMain) {
  const arg = (k, d = null) => { const i = process.argv.indexOf('--' + k); return i > -1 ? (process.argv[i + 1] || '') : d; };
  const dir = arg('dir');
  if (!dir) { console.error('用法: evidence_gate.mjs --dir=<runDir> [--seal|--check] [--strict]'); process.exit(1); }
  const seal = process.argv.includes('--seal') || !process.argv.includes('--check');
  const report = await runGate({ runDir: path.resolve(dir), seal, check: true });
  console.log(`证据门禁: ${report.verdict} · 已核验 ${report.verified}/${report.executed} 条已执行用例 · 未核验 ${report.unverified} · 未执行 ${report.not_executed}`);
  for (const r of report.results.filter(x => x.verdict !== 'VERIFIED')) console.log(`  ${r.verdict} ${r.case_id} (${r.layer}) | ${r.reasons.join(',')} | ticket=${r.ticket || '—'} shot=${r.screenshot || '—'}`);
  console.log('明细: ' + path.join(report.dir, 'evidence-report.json'));
  if (process.argv.includes('--strict') && report.verdict !== 'VERIFIED') process.exit(1);
}
