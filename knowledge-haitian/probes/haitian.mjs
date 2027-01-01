// 海天恒创 CTRM · 受控只读采集动作集
//
// 由 `node bin/aitf.mjs probe --root=<知识库根> --id=<轮次> --action=<动作> --arg k=v` 调用。
// 存在的意义：需求分析与用例设计阶段必须先看清被测系统的真实菜单、表单字段、接口契约与库内真源，
// 否则用例只能靠猜。过去这一步靠临时脚本（node /tmp/xxx.mjs、curl、mysql）被流程守卫反复拦截；
// 现在走 AITF 正门 —— 命令文本天然在守卫白名单内，本实现内部再各自施加只读约束，比守卫更严。
//
// 铁律（本文件内所有动作）：
//   · 只读。HTTP 仅 GET；SQL 仅 SELECT/SHOW/DESC/EXPLAIN/WITH。写操作一律 PROBE_WRITE_DENIED。
//   · 不碰 ERP。海天未对接 ERP，任何 ERP/益创通目标一律拒绝。
//   · 凭据不落盘。产物统一经 ctx.save() 由框架脱敏。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const KB_ROOT = path.resolve(here, '..');
const SPACE = path.resolve(KB_ROOT, '../..');
const FRAMEWORK = path.join(SPACE, 'ai-test-framework');

// 复用框架的只读判定（唯一真源）；不可用时降级为本地同口径实现，不因此放松约束
let guard = null;
try { guard = await import(new URL('file://' + path.join(FRAMEWORK, 'core/probe.mjs').replace(/\\/g, '/')).href); } catch { guard = null; }

