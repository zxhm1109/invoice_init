// 受控只读采集（probe）：需求分析 / 用例设计阶段进入被测系统取事实的唯一正规入口
//
// 为什么需要它：
//   做需求分析和用例设计时必须先看清被测系统的真实菜单、表单字段、接口契约、库里真源，
//   否则用例只能靠猜。过去这一步靠 AI 临时写探测脚本（node /tmp/probe.mjs、curl、mysql），
//   命令文本不含正规入口特征，被流程守卫当成「轮次外访问被测环境」反复拦截——
//   拦截本身是对的，错在**没有给只读采集留一条正门**。
//
// 本模块就是那条正门，且**比守卫更严**（不是绕过守卫）：
//   1. 阶段硬校验：只有执行前阶段（INTAKE / WAIT_ANALYSIS_REVIEW / WAIT_CASE_REVIEW / REWORK）可采集，
//      READY / EXECUTING / WAIT_REPORT_REVIEW / ARCHIVED 一律拒绝——执行期要取数请写进片段走受控执行；
//   2. 只读硬约束：HTTP 仅 GET/HEAD/OPTIONS，SQL 仅 SELECT/SHOW/DESC/EXPLAIN/WITH，
//      出现写特征（POST/PUT/DELETE、INSERT/UPDATE/DROP…）立即拒绝，不给「顺手改一下」的机会；
//   3. 显式登记：项目探针必须在 probes/index.json 登记且 readonly=true，未声明只读即拒载（fail-closed）；
//   4. 全量留痕：每次采集写 0-analysis/probe/<name>.json，并追加 0-analysis/probe-audit.jsonl；
//   5. 凭据不落盘：环境身份写入产物前统一脱敏（password/token/secret → ***）。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeJsonAtomic } from './fsutil.mjs';
import { loadState } from './state.mjs';

/** 允许只读采集的轮次阶段（与 hooks/aitf_guard.mjs 的 PRE_EXEC_STAGES 同口径） */
export const PROBE_STAGES = new Set(['INTAKE', 'WAIT_ANALYSIS_REVIEW', 'WAIT_CASE_REVIEW', 'REWORK']);

