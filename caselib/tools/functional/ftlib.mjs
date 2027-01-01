// ============================================================================
// 功能测试共享框架 ftlib（2026-11-27 从 run_commit_1127_week.mjs 提取）
// 目的：新提交测试脚本只写用例体，框架（DB/API/断言三态/报告渲染/数据挑选）全部复用，
//       消除每轮重写 200 行框架的时间与出错面。
// 用法（用例脚本，示例）：
//   import { initRun, approx2, readSrc } from './ftlib.mjs';
//   const R = await initRun({ script: 'tools/functional/run_xxx.mjs', title: '...', case_meta: [...] });
//   await R.run(async () => {
//     if (R.want('X-G1')) {
//       R.beginCase('X-G1', '用例名', '提交sha');
//       const inv = await R.pickNum0Invoice();
//       const r = await R.post('/huanghe/...', { ... });
//       R.assert('X-G1-1 xxx', R.ok(r), '期望', R.msg(r), { defect: '' });
//     }
//   });  // run 内置 try/catch/finally + manifest + 报告渲染 + db.end()
// 命令行配套：
//   bash tools/ft tools/functional/recon.mjs              （一次性侦察 git+数据池）
//   bash tools/ft tools/functional/recon.mjs smoke POST /huanghe/contract/query '{...}'  （接口冒烟）
// 注意：断言口径先用 recon smoke 拿真实响应再写（测试生成规范①「构造先冒烟」）。
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import {
  HERE as CONFIG_HERE, API as apiBase, dbOptions, dbLabel, repoPath, repos, token as cfgToken,
  profileName, logs, data as cfgData,
} from '../lib/config.mjs';

export const HERE = CONFIG_HERE.replace(/\\/g, '/');
export const API = apiBase();
export const PROFILE = profileName();
export const DATA = cfgData();

export const num = (x) => Number(x);
export const approx2 = (a, b) => Math.abs(num(a) - num(b)) < 0.011;
export const msg = (r) => String(r.json.message || r.json.msg || r.json.raw || '').slice(0, 240);
export const ok = (r) => r.http === 200 && (r.json.code === 0 || r.json.success === true);
export const readSrc = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

export const gitInfo = (repo) => {
  try {
    const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    return { repo, sha: g('rev-parse', '--short=8', 'HEAD'), branch: g('branch', '--show-current'), subject: g('log', '-1', '--format=%s') };
  } catch { return { repo, sha: 'unknown', branch: 'unknown', subject: 'git unavailable' }; }
};

export const openDb = async () => {
  const db = await pymysql.createConnection(dbOptions());
  const q = async (s, p) => (await db.query(s, p))[0];
  return { db, q };
};

