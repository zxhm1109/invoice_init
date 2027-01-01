// ============================================================================
// 一次性侦察工具 recon（2026-11-27，效率优化）——把写测试前的散查合并为一条命令
// 用法: bash tools/ft tools/functional/recon.mjs                        （全量：git+数据池+冒烟）
//       bash tools/ft tools/functional/recon.mjs --smoke POST /huanghe/contract/query '{"condition":{"contractId":238675},"pageNo":1,"pageSize":10}'
//       bash tools/ft tools/functional/recon.mjs --smoke GET /huanghe/xxx
//   --smoke: 只做接口冒烟，stdout 输出原始响应（断言口径从这里继承，规范①「构造先冒烟」）
//   默认: git 双仓库 HEAD / 常用数据池（num=0发票、干净明细、settle0明细、bdp零/非零合同、软删残留）+ 冒烟 3 个高频接口
// 输出全部走 stdout，不落证据目录（侦察不是测试）。
// ============================================================================
import fs from 'fs';
import { spawnSync } from 'child_process';
import { openDb, makePickers, gitInfo, HERE, API, msg, ok, num } from './ftlib.mjs';
import { repoPath, token as cfgToken } from '../lib/config.mjs';

const argv = process.argv.slice(2);
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const call = async (method, path, body) => {
  const opt = { method, headers: H };
  if (body !== undefined) opt.body = typeof body === 'string' ? body : JSON.stringify(body);
  const r = await fetch(API + path, opt);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  return { http: r.status, json: j, text: t };
};

if (argv[0] === '--smoke') {
  const [, method, path, body] = argv;
  const r = await call(method || 'GET', path, body ? JSON.parse(body) : undefined);
  console.log(`# smoke ${method} ${path} -> http=${r.http} code=${r.json.code} msg=${msg(r)}`);
  console.log(JSON.stringify(r.json).slice(0, 3000));
  process.exit(0);
}

// ---- git 双仓库：调用 scan_commits 脚本（fetch + 今日提交 + 未测比对），模型不再逐条跑 git ----
const scan = spawnSync(process.execPath, [`${HERE}/tools/functional/scan_commits.mjs`], {
  cwd: HERE, encoding: 'utf8', timeout: 60000,
  env: { ...process.env, MSYS_NO_PATHCONV: '1', CASELIB_PROFILE: process.env.CASELIB_PROFILE || '' },
});
if (scan.status === 0) {
  console.log('## git（scan_commits 脚本）');
  console.log((scan.stdout || '').split('\n').filter(l => !l.startsWith('# 结构化结果')).join('\n'));
} else {
  // 脚本不可用时回退到 HEAD 直读（不逐条 fetch/log）
  const B = gitInfo(repoPath('backend'));
  const F = gitInfo(repoPath('frontend'));
  console.log('## git（回退 HEAD）');
  console.log(`backend : ${B.sha} (${B.branch}) ${B.subject}`);
  console.log(`frontend: ${F.sha} (${F.branch}) ${F.subject}`);
}

// ---- 数据池 ----
const { db, q } = await openDb();
const P = makePickers(q);
console.log('\n## 数据池');
const inv0 = await P.pickNum0Invoice();
const det = await P.pickDetail();
const s0 = await P.pickSettle0Detail();
const z = await P.pickBdpContract('zero');
const nz = await P.pickBdpContract('nonzero');
console.log('num0发票:', JSON.stringify(inv0));
console.log('干净明细:', JSON.stringify(det));
console.log('settle0明细:', JSON.stringify(s0));
console.log('零基差合同:', JSON.stringify(z));
console.log('非零基差合同:', JSON.stringify(nz));
const invCnt = (await q(`SELECT COUNT(*) c FROM dbp_invoice WHERE is_deleted=0 AND status=2 AND allocate_num=0 AND amount=0`))[0].c;
const relCnt = (await q(`SELECT COUNT(*) c FROM dbp_invoice_relation WHERE is_deleted=0`))[0].c;
const softCnt = (await q(`SELECT COUNT(*) c FROM dbp_invoice WHERE is_deleted=1`))[0].c;
console.log(`库存: status=2干净发票=${invCnt} 活跃relation=${relCnt} 软删发票=${softCnt}`);

// ---- 冒烟 3 个高频接口（断言口径基准）----
console.log('\n## 冒烟（口径基准）');
const c1 = await call('POST', '/huanghe/contract/query', { condition: { contractId: 238675 }, pageNo: 1, pageSize: 10 });
console.log(`contract/query: http=${c1.http} code=${c1.json.code} data.type=${Array.isArray(c1.json.data) ? 'array' : typeof (c1.json.data)} len=${(c1.json.data || []).length ?? '-'}（注意：data 直接是数组，非 {records} 分页对象）`);
await db.end();
console.log('\n# recon done');
