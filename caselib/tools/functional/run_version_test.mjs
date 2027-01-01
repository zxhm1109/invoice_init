// ============================================================================
// ★版本测试统一入口 · 一条命令跑完 UT + ST + 核心回归（串行，禁并行）
// 流程：UT 方法级单测(node:test) → ST 提交功能测试(API/UI/静态) → 核心回归
// 用法：bash tools/ft tools/functional/run_version_test.mjs [options]
//   --st=<脚本路径>         ST 层功能测试脚本（相对 caselib，默认最新提交脚本）
//   --skip-regression      跳过核心回归（仅调试 ST 时用；正式版本测试禁止跳过）
//   --ut-only / --st-only / --regression-only   只跑某一层
//   --no-env-check         跳前置环境体检（默认开启，FAIL 即中止） / --force 体检 FAIL 也继续
// 证据：reports/version/<project>/<日期>/<后端sha_前端sha>/<HHmmss>/
//        ut/（TAP + summary） st/<timestamp>/（st 脚本自带证据） regression/<timestamp>/
//        版本测试总报告.html + version-summary.json（旧路径 <日期>/... 仍由历史索引兼容读取）
// 串行红线：三层严格串行（共享提货单数据池/状态机，并行互踩 pitfalls #91）
// 项目红线：执行前做项目指纹自检（config/projects.json），不符即 exit(3)
// ============================================================================
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { gitInfo } from './ftlib.mjs';
import { saveLayerAssets } from '../report/layer_assets.mjs';
import { HERE as CONFIG_HERE, repoPath, profileName, layers, layerOn, cfg, project } from '../lib/config.mjs';
import { assertProjectGuard } from '../lib/project_guard.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const argv = process.argv.slice(2);
const arg = (k, d) => { const p = argv.find(x => x.startsWith(k + '=')); return p ? p.slice(k.length + 1) : d; };
const has = (k) => argv.includes(k);

// 项目指纹自检（fail-closed）：防相近项目串台，必须在任何测试动作前完成
assertProjectGuard();

// 档位前置：只测 YCT（无前后端仓库）或三层全关时，版本测试无从谈起——直接说清楚，别抛栈
{
  const L = layers();
  const explicitLayer = has('--ut-only') || has('--st-only') || has('--regression-only');
  if (!L.ut && !L.st && !L.regression && !explicitLayer) {
    console.error(`档位 "${profileName()}" 关闭了 UT/ST/回归三层（layers=${JSON.stringify(L)}），无可执行测试。改用 --profile=<档位> 或 --ut-only 显式指定层。`);
    process.exit(2);
  }
  const r = cfg().repos || {};
  if (!r.backend || !r.frontend) {
    console.error(`档位 "${profileName()}" 未配置 backend/frontend 仓库，版本测试依赖前后端提交指纹，无法执行。用 bash tools/ft tools/qa.mjs config / config check 核对档位。`);
    process.exit(2);
  }
}

const BACKEND = gitInfo(repoPath('backend'));
const FRONTEND = gitInfo(repoPath('frontend'));
const now = new Date();
const p2 = n => String(n).padStart(2, '0');
const DATE = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const TS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const OUT = `${HERE}/reports/version/${project()}/${DATE}/${BACKEND.sha}_${FRONTEND.sha}/${TS}`;
const RUN_ID = `${DATE.replace(/-/g, '')}-${TS}-${BACKEND.sha}-${FRONTEND.sha}`;
fs.mkdirSync(`${OUT}/ut`, { recursive: true });

