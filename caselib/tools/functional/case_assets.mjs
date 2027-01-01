// ============================================================================
// 统一用例资产库 · YAML 用例库(API/UI/E2E) + ST 脚本用例，双向关联 + 可复用
// 产出：cases/case-assets.json
// 用法（统一经 bash tools/ft）：
//   bash tools/ft tools/functional/case_assets.mjs build     重建（YAML index + ST 注册表 + 关联）
//   bash tools/ft tools/functional/case_assets.mjs list      列出全部资产
//   bash tools/ft tools/functional/case_assets.mjs show <id> 查看单条（含关联与重跑命令）
//   bash tools/ft tools/functional/case_assets.mjs match <关键词>  检索
//   bash tools/ft tools/functional/case_assets.mjs link <id> 查看该用例关联的 ST 脚本/YAML 用例
// 复用入口：
//   API  YAML 用例 → python tools/run.py --id=<id>
//   UI   YAML 用例 → python tools/ui_runner.py --case=<file>
//   ST   脚本用例  → bash tools/ft <script> --only=<case_id>
// ============================================================================
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { HERE as CONFIG_HERE } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const OUT = `${HERE}/cases/case-assets.json`;
const IDX = `${HERE}/index.json`;
const STREG = `${HERE}/cases/st-case-registry.json`;

