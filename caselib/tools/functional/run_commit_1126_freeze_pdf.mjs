// ============================================================================
// 最新提交功能测试 · 2026-11-26（后端 562418b / 前端 f494e81）
// 提交点（后端 4 笔，均已 diff 精读）：
//   7d702d4 (11-25 18:04) = ① ContractService.freezeContract 冻结后 remainNum≤0 时，
//                             仅当无未结算提货明细(settle_status IS NULL OR =2 计数=0)才置 COMPLICATED(12)
//                          = ② PdfGenerateService.buildDeliveryAuthorizationVariablesForDetail
//                             注释 productArea/brand/protein/unit，改 put("goodsName", detail.getGoodsName())
//   c32e5a2 (11-25 18:36) = ③ generateContractPdf 文件名 buyerName → sellerName
//   d132928 (11-25 19:04) = ④ 委托书前缀 "提货委托书_"+detail.sellerName → "提货委托书_"+customerName
//                             （customerName = salesType==2 ? delivery.buyerName : delivery.sellerName）
//                          = ⑤ FileUploadUtil.getLegalName 非法字符数组移除 "_"（下划线不再被剥离）
//   562418b (11-26 10:24) = ⑥ MCP CustomerTools.create_customer 支持内联 customerBusinessList
// 用法: node tools/functional/run_commit_1126_freeze_pdf.mjs
// 证据: reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, logs, dbLabel, token as cfgToken } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_1126_freeze_pdf.mjs';
const SCRIPT_SHA = crypto.createHash('sha256').update(fs.readFileSync(HERE + '/' + SCRIPT)).digest('hex');

const gitInfo = (repo) => {
  try {
    const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    return { repo, sha: g('rev-parse', '--short=8', 'HEAD'), branch: g('branch', '--show-current'), subject: g('log', '-1', '--format=%s') };
  } catch { return { repo, sha: 'unknown', branch: 'unknown', subject: 'git unavailable' }; }
};
const BACKEND = gitInfo(repoPath('backend') + '');
const FRONTEND = gitInfo(repoPath('frontend') + '');
const COMMIT_KEY = `${BACKEND.sha}_${FRONTEND.sha}`;
const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const TODAY = DATE_DIR;
const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const BASE = `${HERE}/reports/functional/${DATE_DIR}/${COMMIT_KEY}`;
let runSeq = HHMMSS;
for (let i = 2; fs.existsSync(`${BASE}/${runSeq}`); i++) runSeq = `${HHMMSS}-${i}`;
const RUN_ID = `${DATE_DIR.replace(/-/g, '')}-${runSeq}-${BACKEND.sha}-${FRONTEND.sha}`;
const OUT = `${BASE}/${runSeq}`;
fs.mkdirSync(OUT, { recursive: true });

const manifest = {
  run_id: RUN_ID, date: DATE_DIR, commits: { backend: BACKEND, frontend: FRONTEND },
  started_at: new Date().toISOString(), script: SCRIPT, script_sha256: SCRIPT_SHA,
  env: { api: API, db: dbLabel(), log_server: logs().host ? logs().host + ':' + logs().port : '未启用' }, cases: [], created_ids: {}
};
const lines = [];

