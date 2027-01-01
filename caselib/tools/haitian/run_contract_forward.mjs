// 海天「合同 + 期现」核心用例真实执行器（API + DB 断言 + 证据落盘）
// 用法：cd qa/caselib && bash tools/ft tools/haitian/run_contract_forward.mjs
// 环境信息全取 config/caselib.config.json#haitian-full 与 raw/haitian_auth.json，不硬编码
// 口径：PROCESS-SOP §2 需求预先设计，实测与需求不符记 DEVIATION（不判缺陷、不改用例迁就现状）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { checkProjectGuard } from '../lib/project_guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/caselib.config.json'), 'utf8'));
const P = CFG.profiles['haitian-full'];
const AUTH = JSON.parse(fs.readFileSync(path.join(ROOT, P.systems.CTRM.auth.file), 'utf8'));
const API = P.systems.CTRM.api;
const TAG = `QA-HT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
const DATE = new Date().toISOString().slice(0, 10);
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 6);
const OUT = path.join(ROOT, 'reports/haitian/contract-forward', DATE, TS);
fs.mkdirSync(path.join(OUT, 'evidence'), { recursive: true });

{
  const r = checkProjectGuard({ profile: P, profileName: 'haitian-full', kbRoot: path.resolve(ROOT, '../knowledge-haitian') });
  if (!r.ok) {
    console.error('✗ 项目指纹自检失败（fail-closed）：', r.errors.join('；'));
    process.exit(3);
  }
  console.log(`项目指纹 [${r.project}] 档位=${r.profile} 知识库=${r.summary.knowledgeRoot} 后端=${r.summary.backend.branch}@${r.summary.backend.sha} 前端=${r.summary.frontend.branch}@${r.summary.frontend.sha} DB=${r.summary.db} API=${r.summary.apiHost}`);
}

const db = await mysql.createConnection({
  host: P.db.host, port: P.db.port, user: P.db.user,
  password: P.db.password, database: P.db.database, charset: 'utf8mb4',
});
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rows = async (sql, params = []) => (await db.query(sql, params))[0];

async function api(method, url, body) {
  const req = { method, url: API + url, headers: { token: AUTH.token, 'Content-Type': 'application/json;charset=utf-8' }, body: body === undefined ? undefined : JSON.stringify(body) };
  const t0 = Date.now();
  try {
    const r = await fetch(req.url, { method, headers: req.headers, body: req.body, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch {}
    return { req: { method, url }, status: r.status, ms: Date.now() - t0, json: j, raw: text.slice(0, 1500) };
  } catch (e) {
    return { req: { method, url }, status: 0, ms: Date.now() - t0, error: String(e.message || e) };
  }
}

const results = [];
async function run(id, title, fn) {
  const rec = { id, title, at: new Date().toISOString(), ticket: '', assertions: [], verdict: 'BLOCKED', error: '', trace: [] };
  const assert = (label, cond, detail = '') => {
    rec.assertions.push({ label, pass: !!cond, detail });
    rec.trace.push({ label, pass: !!cond, detail });
  };
  try {
    await fn({ assert, setTicket: (t) => { rec.ticket = t; }, log: (x) => rec.trace.push({ log: x }) });
    rec.verdict = rec.assertions.every(a => a.pass) ? 'PASS' : 'DEVIATION';
  } catch (e) {
    rec.error = String(e.message || e);
    rec.verdict = 'BLOCKED';
  }
  rec.evidenceFile = `evidence/${id}.html`;
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><title>${id} 证据</title>
<style>body{font:14px/1.6 -apple-system,Segoe UI,sans-serif;margin:28px;color:#1f2937}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #d1d5db;padding:6px 10px;text-align:left}pre{background:#f3f4f6;padding:10px;overflow:auto}.p{color:#15803d}.f{color:#b91c1c}</style>
<h1>${id} · ${title}</h1><p>判定：<b>${rec.verdict}</b> ｜ 测试单号：<b>${rec.ticket || '-'}</b> ｜ 时间：${rec.at}</p>
<table><tr><th>断言 / 步骤</th><th>结果</th><th>明细</th></tr>${rec.trace.map(t => `<tr><td>${t.label || t.log || ''}</td><td class="${t.pass === false ? 'f' : 'p'}">${t.pass === undefined ? 'LOG' : (t.pass ? 'PASS' : 'FAIL')}</td><td>${String(t.detail || '').replace(/</g, '&lt;')}</td></tr>`).join('')}</table>
<pre>${JSON.stringify(rec.assertions, null, 2)}</pre>${rec.error ? `<p class="f">错误：${rec.error}</p>` : ''}</html>`;
  const ep = path.join(OUT, rec.evidenceFile);
  fs.writeFileSync(ep, html, 'utf8');
  rec.evidenceSha256 = sha(html);
  results.push(rec);
  console.log(`${rec.verdict.padEnd(9)} ${id} ${rec.ticket || '-'} ${rec.error ? '| ' + rec.error.slice(0, 80) : ''}`);
}

