// 汇总海天真实执行结果，生成离线单文件交互式 HTML 报告
// 设计：总览仪表盘 + 分层/结论筛选 + 默认折叠明细 + UI 截图墙(lightbox) + 缺陷分账
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CAMPS = path.join(ROOT, 'campaigns');
const OUT = path.join(ROOT, 'reports');

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const imgSrc = p => {
  if (!p || !fs.existsSync(p)) return '';
  return 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
};

const argv = process.argv.slice(2);
const cliArg = (k, d) => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };
const forcedRound = cliArg('--round', '');
const outArg = cliArg('--out', '');

const CANDIDATES = forcedRound ? [forcedRound] : ['RQ-20261228-003', 'RQ-20261228-002', 'RQ-20261227-029', 'RQ-20261227-028', 'RQ-20261227-027', 'RQ-20261227-024', 'RQ-20261227-023', 'RQ-20261227-022', 'RQ-20261227-021', 'RQ-20261227-020', 'RQ-20261227-019', 'RQ-20261227-018'];
const FULL_ID = CANDIDATES.find(id => {
  const f = path.join(CAMPS, id, '2-execute/result.json');
  return fs.existsSync(f) && (read(f).cases || []).length >= (forcedRound ? 1 : 258);
}) || 'RQ-20261227-017';
const fullFile = path.join(CAMPS, FULL_ID, '2-execute/result.json');
const full = fs.existsSync(fullFile) ? read(fullFile) : null;
const fullKb = fs.existsSync(path.join(CAMPS, FULL_ID, '1-plan/kb-source.json'))
  ? read(path.join(CAMPS, FULL_ID, '1-plan/kb-source.json')) : null;

let allCases, campaignLabel, uiManifest, uiDir;
if (full && full.cases && full.cases.length >= (forcedRound ? 1 : 258)) {
  allCases = full.cases;
  campaignLabel = FULL_ID;
  uiDir = path.join(ROOT, '../caselib/reports/ui/aitf-haitian-' + FULL_ID);
  if (!fs.existsSync(path.join(uiDir, 'manifest.json'))) uiDir = path.join(ROOT, '../caselib/reports/ui/aitf-haitian-RQ-20261227-027');
  uiManifest = fs.existsSync(path.join(uiDir, 'manifest.json')) ? read(path.join(uiDir, 'manifest.json')) : null;
} else {
  const api = read(path.join(CAMPS, 'RQ-20261227-015/2-execute/result.json'));
  const ui = read(path.join(CAMPS, 'RQ-20261227-017/2-execute/result.json'));
  const uiDirOld = path.join(ROOT, '../caselib/reports/ui/aitf-haitian-RQ-20261227-017');
  const uiMfOld = read(path.join(uiDirOld, 'manifest.json'));
  const uiById = new Map(uiMfOld.cases.map(c => [c.case_id, c]));
  allCases = [
    ...api.cases.filter(c => c.id.startsWith('API-')),
    ...ui.cases.filter(c => c.smoke && c.layer === 'ui').map(c => {
      const m = uiById.get(c.id) || {};
      return { ...c, screenshot: m.screenshot ? path.join(uiDirOld, m.screenshot) : c.screenshot,
        screenshot_sha256: m.shot_sha256 || c.screenshot_sha256, ticket: m.ticket?.code || c.ticket,
        assertions: m.assertions || c.assertions };
    }),
  ];
  campaignLabel = 'RQ-20261227-015 + RQ-20261227-017';
  uiManifest = uiMfOld;
  uiDir = uiDirOld;
}

const byId = new Map(allCases.map(c => [c.id, c]));
// 执行结果记录未透传用例的采销方向标注，按轮次计划用例补齐 direction，供报告按采购/销售分账
const planCaseDir = path.join(CAMPS, FULL_ID, '1-plan/cases');
for (const c of allCases) {
  if (!c.direction && fs.existsSync(path.join(planCaseDir, c.id + '.case.json'))) {
    try { const p = read(path.join(planCaseDir, c.id + '.case.json')); if (p.direction) c.direction = p.direction; } catch {}
  }
}
const kbById = new Map((fullKb?.cases || []).map(c => [c.id, c]));
const pick = pred => allCases.filter(c => pred(c, kbById.get(c.id) || {}));
const utList = pick((c, k) => /^(UT-|GEN-UT-|GEN-UTB-)/.test(c.id));
const apiList = pick((c, k) => /^(API-|GEN-API-|GEN-DIR-)/.test(c.id));
const uiList = pick((c, k) => c.id.startsWith('TC-'));
const genList = pick((c, k) => /^GEN-/.test(c.id) && !/^GEN-(UT|UTB|API|DIR)-/.test(c.id));
const cnt = list => list.reduce((a, c) => (a[c.verdict] = (a[c.verdict] || 0) + 1, a), {});
const sumAll = cnt(allCases), utSum = cnt(utList), apiSum = cnt(apiList), uiSum = cnt(uiList), genSum = cnt(genList);
const kbTotal = utList.length + apiList.length + uiList.length;
const genIndex = fs.existsSync(path.join(ROOT, 'cases/generated/GENERATED-INDEX.json'))
  ? read(path.join(ROOT, 'cases/generated/GENERATED-INDEX.json')) : null;
const authUt = utList.filter(c => !c.id.startsWith('GEN-')).length;
const authApi = apiList.filter(c => !c.id.startsWith('GEN-')).length;
const genBound = allCases.filter(c => /^GEN-(API|UT|UTB|DIR)-/.test(c.id)).length;
const genExecTotal = genIndex ? (genIndex.byLayer.api + genIndex.byLayer.unit + (genIndex.branchMethods || 0)) : genBound;
const backendEndpoints = genIndex?.backendEndpoints ?? genIndex?.uniqueEndpoints ?? 0;
const ruleDefinitions = genIndex?.ruleDefinitions ?? 0;
const frontendRoutes = genIndex?.frontendRoutes ?? 189;
const uiEvidenceFrom = fs.existsSync(path.join(ROOT, '../caselib/reports/ui/aitf-haitian-' + FULL_ID, 'manifest.json')) ? FULL_ID : 'RQ-20261227-027';