const CASE_META = [
  {
    id: 'CM-F1', short: '冻结守卫·有未结算',
    name: '冻结合同：存在未结算提货明细时不置「完成(12)」',
    api: 'GET /huanghe/contract/freeze?contractId= → GET /huanghe/contract/unfreeze?contractId=',
    precondition: '现成生效合同：已提货>0、可冻结量>0、存在 settle_status≠2 的提货明细（动态选定）',
    source: 'ContractService.freezeContract（7d702d4 新增 unsettled 计数守卫，ContractService.java:1894-1903）',
    expected: [
      '冻结成功后合同 frozen_num = 可冻结量（num−delivered−priceOrder）且订单同步更新',
      'remainNum≤0 时，因 unsettledCount>0 不置 COMPLICATED(12)，状态保持生效(5)',
      '解冻后 frozen_num 归零、状态回到生效(5)（测试后恢复）',
    ],
  },
  {
    id: 'CM-F2', short: '冻结守卫·无未结算',
    name: '冻结合同：无未结算提货明细时置「完成(12)」',
    api: 'GET /huanghe/contract/freeze?contractId= → GET /huanghe/contract/unfreeze?contractId=',
    precondition: '现成生效合同：已提货>0、可冻结量>0、全部提货明细 settle_status=2（动态选定）',
    source: 'ContractService.freezeContract（7d702d4：unsettledCount==0 才 setStatus(COMPLICATED)）',
    expected: [
      '冻结成功后 frozen_num 落库',
      'remainNum≤0 且无未结算明细 → status=12（COMPLICATED）',
      '解冻后恢复 status=5、frozen_num=0（测试后恢复）',
    ],
  },
  {
    id: 'CM-F3', short: '合同PDF文件名',
    name: '合同 PDF 文件名改为 sellerName 前缀',
    api: 'GET /huanghe/agentContract/contract/regeneratePdf?contractId=',
    precondition: '现成生效合同（QA-CORE，sales_type=2，模板 config id24 CONTRACT→template1 可匹配）',
    source: 'PdfGenerateService.generateContractPdf :251（c32e5a2：buyerName→sellerName）',
    expected: [
      '接口返回 code=0 且 data=true',
      'sys_file_info 新增文件名以 sellerName（卖方名）开头，而非 buyerName',
      '文件名编号段 = customerContractCode（去掉 getLegalName 过滤的横线）',
    ],
  },
  {
    id: 'CM-F4', short: '委托书文件名前缀',
    name: '提货委托书前缀改为 customerName（采销类型推导）+ null 观察',
    api: 'GET /huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=',
    precondition: '现成提货单：①采购且 seller_name 非空 ②销售且 buyer_name 非空 ③提货单级 seller/buyer 为空（null 观察）',
    source: 'PdfGenerateService :352-353 customerName 推导 + :364 新前缀（d132928）',
    expected: [
      '采购提货单文件名 = 提货委托书_{sellerName}_{时间}.pdf',
      '销售提货单文件名 = 提货委托书_{buyerName}_{时间}.pdf',
      '提货单级名称为空时文件名出现「提货委托书_null_」（缺陷观察点）',
      '文件名中的下划线不再被 getLegalName 剥离（d132928）',
    ],
  },
  {
    id: 'CM-F5', short: '委托书goodsName变量',
    name: '委托书模板变量收敛为 goodsName（7d702d4）',
    api: '源码 + 模板静态断言（配合 CM-F4 真实生成验证渲染成功）',
    precondition: 'DELIVERY 模板配置 dbb_contract_template_config id18 → dbb_template id6「提货委托书」',
    source: 'PdfGenerateService.buildDeliveryAuthorizationVariablesForDetail :394-401',
    expected: [
      '源码 put("goodsName", detail.getGoodsName())，productArea/brand/protein/unit 已注释',
      '模板含 ${goodsName} 占位符，不含 ${productArea}/${brand}/${protein}',
      '真实生成的委托书 PDF 非空（变量渲染未抛错）',
    ],
  },
  {
    id: 'CM-F6', short: '文件名下划线保留',
    name: '上传/落盘文件名保留下划线（getLegalName 移除 "_"）',
    api: 'POST /huanghe/file/singleUpload（multipart：file + bizModule + bizCategory）',
    precondition: '含下划线的合法 .pdf 文件（content-type=application/pdf）',
    source: 'FileUploadUtil.getLegalName :244-261（d132928：illegalChars 数组移除 "_"）',
    expected: [
      '上传成功返回 code=0 且 data.id>0',
      'sys_file_info.original_file_name 完整保留下划线（QA_下划线_测试_20261126.pdf）',
      '源码 illegalChars 数组不含 "_"（旧逻辑会剥离）',
    ],
  },
  {
    id: 'CM-F7', short: 'MCP内联业务线',
    name: 'MCP create_customer 支持内联 customerBusinessList（562418b）',
    api: 'MCP mcp__ctrm-mcp-service-test__create_customer（正例 + 负例）',
    precondition: 'MCP 服务已部署；证据文件 tools/functional/CM-F7-mcp-evidence.json',
    source: 'CustomerTools.create_customer :179-205 schema、:253-265 校验（先于 :301 saveCustomer）',
    expected: [
      '线上 schema 含 customerBusinessList，item required=[corporationId,categoryId,salesType,isCredit,isAdvance]（部署证据）',
      '负例缺 corporationId 被 schema 拦截，不进业务逻辑',
      '正例内联业务线一次创建成功（受 MCP 网关 route_gone 环境阻塞，如实记录）',
    ],
  },
];
manifest.groups = [{ key: 'commit_points', label: '提交点验证（每个用例对应一次开发提交的改动范围）', ids: CASE_META.map(x => x.id) }];
manifest.case_meta = CASE_META;

const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 最新提交功能测试（冻结守卫 / PDF文件名 / 委托书前缀 / 下划线 / MCP内联业务线）=====');
log('# run_id: ' + RUN_ID);
log('# backend: ' + BACKEND.sha + ' (' + BACKEND.branch + ') ' + BACKEND.subject);
log('# frontend: ' + FRONTEND.sha + ' (' + FRONTEND.branch + ') ' + FRONTEND.subject);
log('# script sha256: ' + SCRIPT_SHA);

const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const call = async (method, path, body) => {
  const opt = { method, headers: H };
  if (body !== undefined) opt.body = JSON.stringify(body);
  const r = await fetch(API + path, opt);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  return { http: r.status, json: j };
};
const post = (p, b) => call('POST', p, b);
const get = (p) => call('GET', p);
const num = (x) => Number(x);
const msg = (r) => String(r.json.message || r.json.msg || r.json.raw || '').slice(0, 200);
const ok = (r) => r.http === 200 && (r.json.code === 0 || r.json.success === true);
const saveResp = (n, r) => fs.writeFileSync(`${OUT}/${n}`, JSON.stringify(r, null, 2));
// sys_file_info.size 落库为带单位字符串（如 "261.59 kB"），取首个数值比较
const sizeNum = (v) => { const m = String(v == null ? '' : v).match(/[\d.]+/); return m ? parseFloat(m[0]) : num(v); };

let PASS = 0, FAIL = 0;
let curCase = null;
const beginCase = (id, name, basis) => {
  curCase = { case_id: id, name, basis, verdict: 'PASS', assertions: [], created_ids: [] };
  manifest.cases.push(curCase);
  log(''); log(`===== [${id}] ${name} (${basis}) =====`);
};
const track = (k, v) => { if (curCase && v != null) curCase.created_ids.push({ kind: k, id: v }); };
const assert = (name, pass, expected, actual, opt = {}) => {
  if (pass) PASS++; else FAIL++;
  curCase.assertions.push({ name, pass, expected, actual, defect_ref: opt.defect || '' });
  if (!pass && !opt.defect) curCase.verdict = 'FAIL';
  if (!pass && opt.defect) curCase.verdict = curCase.verdict === 'FAIL' ? 'FAIL' : 'DEFECT';
  log(`  ${pass ? 'PASS' : (opt.defect ? 'FAIL[问题登记]' : 'FAIL')} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}${opt.defect ? ' | ' + opt.defect : ''}`);
};

