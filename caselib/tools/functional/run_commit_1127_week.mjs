// ============================================================================
// 本周提交功能测试 · 2026-11-27（后端 2697d5d4 / 前端 a5efd85，含快进新增 0df69105）
// 提交点（后端 3 笔 + 前端 1 笔，均已 diff 精读）：
//   0df69105 (11-26 18:20) = ① InvoiceRelationService 两处 END 判定去掉 invoiceNum>0 前提：
//                                saveInvoiceRelation :142-147 + saveInvoiceMultiBusiness :203-208
//                                currentAllocateNum >= invoiceNum 即 END(6)，num=0 负数金额发票分配后直接完结
//                                （旧行为 num=0 落 FINISH(3)）
//   2697d5d4 (11-27 13:47) = ② ContractExportDTO:60 baseDiffPrice 默认 BigDecimal.ZERO
//                            ③ DbtContractMapper:156 CASE WHEN base_diff_price=0 THEN 0（原 THEN NULL）
//                            ④ ContractService.queryContract :120-124 订单行 baseDiffPrice 为空/0 → setBaseDiffPrice(ZERO)
//                            ⑤ ContractDeliveryService :2124-2126 结算审核通过时 settleNum==0 → setInvoiceStatus(2)
//                            （2697d5d4 实际仅 4 文件 7+/2-，以上 ②③④⑤ 即全部 hunk；无其他改动）
//   a5efd85 (前端 15:41)   = ⑥ 4 个 vue：purchase/sale ContractCreateFormIndependent.vue loadDetailData 内
//                                nextTick 自动调 handleBankInvoice；purchase/sale ModifyApplyForm.vue
//                                解构新增 priceDepositRatio + form.priceDepositRatio 赋值 + handleDetailData 内 nextTick
//   44975d8 (前端 15:43 合并) = ⑦ 快进带入 11-26 两笔前端提交（今日进入被测分支，一并覆盖）：
//                                a75e8e5 deliveryPurchaseInvoice.vue 分配数量/金额>0 校验注释放开（配套 b93f5d7d/0df69105 支持 0/负数）
//                                403ca32 customer add-or-update-form.vue 新增客户分类/合同提供方/客户群名称 3 字段
//   （归属修正 2026-11-27 二轮）CustomJeecgEntityExcelView 样式缓存 key 改列索引实为 531a6b8b(11-11) 历史修复，
//                                与 2697d5d4 无关（git show 2697d5d4 仅 4 文件，全分支近一周无该文件改动），
//                                WK-G4 保留作历史回归验证、标注真实归属。
// 用法: node tools/functional/run_commit_1127_week.mjs            （全量）
//       node tools/functional/run_commit_1127_week.mjs --only=WK-G3 （只跑单组，失败只重跑该组）
//       --only 取值: WK-G1..WK-G7
//       测试数据每次动态挑选（pickNum0Invoice/pickDetail/pickSettle0Detail/pickBdpContract），脚本可重复执行
// 证据: reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { openUi } from '../regression/ui_layer.mjs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, logs, dbLabel, token as cfgToken } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_1127_week.mjs';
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
    id: 'WK-G1', short: 'num=0发票直接完结', layer: 'API+静态',
    name: 'num=0 负数金额发票分配后直接 END（saveRelation + saveMultiBusiness 两条路径，0df69105）',
    api: 'POST /huanghe/invoice/saveRelation → DELETE deleteRelation 清理；POST /huanghe/invoice/saveMultiBusiness → 清理',
    precondition: '动态挑选 num=0 干净发票 pickNum0Invoice（status=2/alloc=0/amount=0/无活跃relation）+ 干净明细 pickDetail（invoiced=0/settle>0）',
    source: 'InvoiceRelationService.saveInvoiceRelation :142-147 与 saveInvoiceMultiBusiness :203-208（currentAllocateNum>=invoiceNum 即 END）',
    expected: [
      'businessNum=0/businessPrice=-10 保存成功，relation 落库 business_num=0/business_price=-10',
      '★发票 status 直接置 END(6)（旧行为 num=0 落 FINISH(3)）',
      '明细 invoiced_amount 同步 -10（modifyDeliverAmount）',
      'saveMultiBusiness 同路径同样直接 END(6)',
      'deleteRelation 清理后发票/明细恢复基线（status=2/alloc=0/amount=0/invoiced=0）',
    ],
  },
  {
    id: 'WK-G2', short: 'baseDiffPrice归零', layer: 'API+静态',
    name: '查询/导出 baseDiffPrice 空值归 0 不再返回 null（2697d5d4 ②③④）',
    api: 'POST /huanghe/contract/query（condition.contractCode 精确查询——contractId 条件实测不过滤，见 DEF-QUERY-CONTRACTID；零基差合同 + 非零基差合同各一）',
    precondition: '动态挑选订单行 base_diff_price 全空/0 的合同 pickBdpContract(zero) 与全非 0 的合同 pickBdpContract(nonzero)',
    source: 'ContractExportDTO:60 默认 ZERO + DbtContractMapper:156 CASE WHEN base_diff_price=0 THEN 0 + ContractService:120-124 else 归零',
    expected: [
      '零基差合同查询返回 baseDiffPrice=0（非 null）',
      '非零基差合同查询返回订单行原值（不被抹 0）',
      '静态：ContractExportDTO baseDiffPrice 默认 BigDecimal.ZERO',
      '静态：DbtContractMapper CASE WHEN base_diff_price=0 THEN 0 ELSE ... END',
      '静态：ContractService else 分支 setBaseDiffPrice(BigDecimal.ZERO)',
    ],
  },
  {
    id: 'WK-G3', short: '结算0数量免开票', layer: 'API',
    name: '结算数量 0 审核通过后明细免开票 invoice_status=2（2697d5d4 ⑤）',
    api: 'POST /huanghe/contractDelivery/settleApply（settleNum=0）→ GET /settleAudit?pass=true',
    precondition: '动态挑选单明细提货单的 settle0 明细 pickSettle0Detail（settle_status=0/invoice_status=1/合同 contract_num≠delivered_num 防完结退款）',
    source: 'ContractDeliveryService :2124-2126 if (settleNum==0) setInvoiceStatus(2)',
    expected: [
      'settleApply(settleNum=0) 成功，明细停在 settle_status=1(结算中)、提货单 SETTLING(7)（量差>0.5 不自动审核）',
      'settleAudit(pass=true) 通过后明细 settle_status=2',
      '★明细 invoice_status=2（免开票，2697d5d4 新行为；旧为保持 1）',
      '提货单 delivery_status=5(已完成)',
      '合同未被误置完结（contract_num≠delivered_num 验证）',
    ],
  },
  {
    id: 'WK-G4', short: 'Excel样式缓存key', layer: '静态',
    name: 'Excel 日期样式缓存 key 改列索引防 4000 样式上限（531a6b8b 11-11 历史修复回归验证；归属修正：非 2697d5d4）',
    api: '（纯源码静态断言）CustomJeecgEntityExcelView',
    precondition: '源码可读',
    source: '531a6b8b(11-11 "FIX excel的问题")：CustomJeecgEntityExcelView:295 key=cell.getColumnIndex()+"|"+excelFormat、:511 key=cell.getColumnIndex()+"|general"（git log -S 证实 getColumnIndex 引入/identityHashCode 移除均在 531a6b8b）',
    expected: [
      'applyDateCell 缓存 key 使用 cell.getColumnIndex()',
      '不再出现 identityHashCode(original) 作为缓存 key',
    ],
  },
  {
    id: 'WK-G5', short: '前端保证金接线', layer: '静态',
    name: '合同创建/修改表单保证金字段自动取值（a5efd85 ⑥，4 个 vue 静态断言）',
    api: '（纯前端静态断言）purchase/sale ContractCreateFormIndependent.vue + ModifyApplyForm.vue',
    precondition: '前端源码可读',
    source: 'a5efd85：loadDetailData 内 nextTick 自动调 handleBankInvoice；ModifyApplyForm 解构 priceDepositRatio 并回填 form',
    expected: [
      'purchase+sale ContractCreateFormIndependent.vue：loadDetailData 内 nextTick(()=>handleBankInvoice(...))',
      'purchase+sale ModifyApplyForm.vue：解构含 priceDepositRatio 且 form.priceDepositRatio = priceDepositRatio',
      'purchase+sale ModifyApplyForm.vue：handleDetailData 内 nextTick(()=>handleBankInvoice(...))',
    ],
  },
  {
    id: 'WK-G6', short: '保证金自动取值UI实测', layer: 'UI',
    name: '合同修改弹窗保证金比例自动取值 UI 实测（a5efd85 ⑥，headless Chrome 真实点击）',
    api: 'UI: 采购合同列表行菜单「修改」→ 合同修改申请弹窗（打开即加载详情）→ 自动请求 customerBusiness/getBusiness',
    precondition: '动态挑选拥有客户业务配置（dbb_customer_business.contract_deposit_ratio 非空>0）的生效一口价合同；只读验证，不提交弹窗',
    source: 'a5efd85：handleDetailData 内 nextTick(()=>handleBankInvoice(...)) 自动取值 → form.depositRate/priceDepositRatio 回填',
    expected: [
      '弹窗打开后无需任何人工触发，自动发起 customerBusiness/getBusiness（网络留痕）',
      '★「保证金比例」输入框自动取值为非空数值（与客户业务配置一致，a5efd85 修复「保证金显示问题」）',
      '只读验证：直接关闭弹窗，不提交、不产生业务数据',
    ],
  },
  {
    id: 'WK-G7', short: '合并带入前端2笔', layer: '静态',
    name: '44975d8 合并快进带入的 11-26 前端 2 笔（a75e8e5 发票分配校验放开 + 403ca32 客户表单 3 字段）',
    api: '（纯前端静态断言）deliveryPurchaseInvoice.vue + customer/add-or-update-form.vue + 后端 DTO 对称性',
    precondition: '前端/后端源码可读',
    source: 'a75e8e5：handleSubmit 分配数量/金额>0 校验整块注释（配套 b93f5d7d/0df69105 允许 0/负数）；403ca32：labelList 新增 customerCategory/contractProvider(我方0/对方1 必填)/customerGroupName 三字段 + form 默认值',
    expected: [
      'deliveryPurchaseInvoice.vue：num<=0/price<=0 校验块已被注释放开（不再前端拦截 0/负数分配）',
      'customer 表单新增 客户分类/合同提供方/客户群名称 三字段，合同提供方 radio 我方0/对方1 且必填、默认 0',
      '前后端对称：DbbCustomerEntity + CustomerAddDTO/UpdDTO 均含三字段（无前端发了后端不收的断层）',
    ],
  },
];
manifest.groups = [{ key: 'commit_points', label: '提交点验证（每个用例对应一次开发提交的改动范围）', ids: CASE_META.map(x => x.id) }];
manifest.case_meta = CASE_META;

