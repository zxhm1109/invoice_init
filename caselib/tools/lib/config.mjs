// ============================================================================
// 配置唯一入口（2026-12-08）——所有环境/账号/仓库/系统地址只从 config/caselib.config.json 取
//   设计目标：换人、换系统、换环境只改配置，不改脚本；脚本内禁止再出现 IP/域名/密码/仓库路径。
//
// 选择档位（优先级从高到低）：
//   --profile=<name>  >  环境变量 CASELIB_PROFILE  >  配置文件 activeProfile
// 指定配置文件：--config=<path> > CASELIB_CONFIG > <caselib>/config/caselib.config.json
// 敏感项环境变量覆盖（不必改文件）：
//   CASELIB_CTRM_API / CASELIB_CTRM_WEB / CASELIB_CTRM_TOKEN
//   CASELIB_DB_HOST / CASELIB_DB_USER / CASELIB_DB_PASSWORD / CASELIB_DB_NAME
//   CASELIB_ERP_WEB / CASELIB_ERP_ACCOUNT / CASELIB_ERP_PASSWORD
//   CASELIB_BACKEND_PATH / CASELIB_FRONTEND_PATH / CASELIB_CHROME
//
// 用法（脚本内）：
//   import { API, dbOptions, repoPath, token, layers, data, HERE } from '../lib/config.mjs';
// ============================================================================
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CONFIG_DIR = path.join(HERE, 'config');
const DEFAULT_CONFIG = path.join(CONFIG_DIR, 'caselib.config.json');
const PROJECTS_PATH = path.join(CONFIG_DIR, 'projects.json');

const argv = process.argv.slice(2);
const argOf = (k) => { const p = argv.find(x => x === k || x.startsWith(k + '=')); return p ? (p.includes('=') ? p.slice(p.indexOf('=') + 1) : '') : ''; };

const CONFIG_PATH = argOf('--config') || process.env.CASELIB_CONFIG || DEFAULT_CONFIG;
let _cache = null;

export const mask = (s) => {
  s = String(s ?? '');
  if (!s) return '';
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '*'.repeat(Math.min(8, s.length - 4)) + s.slice(-2);
};

const env = (k) => (process.env[k] || '').trim();

/** 相对路径按 caselib 根解析；绝对路径原样（兼容 Windows 盘符与 / 混用） */
export const resolvePath = (p) => {
  if (!p) return '';
  const norm = String(p).replace(/\\/g, '/');
  return path.isAbsolute(norm) ? path.normalize(norm) : path.resolve(HERE, norm);
};

const deepMerge = (a, b) => {
  if (Array.isArray(a) || Array.isArray(b)) return b;
  if (typeof a !== 'object' || a === null) return b ?? a;
  if (typeof b !== 'object' || b === null) return a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = deepMerge(a[k], v);
  return out;
};

/** 加载配置 + 应用环境变量覆盖；返回 { profileName, profile, configPath, raw } */
export function loadConfig(opts = {}) {
  if (_cache && !opts.reload) return _cache;
  const configPath = opts.configPath ? resolvePath(opts.configPath) : CONFIG_PATH;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) {
    throw new Error(`配置读取失败 ${configPath}：${e.message}\n提示：复制 config/caselib.config.json 作为模板，或用 --config=<路径> 指定。`);
  }
  const profiles = raw.profiles || {};
  const profileName = opts.profile || argOf('--profile') || env('CASELIB_PROFILE') || raw.activeProfile || Object.keys(profiles)[0];
  const base = profiles[profileName];
  if (!base) {
    throw new Error(`档位 "${profileName}" 不存在。可用：${Object.keys(profiles).join(' / ')}（--profile=<名字> 切换）`);
  }
  // 可继承模板：profile.extends = 另一个 profile 名
  let merged = base;
  if (base.extends && profiles[base.extends]) merged = deepMerge(profiles[base.extends], base);

  const prof = JSON.parse(JSON.stringify(merged));
  const sys = prof.systems || {};
  // ---- 环境变量覆盖（敏感项/本机路径，避免为换机器改文件）----
  if (env('CASELIB_CTRM_API') && sys.CTRM) sys.CTRM.api = env('CASELIB_CTRM_API');
  if (env('CASELIB_CTRM_WEB') && sys.CTRM) sys.CTRM.web = env('CASELIB_CTRM_WEB');
  if (env('CASELIB_ERP_WEB') && sys.ERP) sys.ERP.web = env('CASELIB_ERP_WEB');
  if (env('CASELIB_ERP_ACCOUNT') && sys.ERP?.auth) sys.ERP.auth.account = env('CASELIB_ERP_ACCOUNT');
  if (env('CASELIB_ERP_PASSWORD') && sys.ERP?.auth) sys.ERP.auth.password = env('CASELIB_ERP_PASSWORD');
  const db = prof.db || {};
  if (env('CASELIB_DB_HOST')) db.host = env('CASELIB_DB_HOST');
  if (env('CASELIB_DB_USER')) db.user = env('CASELIB_DB_USER');
  if (env('CASELIB_DB_PASSWORD')) db.password = env('CASELIB_DB_PASSWORD');
  if (env('CASELIB_DB_NAME')) db.database = env('CASELIB_DB_NAME');
  if (env('CASELIB_BACKEND_PATH') && prof.repos?.backend) prof.repos.backend.path = env('CASELIB_BACKEND_PATH');
  if (env('CASELIB_FRONTEND_PATH') && prof.repos?.frontend) prof.repos.frontend.path = env('CASELIB_FRONTEND_PATH');
  if (env('CASELIB_CHROME')) prof.runtime = { ...(prof.runtime || {}), chrome: env('CASELIB_CHROME') };

  _cache = { profileName, profile: prof, configPath, rawActive: raw.activeProfile, profiles: Object.keys(profiles) };
  return _cache;
}