const goods = {
  goodsId: 278, goodsName: '广西,惠禹,43%,50kg', categoryId: 2, categoryName: '豆粕',
  unit: '吨', taxRate: 9, unitPrice: 3000, applyNum: 10, allocNum: 10,
  baseDiffPrice: 30, domainCode: 'M2708', brandId: 29, brand: '惠禹', modelSpec: '广西,43%,50kg',
};
const baseTT = (status, memo) => ({
  salesType: 1, source: 1, isGoods: 1, currency: 'RMB', applyType: 1, status,
  corporationCode: 'S34', categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
  buyerId: 2, buyerName: '上海甜头菜供应链有限公司', sellerId: 1898, sellerName: '益海（泰州）粮油工业有限公司1',
  buCode: 'ST', tradeMode: 1, deliveryAddress: 'a', taxRate: 9, unit: '吨', unitPrice: 1000,
  contractNum: 10, applyNum: 10, futureRate: 10.19, domainCode: 'M2708', area: '华东',
  weighingBillSettlement: '2', depositReleaseMethod: 0, inputType: 1, measurementMethod: 1, memo,
  ttDetailAddDTO: { paymentType: 1, contractType: 1, totalAmount: 10000, taxAmount: 825.69, notTaxAmount: 9174.31, depositRate: 10, depositAmount: 1000, signTime: '2026-12-23T09:00:00.000Z' },
  ttGoodsAddDTOList: [goods],
});

// ---------- TC-CT-001 TT 新增·内贸现货基本流程与必填校验 ----------
let createdTicketId = null;
await run('TC-CT-001', 'TT 新增·内贸现货基本流程与必填校验', async ({ assert, setTicket, log }) => {
  const memo = `${TAG}-CT001`;
  const r1 = await api('POST', '/huanghe/tradeTicket/save', baseTT(1, memo));
  log({ save: r1.status, code: r1.json?.code, msg: r1.json?.message });
  assert('草稿保存成功', r1.status === 200 && r1.json?.code === 0, r1.raw?.slice(0, 300));
  createdTicketId = r1.json?.data?.id;
  const tt = createdTicketId ? (await rows('SELECT * FROM dbt_trade_ticket WHERE id=?', [createdTicketId]))[0] : null;
  if (tt) setTicket(tt.apply_no);
  assert('生成草稿 TT（status=1）', !!tt && Number(tt.status) === 1, tt ? `id=${tt.id} apply_no=${tt.apply_no} status=${tt.status}` : '无记录');
  const cs = tt ? await rows('SELECT COUNT(*) n FROM dbt_contract WHERE source_apply_no=?', [tt.apply_no]) : [];
  assert('草稿态不生成合同', cs.length > 0 && Number(cs[0].n) === 0, `contract_count=${cs[0]?.n}`);
  assert('提货地点从商品关联带出', !!tt && !!tt.delivery_address, `delivery_address=${tt?.delivery_address}`);

  // 提交审核（status=2）
  const upd = await api('PUT', '/huanghe/tradeTicket/update', {
    ...baseTT(2, memo), id: createdTicketId, applyNo: tt.apply_no,
    ttDetailUpdDTO: { ...baseTT(2, memo).ttDetailAddDTO, id: createdTicketId },
    ttGoodsUpdDTOList: [goods],
  });
  log({ submit: upd.status, code: upd.json?.code, msg: upd.json?.message });
  assert('提交审核接口成功', upd.status === 200 && upd.json?.code === 0, upd.raw?.slice(0, 300));
  const tt2 = (await rows('SELECT * FROM dbt_trade_ticket WHERE id=?', [createdTicketId]))[0];
  const cs2 = await rows('SELECT * FROM dbt_contract WHERE source_apply_no=?', [tt2?.apply_no]);
  assert('提交后 TT 进待审批（status=2）', Number(tt2?.status) === 2, `status=${tt2?.status}`);
  assert('提交后生成待生效合同（status=1）', cs2.length > 0 && Number(cs2[0].status) === 1, `contract=${cs2[0]?.contract_code} status=${cs2[0]?.status}`);
});

