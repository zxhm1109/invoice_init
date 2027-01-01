// 用例级证据复用引擎（快速增量执行）
// 目标：已真实执行过且「用例定义 + 执行代码 + 环境指纹」完全一致且 PASS 的用例，
//       二次执行直接复用真实证据（断言/单号/截图/SHA256 全部原样保留），不假绿、不重跑。
// 不复用：FAIL / DEFECT / BLOCKED / UNBOUND / INCOMPLETE，以及任何环境/代码/用例变化项；
//         这些必须真实重跑，以保证 bug 复测与缺陷台账判据有效。
// 环境指纹包含真实数据库 schema（information_schema.COLUMNS）——库表一旦迁移/重建，
// 全量复用自动失效；数据库不可达时禁用复用（fail-safe）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256Buf as sha256 } from './hash.mjs';
import { readJson } from './fsutil.mjs';

const shaObj = o => crypto.createHash('sha256').update(canonical(o)).digest('hex');
const canonical = v => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
};
const h16 = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const read = (p, d = null) => readJson(p, d);
const j = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };

export const CACHE_FILE = 'evidence/case-evidence-index.json';
export const FP_FILE = '2-execute/case-fingerprints.json';

// ---------- 环境指纹 ----------
// 覆盖：框架配置 + caselib 环境档 + 真实 DB 表结构 + 后端/前端服务地址
export async function computeEnvFingerprint({ root, cfg = {} }) {
  const relProfile = cfg.caselib?.configFile || '../caselib/config/caselib.config.json';
  const profileFile = path.resolve(root, relProfile);
  const profile = read(profileFile, {}).profiles?.[cfg.caselib?.profile || 'haitian-full'];
  if (!profile) return { ok: false, digest: 'NO_PROFILE', reason: `环境档不存在：${profileFile}` };
  if (profile.layers?.erp || profile.systems?.ERP?.enabled) {
    return { ok: false, digest: 'ERP_FORBIDDEN', reason: '未对接 ERP，禁止复用与执行' };
  }
  const cfgHash = sha256(fs.readFileSync(path.join(root, 'framework.config.json')));
  const profileHash = sha256(fs.readFileSync(profileFile));
  let dbDigest = 'DB_UNAVAILABLE', schemaHash = '', tables = 0, dbError = '';
  try {
    const createRequire = (await import('node:module')).createRequire;
    const caselibPkg = path.resolve(root, '../caselib/package.json');
    const mysql = createRequire(fs.existsSync(caselibPkg) ? caselibPkg : import.meta.url)('mysql2/promise');
    const conn = await mysql.createConnection({
      host: profile.db.host, port: profile.db.port || 3306,
      user: profile.db.user, password: profile.db.password,
      database: profile.db.database, charset: 'utf8mb4',
      connectTimeout: 5000,
    });
    try {
      const [rows] = await conn.query(
        'SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION',
        [profile.db.database]
      );
      const sig = rows.map(r => `${r.TABLE_NAME}.${r.COLUMN_NAME}:${r.COLUMN_TYPE}`).join('\n');
      schemaHash = sha256(sig);
      tables = new Set(rows.map(r => r.TABLE_NAME)).size;
      dbDigest = schemaHash;
    } finally { await conn.end(); }
  } catch (e) { dbError = String(e.message || e).slice(0, 180); }
  const ok = dbDigest !== 'DB_UNAVAILABLE';
  const digest = ok
    ? h16(`${cfgHash}|${profileHash}|${profile.systems?.CTRM?.api}|${profile.systems?.CTRM?.web}|${dbDigest}`)
    : 'DB_UNAVAILABLE';
  return {
    ok, digest, cfgHash, profileHash, dbDigest, tables,
    api: profile.systems?.CTRM?.api || '', web: profile.systems?.CTRM?.web || '',
    database: profile.db?.database || '', dbError, at: new Date().toISOString(),
  };
}

// ---------- 执行代码依赖闭包 ----------
// 沿 impl 文件的静态/动态相对 import 递归收集依赖；另按步骤类型加入所在脚本目录指纹
const IMPORT_RE = /(?:from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]|path\.join\([^)]*?['"](\.?\.?\/[^'"]+\.mjs)['"])/g;

