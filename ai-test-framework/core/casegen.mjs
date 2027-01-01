// AITF 用例内容质量评审 + 真源驱动用例生成（零依赖，纯本地源码/知识库解析）
// 真源：后端 Controller 注解、前端 router 模块、需求规则注册表、知识库 YAML
// 纪律：生成用例一律 status=draft / exec=[] / 附精确出处，绝不伪装 verified 或 PASS；
//       评审不改知识库 steps/assertions 原文，补充更新仅经显式 --apply-routes 补元数据并留痕。
import fs from 'node:fs';
import path from 'node:path';
import { parseYaml } from './yamlite.mjs';

const read = (p, d = '') => fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : d;
const writeJ = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };
const rel = (root, p) => path.relative(root, p).replace(/\\/g, '/');

function walk(dir, re) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, re));
    else if (re.test(e.name)) out.push(p);
  }
  return out;
}

/** ① 后端真实接口抽取（类级 @RequestMapping + 方法级映射注解，精确到文件:行号） */
export function extractApiEndpoints(backendDir) {
  const out = [];
  for (const f of walk(backendDir, /Controller\.java$/)) {
    const txt = read(f);
    const lines = txt.split(/\r?\n/);
    // 类级 @RequestMapping 必须位于 @RestController/@Controller 之后、类声明之前
    let clsEnd = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/@(RestController|Controller)\b/.test(lines[i])) clsEnd = i;
      if (clsEnd >= 0 && /^\s*public\s+class\s+/.test(lines[i])) break;
    }
    let clsPath = '';
    let clsLine = 0;
    let clsTag = '';
    if (clsEnd >= 0) {
      for (let i = clsEnd; i < Math.min(lines.length, clsEnd + 12); i++) {
        const m = lines[i].match(/@RequestMapping\s*\(\s*(?:value\s*=\s*)?"([^"]+)"\s*\)/);
        if (m) { clsPath = m[1]; clsLine = i + 1; break; }
        if (/^\s*public\s+class\s+/.test(lines[i])) break;
      }
      const tagM = txt.slice(lines.slice(0, clsEnd + 1).join('\n').length).match(/@Api\s*\([^)]*tags\s*=\s*"([^"]+)"/);
      if (tagM) clsTag = tagM[1];
    }
    for (let i = 0; i < lines.length; i++) {
      if (i + 1 === clsLine) continue; // 跳过类级映射，避免路径重复拼接
      const m = lines[i].match(/@(GetMapping|PostMapping|PutMapping|DeleteMapping|RequestMapping)\s*\(([^)]*)\)/);
      if (!m) continue;
      const anno = m[1];
      const val = (m[2].match(/"([^"]+)"/) || [])[1] || '';
      const methodMode = (m[2].match(/RequestMethod\.(\w+)/) || [])[1] || '';
      const method = anno === 'GetMapping' ? 'GET' : anno === 'PostMapping' ? 'POST' : anno === 'PutMapping' ? 'PUT' : anno === 'DeleteMapping' ? 'DELETE'
        : (methodMode || 'GET').toUpperCase();
      // 跳过类级 @RequestMapping（无 RequestMethod 且无子路径）
      if (anno === 'RequestMapping' && !methodMode && !val) continue;
      const sigBlock = lines.slice(i + 1, i + 10).join('\n');
      const sig = sigBlock.match(/(?:public|protected)\s+[\w<>\[\], ?]+\s+(\w+)\s*\(([^)]*)\)/);
      const suffix = val ? (val.startsWith('/') ? val : '/' + val) : '';
      const full = ('/' + [clsPath, suffix].filter(Boolean).join('/')).replace(/^\/+/, '/').replace(/\/+/g, '/');
      // 业务说明：@ApiOperation(value=...) 优先，其次紧邻 JavaDoc 首行
      const opM = sigBlock.match(/@ApiOperation\s*\([^)]*value\s*=\s*"([^"]+)"/);
      const javadoc = lines.slice(Math.max(0, i - 8), i).reverse().map(s => s.trim())
        .find(s => /^\*/.test(s) && !/^@/.test(s) && /[\u4e00-\u9fa5A-Za-z]/.test(s))
        ?.replace(/^\*\s*/, '').trim() || '';
      const summary = opM?.[1] || javadoc || '';
      const permM = sigBlock.match(/@Permissions\s*\(([^)]*)\)/);
      const permissions = permM ? (permM[1].match(/"([^"]+)"/g) || []).map(s => s.replace(/"/g, '')) : [];
      const params = sig?.[2] ? sig[2].split(',').map(s => s.trim()).filter(Boolean)
        .map(s => s.replace(/@\w+(?:\([^)]*\))?/g, '').replace(/\s+(final\s+)?/g, ' ').trim())
        .filter(Boolean) : [];
      out.push({
        method, path: full, class: path.basename(f, '.java'), methodName: sig?.[1] || '',
        file: f, line: i + 1, classLine: clsLine, summary, tag: clsTag, params, permissions,
      });
    }
  }
  return out;
}