const loadJson = (p, fallback) => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
const normPath = (s) => String(s || '').replace(/\\/g, '/').toLowerCase();
const routeOf = (s) => {
  const m = String(s || '').match(/(?:GET|POST|PUT|DELETE|PATCH)\s+(\/[^\s,;'"]+)/i);
  return m ? m[1].replace(/\/\{[^}]+\}/g, '/*') : '';
};

// 关键词：从业务名、模块、接口路径末段、源码文件名抽 token；剔除通用词避免全连接
const STOP = new Set(['huanghe', 'post', 'get', 'contract', 'huanghecontract', 'true', 'false', 'null', 'applytype', 'status', 'sourcecontractid', 'default', 'request', 'response', 'save', 'icket', 'rice', 'ontract']);
const tokensOf = (c) => {
  const set = new Set();
  const add = (s) => String(s || '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter(t => t.length >= 4 && !STOP.has(t)).forEach(t => set.add(t));
  add(c.name || c.title || '');
  add(c.module || '');
  (c.routes || []).forEach(r => add(normPath(r)));
  add(c.api || '');
  add(c.source || '');
  (c.tags || []).forEach(add);
  return set;
};

// UI/E2E 复用入口按用例映射到 playwright-core headless runner（agent-browser/ui_runner.py 已废弃：daemon 卡死）
const UI_RUNNER = {
  'E2E-PREPAY-LIST-01': { cmd: 'bash tools/ft tools/e2e_prepay_runner.mjs', cover: '列表页添加预付款 UI→接口→DB→UI 回显全闭环（写操作，会造 1 吨预付款）' },
  'UI-PURCHASE-LIST-01': { cmd: 'bash tools/ft tools/ui_playwright_runner.mjs', cover: '采购/销售合同列表、导出、溯源可见性（只读；覆盖列表加载与关键元素）' },
  'E2E-PURCHASE-QUERY-01': { cmd: 'bash tools/ft tools/ui_playwright_runner.mjs', cover: '采购合同列表查询/可见性回显（只读；与该 runner 的列表段重叠，非逐 step 一一对应）' },
};
const reuseOf = (a) => {
  if (a.origin === 'st') return `bash tools/ft ${a.script} --only=${a.case_id || a.id}`;
  if (a.layer === 'UI' || a.layer === 'E2E') return (UI_RUNNER[a.id] || {}).cmd || `手工执行（无专用 headless runner）：${a.file}`;
  return `python tools/run.py --id=${a.id}`;
};

export function build() {
  const idx = loadJson(IDX, { cases: {} });
  const streg = loadJson(STREG, { cases: {} });
  const assets = {};

  // 1) YAML 用例库（index.json 已由 clib index 生成，含 _file）
  // UI/E2E 单 dict 文件被 clib index 丢弃（根节点非 list），单独文本解析补进来
  const uiFiles = fs.readdirSync(`${HERE}/cases`).filter(f => /^(ui|e2e)-.*\.yaml$/.test(f));
  for (const f of uiFiles) {
    const txt = fs.readFileSync(`${HERE}/cases/${f}`, 'utf8');
    const mId = txt.match(/^id:\s*(\S+)/m), mType = txt.match(/^type:\s*(\S+)/m), mTitle = txt.match(/^title:\s*(.+)$/m);
    if (!mId || assets[mId[1]]) continue;
    const type = mType ? mType[1] : '';
    assets[mId[1]] = {
      id: mId[1], origin: 'yaml', layer: type === 'e2e' ? 'E2E' : 'UI',
      file: `cases/${f}`, name: (mTitle ? mTitle[1] : mId[1]).trim(),
      type, domain: '', module: '', status: 'active', priority: '',
      routes: [], source: (txt.match(/^source:\s*(.+)$/m) || [])[1] || '', basis: '',
      executable: true, result: '', script: '', linked_st: [], linked_yaml: [],
    };
  }
  for (const [id, c] of Object.entries(idx.cases || {})) {
    const file = c._file || `${id}.yaml`;
    const isUI = c.type === 'ui' || /^ui-/i.test(path.basename(file));
    const isE2E = c.type === 'e2e' || /^e2e-/i.test(path.basename(file));
    const layer = isE2E ? 'E2E' : (isUI ? 'UI' : 'API');
    assets[id] = {
      id, origin: 'yaml', layer, file,
      name: c.title || c.name || id,
      type: c.type || '', domain: c.domain || '', module: c.module || '',
      status: c.status || '', priority: c.priority || '',
      routes: c.routes || [], source: c.source || '', basis: c.basis || '',
      executable: !!(c.exec && c.exec.length) || isUI || isE2E,
      result: c.result?.status || '',
      script: '', linked_st: [], linked_yaml: [],
    };
  }

  // 2) ST 脚本用例（来自 ST 注册表，复合键）
  for (const [key, c] of Object.entries(streg.cases || {})) {
    const id = `ST:${key}`;
    assets[id] = {
      id, origin: 'st', case_id: c.id, layer: c.layer || 'API', file: '',
      name: c.name, script: c.script, short: c.short || '',
      api: c.api || '', source: c.source || '', precondition: c.precondition || '',
      expected: c.expected || [], defect_ref: c.defect_ref || '',
      runs: c.runs || 0, last_verdict: c.last_verdict || '', last_evidence: c.last_evidence || '',
      routes: c.api ? (c.api.match(/(?:GET|POST|PUT|DELETE|PATCH)\s+\/[^\s,;'")]+/gi) || []) : [],
      status: 'active', executable: true,
      linked_st: [], linked_yaml: [],
    };
  }

  // 3) 关联：ST 用例 ↔ YAML 用例
  //    规则：接口路径精确匹配优先；其次 token 交集（模块名/源码文件/业务词，≥2 个）
  const stIds = Object.keys(assets).filter(k => assets[k].origin === 'st');
  const yamlIds = Object.keys(assets).filter(k => assets[k].origin === 'yaml');
  for (const sid of stIds) {
    const s = assets[sid];
    const sTok = tokensOf(s);
    // 接口路径：取完整 method+path（含 query 的截断到标点），必须精确相等才算 route 命中
    const sRoutes = new Set((s.api || '').match(/(?:GET|POST|PUT|DELETE|PATCH)\s+\/[a-zA-Z0-9_/{}.-]+/gi)?.map(routeOf).filter(Boolean) || []);
    const links = [];
    for (const yid of yamlIds) {
      const y = assets[yid];
      let why = '';
      if (sRoutes.size) {
        const yRoutes = new Set((y.routes || []).map(routeOf).filter(Boolean));
        for (const r of sRoutes) if (yRoutes.has(r)) { why = 'route:' + r; break; }
      }
      if (!why) {
        const common = [...sTok].filter(t => tokensOf(y).has(t));
        // 需 ≥2 个高区分度 token 且不能全是通用业务词
        if (common.length >= 2) why = 'tokens:' + common.slice(0, 4).join('+');
      }
      if (why) links.push({ id: yid, why });
    }
    s.linked_yaml = links;
    for (const l of links) assets[l.id].linked_st.push({ id: sid, why: l.why });
  }

  // 4) 重跑命令 + UI/E2E 覆盖边界说明
  for (const a of Object.values(assets)) {
    a.reuse = reuseOf(a);
    if (UI_RUNNER[a.id]) a.runner_cover = UI_RUNNER[a.id].cover;
  }

  const out = {
    updated_at: new Date().toISOString(),
    summary: {
      total: Object.keys(assets).length,
      yaml: yamlIds.length, st: stIds.length,
      by_layer: Object.values(assets).reduce((m, a) => { m[a.layer] = (m[a.layer] || 0) + 1; return m; }, {}),
      linked_pairs: stIds.reduce((n, k) => n + assets[k].linked_yaml.length, 0),
    },
    assets,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  return out;
}

const pad = (s, w) => String(s == null ? '' : s).slice(0, w).padEnd(w);
const fmt = (list, showReuse = false) => {
  const head = `${pad('ID', 30)} ${pad('来源', 6)} ${pad('层', 5)} ${pad('状态', 8)} ${pad('名称', 38)} ${showReuse ? '复用' : '关联ST/YAML'}`;
  return [head, ...list.map(a => `${pad(a.id, 30)} ${pad(a.origin, 6)} ${pad(a.layer, 5)} ${pad(a.status, 8)} ${pad(a.name, 38)} ${showReuse ? a.reuse : (a.linked_st.length + '/' + a.linked_yaml.length)}`)].join('\n');
};
const search = (assets, kw) => {
  if (!kw) return Object.values(assets);
  // 支持空格分词 AND：每个词都要在任一字段命中（中文连写如「变更入口」也能匹配「变更」+「入口」）
  const words = kw.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.values(assets).filter(a => {
    const hay = [a.id, a.name, a.short, a.module, a.source, a.api, a.script, a.basis, a.precondition,
      ...(a.routes || []), ...(a.expected || [])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w)) || words.every(w => hay.split(/[^\u4e00-\u9fa5a-z0-9]+/).some(t => t.includes(w) || w.includes(t) && t.length >= 2));
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const kw = rest.join(' ');
  if (cmd === 'build') {
    const o = build();
    console.log(`用例资产库重建：${o.summary.total} 条（YAML ${o.summary.yaml} / ST ${o.summary.st}），分层的 ${JSON.stringify(o.summary.by_layer)}，关联 ${o.summary.linked_pairs} 对 → ${OUT}`);
  } else if (cmd === 'match') {
    if (!kw) { console.log('用法: case_assets.mjs match <关键词>'); process.exitCode = 2; }
    else { const r = search(loadJson(OUT, { assets: {} }).assets, kw); console.log(`匹配 ${r.length} 条\n` + fmt(r.slice(0, 60), true)); }
  } else if (cmd === 'show' || cmd === 'link') {
    const a = loadJson(OUT, { assets: {} }).assets[rest[0]];
    if (!a) { console.log('未找到: ' + rest[0]); process.exitCode = 2; }
    else console.log(JSON.stringify(a, null, 2));
  } else if (cmd === 'list') {
    const r = search(loadJson(OUT, { assets: {} }).assets, kw);
    console.log(`共 ${r.length} 条\n` + fmt(r.slice(0, 80), !!kw));
  } else {
    console.log('用法: build | list [过滤] | match <关键词> | show <id> | link <id>');
    process.exitCode = 2;
  }
}
