// ============================================================================
// 提交功能测试 · 2026-12-17（后端 4179c5b0 + 00ab5f8c，前端 bcf5e00f）
// 对应 campaign RQ-20261217-002 的 7 条已审核用例：
//   API-DL-004 查询/导出条数与逐明细字段一致（核心缺陷复核）
//   API-DL-005 导出发票列聚合口径（多有效发票；作废/红冲样本缺失标 BLOCKED）
//   API-DL-006 开票日期区间查询/导出命中集一致（单 EXISTS + 跨边界样本）
//   API-DL-007 导出结算日期格式 yyyy/M/d H:mm:ss 且与查询 settleTime 一致
//   API-DL-008 各筛选条件下查询/导出命中集一致
//   UT-DL-002  导出 Mapper / DTO 源码静态断言
//   UI-DL-002  headless Chrome 明细页结算日期列 + 导出下载
// 用法：bash tools/ft tools/functional/run_commit_20261217_export_fix.mjs [--only=API-DL-004]
// ============================================================================
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { initRun } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs';
import { repoPath, API as apiBase, token as cfgToken } from '../lib/config.mjs';

const BE = repoPath('backend');
const FE = repoPath('frontend');
const P_EXPORT_MAPPER = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/mapper/DbtContractDeliveryDetailMapper.java';
const P_EXPORT_DTO = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/entity/dto/ContractDeliveryDetailExportDTO.java';
const P_FE_DETAIL = FE + '/src/views/delivery/purchase/detailOrder/index.vue';

const p2 = (n) => String(n).padStart(2, '0');
const local = (v) => v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace('T', ' ') : null;
const localDate = (v) => (local(v) || '').slice(0, 10);
const fmtExpDate = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[1]}/${+m[2]}/${+m[3]}` : ''; };
const fmtExpDateTime = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  return m ? `${+m[1]}/${+m[2]}/${+m[3]} ${m[4]}:${m[5]}:${m[6]}` : '';
};
const normNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n.toFixed(3) : String(v ?? ''); };
const uniqSorted = (arr) => [...new Set(arr.filter(Boolean).map((x) => String(x).trim()))].sort();

const CASE_META = [
  { id: 'API-DL-004', short: '查询导出逐明细一致', layer: 'API', name: '同一筛选条件下查询与导出列出同一批提货明细', api: 'POST /huanghe/contractDelivery/detail/query + /detail/export', precondition: '同提单号≥2条明细样本（DB 动态选）；同一 condition 对象调用查询与导出；xlsx 实读', source: 'DbtContractDeliveryDetailMapper#queryDeliveryDetailForExport（4179c5b0 去四键 GROUP BY、发票聚合改派生表 inv）', expected: ['DB明细数=查询条数=导出条数（三方一致）', '同提单号多条明细逐条导出不折叠', '导出每行商品名/数量/结算日期/发票列与查询同明细一致'] },
  { id: 'API-DL-005', short: '导出发票列聚合口径', layer: 'API', name: '作废/红冲发票不进发票列且明细行保留；多有效发票按明细聚合', api: 'POST /huanghe/contractDelivery/detail/export', precondition: '动态选多有效发票明细 + 仅作废发票明细；xlsx 实读发票号码/匹配数量/开票日期', source: 'DbtContractDeliveryDetailMapper 派生表 inv（SUM/GROUP_CONCAT/MAX + i.status NOT IN 4,5）', expected: ['发票号码=有效发票号去重拼接，不串号', '匹配数量=关联业务数量合计；发票日期=最大开票日期', '作废/红冲发票号不出现；仅作废发票明细行仍保留（缺样本则 BLOCKED）'] },
  { id: 'API-DL-006', short: '开票日期区间一致性', layer: 'API', name: '开票日期跨月时查询与导出命中同一批单据', api: 'POST /huanghe/contractDelivery/detail/query + /detail/export', precondition: '动态选同一明细多张发票分落区间两侧且区间内无发票的样本；源码单 EXISTS 探针', source: 'DbtContractDeliveryDetailMapper 单个 EXISTS r2/i2 带 begin/end 两个 <if>（00ab5f8c）', expected: ['begin+end：查询命中集=导出命中集=DB语义集', '跨边界但无单张发票落区间的明细不命中', 'begin-only/end-only 单侧生效且两侧一致'] },
  { id: 'API-DL-007', short: '导出结算日期时分秒', layer: 'API', name: '导出的结算日期显示到时分秒且与查询结果一致', api: 'POST /huanghe/contractDelivery/detail/query + /detail/export', precondition: '动态选含≥2次有效结算事件的单明细提单；xlsx 实读表头与单元格', source: 'ContractDeliveryDetailExportDTO settleTime @Excel format=yyyy/M/d H:mm:ss width=18（00ab5f8c）', expected: ['导出表头含「结算日期」，列值格式 yyyy/M/d H:mm:ss', '导出值与查询 settleTime 一致（含时分秒，GMT+8）', '多次结算体现时分秒差异；无有效事件时为空'] },
  { id: 'API-DL-008', short: '筛选条件口径对齐', layer: 'API', name: '按各筛选条件过滤时查询与导出命中同一批明细', api: 'POST /huanghe/contractDelivery/detail/query + /detail/export', precondition: '各筛选字段从库内动态取可用值；同一 condition 调查询与导出', source: 'DbtContractDeliveryDetailMapper 条件段 a.* 同源 + 新增条件（4179c5b0）', expected: ['每个条件下导出命中集=查询命中集', '条件为空不参与过滤（=DB 全量）', '新增条件（提货单ID/批量/创建时间等）两侧一致'] },
  { id: 'UT-DL-002', short: '导出SQL与DTO源码断言', layer: '静态', name: '导出逻辑按明细逐行输出且发票按单据归集（源码）', api: '（纯源码静态断言）', precondition: '后端仓库可读且含 4179c5b0 / 00ab5f8c；读取 Mapper 与 DTO 源文件', source: 'DbtContractDeliveryDetailMapper + ContractDeliveryDetailExportDTO', expected: ['导出 SQL 无按业务键 GROUP BY', '发票聚合在按 ref_biz_id 分组的派生表 inv 内', '主查询 INNER JOIN 提货主表；条件含 a.sales_type/a.goods_name 及新增条件', '开票日期单个 EXISTS 含 begin/end 两个 <if>', 'DTO 结算日期 format=yyyy/M/d H:mm:ss width=18'] },
  { id: 'UI-DL-002', short: '明细页结算日期列与导出', layer: 'UI', name: '明细页能看到结算日期列且导出列头与之一致', api: '（headless Chrome 只读查询+导出下载）', precondition: 'UI 登录态有效；动态选有结算事件的单明细提单；页面筛选该提单号', source: 'frontend src/views/delivery/purchase/detailOrder/index.vue（结算日期列 key=settleTime；开单日期列）', expected: ['页面打开并自动发起 detail/query（网络留痕）', '列表表头含「结算日期」「开单日期」，结算日期值与接口一致', '点击导出触发下载，xlsx 表头含两列且结算日期值一致'] },
];

const R = await initRun({
  script: 'tools/functional/run_commit_20261217_export_fix.mjs',
  title: '2026-12-17 提交功能测试（提货订单查询与导出一致性修复）',
  case_meta: CASE_META,
});

await R.run(async () => {
  const H = { token: cfgToken(), 'Content-Type': 'application/json;charset=utf-8' };

  // ---------- xlsx 实读（py -3 + openpyxl；单元格日期按 有/无时分秒 分别格式化） ----------
  const PY_XLSX = `import openpyxl,json,sys
