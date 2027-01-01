// ============================================================================
// ERP 销售/采购合同审核（把「待审核 status=2」推进到「执行中 status=4」）
//   背景：CTA 的 contractStatusNextStep 从 2→4 在测试环境被节流，
//         稳定返回「系统繁忙 / 禁止重复提交」，必须走 ERP 审批入口。
//   审批入口（erpwx 移动端，与 ERP 桌面端同一套 token）：
//     web  http://<host>/erpwx/contract/risk/list/1     （1=采购 4=销售）
//     api  POST {approvalApi}home/contract/api/waitAuditContractList        {auditor:1|4}
//          POST {approvalApi}home/contract/api/contractAuditConfirmOrReject {contractId,result:'succeed'|'failure',remark}
//
// 用法（统一入口）：
//   bash tools/ft tools/qa.mjs approve --list                     # 列待审核（采购+销售）
//   bash tools/ft tools/qa.mjs approve --list --auditor=4         # 只看销售（1 采购 / 4 销售）
//   bash tools/ft tools/qa.mjs approve --code=HTQA1765176000000   # 按合同号审核通过
//   bash tools/ft tools/qa.mjs approve --contract-id=177756       # 按 ERP 合同 id 审核通过
//   bash tools/ft tools/qa.mjs approve --contract-id=177756 --reject --remark="单价有误"
// 退出码：0=通过/列表成功；1=审核失败；2=入参/环境错误
// 证据：reports/erp-approve/<日期>/<HHmmss>/
// ============================================================================
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  HERE, profileName, erpUrl, erpApiBase, erpApprovalApiBase, erpApprovalWeb, erpMallApiBase, data,
} from '../lib/config.mjs';
import { erpApi } from './erp_api.mjs';

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const arg = (k, d) => { const p = argv.find(x => x.startsWith('--' + k + '=')); return p ? p.slice(k.length + 3) : d; };

const LIST = has('--list');
const AUDITOR = String(arg('auditor', ''));        // 1=采购 4=销售，空=两个都查
const CODE = arg('code', '');
const CID = Number(arg('contract-id', 0)) || 0;
const REJECT = has('--reject');
const REMARK = arg('remark', REJECT ? '审核驳回' : '审核成功');

const now = new Date(), p2 = n => String(n).padStart(2, '0');
const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const RUN_ID = `erp-approve-${DATE_DIR.replace(/-/g, '')}-${HHMMSS}-${process.pid}`;
const OUT = path.resolve(arg('out', `reports/erp-approve/${DATE_DIR}/${HHMMSS}`));
fs.mkdirSync(OUT, { recursive: true });

const logLines = [];
const log = (m) => { const s = String(m); console.log(s); logLines.push(s); fs.writeFileSync(path.join(OUT, 'exec.log'), logLines.join('\n')); };
const dump = (name, obj) => fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(obj, null, 2));