function collectDeps(entryFile, seen = new Set()) {
  if (!entryFile || !fs.existsSync(entryFile) || seen.has(entryFile)) return seen;
  seen.add(entryFile);
  const text = fs.readFileSync(entryFile, 'utf8');
  let m;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(text))) {
    const rel = m[1] || m[2] || m[3];
    const target = path.resolve(path.dirname(entryFile), rel);
    if (target !== entryFile && fs.existsSync(target) && fs.statSync(target).isFile()) collectDeps(target, seen);
  }
  return seen;
}

function dirDigest(dir, exts = ['.mjs', '.js', '.json']) {
  if (!fs.existsSync(dir)) return 'NO_DIR';
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'evidence' || e.name === 'node_modules' || e.name === 'shots') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (exts.some(x => e.name.endsWith(x))) files.push(p);
    }
  };
  walk(dir);
  files.sort();
  return h16(files.map(p => path.relative(dir, p) + ':' + sha256(fs.readFileSync(p))).join('\n'));
}

function stepDeps(root, sid, stepsIndex) {
  const entry = stepsIndex.steps?.[sid]?.impl;
  const files = entry ? [...collectDeps(path.resolve(root, entry))] : [];
  const extra = {};
  const caselib = path.resolve(root, '../caselib');
  const uiSteps = sid === 'HT-UI/suite' || sid === 'HT-UI/result';
  if (uiSteps) {
    extra.uiScripts = dirDigest(path.join(caselib, 'tools/ui/cases-haitian'));
    extra.uiRunner = dirDigest(path.join(caselib, 'tools/ui'), ['.mjs']);
  }
  if (sid === 'HT-UT/generated' || sid === 'HT-UT/branch' || sid === 'HT-API/generated') {
    extra.generatedCases = dirDigest(path.join(root, 'cases/generated'), ['.yaml', '.json']);
    extra.rules = fs.existsSync(path.join(root, 'rules/RULES.yaml'))
      ? sha256(fs.readFileSync(path.join(root, 'rules/RULES.yaml'))) : 'NO_RULES';
  }
  if (sid === 'HT-UT/case' || sid === 'HT-UT/method') {
    extra.kbCases = dirDigest(path.join(root, 'cases'), ['.yaml']);
  }
  const codeDigest = h16(files.sort().map(p => path.relative(root, p) + ':' + sha256(fs.readFileSync(p))).join('\n')
    + '|' + JSON.stringify(extra));
  return { codeDigest, files: files.map(p => path.relative(root, p)), extra, entry: entry || '' };
}

// ---------- 用例级指纹 ----------
export function computeCaseFingerprint({ root, dir, c, env, stepsIndex }) {
  const caseFile = path.join(dir, '1-plan/cases', c.id + '.case.json');
  const caseDigest = fs.existsSync(caseFile) ? sha256(fs.readFileSync(caseFile)) : shaObj(c);
  const uses = (c.use || []).map(u => typeof u === 'string' ? u : u.use).filter(Boolean);
  const deps = uses.map(sid => ({ sid, ...stepDeps(root, sid, stepsIndex) }));
  const stepsDigest = h16(deps.map(d => `${d.sid}:${d.codeDigest}`).join('\n'));
  const fingerprint = h16(`${caseDigest}|${stepsDigest}|${env.digest}`);
  return {
    fingerprint, caseDigest, stepsDigest, envDigest: env.digest,
    stepIds: uses, deps: deps.map(d => ({ sid: d.sid, codeDigest: d.codeDigest, entry: d.entry })),
  };
}

// ---------- 缓存读写 ----------
export function loadCache(root) {
  const p = path.join(root, CACHE_FILE);
  return read(p, { version: 1, project: '', byCase: {} });
}
export function saveCache(root, idx) {
  j(path.join(root, CACHE_FILE), idx);
  return idx;
}