// 动态挑选干净测试数据：每次避开已消耗/被污染的数据，保证脚本可重复执行
export const makePickers = (q) => ({
  pickInvoice: async (cond = '') => (await q(`SELECT id,num,allocate_num,amount,status FROM dbp_invoice
    WHERE is_deleted=0 AND sales_type=${DATA.salesType} AND status=2 AND allocate_num=0 AND amount=0 AND num>0 AND rent_name='${DATA.rentName}'
    AND NOT EXISTS(SELECT 1 FROM dbp_invoice_relation r WHERE r.invoice_id=dbp_invoice.id AND r.is_deleted=0)
    ${cond} ORDER BY id DESC LIMIT 1`))[0] || null,
  pickNum0Invoice: async () => (await q(`SELECT id,num,allocate_num,amount,status FROM dbp_invoice
    WHERE is_deleted=0 AND sales_type=${DATA.salesType} AND status=2 AND allocate_num=0 AND amount=0 AND num=0
    AND NOT EXISTS(SELECT 1 FROM dbp_invoice_relation r WHERE r.invoice_id=dbp_invoice.id AND r.is_deleted=0)
    ORDER BY id DESC LIMIT 1`))[0] || null,
  pickDetail: async () => (await q(`SELECT id,settle_num,invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail
    WHERE is_deleted=0 AND sales_type=${DATA.salesType} AND invoiced_num=0 AND invoiced_amount=0 AND settle_num>0
    ORDER BY id DESC LIMIT 1`))[0] || null,
  // 结算0测试数据：单明细提货单 + 待结算 + 合同未提完（防 settleAudit 触发合同完结+保证金退款）
  pickSettle0Detail: async () => (await q(`SELECT d.id AS detail_id, d.contract_delivery_id AS delivery_id, d.contract_id,
      d.apply_num, d.delivery_price, c.contract_code, c.contract_num, c.delivered_num, cd.delivery_no
    FROM dbt_contract_delivery_detail d
    JOIN dbt_contract c ON c.id=d.contract_id
    JOIN dbt_contract_delivery cd ON cd.id=d.contract_delivery_id
    WHERE d.is_deleted=0 AND d.sales_type=${DATA.salesType} AND d.settle_num=0 AND d.settle_status=0 AND d.invoice_status=1
      AND cd.is_deleted=0 AND cd.delivery_status=4
      AND c.contract_num <> c.delivered_num
      AND (SELECT COUNT(*) FROM dbt_contract_delivery_detail d2 WHERE d2.contract_delivery_id=d.contract_delivery_id AND d2.is_deleted=0)=1
      AND NOT EXISTS(SELECT 1 FROM dbt_contract_delivery_detail d3 WHERE d3.contract_delivery_id=d.contract_delivery_id
        AND d3.is_deleted=0 AND d3.settle_status IN (1,2))
    ORDER BY d.id DESC LIMIT 1`))[0] || null,
  // baseDiffPrice 测试数据：订单行基差全空/0（期望归 0）或全非 0（期望原值透传）
  pickBdpContract: async (mode) => {
    const nonzeroCond = `EXISTS(SELECT 1 FROM dbt_contract_order o WHERE o.contract_id=c.id AND o.is_deleted=0 AND o.base_diff_price IS NOT NULL AND o.base_diff_price<>0)`;
    const anyZeroCond = `EXISTS(SELECT 1 FROM dbt_contract_order o2 WHERE o2.contract_id=c.id AND o2.is_deleted=0 AND (o2.base_diff_price IS NULL OR o2.base_diff_price=0))`;
    const cond = mode === 'nonzero'
      ? `${nonzeroCond} AND NOT ${anyZeroCond}`
      : `EXISTS(SELECT 1 FROM dbt_contract_order o WHERE o.contract_id=c.id AND o.is_deleted=0) AND NOT ${nonzeroCond}`;
    return (await q(`SELECT c.id, c.contract_code,
        (SELECT MIN(o.base_diff_price) FROM dbt_contract_order o WHERE o.contract_id=c.id AND o.is_deleted=0) AS min_bdp,
        (SELECT MAX(o.base_diff_price) FROM dbt_contract_order o WHERE o.contract_id=c.id AND o.is_deleted=0) AS max_bdp
      FROM dbt_contract c WHERE c.is_deleted=0 AND ${cond}
      ORDER BY c.id DESC LIMIT 1`))[0] || null;
  },
});