// 默认 ST 脚本：优先取「头部注释点名当前后端 HEAD 短 sha」的 run_commit_*.mjs（= 覆盖本次提交改动），
// 没有命中再退回最近修改的那个（10 个脚本 mtime 常被批量 touch 抹平，不能只按 mtime 选）
const pickST = () => {
  const explicit = arg('--st', '');
  if (explicit) return explicit;
  const dir = `${HERE}/tools/functional`;
  const files = fs.readdirSync(dir).filter(f => /^run_commit_.*\.mjs$/.test(f));
  const headHit = files.find(f => {
    try {
      const head = fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n').slice(0, 20).join('\n');
      return BACKEND.sha && head.includes(BACKEND.sha);
    } catch { return false; }
  });
  if (headHit) return 'tools/functional/' + headHit;
  files.sort((a, b) => fs.statSync(`${dir}/${b}`).mtimeMs - fs.statSync(`${dir}/${a}`).mtimeMs);
  return files.length ? 'tools/functional/' + files[0] : '';
};
const ST_SCRIPT = pickST();
// 层开关：显式参数优先，其次取当前配置档 layers.*（换人/换系统时用配置关掉不适用的层）
const UT_REQ = !has('--st-only') && !has('--regression-only');
const ST_REQ = !has('--ut-only') && !has('--regression-only');
const REG_REQ = !has('--ut-only') && !has('--st-only') && !has('--skip-regression') && !has('--regression-only');
const runUT = UT_REQ && (layerOn('ut') || has('--ut-only'));
const runST = ST_REQ && (layerOn('st') || has('--st-only'));
const runReg = REG_REQ && (layerOn('regression') || has('--regression-only'));
if (!runUT && !runST && !runReg) {
  console.error(`档位 "${profileName()}" 关闭了全部执行层（layers=${JSON.stringify(layers())}），无测试可跑。改用 --profile=<档位> 或 --ut-only 显式指定。`);
  process.exit(2);
}

const logLines = [];
const log = (m) => { const s = String(m); console.log(s); logLines.push(s); fs.writeFileSync(`${OUT}/version-exec.log`, logLines.join('\n')); };
log('# ===== 版本测试统一入口（UT + ST + 核心回归，串行）=====');
log('# profile: ' + profileName() + '（' + (cfg().name || '') + '）');
log('# run_id: ' + RUN_ID);
log('# backend: ' + BACKEND.sha + ' (' + BACKEND.branch + ')');
log('# frontend: ' + FRONTEND.sha + ' (' + FRONTEND.branch + ')');
log('# ST 脚本: ' + (ST_SCRIPT || '无'));
log('# 执行层: UT=' + runUT + ' ST=' + runST + ' REGRESSION=' + runReg);

// ---------- 前置环境体检（脚本化，替代手工 curl/mysql/token 检查）----------
// （函数定义在后，实际执行见下方 runNode 之后）

const runNode = (script, args = [], env = {}) => {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: HERE, encoding: 'utf8', timeout: 15 * 60 * 1000,
    // 档位透传给子进程（子脚本统一经 CASELIB_PROFILE 读取同一份配置）
    env: { ...process.env, MSYS_NO_PATHCONV: '1', CASELIB_PROFILE: profileName(), ...env },
    maxBuffer: 20 * 1024 * 1024,
  });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || ''), error: r.error };
};

// ---------- 前置体检执行：任一 FAIL 直接中止（避免拿过期 token / 断库白跑三层）----------
let envResult = null;
if (!has('--no-env-check')) {
  const r = runNode('tools/functional/env_check.mjs');
  const lines = r.out.split('\n');
  const summaryLine = (lines.find(l => /总体:/.test(l)) || '').trim();
  const fails = lines.filter(l => /^FAIL/.test(l.trim())).map(l => l.trim());
  const poolLine = (lines.find(l => /db\.delivery_pool/.test(l)) || '').trim();
  envResult = {
    status: /FAIL/.test(summaryLine) ? 'fail' : /WARN/.test(summaryLine) ? 'warn' : 'ok', summary: summaryLine, fails,
    pool: poolLine, pool_low: /^(WARN|FAIL)/.test(poolLine),
  };
  log('环境体检: ' + summaryLine);
  fails.forEach(f => log('  ' + f));
  if (envResult.status === 'fail' && !has('--force')) {
    log('# 环境体检存在 FAIL，中止执行（排查后重跑；确认可继续加 --force）');
    process.exit(1);
  }
}