const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 本周提交功能测试（num=0发票直接完结 / baseDiffPrice归零 / 结算0免开票 / Excel样式缓存回归 / 前端保证金接线 / 合并带入前端2笔）=====');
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
const del = (p) => call('DELETE', p);
const num = (x) => Number(x);
const msg = (r) => String(r.json.message || r.json.msg || r.json.raw || '').slice(0, 240);
const ok = (r) => r.http === 200 && (r.json.code === 0 || r.json.success === true);
const saveResp = (n, r) => fs.writeFileSync(`${OUT}/${n}`, JSON.stringify(r, null, 2));

// 分组执行：node xxx.mjs --only=WK-G3 只跑指定用例组（失败只重跑该组，不再整轮重跑）
const ONLY = (process.argv[2] || '').startsWith('--only=') ? process.argv[2].slice(7) : '';
const want = (id) => !ONLY || ONLY === id;
// 动态挑选干净测试数据：每次避开已消耗/被污染的数据，保证脚本可重复执行
const pickNum0Invoice = async () => (await q(`SELECT id,num,allocate_num,amount,status FROM dbp_invoice
  WHERE is_deleted=0 AND sales_type=1 AND status=2 AND allocate_num=0 AND amount=0 AND num=0
  AND NOT EXISTS(SELECT 1 FROM dbp_invoice_relation r WHERE r.invoice_id=dbp_invoice.id AND r.is_deleted=0)
  ORDER BY id DESC LIMIT 1`))[0] || null;
