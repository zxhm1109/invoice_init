// 报告生成：三态结论 + 证据追溯 + 复用率 + 人工闸门签名链（ISO/IEC/IEEE 29119-3）
import fs from 'node:fs';
import path from 'node:path';
import { loadState } from './state.mjs';
import { hashTree } from './hash.mjs'; // S1/S7：哈希真源统一 hash.mjs
import { readJson, writeJsonAtomic } from './fsutil.mjs';
import { metricsForReport, expectedConclusionOf } from './metrics.mjs';
import { readKbSource } from './kbcases.mjs';

// B9：结论口径真源在 metrics.mjs；此处转发导出保持既有引用兼容
export { expectedConclusionOf };

export function summarize(execResult) {
  const cases = execResult?.cases || [];
  const c = { PASS: 0, FAIL: 0, DEFECT: 0, SKIP: 0, BLOCKED: 0, UNVERIFIED: 0, INCOMPLETE: 0, UNBOUND: 0 };
  for (const x of cases) if (c[x.verdict] !== undefined) c[x.verdict]++;
  return c;
}

// 层级归并：知识库用例层 unit/api/ui → 报告三章 UT / API / UI
export const LAYER_GROUPS = [
  { key: 'ut', title: 'UT 单元测试（知识库 cases/unit）', match: l => l === 'unit' || l === 'ut' },
  { key: 'api', title: 'API 接口测试（知识库 cases/contract 与接口层实现）', match: l => l === 'api' },
  { key: 'ui', title: 'UI 界面测试（知识库 cases/formal，layer=ui）', match: l => l === 'ui' },
  { key: 'other', title: '其他层级用例', match: l => !['unit', 'ut', 'api', 'ui'].includes(l) },
];

/** 按 UT/API/UI 分组执行结果，供报告分章逐条明细 */
export function groupByLayer(cases = []) {
  const out = LAYER_GROUPS.map(g => ({ key: g.key, title: g.title, cases: [] }));
  for (const c of cases) {
    const layer = String(c.layer || '').toLowerCase();
    const idx = LAYER_GROUPS.findIndex(g => g.match(layer));
    out[idx < 0 ? out.length - 1 : idx].cases.push(c);
  }
  return out;
}

/** 单条用例的证据摘要：片段返回的断言/请求/DB 结果压缩成可复核短句 */
export function evidenceDigest(rec) {
  const parts = [];
  for (const s of rec.steps || []) {
    const r = s.result || {};
    if (Array.isArray(r.assertions)) {
      for (const a of r.assertions) {
        const name = a.name || a.label || '';
        const ok = a.pass !== undefined ? a.pass : a.ok;
        const actual = a.actual !== undefined ? ` 实际=${String(a.actual).slice(0, 120)}` : '';
        const expected = a.expected !== undefined ? ` 期望=${String(a.expected).slice(0, 120)}` : '';
        parts.push(`${ok ? '✓' : '✗'} ${name}${expected}${actual}`);
      }
    } else if (r.reason || r.message) {
      parts.push(`${s.ok ? '✓' : '✗'} ${s.id}: ${String(r.reason || r.message).slice(0, 200)}`);
    } else if (r.detail) {
      parts.push(`${s.ok ? '✓' : '✗'} ${s.id}: ${String(r.detail).slice(0, 200)}`);
    }
    if (s.error) parts.push(`✗ ${s.id} 执行异常：${String(s.error).slice(0, 200)}`);
  }
  if (rec.block) parts.push(`⛔ 阻塞：${rec.block.reason || ''}${rec.block.nextAction ? '｜' + rec.block.nextAction : ''}`);
  if (rec.unboundReason) parts.push(`— 未执行：${rec.unboundReason}`);
  return parts;
}