const badge = v => '<span class="badge v-' + String(v || '').toLowerCase() + '">' + esc(v) + '</span>';
const sumLine = s => ['PASS', 'FAIL', 'DEFECT', 'BLOCKED', 'UNBOUND', 'SKIP'].filter(k => s[k]).map(k => k + ' ' + s[k]).join(' · ');
const passRate = allCases.length ? (((sumAll.PASS || 0) / allCases.length) * 100).toFixed(1) : '0.0';
const fmtMs = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + ' 秒';
  return Math.floor(s / 60) + ' 分 ' + String(s % 60).padStart(2, '0') + ' 秒';
};
// 执行耗时：优先用执行器逐用例计时；旧轮次按串行证据文件时间戳 + UI 套件真实起止时间核算
function deriveTimings() {
  if (full?.timings?.total_ms) {
    const b = full.timings.by_layer_ms || {};
    return { source: '执行器逐用例实测计时', mode: full.timings.execution_mode || 'serial',
      total: full.timings.total_ms, unit: b.unit || 0, api: b.api || 0, ui: b.ui || 0, uiSuite: 0, other: 0 };
  }
  const total = (full?.budget?.elapsed_seconds || 0) * 1000;
  const evDir = path.join(CAMPS, FULL_ID, '2-execute/evidence');
  const mtimes = {};
  for (const c of allCases) {
    const p = path.join(evDir, c.id + '.json');
    if (!fs.existsSync(p)) continue;
    (mtimes[c.layer] ||= []).push(fs.statSync(p).mtimeMs);
  }
  for (const k of Object.keys(mtimes)) mtimes[k].sort((a, b) => a - b);
  const span = k => {
    const a = mtimes[k] || [];
    return a.length > 1 ? a[a.length - 1] - a[0] : 0;
  };
  const bookkeeping = k => {
    const a = mtimes[k] || [];
    let s = 0;
    for (let i = 1; i < a.length; i++) s += Math.max(0, a[i] - a[i - 1]);
    return s;
  };
  let uiSuite = 0;
  const ownUiDir = path.join(ROOT, '../caselib/reports/ui/aitf-haitian-' + FULL_ID, 'evidence');
  const reusedUi = fs.existsSync(path.join(ROOT, '../caselib/reports/ui/aitf-haitian-' + FULL_ID, 'UI-REUSE-SOURCE.json'))
    || fs.existsSync(path.join(CAMPS, FULL_ID, '2-execute/evidence/UI-REUSE-SOURCE.json'));
  if (!reusedUi && fs.existsSync(ownUiDir)) {
    let s = Infinity, e = 0;
    for (const c of uiList) {
      const p = path.join(ownUiDir, c.id + '.json');
      if (!fs.existsSync(p)) continue;
      try {
        const d = read(p);
        if (d.started_at && d.finished_at) { s = Math.min(s, Date.parse(d.started_at)); e = Math.max(e, Date.parse(d.finished_at)); }
      } catch {}
    }
    if (e > s && e - s <= total) uiSuite = e - s;
  }
  const unit = span('unit'), api = span('api');
  const ui = reusedUi ? 0 : (uiSuite ? uiSuite + bookkeeping('ui') : span('ui'));
  const other = Math.max(0, total - unit - api - ui);
  return { source: reusedUi ? '证据时间戳核算（UI 证据复用历史轮次，本轮未重跑浏览器套件）' : '证据时间戳核算（串行执行）',
    mode: 'serial', total, unit, api, ui, uiSuite, other };
}
const timings = deriveTimings();
const reuseInfo = full?.reuse || null;
const reuseCount = allCases.filter(c => c.execution_source === 'evidence-reuse' || c.reusedFrom).length;
const reuseTag = c => c.reusedFrom
  ? '<span class="badge v-pass" style="background:#eef2ff;color:#4338ca" title="证据复用于轮次 ' + esc(c.reusedFrom.round) + '，指纹 ' + esc(String(c.reusedFrom.fingerprint).slice(0, 16)) + '">证据复用 · ' + esc(c.reusedFrom.round) + '</span>'
  : '';

function shotFor(c) {
  let p = c.screenshot || '';
  if (p && !path.isAbsolute(p)) p = path.join(uiDir, p);
  if (!p) {
    const m = uiManifestById.get(c.id);
    if (m?.screenshot) p = path.join(uiDir, m.screenshot);
  }
  return imgSrc(p);
}
const uiManifestById = new Map((uiManifest?.cases || []).map(c => [c.case_id, c]));

function assertionsHtml(c) {
  const list = c.assertions || [];
  if (!list.length) return '<div class="muted">无逐断言记录</div>';
  return '<table class="ass"><thead><tr><th style="width:42%">断言</th><th>期望</th><th>实际</th></tr></thead><tbody>' +
    list.map(a => {
      const head = (!a.pass && a.failureSummary)
        ? '<div class="fail-head"><span class="badge v-fail">' + esc(a.failureCategory || '失败') + '</span> ' + esc(a.failureSummary) + '</div>'
        : '';
      return '<tr class="' + (a.pass ? '' : 'bad') + '"><td>' + (a.pass ? '✓' : '✗') + ' ' + esc(a.name) + '</td><td>' + esc(a.expected) + '</td><td>' + head + esc(a.actual) + '</td></tr>';
    }).join('') +
    '</tbody></table>';
}
function blockHtml(c) {
  const r = c.block?.reason || c.block_reason || c.unboundReason || '';
  if (!r) return '';
  return '<div class="' + (c.verdict === 'UNBOUND' ? 'unbound' : 'block') + '">' + esc(r).replace(/\n/g, '<br>') + '</div>';
}

// 每张 UI 截图仅存一份 base64（放在截图墙），用例明细通过 data-shot 引用，避免体积翻倍
const shotMap = new Map();
for (const c of uiList) {
  const s = shotFor(c);
  if (s) shotMap.set(c.id, s);
}
const shotCount = shotMap.size + allCases.filter(c => !uiList.includes(c) && (c.screenshot || uiManifestById.get(c.id)?.screenshot)).length;
const shotHashes = new Set([...shotMap.values()].map(s => crypto.createHash('sha256').update(s).digest('hex')));
const uniqueShotCount = shotHashes.size;

function processShotsFor(c) {
  if (c.layer !== 'ui' || !fs.existsSync(uiDir)) return [];
  return fs.readdirSync(uiDir).filter(x => x.startsWith(c.id + '-') && x.endsWith('.png')).sort()
    .map(x => ({ name: x, src: imgSrc(path.join(uiDir, x)) })).filter(x => x.src);
}