const pickDetail = async () => (await q(`SELECT id,settle_num,invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail
  WHERE is_deleted=0 AND sales_type=1 AND invoiced_num=0 AND invoiced_amount=0 AND settle_num>0
  ORDER BY id DESC LIMIT 1`))[0] || null;
// 结算0测试数据：单明细提货单 + 待结算 + 合同未提完（防触发合同完结+保证金退款）
const pickSettle0Detail = async () => (await q(`SELECT d.id AS detail_id, d.contract_delivery_id AS delivery_id, d.contract_id,
    d.apply_num, d.delivery_price, c.contract_code, c.contract_num, c.delivered_num, cd.delivery_no
  FROM dbt_contract_delivery_detail d
  JOIN dbt_contract c ON c.id=d.contract_id
  JOIN dbt_contract_delivery cd ON cd.id=d.contract_delivery_id
  WHERE d.is_deleted=0 AND d.sales_type=1 AND d.settle_num=0 AND d.settle_status=0 AND d.invoice_status=1
    AND cd.is_deleted=0 AND cd.delivery_status=4
    AND c.contract_num <> c.delivered_num
    AND (SELECT COUNT(*) FROM dbt_contract_delivery_detail d2 WHERE d2.contract_delivery_id=d.contract_delivery_id AND d2.is_deleted=0)=1
    AND NOT EXISTS(SELECT 1 FROM dbt_contract_delivery_detail d3 WHERE d3.contract_delivery_id=d.contract_delivery_id
      AND d3.is_deleted=0 AND d3.settle_status IN (1,2))
  ORDER BY d.id DESC LIMIT 1`))[0] || null;
// baseDiffPrice 测试数据：订单行基差全空/0（期望归 0）或全非 0（期望原值透传）
const pickBdpContract = async (mode) => {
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
};

let PASS = 0, FAIL = 0;
let curCase = null;
const beginCase = (id, name, basis) => {
  curCase = { case_id: id, name, basis, verdict: 'PASS', assertions: [], created_ids: [] };
  manifest.cases.push(curCase);
  log(''); log(`===== [${id}] ${name} (${basis}) =====`);
};
const track = (k, v) => { if (curCase && v != null) curCase.created_ids.push({ kind: k, id: v }) };
const assert = (name, pass, expected, actual, opt = {}) => {
  if (pass) PASS++; else FAIL++;
  curCase.assertions.push({ name, pass, expected, actual, defect_ref: opt.defect || '' });
  if (!pass && !opt.defect) curCase.verdict = 'FAIL';
  if (!pass && opt.defect) curCase.verdict = curCase.verdict === 'FAIL' ? 'FAIL' : 'DEFECT';
  log(`  ${pass ? 'PASS' : (opt.defect ? 'FAIL[问题登记]' : 'FAIL')} ${name} | expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}${opt.defect ? ' | ' + opt.defect : ''}`);
};

const DEFECTS = {
  num0_not_end: 'DEF-INV-NUM0-NOT-END: num=0 发票分配后未直接完结（0df69105 未生效）——currentAllocateNum(0)>=invoiceNum(0) 应置 END(6)，实测落 FINISH(3)/其他，折让/红冲发票分配后仍停在已分配态',
  basediff_null: 'DEF-CONTRACT-BASEDIFF-NULL: queryContract 返回 baseDiffPrice=null（2697d5d4 归零逻辑未生效）——导出/查询空基差仍显示 null 而非 0',
  settle0_invoice_status: 'DEF-SETTLE0-INVOICE-STATUS: 结算数量 0 审核通过后明细 invoice_status 未置 2（2697d5d4 未生效）——免开票标记缺失，0 数量结算明细仍显示可开票',
  fe_deposit_autofill: 'DEF-FE-DEPOSIT-AUTOFILL: 前端保证金比例字段未自动取值/未接线（a5efd85 未生效）——loadDetailData/handleDetailData 未自动调 handleBankInvoice 或 priceDepositRatio 未回填',
  query_contractid_no_filter: 'DEF-QUERY-CONTRACTID: contract/query 的 condition.contractId 不参与过滤——传指定 contractId 仍返回最新 N 条通用列表（实测传 238704 返回 238716~238706 不含目标），condition.contractCode 精确过滤正常，疑 contractId 条件未接入 SQL',
};

// ---------- 源码/前端（静态断言用，只读） ----------
const SRC_RELATION = repoPath('backend') + '/ctrm-pay/src/main/java/com/funong/ctrm/pay/service/InvoiceRelationService.java';
const SRC_EXPORT_DTO = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/entity/dto/ContractExportDTO.java';
const SRC_MAPPER = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/mapper/DbtContractMapper.java';
const SRC_CONTRACT_SVC = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractService.java';
const SRC_DELIVERY_SVC = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractDeliveryService.java';
const SRC_EXCEL_VIEW = repoPath('backend') + '/ctrm-common/src/main/java/com/funong/ctrm/common/util/CustomJeecgEntityExcelView.java';
const FE_PUR_CFI = repoPath('frontend') + '/src/views/contract/purchase/contract/detail/components/ContractCreateFormIndependent.vue';
const FE_SALE_CFI = repoPath('frontend') + '/src/views/contract/sale/contract/detail/components/ContractCreateFormIndependent.vue';
const FE_PUR_MAF = repoPath('frontend') + '/src/views/contract/purchase/contract/detail/components/ModifyApplyForm.vue';
const FE_SALE_MAF = repoPath('frontend') + '/src/views/contract/sale/contract/detail/components/ModifyApplyForm.vue';
const FE_DELIVERY_INV = repoPath('frontend') + '/src/components/delivery/deliveryPurchaseInvoice.vue';
const FE_CUSTOMER_FORM = repoPath('frontend') + '/src/views/setting/client_manage/customer/components/add-or-update-form.vue';
const SRC_CUSTOMER_ENTITY = repoPath('backend') + '/ctrm-base/src/main/java/com/funong/ctrm/base/entity/DbbCustomerEntity.java';
const SRC_CUSTOMER_ADD = repoPath('backend') + '/ctrm-base/src/main/java/com/funong/ctrm/base/entity/dto/CustomerAddDTO.java';
const SRC_CUSTOMER_UPD = repoPath('backend') + '/ctrm-base/src/main/java/com/funong/ctrm/base/entity/dto/CustomerUpdDTO.java';
const readSrc = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