export const cfg = () => loadConfig().profile;
export const profileName = () => loadConfig().profileName;
export const profileList = () => loadConfig().profiles;
export const sections = () => cfg();

/** 全局项目注册表（config/projects.json）——项目身份、知识库根、ID 前缀、源码分支的唯一真源 */
export function loadProjects(opts = {}) {
  const p = opts.path ? resolvePath(opts.path) : PROJECTS_PATH;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`项目注册表读取失败 ${p}：${e.message}`);
  }
}
export const project = () => cfg().project || '';
export const projectInfo = () => loadProjects().projects?.[project()] || null;
/** 知识库根：相对路径按 caselib 根解析 */
export const knowledgeRoot = () => {
  const root = projectInfo()?.knowledgeRoot;
  return root ? resolvePath(root) : '';
};

/** 系统段：system('CTRM'|'YCT'|'ERP')，大小写不敏感 */
export function system(name) {
  const s = cfg().systems || {};
  const key = Object.keys(s).find(k => k.toLowerCase() === String(name).toLowerCase());
  if (!key) throw new Error(`配置缺系统段 "${name}"（现有：${Object.keys(s).join('/')}）`);
  return s[key];
}
export const systems = () => Object.entries(cfg().systems || {}).map(([k, v]) => ({ key: k, ...v }));
export const systemEnabled = (name) => { try { return !!system(name).enabled; } catch { return false; } };

/** CTRM 地址（末尾不带 /） */
export const apiBase = () => String((system('CTRM').api || env('CASELIB_CTRM_API') || '')).replace(/\/+$/, '');
export const webBase = () => String((system('CTRM').web || env('CASELIB_CTRM_WEB') || '')).replace(/\/+$/, '');
// 兼容旧调用（部分脚本按 WEB() 取值）
export const API = apiBase;
export const WEB = webBase;
export const apiUrl = (p = '') => apiBase() + (p ? '/' + String(p).replace(/^\/+/, '') : '');
export const webUrl = (p = '') => webBase() + (p ? '/' + String(p).replace(/^\/+/, '') : '');
export const erpUrl = (p = '') => String(system('ERP').web || '').replace(/\/+$/, '') + (p ? '/' + String(p).replace(/^\/+/, '') : '');
/** ERP 业务网关根（home/* 合同、提货、司机等管理接口），来自 systems.ERP.api */
export const erpApiBase = () => String(system('ERP').api || '').replace(/\/+$/, '');
/** ERP 商城网关根（api/* 商品、客户等基础接口），来自 systems.ERP.mallApi；缺省回退 api */
export const erpMallApiBase = () => String(system('ERP').mallApi || system('ERP').api || '').replace(/\/+$/, '');
/** ERP 审批入口网页根（erpwx 移动端：/contract/risk/list/1 采购 · /4 销售），来自 systems.ERP.approvalWeb */
export const erpApprovalWeb = () => String(system('ERP').approvalWeb || '').replace(/\/+$/, '');
/** ERP 审批网关根（waitAuditContractList / contractAuditConfirmOrReject），来自 systems.ERP.approvalApi */
export const erpApprovalApiBase = () => String(system('ERP').approvalApi || system('ERP').api || '').replace(/\/+$/, '');

/** 仓库：repo('backend') → { name, path(绝对), branch, system, role } */
export function repo(name) {
  const r = (cfg().repos || {})[name];
  if (!r) throw new Error(`配置缺仓库 "${name}"（现有：${Object.keys(cfg().repos || {}).join('/')}）`);
  return { name, ...r, path: resolvePath(r.path) };
}
export const repos = () => Object.entries(cfg().repos || {}).map(([name, r]) => ({ name, ...r, path: resolvePath(r.path) }));
/** 被测主仓库（排除镜像/校验类） */
export const mainRepos = () => repos().filter(r => !r.optional);
export const repoPath = (name) => repo(name).path;

/** DB：未启用时返回 null；dbOptions() 可直接喂 mysql2 */
export const db = () => (cfg().db?.enabled === false ? null : (cfg().db || null));
export function dbOptions(extra = {}) {
  const d = db();
  if (!d) throw new Error(`档位 "${profileName()}" 未启用数据库（db.enabled=false）`);
  if (!d.host) throw new Error('配置 db.host 为空，无法连库');
  return { host: d.host, port: Number(d.port || 3306), user: d.user, password: d.password, database: d.database, charset: d.charset || 'utf8mb4', ...extra };
}
export const dbLabel = () => { const d = db(); return d ? `${d.database}@${d.host}:${d.port}` : '未启用'; };