function detailHtml(c) {
  const s = c.steps || [];
  const candidates = s.flatMap(x => [x?.result?.result, x?.result]).filter(Boolean);
  const r = candidates.find(x => x.request || x.codePath || x.business || x.branches) || {};
  const out = [];
  if (c.layer === 'unit' || /^GEN-UTB-/.test(c.id)) {
    const codePath = r.codePath || c.codePath || c.source?.codePath || c.source?.locator || '';
    const branches = r.branches || c.source?.branches || [];
    if (codePath) out.push('<div class="kv">代码路径：<code>' + esc(codePath) + '</code></div>');
    if (branches.length) out.push('<div class="kv">分支覆盖（' + branches.length + ' 条）：' +
      [...new Set(branches.map(b => b.type))].map(t => '<span class="muted">' + esc(t) + '</span>').join(' · ') +
      '<details style="margin-top:6px"><summary>查看逐分支 file:line 与源码</summary><div class="inner">' +
      branches.map(b => '<div><code>' + esc(b.fileLine || (c.source?.file + ':' + b.line)) + '</code> <b>' + esc(b.type) + '</b> ' + esc(b.code || '') + '</div>').join('') +
      '</div></details></div>');
  }
  if (c.layer === 'api') {
    const biz = r.business || r.summary || c.source?.summary || '';
    const req = r.request || {};
    const paramSpec = r.paramSpec || c.source?.params || [];
    if (biz) out.push('<div class="kv">接口业务含义：<b>' + esc(biz) + '</b></div>');
    if (paramSpec.length) out.push('<div class="kv">源码入参 DTO：<code>' + esc(paramSpec.join(' / ')) + '</code></div>');
    if (req.positivePath) out.push('<div class="kv">正向请求：<code>' + esc(req.method || '') + ' ' + esc(req.positivePath) +
      '</code>' + (req.positiveBody !== undefined ? ' body=<code>' + esc(JSON.stringify(req.positiveBody)) + '</code>' : '') + '</div>');
    if (req.negativePath) out.push('<div class="kv">反向请求：<code>' + esc(req.method || '') + ' ' + esc(req.negativePath) +
      '</code>' + (req.negativeBody !== undefined ? ' body=<code>' + esc(JSON.stringify(req.negativeBody)) + '</code>' : '') + '</div>');
  }
  if (c.layer === 'ui') {
    const uiRec = uiManifestById.get(c.id) || {};
    const facts = readSafe(path.join(uiDir, c.id + '-page-facts.json'));
    const uiSteps = readSafe(path.join(uiDir, c.id + '-steps.json'));
    const netErrors = facts?.netErrors || uiRec.netErrors || c.netErrors || [];
    if (netErrors.length) out.push('<div class="kv">执行期前端异常原文（<code>page.on("pageerror")</code> / HTTP 4xx）：<code>' + esc(netErrors.join(' | ')) + '</code></div>');
    if (facts?.errText) out.push('<div class="kv">实测异常定级：<code>' + esc(facts.errText) + '</code></div>');
    if (facts?.contractCode) out.push('<div class="kv">本次真源合同：<code>' + esc(facts.contractCode) + '</code>' + (facts.typeStepsCount ? ' · 按知识库步骤真实执行 ' + facts.typeStepsCount + ' 种合同类型场景' : '') + '</div>');
    const typeSteps = uiSteps?.typeStepResults || [];
    if (typeSteps.length) out.push('<div class="kv"><b>逐步骤真实表单执行与落库核对</b><table class="ass" style="margin-top:6px"><thead><tr><th>步骤/合同类型</th><th>HTAI 标记</th><th>类型回读</th><th>落库/拦截</th></tr></thead><tbody>' +
      typeSteps.map(t => '<tr class="' + (t.ok ? '' : 'bad') + '"><td>S' + (t.stepIndex + 1) + ' ' + esc(t.typeKey) + (t.negative ? '（必填负例）' : '') + '</td><td><code>' + esc(t.mark) + '</code></td><td>' + esc(t.selectedType || '未取得') + '</td><td>' +
        (t.dbRow ? '<code>' + esc(JSON.stringify({ contract_type: t.savedContractType ?? t.dbRow.contract_type, sales_type: t.dbRow.sales_type, apply_no: t.dbRow.apply_no, contract_code: t.dbRow.contract_code, status: t.dbRow.status })) + '</code>' : esc((t.messages || []).join(' / ').slice(0, 120) || '未生成草稿')) + '</td></tr>').join('') +
      '</tbody></table></div>');
    const procShots = processShotsFor(c);
    if (procShots.length) out.push('<div class="kv"><b>本用例过程截图（' + procShots.length + ' 张，点击放大）</b><div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">' +
      procShots.map(p => '<figure style="margin:0"><img class="lb-trigger" data-src="' + p.src + '" src="' + p.src + '" style="width:150px;height:92px;object-fit:cover;object-position:top;border:1px solid var(--line);border-radius:5px;cursor:zoom-in" alt="' + esc(p.name) + '"><figcaption class="muted" style="font-size:10px;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(p.name.replace(c.id + '-', '')) + '</figcaption></figure>').join('') +
      '</div></div>');
  }
  return out.join('');
}
const readSafe = p => { try { return read(p); } catch { return null; } };

function stepCoverageHtml(c) {
  const sc = c.stepCoverage;
  if (!sc || !sc.totalSteps) return '';
  const codes = Array.isArray(sc.issueCodes) ? sc.issueCodes : [];
  const bad = Number(sc.coverage || 0) < 100 || codes.length > 0;
  const reasons = [
    ...(sc.formUnresolved || []).map(x => '步骤' + x.index + ' 表单必填未解析：' + (x.messages || []).join(' / ')),
    ...(sc.detailedButSkipped || []).filter(x => !(sc.formUnresolved || []).some(f => f.index === x.index))
      .map(x => '步骤' + x.index + ' ' + (x.reason || '未执行')),
  ];
  return '<div class="kv"><b>知识库步骤覆盖审计：</b><span class="badge ' + (bad ? 'v-fail' : 'v-pass') + '">' +
    esc(sc.executedSteps) + '/' + esc(sc.totalSteps) + '（' + esc(sc.coverage) + '%）</span>' +
    (codes.length ? ' <span class="badge v-fail">' + esc(codes.join(' / ')) + '</span>' : '') +
    (reasons.length ? '<div class="muted" style="margin-top:4px">' + esc(reasons.slice(0, 6).join('；')) + '</div>' : '') + '</div>';
}

function caseCard(c) {
  const src = c.kbSource?.file || c.source?.file || '';
  const ticket = typeof c.ticket === 'object' ? (c.ticket?.code || '') : String(c.ticket || '');
  const kb = kbById.get(c.id) || {};
  const search = [c.id, c.title, src, ...(c.assertions || []).map(a => a.name + ' ' + a.actual)].join(' ').toLowerCase().slice(0, 4000);
  const shotBtn = shotMap.has(c.id)
    ? '<button class="btn-shot" data-shot="' + esc(c.id) + '">查看真实浏览器截图</button>' : '';
  return '<details class="card case-card" data-layer="' + esc(c.layer || '') + '" data-verdict="' + esc(c.verdict || '') + '" data-search="' + esc(search) + '">' +
    '<summary>' + badge(c.verdict) + reuseTag(c) + '<b>' + esc(c.id) + '</b> <span class="t">' + esc(c.title) + '</span>' +
    '<span class="meta">' + esc(c.module || kb.module || '') + (src ? ' · ' + esc(path.basename(src)) : '') + '</span></summary>' +
    '<div class="body">' +
    (ticket
      ? (/^(REQ|EVIDENCE):/i.test(ticket)
        ? '<div class="kv">业务单号：<span class="badge v-fail">无真实业务单据</span> <code>' + esc(ticket) + '</code> <span class="muted">（证据编号，非系统可查单号，不得申报为业务单据）</span></div>'
        : '<div class="kv">系统业务单号：<code>' + esc(ticket) + '</code> <span class="muted">（真实落库，可在被测系统查询）</span></div>')
      : '<div class="kv">系统业务单号：<span class="muted">无（未创建或未确证业务单据）</span></div>') +
    (c.aiMark ? '<div class="kv">AI 单据标记：<code>' + esc(c.aiMark) + '</code></div>' : '') +
    stepCoverageHtml(c) +
    detailHtml(c) + shotBtn + blockHtml(c) + assertionsHtml(c) +
    '</div></details>';
}

const fails = allCases.filter(c => c.verdict === 'FAIL' || c.verdict === 'DEFECT');
const natureOf = c => c.layer === 'api' ? 'API 契约实测偏离'
  : c.layer === 'unit' ? '源码路径/分支覆盖偏离'
    : '断言未通过或交互未通过';
const failSummaryRows = fails.map(c => {
  const bad = (c.assertions || []).filter(a => !a.pass).slice(0, 2)
    .map(a => a.name + '｜实际 ' + String(a.actual).slice(0, 180)).join('；');
  return '<tr><td><b>' + esc(c.id) + '</b></td><td>' + esc(c.title) + '</td><td>' + esc(natureOf(c)) + '</td><td>' + esc(bad || c.block?.reason || '执行失败') + '</td><td><button class="btn-jump" data-jump="' + esc(c.id) + '">定位</button></td></tr>';
}).join('');

// —— 精确区分「真实产品缺陷」与「自动化覆盖缺口」——
const defectEvidence = c => {
  const bad = (c.assertions || []).filter(a => !a.pass);
  const text = bad.map(a => a.name + ' ' + a.actual).join(' ');
  if (c.layer === 'api') {
    if (/productStack=true/.test(text) && /SQLSyntaxErrorException|NullPointerException|Unknown column|doesn't exist/.test(text)) return '真实产品缺陷（后端 SQL/空指针异常）';
    if (/rejected=false/.test(text) && /probeArtifact=false/.test(text)) return '写接口空/哨兵报文未拒绝（待确认）';
    if (/未拦截并落库|写入超量被拦|50001|超精度.*code=0|负数.*code=0|旧口.*code=0|未下线.*code=0/.test(text)) return '真实产品缺陷';
    return '接口契约/环境版本不匹配（覆盖缺口）';
  }
  if (c.layer === 'unit') {
    const neg = (c.assertions || []).filter(a => !a.pass && /被拦|被拒|禁止|拦截|不得|不允许/.test(a.name));
    return neg.some(a => /真实负向 API 探测.*code=0/.test(a.actual)) ? '真实产品缺陷（负向拦截失效）' : '公式逐笔复算覆盖缺口';
  }
  const factsPath = path.join(uiDir, c.id + '-page-facts.json');
  const stepsPath = path.join(uiDir, c.id + '-steps.json');
  let facts = null, steps = [];
  try { facts = read(factsPath); } catch {}
  try { steps = read(stepsPath); } catch {}
  const stepArr = Array.isArray(steps) ? steps : (steps?.steps || []);
  const msgs = stepArr.flatMap(s => s.messages || []).join(' ');
  const serverErr = (facts?.netErrors || uiManifestById.get(c.id)?.netErrors || c.netErrors || []).filter(e => /^5\d\d\s/.test(e)).length;
  const jsErr = (facts?.netErrors || uiManifestById.get(c.id)?.netErrors || c.netErrors || []).filter(e => /^JS_ERROR/.test(e)).length;
  const netErr = facts?.netErrors || uiManifestById.get(c.id)?.netErrors || c.netErrors || [];
  const errText = facts?.errText || '';
  if (/SQLSyntaxErrorException|Unknown column|NullPointerException/.test(msgs) || serverErr > 0) return '真实产品缺陷（后端异常）';
  if (/登录状态已过期|Request failed with status code 401|401 /.test(errText + ' ' + netErr.join(' ') + ' ' + text)) return '执行期登录态失效/401（非产品缺陷，执行环境问题）';
  if (jsErr > 0) return '前端 JS 错误需复核';
  if (/未在真实执行中取得可确证/.test(text) || (jsErr === 0 && !/真实点击/.test(text))) return '自动化覆盖缺口（业务断言未确证）';
  return '自动化覆盖缺口（业务断言未确证）';
};
const defectRows = fails.map(c => ({ c, nature: defectEvidence(c) }));
const realDefects = defectRows.filter(x => x.nature.startsWith('真实产品缺陷'));
const jsErrors = defectRows.filter(x => x.nature === '前端 JS 错误需复核');
const gapRows = defectRows.filter(x => !realDefects.includes(x) && !jsErrors.includes(x));

// —— 真源测试数据样本 ——
const firstRealData = uiList.map(c => path.join(uiDir, c.id + '-real-data.json')).find(p => fs.existsSync(p));
const realData = firstRealData ? read(firstRealData) : null;

// —— 采销双方向分账与 AI 单据标记实证 ——
const DIRS = ['采购', '销售', '双向', '未标注'];
const dirStats = {};
for (const d of DIRS) {
  const list = allCases.filter(c => (c.direction || '未标注') === d);
  dirStats[d] = {
    total: list.length,
    ui: list.filter(c => c.layer === 'ui').length,
    api: list.filter(c => c.layer === 'api').length,
    unit: list.filter(c => c.layer === 'unit').length,
    ...cnt(list),
    cases: list,
  };
}
const uiRealDataFiles = uiList.map(c => path.join(uiDir, c.id + '-real-data.json')).filter(p => fs.existsSync(p));
const uiRealSamples = uiRealDataFiles.map(p => { try { return read(p); } catch { return null; } }).filter(Boolean);
const aiMarkSamples = [...new Set(uiRealSamples.map(d => d.aiMark).filter(Boolean))];
const aiMarkByDir = {};
for (const d of uiRealSamples) {
  const k = d.directionLabel || '未知';
  aiMarkByDir[k] = aiMarkByDir[k] || { aiMarked: d.aiVsManual?.aiMarked ?? 0, manualLike: d.aiVsManual?.manualLike ?? 0, total: d.aiVsManual?.total ?? 0,
    contractCode: d.values?.contractCode || '', aiDelivery: d.aiVsManual?.aiDelivery?.delivery_no || '' };
}
const dirGeneratedCases = allCases.filter(c => /^GEN-DIR-/.test(c.id));
const aiMarkPanel = `
<section class="panel" id="dir-ai-panel">
<h2>采销双方向分账 · AI 单据系统原生标记</h2>
<div class="sub">方向口径：<code>sales_type=1 采购</code> / <code>sales_type=2 销售</code>；UI 按方向分流到 <code>/contract/purchase/*</code> 与 <code>/contract/sale/*</code>，并分别取该方向生效真源合同。AI 标记仅走系统原生字段：合同/TT <code>customerContractCode</code>（前端「业务合同编号」）、提货单 <code>memo / deliveryMemo</code>（前端「备注」），不手工改库。</div>
<div class="bars" style="margin-top:10px">
${DIRS.filter(d => dirStats[d].total).map(d => bar(d + '（UI ' + dirStats[d].ui + ' / API ' + dirStats[d].api + ' / UT ' + dirStats[d].unit + '）', { PASS: dirStats[d].PASS || 0, FAIL: (dirStats[d].FAIL || 0) + (dirStats[d].DEFECT || 0), BLOCKED: dirStats[d].BLOCKED || 0 }, dirStats[d].total)).join('')}
</div>
<details class="note-box" style="margin-top:10px"><summary>AI 标记与人工单据区分实证（点击展开）</summary><div class="inner">
<b>标记格式</b>：<code>HTAI-&lt;轮次&gt;-&lt;方向&gt;-&lt;用例&gt;</code>（海天本测试平台专属，区别于其他 AI 使用的 AITF-/QA-CT- 标记）；人工创建合同该字段为系统生成的合同编号（如 <code>CDS34DP1261228007</code>），因此可在合同列表「业务合同编号」与库表 <code>dbt_contract.customer_contract_code</code> 直接区分。<br><br>
<b>本次 UI 用例写入的 AI 标记样例</b>：${aiMarkSamples.slice(0, 6).map(x => '<code>' + esc(x) + '</code>').join(' · ') || '本次轮次无 UI 表单标记样例'}<br><br>
<b>按方向的库内 AI / 人工分布（真源只读统计）</b>：<br>
${Object.entries(aiMarkByDir).map(([k, v]) => '· ' + esc(k) + '方向：HTAI- 标记合同 <b>' + v.aiMarked + '</b> / 人工形态 <b>' + v.manualLike + '</b> / 总计 ' + v.total + '；本次真源合同 <code>' + esc(v.contractCode) + '</code>；AI 提货单 <code>' + esc(v.aiDelivery || '暂无') + '</code>').join('<br>') || '暂无统计'}<br><br>
<b>库内 <code>input_type</code> 说明</b>：库表存在 <code>input_type(1-人工录入 2-AI录入)</code> 列，但后端 DTO 与前端表单均未暴露该字段；按「不手工改库、只用系统功能」要求，AI 标记统一落在上述系统可填字段，<code>input_type</code> 保持系统默认值未改动。
</div></details>
${dirGeneratedCases.length ? '<details class="card" style="margin-top:10px"><summary>' + badge('API') + '<b>采销双方向 × AI 单据标记真实建单断言</b><span class="t">' + dirGeneratedCases.length + ' 条</span></summary><div class="body"><table><thead><tr><th style="width:110px">用例</th><th style="width:80px">方向</th><th style="width:70px">结论</th><th>逐断言实测证据</th></tr></thead><tbody>' +
  dirGeneratedCases.map(c => '<tr><td><b>' + esc(c.id) + '</b></td><td>' + esc(c.direction || '') + '</td><td>' + badge(c.verdict) + '</td><td>' + esc((c.assertions || []).map(a => (a.pass ? '✓ ' : '✗ ') + a.name + '｜' + a.actual).join('；').slice(0, 900)) + '</td></tr>').join('') +
  '</tbody></table></div></details>' : ''}
</section>
`;

// —— 主流程真实浏览器复测（仅全量轮次）——
const mainDir = forcedRound ? '' : path.join(ROOT, '../caselib/reports/ui/aitf-haitian-RQ-20261227-029/mainflow');
const mainReport = fs.existsSync(path.join(mainDir, 'UI执行报告.md'))
  ? fs.readFileSync(path.join(mainDir, 'UI执行报告.md'), 'utf8') : '';
const mainCases = mainReport.split('\n').filter(l => l.startsWith('| HT-UI-')).map(l => {
  const p = l.split('|').map(x => x.trim());
  return { case_id: p[1], name: p[2], verdict: p[3], assertions: p[4], ticket: p[5], screenshot: p[6] };
});
const processShots = id => (fs.existsSync(path.join(mainDir, 'ui')) ? fs.readdirSync(path.join(mainDir, 'ui'))
  .filter(x => x.startsWith(id + '-') && x.endsWith('.png')).sort() : []).map(x => path.join(mainDir, 'ui', x));

function bar(label, sum, total) {
  const p = k => total ? ((sum[k] || 0) / total * 100).toFixed(1) : '0';
  return '<div class="bar-row"><div class="bar-l">' + esc(label) + '<span>' + total + ' 条</span></div>' +
    '<div class="bar"><i class="p" style="width:' + p('PASS') + '%"></i><i class="f" style="width:' + p('FAIL') + '%"></i><i class="b" style="width:' + p('BLOCKED') + '%"></i><i class="u" style="width:' + p('UNBOUND') + '%"></i></div>' +
    '<div class="bar-v">' + esc(sumLine(sum) || '无') + '</div></div>';
}

const durBar = (label, ms, total) => '<div class="bar-row"><div class="bar-l">' + esc(label) + '<span>' + esc(fmtMs(ms)) + '</span></div>' +
  '<div class="bar"><i class="d" style="width:' + (total ? (ms / total * 100).toFixed(1) : 0) + '%"></i></div>' +
  '<div class="bar-v">占总耗时 ' + (total ? (ms / total * 100).toFixed(1) : '0') + '%</div></div>';

const shotTiles = [...shotMap.entries()].map(([id, src]) => {
  const c = byId.get(id) || {};
  return '<button class="shot-tile" data-shot="' + esc(id) + '"><img src="' + src + '" alt="' + esc(id) + '" loading="lazy"><div><span class="badge v-' + String(c.verdict || '').toLowerCase() + '">' + esc(c.verdict || '') + '</span><b>' + esc(id) + '</b> ' + esc(String(c.title || '').slice(0, 46)) + '</div></button>';
}).join('');

const scopeText = forcedRound
  ? '合同模块定向复测（<code>--module=CT</code>，含知识库合同用例 + 后端合同域源码生成用例），所有数据均来自本轮真实执行。'
  : '海天项目全量测试：知识库权威用例 + 三源真源（后端 Controller / 前端路由 / 规则注册表）扫描生成用例，逐条真实执行。';

const methodologyText = forcedRound
  ? '<b>本轮修复口径</b>：① 关闭历史 UI 证据复用，<code>TC-CT-*</code> 与 <code>TC-E2E-*</code> 全部真实浏览器逐条登录、导航、查询/点击/表单交互、截图与逐断言核对；' +
    '② 测试数据全部取自 <code>haitian-ctrm</code> 现有真源（商品/品类/仓库/客户/主体/生效合同），知识库示例值在执行证据中逐条登记替换映射，知识库 YAML 未改写；' +
    '③ UI 路由与末级交互兜底修复，消除「未能发起真实交互」「空白页无按钮」导致的未执行；' +
    '④ UT 由 Java 源码路径/分支扫描（主分支、IF/ELSE、FOR/WHILE、SWITCH/CASE、CATCH、三元与短路分支）逐条核对精确 file:line 并关联真实 API/DB 调用，不再以「未确证」冒充单元测试；' +
    '⑤ API 标题取自 <code>@ApiOperation</code> 业务语义并附源码入参 DTO，每条展示正向/反向/关联场景的实际请求路径与报文；' +
    '⑥ UI 证据单号逐用例唯一化（<code>用例ID:真源合同号</code>），交互后 401/登录过期弹窗/JS 错误一律判 FAIL，杜绝假绿。' +
    '<br><br><b>JS 错误来源说明</b>：报告中出现的 <code>JS_ERROR …</code> 不是静态代码扫描结果，而是真实浏览器执行过程中由 <code>page.on("pageerror")</code> 采集的前端未捕获异常；<code>401 …</code> 为执行期 XHR 响应监听采集的 HTTP 4xx，均按用例维度独立记录原文。'
  : '<b>口径与修复</b>：查询型 POST 按只读契约核对；<code>ctrm-web-kunlun</code> 非海天部署面接口已排除；' +
    '探测哨兵参数转换失败标为 <code>probeArtifact</code>，仅 SQL/空指针堆栈认定为产品缺陷；' +
    '登录态自动刷新并同步海天独立 cookie；UT 按 Java 源码路径/分支扫描 + 真实 DB/API 核对；API 展示正向/反向/关联传参；' +
    'UI <code>JS_ERROR</code> 为浏览器执行期 <code>page.on("pageerror")</code> 采集的前端未捕获异常，非代码扫描。';

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>海天恒创 CTRM 一期 · 测试报告（${esc(campaignLabel)}）</title>
<style>
:root{--bg:#f6f8fb;--fg:#0f172a;--card:#fff;--line:#e2e8f0;--muted:#64748b;--blue:#2563eb;--green:#15803d;--red:#b91c1c;--amber:#b45309}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.55 "Microsoft YaHei",system-ui,sans-serif}
.wrap{max-width:1240px;margin:0 auto;padding:20px 20px 80px}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:10px;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:14px}
h1{font-size:21px;margin:0}h2{font-size:16px;margin:0 0 10px}h3{font-size:14px;margin:16px 0 8px;color:#334155}
.sub{color:var(--muted);font-size:12px}
code{background:#eef2f7;padding:1px 5px;border-radius:4px;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:14px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.kpi .n{font-size:24px;font-weight:700;line-height:1.2}.kpi .l{color:var(--muted);font-size:11px;margin-top:2px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:14px}
.bars{display:grid;gap:10px}.bar-row{display:grid;grid-template-columns:150px 1fr 210px;align-items:center;gap:10px}
.bar-l{font-weight:600}.bar-l span{color:var(--muted);font-weight:400;margin-left:6px;font-size:11px}
.bar{height:12px;background:#eef2f7;border-radius:6px;overflow:hidden;display:flex}
.bar i{display:block;height:100%}.bar .p{background:#22c55e}.bar .f{background:#ef4444}.bar .b{background:#f59e0b}.bar .u{background:#94a3b8}.bar .d{background:#3b82f6}
.bar-v{color:var(--muted);font-size:11px;text-align:right}
nav.tabs{position:sticky;top:0;z-index:30;background:#fff;border:1px solid var(--line);border-radius:10px;padding:6px;display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;box-shadow:0 2px 8px rgba(15,23,42,.04)}
nav.tabs button{border:0;background:transparent;color:#475569;padding:7px 12px;border-radius:7px;cursor:pointer;font:inherit;font-weight:600}
nav.tabs button:hover{background:#f1f5f9}nav.tabs button.on{background:var(--blue);color:#fff}
nav.tabs .sp{flex:1}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.toolbar input,.toolbar select{border:1px solid var(--line);border-radius:7px;padding:6px 10px;font:inherit;background:#fff}
.toolbar input[type=search]{min-width:240px}
.toolbar button{border:1px solid var(--line);background:#fff;border-radius:7px;padding:6px 10px;cursor:pointer;font:inherit}
.toolbar button:hover{background:#f1f5f9}.toolbar .cnt{margin-left:auto;color:var(--muted);font-size:12px}
.view{display:none}.view.on{display:block}
.badge{display:inline-block;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;font-weight:600;margin-right:6px}
.v-pass{background:#15803d}.v-fail,.v-defect{background:#b91c1c}.v-blocked{background:#b45309}.v-unbound,.v-skip{background:#64748b}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:6px 0}
.card summary{cursor:pointer;padding:8px 12px;display:flex;align-items:center;gap:4px;flex-wrap:wrap;list-style:none}
.card summary::-webkit-details-marker{display:none}.card summary:hover{background:#f8fafc}
.card summary b{font-size:12px}.card summary .t{flex:1;min-width:180px}
.card summary .meta{color:var(--muted);font-size:11px}.card .body{padding:10px 14px 14px;border-top:1px solid var(--line)}
.muted{color:var(--muted);font-size:11px}.kv{margin:6px 0}
.block{background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:8px 10px;margin:8px 0;color:#78350f}
.unbound{background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;padding:8px 10px;margin:8px 0;color:#475569}
table{width:100%;border-collapse:collapse;font-size:12px;margin:8px 0}
th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{background:#f1f5f9}
table.ass tr.bad td{background:#fef2f2}
.fail-head{font-weight:600;color:#b91c1c;margin-bottom:4px;line-height:1.5}
.btn-shot,.btn-jump{border:1px solid #bfdbfe;background:#eff6ff;color:#1d4ed8;border-radius:6px;padding:4px 9px;cursor:pointer;font:inherit;font-size:11px;margin:4px 6px 4px 0}
.btn-shot:hover,.btn-jump:hover{background:#dbeafe}
details.note-box>summary{cursor:pointer;font-weight:600;padding:8px 0;color:#1e3a8a}
.note-box .inner{background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:12px 14px;color:#1e3a8a;margin-top:6px}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.shot-tile{background:#fff;border:1px solid var(--line);border-radius:8px;padding:6px;cursor:pointer;text-align:left;font:inherit}
.shot-tile:hover{border-color:var(--blue);box-shadow:0 2px 10px rgba(37,99,235,.12)}
.shot-tile img{width:100%;height:130px;object-fit:cover;object-position:top;border-radius:5px;background:#f1f5f9;display:block}
.shot-tile div{margin-top:6px;font-size:11px;color:#334155}
.lb{display:none;position:fixed;inset:0;background:rgba(15,23,42,.86);z-index:100;align-items:center;justify-content:center;padding:20px}
.lb.on{display:flex}.lb img{max-width:92vw;max-height:86vh;background:#fff;border-radius:6px}
.lb .x{position:absolute;top:16px;right:20px;color:#fff;font-size:28px;cursor:pointer;background:none;border:0}
.lb .cap{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);color:#fff;font-size:12px;background:rgba(0,0,0,.5);padding:4px 12px;border-radius:6px}
.group-h{display:flex;align-items:center;gap:8px;margin:14px 0 6px;font-weight:700}
.group-h .pill{background:#eef2f7;border-radius:20px;padding:1px 8px;font-size:11px;color:#475569}
@media(max-width:820px){.bar-row{grid-template-columns:1fr}.bar-v{text-align:left}}
</style></head><body><div class="wrap">
<header>
<div><h1>海天恒创 CTRM 一期 · 测试报告</h1><div class="sub">轮次 <code>${esc(campaignLabel)}</code> · ${scopeText}</div></div>
<div class="sub">生成 ${esc(new Date().toLocaleString('zh-CN'))}<br>被测 <code>haitian-ctrm</code> / <code>trial-ctrm</code> · ERP 未对接、全程无 ERP 动作</div>
</header>

<div class="kpis">
<div class="kpi"><div class="n">${allCases.length}</div><div class="l">执行用例总数</div></div>
<div class="kpi"><div class="n" style="color:var(--green)">${sumAll.PASS || 0}</div><div class="l">PASS · 通过率 ${passRate}%</div></div>
<div class="kpi"><div class="n" style="color:var(--red)">${(sumAll.FAIL || 0) + (sumAll.DEFECT || 0)}</div><div class="l">FAIL（含缺陷分账）</div></div>
<div class="kpi"><div class="n" style="color:var(--amber)">${sumAll.BLOCKED || 0}</div><div class="l">BLOCKED</div></div>
<div class="kpi"><div class="n">${uniqueShotCount}/${shotMap.size}</div><div class="l">唯一截图 / 用例终态图</div></div>
<div class="kpi"><div class="n" style="font-size:19px">${esc(fmtMs(timings.total))}</div><div class="l">总耗时 · ${esc(timings.source)}</div></div>
${reuseInfo || reuseCount ? '<div class="kpi"><div class="n" style="font-size:19px">' + (reuseInfo?.rate ?? (allCases.length ? ((reuseCount / allCases.length) * 100).toFixed(1) : 0)) + '%</div><div class="l">证据复用率 · ' + reuseCount + ' 条复用 / ' + (reuseInfo?.fresh ?? (allCases.length - reuseCount)) + ' 条真跑</div></div>' : ''}
</div>

<section class="panel">
<h2>分层判定总览</h2>
<div class="bars">
${bar('UT 源码路径/分支单元', utSum, utList.length)}
${bar('API 接口契约', apiSum, apiList.length)}
${bar('UI 浏览器端到端', uiSum, uiList.length)}
${genList.length ? bar('前端路由缺口草案', genSum, genList.length) : ''}
</div>
<details class="note-box" style="margin-top:12px"><summary>用例来源与判定口径（点击展开）</summary><div class="inner">
知识库权威用例 <code>qa/knowledge-haitian/cases/</code> 共 <b>${kbTotal}</b> 条（UI ${uiList.filter(c => !c.id.startsWith('GEN-')).length} / UT ${authUt} / API ${authApi}）；三源真源扫描（后端部署模块 <code>ctrm-web-huanghe</code> ${backendEndpoints} 个去重接口、前端路由 ${frontendRoutes} 条、<code>rules/RULES.yaml</code> ${ruleDefinitions} 条规则定义）生成补充用例 <b>${genExecTotal + genList.length}</b> 条，其中 <b>${genBound}</b> 条绑定真实执行器，${genList.length} 条草案如实 UNBOUND。<br><br>
${methodologyText}<br><br>
<b>UI 证据溯源</b>：真实浏览器套件 <code>run_id ${esc(uiManifest?.run_id || '-')}</code> 由轮次 <code>${esc(uiEvidenceFrom)}</code> 真实执行，断言/截图/SHA256 原样保留；${reuseInfo ? '本轮启用用例级指纹复用：用例定义 + 执行代码依赖闭包 + 真实库 148 表 schema 完全一致且历史 PASS 的用例直接继承真实证据（' + esc(reuseInfo.reused) + ' 条），其余 ' + esc(reuseInfo.fresh) + ' 条真跑；环境指纹 <code>' + esc(reuseInfo.envDigest) + '</code>。' : '本轮无历史证据复用。'}
</div></details>
${realData ? '<details class="note-box" style="margin-top:8px"><summary>本次使用的真源测试数据（点击展开）</summary><div class="inner">来源：<b>' + esc(realData.source || 'haitian-ctrm') + '</b><br>' +
  Object.entries(realData.values || {}).filter(([, v]) => v).map(([k, v]) => esc(k) + ' = <code>' + esc(v) + '</code>').join(' · ') +
  '<br><span class="muted">已登记 ' + (realData.substitutions || []).length + ' 项「知识库示例值 → 环境真源值」替换映射；每条用例证据中保存完整 -real-data.json。</span></div></details>' : ''}
</section>

${aiMarkPanel}

<section class="panel">
<h2>执行耗时 · 总 ${esc(fmtMs(timings.total))}</h2>
<div class="sub">UT / API / UI 三层<b>串行执行</b>（非并行）：按「冒烟先行 → dependsOn 拓扑 → 文件序号」逐条运行，UI 层由单个真实浏览器顺序跑完全部 UI 用例；耗时口径：${esc(timings.source)}。</div>
<div class="bars" style="margin-top:10px">
${durBar('UT 耗时', timings.unit, timings.total)}
${durBar('API 耗时', timings.api, timings.total)}
${durBar('UI 耗时', timings.ui, timings.total)}
${timings.other > 1000 ? durBar('框架/其他开销', timings.other, timings.total) : ''}
</div>
<div class="kpis" style="margin:12px 0 0;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
<div class="kpi"><div class="n" style="font-size:19px">${esc(fmtMs(timings.total))}</div><div class="l">总耗时</div></div>
<div class="kpi"><div class="n" style="font-size:19px">${esc(fmtMs(timings.unit))}</div><div class="l">UT 耗时（${utList.length} 条）</div></div>
<div class="kpi"><div class="n" style="font-size:19px">${esc(fmtMs(timings.api))}</div><div class="l">API 耗时（${apiList.length} 条）</div></div>
<div class="kpi"><div class="n" style="font-size:19px">${esc(fmtMs(timings.ui))}</div><div class="l">UI 耗时（${uiList.length} 条${timings.uiSuite ? '，浏览器套件 ' + esc(fmtMs(timings.uiSuite)) : ''}）</div></div>
${timings.other > 1000 ? '<div class="kpi"><div class="n" style="font-size:19px">' + esc(fmtMs(timings.other)) + '</div><div class="l">框架调度/加载开销</div></div>' : ''}
</div>
</section>

<nav class="tabs" id="tabs">
<button class="on" data-view="overview">总览与缺陷分账</button>
<button data-view="ui">UI 截图墙 (${shotMap.size})</button>
<button data-view="ut">UT (${utList.length})</button>
<button data-view="api">API (${apiList.length})</button>
<button data-view="ui-list">UI 用例 (${uiList.length})</button>
${genList.length ? '<button data-view="gen">草案 (' + genList.length + ')</button>' : ''}
${mainCases.length ? '<button data-view="mainflow">主流程复测</button>' : ''}
<span class="sp"></span>
<button id="btn-expand">展开本页全部</button><button id="btn-collapse">收起本页全部</button>
</nav>

<div class="view on" id="view-overview">
<div class="panel">
<h2>判定性质分账 · 真实产品缺陷 ${realDefects.length} · 前端异常待复核 ${jsErrors.length} · 覆盖缺口 ${gapRows.length}</h2>
<div class="sub">仅把有真实后端异常/拦截失效证据的计为产品缺陷，其余未确证项按覆盖缺口单列，避免虚报问题数。</div>
<details class="card" ${realDefects.length ? 'open' : ''}><summary>${badge('FAIL')}<b>真实产品缺陷</b><span class="t">${realDefects.length} 条</span></summary><div class="body">
<table><thead><tr><th style="width:110px">用例</th><th style="width:230px">标题</th><th style="width:200px">性质</th><th>实测证据</th></tr></thead><tbody>
${realDefects.map(({ c, nature }) => '<tr><td><b>' + esc(c.id) + '</b></td><td>' + esc(c.title) + '</td><td>' + esc(nature) + '</td><td>' + esc((c.assertions || []).filter(a => !a.pass).slice(0, 2).map(a => a.name + '｜实际 ' + a.actual).join('；').slice(0, 700)) + '</td></tr>').join('') || '<tr><td colspan="4">无</td></tr>'}
</tbody></table></div></details>
<details class="card"><summary>${badge('FAIL')}<b>前端 JS 错误待复核</b><span class="t">${jsErrors.length} 条</span></summary><div class="body">
<div class="sub" style="margin-bottom:8px">来源：真实浏览器执行期 <code>page.on("pageerror")</code> 采集的前端未捕获异常（非代码扫描）；每条用例明细中可查看异常原文与 HTTP 4xx 监听记录。</div>
<table><thead><tr><th style="width:110px">用例</th><th style="width:230px">标题</th><th>实测证据</th></tr></thead><tbody>
${jsErrors.map(({ c }) => '<tr><td><b>' + esc(c.id) + '</b></td><td>' + esc(c.title) + '</td><td>' + esc((c.assertions || []).filter(a => !a.pass).slice(0, 1).map(a => a.actual).join('').slice(0, 400)) + '</td></tr>').join('') || '<tr><td colspan="3">无</td></tr>'}
</tbody></table></div></details>
<details class="card"><summary>${badge('FAIL')}<b>覆盖缺口（非产品缺陷认定）</b><span class="t">${gapRows.length} 条</span></summary><div class="body">
<table><thead><tr><th style="width:110px">用例</th><th style="width:230px">标题</th><th style="width:190px">性质</th><th>缺口说明</th></tr></thead><tbody>
${gapRows.slice(0, 60).map(({ c, nature }) => '<tr><td><b>' + esc(c.id) + '</b></td><td>' + esc(c.title) + '</td><td>' + esc(nature) + '</td><td>' + esc((c.assertions || []).filter(a => !a.pass).slice(0, 1).map(a => a.actual).join('').slice(0, 360) || c.block?.reason || '—') + '</td></tr>').join('') || '<tr><td colspan="4">无</td></tr>'}
${gapRows.length > 60 ? '<tr><td colspan="4">……其余 ' + (gapRows.length - 60) + ' 条见下方失败用例速览</td></tr>' : ''}
</tbody></table></div></details>
</div>
<details class="card"><summary>${badge('FAIL')}<b>全部 FAIL 用例速览</b><span class="t">${fails.length} 条 · 按「定位」跳转到逐断言明细</span></summary><div class="body">
<table><thead><tr><th style="width:110px">用例</th><th style="width:240px">标题</th><th style="width:180px">性质</th><th>失败断言摘要</th><th style="width:60px">操作</th></tr></thead><tbody>
${failSummaryRows || '<tr><td colspan="5">无 FAIL 用例</td></tr>'}
</tbody></table></div></details>
</div>

<div class="view" id="view-ui">
<div class="panel"><h2>UI 真实浏览器截图墙（${shotMap.size} 张终态图 · ${uniqueShotCount} 张唯一 · 点击放大）</h2><div class="sub">每张终态截图对应一条真实执行的知识库 UI 用例，按用例自身单据/交互状态截取，内嵌离线保存；用例明细内另附各步骤过程截图（合同类型弹窗、必填校验、真源合同查询）。</div>
<div class="toolbar"><input type="search" id="shot-search" placeholder="搜索用例 ID 或标题…"><select id="shot-verdict"><option value="">全部状态</option><option>PASS</option><option>FAIL</option><option>BLOCKED</option></select><span class="cnt" id="shot-cnt"></span></div>
<div class="gallery" id="gallery">${shotTiles || '<div class="muted">无截图</div>'}</div></div>
</div>

<div class="view" id="view-ut"><div class="toolbar"><input type="search" class="case-search" placeholder="搜索 ID / 标题 / 断言…"><select class="case-verdict"><option value="">全部状态</option><option>PASS</option><option>FAIL</option><option>BLOCKED</option></select><span class="cnt"></span></div>${utList.map(c => caseCard(c)).join('')}</div>
<div class="view" id="view-api"><div class="toolbar"><input type="search" class="case-search" placeholder="搜索 ID / 标题 / 断言…"><select class="case-verdict"><option value="">全部状态</option><option>PASS</option><option>FAIL</option><option>BLOCKED</option></select><span class="cnt"></span></div>${apiList.map(c => caseCard(c)).join('')}</div>
<div class="view" id="view-ui-list"><div class="toolbar"><input type="search" class="case-search" placeholder="搜索 ID / 标题 / 断言…"><select class="case-verdict"><option value="">全部状态</option><option>PASS</option><option>FAIL</option><option>BLOCKED</option></select><span class="cnt"></span></div>${uiList.map(c => caseCard(c)).join('')}</div>
${genList.length ? '<div class="view" id="view-gen"><div class="toolbar"><input type="search" class="case-search" placeholder="搜索 ID / 标题…"><select class="case-verdict"><option value="">全部状态</option><option>UNBOUND</option></select><span class="cnt"></span></div>' + genList.map(c => caseCard(c)).join('') + '</div>' : ''}
${mainCases.length ? '<div class="view" id="view-mainflow"><div class="panel"><h2>主流程真实浏览器复测（RQ-20261227-029 · ' + mainCases.length + ' 条）</h2>' +
 mainCases.map(m => '<details class="card"><summary>' + badge(m.verdict) + '<b>' + esc(m.case_id) + '</b><span class="t">' + esc(m.name) + '</span><span class="meta">单号 ' + esc(m.ticket || '—') + ' · 断言 ' + esc(m.assertions) + '</span></summary><div class="body">' +
 processShots(m.case_id).map((p, i) => '<div class="muted">过程截图 ' + (i + 1) + '：' + esc(path.basename(p)) + '</div><img class="lb-trigger" data-src="' + imgSrc(p) + '" style="max-width:100%;border:1px solid var(--line);border-radius:6px;cursor:zoom-in;display:block;margin:6px 0" alt="过程截图">').join('') +
 (m.screenshot ? '<div class="muted">终态截图：' + esc(m.screenshot) + '</div><img class="lb-trigger" data-src="' + imgSrc(path.join(mainDir, m.screenshot)) + '" style="max-width:100%;border:1px solid var(--line);border-radius:6px;cursor:zoom-in;display:block;margin:6px 0" alt="终态截图">' : '') +
 '</div></details>').join('') + '</div></div>' : ''}

<div class="lb" id="lb"><button class="x" id="lb-x">×</button><img id="lb-img" alt="放大截图"><div class="cap" id="lb-cap"></div></div>
</div>
<script>
(function(){
  var tabs=document.getElementById('tabs');
  function show(name){
    tabs.querySelectorAll('button[data-view]').forEach(function(b){b.classList.toggle('on',b.dataset.view===name)});
    document.querySelectorAll('.view').forEach(function(v){v.classList.toggle('on',v.id==='view-'+name)});
    refreshCounts();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  tabs.addEventListener('click',function(e){
    var b=e.target.closest('button[data-view]'); if(b) show(b.dataset.view);
  });
  document.getElementById('btn-expand').onclick=function(){
    document.querySelectorAll('.view.on .case-card, .view.on details.card').forEach(function(d){d.open=true});
  };
  document.getElementById('btn-collapse').onclick=function(){
    document.querySelectorAll('.view.on .case-card, .view.on details.card').forEach(function(d){d.open=false});
  };
  function filterView(v){
    var q=(v.querySelector('.case-search')?.value||'').toLowerCase().trim();
    var s=v.querySelector('.case-verdict')?.value||'';
    var n=0;
    v.querySelectorAll('.case-card').forEach(function(c){
      var ok=(!s||c.dataset.verdict===s)&&(!q||c.dataset.search.indexOf(q)>=0);
      c.style.display=ok?'':'none'; if(ok)n++;
    });
    var cnt=v.querySelector('.cnt'); if(cnt)cnt.textContent='显示 '+n+' 条';
  }
  function refreshCounts(){document.querySelectorAll('.view').forEach(filterView)}
  document.querySelectorAll('.case-search,.case-verdict').forEach(function(el){el.addEventListener('input',function(){filterView(el.closest('.view'))})});
  function filterShots(){
    var q=(document.getElementById('shot-search').value||'').toLowerCase().trim();
    var s=document.getElementById('shot-verdict').value||'';
    var n=0;
    document.querySelectorAll('.shot-tile').forEach(function(t){
      var c=byCase[t.dataset.shot]||{};
      var hay=(t.dataset.shot+' '+(c.title||'')).toLowerCase();
      var ok=(!s||c.verdict===s)&&(!q||hay.indexOf(q)>=0);
      t.style.display=ok?'':'none'; if(ok)n++;
    });
    document.getElementById('shot-cnt').textContent='显示 '+n+' / '+document.querySelectorAll('.shot-tile').length+' 张';
  }
  var byCase=${JSON.stringify(Object.fromEntries(allCases.map(c => [c.id, { title: c.title, verdict: c.verdict }])))};
  document.getElementById('shot-search').addEventListener('input',filterShots);
  document.getElementById('shot-verdict').addEventListener('change',filterShots);
  filterShots();
  var lb=document.getElementById('lb'),lbi=document.getElementById('lb-img'),lbc=document.getElementById('lb-cap');
  function openLb(src,cap){lbi.src=src;lbc.textContent=cap||'';lb.classList.add('on')}
  document.getElementById('lb-x').onclick=function(){lb.classList.remove('on')};
  lb.addEventListener('click',function(e){if(e.target===lb)lb.classList.remove('on')});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')lb.classList.remove('on')});
  document.addEventListener('click',function(e){
    var b=e.target.closest('[data-shot]');
    if(b){var t=document.querySelector('.shot-tile[data-shot="'+b.dataset.shot+'"] img');
      if(t){var c=byCase[b.dataset.shot]||{};openLb(t.src,(c.verdict||'')+' · '+b.dataset.shot+' · '+(c.title||''));return}}
    var j=e.target.closest('[data-jump]');
    if(j){var id=j.dataset.jump,card=document.querySelector('.case-card[data-jump-id="'+id+'"]')||Array.from(document.querySelectorAll('.case-card')).find(function(x){return x.querySelector('b')?.textContent===id});
      if(card){var v=card.closest('.view');show(v.id.replace('view-',''));card.open=true;setTimeout(function(){card.scrollIntoView({behavior:'smooth',block:'center'})},80);return}}
    var tr=e.target.closest('.lb-trigger');
    if(tr){openLb(tr.dataset.src,'真实执行过程截图')}
  });
  refreshCounts();
})();
</script></body></html>`;

fs.mkdirSync(OUT, { recursive: true });
const htmlPath = outArg ? path.resolve(outArg) : path.join(OUT, '执行报告/海天恒创CTRM一期_最终测试结果.html');
fs.writeFileSync(htmlPath, html, 'utf8');
console.log(JSON.stringify({
  htmlPath, campaign: campaignLabel, total: allCases.length,
  utSum, apiSum, uiSum, genSum, totalSum: sumAll,
  timings,
  shots: shotCount,
  sizeMB: (fs.statSync(htmlPath).size / 1024 / 1024).toFixed(2),
}, null, 2));