try {
  // ===== WK-G1 num=0 发票分配直接完结（0df69105） =====
  if (want('WK-G1')) {
  beginCase('WK-G1', 'num=0 负数金额发票分配后直接 END（两条路径）', '0df69105');
  const inv0 = await pickNum0Invoice();
  const det0 = await pickDetail();
  const INV = inv0 ? inv0.id : -1, DET = det0 ? det0.id : -1;
  if (!inv0 || !det0) assert('WK-G1-0 选定 num=0 干净发票+明细', false, '存在干净候选', `inv=${inv0 && inv0.id} det=${det0 && det0.id}`);
  const invBase = (await q('SELECT num,allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV]))[0];
  const detBase = (await q('SELECT settle_num,invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET]))[0];
  saveResp('WK-G1-precondition.json', { json: { invoice: invBase, detail: detBase } });
  log(`  基线 invoice#${INV}: num=${invBase.num} alloc=${invBase.allocate_num} amount=${invBase.amount} status=${invBase.status} | detail#${DET}: settle=${detBase.settle_num} invoiced=${detBase.invoiced_num}`);
  assert('WK-G1-0 前置：发票 num=0/alloc=0/amount=0/status=2 且明细 invoiced=0',
    approx2(invBase.num, 0) && approx2(invBase.allocate_num, 0) && approx2(invBase.amount, 0) && num(invBase.status) === 2 && approx2(detBase.invoiced_num, 0),
    'num=0 alloc=0 amount=0 status=2 invoiced=0',
    `num=${invBase.num} alloc=${invBase.allocate_num} amount=${invBase.amount} status=${invBase.status} invoiced=${detBase.invoiced_num}`);

  // G1-1 saveRelation 路径
  const r1 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV, refBizType: '1', refBizId: DET, businessNum: 0, businessPrice: -10 }]);
  saveResp('WK-G1-1-saverelation.json', r1);
  assert('WK-G1-1 businessNum=0/businessPrice=-10 保存成功', ok(r1), 'http200+code0', `code=${r1.json.code} msg=${msg(r1)}`);
  const rels1 = await q('SELECT id,business_num,business_price FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC', [INV, DET]);
  if (rels1.length) track('WK-G1.relation_id', rels1[0].id);
  assert('WK-G1-2 relation 落库 num=0/price=-10', rels1.length > 0 && approx2(rels1[0].business_num, 0) && approx2(rels1[0].business_price, -10),
    'business_num=0 business_price=-10', JSON.stringify(rels1[0] || null));
  {
    const invMid = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV]))[0];
    const detMid = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET]))[0];
    saveResp('WK-G1-after-saverelation.json', { json: { invoice: invMid, detail: detMid } });
    assert('WK-G1-3 ★saveRelation 后发票 status=END(6)（0df69105：num=0 直接完结，旧 FINISH(3)）',
      num(invMid.status) === 6, 'status=6', `status=${invMid.status} alloc=${invMid.allocate_num} amount=${invMid.amount}`,
      { defect: num(invMid.status) === 6 ? '' : DEFECTS.num0_not_end });
    assert('WK-G1-4 明细同步 invoiced_amount=-10', approx2(detMid.invoiced_amount, -10) && approx2(detMid.invoiced_num, 0),
      'invoiced_num=0 invoiced_amount=-10', `num=${detMid.invoiced_num} amount=${detMid.invoiced_amount}`);
  }
  // 清理 G1-1
  if (rels1.length) {
    const rDel = await del('/huanghe/invoice/deleteRelation?ids=' + rels1[0].id);
    saveResp('WK-G1-cleanup1.json', rDel);
    assert('WK-G1-5 清理接口成功', ok(rDel), 'http200+code0', `code=${rDel.json.code} msg=${msg(rDel)}`);
    const invF1 = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV]))[0];
    const detF1 = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET]))[0];
    assert('WK-G1-6 清理后发票恢复基线(status=2/alloc=0/amount=0)',
      num(invF1.status) === 2 && approx2(invF1.allocate_num, 0) && approx2(invF1.amount, 0),
      'status=2 alloc=0 amount=0', `status=${invF1.status} alloc=${invF1.allocate_num} amount=${invF1.amount}`);
    assert('WK-G1-7 清理后明细恢复基线(invoiced=0)', approx2(detF1.invoiced_num, 0) && approx2(detF1.invoiced_amount, 0),
      'invoiced_num=0 invoiced_amount=0', `num=${detF1.invoiced_num} amount=${detF1.invoiced_amount}`);
  }

  // G1-2 saveMultiBusiness 路径（0df69105 第二处改动）
  const r2 = await post('/huanghe/invoice/saveMultiBusiness', {
    invoiceId: INV,
    businessRelationList: [{ refBizType: '1', refBizId: DET, businessNum: 0, businessPrice: -10 }],
  });
  saveResp('WK-G1-8-savemulti.json', r2);
  assert('WK-G1-8 saveMultiBusiness 保存成功', ok(r2), 'http200+code0', `code=${r2.json.code} msg=${msg(r2)}`);
  {
    const invMid2 = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV]))[0];
    saveResp('WK-G1-after-savemulti.json', { json: invMid2 });
    assert('WK-G1-9 ★saveMultiBusiness 后发票 status=END(6)（0df69105 第二处）',
      num(invMid2.status) === 6, 'status=6', `status=${invMid2.status} alloc=${invMid2.allocate_num} amount=${invMid2.amount}`,
      { defect: num(invMid2.status) === 6 ? '' : DEFECTS.num0_not_end });
  }
  // 清理 G1-2（破坏性放组内最后）
  const rDel2 = await del('/huanghe/invoice/deleteRelationByInvoice?invoiceId=' + INV);
  saveResp('WK-G1-cleanup2.json', rDel2);
  assert('WK-G1-10 清理2(deleteRelationByInvoice)成功', ok(rDel2), 'http200+code0', `code=${rDel2.json.code} msg=${msg(rDel2)}`);
  {
    const invF2 = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV]))[0];
    const detF2 = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET]))[0];
    assert('WK-G1-11 最终发票恢复基线(status=2/alloc=0/amount=0)',
      num(invF2.status) === 2 && approx2(invF2.allocate_num, 0) && approx2(invF2.amount, 0),
      'status=2 alloc=0 amount=0', `status=${invF2.status} alloc=${invF2.allocate_num} amount=${invF2.amount}`);
    assert('WK-G1-12 最终明细恢复基线(invoiced=0)', approx2(detF2.invoiced_num, 0) && approx2(detF2.invoiced_amount, 0),
      'invoiced_num=0 invoiced_amount=0', `num=${detF2.invoiced_num} amount=${detF2.invoiced_amount}`);
  }
  // 静态复核：两处 END 判定无 invoiceNum>0 前提
  const srcRel = readSrc(SRC_RELATION);
  const endCount = (srcRel.match(/currentAllocateNum\.compareTo\(invoiceNum\) >= 0/g) || []).length;
  const oldGuard = /invoiceNum\.compareTo\(BigDecimal\.ZERO\) > 0 && currentAllocateNum/.test(srcRel);
  assert('WK-G1-13 静态：两处 END 判定均无 invoiceNum>0 前提（0df69105 入库）',
    endCount >= 2 && !oldGuard, 'currentAllocateNum>=invoiceNum 出现≥2处且无旧前提', `endCount=${endCount} oldGuard=${oldGuard}`);
  }

  // ===== WK-G2 baseDiffPrice 空值归 0（2697d5d4 ②③④） =====
  if (want('WK-G2')) {
  beginCase('WK-G2', '查询 baseDiffPrice 空值归 0（HTTP+源码）', '2697d5d4');
  // 口径修正（2026-11-27 重测定性）：condition.contractId 不参与过滤（返回通用最新列表），
  // 必须用 contractCode 精确过滤；且不再 recs[0] fallback，miss 时如实返回 null 让断言失败。
  const queryByContract = async (c) => {
    const cid = c.id, code = c.contract_code;
    const r = await post('/huanghe/contract/query', { condition: { contractCode: String(code) }, pageNo: 1, pageSize: 10 });
    saveResp(`WK-G2-query-${cid}.json`, r);
    // 实测响应 data 直接是数组（非 {records} 分页对象，口径来自 WK-G2-query-*.json 冒烟核对）
    const d = r.json.data;
    const recs = Array.isArray(d) ? d : ((d && (d.records || d.list)) || []);
    return { r, rec: recs.find(x => num(x.id) === num(cid)) || null, recs };
  };
  // 2a：订单行基差全空/0 → 期望返回 0
  const zeroC = await pickBdpContract('zero');
  saveResp('WK-G2-zero-contract.json', { json: zeroC });
  log(`  [2a] 零基差合同: id=${zeroC && zeroC.id} code=${zeroC && zeroC.contract_code} min_bdp=${zeroC && zeroC.min_bdp} max_bdp=${zeroC && zeroC.max_bdp}`);
  assert('WK-G2-0a 选定零基差合同', !!zeroC, '存在候选', `id=${zeroC && zeroC.id}`);
  if (zeroC) {
    const { r: rq1, rec: rec1 } = await queryByContract(zeroC);
    assert('WK-G2-1 合同查询成功', ok(rq1), 'http200+code0', `code=${rq1.json.code} msg=${msg(rq1)}`);
    const bdp1 = rec1 ? rec1.baseDiffPrice : undefined;
    assert('WK-G2-2 ★零基差合同 baseDiffPrice=0（非 null，2697d5d4 归零）',
      rec1 != null && bdp1 !== null && bdp1 !== undefined && Math.abs(num(bdp1)) < 0.001,
      'baseDiffPrice=0（非 null）', `baseDiffPrice=${JSON.stringify(bdp1)}`,
      { defect: (rec1 != null && bdp1 !== null && bdp1 !== undefined && Math.abs(num(bdp1)) < 0.001) ? '' : DEFECTS.basediff_null });
  }
  // 2b：订单行基差全非 0 → 期望原值透传
  const nzC = await pickBdpContract('nonzero');
  saveResp('WK-G2-nonzero-contract.json', { json: nzC });
  log(`  [2b] 非零基差合同: id=${nzC && nzC.id} code=${nzC && nzC.contract_code} min=${nzC && nzC.min_bdp} max=${nzC && nzC.max_bdp}`);
  assert('WK-G2-0b 选定非零基差合同', !!nzC, '存在候选', `id=${nzC && nzC.id}`);
  if (nzC) {
    const { r: rq2, rec: rec2 } = await queryByContract(nzC);
    assert('WK-G2-3 合同查询成功', ok(rq2), 'http200+code0', `code=${rq2.json.code} msg=${msg(rq2)}`);
    const bdp2 = rec2 ? num(rec2.baseDiffPrice) : NaN;
    const inRange = rec2 != null && rec2.baseDiffPrice != null
      && (approx2(bdp2, num(nzC.min_bdp)) || approx2(bdp2, num(nzC.max_bdp)));
    assert('WK-G2-4 非零基差合同返回订单行原值（不被抹 0）',
      inRange && Math.abs(bdp2) > 0.001,
      `baseDiffPrice∈{${nzC.min_bdp},${nzC.max_bdp}} 且非0`, `baseDiffPrice=${JSON.stringify(rec2 && rec2.baseDiffPrice)}`);
  }
  // 静态复核三处
  const srcDto = readSrc(SRC_EXPORT_DTO);
  assert('WK-G2-5 静态：ContractExportDTO baseDiffPrice 默认 BigDecimal.ZERO',
    /private BigDecimal baseDiffPrice = BigDecimal\.ZERO;/.test(srcDto), '默认 = BigDecimal.ZERO', 'found=' + /private BigDecimal baseDiffPrice = BigDecimal\.ZERO;/.test(srcDto));
  const srcMap = readSrc(SRC_MAPPER);
  assert('WK-G2-6 静态：DbtContractMapper CASE WHEN base_diff_price=0 THEN 0',
    /CASE WHEN dco\.base_diff_price = 0 THEN 0 ELSE dco\.base_diff_price END/.test(srcMap),
    'CASE WHEN =0 THEN 0 ELSE ... END', 'found=' + /CASE WHEN dco\.base_diff_price = 0 THEN 0 ELSE dco\.base_diff_price END/.test(srcMap));
  const srcSvc = readSrc(SRC_CONTRACT_SVC);
  const elseZero = /getBaseDiffPrice\(\)\.compareTo\(BigDecimal\.ZERO\) != 0\)[\s\S]{0,200}?item\.setBaseDiffPrice\(BigDecimal\.ZERO\);/.test(srcSvc);
  assert('WK-G2-7 静态：queryContract else 分支 setBaseDiffPrice(BigDecimal.ZERO)',
    elseZero, '空/0 基差走 else 归 ZERO', 'found=' + elseZero);
  }

  // ===== WK-G3 结算 0 数量 → 免开票 invoice_status=2（2697d5d4 ⑤） =====
  if (want('WK-G3')) {
  beginCase('WK-G3', '结算数量 0 审核通过后 invoice_status=2', '2697d5d4');
  const s0 = await pickSettle0Detail();
  saveResp('WK-G3-precondition.json', { json: s0 });
  log(`  候选: ${JSON.stringify(s0)}`);
  assert('WK-G3-0 选定 settle0 单明细提货单', !!s0, '存在候选', `detail=${s0 && s0.detail_id} delivery=${s0 && s0.delivery_id}`);
  if (s0) {
    track('WK-G3.delivery_detail_id', s0.detail_id);
    track('WK-G3.delivery_id', s0.delivery_id);
    const rApply = await post('/huanghe/contractDelivery/settleApply', [{
      deliveryId: num(s0.delivery_id), deliveryDetailId: num(s0.detail_id), deliveryNo: String(s0.delivery_no),
      contractId: num(s0.contract_id), contractCode: String(s0.contract_code),
      settleNum: 0, settleAmount: 0, settleMethod: 1, totalAmount: 0, salesType: 1,
    }]);
    saveResp('WK-G3-settleapply.json', rApply);
    assert('WK-G3-1 settleApply(settleNum=0) 成功', ok(rApply), 'http200+code0', `code=${rApply.json.code} msg=${msg(rApply)}`);
    {
      const dMid = (await q('SELECT settle_num,settle_status,invoice_status FROM dbt_contract_delivery_detail WHERE id=?', [s0.detail_id]))[0];
      const cdMid = (await q('SELECT delivery_status FROM dbt_contract_delivery WHERE id=?', [s0.delivery_id]))[0];
      saveResp('WK-G3-after-apply.json', { json: { detail: dMid, delivery: cdMid } });
      assert('WK-G3-2 申请后明细停在结算中(settle_status=1)且 invoice_status 仍=1',
        num(dMid.settle_status) === 1 && num(dMid.invoice_status) === 1,
        'settle_status=1 invoice_status=1', `settle_status=${dMid.settle_status} invoice_status=${dMid.invoice_status}`);
      assert('WK-G3-3 申请后提货单 SETTLING(7)', num(cdMid.delivery_status) === 7, 'delivery_status=7', `delivery_status=${cdMid.delivery_status}`);
    }
    const rAudit = await get(`/huanghe/contractDelivery/settleAudit?deliveryId=${s0.delivery_id}&pass=true`);
    saveResp('WK-G3-settleaudit.json', rAudit);
    assert('WK-G3-4 settleAudit(pass=true) 通过', ok(rAudit), 'http200+code0', `code=${rAudit.json.code} msg=${msg(rAudit)}`);
    {
      const dEnd = (await q('SELECT settle_num,settle_status,invoice_status FROM dbt_contract_delivery_detail WHERE id=?', [s0.detail_id]))[0];
      const cdEnd = (await q('SELECT delivery_status FROM dbt_contract_delivery WHERE id=?', [s0.delivery_id]))[0];
      const cEnd = (await q('SELECT status,delivered_num,contract_num FROM dbt_contract WHERE id=?', [s0.contract_id]))[0];
      saveResp('WK-G3-after-audit.json', { json: { detail: dEnd, delivery: cdEnd, contract: cEnd } });
      assert('WK-G3-5 审核通过后明细 settle_status=2(已结算)', num(dEnd.settle_status) === 2, 'settle_status=2', `settle_status=${dEnd.settle_status}`);
      assert('WK-G3-6 ★明细 invoice_status=2（免开票，2697d5d4 settleNum==0 分支）',
        num(dEnd.invoice_status) === 2, 'invoice_status=2', `invoice_status=${dEnd.invoice_status}`,
        { defect: num(dEnd.invoice_status) === 2 ? '' : DEFECTS.settle0_invoice_status });
      assert('WK-G3-7 提货单已完成 delivery_status=5', num(cdEnd.delivery_status) === 5, 'delivery_status=5', `delivery_status=${cdEnd.delivery_status}`);
      assert('WK-G3-8 合同未被误置完结（contract_num≠delivered_num 保持）',
        String(cEnd.contract_num) !== String(cEnd.delivered_num),
        `contract_num(${cEnd.contract_num})≠delivered_num(${cEnd.delivered_num})`, `status=${cEnd.status} contract_num=${cEnd.contract_num} delivered_num=${cEnd.delivered_num}`);
    }
  }
  }

  // ===== WK-G4 Excel 样式缓存 key（2697d5d4 ⑥，静态） =====
  if (want('WK-G4')) {
  beginCase('WK-G4', 'Excel 日期样式缓存 key 改列索引（静态）', '531a6b8b');
  const srcXl = readSrc(SRC_EXCEL_VIEW);
  assert('WK-G4-0 源码可读', srcXl.length > 0, 'CustomJeecgEntityExcelView 可读', `len=${srcXl.length}`);
  const keyFmt = srcXl.includes('String key = cell.getColumnIndex() + "|" + excelFormat;');
  assert('WK-G4-1 applyDateCell 缓存 key=列索引+格式', keyFmt, 'key = cell.getColumnIndex() + "|" + excelFormat', 'found=' + keyFmt);
  const keyGen = srcXl.includes('String key = cell.getColumnIndex() + "|general";');
  assert('WK-G4-2 general 样式缓存 key=列索引', keyGen, 'key = cell.getColumnIndex() + "|general"', 'found=' + keyGen);
  const noIdent = !srcXl.includes('identityHashCode');
  assert('WK-G4-3 不再用 identityHashCode 作缓存 key（防 4000 样式上限）', noIdent, '无 identityHashCode', 'found(no)=' + noIdent);
  }

  // ===== WK-G5 前端保证金接线（a5efd85 ⑦，静态 4 文件） =====
  if (want('WK-G5')) {
  beginCase('WK-G5', '前端保证金字段自动取值（4 vue 静态）', 'a5efd85');
  const mkCfi = (p, tag) => {
    const src = readSrc(p);
    assert(`WK-G5-${tag}-0 源码可读`, src.length > 0, p.split('/').slice(-2).join('/'), `len=${src.length}`);
    const auto = /loadDetailData[\s\S]*?nextTick\(\(\) => \{[\s\S]{0,600}?handleBankInvoice\(/.test(src);
    assert(`WK-G5-${tag}-1 loadDetailData 内 nextTick 自动调 handleBankInvoice`,
      auto, 'loadDetailData ... nextTick(()=>{ ... handleBankInvoice(', 'found=' + auto,
      { defect: auto ? '' : DEFECTS.fe_deposit_autofill });
  };
  const mkMaf = (p, tag) => {
    const src = readSrc(p);
    assert(`WK-G5-${tag}-0 源码可读`, src.length > 0, p.split('/').slice(-2).join('/'), `len=${src.length}`);
    const de = /const \{[^}]*priceDepositRatio[^}]*\} = res\.data;/.test(src);
    const fill = /form\.priceDepositRatio = priceDepositRatio;/.test(src);
    assert(`WK-G5-${tag}-1 解构含 priceDepositRatio 且回填 form`, de && fill,
      'const {...priceDepositRatio...}=res.data 且 form.priceDepositRatio=priceDepositRatio', `de=${de} fill=${fill}`,
      { defect: de && fill ? '' : DEFECTS.fe_deposit_autofill });
    const auto = /handleDetailData[\s\S]*?nextTick\(\(\) => \{[\s\S]{0,600}?handleBankInvoice\(/.test(src);
    assert(`WK-G5-${tag}-2 handleDetailData 内 nextTick 自动调 handleBankInvoice`,
      auto, 'handleDetailData ... nextTick(()=>{ ... handleBankInvoice(', 'found=' + auto,
      { defect: auto ? '' : DEFECTS.fe_deposit_autofill });
  };
  mkCfi(FE_PUR_CFI, 'PUR-CFI');
  mkCfi(FE_SALE_CFI, 'SALE-CFI');
  mkMaf(FE_PUR_MAF, 'PUR-MAF');
  mkMaf(FE_SALE_MAF, 'SALE-MAF');
  }

  // ===== WK-G6 保证金自动取值 UI 实测（a5efd85 ⑦，headless Chrome 真实点击） =====
  if (want('WK-G6')) {
  beginCase('WK-G6', '保证金比例自动取值 UI 实测（修改弹窗）', 'a5efd85');
  // 选样：生效一口价合同 + 客户业务配置保证金比例非空>0（保证 UI 期望值可算）
  const tc = (await q(`SELECT c.id, c.customer_contract_code, c.contract_code, c.contract_type, c.status,
      b.contract_deposit_ratio, b.price_deposit_ratio, b.contract_over_ratio
    FROM dbt_contract c
    JOIN dbb_customer_business b ON b.customer_id=c.seller_id AND b.corporation_id=c.buyer_id
      AND b.category_id=c.category_id AND b.sales_type=1 AND b.is_deleted=0
    WHERE c.is_deleted=0 AND c.sales_type=1 AND c.status=5 AND c.contract_type=1
      AND b.contract_deposit_ratio IS NOT NULL AND b.contract_deposit_ratio>0
    ORDER BY c.id DESC LIMIT 1`))[0] || null;
  saveResp('WK-G6-picked-contract.json', { json: tc });
  log(`  [UI] 目标合同: ${JSON.stringify(tc)}`);
  assert('WK-G6-0 选定带客户业务配置的生效合同', !!tc, '存在候选（contract_deposit_ratio>0）',
    `id=${tc && tc.id} code=${tc && tc.customer_contract_code} ratio=${tc && tc.contract_deposit_ratio}`);
  if (tc) {
    track('WK-G6.contract_id', tc.id);
    const u = await openUi();
    try {
      if (!await u.gotoHome()) throw new Error('UI 登录态失效');
      // 网络留痕：捕获 a5efd85 自动取值请求（打开弹窗 → nextTick → handleBankInvoice）
      const bizCalls = [];
      u.page.on('request', (r) => { if (r.url().includes('customerBusiness/getBusiness')) bizCalls.push({ url: r.url(), method: r.method() }); });
      await u.nav('合同', '/contract/purchase/list');
      await u.waitText(/合同编号[\s\S]*导出/, 20000);
      await u.filter('customerContractCode', tc.customer_contract_code);
      await u.sleep(1200);
      const rw = u.row(tc.customer_contract_code);
      if (await rw.count() === 0) throw new Error('列表未命中目标合同');
      const menus = await u.openRowMenu(rw);
      if (!menus.includes('修改')) throw new Error('行菜单无「修改」: ' + JSON.stringify(menus));
      await u.clickMenuItem('修改');
      const dlgOk = await u.waitText(/合同修改申请[\s\S]*提交/, 20000);
      if (!dlgOk) throw new Error('未弹出合同修改申请弹窗');
      // 轮询等待自动取值完成（nextTick → getBusiness → 回填 depositRate）
      const dlg = u.page.locator('.el-dialog:visible').first();
      const rateInput = dlg.locator('.el-form-item').filter({ has: u.page.locator('.el-form-item__label', { hasText: /^保证金比例\s*[:：]?\s*$/ }) }).locator('input').first();
      let rateVal = '';
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        if (await rateInput.count()) rateVal = (await rateInput.inputValue().catch(() => '')) || '';
        if (rateVal !== '' && bizCalls.length) break;
        await u.sleep(500);
      }
      await u.shot('WK-G6-dialog-autofill.png', OUT);
      fs.writeFileSync(`${OUT}/WK-G6-getbusiness-calls.json`, JSON.stringify(bizCalls, null, 2));
      assert('WK-G6-1 弹窗打开后自动发起 customerBusiness/getBusiness（无人工触发）',
        bizCalls.length > 0, '自动请求 ≥1（a5efd85 nextTick 自动接线）',
        `请求数=${bizCalls.length}${bizCalls[0] ? ' ' + bizCalls[0].method + ' ' + bizCalls[0].url.slice(-46) : ''}`,
        { defect: bizCalls.length ? '' : DEFECTS.fe_deposit_autofill });
      const filled = rateVal !== '' && isFinite(num(rateVal)) && Math.abs(num(rateVal)) > 0;
      assert('WK-G6-2 ★「保证金比例」自动取值非空数值（UI 实测）',
        filled, `保证金比例=${tc.contract_deposit_ratio}（客户业务配置回填）`, `UI 输入框值=${JSON.stringify(rateVal)}`,
        { defect: filled ? '' : DEFECTS.fe_deposit_autofill });
      // 只读验证：关闭弹窗不提交，不产生业务数据
      await u.page.keyboard.press('Escape');
      await u.sleep(600);
    } finally {
      await u.close();
    }
  }
  }

  // ===== WK-G7 44975d8 合并带入的 11-26 前端 2 笔（a75e8e5 + 403ca32，静态） =====
  if (want('WK-G7')) {
  beginCase('WK-G7', '合并带入前端 2 笔（校验放开 + 客户表单 3 字段）', 'a75e8e5+403ca32');
  const srcInv = readSrc(FE_DELIVERY_INV);
  assert('WK-G7-0 deliveryPurchaseInvoice 源码可读', srcInv.length > 0, 'deliveryPurchaseInvoice.vue 可读', `len=${srcInv.length}`);
  const valCommented = /^\s*\/\/\s*const invalidRow = invoiceList\.value\.find/m.test(srcInv);
  const valActive = /^\s*const invalidRow = invoiceList\.value\.find/m.test(srcInv);
  assert('WK-G7-1 ★分配数量/金额>0 校验块已注释放开（a75e8e5，配套 b93f5d7d/0df69105 支持 0/负数）',
    valCommented && !valActive, 'invalidRow 校验块整体注释且无生效拦截', `commented=${valCommented} active=${valActive}`);
  const srcCust = readSrc(FE_CUSTOMER_FORM);
  assert('WK-G7-2 customer 表单源码可读', srcCust.length > 0, 'add-or-update-form.vue 可读', `len=${srcCust.length}`);
  const f3 = /prop: "customerCategory"/.test(srcCust) && /prop: "contractProvider"/.test(srcCust) && /prop: "customerGroupName"/.test(srcCust);
  assert('WK-G7-3 客户表单新增 客户分类/合同提供方/客户群名称 3 字段（403ca32）', f3,
    'labelList 含 customerCategory/contractProvider/customerGroupName', 'found=' + f3);
  const radioReq = /prop: "contractProvider"[\s\S]{0,300}?请选择合同提供方/.test(srcCust)
    && /label: "我方", value: '0'/.test(srcCust) && /label: "对方", value: '1'/.test(srcCust)
    && /contractProvider: '0'/.test(srcCust);
  assert('WK-G7-4 合同提供方 radio 我方0/对方1 且必填、默认 0', radioReq,
    'options 我方(0)/对方(1) + required + form 默认 0', 'found=' + radioReq);
  const ent = readSrc(SRC_CUSTOMER_ENTITY), add = readSrc(SRC_CUSTOMER_ADD), upd = readSrc(SRC_CUSTOMER_UPD);
  const sym = [ent, add, upd].every(s => /customerCategory/.test(s) && /contractProvider/.test(s) && /customerGroupName/.test(s));
  assert('WK-G7-5 前后端对称：DbbCustomerEntity + CustomerAddDTO/UpdDTO 三字段齐全', sym,
    '三处 Java 均含 customerCategory/contractProvider/customerGroupName',
    `entity=${/customerCategory/.test(ent)} add=${/customerCategory/.test(add)} upd=${/customerCategory/.test(upd)}`);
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
    const rp = renderReport({ manifestPath: `${OUT}/manifest.json`, suitePath: null, outPath: `${OUT}/功能测试报告.html`, uiDir: `${OUT}/ui` });
    await buildDailyIndex(OUT);
    log('可视化报告: ' + rp);
  } catch (e) { log('报告渲染失败: ' + e.message); }
  await db.end();
}

function approx2(a, b) { return Math.abs(num(a) - num(b)) < 0.011; }
