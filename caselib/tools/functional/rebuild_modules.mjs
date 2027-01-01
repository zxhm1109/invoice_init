// ============================================================================
// 模块注册表生成器（2026-12-21）
// 从三源真源抽取，生成 qa/knowledge/module-registry.json：
//   ① 前端 router/modules/*.js  → 叶子路由（页面路径做主键）
//   ② 后端 *Controller.java     → @RequestMapping 资源前缀 + 方法级映射
//   ③ 后端 *Entity.java         → @TableName 表名旁证
// 设计原则：人工只确认业务名和归属，不命名；module_id 由真源派生，不用人工拍脑袋。
// 用法：bash tools/ft tools/functional/rebuild_modules.mjs [--check] [--json]
//   --check 只校验现有注册表是否与真源一致（不覆盖）
// ============================================================================
import fs from 'fs';
import path from 'path';
import { HERE, loadConfig } from '../lib/config.mjs';

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const AS_JSON = argv.includes('--json');

const cfg = loadConfig();
const profile = cfg.profile || {};
const repos = profile.repos || cfg.raw?.repos || {};
const repoPath = (key) => {
  const v = repos[key] || {};
  const p = typeof v === 'string' ? v : (v.path || '');
  return path.isAbsolute(p.replace(/\\/g, '/')) ? p : path.join(HERE, p);
};
const FRONTEND = repoPath('frontend');
const BACKEND = repoPath('backend');
const OUT = path.join(HERE, '../knowledge/module-registry.json');

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const walk = (dir, ext, out = []) => {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'target' && e.name !== 'node_modules') walk(fp, ext, out); }
    else if (e.name.endsWith(ext)) out.push(fp);
  }
  return out;
};

// ---------- ① 前端路由：页面路径做主键 ----------
function extractRoutes() {
  const files = walk(path.join(FRONTEND, 'src/router/modules'), '.js');
  const routes = [];
  for (const f of files) {
    const src = read(f);
    // 逐块抓取 { path, name, meta:{ title } }；路由文件为嵌套对象，按 name 行定位块
    const re = /path:\s*['"]([^'"]+)['"][\s\S]{0,400}?name:\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src))) {
      const p = m[1], name = m[2];
      const after = src.slice(m.index, m.index + 500);
      const tm = after.match(/title:\s*['"]([^'"]+)['"]/);
      routes.push({ file: path.relative(FRONTEND, f).replace(/\\/g, '/'), path: p, name, title: tm ? tm[1] : '' });
    }
  }
  return routes;
}

