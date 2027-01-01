#!/usr/bin/env node
// 为已生成的 manifest 回填「涉及单据」——统一输出**主编号**（客户合同编号/HT合同号/提货单号/账单编号），
// 并标注单据归属系统（CTRM / 业财通 / …），让报告能直接指出是哪张单、去哪个系统搜。
// 用法: node tools/report/enrich_manifest.mjs --manifest reports/.../manifest.json
//       node tools/report/enrich_manifest.mjs --dir reports/functional/2026-11-25/<commit>
// 说明: 只读 DB + 回写 manifest，不改变任何断言结果。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { dbOptions } from '../lib/config.mjs';

const DB = dbOptions();

// ---- 系统归属登记表（后续新系统在此扩展，报告按 system 分组显示） ----
// CTRM   : 本系统单据（合同/申请单/变更流水/账单支付单/本地造数提货单）
// 业财通 : 下游推送来的单据（dbt_contract_delivery.source='1'，提货单号=业财通内部 id）
// 判定规则集中在 systemFor()，不要散落在各处。
const SYSTEM_CTRM = 'CTRM';
const SYSTEM_YEC = '业财通';
function systemFor(table, row) {
  if (table === 'delivery') return String(row && row.source) === '1' ? SYSTEM_YEC : SYSTEM_CTRM;
  return SYSTEM_CTRM;
}

const CONTRACT_STATUS = { 0: '草稿', 1: '草稿', 2: '修改中', 3: '待审核', 4: '待生效', 5: '生效' };
const TT_TYPE = { 1: '新增', 2: '修改', 3: '变更', 4: '点价', 5: '关闭', 6: '转月', 7: '反点价' };
const TX_TYPE = { 1: '新增', 2: '修改', 3: '变更', 4: '点价' };
const DELIVERY_STATUS = { 1: '待确认', 2: '已确认', 3: '待提货', 4: '待结算', 5: '已完成' };
const PAY_TYPE = { 1: '保证金', 2: '预付款' };

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : def;
}