// 审批接口走 vx-erp 网关（erpwx 移动端 baseURL），业务接口走 gateway/erp
const APPROVAL = erpApprovalApiBase();
const call = async (p, d = {}, opt = {}) => {
  const t0 = Date.now();
  try {
    const r = await Promise.race([
      erpApi({ path: p, data: d, base: opt.base || erpApiBase(), method: opt.method || 'post' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 30s')), 30000)),
    ]);
    return { ...r, ms: Date.now() - t0 };
  } catch (e) {
    return { status: -1, code: -1, message: 'ERP 调用异常：' + e.message, ms: Date.now() - t0 };
  }
};
const auditList = (auditor) => call('home/contract/api/waitAuditContractList', { auditor }, { base: APPROVAL });

// 合同号 → 合同 id / 状态
const byCode = async (code) => {
  const s = await call('home/contract/api/searchSellContract', { page: 1, page_size: 10, account_business_id: 1, where: { contract_code: code } });
  const h = (s.data?.all_sell_contract?.data || []).find(x => x.contract_code === code);
  return h ? { id: h.id, status: Number(h.contract_status), good: h.good_name, num: Number(h.good_num), customer: h.customers_name } : null;
};
const statusOf = async (id) => {
  const s = await call('home/contract/api/searchSellContract', { page: 1, page_size: 10, account_business_id: 1, where: { id } });
  const list = s.data?.all_sell_contract?.data || [];
  const h = list.find(x => Number(x.id) === Number(id)) || list[0];
  return h ? { code: h.contract_code, status: Number(h.contract_status), good: h.good_name } : null;
};

log('# ===== ERP 合同审核 =====');
log(`# run_id: ${RUN_ID}  档位: ${profileName()}`);
log(`# 审批入口: ${erpApprovalWeb()}/contract/risk/list/<1=采购|4=销售>  审批网关: ${APPROVAL}`);
log(`# 业务网关: ${erpApiBase()}  ERP: ${erpUrl()}  商城网关: ${erpMallApiBase()}`);

const assertions = [];
const assert = (name, pass, actual, expect) => { assertions.push({ name, pass: !!pass, actual, expect }); log(`  ${pass ? '✓' : '✗'} ${name}${pass ? '' : ` | 实际=${JSON.stringify(actual).slice(0, 240)} 期望=${expect}`}`); return !!pass; };

const fmtItem = (x) => ({
  contractId: x.contractId, 商品: x.goodName, 数量: x.goodNum, 客户: x.customersName,
  金额: x.cashMoney, 状态: x.contractStatus, 交货期: `${String(x.deliveryStartTime || '').trim()}~${String(x.deliveryEndTime || '').trim()}`,
});

// ---- 1. 待审核清单 ----
if (LIST || (!CID && !CODE)) {
  const targets = AUDITOR ? [AUDITOR] : ['4', '1'];
  const all = {};
  for (const a of targets) {
    const r = await auditList(a);
    const list = (r.data?.list || []).filter(x => Number(x.contractStatus) === 2);
    all[a === '4' ? '销售(auditor=4)' : '采购(auditor=1)'] = list.map(fmtItem);
    log(`\n## 待审核 · ${a === '4' ? '销售合同' : '采购合同'}（auditor=${a}）  共 ${list.length} 张  code=${r.code}`);
    for (const x of list.slice(0, 15)) {
      log(`   contractId=${x.contractId}  ${x.goodName}  ${x.goodNum}吨  客户=${x.customersName}  金额=${x.cashMoney}  ${String(x.deliveryStartTime || '').trim()}~${String(x.deliveryEndTime || '').trim()}`);
    }
    if (!list.length) log(`   （无；code=${r.code} msg=${String(r.message || '').slice(0, 60)}）`);
  }
  dump('audit-list.json', { run_id: RUN_ID, web: `${erpApprovalWeb()}/contract/risk/list/4`, api: APPROVAL, lists: all });
  fs.writeFileSync(path.join(OUT, 'summary.md'), [
    `# ERP 待审核合同 — ${RUN_ID}`, '',
    `- 审批页面: ${erpApprovalWeb()}/contract/risk/list/1（1 采购 / 4 销售）`,
    `- 审批网关: ${APPROVAL}`,
    ...Object.entries(all).flatMap(([k, v]) => [`- ${k}: ${v.length} 张`, ...v.map(x => `  - contractId=${x.contractId} ${x.商品} ${x.数量}吨 ${x.客户}`)]),
  ].join('\n'));
  if (LIST) { log(`\n# 证据目录：${OUT}`); process.exit(0); }
  log('\n# 未指定 --code / --contract-id，仅列出待审核清单');
  process.exit(0);
}

// ---- 2. 定位合同 ----
let target = null;
if (CODE) {
  const h = await byCode(CODE);
  if (!assert(`合同 ${CODE} 存在`, !!h, h || 'searchSellContract 未命中', '存在')) {
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: false, stage: 'resolve', code: CODE, assertions }, null, 2));
    process.exit(2);
  }
  target = { id: h.id, code: CODE, status: h.status, good: h.good, num: h.num };
  log(`\n## 目标合同 ${CODE}  id=${h.id}  status=${h.status}  商品=${h.good}  ${h.num}吨`);
} else {
  const st = await statusOf(CID);
  target = { id: CID, code: st?.code || '', status: st?.status ?? null, good: st?.good };
  log(`\n## 目标合同 id=${CID}  code=${target.code}  status=${target.status}  商品=${target.good}`);
  assert(`合同 id=${CID} 存在`, !!st, st || '未命中', '存在');
}

if (target.status === 4) {
  log('# 合同已是执行中（status=4），无需审核');
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: true, skipped: true, target, assertions }, null, 2));
  console.log(JSON.stringify({ ok: true, skipped: true, contract: target }, null, 2));
  process.exit(0);
}