/** 截图/证据文件路径收集（UI 章内嵌用）：同时支持记录顶层 screenshot 与片段返回值 */
export function collectShots(dir, rec) {
  const out = [];
  const seen = new Set();
  const add = sh => {
    if (!sh) return;
    const rel = String(sh).replace(/\\/g, '/');
    const abs = path.isAbsolute(rel) ? rel : path.join(dir, '2-execute', rel);
    if (seen.has(abs) || !fs.existsSync(abs)) return;
    const b = fs.readFileSync(abs);
    if (b.length < 100 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return;
    seen.add(abs);
    out.push(abs);
  };
  add(rec.screenshot);
  for (const s of rec.steps || []) {
    const r = s.result || {};
    const shots = r.screenshots || r.shots || (r.screenshot ? [r.screenshot] : []);
    for (const sh of Array.isArray(shots) ? shots : [shots]) add(sh);
  }
  return out;
}

/** 把真实 PNG 内嵌为离线可见的 data URI（不用外部链接，报告单文件即可阅读） */
export function embedShot(abs, label = '') {
  const b64 = fs.readFileSync(abs).toString('base64');
  return `![${label || path.basename(abs)}](data:image/png;base64,${b64})`;
}

/** 业务单据号与证据指纹号必须区分显示，防止把「没产出业务单据」误读为业务单号 */
function ticketLine(c) {
  const t = c.ticket || '';
  if (!t) return '';
  if (String(t).startsWith('REQ:')) return `- **测试单号**：\`${t}\`（证据指纹号，非业务单据；本用例未产出业务单据）`;
  return `- **测试单号**：\`${t}\`（业务单据/真实记录号）`;
}

// B9：结论判定引用 metrics.mjs 的唯一实现（expectedConclusionOf），闸门信息在此层叠加
export function conclusionOf(sum, gates, contractVersion = 1) {
  // v2 契约下需求分析折叠进 N1 内部，范围裁决仅看 cases 闸门；v1 仍要求 analysis+cases 双签名
  const released = contractVersion === 2 ? !!gates?.cases?.by : (!!gates?.analysis?.by && !!gates?.cases?.by);
  const bySummary = expectedConclusionOf(sum);
  if (bySummary === '通过' && !released) return '闸门未放行';
  return bySummary;
}

/** 分层逐用例明细：UT / API / UI 各自成章，每条用例给出标题、来源、断言级结果与证据路径 */
export function renderLayerSections(root, layers, kb) {
  const kbById = new Map((kb?.cases || []).map(c => [c.id, c]));
  const out = [];
  let n = 0;
  for (const g of layers) {
    if (!g.cases.length) continue;
    n++;
    out.push(`### 2.${n} ${g.title}（${g.cases.length} 条）`, '');
    for (const c of g.cases) {
      const src = kbById.get(c.id) || {};
      const kbSrc = c.kbSource || (src.kbFile ? { file: src.kbFile, doc: src.sourceDoc, locator: src.sourceLocator, req: src.req } : null);
      out.push(`#### ${c.id}　${c.title || ''}`);
      out.push('');
      out.push(`- **判定**：**${c.verdict}**${c.smoke ? '　🔥冒烟用例' : ''}｜层级 \`${c.layer || '-'}\`｜优先级 ${c.priority || '-'}｜重要度 ${c.criticality || '-'}｜Oracle \`${c.oracle || '-'}\``);
      if (kbSrc) {
        out.push(`- **用例来源**：知识库 \`${kbSrc.file}\`｜原始文档 \`${kbSrc.doc || '-'}\`${kbSrc.locator ? ' · ' + kbSrc.locator : ''}｜需求 REQ：${(kbSrc.req || []).join('、') || '—'}`);
      }
      if (src.assertions?.length) {
        out.push('- **知识库断言（原文，未改写）**：');
        for (const a of src.assertions) out.push(`  - \`${a.kind || '-'}\` ${a.expr}${a.oracle?.ref ? `　⟨Oracle: ${a.oracle.kind} · ${a.oracle.ref}⟩` : ''}`);
      }
      if (src.steps?.length) {
        out.push('- **知识库操作步骤（原文）**：');
        src.steps.forEach((s, i) => out.push(`  ${i + 1}. ${s}`));
      }
      const digest = evidenceDigest(c);
      if (digest.length) {
        out.push('- **实测证据**：');
        for (const d of digest) out.push(`  - ${d}`);
      }
      const tl = ticketLine(c);
      if (tl) out.push(tl);
      if (c.screenshot_sha256) out.push(`- **截图 SHA256**：\`${c.screenshot_sha256}\``);
      out.push(`- **执行证据文件**：\`${c.evidence || '-'}\``);
      const shots = collectShots(root, c);
      if (shots.length) {
        out.push(`- **UI 过程截图（真实浏览器，共 ${shots.length} 张）**：`);
        for (const sh of shots) {
          out.push(`  - \`${path.relative(root, sh).replace(/\\/g, '/')}\``);
          out.push(`  ${embedShot(sh, `${c.id} ${path.basename(sh)}`)}`);
        }
      }
      out.push('');
    }
  }
  if (!out.length) out.push('（本轮无执行用例）', '');
  return out;
}

/** 用例来源追溯章：知识库文档与本轮用例一一对应，未绑定实现的用例如实列出 */
export function renderKbTraceabilitySection(kb, cases) {
  const byId = new Map(cases.map(c => [c.id, c]));
  const L = [
    '## 2.10 用例来源追溯（知识库文档 → 本轮用例）',
    '',
    `- 质量资产库：\`${kb.kbDir}\`｜库内用例 **${kb.kbTotal}** 条｜本轮导入 **${kb.imported}** 条`,
    `- 需求真源：${kb.requirementSources.map(r => `\`${r.file}\``).join('、') || '—'}`,
    `- 方案文档：${kb.planDocs.filter(d => d.includes('方案') || d.includes('用例集')).map(d => `\`${d}\``).join('、') || '—'}`,
    `- 冒烟名单（原文出处 \`${kb.smoke.source || '—'}\`）：${kb.smoke.ids.join('、') || '—'}`,
    '',
    '| 用例 ID | 层级 | 模块 | 优先级 | 重要度 | REQ | 知识库用例文件 | 原始文档出处 | 是否绑定实现 | 执行裁决 |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of kb.cases) {
    const r = byId.get(c.id);
    const verdict = r ? r.verdict : (c.bound ? '未执行' : '未绑定实现');
    L.push(`| ${c.id} | ${c.layer} | ${c.module} | ${c.priority || '-'} | ${c.criticality || '-'} | ${(c.req || []).join('、') || '—'} | \`${c.kbFile}\` | ${c.sourceDoc || '—'}${c.sourceLocator ? ' · ' + c.sourceLocator : ''} | ${c.bound ? '是' : '否'} | ${verdict} |`);
  }
  const unbound = kb.cases.filter(c => !c.bound);
  if (unbound.length) {
    L.push('', `### 2.10.1 未绑定可执行实现的知识库用例（${unbound.length} 条，登记 UNBOUND，不计入通过率、不冒充通过）`, '');
    L.push('| 用例 ID | 标题 | 层级 | 未执行原因 |', '|---|---|---|---|');
    for (const c of unbound) L.push(`| ${c.id} | ${c.title} | ${c.layer} | ${c.unboundReason} |`);
  }
  L.push('');
  return L;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