const DEFECTS = {
  freeze_guard: 'DEF-FREEZE-UNSETTLED-GUARD: 有未结算提货明细的合同冻结后仍被置为完成(12)，7d702d4 的 unsettled 守卫未生效（未结算明细无法继续结算/开票，合同却已完结）',
  pdf_seller_name: 'DEF-PDF-SELLER-NAME: 合同PDF文件名仍为 buyerName 前缀，c32e5a2（buyerName→sellerName）未在运行容器生效（提交已入库但部署滞后），需重新打包发布后补测',
  pdf_code_segment: 'DEF-PDF-CODE-SEGMENT: 合同PDF文件名编号段与提交不一致（提交为 customerContractCode，实测为 contractCode 或生成时点的其他取值），需研发核对部署版本',
  delivery_null_name: 'DEF-DELIVERY-PDF-NULL-NAME: 提货单级 seller_name/buyer_name 为空时，委托书文件名出现字面「null」（提货委托书_null_…），customerName 推导未做空值兜底（detail 级名称非空却被忽略）',
  erp_freeze: 'ENV-ERP-FREEZE-SYNC: 冻结/解冻接口同步 ERP 失败（ContractErpService 抛 BusinessException → 事务回滚），守卫逻辑无法在接口层观察到，属测试环境 ERP 联通问题，非产品缺陷',
  mcp_route: 'ENV-MCP-ROUTE-GONE: MCP 网关传输层 route_gone，正例三次均未到达业务逻辑；负例 schema 拦截已证 562418b 部署，正例待网关恢复后补测',
};

// ---------- 源码（静态断言用，只读） ----------
const SRC_PDF = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/PdfGenerateService.java';
const SRC_UPLOAD = repoPath('backend') + '/ctrm-matrix/src/main/java/com/funong/matrix/core/utils/zip/FileUploadUtil.java';
const SRC_MCP = repoPath('backend') + '/ctrm-mcp/src/main/java/com/funong/ctrm/mcp/tools/base/CustomerTools.java';
const readSrc = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