// ---------- ② 后端 Controller：资源前缀 + 方法级映射 ----------
function extractControllers() {
  const files = walk(BACKEND, 'Controller.java');
  const api = [];
  for (const f of files) {
    const src = read(f);
    const base = (src.match(/@RequestMapping\(["']([^"']+)["']\)/) || [])[1] || '';
    const methods = [];
    const mre = /@(Get|Post|Put|Delete)Mapping\((?:value\s*=\s*)?["']([^"']*)["']/g;
    let m;
    while ((m = mre.exec(src))) methods.push(`${m[1].toUpperCase()} ${base}${m[2]}`);
    api.push({ controller: path.basename(f).replace(/Controller\.java$/, ''), base, methods });
  }
  return api;
}

// ---------- ③ 数据库表旁证 ----------
function extractTables() {
  const files = walk(BACKEND, 'Entity.java');
  const tables = new Set();
  for (const f of files) {
    const src = read(f);
    const re = /@TableName\(["']([^"']+)["']\)/g;
    let m;
    while ((m = re.exec(src))) tables.add(m[1]);
  }
  return [...tables].sort();
}

// ---------- 关联：用 name/path token 把三源挂到同一 module ----------
const STOP = new Set(['list', 'detail', 'edit', 'create', 'add', 'save', 'query', 'select', 'page', 'index', 'apply', 'view', 'manage', 'config', 'huanghe', 'open', 'api', 'from', 'info']);
function tokens(s) {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1-$2')   // 先拆驼峰，再小写
    .toLowerCase()
    .split(/[^a-z0-9]+/).filter(t => t && t.length >= 3 && !STOP.has(t));
}
function slugify(name) {
  return String(name).replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function moduleId(route) {
  // 用路由文件（业务域）+ name 派生，稳定且从真源来
  const domain = slugify(path.basename(route.file, '.js')).replace(/-router$/, '').slice(0, 6).toUpperCase();
  return `M-${domain}-${slugify(route.name).toUpperCase()}`;
}

function build() {
  const routes = extractRoutes();
  const controllers = extractControllers();
  const tables = extractTables();
  // 资源前缀 → token 索引
  const apiIndex = controllers.map(c => ({ base: c.base, controller: c.controller, tok: tokens(c.base || c.controller) }));
  const tableIndex = tables.map(t => ({ table: t, tok: tokens(t.replace(/^db[a-z]_/, '')) }));

  const modules = routes.map(r => {
    const rt = tokens(r.path).concat(tokens(r.name)).concat(tokens(r.title));
    const uniq = [...new Set(rt)];
    // 打分：交集 token 数越多越可信；只取分数最高的一批，避免单 token 泛化挂满
    const score = (x) => x.tok.filter(t => uniq.includes(t)).length;
    const apis = apiIndex.map(x => ({ ...x, s: score(x) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
    const tbls = tableIndex.map(x => ({ ...x, s: score(x) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
    const apiTop = apis[0]?.s || 0;
    const tblTop = tbls[0]?.s || 0;
    return {
      module_id: moduleId(r),
      route: r.path,
      name: r.name,
      title: r.title,
      source_file: r.file,
      api: apis.filter(a => a.s >= Math.max(1, apiTop - 1)).slice(0, 4).map(a => a.base),
      tables: tbls.filter(t => t.s >= Math.max(1, tblTop - 1)).slice(0, 6).map(t => t.table),
      // 强关联=有 2+ token 命中；弱关联=仅 1 token，标 low 待人确认
      confidence: apiTop >= 2 || tblTop >= 2 ? 'medium' : (apiTop || tblTop ? 'low' : 'none'),
      status: 'draft',
    };
  });

  // 去重：module_id 重复则加 route 后缀
  const seen = new Map();
  for (const m of modules) {
    const n = seen.get(m.module_id) || 0;
    seen.set(m.module_id, n + 1);
    if (n) m.module_id = `${m.module_id}-${n + 1}`;
  }

  return {
    generated_at: new Date().toISOString(),
    generator: 'tools/functional/rebuild_modules.mjs',
    sources: {
      frontend: FRONTEND,
      backend: BACKEND,
      route_files: walk(path.join(FRONTEND, 'src/router/modules'), '.js').length,
      controller_files: controllers.length,
      table_count: tables.length,
    },
    summary: {
      modules: modules.length,
      with_api: modules.filter(m => m.api.length).length,
      with_tables: modules.filter(m => m.tables.length).length,
      low_confidence: modules.filter(m => m.confidence === 'low' || m.confidence === 'none').length,
    },
    modules,
  };
}

// ---------- 匹配盘点：验证防重复闸门 ----------
function matchAudit(registry) {
  const assetsPath = path.join(HERE, 'cases/case-assets.json');
  let assets;
  try { assets = JSON.parse(read(assetsPath)); } catch { return null; }
  const byRoute = new Map();
  for (const m of registry.modules) {
    for (const a of m.api) if (a) byRoute.set(a, m.module_id);
  }
  const stats = { total: 0, matched: 0, unmatched: 0, samples: [] };
  for (const a of Object.values(assets.assets || {})) {
    for (const r of (a.routes || [])) {
      const key = String(r).replace(/^(GET|POST|PUT|DELETE)\s+/i, '').replace(/\/\{[^}]+\}/g, '').trim();
      stats.total++;
      let hit = byRoute.get(key);
      if (!hit) {
        // 用资源前缀兜底：/huanghe/contract/query → /huanghe/contract
        const prefix = key.split('/').slice(0, 3).join('/');
        hit = byRoute.get(prefix);
      }
      if (hit) stats.matched++;
      else { stats.unmatched++; if (stats.samples.length < 8) stats.samples.push({ id: a.id, route: r }); }
    }
  }
  return stats;
}

const registry = build();

if (AS_JSON) {
  process.stdout.write(JSON.stringify(registry.summary, null, 2) + '\n');
} else if (CHECK) {
  let cur;
  try { cur = JSON.parse(read(OUT)); } catch { console.error('[FAIL] 注册表不存在：' + OUT); process.exit(2); }
  const diffs = [];
  if (cur.summary?.modules !== registry.summary.modules) diffs.push(`模块数 ${cur.summary?.modules} → ${registry.summary.modules}`);
  const oldIds = new Set((cur.modules || []).map(m => m.module_id));
  const newIds = new Set(registry.modules.map(m => m.module_id));
  for (const id of newIds) if (!oldIds.has(id)) diffs.push('新增 ' + id);
  for (const id of oldIds) if (!newIds.has(id)) diffs.push('移除 ' + id);
  if (diffs.length) { console.error('[FAIL] 注册表与真源不一致：\n  ' + diffs.slice(0, 20).join('\n  ')); process.exit(1); }
  console.log('[PASS] 注册表与三源一致：' + registry.summary.modules + ' 模块');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(registry, null, 2) + '\n', 'utf8');
  const audit = matchAudit(registry);
  console.log('模块注册表已生成：' + path.relative(HERE, OUT));
  console.log('  真源：路由文件 ' + registry.sources.route_files + ' / Controller ' + registry.sources.controller_files + ' / 表 ' + registry.sources.table_count);
  console.log('  模块 ' + registry.summary.modules + '，挂上 API ' + registry.summary.with_api + '，挂上表 ' + registry.summary.with_tables + '，低置信 ' + registry.summary.low_confidence);
  if (audit) {
    console.log('  匹配盘点：用例 route ' + audit.total + ' 条，命中 ' + audit.matched + '，未命中 ' + audit.unmatched + '（未命中=缺片段，需人工补，不得临时生成）');
    if (audit.samples.length) console.log('    未命中样本：' + audit.samples.map(s => s.id + ':' + s.route).join(' | '));
  }
}