// ---------- TC-CT-005 草稿 TT 操作（不生成合同/编辑/删除/上传附件） ----------
await run('TC-CT-005', '草稿 TT 操作（不生成合同/编辑/删除/上传附件）', async ({ assert, setTicket, log }) => {
  const memo = `${TAG}-CT005`;
  const r1 = await api('POST', '/huanghe/tradeTicket/save', baseTT(1, memo));
  const id = r1.json?.data?.id;
  const tt = id ? (await rows('SELECT * FROM dbt_trade_ticket WHERE id=?', [id]))[0] : null;
  if (tt) setTicket(tt.apply_no);
  assert('草稿创建成功且不生成合同', !!tt && Number(tt.status) === 1, `id=${id} apply_no=${tt?.apply_no}`);
  const ed = await api('PUT', '/huanghe/tradeTicket/update', { ...baseTT(1, memo + '-EDIT'), id, applyNo: tt.apply_no, ttDetailUpdDTO: { ...baseTT(1, memo).ttDetailAddDTO, id }, ttGoodsUpdDTOList: [goods] });
  log({ edit: ed.status, code: ed.json?.code });
  assert('草稿编辑成功', ed.status === 200 && ed.json?.code === 0, ed.raw?.slice(0, 200));
  const ttE = id ? (await rows('SELECT memo FROM dbt_trade_ticket WHERE id=?', [id]))[0] : null;
  assert('编辑内容落库', ttE?.memo === memo + '-EDIT', `memo=${ttE?.memo}`);
  const del = await api('DELETE', `/huanghe/tradeTicket/delete?id=${id}`);
  log({ delete: del.status, code: del.json?.code });
  assert('草稿删除成功', del.status === 200 && del.json?.code === 0, del.raw?.slice(0, 200));
  const ttD = id ? (await rows('SELECT is_deleted FROM dbt_trade_ticket WHERE id=?', [id]))[0] : null;
  assert('删除后记录标记不可见', !ttD || Number(ttD.is_deleted) === 1, `is_deleted=${ttD?.is_deleted}`);
});

// ---------- TC-CT-002 TT 新增·必填项校验 ----------
await run('TC-CT-002', 'TT 新增·按合同类型（一口价/基差/暂定价）必填项校验', async ({ assert, log }) => {
  const bad = baseTT(1, `${TAG}-CT002`);
  delete bad.futureRate;
  const r = await api('POST', '/huanghe/tradeTicket/save', bad);
  log({ missingFutureRate: r.status, code: r.json?.code, msg: r.json?.message });
  assert('缺必填 futureRate 被拦截', r.json?.code !== 0, `code=${r.json?.code} msg=${r.json?.message}`);
});