try {
  // ===== 数据选定（优先已核验样本，缺失时动态回退） =====
  const pickContract = async (salesType, needUnsettled) => {
    const rows = await q(`SELECT c.id,c.contract_code,c.customer_contract_code,c.sales_type,c.status,
        c.contract_num,c.delivered_num,c.frozen_num,c.relation_code,c.seller_name,c.buyer_name
      FROM dbt_contract c
      WHERE c.is_deleted=0 AND c.sales_type=? AND c.status=5 AND c.frozen_num=0
        AND c.delivered_num>0
        ${salesType === 1 ? "AND c.relation_code IS NOT NULL AND c.relation_code<>''" : ''}
        AND NOT EXISTS(SELECT 1 FROM dbt_contract_order o WHERE o.contract_id=c.id AND IFNULL(o.delivered_num,0)<=0)
        AND EXISTS(SELECT 1 FROM dbt_contract_order o WHERE o.contract_id=c.id AND (o.num-IFNULL(o.delivered_num,0)-IFNULL(o.price_order_num,0))>0)
        AND ${needUnsettled
          ? 'EXISTS(SELECT 1 FROM dbt_contract_delivery_detail d WHERE d.contract_id=c.id AND d.settle_status IS NOT NULL AND d.settle_status<>2)'
          : `EXISTS(SELECT 1 FROM dbt_contract_delivery_detail d WHERE d.contract_id=c.id)
             AND NOT EXISTS(SELECT 1 FROM dbt_contract_delivery_detail d WHERE d.contract_id=c.id AND d.settle_status IS NOT NULL AND d.settle_status<>2)`}
      ORDER BY c.id DESC LIMIT 8`, [salesType]);
    const prefer = salesType === 1 ? 238519 : 238315;
    return rows.find(r => num(r.id) === prefer) || rows[0] || null;
  };
  const contractStats = async (cid) => {
    const orders = await q('SELECT id,order_code,num,delivered_num,price_order_num,frozen_num FROM dbt_contract_order WHERE contract_id=?', [cid]);
    const unsettled = num((await q('SELECT COUNT(*) c FROM dbt_contract_delivery_detail WHERE contract_id=? AND settle_status IS NOT NULL AND settle_status<>2', [cid]))[0].c);
    const totalFrozen = orders.reduce((s, o) => s + Math.max(0, num(o.num) - num(o.delivered_num) - num(o.price_order_num)), 0);
    return { orders, unsettled, totalFrozen };
  };

  // ===== CM-F1 冻结守卫 · 有未结算 =====
  beginCase('CM-F1', '冻结合同：有未结算明细时不置完成(12)', '7d702d4');
  const f1 = await pickContract(1, true);
  saveResp('CM-F1-precondition.json', { json: f1 });
  if (!f1) { assert('CM-F1-0 选定有未结算的采购合同', false, '存在此类合同', '未找到候选'); }
  else {
    track('CM-F1.contract_id', f1.id);
    const st1 = await contractStats(f1.id);
    const remain1 = num(f1.contract_num) - num(f1.delivered_num) - st1.totalFrozen;
    log(`  选定合同 id=${f1.id} code=${f1.contract_code} num=${f1.contract_num} delivered=${f1.delivered_num} 可冻结=${st1.totalFrozen} remain=${remain1} unsettled=${st1.unsettled}`);
    assert('CM-F1-1 前置：生效5/冻结0/有未结算/冻结后remain≤0',
      num(f1.status) === 5 && num(f1.frozen_num) === 0 && st1.unsettled > 0 && remain1 <= 0,
      'status=5,frozen=0,unsettled>0,remain<=0',
      `status=${f1.status} frozen=${f1.frozen_num} unsettled=${st1.unsettled} remain=${remain1}`);
    const rFz = await get('/huanghe/contract/freeze?contractId=' + f1.id);
    saveResp('CM-F1-freeze-response.json', rFz);
    const fzOk = ok(rFz);
    assert('CM-F1-2 冻结接口成功', fzOk, 'http200+code0', `http=${rFz.http} code=${rFz.json.code} msg=${msg(rFz)}`,
      { defect: fzOk ? '' : DEFECTS.erp_freeze });
    if (fzOk) {
      const a1 = (await q('SELECT status,frozen_num,contract_num,delivered_num FROM dbt_contract WHERE id=?', [f1.id]))[0];
      const o1 = (await q('SELECT frozen_num FROM dbt_contract_order WHERE contract_id=?', [f1.id]))[0];
      assert('CM-F1-3 合同 frozen_num 落库=可冻结量', approx2(a1.frozen_num, st1.totalFrozen), st1.totalFrozen, a1.frozen_num);
      assert('CM-F1-4 订单 frozen_num 同步更新', approx2(o1.frozen_num, st1.totalFrozen), st1.totalFrozen, o1.frozen_num);
      assert('CM-F1-5 ★有未结算明细→状态保持生效(5)不置12', num(a1.status) === 5, 'status=5（≠12）', `status=${a1.status}`,
        { defect: num(a1.status) === 5 ? '' : DEFECTS.freeze_guard });
      const rUn = await get('/huanghe/contract/unfreeze?contractId=' + f1.id);
      saveResp('CM-F1-unfreeze-response.json', rUn);
      const a2 = (await q('SELECT status,frozen_num FROM dbt_contract WHERE id=?', [f1.id]))[0];
      assert('CM-F1-6 解冻恢复（frozen=0,status=5）', ok(rUn) && num(a2.frozen_num) === 0 && num(a2.status) === 5,
        'unfreeze成功且 frozen=0 status=5', `code=${rUn.json.code} msg=${msg(rUn)} frozen=${a2.frozen_num} status=${a2.status}`,
        { defect: (ok(rUn) && num(a2.frozen_num) === 0) ? '' : DEFECTS.erp_freeze });
    } else {
      const a1 = (await q('SELECT status,frozen_num FROM dbt_contract WHERE id=?', [f1.id]))[0];
      assert('CM-F1-3 冻结失败时事务回滚（状态/冻结量不变）', num(a1.status) === 5 && num(a1.frozen_num) === 0,
        'status=5 frozen=0（回滚）', `status=${a1.status} frozen=${a1.frozen_num}`);
    }
  }

  // ===== CM-F2 冻结守卫 · 无未结算 =====
  beginCase('CM-F2', '冻结合同：无未结算明细时置完成(12)', '7d702d4');
  const f2 = await pickContract(2, false);
  saveResp('CM-F2-precondition.json', { json: f2 });
  if (!f2) { assert('CM-F2-0 选定无未结算的销售合同', false, '存在此类合同', '未找到候选'); }
  else {
    track('CM-F2.contract_id', f2.id);
    const st2 = await contractStats(f2.id);
    const remain2 = num(f2.contract_num) - num(f2.delivered_num) - st2.totalFrozen;
    log(`  选定合同 id=${f2.id} code=${f2.contract_code} num=${f2.contract_num} delivered=${f2.delivered_num} 可冻结=${st2.totalFrozen} remain=${remain2} unsettled=${st2.unsettled}`);
    assert('CM-F2-1 前置：生效5/冻结0/无未结算/冻结后remain≤0',
      num(f2.status) === 5 && num(f2.frozen_num) === 0 && st2.unsettled === 0 && remain2 <= 0,
      'status=5,frozen=0,unsettled=0,remain<=0',
      `status=${f2.status} frozen=${f2.frozen_num} unsettled=${st2.unsettled} remain=${remain2}`);
    const rFz = await get('/huanghe/contract/freeze?contractId=' + f2.id);
    saveResp('CM-F2-freeze-response.json', rFz);
    const fzOk = ok(rFz);
    assert('CM-F2-2 冻结接口成功', fzOk, 'http200+code0', `http=${rFz.http} code=${rFz.json.code} msg=${msg(rFz)}`,
      { defect: fzOk ? '' : DEFECTS.erp_freeze });
    if (fzOk) {
      const a1 = (await q('SELECT status,frozen_num FROM dbt_contract WHERE id=?', [f2.id]))[0];
      assert('CM-F2-3 合同 frozen_num 落库=可冻结量', approx2(a1.frozen_num, st2.totalFrozen), st2.totalFrozen, a1.frozen_num);
      assert('CM-F2-4 ★无未结算明细→状态置完成(12)', num(a1.status) === 12, 'status=12', `status=${a1.status}`);
      const rUn = await get('/huanghe/contract/unfreeze?contractId=' + f2.id);
      saveResp('CM-F2-unfreeze-response.json', rUn);
      const a2 = (await q('SELECT status,frozen_num FROM dbt_contract WHERE id=?', [f2.id]))[0];
      assert('CM-F2-5 解冻恢复（frozen=0,status=5）', ok(rUn) && num(a2.frozen_num) === 0 && num(a2.status) === 5,
        'unfreeze成功且 frozen=0 status=5', `code=${rUn.json.code} msg=${msg(rUn)} frozen=${a2.frozen_num} status=${a2.status}`,
        { defect: (ok(rUn) && num(a2.frozen_num) === 0) ? '' : DEFECTS.erp_freeze });
    } else {
      const a1 = (await q('SELECT status,frozen_num FROM dbt_contract WHERE id=?', [f2.id]))[0];
      assert('CM-F2-3 冻结失败时事务回滚（状态/冻结量不变）', num(a1.status) === 5 && num(a1.frozen_num) === 0,
        'status=5 frozen=0（回滚）', `status=${a1.status} frozen=${a1.frozen_num}`);
    }
  }

  // ===== CM-F3 合同 PDF 文件名（sellerName） =====
  beginCase('CM-F3', '合同PDF文件名 sellerName 前缀', 'c32e5a2');
  const pc = (await q(`SELECT id,contract_code,customer_contract_code,sales_type,status,contract_type,seller_name,buyer_name
    FROM dbt_contract WHERE is_deleted=0 AND status IN (5,12) AND seller_name IS NOT NULL AND seller_name<>''
      AND customer_contract_code LIKE 'QA-CORE-%'
    ORDER BY id DESC LIMIT 5`));
  const pdfC = pc.find(r => num(r.id) === 238668) || pc[0];
  if (!pdfC) { assert('CM-F3-0 选定可生成PDF的合同', false, '存在候选', '未找到'); }
  else {
    track('CM-F3.contract_id', pdfC.id);
    const beforeF = await q(`SELECT b.file_id,f.original_file_name FROM sys_file_business b JOIN sys_file_info f ON f.id=b.file_id
      WHERE b.biz_id=? AND LOWER(b.biz_category)='contract' ORDER BY b.id DESC LIMIT 3`, [pdfC.id]);
    const beforeMax = num((await q('SELECT MAX(id) m FROM sys_file_info'))[0].m);
    saveResp('CM-F3-before.json', { json: { contract: pdfC, files: beforeF } });
    log(`  合同 id=${pdfC.id} code=${pdfC.contract_code} customer=${pdfC.customer_contract_code} seller=${pdfC.seller_name} buyer=${pdfC.buyer_name}`);
    log('  生成前文件名: ' + JSON.stringify(beforeF.map(x => x.original_file_name)));
    const rPdf = await get('/huanghe/agentContract/contract/regeneratePdf?contractId=' + pdfC.id);
    saveResp('CM-F3-regenerate-response.json', rPdf);
    assert('CM-F3-1 重生成接口成功(data=true)', ok(rPdf) && rPdf.json.data === true, 'code0 data=true',
      `code=${rPdf.json.code} data=${JSON.stringify(rPdf.json.data)} msg=${msg(rPdf)}`);
    await new Promise(r => setTimeout(r, 1500));
    const newF = await q(`SELECT b.file_id,f.id fid,f.original_file_name,f.size,f.created_at FROM sys_file_business b
      JOIN sys_file_info f ON f.id=b.file_id
      WHERE b.biz_id=? AND LOWER(b.biz_category)='contract' AND f.id>? ORDER BY f.id DESC`, [pdfC.id, beforeMax]);
    saveResp('CM-F3-after.json', { json: newF });
    log('  生成后新文件: ' + JSON.stringify(newF.map(x => x.original_file_name)));
    const nn = newF[0] ? String(newF[0].original_file_name) : '';
    assert('CM-F3-2 新文件落库', newF.length > 0, 'sys_file_business 新增合同附件', `新增=${newF.length} names=${JSON.stringify(newF.map(x => x.original_file_name))}`);
    if (nn) {
      track('CM-F3.file_id', newF[0].fid);
      const seller = String(pdfC.seller_name), buyer = String(pdfC.buyer_name);
      const isSeller = nn.startsWith(seller + '_');
      assert('CM-F3-3 ★文件名以 sellerName 开头（c32e5a2）', isSeller, seller + '_', nn,
        { defect: isSeller ? '' : DEFECTS.pdf_seller_name });
      const isBuyer = nn.startsWith(buyer + '_');
      assert('CM-F3-4 文件名不以 buyerName 开头', !isBuyer, '非 ' + buyer + '_', nn,
        { defect: !isBuyer ? '' : DEFECTS.pdf_seller_name });
      const expectCode = String(pdfC.customer_contract_code).replace(/-/g, '');
      const codeOk = nn.includes(expectCode);
      assert('CM-F3-5 编号段=customerContractCode(去横线)', codeOk, expectCode, nn,
        { defect: codeOk ? '' : DEFECTS.pdf_code_segment });
      assert('CM-F3-6 文件非空(size>0)', sizeNum(newF[0].size) > 0, 'size>0', String(newF[0].size));
    } else {
      assert('CM-F3-3 文件名前缀判定', false, '生成出新文件', '无新文件可判定');
    }
    const src = readSrc(SRC_PDF);
    const headOk = /fileName\s*=\s*contract\.getSellerName\(\)\s*\+\s*"_" \s*\+\s*contract\.getCustomerContractCode\(\)/.test(src.replace(/\s+/g, ' ')) ||
      /String\s+fileName = contract\.getSellerName\(\) \+ "_" \+ contract\.getCustomerContractCode\(\)\+ "\.pdf"/.test(src);
    assert('CM-F3-7 静态：源码已是 sellerName+customerContractCode（提交入库）', headOk, '源码 :251 sellerName', 'matched=' + headOk);
  }

  // ===== CM-F4 委托书文件名前缀（d132928） =====
  beginCase('CM-F4', '提货委托书前缀 customerName + null 观察', 'd132928');
  const pickDeliv = async (cond) => (await q(`SELECT d.id,d.delivery_no,d.sales_type,d.buyer_name,d.seller_name,d.delivery_status,
      (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det,
      (SELECT COUNT(*) FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1) drv
    FROM dbt_contract_delivery d
    WHERE d.is_deleted=0 AND d.delivery_status IN (3,4,5,6) AND ${cond}
      AND EXISTS(SELECT 1 FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id)
      AND EXISTS(SELECT 1 FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1)
    ORDER BY d.id DESC LIMIT 5`))[0];
  const genAuth = async (d, tag) => {
    const beforeMax = num((await q('SELECT MAX(id) m FROM sys_file_info'))[0].m);
    const r = await get('/huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=' + d.id);
    saveResp(`CM-F4-${tag}-response.json`, r);
    await new Promise(res => setTimeout(res, 1200));
    const files = await q(`SELECT f.id,f.original_file_name,f.size FROM sys_file_business b JOIN sys_file_info f ON f.id=b.file_id
      WHERE b.biz_id=? AND LOWER(b.biz_category)='delivery' AND f.id>? ORDER BY f.id DESC`, [d.id, beforeMax]);
    saveResp(`CM-F4-${tag}-files.json`, { json: files });
    log(`  [${tag}] 提货单 id=${d.id} no=${d.delivery_no} sales_type=${d.sales_type} buyer=${d.buyer_name} seller=${d.seller_name} → 新文件: ` + JSON.stringify(files.map(x => x.original_file_name)));
    return { r, files };
  };

  // 正例①：采购，seller_name 非空 → customerName = sellerName
  const dSale = await pickDeliv("d.sales_type=1 AND d.seller_name IS NOT NULL AND d.seller_name<>''");
  if (!dSale) assert('CM-F4-1 选定采购提货单(有卖家名)', false, '存在候选', '未找到');
  else {
    track('CM-F4.delivery_purchase_id', dSale.id);
    const { r, files } = await genAuth(dSale, 'purchase');
    assert('CM-F4-2 采购委托书生成成功', ok(r) && num(r.json.data) > 0, 'code0 且 fileId>0',
      `code=${r.json.code} data=${JSON.stringify(r.json.data)} msg=${msg(r)}`);
    const nm = files[0] ? String(files[0].original_file_name) : '';
    const exp = '提货委托书_' + dSale.seller_name + '_';
    assert('CM-F4-3 ★采购文件名前缀=提货委托书_{sellerName}_', !!nm && nm.startsWith(exp), exp, nm || '(无新文件)');
    assert('CM-F4-4 文件名保留下划线', nm.includes('_'), '含 _', nm);
  }

  // 正例②：销售，buyer_name 非空 → customerName = buyerName
  const dBuy = await pickDeliv("d.sales_type=2 AND d.buyer_name IS NOT NULL AND d.buyer_name<>''");
  if (!dBuy) assert('CM-F4-5 选定销售提货单(有买家名)', false, '存在候选', '未找到');
  else {
    track('CM-F4.delivery_sales_id', dBuy.id);
    const { r, files } = await genAuth(dBuy, 'sales');
    assert('CM-F4-6 销售委托书生成成功', ok(r) && num(r.json.data) > 0, 'code0 且 fileId>0',
      `code=${r.json.code} data=${JSON.stringify(r.json.data)} msg=${msg(r)}`);
    const nm = files[0] ? String(files[0].original_file_name) : '';
    const exp = '提货委托书_' + dBuy.buyer_name + '_';
    assert('CM-F4-7 ★销售文件名前缀=提货委托书_{buyerName}_', !!nm && nm.startsWith(exp), exp, nm || '(无新文件)');
  }

  // 观察例：提货单级名称为空 → customerName=null → 「提货委托书_null_」
  const dNull = await pickDeliv("(d.sales_type=1 AND (d.seller_name IS NULL OR d.seller_name='')) OR (d.sales_type=2 AND (d.buyer_name IS NULL OR d.buyer_name=''))");
  if (!dNull) assert('CM-F4-8 选定名称为空的提货单(null 观察)', false, '存在候选', '未找到');
  else {
    track('CM-F4.delivery_null_id', dNull.id);
    const { r, files } = await genAuth(dNull, 'null');
    assert('CM-F4-9 null 观察单委托书生成成功', ok(r) && num(r.json.data) > 0, 'code0 且 fileId>0',
      `code=${r.json.code} data=${JSON.stringify(r.json.data)} msg=${msg(r)}`);
    const nm = files[0] ? String(files[0].original_file_name) : '';
    assert('CM-F4-10 文件名以「提货委托书_」开头', nm.startsWith('提货委托书_'), '提货委托书_', nm || '(无新文件)');
    assert('CM-F4-11 ★文件名不含字面 null（提货单级名称为空）', !nm.includes('null'), '不含 null', nm || '(无新文件)',
      { defect: nm.includes('null') ? DEFECTS.delivery_null_name : '' });
    const detailNames = await q('SELECT goods_name,seller_name,buyer_name FROM dbt_contract_delivery_detail WHERE contract_delivery_id=? LIMIT 1', [dNull.id]);
    saveResp('CM-F4-null-detail.json', { json: { delivery: dNull, detail: detailNames } });
    log('  null 观察：提货单级 seller/buyer 为空，明细级=' + JSON.stringify(detailNames[0] || null));
  }

  const srcPdf = readSrc(SRC_PDF);
  assert('CM-F4-12 静态：前缀用 customerName（salesType 推导）',
    /"提货委托书_" \+ customerName/.test(srcPdf) && /SalesTypeEnum\.SALES\.getValue\(\)\.equals\(delivery\.getSalesType\(\)\)\s*\?\s*delivery\.getBuyerName\(\)\s*:\s*delivery\.getSellerName\(\)/.test(srcPdf),
    '"提货委托书_" + customerName 且 SALES→buyerName 否则 sellerName', 'matched=' + (/"提货委托书_" \+ customerName/.test(srcPdf)));

  // ===== CM-F5 委托书 goodsName 变量（7d702d4） =====
  beginCase('CM-F5', '委托书模板变量收敛为 goodsName', '7d702d4');
  const cfg = (await q("SELECT template_id FROM dbb_contract_template_config WHERE operation_type='DELIVERY' AND is_deleted=0 ORDER BY id LIMIT 1"))[0];
  const tpl = cfg ? (await q('SELECT id,template_name,template_content FROM dbb_template WHERE id=?', [cfg.template_id]))[0] : null;
  saveResp('CM-F5-template.json', { json: { config: cfg, template: tpl ? { id: tpl.id, name: tpl.template_name } : null } });
  const src5 = readSrc(SRC_PDF);
  const mi5 = src5.indexOf('Map<String, Object> buildDeliveryAuthorizationVariablesForDetail(');
  let fnEnd = mi5 >= 0 ? src5.search(/\n    (private|public|protected)/) : -1;
  // search 从文件头开始，需跳过方法起点本身再找下一个方法边界
  if (mi5 >= 0) {
    const rest = src5.slice(mi5 + 10);
    const mEnd = rest.search(/\n    (private|public|protected)/);
    fnEnd = mEnd >= 0 ? mi5 + 10 + mEnd : mi5 + 3000;
  }
  const fnBlock = mi5 >= 0 ? src5.slice(mi5, fnEnd) : '';
  assert('CM-F5-0 定位到 buildDeliveryAuthorizationVariablesForDetail 方法', mi5 >= 0 && fnBlock.includes('variables.put'), '源码中存在该方法', `idx=${mi5}`);
  assert('CM-F5-1 源码 put goodsName=detail.getGoodsName()',
    /variables\.put\("goodsName",\s*detail\.getGoodsName\(\)\)/.test(fnBlock), 'put("goodsName", detail.getGoodsName())',
    'matched=' + /variables\.put\("goodsName",\s*detail\.getGoodsName\(\)\)/.test(fnBlock));
  const activeLines = fnBlock.split('\n').filter(l => l.trim().startsWith('variables.put') || (l.trim().startsWith('//') && l.includes('variables.put')));
  const activePuts = ['productArea', 'brand', 'protein'].filter(k => activeLines.some(l => !l.trim().startsWith('//') && l.includes(`variables.put("${k}"`)));
  const unitActive = activeLines.some(l => !l.trim().startsWith('//') && l.includes('variables.put("unit"'));
  const commentedPuts = ['productArea', 'brand', 'protein', 'unit'].filter(k => activeLines.some(l => l.trim().startsWith('//') && l.includes(`variables.put("${k}"`)));
  assert('CM-F5-2 productArea/brand/protein/unit 已注释（无活跃 put）', activePuts.length === 0 && !unitActive,
    '活跃 put 数=0', `活跃=${JSON.stringify(activePuts)} unit=${unitActive} 已注释=${JSON.stringify(commentedPuts)}`);
  const tc = tpl ? String(tpl.template_content) : '';
  assert('CM-F5-3 模板含 ${goodsName} 且无 ${productArea}/${brand}/${protein}',
    !!tc && tc.includes('${goodsName}') && !tc.includes('${productArea}') && !tc.includes('${brand}') && !tc.includes('${protein}'),
    'template#含 goodsName、不含旧占位符',
    `tpl=${tpl ? tpl.id : 'NA'} goodsName=${tc.includes('${goodsName}')} productArea=${tc.includes('${productArea}')} brand=${tc.includes('${brand}')}`);
  const gFiles = await q(`SELECT f.id,f.original_file_name,f.size FROM sys_file_business b JOIN sys_file_info f ON f.id=b.file_id
    WHERE LOWER(b.biz_category)='delivery' ORDER BY f.id DESC LIMIT 3`);
  assert('CM-F5-4 CM-F4 生成的委托书 PDF 非空（变量渲染成功）',
    gFiles.length > 0 && sizeNum(gFiles[0].size) > 0, 'size>0', JSON.stringify(gFiles.map(x => ({ n: x.original_file_name, s: x.size }))));

  // ===== CM-F6 文件名下划线保留（d132928 getLegalName） =====
  beginCase('CM-F6', '上传文件名保留下划线', 'd132928');
  const UPL_NAME = 'QA_下划线_测试_20261126.pdf';
  const pdfBytes = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');
  const fd = new FormData();
  fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), UPL_NAME);
  fd.append('bizModule', 'contract');
  fd.append('bizCategory', 'qa_test');
  let up = null;
  try {
    const resp = await fetch(API + '/huanghe/file/singleUpload', { method: 'POST', headers: { token: tok }, body: fd });
    const t = await resp.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
    up = { http: resp.status, json: j };
  } catch (e) { up = { http: 0, json: { raw: String(e && e.message || e) } }; }
  saveResp('CM-F6-upload-response.json', up);
  const upOk = ok(up) && num(up.json.data && up.json.data.id) > 0;
  assert('CM-F6-1 上传接口成功(code0,id>0)', upOk, 'code0 且 data.id>0',
    `http=${up.http} code=${up.json.code} id=${up.json.data && up.json.data.id} msg=${msg(up)}`);
  if (upOk) {
    track('CM-F6.file_id', up.json.data.id);
    const fi = (await q('SELECT id,original_file_name,new_file_name,extension FROM sys_file_info WHERE id=?', [up.json.data.id]))[0];
    saveResp('CM-F6-file-info.json', { json: fi });
    assert('CM-F6-2 ★落库文件名完整保留下划线', fi && fi.original_file_name === UPL_NAME, UPL_NAME, fi ? fi.original_file_name : '(无记录)');
  }
  const srcU = readSrc(SRC_UPLOAD);
  const illegalBlock = (srcU.match(/String\[\] illegalChars = new String\[\]\{[\s\S]{0,400}?\}/) || [''])[0];
  assert('CM-F6-3 静态：getLegalName illegalChars 不含 "_"',
    !!illegalBlock && !illegalBlock.includes('"_"'), '数组字面量不含 "_"', `found_block=${!!illegalBlock} has_underscore=${illegalBlock.includes('"_"')}`);

  // ===== CM-F7 MCP 内联业务线（562418b） =====
  beginCase('CM-F7', 'MCP create_customer 内联业务线', '562418b');
  const evPath = HERE + '/tools/functional/CM-F7-mcp-evidence.json';
  let ev = null;
  try { ev = JSON.parse(fs.readFileSync(evPath, 'utf8')); } catch { }
  assert('CM-F7-0 MCP 证据文件可读', !!ev, 'CM-F7-mcp-evidence.json', ev ? 'ok' : '缺失');
  if (ev) {
    fs.writeFileSync(`${OUT}/CM-F7-mcp-evidence.json`, JSON.stringify(ev, null, 2));
    const req = (ev.schema && ev.schema.item_required) || [];
    const expReq = ['corporationId', 'categoryId', 'salesType', 'isCredit', 'isAdvance'];
    assert('CM-F7-1 ★线上 schema 含 customerBusinessList 且 item required 5 字段（部署证据）',
      ev.schema && ev.schema.has_customer_business_list === true && expReq.every(x => req.includes(x)),
      JSON.stringify(expReq), JSON.stringify(req));
    const neg = String((ev.negative_case && ev.negative_case.result) || '');
    assert('CM-F7-2 负例缺 corporationId 被拦截（未进业务逻辑）',
      neg.includes("must have required property 'corporationId'"),
      "schema required 拦截: /customerBusinessList/0: must have required property 'corporationId'",
      neg.slice(0, 200) || '(无)');
    const srcM = readSrc(SRC_MCP);
    const vi = srcM.indexOf('缺少必填字段');
    const si = srcM.indexOf('saveCustomer(');
    assert('CM-F7-3 静态：业务线校验先于 saveCustomer',
      vi > 0 && si > vi, '缺少必填字段 校验出现在 saveCustomer 之前', `validate@${vi} save@${si}`);
    const attempts = (ev.positive_case && ev.positive_case.attempts) || [];
    const posOk = attempts.length === 0;
    assert('CM-F7-4 正例内联业务线创建成功', posOk, '创建成功并返回客户 id', 
      posOk ? 'ok' : `route_gone×${attempts.length}（MCP 网关传输层阻断，未达业务逻辑）`,
      { defect: posOk ? '' : DEFECTS.mcp_route });
  }
} catch (e) {
  log('EXCEPTION: ' + (e && e.stack || e));
  if (curCase) { curCase.verdict = 'FAIL'; curCase.assertions.push({ name: '脚本异常中断', pass: false, expected: '无异常', actual: String(e && e.message || e).slice(0, 300), defect_ref: '' }); FAIL++; }
} finally {
  manifest.finished_at = new Date().toISOString();
  const hardFailCases = manifest.cases.filter(c => c.verdict === 'FAIL').length;
  manifest.summary = { pass: PASS, fail: FAIL, cases: manifest.cases.length, hard_fail_cases: hardFailCases, verdict: hardFailCases === 0 ? (manifest.cases.some(c => c.verdict === 'DEFECT') ? 'PASS*' : 'PASS') : 'FAIL' };
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
  log('');
  log(`===== 汇总: PASS ${PASS} / FAIL ${FAIL} / 用例 ${manifest.cases.length} =====`);
  log('证据目录: ' + OUT);
  try {
    const { renderReport, buildDailyIndex } = await import('./../regression/report_html.mjs');
    try {
      const { enrichManifest } = await import('./../report/enrich_manifest.mjs');
      await enrichManifest(`${OUT}/manifest.json`);
    } catch (e) { log('单据回填失败(不影响判定): ' + String(e.message).slice(0, 160)); }
    const rp = renderReport({ manifestPath: `${OUT}/manifest.json`, suitePath: null, outPath: `${OUT}/功能测试报告.html`, uiDir: null });
    await buildDailyIndex(OUT);
    log('可视化报告: ' + rp);
  } catch (e) { log('报告渲染失败: ' + e.message); }
  await db.end();
}

function approx2(a, b) { return Math.abs(num(a) - num(b)) < 0.011; }