// ---------- 提货单池不足时自动补数（ERP 造数流程内置：建销售合同→生效→提货单→同步 CTRM）----------
if (envResult && envResult.pool_low && !has('--no-seed') && layerOn('erp')) {
  log('# ' + envResult.pool);
  log('# 提货单池不足，自动执行 ERP 造数（qa.mjs seed --mode=auto，失败不阻断，回归 A 链会按实际池子 SKIP）');
  const r = runNode('tools/erp/seed_delivery_pool.mjs', ['--mode=auto']);
  let seedRes = null;
  try { const i = r.out.lastIndexOf('{\n  "ok"'); seedRes = JSON.parse(r.out.slice(i)); } catch { /* 解析失败不阻断 */ }
  log('# 造数结果: ' + (seedRes
    ? `${seedRes.ok ? 'PASS' : 'FAIL'}，池 ${seedRes.pool.before} → ${seedRes.pool.after}（合同 ${seedRes.created.contracts} 张，其中待审核 ${seedRes.created.pending}；CTRM 入池 ${seedRes.created.ctrm} 张）`
    : '结果解析失败（原始输出见 exec.log）'));
  envResult.seed = seedRes ? { ok: seedRes.ok, pool: seedRes.pool, created: seedRes.created, out: seedRes.out } : null;
  envResult.pool_low = !(seedRes && seedRes.pool.after >= Number(cfg().data?.deliveryPoolMin || 3));
}

// ---------- 提交盘点（脚本化：fetch + 今日提交 + 未测比对；模型不再逐条跑 git）----------
let commitScan = null;
{
  const r = runNode(`${HERE}/tools/functional/scan_commits.mjs`, [`--json=${OUT}/commit-scan.json`]);
  if (r.status === 0) {
    try { commitScan = JSON.parse(fs.readFileSync(`${OUT}/commit-scan.json`, 'utf8')); } catch { /* 解析失败不阻断 */ }
    const un = (k) => commitScan?.untested?.[k]?.length ?? 0;
    log('# 提交盘点: ' + (commitScan
      ? `${Object.keys(commitScan.untested || {}).map(k => `${k} 未测 ${un(k)}`).join(' / ')}（区间 ${commitScan.since}）`
      : '结果解析失败'));
  } else {
    log('# 提交盘点失败(不阻断): ' + (r.out || '').slice(-200));
  }
}

