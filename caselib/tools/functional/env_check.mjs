// ============================================================================
// 环境体检（脚本化，替代模型手工 curl / mysql / 看文件）
//   一次输出：当前配置档、仓库状态、API token 有效期、API 连通性、DB 连通性+关键表、
//             UI 登录态、Chrome 可用性、ERP 测试环境、SSH 凭据、A 链提货单池可跑性
//   所有地址/账号/仓库/密码来自 config/caselib.config.json（按 profile 取），脚本内无硬编码。
// 用法：bash tools/ft tools/functional/env_check.mjs [--json] [--no-api] [--no-db] [--profile=<名字>]
// 证据：reports/env/<日期>/env-<HHmmss>.json
// 退出码：0=全部 ok；1=有 fail（阻塞执行）；2=仅 warn（可执行但有风险）
// ============================================================================
import fs from 'fs';
import path from 'path';
import {
  HERE as CONFIG_HERE, apiBase, profileName, cfg, mainRepos, repos, db, dbLabel, token, tokenFile,
  systemEnabled, system, chromePath, uiStatePath, logs, logsAuthPath, layers, validate, data, erpApiBase, erpApprovalWeb, erpApprovalApiBase,
} from '../lib/config.mjs';
import { openDb } from './ftlib.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const ARG = process.argv.slice(2);
const has = (f) => ARG.includes(f);
const OUT_DIR = `${HERE}/reports/env/${new Date().toISOString().slice(0, 10)}`;
const checks = [];
const add = (name, status, detail, extra = {}) => checks.push({ name, status, detail, ...extra });

// ---------- 0. 配置档位 ----------
{
  const p = cfg();
  const probs = validate();
  const fails = probs.filter(x => x.level === 'fail');
  add('config.profile', fails.length ? 'fail' : probs.length ? 'warn' : 'ok',
    `档位 ${profileName()}（${p.name || '-'}，测试人 ${p.tester || '-'}）；系统 ${Object.entries(p.systems || {}).filter(([, v]) => v.enabled).map(([k]) => k).join('+') || '无'}；层 ${Object.entries(layers()).filter(([, v]) => v).map(([k]) => k).join('/')}` +
    (probs.length ? `；配置问题：${probs.map(x => x.key + '=' + x.msg).join(' | ')}` : ''),
    { profile: profileName(), problems: probs });
}