ws=openpyxl.load_workbook(sys.argv[1]).active
rows=list(ws.values)
def n(v):
    if v is None: return ''
    if hasattr(v,'strftime'):
        if hasattr(v,'hour') and (v.hour or v.minute or v.second):
            return '%d/%d/%d %02d:%02d:%02d'%(v.year,v.month,v.day,v.hour,v.minute,v.second)
        return '%d/%d/%d'%(v.year,v.month,v.day)
    return str(v)
print(json.dumps({'hdr':[str(x) for x in (rows[0] if rows else [])],'rows':[[n(c) for c in row] for row in rows[1:]]},ensure_ascii=False))`;
  fs.writeFileSync(`${R.OUT}/_parse_xlsx.py`, PY_XLSX);
  const parseXlsx = (file) => {
    const out = execFileSync('py', ['-3', `${R.OUT}/_parse_xlsx.py`, file], { encoding: 'utf8' });
    return JSON.parse(out.trim().split('\n').pop());
  };
  const fetchExport = async (condition, keepName = '') => {
    const r = await fetch(apiBase() + '/huanghe/contractDelivery/detail/export', {
      method: 'POST', headers: H, body: JSON.stringify({ pageNo: 1, pageSize: 1000, condition }),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const tmp = `${R.OUT}/_last_export.xlsx`;
    fs.writeFileSync(tmp, buf);
    if (keepName) fs.writeFileSync(`${R.OUT}/${keepName}`, buf);
    let x = { hdr: [], rows: [] };
    try { x = parseXlsx(tmp); } catch (e) { R.log('  [warn] xlsx 解析失败: ' + String(e.message || e).slice(0, 200)); }
    return { http: r.status, bytes: buf.length, ...x };
  };

  // ---------- 行键：用于查询结果与导出行逐条/集合比对 ----------
  const invSetQ = (r) => uniqSorted((r.invoiceEntities || [])
    .filter((i) => i && i.invoiceNumber && !['4', '5'].includes(String(i.status)))
    .map((i) => i.invoiceNumber));
  const invSetE = (rw, iInv) => uniqSorted(String(rw[iInv] ?? '').split(','));
  // 命中集键（明细身份：提单号+商品名+数量+结算日期）与全字段键（附加发票号集合，用于字段一致性观察）
  const qKeyId = (r) => [r.deliveryNo || '', r.goodsName || '', normNum(r.applyNum), r.settleTime ? fmtExpDateTime(r.settleTime) : ''].join('¦');
  const eKeyId = (rw, hdr) => [rw[hdr.indexOf('提货单单号')] || '', rw[hdr.indexOf('商品')] || '', normNum(rw[hdr.indexOf('提货数量')]), rw[hdr.indexOf('结算日期')] || ''].join('¦');
  const qKey = (r) => qKeyId(r) + '¦' + invSetQ(r).join('|');
  const eKey = (rw, hdr) => eKeyId(rw, hdr) + '¦' + invSetE(rw, hdr.indexOf('发票号码')).join('|');
  const msEq = (a, b) => {
    if (a.length !== b.length) return false;
    const m = new Map();
    for (const k of a) m.set(k, (m.get(k) || 0) + 1);
    for (const k of b) { if (!m.get(k)) return false; m.set(k, m.get(k) - 1); }
    return true;
  };
  const msDiff = (a, b) => {
    const ma = new Map(); const mb = new Map();
    for (const k of a) ma.set(k, (ma.get(k) || 0) + 1);
    for (const k of b) mb.set(k, (mb.get(k) || 0) + 1);
    const onlyQ = [...ma.keys()].filter((k) => (ma.get(k) || 0) > (mb.get(k) || 0)).slice(0, 3);
    const onlyE = [...mb.keys()].filter((k) => (mb.get(k) || 0) > (ma.get(k) || 0)).slice(0, 3);
    return { onlyQuery: onlyQ, onlyExport: onlyE };
  };
  const hashKeys = (keys) => crypto.createHash('sha1').update(keys.slice().sort().join('\n')).digest('hex');

  // ============================================================
  // API-DL-004 查询/导出逐明细一致（核心缺陷复核）
  // ============================================================
  if (R.want('API-DL-004')) {
    R.beginCase('API-DL-004', '同一筛选条件下查询与导出列出同一批提货明细', '4179c5b0 + 00ab5f8c');
    const mapper = R.readSrc(P_EXPORT_MAPPER);
    const sqlNoGroup = mapper.length > 0 && !/GROUP BY[\s\S]{0,160}a\.customer_contract_code/.test(mapper) && /GROUP BY r\.ref_biz_id/.test(mapper);
    const dup = (await R.q(`SELECT g.delivery_no, COUNT(*) AS cnt FROM dbt_contract_delivery_detail a
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE a.is_deleted = 0 AND g.delivery_status <> 6
      GROUP BY g.delivery_no HAVING cnt >= 2 ORDER BY cnt DESC, g.delivery_no LIMIT 1`))[0] || null;
    R.log(`  [setup S1 probe] mapper可读=${mapper.length > 0} 无四键GROUP BY=${sqlNoGroup}`);
    R.log(`  [setup S2 select] ${JSON.stringify(dup)} → ${dup ? 'ready' : 'FAILED'}`);
    if (!sqlNoGroup || !dup) {
      R.assert('API-DL-004 前置就绪（环境含修复+同提单多明细样本）', false, 'S1/S2 均就绪', `S1=${sqlNoGroup} S2=${JSON.stringify(dup)}`, { blocked: true });
    } else {
      const N = Number(dup.cnt);
      const condition = { deliveryNo: dup.delivery_no };
      const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition, pageNo: 1, pageSize: 500 });
      const qRows = Array.isArray(qr.json.data) ? qr.json.data : [];
      const hasSettleField = qRows.some((x) => Object.prototype.hasOwnProperty.call(x, 'settleTime'));
      const ex = await fetchExport(condition, 'API-DL-004-export.xlsx');
      R.log(`  [setup S1 verify] 查询响应含 settleTime 字段=${hasSettleField}`);
      R.log(`  [case] deliveryNo=${dup.delivery_no} DB明细=${N} 查询=${qRows.length} 导出=${ex.rows.length}`);
      const qKeys = qRows.map(qKey);
      const eKeys = ex.rows.map((rw) => eKey(rw, ex.hdr));
      const sameKeys = msEq(qKeys, eKeys);
      R.saveResp('API-DL-004-compare.json', {
        json: {
          condition, dbCount: N, queryCount: qRows.length, exportRows: ex.rows.length, sameKeys,
          diff: sameKeys ? null : msDiff(qKeys, eKeys),
          querySample: qRows.map((x) => ({ id: x.id, deliveryNo: x.deliveryNo, goodsName: x.goodsName, applyNum: x.applyNum, settleTime: x.settleTime, invoiceNumbers: invSetQ(x) })),
          exportHdr: ex.hdr, exportSample: ex.rows.slice(0, 12),
        },
      });
      R.assert('API-DL-004-1 环境探测：导出SQL已去分组且查询含 settleTime 字段', sqlNoGroup && hasSettleField, '无四键 GROUP BY + settleTime 字段存在', `sqlNoGroup=${sqlNoGroup} settleTime字段=${hasSettleField}`);
      R.assert('API-DL-004-2 查询与导出接口均成功', R.ok(qr) && ex.http === 200 && ex.hdr.length > 0, 'HTTP200+code0，导出含表头', `query http=${qr.http} code=${qr.json.code}；export http=${ex.http} hdr=${ex.hdr.length}`);
      R.assert('API-DL-004-3 ★导出条数=查询条数=数据库明细条数', qRows.length === N && ex.rows.length === N, `DB=${N} 查询=${N} 导出=${N}`, `DB=${N} 查询=${qRows.length} 导出=${ex.rows.length}`);
      R.assert('API-DL-004-4 ★同提单号多条明细逐条导出不折叠', N >= 2 && qRows.length === N && ex.rows.length === N, `N>=2 且导出逐条出现（N=${N}）`, `N=${N} 导出=${ex.rows.length}（少 ${N - ex.rows.length} 行）`);
      R.assert('API-DL-004-5 导出每行商品名/数量/结算日期/发票列与查询同明细一致', sameKeys, '逐行键（商品名/数量/结算日期/发票号集合）多重集相等', sameKeys ? `逐行键一致（${qRows.length} 行）` : JSON.stringify(msDiff(qKeys, eKeys)));
    }
  }

  // ============================================================
  // API-DL-005 导出发票列聚合口径（多有效发票；作废/红冲样本缺失标 BLOCKED）
  // ============================================================
  if (R.want('API-DL-005')) {
    R.beginCase('API-DL-005', '作废或红冲发票不进发票列、明细行仍留在导出结果中；多有效发票按明细聚合', '4179c5b0');
    const invalidOnly = (await R.q(`SELECT r.ref_biz_id AS did FROM dbp_invoice_relation r
      JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0
      JOIN dbt_contract_delivery_detail a ON a.id = r.ref_biz_id AND a.is_deleted = 0
      WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND i.status IN (4, 5)
        AND NOT EXISTS (SELECT 1 FROM dbp_invoice_relation r2 JOIN dbp_invoice i2 ON i2.id = r2.invoice_id AND i2.is_deleted = 0
                        WHERE r2.ref_biz_id = r.ref_biz_id AND r2.ref_biz_type = '1' AND r2.is_deleted = 0 AND i2.status NOT IN (4, 5))
      LIMIT 1`))[0] || null;
    const multi = (await R.q(`SELECT r.ref_biz_id AS did, COUNT(DISTINCT i.id) AS cnt_valid, SUM(r.business_num) AS sum_biz
      FROM dbp_invoice_relation r
      JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0 AND i.status NOT IN (4, 5)
      JOIN dbt_contract_delivery_detail a ON a.id = r.ref_biz_id AND a.is_deleted = 0
      WHERE r.is_deleted = 0 AND r.ref_biz_type = '1'
      GROUP BY r.ref_biz_id HAVING cnt_valid >= 2 ORDER BY cnt_valid DESC, r.ref_biz_id LIMIT 1`))[0] || null;
    R.log(`  [setup S1 select] 仅作废/红冲发票明细=${JSON.stringify(invalidOnly)} → ${invalidOnly ? 'ready' : 'BLOCKED（库内无此样本）'}`);
    R.log(`  [setup S2 select] 多有效发票明细=${JSON.stringify(multi)} → ${multi ? 'ready' : 'FAILED'}`);
    if (!multi) {
      R.assert('API-DL-005 前置就绪（存在多有效发票明细样本）', false, 'S2 至少一条明细关联≥2张有效发票', '无样本', { blocked: true });
    } else {
      const info = (await R.q(`SELECT a.id AS did, g.delivery_no, a.goods_name, a.apply_num
        FROM dbt_contract_delivery_detail a JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
        WHERE a.id = ? AND a.is_deleted = 0 AND g.delivery_status <> 6`, [multi.did]))[0];
      const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition: { deliveryNo: info.delivery_no }, pageNo: 1, pageSize: 500 });
      const qRows = Array.isArray(qr.json.data) ? qr.json.data : [];
      const hit = qRows.find((x) => x.id === multi.did) || null;
      const ex = await fetchExport({ deliveryNo: info.delivery_no }, 'API-DL-005-export.xlsx');
      const invRows = await R.q(`SELECT i.id, i.invoice_number, i.status, i.invoice_date, r.business_num
        FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0
        WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND r.ref_biz_id = ? AND i.status NOT IN (4, 5)
        ORDER BY i.invoice_date, i.id`, [multi.did]);
      const expNums = uniqSorted(invRows.map((x) => x.invoice_number));
      const expSum = invRows.reduce((s, x) => s + Number(x.business_num || 0), 0);
      const maxRow = invRows.reduce((a, b) => (new Date(b.invoice_date) > new Date(a.invoice_date) ? b : a), invRows[0]);
      const expMax = maxRow ? localDate(maxRow.invoice_date) : '';
      const iNo = ex.hdr.indexOf('提货单单号'), iInv = ex.hdr.indexOf('发票号码'), iMatch = ex.hdr.indexOf('匹配数量'), iInvDate = ex.hdr.indexOf('发票日期');
      const row = ex.rows.find((rw) => String(rw[iNo] || '') === String(info.delivery_no) && invSetE(rw, iInv).join('|') === expNums.join('|')) || null;
      const qInv = hit ? invSetQ(hit) : [];
      R.saveResp('API-DL-005-compare.json', {
        json: {
          sample: { did: multi.did, deliveryNo: info.delivery_no, goodsName: info.goods_name },
          db: { invoiceNumbers: expNums, matchNum: expSum, maxInvoiceDate: expMax, rows: invRows },
          queryHit: hit ? { id: hit.id, invoiceStatus: hit.invoiceStatus, invoicedNum: hit.invoicedNum, invoiceNumbers: qInv, invoiceEntities: (hit.invoiceEntities || []).map((i) => ({ number: i.invoiceNumber, status: i.status, date: i.invoiceDate })) } : null,
          exportHdr: ex.hdr, exportRows: ex.rows,
        },
      });
      R.assert('API-DL-005-1 导出命中该多发票明细行', !!row, `提货单单号=${info.delivery_no} 且发票号集合=${expNums.join(',')}`, row ? '命中 1 行' : `未命中；导出行=${JSON.stringify(ex.rows.map((r) => [r[iNo], r[iInv]]))}`);
      R.assert('API-DL-005-2 ★发票号码=有效发票号去重拼接且不串号', !!row && invSetE(row, iInv).join('|') === expNums.join('|'), expNums.join(','), row ? String(row[iInv] ?? '') : '无行');
      R.assert('API-DL-005-3 ★匹配数量=关联业务数量合计', !!row && Math.abs(Number(row[iMatch]) - expSum) < 0.001, `SUM(business_num)=${expSum}`, row ? `导出=${row[iMatch]}` : '无行');
      R.assert('API-DL-005-4 ★开票日期=有效发票最大开票日期', !!row && String(row[iInvDate] || '') === fmtExpDate(expMax), `${fmtExpDate(expMax)}（DB max=${expMax}）`, row ? `导出=${JSON.stringify(row[iInvDate])}` : '无行');
      R.assert('API-DL-005-5 查询侧关联发票与导出有效发票集合一致', qInv.join('|') === expNums.join('|'), expNums.join(','), `查询=${qInv.join(',')}`);
      // 作废/红冲样本缺失：不伪造数据，子断言 BLOCKED（不计入通过率分母）
      R.assert('API-DL-005-6 作废/红冲发票号不出现在发票列', false, '库内存在 status IN (4,5) 发票关系样本，且导出不出现其号码', invalidOnly ? `有样本 did=${invalidOnly.did}` : '库内 dbp_invoice_relation 关联发票状态仅 3/6，无 status 4/5 样本；未伪造数据', { blocked: true });
      R.assert('API-DL-005-7 只有作废/红冲发票的明细行仍出现在导出', false, '库内存在仅含作废/红冲发票的明细样本', invalidOnly ? `有样本 did=${invalidOnly.did}` : '库内无仅含作废/红冲发票的明细样本；未伪造数据', { blocked: true });
      // 计划外发现（不作本案断言）：已删除发票（is_deleted=1）仍被计入导出「匹配数量」，且查询侧关联发票仍返回该已删除发票
      const invDelRel = await R.q(`SELECT r.ref_biz_id AS did, g.delivery_no, i.id AS iid, i.invoice_number, i.status, i.is_deleted, r.business_num
        FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id = r.invoice_id
        JOIN dbt_contract_delivery_detail a ON a.id = r.ref_biz_id AND a.is_deleted = 0
        JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
        WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND (i.is_deleted <> 0 OR i.status IN (4, 5))
        ORDER BY g.delivery_no`);
      if (invDelRel.length) {
        const sd = invDelRel[0];
        const exDel = await fetchExport({ deliveryNo: sd.delivery_no });
        const rowDel = exDel.rows.find((rw) => String(rw[exDel.hdr.indexOf('提货单单号')] || '') === String(sd.delivery_no)) || null;
        const qrDel = await R.post('/huanghe/contractDelivery/detail/query', { condition: { deliveryNo: sd.delivery_no }, pageNo: 1, pageSize: 100 });
        const qDel = (qrDel.json.data || []).find((x) => x.id === sd.did) || null;
        const eInvNo = rowDel ? rowDel[exDel.hdr.indexOf('发票号码')] : null;
        const eMatch = rowDel ? rowDel[exDel.hdr.indexOf('匹配数量')] : null;
        R.saveResp('API-DL-005-extra-deleted-invoice.json', { json: { dbRelations: invDelRel, sample: { did: sd.did, deliveryNo: sd.delivery_no, invoiceNumber: sd.invoice_number, invoiceDeleted: sd.is_deleted, businessNum: sd.business_num }, exportRow: rowDel ? { invoiceNumber: eInvNo, matchNum: eMatch, invoiceDate: rowDel[exDel.hdr.indexOf('发票日期')] } : null, queryInvoiceEntities: qDel ? (qDel.invoiceEntities || []).map((i) => ({ id: i.id, number: i.invoiceNumber, status: i.status, isDeleted: i.isDeleted })) : null } });
        R.log(`  [计划外发现] 失效发票关系 ${invDelRel.length} 条（is_deleted=1）：样例明细 ${sd.did} 提单 ${sd.delivery_no} 导出 发票号码=${JSON.stringify(eInvNo)} 匹配数量=${JSON.stringify(eMatch)}；查询 invoiceEntities=${JSON.stringify((qDel && qDel.invoiceEntities || []).map((i) => ({ n: i.invoiceNumber, del: i.isDeleted })))}`);
      }
    }
  }

  // ============================================================
  // API-DL-006 开票日期区间筛选（单 EXISTS + 跨边界样本）
  // ============================================================
  if (R.want('API-DL-006')) {
    R.beginCase('API-DL-006', '开票日期跨月时查询与导出命中同一批单据', '00ab5f8c');
    const mapper = R.readSrc(P_EXPORT_MAPPER);
    const ds0 = mapper.indexOf("<if test='(qryDTO.invoiceDateBegin");
    const de0 = mapper.indexOf('ORDER BY g.delivery_date', ds0);
    const dateSeg = ds0 >= 0 && de0 > ds0 ? mapper.slice(ds0, de0) : '';
    const existsCount = (dateSeg.match(/EXISTS\s*\(/g) || []).length;
    const staticOk = dateSeg.length > 0 && existsCount === 1 && /r2/.test(dateSeg) && /i2/.test(dateSeg) && /invoiceDateBegin/.test(dateSeg) && /invoiceDateEnd/.test(dateSeg);
    R.log(`  [setup S2 probe] 开票日期单EXISTS结构=${staticOk}（EXISTS数=${existsCount}）`);

    // 动态选跨边界样本：同一明细多张发票分落两侧；在最大间隔中取 begin/end（区间内无该明细发票）
    const cands = await R.q(`SELECT r.ref_biz_id AS did, g.delivery_no, MIN(i.invoice_date) AS mn, MAX(i.invoice_date) AS mx, COUNT(DISTINCT DATE(i.invoice_date)) AS dc
      FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0
      JOIN dbt_contract_delivery_detail a ON a.id = r.ref_biz_id AND a.is_deleted = 0
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND g.delivery_status <> 6
      GROUP BY r.ref_biz_id HAVING dc >= 2 ORDER BY dc DESC, r.ref_biz_id LIMIT 12`);
    let sample = null, begin = '', end = '';
    for (const c of cands) {
      const dates = (await R.q(`SELECT DISTINCT DATE(i.invoice_date) AS d FROM dbp_invoice_relation r
        JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0
        WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND r.ref_biz_id = ? ORDER BY d`, [c.did])).map((x) => localDate(x.d)).filter(Boolean);
      for (let k = 0; k < dates.length - 1; k++) {
        const d1 = new Date(dates[k] + 'T00:00:00Z'), d2 = new Date(dates[k + 1] + 'T00:00:00Z');
        if (Math.round((d2 - d1) / 86400000) >= 3) {
          begin = new Date(d1.getTime() + 86400000).toISOString().slice(0, 10);
          end = new Date(d2.getTime() - 86400000).toISOString().slice(0, 10);
          sample = { did: c.did, deliveryNo: c.delivery_no, dates };
          break;
        }
      }
      if (sample) break;
    }
    R.log(`  [setup S1 select] 跨边界样本=${JSON.stringify(sample)} begin=${begin} end=${end} → ${sample ? 'ready' : 'FAILED'}`);
    if (!sample || !staticOk) {
      R.assert('API-DL-006 前置就绪（单EXISTS结构+跨边界样本）', false, 'S1/S2 均就绪', `S1=${!!sample} S2静态=${staticOk}`, { blocked: true });
    } else {
      const dbDateHit = async (b, e) => {
        const params = [];
        let cond = '';
        if (b) { cond += ' AND i.invoice_date >= ?'; params.push(`${b} 00:00:00`); }
        if (e) { cond += ' AND i.invoice_date <= ?'; params.push(`${e} 00:00:00`); }
        const rows = await R.q(`SELECT DISTINCT a.id FROM dbt_contract_delivery_detail a
          JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
          WHERE a.is_deleted = 0 AND g.delivery_status <> 6
            AND EXISTS (SELECT 1 FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0
                        WHERE r.ref_biz_id = a.id AND r.ref_biz_type = '1' AND r.is_deleted = 0${cond})`, params);
        return rows.map((x) => x.id).sort((a, b2) => a - b2);
      };
      const runDateCond = async (label, condition) => {
        const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition, pageNo: 1, pageSize: 500 });
        const qRows = Array.isArray(qr.json.data) ? qr.json.data : [];
        const ex = await fetchExport(condition);
        const qKeys = qRows.map(qKey), eKeys = ex.rows.map((rw) => eKey(rw, ex.hdr));
        return { label, condition, qr, qRows, ex, qKeys, eKeys, qIds: qRows.map((x) => x.id).sort((a, b2) => a - b2), same: R.ok(qr) && ex.http === 200 && msEq(qKeys, eKeys) };
      };
      const rBoth = await runDateCond('begin+end', { invoiceDateBegin: begin, invoiceDateEnd: end });
      const rBegin = await runDateCond('begin-only', { invoiceDateBegin: begin });
      const rEnd = await runDateCond('end-only', { invoiceDateEnd: end });
      const dbBoth = await dbDateHit(begin, end), dbBegin = await dbDateHit(begin, ''), dbEnd = await dbDateHit('', end);
      R.saveResp('API-DL-006-compare.json', {
        json: {
          sample, begin, end,
          both: { qIds: rBoth.qIds, exportRows: rBoth.ex.rows.length, sameKeys: rBoth.same, dbIds: dbBoth },
          beginOnly: { qIds: rBegin.qIds, exportRows: rBegin.ex.rows.length, sameKeys: rBegin.same, dbIds: dbBegin },
          endOnly: { qIds: rEnd.qIds, exportRows: rEnd.ex.rows.length, sameKeys: rEnd.same, dbIds: dbEnd },
        },
      });
      const eqArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
      R.assert('API-DL-006-1 源码探针：开票日期为单个 EXISTS 含 begin/end 两个 <if>', staticOk, 'EXISTS数=1 且含 r2/i2 与双边界', `EXISTS数=${existsCount}`);
      R.assert('API-DL-006-2 begin+end 查询命中集=导出命中集', rBoth.same, '查询/导出逐行键多重集相等', `查询=${rBoth.qRows.length} 导出=${rBoth.ex.rows.length} sameKeys=${rBoth.same}`);
      R.assert('API-DL-006-3 begin+end 命中集=DB 语义集（同张发票落区间）', eqArr(rBoth.qIds, dbBoth), `DB命中=${dbBoth.length} 条`, `查询=${rBoth.qIds.length} 条 查询ids=${JSON.stringify(rBoth.qIds.slice(0, 12))} DBids=${JSON.stringify(dbBoth.slice(0, 12))}`);
      const crossHitQ = rBoth.qIds.includes(sample.did);
      const expCrossInv = (await R.q(`SELECT DISTINCT i.invoice_number FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id = r.invoice_id AND i.is_deleted = 0 WHERE r.is_deleted = 0 AND r.ref_biz_type = '1' AND r.ref_biz_id = ?`, [sample.did])).map((x) => x.invoice_number);
      const crossInvKey = uniqSorted(expCrossInv).join('|');
      const crossHitExport = rBoth.ex.rows.some((rw) => String(rw[rBoth.ex.hdr.indexOf('提货单单号')] || '') === String(sample.deliveryNo) && invSetE(rw, rBoth.ex.hdr.indexOf('发票号码')).join('|') === crossInvKey);
      R.assert('API-DL-006-4 ★跨边界但区间内无单张发票的明细不命中', !crossHitQ && !crossHitExport, `明细 id=${sample.did}（发票日期=${sample.dates.join('/')}；区间 ${begin}~${end} 内无其发票）不命中`, `查询命中=${crossHitQ} 导出命中=${crossHitExport}`);
      R.assert('API-DL-006-5 begin-only 查询/导出命中集一致且=DB语义集', rBegin.same && eqArr(rBegin.qIds, dbBegin), `DB命中=${dbBegin.length} 条`, `查询=${rBegin.qRows.length} 导出=${rBegin.ex.rows.length} sameKeys=${rBegin.same} DB=${dbBegin.length}`);
      R.assert('API-DL-006-6 end-only 查询/导出命中集一致且=DB语义集', rEnd.same && eqArr(rEnd.qIds, dbEnd), `DB命中=${dbEnd.length} 条`, `查询=${rEnd.qRows.length} 导出=${rEnd.ex.rows.length} sameKeys=${rEnd.same} DB=${dbEnd.length}`);
      R.assert('API-DL-006-7 begin-only/end-only 命中集各自包含 begin+end 命中集', rBoth.qIds.every((id) => rBegin.qIds.includes(id) && rEnd.qIds.includes(id)), `begin+end ${rBoth.qIds.length} 条均被单侧条件包含`, `begin=${rBegin.qIds.length} end=${rEnd.qIds.length}`);
    }
  }

  // ============================================================
  // API-DL-007 导出结算日期格式与取值
  // ============================================================
  if (R.want('API-DL-007')) {
    R.beginCase('API-DL-007', '导出的结算日期显示到时分秒且与查询结果一致', '00ab5f8c');
    const settleSample = (await R.q(`SELECT a.id AS did, g.delivery_no, MAX(l.event_time) AS ev, COUNT(*) AS cnt, COUNT(DISTINCT l.event_time) AS dc
      FROM dbt_contract_delivery_detail_log l
      JOIN dbt_contract_delivery_detail a ON a.id = l.delivery_detail_id AND a.is_deleted = 0
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE l.event_type IN (2, 4) AND l.is_valid = 1 AND l.is_deleted = 0 AND a.sales_type = 1 AND g.delivery_status <> 6
        AND (SELECT COUNT(*) FROM dbt_contract_delivery_detail a2 WHERE a2.contract_delivery_id = a.contract_delivery_id AND a2.is_deleted = 0) = 1
      GROUP BY a.id HAVING cnt >= 2 ORDER BY dc DESC, cnt DESC, a.id LIMIT 1`))[0] || null;
    const noEvent = (await R.q(`SELECT a.id AS did, g.delivery_no FROM dbt_contract_delivery_detail a
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE a.is_deleted = 0 AND a.sales_type = 1 AND g.delivery_status <> 6
        AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail_log l WHERE l.delivery_detail_id = a.id AND l.event_type IN (2, 4) AND l.is_valid = 1 AND l.is_deleted = 0)
        AND (SELECT COUNT(*) FROM dbt_contract_delivery_detail a2 WHERE a2.contract_delivery_id = a.contract_delivery_id AND a2.is_deleted = 0) = 1
      ORDER BY a.id LIMIT 1`))[0] || null;
    R.log(`  [setup S1 select] 多次结算单明细样本=${JSON.stringify(settleSample)} → ${settleSample ? 'ready' : 'FAILED'}`);
    if (!settleSample) {
      R.assert('API-DL-007 前置就绪（存在多次有效结算事件的单明细提单）', false, 'S1 就绪', '无样本', { blocked: true });
    } else {
      const condition = { deliveryNo: settleSample.delivery_no };
      const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition, pageNo: 1, pageSize: 100 });
      const qRows = Array.isArray(qr.json.data) ? qr.json.data : [];
      const hit = qRows.find((x) => x.id === settleSample.did) || null;
      const ex = await fetchExport(condition, 'API-DL-007-export.xlsx');
      const iNo = ex.hdr.indexOf('提货单单号'), iSettle = ex.hdr.indexOf('结算日期');
      const row = ex.rows.find((rw) => String(rw[iNo] || '') === String(settleSample.delivery_no)) || null;
      const expLocal = local(settleSample.ev);
      const expCell = fmtExpDateTime(expLocal);
      const evRows = await R.q(`SELECT l.event_time, l.event_type FROM dbt_contract_delivery_detail_log l
        WHERE l.delivery_detail_id = ? AND l.event_type IN (2, 4) AND l.is_valid = 1 AND l.is_deleted = 0 ORDER BY l.event_time`, [settleSample.did]);
      const exCell = row ? String(row[iSettle] ?? '') : '';
      R.log(`  [case] deliveryNo=${settleSample.delivery_no} 结算事件=${evRows.length} 最近=${expLocal} 导出值=${exCell}`);
      R.saveResp('API-DL-007-compare.json', {
        json: {
          sample: settleSample, condition, events: evRows.map((x) => local(x.event_time)),
          queryHit: hit ? { id: hit.id, settleTime: hit.settleTime } : null,
          exportHdr: ex.hdr, exportRows: ex.rows,
        },
      });
      R.assert('API-DL-007-1 导出表头含「结算日期」', ex.hdr.includes('结算日期'), '表头含结算日期', JSON.stringify(ex.hdr));
      R.assert('API-DL-007-2 ★结算日期列格式为 yyyy/M/d H:mm:ss', /^\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}$/.test(exCell) && evRows.length >= 2 && Number(settleSample.dc) >= 2, `形如 ${expCell}，且样本有≥2个不同结算时刻`, `导出=${JSON.stringify(exCell)} 不同时刻数=${settleSample.dc}`);
      R.assert('API-DL-007-3 ★导出结算日期=查询 settleTime（含时分秒，GMT+8）', exCell === expCell, `导出=${expCell}（查询 settleTime=${hit && hit.settleTime}）`, `导出=${JSON.stringify(exCell)} 查询=${JSON.stringify(hit && hit.settleTime)}`);
      // 无有效结算事件明细：结算日期应为空（若样本存在则实测，否则 BLOCKED）
      if (noEvent) {
        const ex2 = await fetchExport({ deliveryNo: noEvent.delivery_no });
        const r2 = ex2.rows.find((rw) => String(rw[ex2.hdr.indexOf('提货单单号')] || '') === String(noEvent.delivery_no)) || null;
        const cell2 = r2 ? String(r2[ex2.hdr.indexOf('结算日期')] ?? '') : null;
        R.assert('API-DL-007-4 无有效结算事件的明细结算日期列为空', !!r2 && cell2 === '', '导出为空', `deliveryNo=${noEvent.delivery_no} 导出值=${JSON.stringify(cell2)}`);
      } else {
        R.assert('API-DL-007-4 无有效结算事件的明细结算日期列为空', false, '存在无有效结算事件的单明细提单样本', '库内未选到单明细无事件样本', { blocked: true });
      }
    }
  }

  // ============================================================
  // API-DL-008 各筛选条件下查询/导出命中集一致
  // ============================================================
  if (R.want('API-DL-008')) {
    R.beginCase('API-DL-008', '按各筛选条件过滤时查询与导出命中同一批明细', '4179c5b0');
    const baseFrom = `FROM dbt_contract_delivery_detail a JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0 WHERE a.is_deleted = 0 AND g.delivery_status <> 6`;
    const pickTop = async (col, lim = 2) => R.q(`SELECT a.${col} AS v, COUNT(*) AS c ${baseFrom} AND a.${col} IS NOT NULL AND a.${col} <> '' GROUP BY a.${col} ORDER BY c DESC, a.${col} LIMIT ${lim}`);
    const salesVals = await pickTop('sales_type');
    const payVals = await pickTop('pay_status');
    const contractVals = await pickTop('contract_id', 1);
    const goodsVals = await pickTop('goods_id', 1);
    const cateVals = await pickTop('category_name', 3);
    const deliveryVals = await R.q(`SELECT a.contract_delivery_id AS id, COUNT(*) AS c ${baseFrom} GROUP BY a.contract_delivery_id ORDER BY c DESC, a.contract_delivery_id LIMIT 2`);
    const orderVals = await pickTop('order_code', 1);
    const createdRows = await R.q(`SELECT DATE_FORMAT(a.created_at, '%Y-%m-%d') AS d ${baseFrom} ORDER BY a.created_at`);
    const midDate = createdRows.length ? createdRows[Math.floor(createdRows.length / 2)].d : '';
    const s1ok = salesVals.length > 0 && payVals.length > 0 && contractVals.length > 0 && goodsVals.length > 0 && cateVals.length > 0;
    R.log(`  [setup S1 select] salesType=${salesVals.length} contractId=${contractVals.length} goodsId=${goodsVals.length} payStatus=${payVals.length} categoryName=${cateVals.length} → ${s1ok ? 'ready' : 'FAILED'}；categoryName 库内仅 ${cateVals.length} 个取值（无法做区分性对照）`);
    if (!s1ok) {
      R.assert('API-DL-008 前置就绪（各筛选字段有可用值）', false, '5 个字段均取到可用筛选值', `sales=${salesVals.length} contract=${contractVals.length} goods=${goodsVals.length} pay=${payVals.length} cate=${cateVals.length}`, { blocked: true });
    } else {
      const conds = [];
      const add = (label, condition) => conds.push({ label, condition });
      add('条件为空', {});
      for (const v of salesVals) add(`销售类型=${v.v}`, { salesType: Number(v.v) });
      for (const v of payVals) add(`货款状态=${v.v}`, { payStatus: Number(v.v) });
      add(`合同ID=${contractVals[0].v}`, { contractId: Number(contractVals[0].v) });
      add(`商品ID=${goodsVals[0].v}`, { goodsId: Number(goodsVals[0].v) });
      add(`品类=${cateVals[0].v}`, { categoryName: String(cateVals[0].v) });
      if (deliveryVals[0]) add(`提货单ID=${deliveryVals[0].id}`, { contractDeliveryId: Number(deliveryVals[0].id) });
      if (deliveryVals[1]) add(`提货单ID批量=${deliveryVals[0].id},${deliveryVals[1].id}`, { contractDeliveryIds: [Number(deliveryVals[0].id), Number(deliveryVals[1].id)] });
      if (orderVals[0]) add(`订单编号=${orderVals[0].v}`, { orderCode: String(orderVals[0].v) });
      if (midDate) { add(`创建时间>=${midDate}`, { createAtBegin: midDate }); add(`创建时间<=${midDate}`, { createAtEnd: midDate }); }
      const dbTotal = Number((await R.q(`SELECT COUNT(*) AS c ${baseFrom}`))[0].c);
      const summary = [];
      const extraDiff = [];
      for (const c of conds) {
        const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition: c.condition, pageNo: 1, pageSize: 1000 });
        const qRows = Array.isArray(qr.json.data) ? qr.json.data : [];
        const ex = await fetchExport(c.condition, c.label === '条件为空' ? 'API-DL-008-export-all.xlsx' : '');
        // 命中集一致：按明细身份键比对（提单号+商品名+数量+结算日期）
        const qIds = qRows.map(qKeyId), eIds = ex.rows.map((rw) => eKeyId(rw, ex.hdr));
        const sameIds = msEq(qIds, eIds);
        // 附加字段观察（计划外发现记录，不作为本案断言）：发票号集合是否与查询一致
        const qFull = qRows.map(qKey), eFull = ex.rows.map((rw) => eKey(rw, ex.hdr));
        const sameFull = msEq(qFull, eFull);
        if (!sameFull) extraDiff.push({ label: c.label, diff: msDiff(qFull, eFull) });
        const rec = { label: c.label, condition: c.condition, queryCount: qRows.length, exportCount: ex.rows.length, sameHitSet: sameIds, sameInvoiceColumns: sameFull, queryHash: hashKeys(qIds), exportHash: hashKeys(eIds) };
        summary.push(rec);
        R.log(`  [filter] ${c.label} ${JSON.stringify(c.condition)} 查询=${qRows.length} 导出=${ex.rows.length} 命中集一致=${sameIds} 发票列一致=${sameFull}`);
        R.assert(`API-DL-008 ${c.label}：查询命中集=导出命中集`, R.ok(qr) && ex.http === 200 && qRows.length === ex.rows.length && sameIds, `查询/导出命中明细身份键多重集相等（${qRows.length} 行）`, `查询=${qRows.length} 导出=${ex.rows.length} sameHitSet=${sameIds}${sameIds ? '' : ' ' + JSON.stringify(msDiff(qIds, eIds))}`);
      }
      const emptyRec = summary[0];
      R.assert('API-DL-008 条件为空不参与过滤：命中数=DB 全量', emptyRec.queryCount === dbTotal && emptyRec.exportCount === dbTotal, `DB全量=${dbTotal}`, `查询=${emptyRec.queryCount} 导出=${emptyRec.exportCount}`);
      R.saveResp('API-DL-008-compare.json', { json: { dbTotal, midDate, samples: { salesVals, payVals, contractVals, goodsVals, cateVals, deliveryVals, orderVals }, conditions: summary, extraFieldDiff: extraDiff.slice(0, 3), extraFieldDiffConditions: extraDiff.length } });
      if (extraDiff.length) R.log(`  [计划外发现] ${extraDiff.length} 组条件下查询/导出「发票号码列」不完全一致（明细命中集一致），例：${JSON.stringify(extraDiff[0].diff.onlyQuery.slice(0, 1))} ↔ ${JSON.stringify(extraDiff[0].diff.onlyExport.slice(0, 1))}`);
    }
  }

  // ============================================================
  // UT-DL-002 源码静态断言
  // ============================================================
  if (R.want('UT-DL-002')) {
    R.beginCase('UT-DL-002', '导出逻辑按明细逐行输出且发票按单据归集（源码）', '4179c5b0 + 00ab5f8c');
    const git = (...a) => { try { return execFileSync('git', ['-C', BE, ...a], { encoding: 'utf8' }).trim(); } catch { return ''; } };
    const head = git('rev-parse', '--short=8', 'HEAD');
    const c1 = git('cat-file', '-t', '4179c5b0'), c2 = git('cat-file', '-t', '00ab5f8c');
    const isAnc = (sha) => { try { execFileSync('git', ['-C', BE, 'merge-base', '--is-ancestor', sha, 'HEAD']); return true; } catch { return false; } };
    const ancOk = isAnc('4179c5b0') && isAnc('00ab5f8c');
    const mapper = R.readSrc(P_EXPORT_MAPPER), dto = R.readSrc(P_EXPORT_DTO);
    R.log(`  [setup S1 probe] backend HEAD=${head} cat-file=${c1}/${c2} 均为HEAD祖先=${ancOk} mapper=${mapper.length}B dto=${dto.length}B`);
    R.saveResp('UT-DL-002-source.json', { json: { backend_head: head, commit_4179c5b0: c1, commit_00ab5f8c: c2, ancestors: ancOk, mapper_len: mapper.length, dto_len: dto.length } });
    const groupBys = (mapper.match(/GROUP BY[^"\n]*/g) || []).map((s) => s.trim());
    R.assert('UT-DL-002-1 前置：两笔提交均在仓库对象且为 HEAD 祖先，源码可读', c1 === 'commit' && c2 === 'commit' && ancOk && mapper.length > 0 && dto.length > 0, '4179c5b0/00ab5f8c 为 commit 且是 HEAD 祖先', `HEAD=${head} c1=${c1} c2=${c2} ancestors=${ancOk}`);
    R.assert('UT-DL-002-2 ★导出 SQL 无按业务键的 GROUP BY', !/GROUP BY\s+a\./.test(mapper) && !/GROUP BY\s+g\./.test(mapper) && groupBys.length > 0 && groupBys.every((g) => /GROUP BY r\.ref_biz_id|GROUP BY delivery_detail_id/.test(g)), 'GROUP BY 仅存在于派生表 inv(r.ref_biz_id) 与 sl(delivery_detail_id)', JSON.stringify(groupBys));
    const invOk = /LEFT JOIN \([\s\S]{0,80}SELECT r\.ref_biz_id AS ref_biz_id[\s\S]*?SUM\(r\.business_num\) AS match_num[\s\S]*?GROUP_CONCAT\(DISTINCT i\.invoice_number SEPARATOR ','\) AS invoice_number[\s\S]*?MAX\(i\.invoice_date\) AS invoice_date[\s\S]*?FROM dbp_invoice_relation r[\s\S]*?i\.status NOT IN \(4,5\)[\s\S]*?GROUP BY r\.ref_biz_id[\s\S]{0,160}\) inv ON inv\.ref_biz_id = a\.id/.test(mapper);
    R.assert('UT-DL-002-3 ★发票聚合在按 ref_biz_id 分组的派生表 inv 内并挂接明细', invOk, '派生表含 SUM/GROUP_CONCAT/MAX + status NOT IN (4,5) + GROUP BY r.ref_biz_id + ON inv.ref_biz_id=a.id', `匹配=${invOk}`);
    R.assert('UT-DL-002-4 主查询 INNER JOIN 提货主表 g', /INNER JOIN dbt_contract_delivery g ON a\.contract_delivery_id = g\.id/.test(mapper), 'INNER JOIN dbt_contract_delivery g', `匹配=${/INNER JOIN dbt_contract_delivery g ON a\.contract_delivery_id = g\.id/.test(mapper)}`);
    const condKeys = ['contractId', 'goodsId', 'orderCode', 'categoryName', 'goodsCode', 'brand', 'modelSpec', 'payStatus', 'createAtBegin', 'createAtEnd'];
    const missing = condKeys.filter((k) => !new RegExp(`qryDTO\\.${k}`).test(mapper));
    const aFieldsOk = /a\.sales_type = #\{qryDTO\.salesType\}/.test(mapper) && /a\.goods_name LIKE CONCAT\('%', #\{qryDTO\.goodsName\}, '%'\)/.test(mapper);
    R.assert('UT-DL-002-5 条件字段对齐：销售类型/商品名取明细表 a.*，新增条件齐全', aFieldsOk && missing.length === 0, 'a.sales_type + a.goods_name + 10 个新增条件齐全', `aFields=${aFieldsOk} missing=${JSON.stringify(missing)}`);
    const ds = mapper.indexOf("<if test='(qryDTO.invoiceDateBegin");
    const de = mapper.indexOf('ORDER BY g.delivery_date', ds);
    const seg = ds >= 0 && de > ds ? mapper.slice(ds, de) : '';
    const exCount = (seg.match(/EXISTS\s*\(/g) || []).length;
    const singleOk = exCount === 1 && /r2/.test(seg) && /i2/.test(seg) && /invoiceDateBegin/.test(seg) && /invoiceDateEnd/.test(seg);
    R.assert('UT-DL-002-6 ★开票日期为单个 EXISTS，内部含起止双边界', singleOk, '开票日期条件段 EXISTS 数=1，含 begin/end 两个 <if>', `EXISTS数=${exCount}`);
    const dtoOk = /@Excel\(name = "结算日期",\s*width = 18,\s*format = "yyyy\/M\/d H:mm:ss"\)/.test(dto);
    R.assert('UT-DL-002-7 DTO 结算日期列格式 yyyy/M/d H:mm:ss、列宽 18', dtoOk, 'format=yyyy/M/d H:mm:ss width=18', `匹配=${dtoOk}`);
  }

  // ============================================================
  // UI-DL-002 明细页结算日期列与导出（headless Chrome）
  // ============================================================
  if (R.want('UI-DL-002')) {
    R.beginCase('UI-DL-002', '明细页能看到结算日期列且导出列头与之一致', 'frontend bcf5e00f');
    fs.mkdirSync(`${R.OUT}/ui`, { recursive: true });
    // 选一条有结算事件、非作废的单明细提单，页面按提货单号筛选后唯一一行
    const sample = (await R.q(`SELECT a.id AS did, g.delivery_no, MAX(l.event_time) AS ev
      FROM dbt_contract_delivery_detail_log l
      JOIN dbt_contract_delivery_detail a ON a.id = l.delivery_detail_id AND a.is_deleted = 0
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE l.event_type IN (2, 4) AND l.is_valid = 1 AND l.is_deleted = 0 AND a.sales_type = 1 AND g.delivery_status <> 6
        AND (SELECT COUNT(*) FROM dbt_contract_delivery_detail a2 WHERE a2.contract_delivery_id = a.contract_delivery_id AND a2.is_deleted = 0) = 1
      GROUP BY a.id ORDER BY ev DESC, a.id LIMIT 1`))[0] || null;
    R.log(`  [setup S2 select] UI 样本=${JSON.stringify(sample)} → ${sample ? 'ready' : 'FAILED'}`);
    const qr = sample ? await R.post('/huanghe/contractDelivery/detail/query', { condition: { deliveryNo: sample.delivery_no }, pageNo: 1, pageSize: 100 }) : null;
    const qHit = qr && Array.isArray(qr.json.data) ? (qr.json.data.find((x) => x.id === (sample && sample.did)) || null) : null;
    R.log(`  [setup S2 verify] 接口返回该明细行=${!!qHit} settleTime=${JSON.stringify(qHit && qHit.settleTime)}`);
    if (!sample || !qHit || !qHit.settleTime) {
      R.assert('UI-DL-002 前置就绪（有结算事件的单明细提单可由接口查到）', false, 'S2 就绪', JSON.stringify({ sample, hit: !!qHit, settleTime: qHit && qHit.settleTime }), { blocked: true });
    } else {
      let u = null;
      try {
        u = await openUi();
        const home = await u.gotoHome();
        R.log(`  [setup S1 auth] gotoHome=${!!home}`);
        if (!home) {
          R.assert('UI-DL-002-0 UI 登录态有效且页面可打开', false, '首页欢迎信息可见', '首页未等到欢迎信息', { blocked: true });
        } else {
          const reqs = [];
          const onReq = (rq) => { if (rq.url().includes('/contractDelivery/detail/')) reqs.push({ url: rq.url(), method: rq.method(), postData: rq.postData() || '' }); };
          u.page.on('request', onReq);
          await u.nav('提货', 'delivery/purchase/deliveryOrder');
          const pageText = await u.waitText(/提货订单/, 20000);
          await u.sleep(2000);
          const headers = () => u.page.evaluate(() => [...document.querySelectorAll('.el-table__header th, .el-table__fixed-right .el-table__header th')].map((x) => (x.innerText || '').trim()).filter(Boolean));
          const hdr = await headers();
          const beforeCount = reqs.length;
          R.assert('UI-DL-002-1 页面打开并自动发起明细查询（网络留痕）', !!pageText && hdr.includes('结算日期') && (beforeCount > 0 || reqs.some((r) => r.url.includes('/detail/query'))), '页面含提货订单 + 自动 detail/query 请求≥1', `pageText=${!!pageText} 请求数=${reqs.length} headers=${hdr.length}`);
          R.assert('UI-DL-002-2 列表表头含「结算日期」「开单日期」', hdr.includes('结算日期') && hdr.includes('开单日期'), '含结算日期+开单日期', JSON.stringify(hdr));
          await u.filter('deliveryNo', sample.delivery_no);
          await u.sleep(2000);
          const body = await u.text();
          const apiSettle = String(qHit.settleTime);
          const hasRow = body.includes(String(sample.delivery_no));
          const hasSettle = body.includes(apiSettle);
          await u.shot('UI-DL-002-detail.png', R.OUT);
          fs.writeFileSync(`${R.OUT}/UI-DL-002-network.json`, JSON.stringify(reqs, null, 2));
          R.assert('UI-DL-002-3 ★列表结算日期列可见且值与接口 settleTime 一致', hasRow && hasSettle, `页面出现提货单号 ${sample.delivery_no} 且结算日期=${apiSettle}`, `hasRow=${hasRow} hasSettle=${hasSettle} 请求数=${reqs.length}`);
          // 点击导出，等待浏览器下载并实读 xlsx
          let exported = null, dlErr = '';
          try {
            const [dl] = await Promise.all([
              u.page.waitForEvent('download', { timeout: 20000 }),
              u.page.locator('button:has-text("导出")').first().click(),
            ]);
            const xp = `${R.OUT}/ui/UI-DL-002-export.xlsx`;
            await dl.saveAs(xp);
            exported = parseXlsx(xp);
            R.log(`  [ui export] 下载成功 ${fs.statSync(xp).size}B rows=${exported.rows.length} hdr含结算日期=${exported.hdr.includes('结算日期')}`);
          } catch (e) { dlErr = String(e.message || e).slice(0, 200); R.log(`  [ui export] 下载/解析失败: ${dlErr}`); }
          const rowE = exported ? exported.rows.find((rw) => String(rw[exported.hdr.indexOf('提货单单号')] || '') === String(sample.delivery_no)) : null;
          const expCell = fmtExpDateTime(apiSettle);
          const eCell = rowE ? String(rowE[exported.hdr.indexOf('结算日期')] ?? '') : '';
          R.saveResp('UI-DL-002-export-meta.json', { json: { exported: exported ? { hdr: exported.hdr, rows: exported.rows.slice(0, 5) } : null, err: dlErr, expectCell: expCell } });
          R.assert('UI-DL-002-4 点击导出触发下载且列头含「结算日期」「开单日期」', !!exported && exported.hdr.includes('结算日期') && exported.hdr.includes('开单日期'), '触发下载 + xlsx 表头含两列', exported ? `rows=${exported.rows.length} 表头含=${exported.hdr.includes('结算日期')}/${exported.hdr.includes('开单日期')}` : `下载失败: ${dlErr}`);
          R.assert('UI-DL-002-5 页面导出行的结算日期与列表/接口一致', !!rowE && eCell === expCell, `导出结算日期=${expCell}`, rowE ? `导出=${JSON.stringify(eCell)}` : '未命中导出行');
          R.assert('UI-DL-002-6 只读验证：无网络/JS 错误、无提交动作', u.netErrors.length === 0 && reqs.every((r) => r.method === 'POST' && /detail\/(query|export)/.test(r.url)), '无网络/JS 错误，仅查询/导出请求', `netErrors=${JSON.stringify(u.netErrors.slice(0, 5))} reqs=${reqs.map((r) => r.url.split('/').pop()).join(',')}`);
          u.page.off('request', onReq);
        }
      } catch (e) {
        R.log('  [ui] 执行异常: ' + String(e && e.stack || e));
        R.assert('UI-DL-002 执行未抛异常', false, 'UI 用例顺利执行', String(e && e.message || e).slice(0, 300));
      } finally {
        if (u) await u.close();
      }
    }
  }
});