// ---- id 提取：只认「id 类键」的值（id / contractId / contract_id / apply_id …） ----
// 严禁裸数字扫描：金额 1100、单价 1000 曾被误匹配成 TT id 1100 / 流水 1000，产生查不到的假单据。
const collectIds = (s, box) => {
  const re = /(?:^|[^\w])((?:id)|(?:[A-Za-z_]+_id)|(?:[A-Za-z]+Id))["']?\s*[:=]\s*["']?(\d{4,9})/g;
  for (const mm of String(s || '').matchAll(re)) {
    const n = Number(mm[2]);
    if (n >= 1000 && n <= 999999999) box.add(n);
  }
};

// ---- 业务编号提取（HT 合同号 / CADS 申请单号 / POS 账单号 / LDS 提货单号），存 "kind:code" ----
const collectCodes = (s, box) => {
  const t = String(s || '');
  for (const mm of t.matchAll(/HT\d{8,}(?:-\d{2})?/g)) box.add('contract:' + mm[0]);
  for (const mm of t.matchAll(/CADS[A-Z0-9]{6,}/g)) box.add('tt:' + mm[0]);
  for (const mm of t.matchAll(/POS[A-Z0-9]{6,}/g)) box.add('pay:' + mm[0]);
  for (const mm of t.matchAll(/LDS[A-Z0-9]{6,}/g)) box.add('delivery:' + mm[0]);
};

async function enrich(manifestPath) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const cases = m.cases || [];
  const ids = new Set();
  const codes = new Set(); // 'kind:code'

  for (const c of cases) {
    for (const ci of c.created_ids || []) if (ci && ci.id) ids.add(Number(ci.id));
    for (const a of c.assertions || []) {
      collectIds(a.actual, ids);
      collectIds(a.expected, ids);
      collectIds(a.name, ids);
      collectCodes(a.actual, codes);
      collectCodes(a.expected, codes);
      collectCodes(a.name, codes);
    }
  }
  for (const [k, v] of Object.entries(m.created_ids || {})) {
    if (typeof v === 'number') ids.add(v);
    else if (v == null) delete m.created_ids[k];
  }
  // exec.log 里的「动态选定现成提货单 id=NNN no=NNN」——提货单是本轮选定操作对象（非新建），
  // 断言文本不含其 id，必须从日志补采，否则报告里看不到提货单号。
  const pickedDeliveries = []; // [{id,no,chain:'A'|'B'}]
  try {
    const logText = fs.readFileSync(path.join(path.dirname(manifestPath), 'exec.log'), 'utf8');
    for (const mm of logText.matchAll(/(B?链)?动态选定现成提货单[^:]*:\s*id=(\d+)\s+no=(\d+)/g)) {
      pickedDeliveries.push({ id: Number(mm[2]), no: mm[3], chain: mm[1] && mm[1].startsWith('B') ? 'B' : 'A' });
      ids.add(Number(mm[2]));
    }
  } catch { /* 无 exec.log 不阻断 */ }
  // 无 ID/编号时仍须走逐用例兜底（证据文件业务编号 / 请求指纹），不可提前 return

  const list = [...ids];
  const ph = list.map(() => '?').join(',');
  const conn = await mysql.createConnection(DB);
  const hits = new Map(); // id -> [ref]
  const push = (id, rec) => {
    const k = Number(id);
    if (!hits.has(k)) hits.set(k, []);
    const arr = hits.get(k);
    if (arr.find(x => x.kind === rec.kind && x.id === rec.id)) return;
    arr.push(rec);
  };

  const mainOf = (r) => r.customer_contract_code || r.contract_code || String(r.id);
  const contractRec = (r) => ({
    system: SYSTEM_CTRM,
    kind: '合同',
    id: Number(r.id),
    code: mainOf(r),
    code2: (r.customer_contract_code && r.contract_code && r.customer_contract_code !== r.contract_code) ? r.contract_code : null,
    status: CONTRACT_STATUS[r.status] || '',
    label: `合同 ${r.contract_code || r.id}${r.customer_contract_code ? `（客户编号 ${r.customer_contract_code}）` : ''}（id ${r.id}${Number(r.sales_type) === 2 ? ' · 销售镜像' : ''}）`,
  });
  function deliveryRec(r) {
    const sys = systemFor('delivery', r);
    return {
      system: sys,
      kind: '提货单',
      id: Number(r.id),
      code: r.delivery_no || String(r.id),
      code2: null,
      status: DELIVERY_STATUS[r.delivery_status] || '',
      label: `提货单 ${r.delivery_no || r.id}（${sys} · id ${r.id}${Number(r.sales_type) === 2 ? ' · 销售镜像' : ''}）`,
    };
  }
  function payRec(r) {
    return {
      system: SYSTEM_CTRM,
      kind: '账单',
      id: Number(r.id),
      code: r.pay_order_no || String(r.id),
      code2: r.customer_contract_code || r.contract_code || null,
      status: '',
      label: `账单 ${r.pay_order_no}（${PAY_TYPE[Number(r.ref_biz_type)] || '支付'} · 关联合同 ${r.contract_code || '-'} · id ${r.id}）`,
    };
  }

  const contractMap = new Map();
  const loadContracts = async (idArr) => {
    const arr = [...new Set(idArr.map(Number).filter(x => x > 0 && !contractMap.has(x)))];
    if (!arr.length) return;
    const p = arr.map(() => '?').join(',');
    const [rows] = await conn.query(
      `SELECT id, contract_code, customer_contract_code, sales_type, status FROM dbt_contract WHERE id IN (${p})`, arr);
    for (const r of rows) { contractMap.set(Number(r.id), r); push(r.id, contractRec(r)); }
  };

  // 按 id 取合同 / 提货单 / 账单 / 流水
  if (list.length) {
    const [cs] = await conn.query(
      `SELECT id, contract_code, customer_contract_code, sales_type, status FROM dbt_contract WHERE id IN (${ph})`, list);
    for (const r of cs) { contractMap.set(Number(r.id), r); push(r.id, contractRec(r)); }

    const [ds] = await conn.query(
      `SELECT id, delivery_no, delivery_status, source, sales_type FROM dbt_contract_delivery WHERE id IN (${ph})`, list);
    for (const r of ds) push(r.id, deliveryRec(r));

    const [ps] = await conn.query(
      `SELECT id, pay_order_no, ref_biz_type, contract_code, customer_contract_code FROM dbp_pay_order WHERE id IN (${ph})`, list);
    for (const r of ps) push(r.id, payRec(r));
  }

  // 申请单 TT（按 id）
  const ttRows = [];
  if (list.length) {
    const [tts] = await conn.query(
      `SELECT id, apply_no, apply_type, contract_id, source_contract_id FROM dbt_trade_ticket WHERE id IN (${ph})`, list);
    ttRows.push(...tts);
  }

  // 按业务编号反查（HT → 合同；CADS → 申请单；LDS → 提货单；POS → 账单）
  const byKind = (k) => [...codes].filter(x => x.startsWith(k + ':')).map(x => x.slice(k.length + 1));
  const codeOf = (k) => byKind(k);
  {
    const cc = codeOf('contract');
    if (cc.length) {
      const p = cc.map(() => '?').join(',');
      const [rows] = await conn.query(
        `SELECT id, contract_code, customer_contract_code, sales_type, status FROM dbt_contract WHERE contract_code IN (${p})`, cc);
      for (const r of rows) { contractMap.set(Number(r.id), r); push(r.id, contractRec(r)); }
    }
    const tc = codeOf('tt');
    if (tc.length) {
      const p = tc.map(() => '?').join(',');
      const [rows] = await conn.query(
        `SELECT id, apply_no, apply_type, contract_id, source_contract_id FROM dbt_trade_ticket WHERE apply_no IN (${p})`, tc);
      ttRows.push(...rows);
    }
    const dc = codeOf('delivery');
    if (dc.length) {
      const p = dc.map(() => '?').join(',');
      const [rows] = await conn.query(
        `SELECT id, delivery_no, delivery_status, source, sales_type FROM dbt_contract_delivery WHERE delivery_no IN (${p})`, dc);
      for (const r of rows) push(r.id, deliveryRec(r));
    }
    const pc = codeOf('pay');
    if (pc.length) {
      const p = pc.map(() => '?').join(',');
      const [rows] = await conn.query(
        `SELECT id, pay_order_no, ref_biz_type, contract_code, customer_contract_code FROM dbp_pay_order WHERE pay_order_no IN (${p})`, pc);
      for (const r of rows) push(r.id, payRec(r));
    }
  }

  // TT 关联合同（contract_id / source_contract_id）
  await loadContracts(ttRows.map(t => Number(t.contract_id) || Number(t.source_contract_id)));
  for (const t of ttRows) {
    const cid = Number(t.contract_id) || Number(t.source_contract_id);
    const ctr = contractMap.get(cid);
    const sub = TT_TYPE[Number(t.apply_type)] || '交易';
    push(t.id, {
      system: SYSTEM_CTRM,
      kind: '申请单',
      id: Number(t.id),
      code: ctr ? mainOf(ctr) : (t.apply_no || String(t.id)),
      code2: ctr ? t.apply_no : null,
      status: '',
      label: ctr
        ? `${sub}单 ${t.apply_no}（对应合同 ${ctr.contract_code} · id ${t.id}）`
        : `${sub}单 ${t.apply_no}（id ${t.id} · 无关联合同，可能未落库）`,
    });
  }

  // 变更流水 → 主编号取关联合同
  const txRows = [];
  if (list.length) {
    const [txs] = await conn.query(
      `SELECT id, contract_id, original_contract_id, apply_type FROM dbt_contract_transaction WHERE id IN (${ph})`, list);
    txRows.push(...txs);
  }
  await loadContracts(txRows.map(t => Number(t.contract_id) || Number(t.original_contract_id)));
  for (const t of txRows) {
    const cid = Number(t.contract_id) || Number(t.original_contract_id);
    const ctr = contractMap.get(cid);
    push(t.id, {
      system: SYSTEM_CTRM,
      kind: '变更流水',
      id: Number(t.id),
      code: ctr ? mainOf(ctr) : `流水#${t.id}`,
      code2: ctr ? `流水#${t.id}` : null,
      status: '',
      label: `变更流水 #${t.id}（${TX_TYPE[Number(t.apply_type)] || '类型' + t.apply_type} · 合同 ${ctr ? ctr.contract_code : cid || '-'}）`,
    });
  }

  await conn.end();

  // 按断言名称判断主类型，避免不同表 id 撞号时选错单据（TT 1833 与流水 1833 同号！）
  const prefer = (name, arr) => {
    const n = String(name || '');
    const order = [];
    if (/变更内容|变更记录|流水|change_context|溯源/.test(n)) order.push('变更流水');
    if (/账单|支付|保证金|预付款/.test(n)) order.push('账单');
    if (/提货/.test(n)) order.push('提货单');
    if (/申请|TT|修改单|变更单|审批|takeEffect|commit/i.test(n)) order.push('申请单');
    order.push('合同');
    for (const k of order) { const f = arr.find(x => x.kind === k); if (f) return f; }
    return arr[0];
  };

  let enriched = 0;
  const codeIndex = new Map();
  for (const arr of hits.values()) for (const rec of arr) {
    if (rec.code && !codeIndex.has(rec.code)) codeIndex.set(rec.code, rec);
    if (rec.code2 && !codeIndex.has(rec.code2)) codeIndex.set(rec.code2, rec);
  }
  const slim = (r) => ({ system: r.system, kind: r.kind, id: r.id, code: r.code, code2: r.code2 || null, label: r.label });

  for (const c of cases) {
    // 旧 refs 整体作废重建（旧版含裸数字误匹配，必须清掉）
    c.created_ids = (c.created_ids || []).filter(x => x && x.id);
    const caseRefs = new Map();
    for (const ci of c.created_ids) {
      const arr = hits.get(Number(ci.id));
      if (!arr || !arr.length) continue;
      const h = prefer(ci.kind, arr);
      ci.field = ci.field || ci.kind;   // 保留原始字段名（A1.tt_id 等）
      ci.label = h.label;
      ci.code = h.code;
      ci.code2 = h.code2 || null;
      ci.system = h.system;
      ci.table = h.kind;
      ci.kind = h.kind;                 // 显示用真实单据类型（合同/申请单/提货单…）
      caseRefs.set(h.label, h);
    }
    for (const a of c.assertions || []) {
      delete a.refs;
      const local = new Set();
      const localCodes = new Set();
      for (const src of [a.actual, a.expected, a.name]) { collectIds(src, local); collectCodes(src, localCodes); }
      const textOf = [a.actual, a.expected, a.name].map(s => String(s || '')).join(' ');
      const refs = [];
      for (const id of local) {
        const arr = hits.get(id);
        if (!arr || !arr.length) continue;
        const h = prefer(a.name, arr);
        if (!refs.find(x => x.label === h.label)) refs.push(h);
      }
      for (const cc of localCodes) {
        const rec = codeIndex.get(cc.split(':').pop());
        if (!rec) continue;
        const bare = cc.split(':').pop();
        if (!textOf.includes(bare)) continue;
        if (!refs.find(x => x.label === rec.label)) refs.push(rec);
      }
      if (refs.length) { a.refs = refs.slice(0, 4).map(slim); enriched++; }
      for (const r of refs) caseRefs.set(r.label, r);
    }
    if (caseRefs.size) {
      c.refs = [...caseRefs.values()].slice(0, 6).map(slim);
      // 用例级测试单号：主单据唯一锚点，证据门禁据此校验「每条用例有单号」
      const primary = prefer(c.name || c.case_id, c.refs);
      c.ticket = { code: primary.code, kind: primary.kind, id: primary.id, system: primary.system, label: primary.label };
    } else {
      delete c.refs;
      delete c.ticket;
    }
    // 无 DB 单据可回填的用例（纯参数校验/源码契约）：
    // 1) 先从本用例同名证据文件抽真实业务编号并反查 DB；
    // 2) 仍无业务单据则生成「请求/源码指纹」作为测试单号，指向真实证据内容，可离线复核。
    if (!c.ticket) {
      const dir = path.dirname(manifestPath);
      const cid = String(c.case_id || c.name || '');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.startsWith(cid + '-')).sort() : [];
      const text = files.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
      const localCodes = new Set();
      collectCodes(text, localCodes);
      let found = null;
      for (const cc of localCodes) {
        const bare = cc.split(':').pop();
        const rec = codeIndex.get(bare);
        if (rec) { found = rec; break; }
      }
      if (found) {
        const slim = (r) => ({ system: r.system, kind: r.kind, id: r.id, code: r.code, code2: r.code2 || null, label: r.label });
        c.ticket = { code: found.code, kind: found.kind, id: found.id, system: found.system, label: found.label };
        c.refs = [slim(found)];
      } else {
        const fp = crypto.createHash('sha256').update(text || cid).digest('hex').slice(0, 10);
        c.ticket = {
          code: `REQ:${fp}:${cid}`, kind: '请求指纹', system: 'CTRM', id: null,
          label: `证据指纹 ${fp}（${files.length ? files.join(', ') : '无证据文件'}）`,
        };
      }
    }
  }

  // 选定提货单挂到对应链路的提货用例（A5/A6/A7 ← A 链；B3/B4 ← B 链），标记 picked=本轮选定操作
  const attachPick = (caseIds, chain) => {
    const pick = pickedDeliveries.find(p => p.chain === chain);
    if (!pick) return;
    const arr = hits.get(pick.id);
    if (!arr || !arr.length) return;
    const rec = arr.find(x => x.kind === '提货单') || arr[0];
    for (const cid of caseIds) {
      const c = cases.find(x => x.case_id === cid);
      if (!c) continue;
      c.created_ids = c.created_ids || [];
      if (!c.created_ids.some(x => Number(x.id) === pick.id)) {
        c.created_ids.push({
          id: pick.id, kind: rec.kind, table: rec.kind, picked: true,
          label: rec.label, code: rec.code, code2: rec.code2 || null, system: rec.system,
        });
      }
      c.refs = c.refs || [];
      if (!c.refs.some(x => x.id === pick.id && x.kind === '提货单')) c.refs.unshift(slim(rec));
      c.refs = c.refs.slice(0, 6);
    }
  };
  attachPick(['A5', 'A6', 'A7'], 'A');
  attachPick(['B3', 'B4'], 'B');

  m.enriched_at = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(m, null, 1));
  return { manifestPath, enriched, ids: list.length, resolved: hits.size };
}

export async function enrichManifest(manifestPath) { return enrich(manifestPath); }

const isMain = (() => {
  try { return import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href; } catch { return false; }
})();

if (isMain) {
  const one = arg('manifest');
  const dir = arg('dir');
  const targets = [];
  if (one) targets.push(one);
  if (dir) {
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === 'manifest.json') targets.push(p);
      }
    };
    walk(dir);
  }
  if (!targets.length) { console.error('用法: --manifest <path> | --dir <dir>'); process.exit(1); }
  for (const t of targets) {
    const r = await enrich(t);
    console.log(`${path.relative(process.cwd(), t)}  断言补充单据 ${r.enriched ?? 0} 条 / 解析 id ${r.resolved ?? 0} 个`);
  }
}
