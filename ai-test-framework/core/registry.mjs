// 模块注册表：从代码库（前端路由 / 后端接口 / 数据表）三源抽取，供用例与片段共用同一把 ID
// 设计依据：模块粒度从真源生成而非人工命名，避免「用例匹配不到脚本 → 重复生成」
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const IGNORED_DIRS = new Set(['node_modules', '.git', 'target', 'dist', 'build', '__pycache__', '.idea', '.vscode', 'coverage']);

function walk(dir, exts = [], max = 4000) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const stack = [dir];
  while (stack.length && out.length < max) {
    const d = stack.pop();
    for (const n of fs.readdirSync(d).sort()) {
      if (IGNORED_DIRS.has(n)) continue;
      const p = path.join(d, n);
      const st = fs.statSync(p);
      if (st.isDirectory()) stack.push(p);
      else if (!exts.length || exts.includes(path.extname(p))) out.push(p);
    }
  }
  return out;
}

export function extractFrontendRoutes(root, cfg = {}) {
  const dir = cfg.dir ? path.resolve(root, cfg.dir) : '';
  if (!dir || !fs.existsSync(dir)) return [];
  const routes = [];
  for (const f of walk(dir, ['.js', '.ts', '.vue'])) {
    const txt = fs.readFileSync(f, 'utf8');
    const rel = path.relative(root, f).replace(/\\/g, '/');
    const re = /path\s*:\s*['"`]([^'"`]+)['"`][\s\S]{0,240}?(?:name\s*:\s*['"`]([^'"`]+)['"`])?[\s\S]{0,240}?(?:title\s*:\s*['"`]([^'"`]+)['"`])?/g;
    let m;
    while ((m = re.exec(txt)) && routes.length < 2000) {
      const p = m[1];
      if (!p || p.startsWith(':') || p === '/' || p === '*') continue;
      routes.push({ path: p.startsWith('/') ? p : '/' + p, name: m[2] || '', title: m[3] || '', source_file: rel });
    }
  }
  return routes;
}

export function extractApiResources(root, cfg = {}) {
  const dir = cfg.dir ? path.resolve(root, cfg.dir) : '';
  if (!dir || !fs.existsSync(dir)) return [];
  const set = new Set();
  const joinPath = (prefix, sub) => {
    const joined = [prefix, sub].filter(Boolean).join('/').replace(/\/+/g, '/').replace(/\/+$/, '');
    return '/' + joined.replace(/^\/+/, '');
  };
  for (const f of walk(dir, ['.java', '.py', '.go', '.ts', '.js'])) {
    const txt = fs.readFileSync(f, 'utf8');
    // 尝试提取类级 @RequestMapping 前缀（不含 method = ... 的方法级用法）
    let classPrefix = '';
    const clsMatch = txt.match(/@RequestMapping\s*\(\s*(?:(?:value|path)\s*=\s*)?["'`]([^"'`]+)["'`]\s*\)/);
    if (clsMatch && /\bclass\s+\w+/.test(txt)) {
      const idxAt = clsMatch.index ?? 0;
      const idxCls = txt.search(/\bclass\s+\w+/);
      if (idxAt < idxCls) classPrefix = clsMatch[1];
    }
    const re = /@(Request|Get|Post|Put|Delete|Patch)Mapping\s*\(\s*(?:(?:value|path)\s*=\s*)?["'`]([^"'`]+)["'`]/g;
    let m;
    while ((m = re.exec(txt))) {
      const kind = m[1];
      const raw = m[2];
      // 跳过已经计入 classPrefix 的类级 @RequestMapping
      if (kind === 'Request' && classPrefix && raw === classPrefix) continue;
      const full = joinPath(classPrefix, raw);
      if (full.length > 1) set.add(full);
    }
  }
  return [...set].sort();
}

export function extractTables(root, cfg = {}) {
  const dir = cfg.dir ? path.resolve(root, cfg.dir) : '';
  if (!dir || !fs.existsSync(dir)) return [];
  const set = new Set();
  for (const f of walk(dir, ['.java', '.py', '.sql', '.ts'])) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/@TableName\s*\(\s*["'`]([^"'`]+)["'`]|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?([a-zA-Z0-9_]+)/gi)) {
      const t = m[1] || m[2];
      if (t) set.add(t);
    }
  }
  return [...set].sort();
}

function tokens(s) {
  return String(s || '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    .split(/[^a-z0-9]+/).filter(t => t && t.length >= 3);
}

export function moduleIdOf(route, name = '', title = '') {
  const seg = String(route || '').split('/').filter(Boolean);
  const raw = seg.slice(0, 3).map(x => x.replace(/[^a-zA-Z0-9]+/g, '-')).join('-') || tokens(name)[0] || 'ROOT';
  const slug = raw.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  const short = crypto.createHash('sha1').update(slug).digest('hex').slice(0, 6).toUpperCase();
  return `M-${slug.slice(0, 28)}-${short}`;
}

// 通用停用词（零领域耦合）。领域词（如项目自定义的 huanghe）一律走 config.stopWords 外置，不硬编码。
export const BASE_STOPWORDS = Object.freeze(['list', 'detail', 'edit', 'create', 'add', 'save', 'query', 'select', 'page', 'index', 'apply', 'view', 'manage', 'config', 'api', 'admin', 'v1']);

export function buildRegistry(root, cfg = {}) {
  const routes = extractFrontendRoutes(root, cfg.frontend);
  const apis = extractApiResources(root, cfg.backend);
  const tables = extractTables(root, cfg.tables);
  // S5：停用词 = 通用基线 + config.stopWords（framework.config.json 顶层或 sources 内均可）
  const extra = [...(Array.isArray(cfg.stopWords) ? cfg.stopWords : []), ...(Array.isArray(cfg.sources?.stopWords) ? cfg.sources.stopWords : [])];
  const STOP = new Set([...BASE_STOPWORDS, ...extra.map(w => String(w).trim().toLowerCase()).filter(Boolean)]);
  const modules = routes.map(r => {
    const uniq = [...new Set(tokens(r.path).concat(tokens(r.name)).concat(tokens(r.title)).filter(t => !STOP.has(t)))];
    const hit = arr => arr.filter(x => tokens(x).some(t => uniq.includes(t) && !STOP.has(t)));
    const a = hit(apis);
    const t = hit(tables);
    return {
      module_id: moduleIdOf(r.path, r.name, r.title),
      route: r.path, name: r.name, title: r.title, source_file: r.source_file,
      api: a.slice(0, 6), tables: t.slice(0, 8),
      confidence: a.length >= 2 || t.length >= 2 ? 'medium' : a.length || t.length ? 'low' : 'none',
      status: 'draft',
    };
  });
  const ids = new Set();
  for (const m of modules) {
    let id = m.module_id, n = 2;
    while (ids.has(id)) id = `${m.module_id}-${n++}`;
    m.module_id = id;
    ids.add(id);
  }
  return {
    generated_at: new Date().toISOString(),
    sources: cfg,
    summary: { modules: modules.length, apis: apis.length, tables: tables.length, with_api: modules.filter(m => m.api.length).length },
    modules,
  };
}

export function writeRegistry(file, reg) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  return reg;
}
