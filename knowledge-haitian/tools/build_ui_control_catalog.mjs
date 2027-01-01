// 从前端路由真源 + sys_menu/sys_role_menu 授权真源 + Vue 组件静态控件声明，构建 UI 控件目录。
// 用途：为知识库 UI 用例步骤补充真实控件名/按钮名/字段标签，不虚构任何控件或业务数据。
// 输出：evidence/audits/ui/UI-CONTROL-CATALOG.json / .md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FRONT = path.resolve(ROOT, '../../repos/ctrm-frontend/src');
const CASELIB = path.resolve(ROOT, '../caselib');
const require = createRequire(path.join(CASELIB, 'package.json'));
const mysql = require('mysql2/promise');
const dbConf = JSON.parse(fs.readFileSync(path.join(CASELIB, 'config/caselib.config.json'), 'utf8')).profiles['haitian-full'].db;

// 1) 解析 router/modules/*.js：unique -> { path, component }
function parseRouter() {
  const dir = path.join(FRONT, 'router/modules');
  const out = {};
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
    // 以缩进层级维护 path 链（router 文件统一 2 空格缩进）
    const pathByIndent = new Map();
    let pending = null;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      const indent = line.length - line.trimStart().length;
      const mPath = trimmed.match(/^path:\s*['"]([^'"]+)['"]/);
      const mComp = trimmed.match(/^component:\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)/);
      const mUnique = trimmed.match(/^unique:\s*['"]([^'"]+)['"]/);
      const mTitle = trimmed.match(/^title:\s*['"]([^'"]+)['"]/);
      if (mPath) {
        pathByIndent.set(indent, mPath[1]);
        for (const k of [...pathByIndent.keys()]) if (k > indent) pathByIndent.delete(k);
        pending = { path: mPath[1], indent, component: '', unique: '', title: '' };
      }
      if (!pending) continue;
      if (mComp) pending.component = mComp[1];
      if (mUnique) pending.unique = mUnique[1];
      if (mTitle) pending.title = mTitle[1];
      if (pending.unique && pending.component) {
        const segs = [...pathByIndent.entries()].sort((a, b) => a[0] - b[0])
          .map(([, v]) => v.replace(/^\/+|\/+$/g, '')).filter(v => v && v !== 'noRedirect');
        out[pending.unique] = {
          unique: pending.unique,
          title: pending.title,
          route: '/' + segs.join('/'),
          component: pending.component.replace(/^@\//, 'src/'),
          routerFile: `src/router/modules/${f}`,
        };
        pending = null;
      }
    }
  }
  return out;
}