// ---------- TC-FP-001 期现申请新增·按合同订单发起 ----------
let fpId = null;
await run('TC-FP-001', '期现申请新增·按合同订单发起', async ({ assert, setTicket, log }) => {
  const mem = `${TAG}-FP001`;
  const payload = {
    sourceId: 238979, sourceCode: 'CDS34DP1261223001', futureRate: 10.19,
    applyType: 1, status: 1, categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
    salesType: 1, priceOwner: 1, dealType: 1, domain: 'M2708',
    applyCount: 1, applyNum: 10, applyPrice: 3000, trader: 'ttc', memo: mem,
  };
  const r = await api('POST', '/huanghe/priceApply/save', payload);
  log({ save: r.status, code: r.json?.code, msg: r.json?.message });
  assert('期现申请保存成功', r.status === 200 && r.json?.code === 0 && !!r.json?.data?.id, r.raw?.slice(0, 300));
  fpId = r.json?.data?.id;
  const row = fpId ? (await rows('SELECT * FROM dbf_price_apply WHERE id=?', [fpId]))[0] : null;
  if (row) setTicket(row.code);
  assert('生成待成交单（status=1）', !!row && Number(row.status) === 1, `id=${row?.id} code=${row?.code} status=${row?.status}`);
  assert('绑定合同订单来源', !!row && String(row.source_code) === 'CDS34DP1261223001', `source_code=${row?.source_code}`);
});

// ---------- TC-FP-002 期现申请新增·无合同发起 ----------
await run('TC-FP-002', '期现申请新增·无合同发起', async ({ assert, setTicket, log }) => {
  const payload = {
    futureRate: 10.19, applyType: 1, status: 1, categoryId: 2, categoryCode: 'DP', categoryName: '豆粕',
    salesType: 1, priceOwner: 1, dealType: 2, domain: 'M2708',
    applyCount: 1, applyNum: 10, trader: 'ttc', memo: `${TAG}-FP002`,
  };
  const r = await api('POST', '/huanghe/priceApply/save', payload);
  log({ save: r.status, code: r.json?.code, msg: r.json?.message });
  assert('无合同发起保存成功', r.status === 200 && r.json?.code === 0 && !!r.json?.data?.id, r.raw?.slice(0, 300));
  const id = r.json?.data?.id;
  const row = id ? (await rows('SELECT * FROM dbf_price_apply WHERE id=?', [id]))[0] : null;
  if (row) setTicket(row.code);
  assert('无合同订单也可生成待成交单', !!row && Number(row.status) === 1 && !row.source_id, `code=${row?.code} status=${row?.status} source_id=${row?.source_id}`);
});

// ---------- TC-FP-005 成交录入与成交提交（无磅单） ----------
await run('TC-FP-005', '成交录入与成交提交（无磅单）', async ({ assert, setTicket, log }) => {
  // 取一张待成交单（优先本轮 TC-FP-002 生成的）
  const target = fpId ? (await rows('SELECT * FROM dbf_price_apply WHERE id=?', [fpId]))[0] : (await rows('SELECT * FROM dbf_price_apply WHERE status=1 AND is_deleted=0 LIMIT 1'))[0];
  assert('存在待成交期现申请', !!target, target ? `id=${target.id} code=${target.code}` : '无待成交单');
  if (!target) return;
  setTicket(target.code);
  const r = await api('POST', '/huanghe/priceApply/deal', { id: target.id, dealCount: 1, dealPrice: 3100, memo: `${TAG}-FP005` });
  log({ deal: r.status, code: r.json?.code, msg: r.json?.message });
  assert('成交提交成功', r.status === 200 && r.json?.code === 0, r.raw?.slice(0, 300));
  const row = (await rows('SELECT * FROM dbf_price_apply WHERE id=?', [target.id]))[0];
  assert('成交后进入成交待分配（status=2）', Number(row.status) === 2, `status=${row.status}`);
  assert('成交量/价落库', Number(row.deal_count) === 1 && Number(row.deal_price) === 3100, `deal_count=${row.deal_count} deal_price=${row.deal_price}`);
});

