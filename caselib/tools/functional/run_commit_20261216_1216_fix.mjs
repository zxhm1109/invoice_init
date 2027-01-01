// ============================================================================
// 提交功能测试 · 2026-12-16（后端 ac11c3e2 / 前端 bcf5e00f）
// 骨架由 scaffold_st.mjs 生成，仅填用例体；框架（initRun/manifest/报告/--only）不动。
// 提交点（以 diff 为准，不信 commit message）：
//   1f09b60e ① DbtContractDeliveryDetailEntity 新增 settleTime（@TableField(exist=false)）
//             ② ContractDeliveryService 查询逐行补最近有效结算事件时间（LogDao 新增 is_deleted/is_valid 过滤+eventTime 倒序 LIMIT 1）
//             ③ 导出 Mapper LEFT JOIN 结算事件聚合子查询（event_type IN(2,4) AND is_valid=1 AND is_deleted=0）+ MAX(sl.settle_time)
//             ④ ExportDTO 表头「提货日期」→「开单日期」，新增「结算日期」
//   ac11c3e2  ⑤ BankReceiveService.queryBankReceive 分页回填 entryTime（DAO queryLatestByBankReceiveIds 按 created_at 取最新）
//             ⑥ DbpBankReceiveEntity 新增 entryTime（exist=false + JsonFormat）
//   69752fe3 / 0e2cd122 / bcf5e00f 前端：提货订单列头改名+新增结算日期列（列宽120）；收款流水新增归集时间列、修正 width 拼写
// 用法：bash tools/ft tools/functional/run_commit_20261216_1216_fix.mjs
//       bash tools/ft tools/functional/run_commit_20261216_1216_fix.mjs --only=WK-H3
// ============================================================================
import fs from 'fs';
import { execFileSync } from 'child_process';
import { initRun } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs';
import { repoPath, API, token } from '../lib/config.mjs';

const BE = repoPath('backend');
const FE = repoPath('frontend');
const P_DELIVERY_SVC = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractDeliveryService.java';
const P_LOG_DAO = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/dao/DbtContractDeliveryDetailLogDao.java';
const P_EXPORT_MAPPER = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/mapper/DbtContractDeliveryDetailMapper.java';
const P_EXPORT_DTO = BE + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/entity/dto/ContractDeliveryDetailExportDTO.java';
const P_RECEIVE_SVC = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/service/BankReceiveService.java';
const P_RECEIVE_ENTRY_DAO = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/dao/DbpBankReceiveEntryDao.java';
const P_RECEIVE_ENTITY = BE + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/entity/DbpBankReceiveEntity.java';
const P_FE_DETAIL = FE + '/src/views/delivery/purchase/detailOrder/index.vue';
const P_FE_RECEIVE = FE + '/src/views/finance/bankStatement/receive/index.vue';
// JDBC 返回 UTC Date；接口按 GMT+8 输出 yyyy-MM-dd HH:mm:ss
const local = (v) => v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace('T', ' ') : null;
const ymd = (v) => { const s = local(v) || ''; const p = s.slice(0, 10).split('-'); return p.length === 3 ? `${Number(p[0])}/${Number(p[1])}/${Number(p[2])}` : ''; };