/** 只读 HTTP 方法白名单 */
export const READONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** SQL 只读前缀 / 写特征（写特征命中即拒绝，哪怕语句以 SELECT 开头，如 SELECT … INTO OUTFILE） */
const SQL_READONLY_HEAD = /^\s*(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH)\b/i;
const SQL_WRITE_SIGNALS = [
  /\bINSERT\s+INTO\b/i, /\bUPDATE\s+[`\w."']+\s+SET\b/i, /\bDELETE\s+FROM\b/i,
  /\bDROP\s+(TABLE|DATABASE|INDEX|VIEW)\b/i, /\bALTER\s+(TABLE|DATABASE)\b/i,
  /\bTRUNCATE\b/i, /\bCREATE\s+(TABLE|DATABASE|INDEX|VIEW)\b/i, /\bREPLACE\s+INTO\b/i,
  /\bGRANT\b/i, /\bREVOKE\b/i, /\bINTO\s+OUTFILE\b/i, /\bINTO\s+DUMPFILE\b/i,
  /\bLOAD\s+DATA\b/i, /\bSET\s+GLOBAL\b/i, /\bSTART\s+TRANSACTION\b/i, /\bCOMMIT\b/i, /\bROLLBACK\b/i,
];

export function assertReadonlySql(sql) {
  const s = String(sql || '').trim();
  if (!s) return { ok: false, error: 'SQL 为空' };
  const hit = SQL_WRITE_SIGNALS.find(re => re.test(s));
  if (hit) return { ok: false, error: `PROBE_WRITE_DENIED：只读采集拒绝写语句（命中 ${hit.source}）` };
  if (!SQL_READONLY_HEAD.test(s)) return { ok: false, error: 'PROBE_WRITE_DENIED：只读采集仅允许 SELECT/SHOW/DESC/EXPLAIN/WITH 开头的语句' };
  return { ok: true };
}

export function assertReadonlyMethod(method) {
  const m = String(method || 'GET').toUpperCase();
  return READONLY_METHODS.has(m)
    ? { ok: true, method: m }
    : { ok: false, error: `PROBE_WRITE_DENIED：只读采集仅允许 ${[...READONLY_METHODS].join('/')}，拒绝 ${m}` };
}

/** 凭据脱敏：落盘前统一打码，绝不把密码/令牌写进产物 */
export function redact(v, key = '') {
  if (Array.isArray(v)) return v.map(x => redact(x));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = redact(val, k);
    return o;
  }
  if (typeof v === 'string' && /password|passwd|pwd|secret|token|apikey|api_key|authorization|credential/i.test(key)) {
    return v ? '***' : '';
  }
  return v;
}

/**
 * 解析被测环境身份。
 * 通用口径：framework.config.json 的 project / api / db；
 * 若项目用 caselib 档（qa/caselib/config/caselib.config.json）则一并解析，供项目探针使用。
 *
 * 档位选择优先级（顺序本身就是一条防线）：
 *   1. framework.config.json 的 caselib.profile —— 项目自带身份，最可靠；
 *   2. 环境变量 CASELIB_PROFILE —— 调用方显式指定；
 *   3. caselib 的 activeProfile —— 全局当前档，**最危险**，只作最后兜底。
 * 为什么必须这个顺序：caselib 的 activeProfile 可能是别的项目（如 ctrm-full=甲农）。
 * 若让全局档压过项目自带档，海天的轮次就会连到甲农的库和接口上——这就是「串台」。
 * 因此解析完成后还要做一次硬核对：档位 project 与 framework.config.json 的 project 不一致即 fail-closed。
 */
export function resolveEnvIdentity(root, cfg = {}) {
  const env = {
    project: cfg.project || '',
    frameworkName: cfg.name || '',
    root: path.resolve(root),
    api: { baseUrl: cfg.api?.baseUrl || '', tokenHeader: cfg.api?.tokenHeader || 'token', tokenFile: cfg.api?.tokenFile || '' },
    db: cfg.db || null,
    profile: cfg.caselib?.profile || cfg.profile || process.env.CASELIB_PROFILE || '',
    profileSource: cfg.caselib?.profile ? 'framework.config.json:caselib.profile' : (cfg.profile ? 'framework.config.json:profile' : (process.env.CASELIB_PROFILE ? 'env:CASELIB_PROFILE' : '')),
    caselib: null,
    identityError: '',
  };
  const candidates = [
    cfg.caselib?.configFile ? path.resolve(root, cfg.caselib.configFile) : '',
    path.resolve(root, '../caselib/config/caselib.config.json'),
    path.resolve(root, '../../qa/caselib/config/caselib.config.json'),
  ].filter(Boolean);
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    const all = readJson(f, {});
    const name = env.profile || all.activeProfile || '';
    if (!env.profileSource && name) env.profileSource = 'caselib:activeProfile';
    const p = all.profiles?.[name];
    if (p) {
      env.profile = name;
      env.caselib = {
        configFile: f, profile: name, project: p.project || '', profileSource: env.profileSource,
        layers: p.layers || {}, systems: p.systems || {}, db: p.db || null,
        runtime: p.runtime || {}, data: p.data || {}, note: p.note || '',
      };
      if (!env.api.baseUrl && p.systems?.CTRM?.api) env.api.baseUrl = p.systems.CTRM.api;
      if (!env.db && p.db) env.db = p.db;
    } else if (name) {
      env.identityError = `档位 ${name} 在 ${path.basename(f)} 中不存在`;
    }
    break;
  }
  // 硬核对：档位项目必须与本项目声明一致，否则宁可停下也不许连错环境（防串台）
  if (env.caselib && env.project && env.caselib.project && env.caselib.project !== env.project) {
    env.identityError =
      `PROJECT_IDENTITY_MISMATCH：framework.config.json 声明 project=${env.project}，` +
      `但 caselib 档位 ${env.caselib.profile}（来源 ${env.profileSource || '未知'}）的 project=${env.caselib.project}。` +
      '这是跨项目串台风险，已 fail-closed 拒绝访问被测环境。' +
      `修法：在 framework.config.json 显式声明 caselib.profile 指向本项目档位（如 "${env.project}-full"），不要依赖 caselib 全局 activeProfile。`;
  }
  return env;
}

/** 读取项目探针注册表 probes/index.json（未登记即无自定义动作） */
export function loadProbeRegistry(root) {
  const p = path.join(root, 'probes/index.json');
  const j = readJson(p, null);
  return j && j.probes ? j.probes : {};
}

const auditFile = (dir) => path.join(dir, '0-analysis/probe-audit.jsonl');
const probeDir = (dir) => path.join(dir, '0-analysis/probe');

function appendAudit(dir, rec) {
  const f = auditFile(dir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(rec) + '\n', 'utf8');
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

// —— 内置动作（零依赖，任意项目可用）——————————————————————————————
const BUILTIN_PROBES = {
  async list(ctx) {
    return {
      builtin: Object.keys(BUILTIN_PROBES),
      project: Object.entries(ctx.registry).map(([id, d]) => ({ id, action: d.action, layer: d.layer, readonly: d.readonly === true, note: d.note || '' })),
    };
  },
  async env(ctx) {
    return redact(ctx.env);
  },
  async 'http-get'(ctx, args) {
    const m = assertReadonlyMethod(args.method || 'GET');
    if (!m.ok) return { ok: false, blocked: true, blockReason: m.error };
    if (!ctx.env.api.baseUrl) return { ok: false, blocked: true, blockReason: 'framework.config.json 未配置 api.baseUrl，无法采集接口事实' };
    const { callHttp } = await import('../adapters/http.mjs');
    const r = await callHttp({ ...ctx.env.api, root: ctx.root }, { method: m.method, path: args.path || '', headers: args.headers || {} });
    return { ok: true, method: m.method, path: args.path || '', status: r.status, ok_http: r.ok, data: r.data };
  },
  async 'sql-check'(ctx, args) {
    const chk = assertReadonlySql(args.sql);
    return { ok: chk.ok, sql: args.sql || '', verdict: chk.ok ? 'READONLY_OK' : 'DENIED', reason: chk.error || '' };
  },
};

/**
 * 执行一次受控只读采集。
 * @param {object} p { root, id, action, args, saveName }
 * @returns {Promise<object>} 采集结果（已落盘并留痕）
 */
export async function runProbe({ root, id, action, args = {}, saveName = '' }) {
  const dir = path.join(root, 'campaigns', id);
  if (!fs.existsSync(dir)) {
    return { ok: false, code: 2, error: `轮次不存在：${dir}。只读采集也必须在轮次内进行，请先执行 node bin/aitf.mjs start --root=${root} --id=${id} --title=<标题>` };
  }
  const s = loadState(dir);
  // 1) 阶段硬校验：与守卫同口径，且在本命令内部再判一次——守卫放行不代表阶段合法
  if (!PROBE_STAGES.has(s.stage)) {
    const rec = { at: new Date().toISOString(), id, action, stage: s.stage, verdict: 'DENIED_STAGE' };
    appendAudit(dir, rec);
    return {
      ok: false, code: 3,
      error: `PROBE_STAGE_DENIED：轮次 ${id} 当前阶段 ${s.stage} 不允许只读采集（仅 ${[...PROBE_STAGES].join(' / ')}）。\n` +
        '执行期（READY/EXECUTING/WAIT_REPORT_REVIEW/ARCHIVED）需要取被测数据，请写进用例片段由受控执行完成；\n' +
        '确需补采集，请先退回轮次闸门（aitf.mjs reject / 审核页退回）再采集。',
    };
  }

  const cfg = readJson(path.join(root, 'framework.config.json'), {});
  const env = resolveEnvIdentity(root, cfg);
  // 环境身份不合格一律不往下走：宁可停下，也不许连错被测环境（跨项目串台是不可逆的错误）
  if (env.identityError) {
    appendAudit(dir, { at: new Date().toISOString(), id, action, stage: s.stage, verdict: 'DENIED_IDENTITY', error: env.identityError });
    return { ok: false, code: 3, error: env.identityError };
  }
  const registry = loadProbeRegistry(root);

  const ctx = {
    root, id, dir, config: cfg, env, registry,
    action, args,
    probeDir: probeDir(dir),
    // 采集产物统一走这里落盘：自动脱敏 + 统一目录 + 可复核
    save(name, data) {
      const safe = String(name || 'probe').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 80);
      const f = path.join(probeDir(dir), `${safe}.json`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      writeJsonAtomic(f, redact(data));
      return path.relative(dir, f).replace(/\\/g, '/');
    },
    log(msg) { appendAudit(dir, { at: new Date().toISOString(), id, action, stage: s.stage, note: String(msg) }); },
  };

  // 2) 动作解析：内置优先，其次项目登记探针（必须 readonly:true）
  let run = BUILTIN_PROBES[action];
  let source = 'builtin';
  if (!run) {
    const entry = registry[action] || Object.values(registry).find(x => x.action === action);
    if (!entry) {
      return { ok: false, code: 2, error: `PROBE_ACTION_UNKNOWN：未知采集动作 ${action}。可用内置动作：${Object.keys(BUILTIN_PROBES).join(', ')}；项目动作：${Object.keys(registry).join(', ') || '（未登记）'}` };
    }
    if (entry.readonly !== true) {
      appendAudit(dir, { at: new Date().toISOString(), id, action, stage: s.stage, verdict: 'DENIED_NOT_READONLY' });
      return { ok: false, code: 3, error: `PROBE_NOT_READONLY：探针 ${action} 未在 probes/index.json 声明 readonly:true，拒绝加载（fail-closed）。只读采集不允许任何写能力混入。` };
    }
    const implPath = path.resolve(root, entry.impl || '');
    const base = path.resolve(root);
    if (implPath !== base && !implPath.startsWith(base + path.sep)) {
      return { ok: false, code: 3, error: `PROBE_IMPL_OUT_OF_ROOT：探针 ${action} 的实现越出知识库根：${entry.impl}` };
    }
    if (!fs.existsSync(implPath)) return { ok: false, code: 2, error: `PROBE_IMPL_MISSING：探针实现不存在：${entry.impl}` };
    const mod = await import(pathToFileURL(implPath).href);
    run = mod.run || mod.default;
    if (typeof run !== 'function') return { ok: false, code: 2, error: `PROBE_IMPL_INVALID：探针实现必须导出 run(ctx, args) 函数：${entry.impl}` };
    source = `project:${entry.impl}`;
  }

  const started = Date.now();
  let result;
  try {
    result = await run(ctx, args);
  } catch (e) {
    appendAudit(dir, { at: new Date().toISOString(), id, action, source, stage: s.stage, verdict: 'ERROR', error: String(e.message || e).slice(0, 300) });
    return { ok: false, code: 1, error: `PROBE_ERROR：${action} 采集失败：${e.message || e}` };
  }
  const ms = Date.now() - started;

  const denied = result && (result.blocked === true || result.ok === false);
  const name = saveName || `${action}-${stamp()}`;
  const file = ctx.save(name, {
    at: new Date().toISOString(), campaign: id, stage: s.stage, action, source,
    args: redact(args), env: redact({ project: env.project, profile: env.profile, api: env.api.baseUrl, db: env.db ? { host: env.db.host, database: env.db.database } : null, erpEnabled: env.caselib?.systems?.ERP?.enabled ?? null }),
    durationMs: ms, result,
  });
  appendAudit(dir, {
    at: new Date().toISOString(), id, action, source, stage: s.stage,
    verdict: denied ? 'DENIED' : 'OK', file, durationMs: ms, args: redact(args),
  });
  return { ok: !denied, code: denied ? 3 : 0, action, source, stage: s.stage, file, durationMs: ms, result };
}

/** 采集历史（报告与审计用） */
export function probeHistory(dir) {
  const f = auditFile(dir);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