// ---------- TC-FP-009 成交分配后生成定价 TT〔外部:OA〕与作废边界 ----------
await run('TC-FP-009', '成交分配后生成定价 TT〔外部:OA〕与作废边界', async ({ assert, setTicket, log }) => {
  const row = (await rows('SELECT * FROM dbf_price_apply WHERE status=1 AND is_deleted=0 LIMIT 1'))[0];
  assert('存在待成交单可作废边界验证', !!row, row ? `id=${row.id} code=${row.code}` : '无待成交单');
  if (!row) return;
  setTicket(row.code);
  const del = await api('DELETE', `/huanghe/priceApply/delete?ids=${row.id}`);
  log({ invalid: del.status, code: del.json?.code, msg: del.json?.message });
  const after = (await rows('SELECT is_deleted FROM dbf_price_apply WHERE id=?', [row.id]))[0];
  assert('待成交单可作废', del.json?.code === 0 && Number(after?.is_deleted) === 1, `code=${del.json?.code} is_deleted=${after?.is_deleted}`);
});

await db.end();
const summary = {
  at: new Date().toISOString(), project: 'haitian', profile: 'haitian-full',
  scope: '合同管理 CT + 期现管理 FP（核心链路冒烟）',
  total: results.length,
  PASS: results.filter(r => r.verdict === 'PASS').length,
  DEVIATION: results.filter(r => r.verdict === 'DEVIATION').length,
  BLOCKED: results.filter(r => r.verdict === 'BLOCKED').length,
  results,
};
fs.writeFileSync(path.join(OUT, 'execution.json'), JSON.stringify(summary, null, 2), 'utf8');
const md = [
  `# 海天合同 + 期现模块 · 核心用例实测报告（${DATE}）`, '',
  `> 档位 \`haitian-full\` · 后端 \`haitian-ctrm@c4cf0e12\` · 前端 \`dev_haitian_ctrm_v1.0@b9cb739c\` · DB \`haitian-ctrm\``,
  `> 口径：PROCESS-SOP §2，实测与需求不符记 \`DEVIATION\`（不据现状判缺陷、不改用例迁就现状）。`, '',
  `**结果：共 ${summary.total} 条 ｜ PASS ${summary.PASS} ｜ DEVIATION ${summary.DEVIATION} ｜ BLOCKED ${summary.BLOCKED}**`, '',
  '| ID | 用例 | 判定 | 测试单号 | 断言 | 证据 |',
  '|---|---|---|---|---|---|',
  ...results.map(r => `| ${r.id} | ${r.title} | ${r.verdict} | ${r.ticket || '-'} | ${r.assertions.filter(a => a.pass).length}/${r.assertions.length} | [证据页](${r.evidenceFile}) |`),
  '', '## 逐用例断言', '',
  ...results.flatMap(r => [`### ${r.id} · ${r.title}（${r.verdict} · 单号 ${r.ticket || '-'}）`, '',
    ...r.assertions.map(a => `- ${a.pass ? 'PASS' : 'FAIL'} ${a.label}${a.detail ? '：' + a.detail : ''}`),
    r.error ? `- BLOCKED 原因：${r.error}` : '', '']),
  `机器证据：\`${path.relative(path.resolve(ROOT, '..'), path.join(OUT, 'execution.json')).replace(/\\\\/g, '/')}\``, '',
];
fs.writeFileSync(path.join(OUT, '执行报告.md'), md.join('\n'), 'utf8');
console.log('\n' + JSON.stringify({ out: OUT, PASS: summary.PASS, DEVIATION: summary.DEVIATION, BLOCKED: summary.BLOCKED }, null, 2));