const CASE_META = [
  {
    id: 'WK-H1', short: '提货明细结算日期查询口径', layer: 'API',
    name: '提货明细结算日期查询口径（有/无结算事件对照）',
    api: 'POST /huanghe/contractDelivery/detail/query',
    precondition: '动态选样：DB 中存在 event_type∈(2,4) 且 is_valid=1/is_deleted=0 的结算事件明细，以及无任何有效结算事件的明细；只读',
    source: 'ContractDeliveryService:309-313 / DbtContractDeliveryDetailLogDao:156-169 / Entity:495',
    expected: ['有事件明细 settleTime = 最近一次有效结算事件 event_time（GMT+8）', '无有效事件明细 settleTime 为 null', '接口 HTTP200 + code0'],
  },
  {
    id: 'WK-H2', short: '提货明细导出结算日期与列头', layer: 'API',
    name: '提货明细导出表头改名与结算日期落列（xlsx 实读）',
    api: 'POST /huanghe/contractDelivery/detail/export',
    precondition: '沿用 H1 结算事件样本的提货单号，下载真实 xlsx 用 openpyxl 逐单元格核验；只读',
    source: 'ContractDeliveryDetailExportDTO:28/72 / DbtContractDeliveryDetailMapper:173,198-203',
    expected: ['表头含「开单日期」「结算日期」，不再含「提货日期」', '导出行「结算日期」= 查询 settleTime 的 yyyy/M/d', '导出「开单日期」= 明细 deliveryDate'],
  },
  {
    id: 'WK-H3', short: '查询导出条数一致性', layer: 'API',
    name: '同一 deliveryNo 查询与导出条数一致性（用户报 60→34 场景）',
    api: 'POST /huanghe/contractDelivery/detail/query + /detail/export',
    precondition: '动态选 DB 中同分组键（业务合同号+提单号+开单日期+ERP合同号）多行且跨 salesType 的提货单；两侧 condition 完全一致且不传 salesType',
    source: 'DbtContractDeliveryDetailDao:52-137（逐行） vs DbtContractDeliveryDetailMapper:257-261（GROUP BY 仍在）',
    expected: ['查询条数 = DB 明细条数', '导出条数 = 查询条数（用户诉求：修复 60→34）', '导出 SQL 不应再按四键 GROUP BY 折叠明细'],
  },
  {
    id: 'WK-H4', short: '收款流水归集时间映射', layer: 'API',
    name: '收款流水列表 entryTime 取归集明细创建时间',
    api: 'POST /huanghe/bankReceive/query',
    precondition: '动态选样：带归集明细的流水（含多条对照）与无归集明细的流水；只读',
    source: 'BankReceiveService:118-139 / DbpBankReceiveEntryDao:117-143 / DbpBankReceiveEntity:186-191',
    expected: ['有归集明细 entryTime = dbp_bank_receive_entry.created_at（GMT+8）', '无归集明细 entryTime = null', '多条流水批量回填不串台'],
  },
  {
    id: 'WK-H5', short: '源码与前端接线', layer: '静态',
    name: '后端四文件+前端两页面源码接线',
    api: '（纯源码静态断言）',
    precondition: '源码可读（backend/frontend 由配置取路径）',
    source: '1f09b60e + ac11c3e2 + 3 笔前端提交',
    expected: ['结算事件过滤 event_type IN(2,4)/is_valid=1/is_deleted=0，按 event_time 倒序取 1 条', '导出聚合 MAX(sl.settle_time) 且排除无效事件', 'BankReceive 批量按 bank_receive_id 取 created_at 最新', '前端两页面列头接线正确'],
  },
  {
    id: 'WK-H6', short: '列表字段真实UI实测', layer: 'UI',
    name: '提货订单/收款流水列表新列 headless Chrome 实测',
    api: '（UI 只读导航，不提交）',
    precondition: 'UI 登录态有效；两个页面均只读查看表头 + 网络留痕 + 截图',
    source: 'frontend 69752fe3/0e2cd122/bcf5e00f fieldList',
    expected: ['提货订单表头显示「开单日期」「结算日期」，无「提货日期」', '页面自动发起 detail/query（网络留痕）', '收款流水表头显示「归集时间」'],
  },
];

const R = await initRun({
  script: 'tools/functional/run_commit_20261216_1216_fix.mjs',
  title: '2026-12-16 提交功能测试（提货订单查询导出 + 收款流水归集日期）',
  case_meta: CASE_META,
});