const SQL_READONLY_HEAD = /^\s*(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH)\b/i;
const SQL_WRITE = [
  /\bINSERT\s+INTO\b/i, /\bUPDATE\s+[`\w."']+\s+SET\b/i, /\bDELETE\s+FROM\b/i,
  /\bDROP\s+(TABLE|DATABASE|INDEX|VIEW)\b/i, /\bALTER\s+(TABLE|DATABASE)\b/i,
  /\bTRUNCATE\b/i, /\bCREATE\s+(TABLE|DATABASE|INDEX|VIEW)\b/i, /\bREPLACE\s+INTO\b/i,
  /\bGRANT\b/i, /\bREVOKE\b/i, /\bINTO\s+OUTFILE\b/i, /\bINTO\s+DUMPFILE\b/i, /\bLOAD\s+DATA\b/i,
];
function checkSql(sql) {
  if (guard?.assertReadonlySql) return guard.assertReadonlySql(sql);
  const s = String(sql || '').trim();
  if (!s) return { ok: false, error: 'SQL 为空' };
  const hit = SQL_WRITE.find(re => re.test(s));
  if (hit) return { ok: false, error: `PROBE_WRITE_DENIED：只读采集拒绝写语句（命中 ${hit.source}）` };
  if (!SQL_READONLY_HEAD.test(s)) return { ok: false, error: 'PROBE_WRITE_DENIED：仅允许 SELECT/SHOW/DESC/EXPLAIN/WITH' };
  return { ok: true };
}
function checkMethod(m) {
  if (guard?.assertReadonlyMethod) return guard.assertReadonlyMethod(m);
  const x = String(m || 'GET').toUpperCase();
  return ['GET', 'HEAD', 'OPTIONS'].includes(x) ? { ok: true, method: x } : { ok: false, error: `PROBE_WRITE_DENIED：拒绝 ${x}` };
}

const fail = (blockReason) => ({ ok: false, blocked: true, blockReason });
const safeName = (s) => String(s || 'probe').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 80);

// —— 环境（caselib haitian-full 档；只读解析，不改配置）——
function profileEnv(ctx) {
  const cl = ctx.env?.caselib;
  if (!cl) return { ok: false, reason: '未解析到 caselib haitian-full 档（检查 framework.config.json 的 caselib.configFile 或 CASELIB_PROFILE）' };
  if (cl.project !== 'haitian') return { ok: false, reason: `项目指纹不符：profile.project=${cl.project}，必须是 haitian（防串台）` };
  if (cl.layers?.erp === true || cl.systems?.ERP?.enabled === true) return { ok: false, reason: 'ERP 层被打开，违反「海天未对接 ERP」铁律，拒绝采集' };
  return { ok: true, cl };
}

// —— 前端源码根（真实菜单/表单字段的真源）——
function frontendRoot(ctx) {
  const rel = ctx.config?.sources?.frontend?.dir;
  const cand = [
    rel ? path.resolve(ctx.root, rel) : '',
    path.resolve(ctx.root, '../../repos/ctrm-frontend'),
  ].filter(Boolean);
  return cand.find(p => fs.existsSync(path.join(p, 'src/router'))) || '';
}

/**
 * 从 vue-router 模块源码提取菜单树。
 * 只读源码文本，不启浏览器、不发请求 —— 这是「UI 用例该点哪个菜单、路由是什么」最可靠的事实来源。
 */
function parseRouterFile(file, text) {
  const out = [];
  // 逐对象块扫描：path / name / meta.title / meta.unique / hidden / component
  const re = /\{[^{}]*?path:\s*['"`]([^'"`]+)['"`][\s\S]*?(?=\n\s*\},?\s*\n|\n\s*\}\s*\n)/g;
  let m;
  while ((m = re.exec(text))) {
    const blk = m[0];
    const p = m[1];
    const title = (blk.match(/title:\s*['"`]([^'"`]+)['"`]/) || [])[1] || '';
    if (!title) continue;
    out.push({
      path: p,
      name: (blk.match(/\bname:\s*['"`]([^'"`]+)['"`]/) || [])[1] || '',
      title,
      unique: (blk.match(/unique:\s*['"`]([^'"`]+)['"`]/) || [])[1] || '',
      hidden: /hidden:\s*true/.test(blk),
      component: (blk.match(/import\(\s*['"`]@\/([^'"`]+)['"`]\s*\)/) || [])[1] || '',
      file: path.basename(file),
    });
  }
  return out;
}

export async function run(ctx, args = {}) {
  const action = ctx.action || args.__action || '';
  switch (action) {
    // ① 真实菜单/路由树（UI 用例「进哪个菜单、路由是什么」的事实真源）
    case 'ui-routes': {
      const fe = frontendRoot(ctx);
      if (!fe) return fail('未找到被测前端源码目录（framework.config.json sources.frontend.dir），无法提取真实路由');
      const dir = path.join(fe, 'src/router/modules');
      const only = args.module ? String(args.module).split(',').map(s => s.trim()) : [];
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && (!only.length || only.some(o => f.includes(o))));
      const routes = [];
      for (const f of files) routes.push(...parseRouterFile(f, fs.readFileSync(path.join(dir, f), 'utf8')));
      const visible = routes.filter(r => !r.hidden);
      return {
        ok: true, source: path.relative(ctx.root, path.join(fe, 'src/router/modules')).replace(/\\/g, '/'),
        modules: files, total: routes.length, visible: visible.length,
        routes: args.all ? routes : visible,
        note: '来自被测前端 vue-router 源码，非 AI 臆测；hidden=true 的详情/编辑页默认不列出，--arg all=true 可含全量',
      };
    }

    // ② 指定页面的表单字段 / 表格列（UI 断言「字段是否存在、叫什么」的事实真源）
    case 'ui-view-fields': {
      const fe = frontendRoot(ctx);
      if (!fe) return fail('未找到被测前端源码目录');
      const rel = String(args.view || '').replace(/^@[/]/, '').replace(/^src[/]/, '');
      if (!rel) return fail('缺少 --arg view=views/contract/purchase/contract/index.vue（相对 src/）');
      const abs = path.resolve(fe, 'src', rel);
      if (!abs.startsWith(path.resolve(fe, 'src'))) return fail('view 路径越出前端 src 根');
      if (!fs.existsSync(abs)) return fail(`页面文件不存在：src/${rel}`);
      const text = fs.readFileSync(abs, 'utf8');
      const labels = [...new Set([...text.matchAll(/label\s*[:=]\s*['"`]([^'"`]{1,40})['"`]/g)].map(m => m[1]))];
      const props = [...new Set([...text.matchAll(/prop\s*[:=]\s*['"`]([^'"`]{1,60})['"`]/g)].map(m => m[1]))];
      const placeholders = [...new Set([...text.matchAll(/placeholder\s*[:=]\s*['"`]([^'"`]{1,60})['"`]/g)].map(m => m[1]))];
      const buttons = [...new Set([...text.matchAll(/>\s*([\u4e00-\u9fa5]{2,10})\s*</g)].map(m => m[1]))];
      return {
        ok: true, view: `src/${rel}`, bytes: text.length,
        form_labels: labels, table_props: props, placeholders,
        button_texts: buttons.slice(0, 60),
        api_calls: [...new Set([...text.matchAll(/['"`](\/[a-zA-Z][\w/]{4,80})['"`]/g)].map(m => m[1]))].slice(0, 40),
      };
    }

    // ③ 带海天登录态的业务接口只读探测（看契约、看真数据形状）
    case 'api-get': {
      const m = checkMethod(args.method || 'GET');
      if (!m.ok) return fail(m.error);
      const e = profileEnv(ctx);
      if (!e.ok) return fail(e.reason);
      const p = String(args.path || '');
      if (!p) return fail('缺少 --arg path=/huanghe/xxx');
      if (/erp|yct|yinong/i.test(p)) return fail(`拒绝访问非海天目标：${p}（海天未对接 ERP，防串台）`);
      const apiBase = e.cl.systems?.CTRM?.api;
      if (!apiBase) return fail('haitian-full 档未配置 systems.CTRM.api');
      const authFile = path.resolve(path.dirname(e.cl.configFile), '..', e.cl.systems.CTRM.auth?.file || 'raw/haitian_auth.json');
      if (!fs.existsSync(authFile)) return fail(`登录态文件不存在：${path.basename(authFile)}（先刷新登录态再采集）`);
      const token = JSON.parse(fs.readFileSync(authFile, 'utf8')).token;
      const url = apiBase.replace(/\/+$/, '') + '/' + p.replace(/^\/+/, '');
      const r = await fetch(url, { method: m.method, headers: { token, 'Content-Type': 'application/json;charset=utf-8' }, signal: AbortSignal.timeout(Number(args.timeout || 30000)) });
      const text = await r.text();
      let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 2000); }
      return { ok: true, method: m.method, path: p, status: r.status, data, bytes: text.length };
    }

    // ④ 库内真源只读查询（用例断言的 DB 口径从这儿取事实）
    case 'db-select': {
      const chk = checkSql(args.sql);
      if (!chk.ok) return fail(chk.error);
      const e = profileEnv(ctx);
      if (!e.ok) return fail(e.reason);
      const { createRequire } = await import('node:module');
      const require = createRequire(path.resolve(path.dirname(e.cl.configFile), '../package.json'));
      const mysql = require('mysql2/promise');
      const db = e.cl.db;
      if (!db?.enabled) return fail('haitian-full 档 db.enabled=false');
      if (db.database !== 'haitian-ctrm') return fail(`库名指纹不符：${db.database}，必须是 haitian-ctrm（防串台）`);
      const conn = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, database: db.database, charset: db.charset || 'utf8mb4' });
      try {
        const limit = Number(args.limit || 200);
        const [rows] = await conn.query(args.sql);
        const arr = Array.isArray(rows) ? rows : [rows];
        return { ok: true, database: db.database, sql: args.sql, rowCount: arr.length, truncated: arr.length > limit, rows: arr.slice(0, limit) };
      } finally { await conn.end(); }
    }

    // ⑤ 表结构（写 DB 断言前先看清列名与类型，别猜）
    case 'schema': {
      const t = String(args.table || '').trim();
      if (!/^[\w]+$/.test(t)) return fail('缺少或非法的 --arg table=dbt_contract');
      const e = profileEnv(ctx);
      if (!e.ok) return fail(e.reason);
      const { createRequire } = await import('node:module');
      const require = createRequire(path.resolve(path.dirname(e.cl.configFile), '../package.json'));
      const mysql = require('mysql2/promise');
      const db = e.cl.db;
      if (db.database !== 'haitian-ctrm') return fail(`库名指纹不符：${db.database}`);
      const conn = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, database: db.database, charset: 'utf8mb4' });
      try {
        const [cols] = await conn.query(`SHOW FULL COLUMNS FROM \`${t}\``);
        const [cnt] = await conn.query(`SELECT COUNT(*) AS n FROM \`${t}\``);
        return {
          ok: true, database: db.database, table: t, rowCount: cnt?.[0]?.n ?? null,
          columns: (cols || []).map(c => ({ name: c.Field, type: c.Type, null: c.Null, key: c.Key, default: c.Default, comment: c.Comment })),
        };
      } finally { await conn.end(); }
    }

    // ⑥ 知识库用例盘点（本地只读：用例分布、冒烟名单、待绑定清单）
    case 'kb-stats': {
      const { loadKbCases, extractSmokeList, applyBindings, normalizeLayer } =
        await import(new URL('file://' + path.join(FRAMEWORK, 'core/kbimport.mjs').replace(/\\/g, '/')).href);
      const { cases: all, errors } = loadKbCases(ctx.root);
      const smoke = extractSmokeList(ctx.root);
      const smokeSet = new Set(smoke.ids);
      const byLayer = {}, byModule = {}, byPriority = {};
      for (const c of all) {
        const L = normalizeLayer(c.layer);
        (byLayer[L] ||= { total: 0, pending: 0, withExec: 0 }).total++;
        if (c.pending) byLayer[L].pending++;
        if (c.exec?.length) byLayer[L].withExec++;
        byModule[c.module || '-'] = (byModule[c.module || '-'] || 0) + 1;
        byPriority[c.priority || '-'] = (byPriority[c.priority || '-'] || 0) + 1;
      }
      const bound = applyBindings(all, {});
      const smokeDetail = smoke.ids.map(id => {
        const c = all.find(x => x.id === id);
        return c ? { id, exists: true, layer: normalizeLayer(c.layer), priority: c.priority, pending: c.pending, pending_ref: c.pending_ref, title: c.title } : { id, exists: false };
      });
      return {
        ok: true, kbDir: ctx.root, total: all.length, parseErrors: errors,
        byLayer, byModule, byPriority,
        smoke: { source: smoke.source, sentence: smoke.sentence, count: smoke.ids.length, detail: smokeDetail },
        unbound: bound.filter(c => !c.bound).length,
        pending: all.filter(c => c.pending).map(c => ({ id: c.id, ref: c.pending_ref, title: c.title })),
      };
    }

    default:
      return fail(`未知海天采集动作：${action}（可用：ui-routes / ui-view-fields / api-get / db-select / schema / kb-stats）`);
  }
}

export const HAITIAN_PROBES = [
  { action: 'ui-routes', note: '被测前端真实菜单与路由树（源码解析，零副作用）' },
  { action: 'ui-view-fields', note: '指定 .vue 页面的表单 label / 表格 prop / 按钮文案 / 接口路径' },
  { action: 'api-get', note: '带海天登录态的只读接口探测（仅 GET，拒绝 ERP/YCT）' },
  { action: 'db-select', note: '库内真源只读查询（仅 SELECT/SHOW/DESC/EXPLAIN）' },
  { action: 'schema', note: '表结构与行数（写 DB 断言前先看清列名，不猜）' },
  { action: 'kb-stats', note: '知识库用例盘点：分布/冒烟名单/待绑定/需求待定' },
];