// 判定单轮复用计划：只对 PASS + 指纹完全一致 + 证据文件存在的用例命中
export function planReuse({ root, id, caseFiles, cfg = {}, stepsIndex, env = null, enabled = true }) {
  const dir = path.join(root, 'campaigns', id);
  const envInfo = env || null;
  const cache = loadCache(root);
  const byCase = new Map();
  const stats = {
    enabled: !!enabled,
    envOk: envInfo ? !!envInfo.ok : false,
    envDigest: envInfo?.digest || '',
    total: caseFiles.length, reused: 0, fresh: 0,
    byLayer: { reused: {}, fresh: {} },
    reasons: {},
  };
  for (const f of caseFiles) {
    const c = read(path.join(dir, '1-plan/cases', f + '.case.json'), {});
    const fp = computeCaseFingerprint({ root, dir, c, env: envInfo || { digest: 'UNKNOWN' }, stepsIndex });
    let hit = null, reason = 'FRESH';
    if (!enabled) reason = 'REUSE_DISABLED';
    else if (!envInfo?.ok) reason = 'ENV_FINGERPRINT_UNAVAILABLE';
    else if (c.status === 'unbound') reason = 'UNBOUND';
    else if (!Array.isArray(c.use) || !c.use.length) reason = 'INCOMPLETE';
    else {
      const entries = cache.byCase?.[c.id] || [];
      // 最新在前；只认完全相同指纹且证据文件仍存在
      const found = entries.find(e =>
        e.fingerprint === fp.fingerprint && e.verdict === 'PASS'
        && fs.existsSync(path.join(root, 'campaigns', e.round, '2-execute/evidence', e.evidenceFile))
      );
      if (found) { hit = found; reason = 'REUSE_PASS'; }
      else reason = entries.length ? 'FINGERPRINT_CHANGED_OR_NON_PASS' : 'NO_PRIOR_EVIDENCE';
    }
    byCase.set(c.id, { fingerprint: fp, hit, reason });
    stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
    const lk = c.layer || 'other';
    if (hit) {
      stats.reused++;
      stats.byLayer.reused[lk] = (stats.byLayer.reused[lk] || 0) + 1;
    } else {
      stats.fresh++;
      stats.byLayer.fresh[lk] = (stats.byLayer.fresh[lk] || 0) + 1;
    }
  }
  stats.rate = stats.total ? Number(((stats.reused / stats.total) * 100).toFixed(1)) : 0;
  return { env: envInfo, byCase, stats, cache };
}

// 把命中缓存的真实证据落入本轮，保持断言/单号/截图/SHA256 与源轮次完全一致
export function materializeReusedEvidence({ root, id, rec, hit }) {
  const evDir = path.join(root, 'campaigns', id, '2-execute/evidence');
  const srcDir = path.join(root, 'campaigns', hit.round, '2-execute/evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const copyIfExists = (name, dstName = name) => {
    const s = path.join(srcDir, name);
    if (!fs.existsSync(s)) return false;
    fs.copyFileSync(s, path.join(evDir, dstName));
    return true;
  };
  copyIfExists(hit.evidenceFile || `${rec.id}.json`, `${rec.id}.json`);
  // 从源轮次真实证据回填完整 steps/assertions/ticket/截图，保证 R05 分层证据契约与新轮次 result.json 一致
  const srcRec = read(path.join(evDir, `${rec.id}.json`), {});
  for (const k of ['steps', 'assertions', 'ticket', 'screenshot', 'screenshot_sha256', 'evidenceKind', 'business', 'reason']) {
    if (srcRec[k] !== undefined) rec[k] = srcRec[k];
  }
  copyIfExists(`${rec.id}.api.json`);
  copyIfExists(`UI-${rec.id}.json`);
  // UI 截图复制到本轮 UI 报告目录，保证报告自包含；路径与证据 JSON 同步更新
  let shotAbs = rec.screenshot && !path.isAbsolute(rec.screenshot)
    ? path.resolve(root, 'campaigns', id, rec.screenshot) : rec.screenshot;
  if (shotAbs && fs.existsSync(shotAbs)) {
    const uiEvDir = path.resolve(root, '../caselib/reports/ui/aitf-haitian-' + id, 'evidence');
    fs.mkdirSync(uiEvDir, { recursive: true });
    const dst = path.join(uiEvDir, path.basename(shotAbs));
    fs.copyFileSync(shotAbs, dst);
    for (const name of [`UI-${rec.id}.json`, `${rec.id}.json`]) {
      const p = path.join(evDir, name);
      if (fs.existsSync(p)) {
        const d = read(p, {});
        if (d.screenshot) d.screenshot = dst;
        j(p, d);
      }
    }
    shotAbs = dst;
  }
  rec.screenshot = shotAbs || rec.screenshot || '';
  rec.reusedFrom = {
    round: hit.round, at: hit.at, fingerprint: hit.fingerprint,
    evidenceFile: hit.evidenceFile, assertions: hit.assertions,
  };
  rec.execution_source = 'evidence-reuse';
  rec.reused = true;
  rec.verdict = 'PASS';
  return rec;
}