await R.run(async () => {
  // ---- 导出 xlsx 下载 + openpyxl 解析（供 H2/H3 共用）----
  const fetchXlsx = async (body, file) => {
    const r = await fetch(API() + '/huanghe/contractDelivery/detail/export', {
      method: 'POST', headers: { token: token(), 'Content-Type': 'application/json;charset=utf-8' }, body: JSON.stringify(body),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(`${R.OUT}/${file}`, buf);
    const py = `import openpyxl,json,sys
ws=openpyxl.load_workbook(sys.argv[1]).active
rows=list(ws.values)
def n(v):
    if v is None: return ''
    if hasattr(v,'strftime'): return '%s/%s/%s' % (v.year,v.month,v.day)
    return str(v)
print(json.dumps({'hdr':[str(x) for x in (rows[0] if rows else [])],'rows':[[n(c) for c in row] for row in rows[1:]]},ensure_ascii=False))`;
    fs.writeFileSync(`${R.OUT}/_parse_xlsx.py`, py);
    let parsed = { hdr: [], rows: [] };
    try {
      const out = execFileSync('python', [`${R.OUT}/_parse_xlsx.py`, `${R.OUT}/${file}`], { encoding: 'utf8' });
      parsed = JSON.parse(out.trim().split('\n').pop());
    } catch (e) { R.log('xlsx parse error: ' + String(e.message || e).slice(0, 200)); }
    return { http: r.status, bytes: buf.length, ...parsed };
  };

  // ===== WK-H1 提货明细结算日期查询口径（1f09b60e ①②）=====
  if (R.want('WK-H1')) {
    R.beginCase('WK-H1', '提货明细结算日期查询口径（API+DB）', '1f09b60e');
    const settled = (await R.q(`SELECT l.delivery_detail_id AS did, MAX(l.event_time) AS ev, g.delivery_no, a.contract_code
      FROM dbt_contract_delivery_detail_log l
      JOIN dbt_contract_delivery_detail a ON a.id = l.delivery_detail_id AND a.is_deleted = 0
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE l.event_type IN (2,4) AND l.is_valid = 1 AND l.is_deleted = 0
      GROUP BY l.delivery_detail_id ORDER BY ev DESC LIMIT 1`))[0] || null;
    R.saveResp('WK-H1-settled-sample.json', { json: settled });
    R.assert('WK-H1-0 动态选到含有效结算事件的明细', !!settled, '存在（不硬编码 ID）', JSON.stringify(settled));
    if (settled) {
      const r = await R.post('/huanghe/contractDelivery/detail/query', { condition: { deliveryNo: settled.delivery_no }, pageNo: 1, pageSize: 200 });
      R.saveResp('WK-H1-query-settled.json', r);
      R.assert('WK-H1-1 查询接口成功', R.ok(r), 'http200+code0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      const arr = Array.isArray(r.json.data) ? r.json.data : [];
      const hit = arr.find(x => x.id === settled.did);
      R.assert('WK-H1-2 ★settleTime=最近有效结算事件时间（非 null）',
        !!hit && hit.settleTime != null && hit.settleTime === local(settled.ev),
        `settleTime=${local(settled.ev)}（detail_id=${settled.did}）`,
        `返回=${JSON.stringify(hit && { id: hit.id, settleTime: hit.settleTime })} 行数=${arr.length}`);
      R.assert('WK-H1-3 settleTime 只取有效事件（is_valid=1/is_deleted=0 口径已在 DB 选样体现）',
        hit != null && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(hit.settleTime || '')),
        'yyyy-MM-dd HH:mm:ss（GMT+8）', `实际=${JSON.stringify(hit && hit.settleTime)}`);
    }
    const plain = (await R.q(`SELECT a.id, g.delivery_no FROM dbt_contract_delivery_detail a
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE a.is_deleted = 0 AND g.delivery_status <> 6
        AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail_log l WHERE l.delivery_detail_id = a.id
          AND l.event_type IN (2,4) AND l.is_valid = 1 AND l.is_deleted = 0)
      ORDER BY a.id DESC LIMIT 1`))[0] || null;
    R.assert('WK-H1-4 动态选到无有效结算事件的明细', !!plain, '存在', JSON.stringify(plain));
    if (plain) {
      const r2 = await R.post('/huanghe/contractDelivery/detail/query', { condition: { deliveryNo: plain.delivery_no }, pageNo: 1, pageSize: 200 });
      const arr2 = Array.isArray(r2.json.data) ? r2.json.data : [];
      const hit2 = arr2.find(x => x.id === plain.id);
      R.assert('WK-H1-5 ★无结算事件明细 settleTime 为 null（不误回填创建时间）',
        R.ok(r2) && !!hit2 && (hit2.settleTime === null || hit2.settleTime === undefined),
        `detail_id=${plain.id} settleTime=null`,
        `http=${r2.http} 返回=${JSON.stringify(hit2 && { id: hit2.id, settleTime: hit2.settleTime })}`);
    }
  }

  // ===== WK-H2 导出表头与结算日期（1f09b60e ③④）=====
  if (R.want('WK-H2')) {
    R.beginCase('WK-H2', '提货明细导出表头改名与结算日期落列（xlsx 实读）', '1f09b60e');
    const sample = (await R.q(`SELECT a.id AS did, g.delivery_no, a.contract_code, g.delivery_date, MAX(l.event_time) AS ev
      FROM dbt_contract_delivery_detail_log l JOIN dbt_contract_delivery_detail a ON a.id = l.delivery_detail_id AND a.is_deleted = 0
      JOIN dbt_contract_delivery g ON g.id = a.contract_delivery_id AND g.is_deleted = 0
      WHERE l.event_type IN (2,4) AND l.is_valid = 1 AND l.is_deleted = 0
      GROUP BY a.id ORDER BY ev DESC LIMIT 1`))[0] || null;
    R.assert('WK-H2-0 导出选样成功', !!sample, '存在含结算事件的明细', JSON.stringify(sample));
    if (sample) {
      const body = { pageNo: 1, pageSize: 200, condition: { deliveryNo: sample.delivery_no } };
      const x = await fetchXlsx(body, 'WK-H2-export.xlsx');
      R.saveResp('WK-H2-export-meta.json', { http: x.http, bytes: x.bytes, hdr: x.hdr, rows: x.rows.slice(0, 5) });
      R.assert('WK-H2-1 导出下载成功且有表头/数据', x.http === 200 && x.hdr.length > 0 && x.rows.length > 0,
        'http200 + hdr>0 + rows>0', `http=${x.http} bytes=${x.bytes} hdr=${x.hdr.length} rows=${x.rows.length}`);
      const hasOpen = x.hdr.includes('开单日期'), hasSettle = x.hdr.includes('结算日期'), hasOld = x.hdr.includes('提货日期');
      R.assert('WK-H2-2 ★表头「提货日期」改名「开单日期」并新增「结算日期」',
        hasOpen && hasSettle && !hasOld, '含开单日期+结算日期、不含提货日期',
        `开单日期=${hasOpen} 结算日期=${hasSettle} 旧提货日期=${hasOld}`);
      // 导出「合同编号」列实际取 a.customer_contract_code（Mapper:155），与明细 contract_code 不同源；用提货单单号精确定位
      const iNo = x.hdr.indexOf('提货单单号'), iSettle = x.hdr.indexOf('结算日期'), iOpen = x.hdr.indexOf('开单日期');
      const row = x.rows.find(rw => iNo >= 0 && String(rw[iNo] || '') === String(sample.delivery_no || ''));
      R.assert('WK-H2-3 命中样本导出行', !!row, `提货单单号=${sample.delivery_no}`, `row=${JSON.stringify(row && row.slice(0, 5))}`);
      const expectSettle = ymd(sample.ev);
      R.assert('WK-H2-4 ★导出「结算日期」与查询口径一致（yyyy/M/d）',
        !!row && iSettle >= 0 && String(row[iSettle] || '') === expectSettle,
        `结算日期=${expectSettle}（对应 API settleTime=${local(sample.ev)}）`,
        `导出值=${JSON.stringify(row && row[iSettle])}`);
      const d = new Date(sample.delivery_date).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
      const dp = d.split('-').map(Number);
      const expectOpen = `${dp[0]}/${dp[1]}/${dp[2]}`;
      R.assert('WK-H2-5 导出「开单日期」= 明细 deliveryDate（GMT+8）',
        !!row && iOpen >= 0 && String(row[iOpen] || '') === expectOpen,
        `deliveryDate=${sample.delivery_date} → ${expectOpen}`, `导出值=${JSON.stringify(row && row[iOpen])}`);
    }
  }

  // ===== WK-H3 查询/导出条数一致性（用户报 60→34 的核心诉求）=====
  if (R.want('WK-H3')) {
    R.beginCase('WK-H3', '同一 deliveryNo 查询与导出条数一致性', '1f09b60e（导出 GROUP BY 未移除）');
    const dup = (await R.q(`SELECT a.customer_contract_code, g.delivery_no, COUNT(*) AS cnt
      FROM dbt_contract_delivery_detail a
      LEFT JOIN dbt_contract_delivery g ON a.contract_delivery_id = g.id AND g.is_deleted = 0
      LEFT JOIN dbt_contract_order d ON a.contract_order_id = d.id AND d.is_deleted = 0
      LEFT JOIN dbt_contract_order e ON d.relation_contract_order_id = e.id AND e.is_deleted = 0
      LEFT JOIN dbt_contract f ON e.contract_id = f.id AND f.is_deleted = 0
      WHERE a.is_deleted = 0 AND g.delivery_status <> 6
      GROUP BY a.customer_contract_code, g.delivery_no, g.delivery_date, f.contract_code
      HAVING cnt > 1 ORDER BY cnt DESC LIMIT 1`))[0] || null;
    R.saveResp('WK-H3-duplicate-group.json', { json: dup });
    R.assert('WK-H3-0 动态选到同分组键多行提货单', !!dup, '存在（跨 salesType 亦算同组）', JSON.stringify(dup));
    if (dup) {
      const condition = { deliveryNo: dup.delivery_no }; // 两侧完全同一 condition，不传 salesType
      const qr = await R.post('/huanghe/contractDelivery/detail/query', { condition, pageNo: 1, pageSize: 200 });
      const qArr = Array.isArray(qr.json.data) ? qr.json.data : [];
      const x = await fetchXlsx({ pageNo: 1, pageSize: 200, condition }, 'WK-H3-export.xlsx');
      R.saveResp('WK-H3-compare.json', { json: { condition, queryRows: qArr.length, queryIds: qArr.map(z => z.id), exportRows: x.rows.length, exportHdr: x.hdr } });
      R.log(`  [对比] deliveryNo=${dup.delivery_no} DB组条数=${dup.cnt} 查询=${qArr.length} 导出=${x.rows.length}`);
      R.assert('WK-H3-1 查询条数 = DB 明细条数（逐行口径）',
        R.ok(qr) && qArr.length === Number(dup.cnt), `查询=${dup.cnt} 行`, `查询=${qArr.length} 行 ids=${JSON.stringify(qArr.map(z => z.id))}`);
      R.assert('WK-H3-2 ★导出条数 = 查询条数（用户报 60→34 应已修复）',
        x.rows.length === qArr.length, `导出=${qArr.length} 行（与查询一致）`,
        `查询=${qArr.length} 行 / 导出=${x.rows.length} 行，少 ${qArr.length - x.rows.length} 行；同组键 GROUP BY 折叠`);
      const mapper = R.readSrc(P_EXPORT_MAPPER);
      const hasGroup = /GROUP BY[\s\S]{0,160}a\.customer_contract_code/.test(mapper);
      R.assert('WK-H3-3 ★导出 SQL 不应再按四键 GROUP BY 折叠明细',
        !hasGroup, '导出 SQL 无该 GROUP BY（按明细逐行）', `源码仍含 GROUP BY: ${hasGroup}`);
    }
  }

  // ===== WK-H4 收款流水归集时间（ac11c3e2）=====
  if (R.want('WK-H4')) {
    R.beginCase('WK-H4', '收款流水列表 entryTime 取归集明细创建时间', 'ac11c3e2');
    const withEntry = await R.q(`SELECT r.id, r.trade_no, e.created_at AS ec
      FROM dbp_bank_receive r JOIN dbp_bank_receive_entry e ON e.bank_receive_id = r.id AND e.is_deleted = 0
      WHERE r.is_deleted = 0 ORDER BY r.id DESC LIMIT 3`);
    const noEntry = (await R.q(`SELECT r.id, r.trade_no FROM dbp_bank_receive r
      WHERE r.is_deleted = 0 AND NOT EXISTS (SELECT 1 FROM dbp_bank_receive_entry e WHERE e.bank_receive_id = r.id AND e.is_deleted = 0)
      ORDER BY r.id DESC LIMIT 1`))[0] || null;
    R.saveResp('WK-H4-samples.json', { json: { withEntry, noEntry } });
    R.assert('WK-H4-0 动态选到有/无归集明细的流水', withEntry.length > 0 && !!noEntry,
      '有归集≥1、无归集≥1', `有=${withEntry.length} 无=${!!noEntry}`);
    const r = await R.post('/huanghe/bankReceive/query', { condition: {}, pageNo: 1, pageSize: 100 });
    R.saveResp('WK-H4-query.json', r);
    R.assert('WK-H4-1 收款流水查询成功', R.ok(r), 'http200+code0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
    const arr = Array.isArray(r.json.data) ? r.json.data : [];
    R.assert('WK-H4-2 查询结果覆盖选样流水', withEntry.every(s => arr.some(x => x.id === s.id)) && (!noEntry || arr.some(x => x.id === noEntry.id)),
      '选样流水均在分页结果内', `返回=${arr.length} 行`);
    for (const [i, s] of withEntry.entries()) {
      const hit = arr.find(x => x.id === s.id);
      R.assert(`WK-H4-3.${i} ★流水 id=${s.id} entryTime=归集明细 created_at`,
        !!hit && hit.entryTime === local(s.ec),
        `entryTime=${local(s.ec)}`, `实际=${JSON.stringify(hit && hit.entryTime)}`);
    }
    R.assert('WK-H4-3.9 多条流水批量回填不串台（各自对应独立归集时间）',
      new Set(withEntry.map(s => local(s.ec))).size === withEntry.length
        && withEntry.every(s => { const h = arr.find(x => x.id === s.id); return h && h.entryTime === local(s.ec); }),
      '每条 entryTime 独立且等于各自 created_at', JSON.stringify(withEntry.map(s => ({ id: s.id, exp: local(s.ec) }))));
    if (noEntry) {
      const hit = arr.find(x => x.id === noEntry.id);
      R.assert('WK-H4-4 ★无归集明细流水 entryTime 为 null',
        !!hit && (hit.entryTime === null || hit.entryTime === undefined),
        `id=${noEntry.id} entryTime=null`, `实际=${JSON.stringify(hit && hit.entryTime)}`);
    }
  }

  // ===== WK-H5 源码与前端接线（静态）=====
  if (R.want('WK-H5')) {
    R.beginCase('WK-H5', '后端四文件+前端两页面源码接线', '1f09b60e/ac11c3e2/3笔前端');
    const svc = R.readSrc(P_DELIVERY_SVC), logDao = R.readSrc(P_LOG_DAO), mapper = R.readSrc(P_EXPORT_MAPPER), dto = R.readSrc(P_EXPORT_DTO);
    const recvSvc = R.readSrc(P_RECEIVE_SVC), entryDao = R.readSrc(P_RECEIVE_ENTRY_DAO), recvEnt = R.readSrc(P_RECEIVE_ENTITY);
    const feDetail = R.readSrc(P_FE_DETAIL), feReceive = R.readSrc(P_FE_RECEIVE);
    R.assert('WK-H5-0 8 个源码文件全部可读',
      [svc, logDao, mapper, dto, recvSvc, entryDao, recvEnt, feDetail, feReceive].every(s => s.length > 0),
      '9 个源文件非空', `长度=${[svc, logDao, mapper, dto, recvSvc, entryDao, recvEnt, feDetail, feReceive].map(s => s.length).join(',')}`);
    R.assert('WK-H5-1 查询链路调用 getLastValidSettleEvent 并 setSettleTime',
      /getLastValidSettleEvent\(item\.getId\(\)\)/.test(svc) && /setSettleTime\(/.test(svc),
      'Service 逐行回填 settleTime', `call=${/getLastValidSettleEvent\(item\.getId\(\)\)/.test(svc)} setter=${/setSettleTime\(/.test(svc)}`);
    R.assert('WK-H5-2 结算事件口径：event_type(2,4)+is_valid=1+is_deleted=0+eventTime 倒序 LIMIT 1',
      /SETTLE_PASS\.getValue\(\)/.test(logDao) && /RESETTLE\.getValue\(\)/.test(logDao)
        && /getIsValid, 1/.test(logDao) && /orderByDesc\([^)]*getEventTime/.test(logDao) && /LIMIT 1/.test(logDao),
      '全部 5 项存在', `valid=${/getIsValid, 1/.test(logDao)} desc=${/orderByDesc\([^)]*getEventTime/.test(logDao)}`);
    R.assert('WK-H5-3 导出聚合 MAX(sl.settle_time)+有效事件子查询',
      /MAX\(sl\.settle_time\) AS settleTime/.test(mapper)
        && /event_type IN \(2, 4\) AND is_valid = 1 AND is_deleted = 0/.test(mapper),
      '聚合列+子查询过滤齐全', `max=${/MAX\(sl\.settle_time\) AS settleTime/.test(mapper)} filter=${/event_type IN \(2, 4\) AND is_valid = 1 AND is_deleted = 0/.test(mapper)}`);
    R.assert('WK-H5-4 导出 DTO 表头改名+新增结算日期列',
      /@Excel\(name = "开单日期"/.test(dto) && /@Excel\(name = "结算日期"/.test(dto) && !/@Excel\(name = "提货日期"/.test(dto),
      '开单日期+结算日期、无提货日期', `open=${/@Excel\(name = "开单日期"/.test(dto)} settle=${/@Excel\(name = "结算日期"/.test(dto)}`);
    R.assert('WK-H5-5 收款查询批量回填 entryTime（Service+DAO+Entity 三处）',
      /queryLatestByBankReceiveIds/.test(recvSvc) && /setEntryTime\(entry\.getCreatedAt\(\)\)/.test(recvSvc)
        && /item\.getCreatedAt\(\)\.after\(exist\.getCreatedAt\(\)\)/.test(entryDao)
        && /private Timestamp entryTime/.test(recvEnt) && /@TableField\(exist = false\)/.test(recvEnt),
      '批量取 created_at 最新 + 非表字段 + JSON 格式化', `svc=${/setEntryTime\(entry\.getCreatedAt\(\)\)/.test(recvSvc)} dao=${/queryLatestByBankReceiveIds/.test(entryDao)}`);
    R.assert('WK-H5-6 前端提货订单列头改名+新增结算日期（key=settleTime，宽120）',
      /label: "开单日期"/.test(feDetail) && /key: "deliveryDate"/.test(feDetail)
        && /label: "结算日期", key: "settleTime", width: 120/.test(feDetail),
      '开单日期+结算日期宽120', `settle120=${/label: "结算日期", key: "settleTime", width: 120/.test(feDetail)}`);
    R.assert('WK-H5-7 前端收款流水新增归集时间列（key=entryTime，width 修正）',
      /label: "归集时间", key: "entryTime", width: 160/.test(feReceive)
        && !/wdith:/.test(feReceive),
      'entryTime 列 + 无 wdith 拼写错误', `entry=${/label: "归集时间", key: "entryTime", width: 160/.test(feReceive)} typo=${/wdith:/.test(feReceive)}`);
  }

  // ===== WK-H6 真实 UI（headless Chrome，只读）=====
  if (R.want('WK-H6')) {
    R.beginCase('WK-H6', '提货订单/收款流水列表新列 headless Chrome 实测', '69752fe3/0e2cd122/bcf5e00f');
    const u = await openUi();
    try {
      const home = await u.gotoHome();
      R.assert('WK-H6-0 UI 登录态有效', !!home, '首页可见欢迎信息', `text=${String(home).slice(0, 60)}`);
      if (!home) throw new Error('UI 登录态失效，后续 UI 断言无法执行');
      const detailCalls = [];
      u.page.on('request', (rq) => { if (rq.url().includes('/contractDelivery/detail/query')) detailCalls.push({ url: rq.url(), method: rq.method() }); });
      await u.nav('提货', 'delivery/purchase/deliveryOrder');
      const pageText = await u.waitText(/提货订单/, 20000);
      R.assert('WK-H6-1 提货订单页面打开', !!pageText, '页面含「提货订单」', `text=${String(pageText).slice(0, 60)}`);
      const headers = () => u.page.evaluate(() => [...document.querySelectorAll('.el-table__header th, .el-table__fixed-right .el-table__header th')]
        .map(x => (x.innerText || '').trim()).filter(Boolean));
      const hdr1 = await headers();
      await u.shot('WK-H6-detailOrder-columns.png', R.OUT);
      fs.writeFileSync(`${R.OUT}/WK-H6-detailOrder-headers.json`, JSON.stringify(hdr1, null, 2));
      R.assert('WK-H6-2 ★提货订单列表显示「开单日期」「结算日期」且无「提货日期」',
        hdr1.includes('开单日期') && hdr1.includes('结算日期') && !hdr1.includes('提货日期'),
        '开单日期+结算日期，旧列名消失', JSON.stringify(hdr1));
      R.assert('WK-H6-3 页面自动发起 detail/query（网络留痕）', detailCalls.length > 0,
        '请求≥1', `请求数=${detailCalls.length}${detailCalls[0] ? ' ' + detailCalls[0].method : ''}`);
      await u.nav('财务', 'bank-satement/receive');
      const receiveText = await u.waitText(/收款流水/, 20000);
      R.assert('WK-H6-4 收款流水页面打开', !!receiveText, '页面含「收款流水」', `text=${String(receiveText).slice(0, 60)}`);
      const hdr2 = await headers();
      await u.shot('WK-H6-bankReceive-columns.png', R.OUT);
      fs.writeFileSync(`${R.OUT}/WK-H6-bankReceive-headers.json`, JSON.stringify(hdr2, null, 2));
      R.assert('WK-H6-5 ★收款流水列表显示「归集时间」列', hdr2.includes('归集时间'),
        '表头含归集时间', JSON.stringify(hdr2));
      R.assert('WK-H6-6 只读验证：无 UI 提交动作', u.netErrors.length === 0,
        '无网络/JS 错误', JSON.stringify(u.netErrors.slice(0, 5)));
    } finally {
      await u.close();
    }
  }
});