/** 运行时（chrome / headless / UI 登录态文件） */
export const runtime = () => cfg().runtime || {};
export const chromePath = () => runtime().chrome || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const uiStatePath = () => resolvePath(runtime().uiStateFile || 'raw/uistate/logged.json');

/** 测试数据默认口径 */
export const data = () => ({ salesType: 1, rentName: '甜头菜', rentId: 11, deliveryPoolMin: 3, envTag: 'test', ...(cfg().data || {}) });

/** 层开关：layers().ui / layerOn('ui') */
export const layers = () => ({ ut: true, st: true, regression: true, ui: true, dbassert: true, erp: true, ...(cfg().layers || {}) });
export const layerOn = (name) => !!layers()[name];

/** CTRM token：环境变量 > auth 文件 > 空 */
export function token() {
  if (env('CASELIB_CTRM_TOKEN')) return env('CASELIB_CTRM_TOKEN');
  const auth = (cfg().systems?.CTRM || {}).auth || {};
  const file = resolvePath(auth.file || 'raw/ui_auth.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j[auth.field || 'token'] || j.token || '';
  } catch { return ''; }
}
export const tokenFile = () => resolvePath(((cfg().systems?.CTRM || {}).auth || {}).file || 'raw/ui_auth.json');

/** ERP 登录凭据与登录态文件 */
export const erpAuth = () => (system('ERP').auth || {});
export const erpStatePath = () => resolvePath(erpAuth().stateFile || 'raw/erp/state.json');

/** 日志服务器配置 + 凭据文件 */
export const logs = () => cfg().logs || {};
export const logsAuthPath = () => resolvePath(logs().file || 'raw/server_auth.json');

/** 校验：返回 [{level:'fail'|'warn', key, msg}] */
export function validate() {
  const out = [];
  const add = (level, key, msg) => out.push({ level, key, msg });
  const reg = loadProjects().projects || {};
  if (!project()) add('fail', 'project', `档位 "${profileName()}" 缺 project 字段，无法确认项目归属（防串台）`);
  else if (!reg[project()]) add('fail', 'project', `项目 "${project()}" 未在 config/projects.json 登记`);
  else if (!(reg[project()].profiles || []).includes(profileName())) add('fail', 'project', `档位 "${profileName()}" 未列入项目 "${project()}" 的 profiles`);
  if (!Object.keys(cfg().systems || {}).length) add('fail', 'systems', '未配置任何系统');
  if (systemEnabled('CTRM')) {
    if (!apiBase()) add('fail', 'systems.CTRM.api', 'CTRM api 为空（接口用例无法执行）');
    if (!token()) add('warn', 'systems.CTRM.auth', 'CTRM token 缺失或已失效，需重新登录落 raw/ui_auth.json');
  }
  if (db()) {
    for (const k of ['host', 'user', 'database']) if (!db()[k]) add('fail', `db.${k}`, 'DB 启用但字段为空');
  }
  if (systemEnabled('ERP')) {
    if (!system('ERP').web) add('fail', 'systems.ERP.web', 'ERP 启用但 web 为空');
  }
  for (const r of repos()) {
    if (!fs.existsSync(r.path)) add(r.optional ? 'warn' : 'fail', `repos.${r.name}`, `路径不存在：${r.path}`);
  }
  if (layerOn('ui') && !fs.existsSync(chromePath())) add('warn', 'runtime.chrome', `Chrome 不存在：${chromePath()}`);
  if (layerOn('dbassert') && !db()) add('warn', 'layers.dbassert', '开启 DB 断言但未配置数据库');
  return out;
}

/** 脱敏后的配置摘要（qa.mjs config / 报告用） */
export function summary() {
  const p = cfg();
  const maskAuth = (a = {}) => ({ mode: a.mode, account: a.account || '', password: a.password ? mask(a.password) : '' });
  return {
    profile: profileName(),
    project: project(),
    knowledgeRoot: knowledgeRoot(),
    name: p.name || '',
    tester: p.tester || '',
    note: p.note || '',
    configPath: loadConfig().configPath,
    layers: layers(),
    systems: Object.fromEntries(Object.entries(p.systems || {}).map(([k, v]) => [k, {
      label: v.label, enabled: !!v.enabled, web: v.web || '', api: v.api || '',
      auth: maskAuth(v.auth), repository: v.repository ?? null, note: v.note || '',
    }])),
    repos: repos().map(r => ({ name: r.name, path: r.path, branch: r.branch || '', system: r.system || '', role: r.role || '', remote: r.remote || '', exists: fs.existsSync(r.path), optional: !!r.optional })),
    db: db() ? { ...db(), password: mask(db().password) } : { enabled: false },
    erp: p.systems?.ERP ? { web: p.systems.ERP.web, api: p.systems.ERP.api, account: p.systems.ERP.auth?.account, password: mask(p.systems.ERP.auth?.password) } : null,
    logs: p.logs ? { ...p.logs } : null,
    runtime: runtime(),
    data: data(),
  };
}