// ---------- 1. 仓库（前后端主仓库 + 可选镜像；校验 remote 与配置指向同一仓库）----------
for (const r of mainRepos()) {
  try {
    const { execFileSync } = await import('child_process');
    const g = (...a) => execFileSync('git', ['-C', r.path, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const sha = g('rev-parse', '--short=8', 'HEAD');
    const branch = g('branch', '--show-current');
    const dirty = g('status', '--porcelain').split('\n').filter(Boolean).length;
    let ahead = '';
    try {
      // 用完全限定 ref，避免本地分支与 tag/remote-tracking 同名导致 ambiguous argument
      g('rev-parse', '--verify', `refs/remotes/origin/${branch}`);
      ahead = g('rev-list', '--left-right', '--count', `refs/remotes/origin/${branch}...HEAD`);
    } catch { /* 无 upstream */ }
    const [behind, aheadN] = (ahead || '0\t0').split(/\s+/).map(Number);
    let remoteUrl = '';
    try { remoteUrl = g('remote', 'get-url', 'origin'); } catch { /* 无 origin */ }
    const remoteMismatch = !!(r.remote && remoteUrl && remoteUrl !== r.remote);
    add(`git.${r.name}`, dirty || remoteMismatch ? 'warn' : 'ok',
      `${sha} (${branch}) 未提交${dirty}项${ahead ? `，落后远端${behind}/领先${aheadN}` : ''}${remoteUrl ? ` · origin=${remoteUrl}` : ' · 无 origin'}${remoteMismatch ? `（与配置 remote 不一致：配置 ${r.remote}）` : ''}`,
      { sha, branch, dirty, path: r.path, remote: remoteUrl || '', remote_expected: r.remote || '', remote_mismatch: remoteMismatch });
  } catch (e) {
    add(`git.${r.name}`, 'fail', `git 不可用或路径不存在：${r.path}（${e.message.slice(0, 60)}）`);
  }
}
for (const r of repos().filter(x => x.optional)) {
  add(`git.${r.name}`, fs.existsSync(r.path) ? 'ok' : 'warn', r.path, { path: r.path });
}

// ---------- 2. API token ----------
let tok = '';
if (systemEnabled('CTRM')) {
  try {
    tok = token();
    if (!tok) throw new Error(`token 为空（${tokenFile()}）`);
    const payload = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8'));
    const leftH = (payload.exp * 1000 - Date.now()) / 3600000;
    const status = leftH <= 0 ? 'fail' : leftH < 24 ? 'warn' : 'ok';
    add('api.token', status, `账号 ${payload.account || '?'}，${leftH > 0 ? `剩余 ${leftH.toFixed(1)} 小时` : `已过期 ${(-leftH).toFixed(1)} 小时`}（exp=${new Date(payload.exp * 1000).toISOString().slice(0, 16)}）`,
      { account: payload.account, exp: payload.exp, left_hours: Number(leftH.toFixed(2)), source: tokenFile() });
  } catch (e) {
    add('api.token', 'fail', `token 读取/解析失败：${e.message.slice(0, 100)}`);
  }
} else {
  add('api.token', 'warn', '当前档位未启用 CTRM，跳过');
}

// ---------- 3. API 连通性（轻量只读接口） ----------
if (!has('--no-api') && tok) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${apiBase()}/huanghe/contract/query`, {
      method: 'POST', headers: { token: tok, 'Content-Type': 'application/json;charset=utf-8' },
      body: JSON.stringify({ condition: {}, pageNo: 1, pageSize: 1 }), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json();
    const n = Array.isArray(j.data) ? j.data.length : (j.data?.records?.length ?? 0);
    add('api.ping', r.status === 200 && j.code === 0 ? 'ok' : 'fail',
      `${apiBase()} contract/query HTTP ${r.status} code=${j.code} 返回 ${n} 行，${Date.now() - t0}ms`);
  } catch (e) {
    add('api.ping', 'fail', `请求失败：${e.message.slice(0, 120)}（${Date.now() - t0}ms）`);
  }
}

// ---------- 4. DB ----------
if (!has('--no-db')) {
  if (!db()) {
    add('db.ping', 'warn', '当前档位未启用数据库（db.enabled=false），跳过');
  } else {
    try {
      const { db: conn, q } = await openDb();
      const t0 = Date.now();
      await q('SELECT 1');
      const tables = ['dbt_contract', 'dbt_contract_delivery', 'dbt_contract_delivery_detail', 'dbt_trade_ticket', 'dbp_pay_order', 'dbp_invoice'];
      const rows = await q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema=? AND table_name IN (${tables.map(() => '?').join(',')})`, [db().database, ...tables]);
      const have = new Set(rows.map(r => String(r.t).toLowerCase()));
      const missing = tables.filter(t => !have.has(t));
      add('db.ping', missing.length ? 'fail' : 'ok', `连库 ${dbLabel()} ${Date.now() - t0}ms；关键表 ${tables.length - missing.length}/${tables.length}${missing.length ? '，缺：' + missing.join(',') : ''}`);
      // A 链提货单池（回归 A1-A7 是否可能整段 SKIP）；仅在该列存在时检查（甲农库有、海天库无）
      const col = await q("SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema=? AND table_name='dbt_contract_delivery' AND column_name='is_matched'", [db().database]);
      if (!Number(col?.[0]?.n || 0)) {
        add('db.delivery_pool', 'warn', '当前库 dbt_contract_delivery 无 is_matched 列，跳过甲农 A 链提货单池检查');
      } else {
        const pool = await q(`SELECT COUNT(*) AS n FROM dbt_contract_delivery d
          WHERE d.delivery_status=3 AND d.is_matched=2 AND d.is_deleted=0 AND d.sales_type=?
            AND d.delivery_num BETWEEN 1 AND 100
            AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail dd WHERE dd.contract_delivery_id=d.id)
            AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery x JOIN dbt_contract_delivery_detail xd ON xd.contract_delivery_id=x.id WHERE x.delivery_no=d.delivery_no)
            AND NOT EXISTS (SELECT 1 FROM dbp_pay_order po WHERE po.delivery_no=d.delivery_no)
            AND d.relation_id IS NULL`, [data().salesType]);
        const n = Number(pool[0]?.n || 0);
        const min = Number(data().deliveryPoolMin || 3);
        add('db.delivery_pool', n >= min ? 'ok' : n > 0 ? 'warn' : 'fail',
          `可跑干净提货单 ${n} 张${n < min ? `（不足 ${min} 张，回归 A 链可能 SKIP；补数：bash tools/ft tools/qa.mjs seed）` : ''}`, { pool: n, min });
      }
      await conn.end();
    } catch (e) {
      // 关键表 ping 已在上一条记录；此处失败不得覆盖 db.ping
      add('db.delivery_pool', 'fail', `提货单池检查失败 ${dbLabel()}：${e.message.slice(0, 100)}`);
    }
  }
}

// ---------- 5. UI 登录态 ----------
if (layers().ui) {
  try {
    const st = JSON.parse(fs.readFileSync(uiStatePath(), 'utf8'));
    const cookies = st.cookies || [];
    const domains = [...new Set(cookies.map(c => c.domain))];
    const sess = cookies.filter(c => /Admin-Token|Admin-UserId/i.test(c.name)).length;
    add('ui.state', sess >= 1 ? 'ok' : 'warn', `cookies ${cookies.length} 条（domain: ${domains.join(',') || '无'}），登录票据 ${sess} 条`, { file: uiStatePath() });
  } catch {
    add('ui.state', 'warn', `${uiStatePath()} 缺失：UI 用例会失败（先跑一次 UI 登录落 state）`);
  }

  // ---------- 6. Chrome ----------
  const CHROME = chromePath();
  add('ui.chrome', fs.existsSync(CHROME) ? 'ok' : 'fail', fs.existsSync(CHROME) ? CHROME : `未找到 ${CHROME}（headless UI 无法执行；可用 CASELIB_CHROME 覆盖）`);
} else {
  add('ui.layer', 'warn', '当前档位关闭 UI 层（layers.ui=false），跳过 Chrome/登录态检查');
}