/** 离线单文件 HTML 报告：UT/API/UI 分层明细 + 逐断言 + 真实浏览器截图内嵌 */
export function renderHtmlReport(root, { id, title, conclusion, sum, layers, kb, execResult }) {
  const L = [
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
    `<title>测试报告 · ${esc(title)}</title>`,
    '<style>',
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;margin:0;background:#f5f7fa;color:#1f2937;line-height:1.6}',
    '.wrap{max-width:1180px;margin:0 auto;padding:24px}',
    'h1{font-size:24px;margin:0 0 8px}h2{font-size:19px;margin:28px 0 12px;border-left:4px solid #2563eb;padding-left:10px}',
    'h3{font-size:16px;margin:22px 0 10px;color:#1d4ed8}',
    '.card{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;margin:12px 0}',
    'table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #e5e7eb;padding:6px 9px;text-align:left;vertical-align:top}',
    'th{background:#f3f4f6;font-weight:600}',
    '.pill{display:inline-block;padding:1px 7px;border-radius:10px;font-size:12px;font-weight:600}',
    '.PASS{background:#dcfce7;color:#166534}.FAIL{background:#fee2e2;color:#991b1b}.DEFECT{background:#fef3c7;color:#92400e}',
    '.BLOCKED,.UNBOUND,.INCOMPLETE,.SKIP,.UNVERIFIED{background:#e5e7eb;color:#374151}',
    '.shot{max-width:100%;border:1px solid #d1d5db;border-radius:4px;margin:8px 0;display:block}',
    '.meta{font-size:13px;color:#4b5563}.mono{font-family:ui-monospace,Consolas,monospace;font-size:12px}',
    '.assert{margin:4px 0;font-size:13px}.ok{color:#166534}.bad{color:#991b1b}',
    '</style></head><body><div class="wrap">',
    `<h1>测试报告 · ${esc(title)}</h1>`,
    `<div class="meta">轮次 <span class="mono">${esc(id)}</span>｜结论 <b>${esc(conclusion)}</b>｜用例总数 ${(execResult.cases || []).length}｜来源：海天项目知识库</div>`,
    '<h2>1. 结果汇总</h2>',
    '<div class="card"><table><tr>' + Object.keys(sum).map(k => `<th>${esc(k)}</th>`).join('') + '</tr><tr>' +
    Object.keys(sum).map(k => `<td>${sum[k]}</td>`).join('') + '</tr></table>',
    '<h3>分层结果</h3><table><tr><th>层级</th><th>总数</th><th>PASS</th><th>DEFECT</th><th>FAIL</th><th>BLOCKED</th><th>UNBOUND</th></tr>',
    ...layers.filter(g => g.cases.length).map(g => {
      const c = { PASS: 0, DEFECT: 0, FAIL: 0, BLOCKED: 0, UNBOUND: 0 };
      for (const x of g.cases) if (c[x.verdict] !== undefined) c[x.verdict]++;
      return `<tr><td>${esc(g.title)}</td><td>${g.cases.length}</td><td>${c.PASS}</td><td>${c.DEFECT}</td><td>${c.FAIL}</td><td>${c.BLOCKED}</td><td>${c.UNBOUND}</td></tr>`;
    }),
    '</table></div>',
    '<h2>2. 分层逐用例明细（含 UI 真实过程截图）</h2>',
  ];
  const kbById = new Map((kb?.cases || []).map(c => [c.id, c]));
  let sec = 0;
  for (const g of layers) {
    if (!g.cases.length) continue;
    sec++;
    L.push(`<h3>2.${sec} ${esc(g.title)}（${g.cases.length} 条）</h3>`);
    for (const c of g.cases) {
      const src = kbById.get(c.id) || {};
      L.push('<div class="card">');
      L.push(`<div><b>${esc(c.id)}　${esc(c.title || '')}</b>　<span class="pill ${esc(c.verdict)}">${esc(c.verdict)}</span>${c.smoke ? ' 🔥冒烟' : ''}</div>`);
      L.push(`<div class="meta">层级 ${esc(c.layer || '-')}｜优先级 ${esc(c.priority || '-')}｜Oracle ${esc(c.oracle || '-')}｜来源 ${esc(c.kbSource?.file || src.kbFile || '-')}｜证据文件 <span class="mono">${esc(c.evidence || '-')}</span></div>`);
      if (c.ticket) L.push(`<div class="meta">测试单号：<span class="mono">${esc(c.ticket)}</span>${String(c.ticket).startsWith('REQ:') ? '（证据指纹号，非业务单据）' : '（业务单据）'}</div>`);
      if (src.assertions?.length) {
        L.push('<div class="meta"><b>知识库断言（原文）</b><ol>');
        for (const a of src.assertions) L.push(`<li>${esc(a.expr)}</li>`);
        L.push('</ol></div>');
      }
      const as = c.assertions || (c.steps || []).flatMap(s => s?.result?.assertions || []);
      if (as.length) {
        L.push('<div><b>实测断言</b>');
        for (const a of as) L.push(`<div class="assert ${a.pass ? 'ok' : 'bad'}">${a.pass ? '✓' : '✗'} ${esc(a.name)}｜期望 ${esc(a.expected)}｜实际 ${esc(a.actual)}</div>`);
        L.push('</div>');
      }
      const dig = evidenceDigest(c);
      if (dig.length) L.push('<div class="meta"><b>证据摘要</b><ul>' + dig.map(d => `<li>${esc(d)}</li>`).join('') + '</ul></div>');
      const shots = collectShots(root, c);
      for (const sh of shots) {
        L.push(`<div class="meta">截图：<span class="mono">${esc(path.relative(root, sh).replace(/\\/g, '/'))}</span>${c.screenshot_sha256 ? `｜SHA256 <span class="mono">${esc(c.screenshot_sha256)}</span>` : ''}</div>`);
        L.push(`<img class="shot" src="data:image/png;base64,${fs.readFileSync(sh).toString('base64')}" alt="${esc(c.id)} 截图">`);
      }
      L.push('</div>');
    }
  }
  L.push('</div></body></html>');
  return L.join('\n');
}