// 执行完成后登记本轮 PASS 用例指纹与证据（仅 PASS，失败/阻塞不进缓存）
export function recordRound({ root, id, cfg = {}, stepsIndex, env, plan }) {
  const dir = path.join(root, 'campaigns', id);
  const result = read(path.join(dir, '2-execute/result.json'), null);
  if (!result?.cases) return { ok: false, reason: 'NO_RESULT' };
  const cache = loadCache(root);
  if (!cache.project && cfg.project) cache.project = cfg.project;
  const envInfo = env || plan?.env;
  if (!envInfo?.ok) return { ok: false, reason: 'ENV_FINGERPRINT_UNAVAILABLE', recorded: 0 };
  let recorded = 0, skipped = 0;
  const fpFile = path.join(dir, FP_FILE);
  const fpMap = read(fpFile, {});
  for (const r of result.cases) {
    if (r.verdict !== 'PASS') { skipped++; continue; }
    const fpEntry = plan?.byCase?.get(r.id)?.fingerprint
      || (fpMap[r.id] && fpMap[r.id].fingerprint);
    if (!fpEntry) {
      const c = read(path.join(dir, '1-plan/cases', r.id + '.case.json'), null);
      if (!c) { skipped++; continue; }
      fpMap[r.id] = computeCaseFingerprint({ root, dir, c, env: envInfo, stepsIndex });
    }
    const fp = fpEntry ? (fpEntry.fingerprint || fpEntry) : fpMap[r.id].fingerprint;
    const evidenceFile = `${r.id}.json`;
    if (!fs.existsSync(path.join(dir, '2-execute/evidence', evidenceFile))) { skipped++; continue; }
    const entry = {
      round: id, at: result.at || new Date().toISOString(),
      fingerprint: fp, verdict: 'PASS', evidenceFile,
      assertions: Array.isArray(r.assertions) ? r.assertions.length : 0,
      ticket: r.ticket || '', screenshot: r.screenshot || '',
      execution_source: r.execution_source || 'fresh',
    };
    const arr = cache.byCase[r.id] || [];
    // 同指纹同轮次去重；历史最多保留 5 条
    const next = [entry, ...arr.filter(x => !(x.round === id && x.fingerprint === fp))].slice(0, 5);
    cache.byCase[r.id] = next;
    recorded++;
  }
  cache.updatedAt = new Date().toISOString();
  cache.version = 1;
  saveCache(root, cache);
  j(fpFile, { env: envInfo, cases: fpMap });
  return { ok: true, recorded, skipped, total: result.cases.length, cacheFile: CACHE_FILE };
}

// 旧轮次回填：无当时环境指纹的旧 PASS 不得按当前环境指纹登记（防 DB 迁移后误复用）
export function backfillRound({ root, id, cfg = {}, stepsIndex }) {
  const dir = path.join(root, 'campaigns', id);
  const result = read(path.join(dir, '2-execute/result.json'), null);
  if (!result?.cases) return { ok: false, reason: 'NO_RESULT' };
  const cache = loadCache(root);
  let recorded = 0;
  for (const r of result.cases) {
    if (r.verdict !== 'PASS') continue;
    const c = read(path.join(dir, '1-plan/cases', r.id + '.case.json'), null);
    if (!c || !Array.isArray(c.use) || !c.use.length) continue;
    const fp = computeCaseFingerprint({ root, dir, c, env: { digest: 'LEGACY_UNVERIFIED' }, stepsIndex });
    const entry = {
      round: id, at: result.at || '', fingerprint: fp.fingerprint, verdict: 'PASS',
      evidenceFile: `${r.id}.json`, assertions: Array.isArray(r.assertions) ? r.assertions.length : 0,
      ticket: r.ticket || '', screenshot: r.screenshot || '',
      execution_source: 'legacy-backfill',
    };
    cache.byCase[r.id] = [entry, ...(cache.byCase[r.id] || []).filter(x => x.round !== id)].slice(0, 5);
    recorded++;
  }
  cache.updatedAt = new Date().toISOString();
  cache.version = 1;
  saveCache(root, cache);
  return { ok: true, recorded, total: result.cases.length };
}