// 一次初始化：输出目录 / manifest / CASE_META / 日志 / DB / API / 断言 / 报告收尾
export const initRun = async ({ script, title, case_meta, group_label = '提交点验证（每个用例对应一次开发提交的改动范围）' }) => {
  const SCRIPT_SHA = crypto.createHash('sha256').update(fs.readFileSync(HERE + '/' + script)).digest('hex');
  const BACKEND = gitInfo(repoPath('backend'));
  const FRONTEND = gitInfo(repoPath('frontend'));
  const COMMIT_KEY = `${BACKEND.sha}_${FRONTEND.sha}`;
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  const BASE = `${HERE}/reports/functional/${DATE_DIR}/${COMMIT_KEY}`;
  let runSeq = HHMMSS;
  for (let i = 2; fs.existsSync(`${BASE}/${runSeq}`); i++) runSeq = `${HHMMSS}-${i}`;
  const RUN_ID = `${DATE_DIR.replace(/-/g, '')}-${runSeq}-${BACKEND.sha}-${FRONTEND.sha}`;
  const OUT = `${BASE}/${runSeq}`;
  fs.mkdirSync(OUT, { recursive: true });

  const manifest = {
    run_id: RUN_ID, date: DATE_DIR, commits: { backend: BACKEND, frontend: FRONTEND },
    started_at: new Date().toISOString(), script, script_sha256: SCRIPT_SHA,
    env: { profile: PROFILE, api: API, db: dbLabel(), log_server: logs().host ? `${logs().host}:${logs().port}` : '未启用', repos: repos().map(r => `${r.name}=${r.path}`) }, cases: [], created_ids: {},
    groups: [{ key: 'commit_points', label: group_label, ids: case_meta.map(x => x.id) }],
    case_meta,
  };
  const lines = [];
  const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
  log('# ===== ' + title + ' =====');
  log('# run_id: ' + RUN_ID);
  log('# backend: ' + BACKEND.sha + ' (' + BACKEND.branch + ') ' + BACKEND.subject);
  log('# frontend: ' + FRONTEND.sha + ' (' + FRONTEND.branch + ') ' + FRONTEND.subject);
  log('# script sha256: ' + SCRIPT_SHA);

  const { db, q } = await openDb();
  const tok = cfgToken();
  const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
  const call = async (method, path, body) => {
    const opt = { method, headers: H };
    if (body !== undefined) opt.body = JSON.stringify(body);
    const r = await fetch(API + path, opt);
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
    return { http: r.status, json: j };
  };

  const ONLY = (process.argv[2] || '').startsWith('--only=') ? process.argv[2].slice(7) : '';
  let PASS = 0, FAIL = 0, BLOCKED = 0, curCase = null;
  const beginCase = (id, name, basis) => {
    curCase = { case_id: id, name, basis, verdict: 'PASS', assertions: [], created_ids: [] };
    manifest.cases.push(curCase);
    log(''); log(`===== [${id}] ${name} (${basis}) =====`);
  };
  const track = (k, v) => { if (curCase && v != null) curCase.created_ids.push({ kind: k, id: v }) };
  const assert = (name, pass, expected, actual, opt = {}) => {
    // blocked：前置/样本未就绪，不计 PASS/FAIL、不进通过率分母；用例判定转 BLOCKED（后续硬失败仍可升为 FAIL）
    if (opt.blocked) {
      BLOCKED++;
      curCase.assertions.push({ name, pass: false, expected, actual, defect_ref: opt.defect || '', status: 'BLOCKED' });
      if (curCase.verdict === 'PASS') curCase.verdict = 'BLOCKED';
      log(`  BLOCKED ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
      return;
    }
    if (pass) PASS++; else FAIL++;
    curCase.assertions.push({ name, pass, expected, actual, defect_ref: opt.defect || '' });
    if (!pass && !opt.defect) curCase.verdict = 'FAIL';
    if (!pass && opt.defect) curCase.verdict = curCase.verdict === 'FAIL' ? 'FAIL' : 'DEFECT';
    log(`  ${pass ? 'PASS' : (opt.defect ? 'FAIL[问题登记]' : 'FAIL')} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}${opt.defect ? ' | ' + opt.defect : ''}`);
  };
  const saveResp = (n, r) => fs.writeFileSync(`${OUT}/${n}`, JSON.stringify(r, null, 2));

  const R = {
    RUN_ID, OUT, COMMIT_KEY, manifest, log, saveResp, beginCase, track, assert,
    q, db, call,
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    del: (p) => call('DELETE', p),
    num, msg, ok, approx2, readSrc,
    want: (id) => !ONLY || ONLY === id,
    only: ONLY,
    stats: () => ({ PASS, FAIL, BLOCKED }),
    ...makePickers(q),
  };
  // run(fn)：try/catch/finally + manifest 汇总 + 报告渲染 + db 收尾，用例脚本零模板代码
  R.run = async (fn) => {
    try { await fn(R); } catch (e) {
      log('EXCEPTION: ' + (e && e.stack || e));
      if (curCase) { curCase.verdict = 'FAIL'; curCase.assertions.push({ name: '脚本异常中断', pass: false, expected: '无异常', actual: String(e && e.message || e).slice(0, 300), defect_ref: '' }); FAIL++; }
    } finally {
      manifest.finished_at = new Date().toISOString();
      const hardFailCases = manifest.cases.filter(c => c.verdict === 'FAIL').length;
      const blockedCases = manifest.cases.filter(c => c.verdict === 'BLOCKED').length;
      const defectCases = manifest.cases.filter(c => c.verdict === 'DEFECT').length;
      manifest.summary = {
        pass: PASS, fail: FAIL, blocked: BLOCKED, cases: manifest.cases.length,
        hard_fail_cases: hardFailCases, blocked_cases: blockedCases,
        verdict: hardFailCases > 0 ? 'FAIL' : (blockedCases > 0 ? 'BLOCKED' : (defectCases > 0 ? 'PASS*' : 'PASS')),
      };
      fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
      // 用例回流注册表：每轮用例定义+执行结果沉淀到 cases/st-case-registry.json，跨轮可发现/可重跑
      try {
        const reg = await import('./st_case_registry.mjs');
        const n = reg.upsertManifest(manifest, OUT);
        log(`用例回流: 登记 ${n.registered} 条 / 本次执行 ${n.executed} 条 → cases/st-case-registry.json（重跑：bash tools/ft ${script} --only=<case_id>）`);
      } catch (e) { log('用例回流失败(不影响判定): ' + String(e.message).slice(0, 160)); }
      log('');
      log(`===== 汇总: PASS ${PASS} / FAIL ${FAIL} / BLOCKED ${BLOCKED} / 用例 ${manifest.cases.length} =====`);
      log('证据目录: ' + OUT);
      try {
        const { renderReport, buildDailyIndex } = await import('./../regression/report_html.mjs');
        try {
          const { enrichManifest } = await import('./../report/enrich_manifest.mjs');
          await enrichManifest(`${OUT}/manifest.json`);
        } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
        const rp = renderReport({ manifestPath: `${OUT}/manifest.json`, suitePath: null, outPath: `${OUT}/功能测试报告.html`, uiDir: `${OUT}/ui` });
        await buildDailyIndex(OUT);
        log('可视化报告: ' + rp);
      } catch (e) { log('报告渲染失败: ' + e.message); }
      await db.end();
    }
  };
  return R;
};