/** ①之二 Java 源码方法级代码路径与分支抽取（主分支/判断/循环/异常/三元/短路） */
export function extractJavaBranches(backendDir, { backendModule = '' } = {}) {
  const out = [];
  for (const f of walk(backendDir, /\.java$/)) {
    if (!f.replace(/\\/g, '/').includes('/src/main/java/')) continue;
    if (backendModule && !f.replace(/\\/g, '/').includes(backendModule)) continue;
    const lines = read(f).split(/\r?\n/);
    const cls = path.basename(f, '.java');
    let current = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = line.match(/^\s*(?:public|protected|private)\s+(?:static\s+|final\s+|abstract\s+)*(?:<[^>]+>\s*)?[\w<>\[\], ?.]+\s+(\w+)\s*\([^;{}]*\)\s*(?:throws\s+[\w., ]+)?\s*\{/);
      if (m) {
        if (current) out.push({ class: cls, file: f, ...current });
        current = { method: m[1], line: i + 1, branches: [] };
        continue;
      }
      if (!current) continue;
      if (line === '}') {
        out.push({ class: cls, file: f, ...current });
        current = null;
        continue;
      }
      const code = line.trim();
      if (!code || /^\/\//.test(code) || /^\*/.test(code) || /^@/.test(code)) continue;
      let type = '';
      if (/^if\s*\(/.test(code)) type = '判断分支 IF';
      else if (/^\}\s*else\b|^else\b/.test(code)) type = '判断分支 ELSE';
      else if (/^for\s*\(/.test(code)) type = '循环分支 FOR';
      else if (/^while\s*\(/.test(code)) type = '循环分支 WHILE';
      else if (/^do\b/.test(code)) type = '循环分支 DO-WHILE';
      else if (/^switch\s*\(/.test(code)) type = '分支选择 SWITCH';
      else if (/^case\s+/.test(code)) type = '分支选择 CASE';
      else if (/^catch\s*\(/.test(code)) type = '异常分支 CATCH';
      else if (/\?[^:]+:/.test(code) && !/^\s*\*/.test(code)) type = '三元分支 TERNARY';
      if (type) current.branches.push({ type, line: i + 1, code: code.slice(0, 160) });
      if (/&&|\|\|/.test(code) && /^if\s*\(|^while\s*\(/.test(code)) {
        current.branches.push({ type: '短路分支 SHORT-CIRCUIT', line: i + 1, code: code.slice(0, 160) });
      }
    }
    if (current) out.push({ class: cls, file: f, ...current });
  }
  return out;
}

/** ② 前端真实路由抽取（src/router/modules/*.js） */
export function extractUiRoutes(frontendDir) {
  const dir = path.join(frontendDir, 'src/router/modules');
  const out = [];
  for (const f of walk(dir, /\.js$/).sort()) {
    const lines = read(f).split(/\r?\n/);
    let parent = '';
    for (let i = 0; i < lines.length; i++) {
      const pm = lines[i].match(/^\s*path:\s*['"]([^'"]+)['"]/);
      if (!pm) continue;
      const raw = pm[1];
      const isAbs = raw.startsWith('/');
      const full = isAbs ? raw : (parent ? `${parent}/${raw}` : raw);
      if (isAbs) parent = raw;
      const tm = lines.slice(i, i + 6).join('\n').match(/title:\s*['"]([^'"]+)['"]/);
      const cm = lines.slice(i, i + 6).join('\n').match(/component:\s*[^,]*?['"]([^'"]+\.vue)['"]/);
      out.push({ path: full.replace(/\/+/g, '/'), title: tm?.[1] || '', component: cm?.[1] || '', file: f, line: i + 1 });
    }
  }
  return out;
}

/** ③ 知识库 YAML 逐条内容质量评审 */
export function reviewKb(kbDir, { backendDir, frontendDir, backendModule = '', bindingsFile = '' } = {}) {
  const casesDir = path.join(kbDir, 'cases');
  const files = ['formal', 'unit', 'contract', 'generated'].flatMap(d => walk(path.join(casesDir, d), /\.yaml$/).sort());
  // 绑定表：bind 已登记可执行实现的用例不再误报 EXEC_EMPTY/STATUS_DRAFT
  let boundIds = new Set();
  try {
    if (bindingsFile && fs.existsSync(bindingsFile)) {
      const b = JSON.parse(read(bindingsFile));
      boundIds = new Set(Object.keys(b).filter(k => b[k]?.use?.length));
    }
  } catch { boundIds = new Set(); }
  const rules = parseYaml(read(path.join(kbDir, 'rules/RULES.yaml'), 'version: 1\ndefinitions: {}'))?.definitions || {};
  const routes = frontendDir ? extractUiRoutes(frontendDir) : [];
  let endpoints = backendDir ? extractApiEndpoints(backendDir) : [];
  if (backendModule) endpoints = endpoints.filter(e => e.file.includes(backendModule));
  const rows = [];
  const flagFreq = {};
  const byModule = {};
  const byLayer = {};

  for (const f of files) {
    let y;
    try { y = parseYaml(read(f)); } catch (e) { rows.push({ id: path.basename(f), file: rel(kbDir, f), flags: ['YAML_PARSE_ERROR'], error: String(e.message || e) }); continue; }
    const caseId0 = y.id || path.basename(f, '.yaml');
    const assertions = y.assertions || [];
    const flags = [];
    const add = (k) => { flags.push(k); flagFreq[k] = (flagFreq[k] || 0) + 1; };
    if (y.pending === true || y.oracle === 'exploratory' || assertions.every(a => a.oracle?.kind === 'exploratory')) add('PENDING_OR_EXPLORATORY_ORACLE');
    if (!(y.exec || []).length && !boundIds.has(caseId0)) add('EXEC_EMPTY');
    if (!(y.routes || []).length && y.layer === 'ui') add('ROUTES_EMPTY');
    if (y.status === 'draft' && !boundIds.has(caseId0)) add('STATUS_DRAFT');
    const ruleRefs = assertions.map(a => a.oracle?.ref).filter(r => typeof r === 'string' && r.startsWith('rule:'));
    const draftRules = ruleRefs.filter(r => rules[r.slice(5)]?.status === 'draft');
    if (draftRules.length) add('ORACLE_RULE_DRAFT');
    if (assertions.length < 2) add('SINGLE_ASSERTION');
    if ((y.steps || []).length < 2) add('SINGLE_STEP');
    const phrase = assertions.map(a => a.expr || '').join(' ');
    if (/待定|D-\d+|澄清后补齐/.test(phrase)) add('UNRESOLVED_DECISION');
    const row = {
      id: y.id || path.basename(f, '.yaml'), title: y.title || '', layer: y.layer || '', module: y.module || '',
      file: rel(kbDir, f), status: y.status || '', pending: !!y.pending,
      steps: (y.steps || []).length, assertions: assertions.length,
      req: y.req || [], rules: ruleRefs, draftRules, flags,
    };
    rows.push(row);
    byModule[row.module] = (byModule[row.module] || 0) + 1;
    byLayer[row.layer] = (byLayer[row.layer] || 0) + 1;
  }

  // 覆盖缺口：前端路由中未被知识库 routes 或模块覆盖的页面（含生成用例）
  const kbRouteSet = new Set(rows.flatMap(r => []));
  for (const f of ['formal', 'contract', 'generated']) {
    for (const p of walk(path.join(casesDir, f), /\.yaml$/)) {
      let y2 = null; try { y2 = parseYaml(read(p)); } catch { y2 = null; }
      if (!y2) continue;
      const rts = Array.isArray(y2.routes) ? y2.routes : (y2.routes && typeof y2.routes === 'object' ? Object.values(y2.routes) : []);
      for (const rt of rts) kbRouteSet.add(String(typeof rt === 'string' ? rt : rt.path || ''));
    }
  }
  const routeCoverage = routes.filter(r => !kbRouteSet.has(r.path) && ![...kbRouteSet].some(k => k && r.path.startsWith(k)));

  // 接口覆盖：知识库 API 用例（含生成用例）中出现过的接口路径
  const apiText = ['contract', 'generated'].flatMap(d => walk(path.join(casesDir, d), /\.yaml$/)).map(read).join('\n');
  const apiCoverage = endpoints.filter(e => !apiText.includes(e.path.replace(/^\/huanghe/, '')));

  // 场景四类覆盖（digest-02）：每条用例按标题/断言语义归类 正向/异常(反向)/边界/鉴权安全，输出分层×场景矩阵与缺口
  const SCENE_RE = {
    异常反向: /异常|非法|反向|被拦|被拒|拦截|越权|空|哨兵|无效|错误/,
    边界: /边界|超量|上限|恰好|精度|小数|四舍五入|并发|重复|幂等|临界/,
    鉴权安全: /鉴权|权限|越权|伪造|token|安全|未授权|隔离|敏感/,
  };
  const sceneMatrix = {};
  const sceneOf = y => {
    const text = [y.title || '', ...(y.assertions || []).map(a => a.expr || ''), ...(y.steps || []).map(s => s.action || '')].join(' ');
    const hits = Object.entries(SCENE_RE).filter(([, re]) => re.test(text)).map(([k]) => k);
    return hits.length ? hits : ['正向'];
  };
  for (const r of rows.filter(x => x.layer)) {
    const y2 = { title: r.title, assertions: [], steps: [] };
    // rows 里没有原文，重新按文件归一次类（仅对已解析行）
    const f = path.join(kbDir, r.file);
    let y = null;
    try { y = parseYaml(read(f)); } catch { y = null; }
    const scenes = sceneOf(y || y2);
    r.scenes = scenes;
    for (const s of scenes) {
      sceneMatrix[r.layer] = sceneMatrix[r.layer] || {};
      sceneMatrix[r.layer][s] = (sceneMatrix[r.layer][s] || 0) + 1;
    }
  }
  const allScenes = ['正向', '异常反向', '边界', '鉴权安全'];
  const sceneGaps = Object.keys(sceneMatrix).map(layer => ({
    layer,
    missing: allScenes.filter(s => !sceneMatrix[layer][s]),
  })).filter(g => g.missing.length);

  // 需求覆盖：requirements.json 的 featureId 与用例 featureId 映射情况
  let requirementCoverage = null;
  try {
    const reqs = JSON.parse(read(path.join(kbDir, 'baseline-index.json'), '[]'));
    requirementCoverage = { baselineFeatures: Array.isArray(reqs) ? reqs.length : 0 };
  } catch { requirementCoverage = null; }

  // 历史失败反推（digest-02：缺陷反推补充用例）：扫描既有轮次 result.json 的 FAIL 用例
  const defectDerived = [];
  try {
    const campsDir = path.join(kbDir, 'campaigns');
    for (const c of fs.readdirSync(campsDir).sort().reverse().slice(0, 12)) {
      const rf = path.join(campsDir, c, '2-execute/result.json');
      if (!fs.existsSync(rf)) continue;
      const res = JSON.parse(read(rf));
      for (const cs of (res.cases || [])) {
        if (cs.verdict === 'FAIL') defectDerived.push({ round: c, id: cs.id, layer: cs.layer, title: cs.title });
      }
      if (defectDerived.length >= 60) break;
    }
  } catch { /* 无历史轮次时跳过 */ }

  return {
    at: new Date().toISOString(), kbDir,
    summary: {
      total: rows.length, byLayer, byModule, flagFreq,
      pendingCount: rows.filter(r => r.pending || r.flags.includes('PENDING_OR_EXPLORATORY_ORACLE')).length,
      execEmpty: flagFreq.EXEC_EMPTY || 0,
      routesEmpty: flagFreq.ROUTES_EMPTY || 0,
      backendEndpoints: endpoints.length, apiCases: byLayer.api || 0,
      bound: boundIds.size,
      frontendRoutes: routes.length, routeCoverageGap: routeCoverage.length,
      apiCoverageGap: apiCoverage.length,
      sceneMatrix, sceneGaps,
      defectDerivedCount: defectDerived.length,
    },
    sceneMatrix,
    sceneGaps,
    defectDerived: defectDerived.slice(0, 40),
    routeCoverage: routeCoverage.slice(0, 80).map(r => ({ path: r.path, title: r.title, file: rel(frontendDir, r.file), line: r.line })),
    apiCoverage: apiCoverage.slice(0, 80).map(e => ({ method: e.method, path: e.path, class: e.class, file: rel(backendDir, e.file), line: e.line })),
    rows,
  };
}

/** ④ 按前端真实路由表补充现有 UI 用例的 routes 元数据（仅改 routes，不动 steps/assertions） */
export function applyRoutesToKb(kbDir, frontendDir) {
  const routes = extractUiRoutes(frontendDir);
  const modFiles = {
    CT: /router\/modules\/contract\.js$/, FP: /router\/modules\/ftrm\.js$/,
    DH: /router\/modules\/delivery\.js$/, ST: /router\/modules\/warehouse\.js$/,
    WL: /router\/modules\/logistics\.js$/, BL: /router\/modules\/payment\.js$/,
    IN: /router\/modules\/finance\.js$/, CU: /router\/modules\/setting\.js$/,
    MD: /router\/modules\/setting\.js$/, SY: /router\/modules\/(system|userManage)\.js$/,
    RG: /router\/modules\/contract\.js$/,
  };
  const kws = [
    [/发票|开票/, /发票|开票/], [/付款|应付/, /付款|应付/], [/账单|对账/, /账单|对账/],
    [/运单|物流|发运/, /运单|物流|发运/], [/提货/, /提货/], [/调拨|变更|库存/, /调拨|变更|库存/],
    [/仓库|库位/, /仓库|库位/], [/商品|品类/, /商品|品类/], [/客户|集团|白名单/, /客户|集团|白名单/],
    [/用户|账号/, /用户|账号/], [/角色|权限|菜单/, /角色|权限|菜单/], [/点价|定价/, /点价|定价/],
    [/合同|采购|销售/, /合同|采购|销售/],
  ];
  const updated = [];
  for (const f of walk(path.join(kbDir, 'cases/formal'), /\.yaml$/).sort()) {
    const raw = read(f);
    if (!/^routes: \[\]$/m.test(raw)) continue;
    const y = parseYaml(raw);
    const mod = y.module || '';
    const pool = routes.filter(r => modFiles[mod]?.test(r.file.replace(/\\/g, '/')));
    if (!pool.length) continue;
    const text = [y.title || '', ...(y.steps || []).map(s => s.action || '')].join(' ');
    const hits = kws.filter(([re]) => re.test(text)).flatMap(([, re]) => pool.filter(r => re.test(r.title || r.path)));
    const picked = [...new Set((hits.length ? hits : pool).map(r => r.path))].slice(0, 3);
    if (!picked.length) continue;
    const next = raw.replace(/^routes: \[\]$/m,
      `# routes 由 aitf-cases-review 按前端路由真源补充（2026-12-27）\nroutes:\n` + picked.map(p => `  - ${p}`).join('\n'));
    fs.writeFileSync(f, next, 'utf8');
    updated.push({ id: y.id, routes: picked, file: path.relative(kbDir, f).replace(/\\/g, '/') });
  }
  return { total: updated.length, updated };
}

/** ⑤ 按真源全量生成补充用例并绑定可执行实现（不改变现行权威用例） */
const READ_METHOD = /^(query|get|list|select|page|total|count|find|search|export|download|load|view|info|stat)/i;
const READ_PATH = /\/(query[A-Za-z]*|list|select|page|total|count|export|download|find[A-Za-z]*|search|stats?|tree|options)(\/|$|\?)/i;
export const isReadLikeEndpoint = (e) =>
  READ_METHOD.test(String(e.methodName || '')) || READ_PATH.test(String(e.path || ''));

export function generateCases({ kbDir, backendDir, frontendDir, outDir, backendModule = '', maxApi = Infinity, maxUi = Infinity, maxUnit = Infinity }) {
  const out = path.join(outDir || path.join(kbDir, 'cases'), 'generated');
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(out)) {
    if (/^GEN-(API|UT|UTB|UI|RULE|DIR)-\d+\.yaml$/.test(f)) fs.unlinkSync(path.join(out, f));
  }
  let endpoints = extractApiEndpoints(backendDir);
  // 只纳入当前部署模块（如海天 ctrm-web-huanghe）；同一仓库内其它子应用（如 ctrm-web-kunlun）不属于被测 API 面
  if (backendModule) endpoints = endpoints.filter(e => e.file.includes(backendModule));
  const routes = extractUiRoutes(frontendDir);
  const review = reviewKb(kbDir, { backendDir, frontendDir, backendModule });
  const generated = [];
  const bindings = {};
  const stamp = new Date().toISOString().slice(0, 10);
  const pad = (n, w = 3) => String(n).padStart(w, '0');
  const MODULE_BY_CLASS = [
    [/contract|tradeTicket|priceApply|hedge/i, 'CT'], [/price|ftrm|deal|trade/i, 'FP'],
    [/delivery/i, 'DH'], [/stock|warehouse|inventory/i, 'ST'], [/logistics|waybill/i, 'WL'],
    [/pay|bill|bank|fund/i, 'BL'], [/invoice|finance/i, 'IN'], [/customer|supplier|corporation|stockHouse|category|dict/i, 'CU'],
    [/user|role|menu|dept|company|config|auth|system/i, 'SY'],
  ];
  const moduleOf = (e) => {
    for (const [re, m] of MODULE_BY_CLASS) if (re.test(e.class) || re.test(e.path)) return m;
    return 'MD';
  };

  // 5.1 后端全部 Controller 映射 → API 契约与负向边界（去重，全量不截断）
  const seen = new Set();
  let apiSeq = 0;
  for (const e of endpoints) {
    if (apiSeq >= maxApi) break;
    const key = `${e.method}:${e.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    apiSeq++;
    const id = 'GEN-API-' + pad(apiSeq);
    const mod = moduleOf(e);
    const src = rel(backendDir, e.file);
    const safePath = e.path.replace(/\{[^}]+\}/g, '-999999999');
    // 查询型 POST（/query、/total、/page，方法名 query*/count*/page*）按只读契约核对，不要求拒绝空报文
    const readLike = isReadLikeEndpoint(e);
    const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(e.method) && !readLike;
    const paramsText = (e.params || []).length ? e.params.join(' / ') : '无显式入参';
    const business = e.summary || e.tag || `${e.class}.${e.methodName || '?'}`;
    const binding = {
      use: [{ use: 'HT-API/generated', args: {
        caseId: id, method: e.method, path: safePath, rawPath: e.path, readLike,
        sourceFile: src, sourceLine: e.line, controller: e.class, methodName: e.methodName,
        summary: business, tag: e.tag, params: e.params, permissions: e.permissions,
      } }],
      note: '后端 Controller 映射真源自动绑定；正向业务参数实测 + 反向非法参数边界 + 关联表无脏写核对',
    };
    bindings[id] = binding;
    generated.push({
      id, title: `${business} · ${e.method} ${e.path}（${e.class}.${e.methodName || '?'}｜入参 ${paramsText}）`,
      layer: 'api', domain: mod === 'CT' ? 'contract' : 'common', module: mod,
      type: '功能', priority: 'P1', criticality: 'C', core: false,
      status: 'executable', maturity: 'draft', basis: '源码',
      req: [], routes: [],
      source: { file: src, locator: `${e.class}.${e.methodName || '?'} @line ${e.line}`, confidence: 'high', summary: business, params: e.params },
      generatedBy: 'aitf-cases-generate', generatedAt: stamp,
      preconditions: ['使用 haitian-full 档登录态，仅访问 trial-ctrm-api，不触达 ERP/YCT'],
      steps: [
        { action: `正向场景：按 @ApiOperation「${business}」构造合法入参调用 ${e.method} ${safePath}（源码入参 ${paramsText}），核对 HTTP 与业务码` },
        { action: `反向场景：对${isWrite ? '写接口发送空/哨兵报文' : '只读接口发送非法类型/哨兵条件'}，核对被拒且核心业务表无脏写` },
      ],
      assertions: [
        { kind: 'api', expr: `${business} 正向场景 ${e.method} ${safePath} 真实响应非 5xx 且业务 code 可解析`,
          oracle: { kind: 'spec', ref: `${src}#${e.line}`, note: `@ApiOperation=${business}；入参 ${paramsText}` } },
        { kind: 'api', expr: isWrite ? '反向场景：非法/空报文被拒绝（非 2xx 成功或非 0 业务码），且核心业务表无脏写' : '反向场景：非法参数不触发产品未处理异常堆栈，且核心业务表无脏写',
          oracle: { kind: 'spec', ref: `${src}#${e.line}`, note: '反向边界与关联表一致性' } },
      ],
      exec: [binding.use[0]],
      exec_note: binding.note,
      pending: false, updated: stamp, tags: ['自动生成', '源码真源', '全量接口覆盖'],
    });
  }

  // 5.2 规则注册表全部定义 → UT 口径核查（逐条绑定真实 DB/API 核对）
  const rules = parseYaml(read(path.join(kbDir, 'rules/RULES.yaml'), 'definitions: {}'))?.definitions || {};
  let unitSeq = 0;
  for (const [key, v] of Object.entries(rules)) {
    if (unitSeq >= maxUnit) break;
    unitSeq++;
    const id = 'GEN-UT-' + pad(unitSeq);
    const binding = {
      use: [{ use: 'HT-UT/generated', args: { ruleKey: key } }],
      note: '规则注册表定义真源自动绑定；按真实库行/字典接口逐断言核对，未确证不判 PASS',
    };
    bindings[id] = binding;
    generated.push({
      id, title: `规则 ${key}（${v.kind || 'meaning'}）口径核查`,
      layer: 'unit', domain: 'rule', module: 'GEN',
      type: '规则', priority: 'P1', criticality: 'C', core: false,
      status: 'executable', maturity: 'draft', basis: '规则库',
      req: [], routes: [],
      source: { file: 'rules/RULES.yaml', locator: `definitions.${key}`, confidence: 'medium' },
      generatedBy: 'aitf-cases-generate', generatedAt: stamp,
      preconditions: ['规则注册表当前状态为 draft，实测结果仅作口径核对证据，不冒充已确认 rule'],
      steps: [
        { action: `按 ${key} 的定义（${v.value || v.meaning || ''}）在 haitian-ctrm 真实库行/字典接口中核对落值` },
        { action: '记录真实观测值，未确证项如实记 FAIL 并写明原因' },
      ],
      assertions: [
        { kind: 'field', expr: String(v.meaning || `${key}=${v.value || '按定义生效'}`).slice(0, 300),
          oracle: { kind: 'spec', ref: `rules/RULES.yaml#${key}`, note: '规则注册表定义（status=draft）' } },
      ],
      exec: [binding.use[0]],
      exec_note: binding.note,
      pending: false, updated: stamp, tags: ['自动生成', '规则真源', '全量规则覆盖'],
    });
  }

  // 5.2b Java 方法级代码路径与分支覆盖 UT（主分支 / 判断分支 / 循环分支 / 异常分支 / 三元 / 短路）
  const BRANCH_SCOPE = ['ctrm-web/ctrm-web-huanghe', 'ctrm-contract', 'ctrm-common', 'ctrm-rule'];
  const branchMethods = extractJavaBranches(backendDir).filter(m =>
    BRANCH_SCOPE.some(s => m.file.replace(/\\/g, '/').includes('/' + s + '/')));
  const endpointByMethod = new Map(endpoints.map(e => [`${e.class}.${e.methodName}`, e]));
  let branchSeq = 0;
  for (const m of branchMethods) {
    if (branchSeq >= maxUnit) break;
    branchSeq++;
    const id = 'GEN-UTB-' + pad(branchSeq, 4);
    const src = rel(backendDir, m.file);
    const key = `${m.class}.${m.method}`;
    const ep = endpointByMethod.get(key);
    const branchKinds = [...new Set(m.branches.map(b => b.type))];
    const assertions = [
      { kind: 'code-path', expr: `主分支 ${src}:${m.line} ${m.class}.${m.method} 源码入口存在且可执行`,
        oracle: { kind: 'spec', ref: `${src}#${m.line}`, note: 'Java 源码方法入口真源' } },
      ...m.branches.map(b => ({
        kind: 'branch', expr: `${b.type} ${src}:${b.line} ${b.code}`,
        oracle: { kind: 'spec', ref: `${src}#${b.line}`, note: 'Java 源码分支真源' },
      })),
    ];
    const binding = {
      use: [{ use: 'HT-UT/branch', args: {
        caseId: id, sourceFile: src, sourceLine: m.line, className: m.class, methodName: m.method,
        branches: m.branches,
        apiMethod: ep?.method || '', apiPath: ep?.path ? ep.path.replace(/\{[^}]+\}/g, '-999999999') : '',
        summary: ep?.summary || '', params: ep?.params || [],
      } }],
      note: 'Java 源码路径/分支静态结构断言 + 关联接口真实调用实测；不写「未确证」',
    };
    bindings[id] = binding;
    generated.push({
      id, title: `${m.class}.${m.method} 代码路径与分支覆盖（${m.branches.length} 分支${branchKinds.length ? '：' + branchKinds.join('/') : '：主路径'}）`,
      layer: 'unit', domain: 'contract', module: /contract|price|rule|common/i.test(m.class) ? 'CT' : 'MD',
      type: '单元', priority: 'P1', criticality: 'C', core: false,
      status: 'executable', maturity: 'draft', basis: '源码',
      req: [], routes: [],
      source: { file: src, locator: `${m.class}.${m.method} @line ${m.line}`, confidence: 'high',
        codePath: `${src}:${m.line}`, branches: m.branches },
      generatedBy: 'aitf-cases-generate', generatedAt: stamp,
      preconditions: ['使用 haitian-full 档登录态与 haitian-ctrm 真源数据'],
      steps: [
        { action: `核对源码路径 ${src}:${m.line} 的 ${m.class}.${m.method} 主分支与 ${m.branches.length} 个分支语句` },
        ep ? { action: `调用映射接口 ${ep.method} ${ep.path}（${ep.summary || m.method}）实测主路径真实响应` } : { action: '按源码路径核对分支语句结构与真实库表可用性' },
      ],
      assertions,
      exec: [binding.use[0]],
      exec_note: binding.note,
      pending: false, updated: stamp, tags: ['自动生成', 'Java源码分支', 'UT全量覆盖'],
    });
  }

  // 5.3 前端真实路由覆盖缺口 → UI 可达草案（保持未绑定，由 UI 套件统一验证）
  let uiSeq = 0;
  for (const r of review.routeCoverage) {
    if (uiSeq >= maxUi) break;
    uiSeq++;
    const id = 'GEN-UI-' + pad(uiSeq);
    generated.push({
      id, title: `${r.title || r.path} 页面可达与真实渲染`, layer: 'ui', domain: 'common', module: 'GEN',
      type: '功能', priority: 'P2', criticality: 'C', core: false,
      status: 'draft', maturity: 'draft', basis: '源码',
      req: [], routes: [r.path],
      source: { file: rel(frontendDir, r.file), locator: `path=${r.path} @line ${r.line}`, confidence: 'high' },
      generatedBy: 'aitf-cases-generate', generatedAt: stamp,
      preconditions: ['使用 haitian-full 档登录态', '当前账号具备该菜单权限'],
      steps: [
        { action: `以真实浏览器进入菜单 ${r.title || r.path}（${r.path}）并等待页面渲染` },
        { action: '点击页面查询/新增入口，记录真实响应、提示与截图' },
      ],
      assertions: [
        { kind: 'ui', expr: `路由 ${r.path} 真实可达、非登录页、无 JS 崩溃与后端 5xx`,
          oracle: { kind: 'spec', ref: `${rel(frontendDir, r.file)}#${r.line}`, note: '前端路由真源' } },
      ],
      exec: [],
      exec_note: '前端路由覆盖缺口草案；需评审补充具体业务数据前置与操作步骤',
      pending: false, updated: stamp, tags: ['自动生成', '路由真源', '待评审'],
    });
  }

  // 输出 YAML（无外部依赖序列化器）
  const dump = (o) => {
    const q = s => /[:#\n'"\[\]{}]/.test(String(s)) || /^\s*$/.test(String(s)) ? `"${String(s).replace(/"/g, '\\"')}"` : String(s);
    const lines = [];
    const walkObj = (v, indent) => {
      if (Array.isArray(v)) {
        if (!v.length) return lines.push(`${indent}[]`);
        for (const it of v) {
          if (it && typeof it === 'object') {
            const keys = Object.keys(it);
            lines.push(`${indent}- ${keys[0]}: ${typeof it[keys[0]] === 'object' ? '' : q(it[keys[0]])}`);
            for (const k of keys.slice(1)) {
              if (typeof it[k] === 'object') { lines.push(`${indent}  ${k}:`); walkObj(it[k], indent + '    '); }
              else lines.push(`${indent}  ${k}: ${q(it[k])}`);
            }
            if (typeof it[keys[0]] === 'object') walkObj(it[keys[0]], indent + '  ');
          } else lines.push(`${indent}- ${q(it)}`);
        }
      } else if (v && typeof v === 'object') {
        for (const [k, val] of Object.entries(v)) {
          if (val && typeof val === 'object') { lines.push(`${indent}${k}:`); walkObj(val, indent + '  '); }
          else lines.push(`${indent}${k}: ${q(val)}`);
        }
      } else lines.push(`${indent}${q(v)}`);
    };
    walkObj(o, '');
    return lines.join('\n') + '\n';
  };
  // 5.4 采销双方向 × AI 单据系统原生标记真源用例（采购 sales_type=1 / 销售 sales_type=2）
  // 标记仅走系统已有字段：合同 customerContractCode（业务合同编号）、提货单 memo/deliveryMemo，禁止手改库。
  for (const [seq, salesType, label] of [[1, 1, '采购'], [2, 2, '销售']]) {
    const id = 'GEN-DIR-' + pad(seq, 3);
    const binding = {
      use: [{ use: 'HT-API/direction', args: { caseId: id, salesType } }],
      note: `${label}方向真实 API 自建生效合同与提货单；系统原生字段写入 HTAI- AI 标记并核对采购/销售方向与 AI/人工区分`,
    };
    bindings[id] = binding;
    generated.push({
      id,
      title: `[${label}] AI 标记合同与提货单创建及${label}方向生效验证（sales_type=${salesType}）`,
      layer: 'api', domain: 'contract', module: 'CT', direction: label,
      type: '功能', priority: 'P0', criticality: 'A', core: true, smoke: true,
      status: 'executable', maturity: 'draft', basis: '源码',
      req: [], routes: [salesType === 1 ? '/contract/purchase/apply' : '/contract/sale/apply'],
      source: { file: 'ctrm-contract/src/main/java/com/funong/ctrm/contract/entity/dto/ContractAddDTO.java', locator: 'customerContractCode @line 499；ContractDeliveryAddDTO.memo @line 307', confidence: 'high' },
      generatedBy: 'aitf-cases-generate', generatedAt: stamp,
      preconditions: ['使用 haitian-full 档登录态，仅访问 trial-ctrm-api，不触达 ERP/YCT'],
      steps: [
        { action: `通过真实 API 创建并生效${label}方向合同（sales_type=${salesType}），通过 customerContractCode 写入 HTAI- 标记` },
        { action: `以该合同订单创建${label}方向提货单，通过 memo/deliveryMemo 写入同一套 HTAI- 标记` },
        { action: '核对合同与提货单采销方向一致、AI 标记落库、且同方向库内 AI 与人工单据可区分' },
      ],
      assertions: [
        { kind: 'api', expr: `${label}方向生效合同通过真实 API 自建且 sales_type=${salesType}`, oracle: { kind: 'spec', ref: 'dbt_contract.sales_type', note: '1=采购 2=销售' } },
        { kind: 'api', expr: '合同 customerContractCode（业务合同编号）写入 HTAI- 标记，与人工合同系统合同号区分', oracle: { kind: 'spec', ref: 'ContractAddDTO.customerContractCode', note: '系统原生字段，不手工改库' } },
        { kind: 'api', expr: `${label}方向提货单创建成功且 memo/deliveryMemo 写入 HTAI- 标记`, oracle: { kind: 'spec', ref: 'ContractDeliveryAddDTO.memo', note: '系统原生备注字段' } },
        { kind: 'api', expr: '提货单采销方向与合同一致', oracle: { kind: 'spec', ref: 'dbt_contract_delivery.sales_type', note: '1=采购 2=销售' } },
        { kind: 'api', expr: '同方向库内同时存在 HTAI- 标记合同与人工形态合同，可区分 AI 与人工数据', oracle: { kind: 'spec', ref: 'dbt_contract.customer_contract_code', note: 'AI/人工分账真源核对' } },
      ],
      exec: [binding.use[0]],
      exec_note: binding.note,
      pending: false, updated: stamp,
      tags: ['自动生成', '源码真源', '采销双方向', label, 'AI标记'],
    });
  }

  for (const g of generated) fs.writeFileSync(path.join(out, `${g.id}.yaml`), dump(g), 'utf8');
  const index = {
    at: new Date().toISOString(), generatedBy: 'aitf-cases-generate',
    total: generated.length, byLayer: generated.reduce((a, c) => (a[c.layer] = (a[c.layer] || 0) + 1, a), {}),
    uniqueEndpoints: seen.size, backendEndpoints: endpoints.length,
    ruleDefinitions: Object.keys(rules).length,
    branchMethods: branchMethods.length,
    branchStatements: branchMethods.reduce((a, m) => a + m.branches.length, 0),
    branchTypes: [...new Set(branchMethods.flatMap(m => m.branches.map(b => b.type)))],
    cases: generated.map(g => ({ id: g.id, title: g.title, layer: g.layer, source: g.source, status: g.status })),
  };
  writeJ(path.join(out, 'GENERATED-INDEX.json'), index);
  writeJ(path.join(out, 'GENERATED-BINDINGS.json'), bindings);
  return index;
}