// ---- 3. 审核（通过 / 驳回） ----
const result = REJECT ? 'failure' : 'succeed';
const payload = { contractId: target.id, result, remark: REMARK };
log(`\n## 提交审核：${result === 'succeed' ? '通过' : '驳回'}（remark=${REMARK}）`);
const r = await call('home/contract/api/contractAuditConfirmOrReject', payload, { base: APPROVAL });
dump('approve-call.json', { request: payload, response: r });
if (!assert(`审核接口返回成功（result=${result}）`, r.code === 0, { code: r.code, msg: String(r.message || '').slice(0, 120) }, 'code=0')) {
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: false, stage: 'audit', target, assertions }, null, 2));
  console.log(JSON.stringify({ ok: false, out: OUT, contract: target, err: r.message }, null, 2));
  process.exit(1);
}

// ---- 4. 复核状态 ----
let after = null;
for (let i = 0; i < 6; i++) {
  await new Promise(res => setTimeout(res, 1500));
  after = await statusOf(target.id);
  if (after && (REJECT ? after.status !== 2 : after.status === 4)) break;
}
dump('after.json', after);
const expectStatus = REJECT ? '(非 2)' : 4;
const pass = REJECT ? !!after && after.status !== 2 : !!after && after.status === 4;
assert(`审核后合同状态=${expectStatus}`, pass, after || '查询失败', expectStatus);

// 通过后：可提货列表可见性（销售合同）
let deliverable = null;
if (!REJECT && pass) {
  const dl = await call('home/contract/api/searchSellContractByDelivery', {
    page: 1, pageSize: 50, accountBusinessId: 1, customerName: '', contractCode: target.code, goodName: '', isFrozen: 0,
  });
  deliverable = (dl.data || []).find(x => Number(x.contractId) === Number(target.id)) || null;
  dump('deliverable.json', dl);
  assert(`合同进入可提货列表（searchSellContractByDelivery）`, !!deliverable,
    deliverable ? { leftNum: deliverable.leftNum, goodName: deliverable.goodName } : `未命中(${(dl.data || []).length}条)`, '命中');
}

const ok = assertions.length > 0 && assertions.every(a => a.pass);
const manifest = {
  run_id: RUN_ID, date: DATE_DIR, profile: profileName(),
  started_at: now.toISOString(), finished_at: new Date().toISOString(),
  env: { web: erpApprovalWeb(), api: APPROVAL, erp_api: erpApiBase(), erp: erpUrl() },
  action: { result, remark: REMARK, contract_id: target.id, contract_code: target.code, status_before: target.status },
  after: after || null,
  deliverable: deliverable ? { leftNum: deliverable.leftNum, goodName: deliverable.goodName, contractCode: deliverable.contractCode } : null,
  script_sha256: crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),
  summary: { pass: assertions.filter(a => a.pass).length, fail: assertions.filter(a => !a.pass).length, verdict: ok ? 'PASS' : 'FAIL' },
  assertions,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, 'summary.md'), [
  `# ERP 合同审核 — ${RUN_ID}`, '',
  `- 审批页面: ${erpApprovalWeb()}/contract/risk/list/${REJECT ? '(采购/销售)' : '4=销售'}`,
  `- 合同: ${target.code}（id=${target.id}，${target.good || '-'}）`,
  `- 动作: ${result === 'succeed' ? '审核通过' : '审核驳回'}（remark=${REMARK}）`,
  `- 状态: ${target.status} → ${after?.status ?? '?'}`,
  `- 可提货列表: ${deliverable ? `可见（余量 ${deliverable.leftNum}）` : '未命中'}`,
  `- 判定: **${manifest.summary.verdict}**（断言 ${manifest.summary.pass} PASS / ${manifest.summary.fail} FAIL）`,
].join('\n'));

log(`\n# 证据目录：${OUT}`);
log(`# 结论：${manifest.summary.verdict}  状态 ${target.status} → ${after?.status ?? '?'}${deliverable ? `，可提货余量 ${deliverable.leftNum}` : ''}`);
console.log(JSON.stringify({ ok, out: OUT, contract: { id: target.id, code: target.code }, status: { before: target.status, after: after?.status ?? null }, deliverable: !!deliverable, assertions: manifest.summary }, null, 2));
process.exit(ok ? 0 : 1);