// ---------- 7. ERP 测试环境 ----------
if (systemEnabled('ERP')) {
  // 探测脚本真正调用的网关，不跟 301（ERP web 根会 301 到 80 端口的 /erp/，跟随后必超时，造成假 WARN）
  const erpProbe = erpApiBase() || system('ERP').web;
  try {
    const r = await fetch(erpProbe, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
    const sf = system('ERP').auth?.stateFile;
    const st = sf && fs.existsSync(path.join(HERE, sf)) ? JSON.parse(fs.readFileSync(path.join(HERE, sf), 'utf8')) : null;
    add('erp.env', r.status < 500 ? 'ok' : 'warn',
      `ERP 网关 ${erpProbe} HTTP ${r.status}；登录态 ${st && st.token ? '有' : '无'}；账号 ${system('ERP').auth?.account || '-'}`);
  } catch (e) {
    add('erp.env', 'warn', `ERP 网关不可达：${e.message.slice(0, 80)}（仅影响造数与 ERP 同步验证）`);
  }
} else {
  add('erp.env', 'warn', '当前档位未启用 ERP（layers.erp=false / systems.ERP.enabled=false），跳过');
}

// ---------- 7b. ERP 审批入口（erpwx：合同 1 采购 / 4 销售）----------
if (systemEnabled('ERP') && erpApprovalApiBase()) {
  const erpApp = erpApprovalApiBase();
  try {
    const r = await fetch(erpApp, { signal: AbortSignal.timeout(6000), redirect: 'manual' });
    const sf = system('ERP').auth?.stateFile;
    const st = sf && fs.existsSync(path.join(HERE, sf)) ? JSON.parse(fs.readFileSync(path.join(HERE, sf), 'utf8')) : null;
    let pending = '';
    if (st && st.token) {
      const counts = {};
      for (const a of [4, 1]) {
        const res = await fetch(erpApp + '/home/contract/api/waitAuditContractList', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json;charset=UTF-8', system: 'ERP',
            ACCOUNTID: String(st.account_id || 1), 'auth-satoken': st.auth_satoken || st.token,
          },
          body: JSON.stringify({ auditor: a }),
          signal: AbortSignal.timeout(8000),
        });
        const j = await res.json().catch(() => ({}));
        counts[a] = ((j.data && j.data.list) || []).filter(x => Number(x.contractStatus) === 2).length;
      }
      pending = `；待审核首屏 销售 ${counts[4]} / 采购 ${counts[1]} 张（qa.mjs approve 审批）`;
    }
    add('erp.approval', r.status < 500 ? 'ok' : 'warn', `审批入口 ${erpApprovalWeb()}/contract/risk/list/4 HTTP ${r.status}${pending}`);
  } catch (e) {
    add('erp.approval', 'warn', `审批入口不可达：${String(e.message).slice(0, 80)}（造数合同会停在待审核）`);
  }
}

// ---------- 8. 服务器日志凭据（PowerShell 通道） ----------
if (logs().enabled) {
  const hasAuth = fs.existsSync(logsAuthPath());
  const hasScript = fs.existsSync(path.join(HERE, logs().script || 'tools/logs/server_logs.ps1'));
  add('server.logs', hasAuth && hasScript ? 'ok' : 'warn',
    hasAuth ? `${logs().host}:${logs().port} 凭据与 ${logs().script} 就绪（必须走 PowerShell 通道，bash/node 连 22 会 RST）` : `${logsAuthPath()} 缺失，无法拉后端日志`);
} else {
  add('server.logs', 'warn', '当前档位未启用日志服务器，跳过');
}

// ---------- 输出 ----------
const order = { fail: 0, warn: 1, ok: 2 };
checks.sort((a, b) => order[a.status] - order[b.status]);
const fails = checks.filter(c => c.status === 'fail').length;
const warns = checks.filter(c => c.status === 'warn').length;
const status = fails ? 'fail' : warns ? 'warn' : 'ok';

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n环境体检 ${new Date().toISOString().slice(0, 19).replace('T', ' ')}  档位: ${profileName()}  总体: ${status.toUpperCase()}（fail ${fails} / warn ${warns} / ok ${checks.length - fails - warns}）\n`);
for (const c of checks) console.log(`${c.status === 'ok' ? 'OK  ' : c.status === 'warn' ? 'WARN' : 'FAIL'}  ${pad(c.name, 20)} ${c.detail}`);

fs.mkdirSync(OUT_DIR, { recursive: true });
const ts = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
const out = `${OUT_DIR}/env-${ts}.json`;
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), profile: profileName(), status, checks }, null, 2));
console.log(`\n证据: ${path.relative(HERE, out)}`);

if (has('--json')) console.log(JSON.stringify({ status, profile: profileName(), checks }, null, 2));
process.exit(fails ? 1 : warns ? 2 : 0);