export function buildReport(root, { execFile, reuseFile, featureName = '' }) {  const s = loadState(root);
  const execPath = execFile || path.join(root, '2-execute/result.json');
  const execResult = readJson(execPath);
  const reusePath = reuseFile || path.join(root, '0-analysis/reuse-decision.json');
  const reuse = readJson(reusePath, null);
  const sum = summarize(execResult);
  const conclusion = conclusionOf(sum, s.signatures, s.contractVersion || 1);
  // B9：指标与缺陷清单走 core/metrics.mjs 唯一口径（可复算）；缺陷自动登记，闭环须人工裁决
  const { metrics, defectLog } = metricsForReport(root, { execResult, reuse });
  const reuseRate = reuse?.decision === 'REUSE' ? '100%（用例/脚本/片段全复用，零新造）'
    : reuse?.decision === 'INCREMENTAL' ? '部分复用（仅增量变更）' : '0%（新功能）';
  const sigLines = Object.entries(s.signatures || {}).map(([k, v]) =>
    `| ${k} | ${v.by} | ${v.at} | ${Object.keys(v.files || {}).length} |`).join('\n');
  const caseLines = (execResult.cases || []).map(c =>
    `| ${c.id} | ${c.title} | ${c.verdict} | ${c.oracle || '-'} | ${c.reused ? '复用' : '新增'} | ${c.evidence || '-'} |`).join('\n');
  const defectLines = defectLog.defects.map(d =>
    `| ${d.id} | ${d.caseId} | ${d.verdict} | ${d.severity} | ${d.status} | ${d.resolution || '-'} |`).join('\n');
  const m = metrics;
  const funnel = m.aiFunnel || null;
  const evidence = hashTree(path.join(root, '2-execute'));
  const kb = readKbSource(root);
  const layers = groupByLayer(execResult.cases || []);
  const layerSections = renderLayerSections(root, layers, kb);
  const report = {
    id: s.id, title: s.title, featureName, conclusion, summary: sum,
    reuse: reuse?.decision || 'NEW', reuseRate,
    metrics: { total: m.total, executed: m.executed, passRate: m.passRate, defectRate: m.defectRate,
      reuseRate: m.reuseRate, defects: m.defects, defectClosureRate: m.defectClosureRate, aiFunnel: funnel, formulas: m.formulas },
    aiFunnel: funnel,
    generatedAt: new Date().toISOString(),
    evidenceFiles: Object.keys(evidence).length,
    report: [
      `# 测试报告 · ${s.title}`,
      '',
      `- 轮次：${s.id}｜结论：**${conclusion}**`,
      `- 需求基准：${s.ref || '见 0-analysis/需求分析.md'}`,
      `- 功能复用决策：${reuse?.decision || 'NEW'}｜${reuseRate}`,
      `- 证据文件数：${Object.keys(evidence).length}（含逐用例执行结果与片段留痕）`,
      '',
      '## 1. 结果汇总',
      '',
      '| PASS | FAIL | DEFECT | SKIP | BLOCKED | UNVERIFIED | INCOMPLETE | UNBOUND（未绑定实现） |',
      '|---|---|---|---|---|---|---|---|',
      `| ${sum.PASS} | ${sum.FAIL} | ${sum.DEFECT} | ${sum.SKIP} | ${sum.BLOCKED} | ${sum.UNVERIFIED} | ${sum.INCOMPLETE} | ${sum.UNBOUND} |`,
      '',
      '### 1.0 分层结果（UT / API / UI）',
      '',
      '| 层级 | 用例数 | PASS | DEFECT | FAIL | BLOCKED | SKIP | UNBOUND |',
      '|---|---:|---:|---:|---:|---:|---:|---:|',
      ...layers.filter(g => g.cases.length).map(g => {
        const c = { PASS: 0, DEFECT: 0, FAIL: 0, BLOCKED: 0, SKIP: 0, UNBOUND: 0, OTHER: 0 };
        for (const x of g.cases) { if (c[x.verdict] !== undefined) c[x.verdict]++; else c.OTHER++; }
        return `| ${g.title} | ${g.cases.length} | ${c.PASS} | ${c.DEFECT} | ${c.FAIL} | ${c.BLOCKED} | ${c.SKIP} | ${c.UNBOUND} |`;
      }),
      '',
      ...(kb ? [
        '### 1.0.1 用例来源（质量资产库文档，非 AI 自造）',
        '',
        `- 质量资产库：\`${kb.kbDir}\`｜库内用例 **${kb.kbTotal}** 条｜本轮导入 **${kb.imported}** 条`,
        `- 需求真源文档：${kb.requirementSources.length} 份｜测试方案/模块方案文档：${kb.planDocs.length} 份`,
        `- 冒烟名单出处：\`${kb.smoke.source || '—'}\`（${kb.smoke.ids.length} 条：${kb.smoke.ids.join('、') || '—'}）`,
        `- 已绑定真实可执行实现 **${kb.coverage.bound}** 条；未绑定 **${kb.coverage.unbound}** 条（登记 UNBOUND，不计入通过率）`,
        '- 逐条来源对应见 `1-plan/用例来源追溯.md` 与本报告「用例来源追溯」章',
        '',
      ] : []),
      '## 1.1 质量指标（口径可复算，见 3-report/metrics 说明）',
      '',
      `- 执行率口径 executed = PASS+FAIL+DEFECT+BLOCKED = **${m.executed}** / ${m.total}（SKIP/INCOMPLETE/UNVERIFIED 不计入通过率）`,
      `- 通过率 passRate = **${m.passRate === null ? '—（无已裁决用例）' : `${(m.passRate * 100).toFixed(1)}%`}**`,
      `- 缺陷率 defectRate = **${m.defectRate === null ? '—' : `${(m.defectRate * 100).toFixed(1)}%`}**`,
      `- 复用率 reuseRate = **${m.reuseRate === null ? '—' : `${(m.reuseRate * 100).toFixed(1)}%`}**`,
      `- 缺陷闭环：open **${m.defects.open}** / closed **${m.defects.closed}**（闭环率 ${m.defectClosureRate === null ? '—' : `${(m.defectClosureRate * 100).toFixed(0)}%`}）`,
      ...(funnel ? [
        '',
        '## 1.2 AI 产出有效性漏斗（复用率与缺陷检出率同列）',
        '',
        `- 计划用例 **${funnel.total}**（基线复用 **${funnel.reused}** / 新增生成 **${funnel.aiGenerated}**）→ 可证伪 **${funnel.falsifiableCount}** → 真实执行 **${funnel.executed}** → 有效验证/缺陷检出 **${funnel.verified}**（其中缺陷 **${funnel.defectsFound}**，验证有效率 ${funnel.aiVerifiedRate === null ? '—' : `${(funnel.aiVerifiedRate * 100).toFixed(1)}%`}）`,
      ] : []),
      '',
      '## 2. 分层逐用例明细（UT / API / UI 分章，含全部 PASS 用例）',
      '',
      ...layerSections,
      '## 2.9 全量用例索引',
      '',
      '| 用例 | 标题 | 判定 | Oracle | 来源 | 证据 |',
      '|---|---|---|---|---|---|',
      caseLines || '| - | 无用例 | - | - | - | - |',
      '',
      ...(kb ? renderKbTraceabilitySection(kb, execResult.cases || []) : []),
      '## 3. 缺陷清单（闭环须人工裁决，登记于 3-report/defects.json）',
      '',
      defectLog.defects.length
        ? `| 缺陷 | 用例 | 判定 | 严重度 | 状态 | 处置 |\n|---|---|---|---|---|---|\n${defectLines}`
        : '（无缺陷）',
      '',
      '## 4. 人工评审闸门签名链',
      '',
      '| 闸门 | 署名 | 时间 | 已签文件数 |',
      '|---|---|---|---|',
      sigLines || '| - | 无 | - | 0 |',
      '',
      '> 本报告为 AI 草稿，须经人署名（report:approve）后方可归档，AI 不代签。',
      '> 已知缺陷（DEFECT/FAIL）的接受或修复须在报告闸门由人裁决；闭环登记须在报告 L1 自检登记之前完成。',
      '',
    ].join('\n'),
  };
  const dir = path.join(root, '3-report');
  fs.mkdirSync(dir, { recursive: true });
  const html = renderHtmlReport(root, {
    id: s.id, title: s.title, conclusion, sum, layers, kb, execResult,
  });
  fs.writeFileSync(path.join(dir, '测试报告.md'), report.report, 'utf8');
  fs.writeFileSync(path.join(dir, '测试报告.html'), html, 'utf8');
  writeJsonAtomic(path.join(dir, 'result.json'), report);
  return report;
}