// ---------- UT 层：node --test，解析 TAP ----------
const parseTAP = (tap) => {
  const cases = [];
  const re = /^(ok|not ok)\s+\d+\s*-\s*(.+)$/gm;
  let m;
  while ((m = re.exec(tap))) cases.push({ name: m[2].replace(/\s*\(.*\)$/, '').trim(), pass: m[1] === 'ok' });
  const pm = tap.match(/^# pass\s+(\d+)/m), fm = tap.match(/^# fail\s+(\d+)/m);
  return { cases, pass: pm ? +pm[1] : cases.filter(c => c.pass).length, fail: fm ? +fm[1] : cases.filter(c => !c.pass).length };
};
const utResult = { ran: false, pass: 0, fail: 0, cases: [] };
if (runUT) {
  log(''); log('===== [1/3] UT 层：node --test 方法级单测 =====');
  const r2 = spawnSync(process.execPath, ['--test', '--test-timeout=30000', 'tools/ut/method_ut.mjs'], {
    cwd: HERE, encoding: 'utf8', timeout: 10 * 60 * 1000,
    env: { ...process.env, MSYS_NO_PATHCONV: '1', CASELIB_PROFILE: profileName() }, maxBuffer: 20 * 1024 * 1024,
  });
  const tap = (r2.stdout || '') + (r2.stderr || '');
  fs.writeFileSync(`${OUT}/ut/method-ut.tap`, tap);
  Object.assign(utResult, { ran: true, ...parseTAP(tap), exit: r2.status });
  log(utResult.cases.map(c => `  ${c.pass ? 'PASS' : 'FAIL'} ${c.name}`).join('\n'));
  log(`  UT 汇总: ${utResult.pass} PASS / ${utResult.fail} FAIL（exit=${r2.status}）`);
  fs.writeFileSync(`${OUT}/ut/summary.json`, JSON.stringify(utResult, null, 2));
  // UT 资产保存（脚本快照 + 用例清单 + 证据 SHA256 + 报告入口）
  try {
    utResult.assets = saveLayerAssets({
      OUT, HERE, layer: 'ut', scriptRel: 'tools/ut/method_ut.mjs',
      cases: utResult.cases, reportRel: 'ut/method-ut.tap', run_id: RUN_ID,
    });
    log('  UT 资产已保存: ' + utResult.assets.manifest + '（用例 ' + utResult.assets.case_count + ' · 证据 ' + utResult.assets.evidence_count + '）');
  } catch (e) { log('  UT 资产保存失败: ' + e.message); }
}

// ---------- ST 层：spawn 功能测试脚本，读其 manifest ----------
const findNewestDir = (base) => {
  if (!fs.existsSync(base)) return null;
  const dirs = fs.readdirSync(base).filter(d => fs.statSync(`${base}/${d}`).isDirectory());
  dirs.sort((a, b) => fs.statSync(`${base}/${b}`).mtimeMs - fs.statSync(`${base}/${a}`).mtimeMs);
  return dirs.length ? `${base}/${dirs[0]}` : null;
};
const stResult = { ran: false, pass: 0, fail: 0, defect: 0, evidence: '', report: '', assets: null };
if (runST && ST_SCRIPT) {
  log(''); log('===== [2/3] ST 层：' + ST_SCRIPT + ' =====');
  const before = findNewestDir(`${HERE}/reports/functional`);
  const t0 = Date.now();
  const r = runNode(ST_SCRIPT);
  log(r.out.split('\n').filter(l => /汇总:|证据目录:|FAIL|EXCEPTION/.test(l)).slice(-20).join('\n'));
  const after = findNewestDir(`${HERE}/reports/functional/${DATE}/${BACKEND.sha}_${FRONTEND.sha}`);
  if (after && (before !== after || Date.now() - t0 < 60000)) {
    stResult.evidence = path.relative(HERE, after).replace(/\\/g, '/');
    try {
      const man = JSON.parse(fs.readFileSync(`${after}/manifest.json`, 'utf8'));
      const layerMap = Object.fromEntries((man.case_meta || []).map(c => [c.id, c.layer || 'API']));
      Object.assign(stResult, { ran: true, pass: man.summary?.pass || 0, fail: man.summary?.fail || 0,
        hard_fail: (man.cases || []).filter(c => c.verdict === 'FAIL').length,
        defect: (man.cases || []).filter(c => c.verdict === 'DEFECT').length,
        assert_text: `${man.summary?.pass || 0}/${(man.summary?.pass || 0) + (man.summary?.fail || 0)} 断言 · ${man.cases?.length || 0} 用例`,
        cases: (man.cases || []).map(c => ({ id: c.case_id, name: c.name || '', layer: layerMap[c.case_id] || c.layer || 'API', verdict: c.verdict || '', assertions: c.assertions || [] })),
        report: 'st/功能测试报告.html' });
      fs.cpSync(after, `${OUT}/st`, { recursive: true });
      // ST 资产保存（脚本快照 + 用例清单 + 证据 SHA256 + 报告入口）
      stResult.assets = saveLayerAssets({
        OUT, HERE, layer: 'st', scriptRel: ST_SCRIPT,
        cases: man.cases || [], reportRel: 'st/功能测试报告.html', run_id: RUN_ID,
      });
      log('  ST 资产已保存: ' + stResult.assets.manifest + '（用例 ' + stResult.assets.case_count + ' · 证据 ' + stResult.assets.evidence_count + '）');
    } catch (e) { log('  ST manifest / 资产读取失败: ' + e.message); }
  } else { log('  ST 未产生新证据目录（可能脚本异常）'); }
  log(`  ST 退出码=${r.status}`);
}

// ---------- 回归层：核心回归，串行 ----------
const regResult = { ran: false, pass: 0, fail: 0, skip: 0, defect: 0, evidence: '', report: '' };
if (runReg) {
  log(''); log('===== [3/3] 核心回归（串行，禁并行）=====');
  const t0 = Date.now();
  const r = runNode('tools/regression/run_core_regression.mjs', ['--trigger', 'commit']);
  log(r.out.split('\n').filter(l => /汇总:|证据目录:|FAIL|SKIP|EXCEPTION/.test(l)).slice(-20).join('\n'));
  const after = findNewestDir(`${HERE}/reports/regression/${DATE}/${BACKEND.sha}_${FRONTEND.sha}`);
  if (after) {
    regResult.evidence = path.relative(HERE, after).replace(/\\/g, '/');
    try {
      const man = JSON.parse(fs.readFileSync(`${after}/manifest.json`, 'utf8'));
      Object.assign(regResult, { ran: true, pass: man.summary?.pass || 0, fail: man.summary?.fail || 0,
        hard_fail: (man.cases || []).filter(c => c.verdict === 'FAIL').length,
        skip: man.summary?.skip || 0, defect: (man.cases || []).filter(c => c.verdict === 'DEFECT').length,
        assert_text: `${man.summary?.pass || 0}/${(man.summary?.pass || 0) + (man.summary?.fail || 0)} 断言 · ${man.cases?.length || 0} 用例`,
        cases: (man.cases || []).map(c => ({ id: c.case_id, name: c.name || '', layer: /^UI-|^A6$|^B4$/.test(c.case_id) ? 'UI' : 'API', verdict: c.verdict || '', assertions: c.assertions || [] })),
        report: 'regression/核心回归报告.html' });
      fs.cpSync(after, `${OUT}/regression`, { recursive: true });
    } catch (e) { log('  回归 manifest 读取失败: ' + e.message); }
  }
  log(`  回归退出码=${r.status}`);
}

// 统一用例资产库：YAML(API/UI/E2E) + ST 脚本用例，写进总报告说明
let stReuseCount = 0, assetSummary = null, featureSummary = null;
try {
  const reg = JSON.parse(fs.readFileSync(`${HERE}/cases/st-case-registry.json`, 'utf8'));
  stReuseCount = Object.keys(reg.cases || {}).length;
} catch { /* 注册表未建则跳过 */ }
try {
  const a = JSON.parse(fs.readFileSync(`${HERE}/cases/case-assets.json`, 'utf8'));
  assetSummary = a.summary;
  log(`统一用例资产库：${a.summary.total} 条（YAML ${a.summary.yaml} / ST ${a.summary.st}），分层 ${JSON.stringify(a.summary.by_layer)}，关联 ${a.summary.linked_pairs} 对`);
} catch { /* 资产库未建则跳过 */ }
// 功能用例库：按业务功能复用，两版本逐断言对比
try {
  const { build: buildFeatures } = await import('./feature_cases.mjs');
  const f = buildFeatures();
  featureSummary = f.summary;
  log(`功能用例库：${f.summary.features} 个功能 / ${f.summary.total_bound} 条绑定用例 / ${f.summary.with_history} 个有历史版本 / 按系统 ${JSON.stringify(f.summary.by_system)}`);
} catch (e) { log('  功能用例库构建失败: ' + e.message); }
if (stReuseCount) log(`ST 可复用用例 ${stReuseCount} 条：bash tools/ft tools/functional/case_assets.mjs match <关键词> 定位 → 复用命令重跑`);

// ---------- 逐用例证据门禁：每条用例必须有「测试单号 + 截图」，缺一判 UNVERIFIED ----------
let evidenceReport = null;
try {
  const { enrichManifest } = await import('../report/enrich_manifest.mjs');
  for (const l of ['st', 'regression']) {
    const mf = `${OUT}/${l}/manifest.json`;
    if (fs.existsSync(mf)) await enrichManifest(mf);
  }
  const { runGate } = await import('../report/evidence_gate.mjs');
  evidenceReport = await runGate({ runDir: OUT, seal: true, check: true, runId: RUN_ID });
  log(`证据门禁: ${evidenceReport.verdict} · 已核验 ${evidenceReport.verified}/${evidenceReport.executed} 条已执行用例 · 未核验 ${evidenceReport.unverified} · 未执行 ${evidenceReport.not_executed}`);
} catch (e) { log('证据门禁异常: ' + e.message); }

// ---------- 汇总 + 总报告 ----------
// 硬失败 = 用例 verdict=FAIL（summary.fail 含已知缺陷 DEFECT，不能直接用）
const hardFail = utResult.fail > 0 || (stResult.ran && stResult.hard_fail > 0) || (regResult.ran && regResult.hard_fail > 0);
const hasDefect = utResult.fail > 0 || stResult.defect > 0 || regResult.defect > 0;
const summary = {
  run_id: RUN_ID,
  profile: profileName(),
  profile_name: cfg().name || '',
  tester: cfg().tester || '',
  systems: Object.fromEntries(Object.entries(cfg().systems || {}).map(([k, v]) => [k, { enabled: !!v.enabled, web: v.web || '', api: v.api || '' }])),
  date: DATE, started_at: new Date(new Date().getTime() - 0).toISOString(), finished_at: new Date().toISOString(),
  commits: { backend: BACKEND, frontend: FRONTEND },
  commit_scan: commitScan ? {
    since: commitScan.since, archives_scanned: commitScan.archives_scanned,
    untested_backend: commitScan.untested?.backend?.length ?? 0, untested_frontend: commitScan.untested?.frontend?.length ?? 0,
    untested: commitScan.untested, evidence: 'commit-scan.json',
  } : null,
  env: envResult,
  verdict: hardFail ? 'FAIL'
    : (evidenceReport && evidenceReport.unverified > 0 ? 'UNVERIFIED'
      : (evidenceReport && evidenceReport.not_executed > 0 ? 'INCOMPLETE'
        : (hasDefect ? 'PASS*' : 'PASS'))),
  evidence_gate: evidenceReport ? {
    verdict: evidenceReport.verdict, total: evidenceReport.total, executed: evidenceReport.executed,
    verified: evidenceReport.verified, unverified: evidenceReport.unverified, not_executed: evidenceReport.not_executed,
    report: 'evidence-report.json',
  } : null,
  layers: {
    ut: { ...utResult, assert_text: `${utResult.pass}/${utResult.pass + utResult.fail} 用例（node:test TAP）`, evidence: 'ut/method-ut.tap' },
    st: stResult,
    regression: regResult,
  },
  notes: [
    '★前置环境体检已脚本化（env_check.mjs）：token 余期/API/DB/提货单池/UI 登录态/Chrome/ERP 一次判定，任一 FAIL 直接中止。' + (envResult ? `本次体检 ${envResult.status.toUpperCase()}${envResult.warn_note || ''}。` : ''),
    '★ERP 造数已脚本化（qa.mjs seed = tools/erp/seed_delivery_pool.mjs）：销售合同 → 生效(contractStatusNextStep) → 提货单×N(addDeliveryOrderBySystem) → 同步 CTRM(deliveryOrderNextStep syncToCtrm)，商品取自 CTRM 提货明细最高频商品并在 ERP 按同名同 id 校验（采销必须同商品）；提货单池不足时前置自动补数。',
    '★提交盘点已脚本化：执行前自动跑 scan_commits.mjs（fetch 双仓库 + 今日提交 + 比对已测归档），结果存 commit-scan.json；模型不再逐条跑 git fetch/log/diff。' + (commitScan ? `本次区间 ${commitScan.since}，未测 ${Object.keys(commitScan.untested || {}).map(k => `${k} ${commitScan.untested[k].length}`).join(' / ')} 条。` : ''),
    'UT 层：node:test 原生 runner 跑方法级单测（单改动方法 HTTP facade 触发 + DB/源码断言），与 ST 的业务流程级测试粒度不同。',
    'ST 层：' + (ST_SCRIPT || '无脚本') + '，含 API/UI/静态三层，报告见明细。',
    '核心回归：与 ST 严格串行（共享提货单数据池，并行互踩 pitfalls #91）。',
    '三层证据已归档到本目录 ut/ st/ regression/，总报告为单文件可离线打开。',
    '★逐用例证据门禁（evidence-report.json + evidence/<用例ID>.json|png）：每条用例必须绑定「DB 真源回填的测试单号」与「截图」，UI 用例只认真实浏览器截图，API/UT 用例由真实断言与测试单号渲染证据页截图；缺单号或缺截图判 UNVERIFIED（不计通过），SKIP/BLOCKED 判 NOT_EXECUTED 并计入流程完整度。',
    '★资产保存：UT 与 ST 各自生成 asset-manifest.json（脚本源码快照+SHA256、用例清单、逐文件证据 SHA256、报告入口），归档在 ut/ 与 st/ 下，可离线追溯。',
    '★统一用例资产库 cases/case-assets.json：YAML 库 API/UI/E2E + ST 脚本用例合并，按接口路径/源码 token 双向关联' + (assetSummary ? '（' + assetSummary.total + ' 条，关联 ' + assetSummary.linked_pairs + ' 对）' : '') + '。检索 bash tools/ft tools/functional/case_assets.mjs match <关键词>；show <id> 看复用命令与关联。',
    '★ST 用例回流：每轮 ST 定义与执行结果自动写入 cases/st-case-registry.json（复合键=脚本#用例ID 防串台）。API 用例重跑 python tools/run.py --id=<id>；UI/E2E 用 playwright headless runner；ST 脚本用例 bash tools/ft <script> --only=<case_id>。ST 可复用 ' + stReuseCount + ' 条。',
    '★功能用例库 cases/feature-cases.json：按系统+业务功能（FC-<系统>-<域>-<序号> 稳定编号 + 中文功能名，如 FC-CTRM-CT-01 采购一口价合同新增 / FC-YCT-PY-01 银行流水上传与bankCode）绑定用例/脚本，不再按脚本文件找用例。' + (featureSummary ? '当前 ' + featureSummary.features + ' 个功能 / ' + featureSummary.total_bound + ' 条绑定 / ' + featureSummary.with_history + ' 个有历史版本 / 按系统 ' + JSON.stringify(featureSummary.by_system) + '。' : '') + '复用：bash tools/ft tools/functional/feature_cases.mjs match <功能名> → run <FC-ID> 输出命令；版本对比：diff <FC-ID> <shaA> <shaB> 逐断言判定是否符合需求。',
  ],
};
fs.writeFileSync(`${OUT}/version-summary.json`, JSON.stringify(summary, null, 2));
const { renderVersionSummary } = await import('../report/version_summary.mjs');
const reportPath = renderVersionSummary(summary, `${OUT}/版本测试总报告.html`);
log(''); log(`===== 版本测试汇总 =====`);
log(`判定: ${summary.verdict}`);
log(`UT ${utResult.pass}/${utResult.pass + utResult.fail} · ST ${stResult.pass}/${stResult.pass + stResult.fail} · 回归 ${regResult.pass}/${regResult.pass + regResult.fail}`);
log('证据目录: ' + OUT);
log('总报告: ' + reportPath);

// ---------- 收尾：刷新历史索引（跨轮基线偏移，脚本化，替模型翻目录比对）----------
{
  const r = runNode(`${HERE}/tools/functional/history_index.mjs`, ['--n=3']);
  if (r.status === 0) {
    const lines = r.out.split('\n').filter(l => /^\s*偏移 PASS|缺 HTML 报告的运行目录/.test(l));
    if (lines.length) log('历史索引: ' + lines.map(l => l.trim()).join(' | '));
    log('历史索引明细: bash tools/ft tools/qa.mjs history');
  }
}