// 2) 静态解析 Vue 组件及其局部 import 的控件声明
function parseVue(src) {
  const stripComments = src.replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const grab = (re) => [...stripComments.matchAll(re)].map(m => {
    const raw = m[1] || '';
    // 跳过动态绑定 :label="..." 或含 {{ }} 的表达式，但保留静态中文
    if (/^\s*[a-zA-Z_$]/.test(raw) || raw.includes('{{')) return '';
    return raw.replace(/\s+/g, ' ').trim();
  }).filter(Boolean);
  const buttonLabels = [...stripComments.matchAll(/<el-button\b[\s\S]{0,600}?>\s*([^<]+?)\s*<\/el-button\s*>/g)]
    .map(m => m[1].replace(/\s+/g, ' ').trim()).filter(v => v && !/[{}]|{{/.test(v) && v.length <= 20);
  const jsLabels = [...stripComments.matchAll(/\b(?:label|title|placeholder|name)\s*:\s*["']([^"']{2,40})["']/g)]
    .map(m => m[1].replace(/\s+/g, ' ').trim()).filter(v => !/^[a-zA-Z0-9_./:-]+$/.test(v));
  return {
    formLabels: [...new Set([...grab(/<el-form-item[^>]*\slabel\s*=\s*["']([^"']+)["']/g), ...jsLabels])],
    placeholders: [...new Set(grab(/placeholder\s*=\s*["']([^"']+)["']/g))],
    buttons: [...new Set(buttonLabels)],
    tableColumns: [...new Set(grab(/<el-table-column[^>]*\slabel\s*=\s*["']([^"']+)["']/g))],
    dialogTitles: [...new Set(grab(/<el-dialog[^>]*\stitle\s*=\s*["']([^"']+)["']/g))],
  };
}

function collectControls(componentRel, seen = new Set(), depth = 0) {
  const empty = { formLabels: [], placeholders: [], buttons: [], tableColumns: [], dialogTitles: [] };
  if (!componentRel || depth > 2 || seen.has(componentRel)) return empty;
  seen.add(componentRel);
  let abs = path.resolve(FRONT, componentRel.replace(/^src\//, ''));
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) abs = path.join(abs, 'index.vue');
  if (!fs.existsSync(abs)) return empty;
  const src = fs.readFileSync(abs, 'utf8');
  const own = parseVue(src);
  // 合并当前目录及 components/ 下被 import 的局部 Vue 组件
  const imports = [...src.matchAll(/import\s+\w+\s+from\s+['"](\.[^'"]+\.vue)['"]/g)].map(m => m[1]);
  const merged = { ...own };
  for (const imp of imports) {
    const rel = path.normalize(path.join(path.dirname(componentRel), imp)).replace(/\\/g, '/');
    const sub = collectControls(rel, seen, depth + 1);
    for (const k of Object.keys(merged)) merged[k] = [...new Set([...merged[k], ...sub[k]])];
  }
  return merged;
}

const routers = parseRouter();
const conn = await mysql.createConnection({ host: dbConf.host, port: dbConf.port || 3306, user: dbConf.user, password: dbConf.password, database: dbConf.database, charset: 'utf8mb4' });
const [menus] = await conn.query(
  "SELECT m.code, m.name, m.parent_code, m.url FROM sys_menu m JOIN (SELECT DISTINCT menu_code FROM sys_role_menu) rm ON rm.menu_code = m.code WHERE m.is_deleted=0 ORDER BY m.code"
);
const [dicts] = await conn.query('SELECT parent_id, dict_value, dict_name FROM sys_dict WHERE is_deleted=0 ORDER BY parent_id, order_num, id');
await conn.end();

const routes = [];
for (const m of menus) {
  const r = routers[m.code];
  if (!r) continue;
  // 仅对有真实组件的叶子菜单做控件解析
  const c = r.component ? collectControls(r.component) : { formLabels: [], placeholders: [], buttons: [], tableColumns: [], dialogTitles: [] };
  routes.push({
    code: m.code, name: m.name, parent: m.parent_code, url: m.url,
    route: r.route, title: r.title, component: r.component,
    controls: c,
    controlCount: Object.values(c).reduce((a, b) => a + b.length, 0),
  });
}

const dictSummary = {};
for (const d of dicts) {
  const p = String(d.parent_id);
  (dictSummary[p] ||= []).push(`${d.dict_value}=${d.dict_name}`);
}

const out = {
  at: new Date().toISOString(),
  authorizedMenuCount: menus.length,
  routerMatchedRoutes: routes.length,
  routesWithControls: routes.filter(r => r.controlCount > 0).length,
  routes,
  dictSummary,
};
fs.mkdirSync(path.join(ROOT, 'evidence/audits/ui'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-CONTROL-CATALOG.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
const md = [
  '# 海天恒创 CTRM 一期 · UI 控件真源目录',
  '',
  `> ${out.at}｜授权菜单 ${out.authorizedMenuCount}｜路由匹配 ${out.routerMatchedRoutes}｜含静态控件声明 ${out.routesWithControls}`,
  '> 真源：repos/ctrm-frontend/src/router/modules/*.js × sys_menu × sys_role_menu × Vue 组件静态标签。',
  '',
  '| 菜单码 | 名称 | 真实路由 | 表单标签 | 按钮 | 占位符 | 表头 |',
  '|---|---|---|---:|---:|---:|---:|',
  ...routes.map(r => `| ${r.code} | ${r.name} | ${r.route} | ${r.controls.formLabels.join('、') || '-'} | ${r.controls.buttons.join('、') || '-'} | ${r.controls.placeholders.join('、') || '-'} | ${r.controls.tableColumns.join('、') || '-'} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-CONTROL-CATALOG.md'), md, 'utf8');
console.log(JSON.stringify({ authorizedMenuCount: out.authorizedMenuCount, routerMatchedRoutes: out.routerMatchedRoutes, routesWithControls: out.routesWithControls, sample: routes.slice(0, 3).map(r => ({ code: r.code, route: r.route, labels: r.controls.formLabels.slice(0, 8), buttons: r.controls.buttons.slice(0, 6) })) }, null, 2));
