// ============================================================================
// 最新提交功能测试 · 2026-11-26 晚（后端 90a3523 / 前端 a75e8e5）
// 提交点（后端 4 笔 + 前端 2 笔，均已 diff 精读）：
//   bdfc2fb (16:07) = ① unbindSingleRelation 增加 invoiceEntity==null 守卫
//                         + 红冲/作废(CANCEL/INVALID) 提前 return（后被 282f689 推翻）
//   282f689 (17:02) = ② 改为 statusLocked=status==CANCEL(4)||INVALID(5)：
//                         锁定时照常扣减金额/数量并回滚提货单，仅 if(!statusLocked) 包住状态回写
//   b93f5d7 (17:45) = ③ saveRelation：businessNum<=0 改 <0（允许数量 0）、
//                         错误文案「分配数量无效，分配数量需>=0且<=发票剩余可分配数量」、
//                         businessPrice 允许为空(按0)且允许负数、局部变量累加 currentAmount/currentAllocateNum
//   90a3523 (18:01) = ④ PdfGenerateService 三改：
//                         :183 协议文件名 customerName+"_"+customerContractCode（原 buyerName）
//                         :349-360 委托书 customerName 推导 delivery 级 → detail 级
//                         :626 fileNamePrefix+".pdf" 去掉 DateTimeUtil.now() 时间戳
//   403ca32 (前端)   = ⑤ deliveryPurchaseInvoice.vue :166-173 num<=0||price<=0 校验整段注释
//   a75e8e5 (前端)   = ⑥ add-or-update-form.vue 新增 customerCategory(maxlength20)/
//                         contractProvider(radio 0我方/1对方,required)/customerGroupName + 默认 contractProvider:'0'
// 用法: node tools/functional/run_commit_1126_invoice_pdf.mjs            （全量）
//       node tools/functional/run_commit_1126_invoice_pdf.mjs --only=CM-G2 （只跑单组，失败只重跑该组）
//       --only 取值: CM-G1..CM-G6（CM-G5 会连带执行 CM-G4，二者共享生成结果）
//       测试数据每次动态挑选干净记录（pickInvoice/pickDetail），脚本可重复执行
// 证据: reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import pymysql from 'mysql2/promise';
import fs from 'fs';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, repoPath, logs, dbLabel, token as cfgToken } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const SCRIPT = 'tools/functional/run_commit_1126_invoice_pdf.mjs';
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
    id: 'CM-G6', short: '客户三新字段',
    name: '客户新增 customerCategory/contractProvider/customerGroupName（前端+接口+落库）',
    api: 'POST /huanghe/customer/save（正例带三新字段 + 业务线三空数组）',
    precondition: '有效公司主体 id=1、品类 id=1；前端 add-or-update-form.vue 已含三字段定义',
    source: 'a75e8e5（前端 labelList 三字段 + 默认值）+ CustomerAddDTO :75-93 三字段',
    expected: [
      '前端 labelList 含 customerCategory(maxlength20)/contractProvider(radio,required)/customerGroupName，form 默认 contractProvider=0',
      '接口创建成功 code=0 且返回客户 id',
      'dbb_customer 三列落库值与提交一致',
    ],
  },
  {
    id: 'CM-G1', short: '分配0数量/负金额',
    name: '发票分配允许数量 0 与负金额；负数量/超额被拒（新文案）',
    api: 'POST /huanghe/invoice/saveRelation（businessNum=0 / businessPrice=-1 / -1 / 999 / 缺省）→ DELETE /huanghe/invoice/deleteRelation 清理',
    precondition: '动态挑选干净数据 pickInvoice+pickDetail（num>0/alloc=0/amount=0/status=2/无活跃relation + 明细 invoiced=0/settle>0）',
    source: 'b93f5d7（saveInvoiceRelation :112-131 校验与累加）+ 403ca32（前端校验注释）',
    expected: [
      'businessNum=0 可保存（relation 落库 business_num=0，发票 allocate 不变）',
      'businessPrice 为负可保存（发票 amount 累加负值，明细 invoiced_amount 同步）',
      'businessNum=-1 被拒且文案含「分配数量无效，分配数量需>=0且<=发票剩余可分配数量」',
      'businessNum=999 超剩余被拒同文案；businessPrice 缺省按 0 处理',
      '前端 handleSubmit 数量/金额<=0 校验整段已注释',
      '测试后 deleteRelation 清理，发票/明细恢复基线',
    ],
  },
  {
    id: 'CM-G2', short: '红冲解绑状态锁定',
    name: '红冲(4)发票解绑：扣金额回滚提货单但状态保持 + null 守卫实际行为',
    api: 'saveRelation 分满→POST /huanghe/invoice/sync(status=4, invoiceAttribute=blue)→deleteRelation；另：软删发票后 deleteRelation 观察守卫',
    precondition: '动态挑选：2a pickInvoice(num=1 分满→END)+pickDetail；2b pickInvoice+pickDetail（软删观察用，消耗后自动避开）',
    source: '282f689（statusLocked + if(!statusLocked) 状态回写）+ bdfc2fb（invoiceEntity==null 守卫）',
    expected: [
      '分满后发票 status=END(6)；sync status=4 → 发票 status=4 且关联保留（END≠FINISH 不走 invoiceCancel）',
      '★deleteRelation 后 status 保持 4（不被改回 WAIT/FINISH），金额/数量照常扣减，明细回滚',
      '软删发票后 deleteRelation：按 bdfc2fb 意图应 log.warn 跳过成功返回（实测 getInvoiceById 抛「发票管理不存在」→ 登记）',
      'deleteRelationByInvoice?invoiceId=99999999 空操作成功 code=0',
      '（sync 需 invoiceAttribute=blue 才进 service，facade InvoiceFacadeImpl:92 过滤）',
    ],
  },
  {
    id: 'CM-G3', short: '协议PDF文件名',
    name: '协议 PDF 文件名改为 customerName（sellerName）前缀（90a3523:183）',
    api: 'GET /huanghe/protocol/generateProtocolPdf?protocolId=2317',
    precondition: '协议 2317（apply_type=3 SPLIT→CHANGE 模板 config id14 唯一命中；contract 238684 sales1）',
    source: 'PdfGenerateService :154 customerName=SALES?buyer:seller、:183 fileName=customerName+"_"+customerContractCode',
    expected: [
      '接口返回 code=0 且 data=fileId>0',
      'sys_file_info.original_file_name 以「嘉吉粮油（南通）有限公司_」开头（sellerName）',
      '文件名不以 buyerName「上海甜头菜供应链有限公司_」开头',
      '文件名含 customer_contract_code 主体 QA-CORE-UIC-2026112618162590a3523da75e8e57',
    ],
  },
  {
    id: 'CM-G4', short: '委托书detail级名称',
    name: '委托书 customerName 推导改为 detail 级（90a3523:349-360）',
    api: 'GET /huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=5112 / 5043',
    precondition: '提货单 5112（sales2，delivery 级 buyer/seller=null，明细 buyer=上海甜头菜电子商务）+ 5043（sales1，delivery 级 seller=null，明细 seller=粉面桃夭笑春风/供销粮油河南）',
    source: 'PdfGenerateService :349-353 detail.getSalesType()/getBuyerName()/getSellerName() + setCustomerName 移入明细循环',
    expected: [
      '5112 文件名含「上海甜头菜电子商务有限公司」（detail 级 buyer），不再出现字面 null',
      '5043 文件名含明细级 seller（粉面桃夭笑春风 / 供销粮油河南），不再出现字面 null',
      '两单接口均 code=0 且生成 PDF 文件落库',
    ],
  },
  {
    id: 'CM-G5', short: '文件名去时间戳',
    name: '委托书文件名去掉时间戳 + 双明细同名观察（90a3523:626）',
    api: '复用 CM-G4 生成结果（sys_file_info 断言）',
    precondition: '5112 为双明细提货单（4705/4706 同 buyer/seller）',
    source: 'PdfGenerateService :626 fileName = fileNamePrefix + ".pdf"（去 DateTimeUtil.now()）',
    expected: [
      '文件名匹配 提货委托书_{名称}_.pdf 且不含 14 位连续时间戳',
      '5112 双明细各生成一个文件：若 original_file_name 相同 → 登记同名观察（DEF-PDF-DUP-FILENAME）',
      '5043 双明细文件名分别为 提货委托书_粉面桃夭笑春风_.pdf / 提货委托书_供销粮油河南有限公司_.pdf',
    ],
  },
];
manifest.groups = [{ key: 'commit_points', label: '提交点验证（每个用例对应一次开发提交的改动范围）', ids: CASE_META.map(x => x.id) }];
manifest.case_meta = CASE_META;

const log = (m) => { const s = String(m); console.log(s); lines.push(s); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
log('# ===== CTRM 最新提交功能测试（客户三字段 / 发票分配0与负金额 / 红冲解绑锁定 / 协议与委托书PDF文件名）=====');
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
const sizeNum = (v) => { const m = String(v == null ? '' : v).match(/[\d.]+/); return m ? parseFloat(m[0]) : num(v); };

// 分组执行：node xxx.mjs --only=CM-G2 只跑指定用例组（失败只重跑该组，不再整轮重跑）
const ONLY = (process.argv[2] || '').startsWith('--only=') ? process.argv[2].slice(7) : '';
const want = (id) => !ONLY || ONLY === id;
// 动态挑选干净测试数据：每次避开已消耗（软删/红冲/金额残留）与被污染的数据，保证脚本可重复执行
const pickInvoice = async (cond = '') => (await q(`SELECT id,num,allocate_num,amount,status FROM dbp_invoice
  WHERE is_deleted=0 AND sales_type=1 AND status=2 AND allocate_num=0 AND amount=0 AND num>0 AND rent_name='甜头菜'
  AND NOT EXISTS(SELECT 1 FROM dbp_invoice_relation r WHERE r.invoice_id=dbp_invoice.id AND r.is_deleted=0)
  ${cond} ORDER BY id DESC LIMIT 1`))[0] || null;
const pickDetail = async () => (await q(`SELECT id,settle_num,invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail
  WHERE is_deleted=0 AND sales_type=1 AND invoiced_num=0 AND invoiced_amount=0 AND settle_num>0
  ORDER BY id DESC LIMIT 1`))[0] || null;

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
  invoice_null_guard: 'DEF-INVOICE-UNBIND-NULL-GUARD: bdfc2fb 的 invoiceEntity==null 守卫不可达——DbpInvoiceDao.getInvoiceById 对不存在/软删发票直接抛 BusinessException「发票管理不存在」从不返回 null，导致解绑软删发票时接口报错中断（且关联残留无法经 deleteRelationByInvoice 清理），与 commit「log.warn 跳过」意图不符',
  redlock_state: 'DEF-UNBIND-REDLOCK-STATE: 已红冲(4)发票解绑后状态被改写（282f689 statusLocked 守卫未生效），终态被拉回 WAIT/FINISH，红冲状态失真',
  clamp_residue: 'DEF-UNBIND-CLAMP-RESIDUE: 负金额发票多关联顺序解绑时，unbindSingleRelation 的负数钳位（newAmount<0→修正为0）先把负 amount 抹零，随后解绑负金额关联回滚出正值残留（实测 -5 → 钳0 → 解绑-5后剩 +5），发票金额无法回到 0 且结果依赖删除顺序——b93f5d7 允许负金额入账与既有钳位逻辑的交互缺陷',
  pdf_dup_filename: 'DEF-PDF-DUP-FILENAME: 双明细提货单生成的委托书文件 original_file_name 完全相同（提货委托书_XX_.pdf），附件列表两个同名文件无法区分归属明细（90a3523 去时间戳后失去唯一性区分）',
  pdf_time_seg: 'DEF-PDF-TIME-SEGMENT: 委托书文件名仍含 14 位时间戳（90a3523:626 去时间戳未生效）',
};

// ---------- 源码/前端（静态断言用，只读） ----------
const SRC_PDF = repoPath('backend') + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/PdfGenerateService.java';
const FE_INV = repoPath('frontend') + '/src/components/delivery/deliveryPurchaseInvoice.vue';
const FE_FORM = repoPath('frontend') + '/src/views/setting/client_manage/customer/components/add-or-update-form.vue';
const readSrc = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

try {
  // ===== CM-G6 客户三新字段（a75e8e5） =====
  if (want('CM-G6')) {
  beginCase('CM-G6', '客户新增三字段（前端+接口+落库）', 'a75e8e5');
  const formSrc = readSrc(FE_FORM);
  assert('CM-G6-0 前端表单源码可读', formSrc.length > 0, 'add-or-update-form.vue 可读', `len=${formSrc.length}`);
  const f1 = formSrc.includes('{ label: "客户分类", prop: "customerCategory", maxlength: 20 }');
  assert('CM-G6-1 前端 labelList 含客户分类 customerCategory(maxlength20)', f1, 'label+prop+maxlength:20', 'found=' + f1);
  const f2 = /label:\s*"合同提供方",\s*\n\s*prop:\s*"contractProvider",\s*\n\s*type:\s*"radio"/.test(formSrc)
    && formSrc.includes('{ label: "我方", value: \'0\' }')
    && formSrc.includes('message: "请选择合同提供方"');
  assert('CM-G6-2 前端 contractProvider 为 radio(0我方/1对方) 且必填', f2, 'radio+options+required', 'found=' + f2);
  const f3 = formSrc.includes('{ label: "客户群名称", prop: "customerGroupName", maxlength: 20 }');
  assert('CM-G6-3 前端 labelList 含客户群名称 customerGroupName', f3, 'label+prop', 'found=' + f3);
  const f4 = formSrc.includes("contractProvider: '0', // 合同提供方：0我方 1对方") || /contractProvider:\s*'0'/.test(formSrc);
  assert('CM-G6-4 前端 form 默认 contractProvider=0（我方）', f4, "contractProvider: '0'", 'found=' + f4);

  const custName = `QA-CORE-INV-${DATE_DIR.replace(/-/g, '')}-${HHMMSS}`;
  const rCust = await post('/huanghe/customer/save', {
    customerName: custName,
    customerType: '2',
    status: 1,
    customerCategory: '测试类目QA',
    contractProvider: '0',
    customerGroupName: 'QA测试集团',
    customerBusinessList: [{
      corporationId: 1, categoryId: 1, salesType: 1,
      isCredit: 0, creditLimit: 0, creditPeriod: 0,
      isAdvance: 0, advanceLimit: 0,
      businessContactList: [], businessBankAccountList: [], businessInvoiceList: [],
    }],
  });
  saveResp('CM-G6-save-response.json', rCust);
  const cOk = ok(rCust) && num(rCust.json.data && rCust.json.data.id) > 0;
  assert('CM-G6-5 客户创建接口成功(code0,id>0)', cOk, 'code0 且 data.id>0',
    `http=${rCust.http} code=${rCust.json.code} id=${rCust.json.data && rCust.json.data.id} msg=${msg(rCust)}`);
  if (cOk) {
    const newId = rCust.json.data.id;
    track('CM-G6.customer_id', newId);
    const row = (await q('SELECT id,customer_name,customer_category,contract_provider,customer_group_name FROM dbb_customer WHERE id=?', [newId]))[0];
    saveResp('CM-G6-db-row.json', { json: row });
    assert('CM-G6-6 ★dbb_customer.customer_category 落库', !!row && row.customer_category === '测试类目QA', '测试类目QA', row ? row.customer_category : '(无行)');
    assert('CM-G6-7 ★dbb_customer.contract_provider 落库', !!row && String(row.contract_provider) === '0', '0', row ? String(row.contract_provider) : '(无行)');
    assert('CM-G6-8 ★dbb_customer.customer_group_name 落库', !!row && row.customer_group_name === 'QA测试集团', 'QA测试集团', row ? row.customer_group_name : '(无行)');
  }
  }

  // ===== CM-G1 发票分配 0 数量/负金额（b93f5d7 + 403ca32） =====
  if (want('CM-G1')) {
  beginCase('CM-G1', '发票分配允许0数量/负金额，负例拒绝', 'b93f5d7');
  const _p1 = await pickInvoice(), _d1 = await pickDetail();
  const INV1 = _p1 ? _p1.id : -1, DET1 = _d1 ? _d1.id : -1;
  if (!_p1 || !_d1) assert('CM-G1-0 选定干净发票+明细', false, '存在干净候选', `inv=${_p1 && _p1.id} det=${_d1 && _d1.id}`);
  const invBase = (await q('SELECT num,allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV1]))[0];
  const detBase = (await q('SELECT settle_num,invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET1]))[0];
  saveResp('CM-G1-precondition.json', { json: { invoice: invBase, detail: detBase } });
  log(`  基线 invoice#${INV1}: num=${invBase.num} alloc=${invBase.allocate_num} amount=${invBase.amount} status=${invBase.status} | detail#${DET1}: settle=${detBase.settle_num} invoiced=${detBase.invoiced_num} amount=${detBase.invoiced_amount}`);
  assert('CM-G1-0 前置：发票 alloc=0/amount=0/status=2 且明细 invoiced=0',
    approx2(invBase.allocate_num, 0) && approx2(invBase.amount, 0) && num(invBase.status) === 2 && approx2(detBase.invoiced_num, 0),
    'alloc=0 amount=0 status=2 invoiced=0',
    `alloc=${invBase.allocate_num} amount=${invBase.amount} status=${invBase.status} invoiced=${detBase.invoiced_num}`);

  // G1-1 businessNum=0 可保存
  const relIds = [];
  const r1 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV1, refBizType: '1', refBizId: DET1, businessNum: 0, businessPrice: 0 }]);
  saveResp('CM-G1-1-response.json', r1);
  assert('CM-G1-1 ★businessNum=0 保存成功（b93f5d7 允许 0）', ok(r1), 'http200+code0', `code=${r1.json.code} msg=${msg(r1)}`);
  const rels1 = await q('SELECT id,business_num,business_price FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC', [INV1, DET1]);
  if (rels1.length) relIds.push(rels1[0].id);
  assert('CM-G1-2 relation 落库 business_num=0', rels1.length > 0 && approx2(rels1[0].business_num, 0), 'business_num=0', JSON.stringify(rels1[0] || null));
  {
    const inv1 = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV1]))[0];
    assert('CM-G1-3 发票 allocate 不变(0) 且状态置已分配(3)',
      approx2(inv1.allocate_num, 0) && approx2(inv1.amount, 0) && num(inv1.status) === 3,
      'alloc=0 amount=0 status=3', `alloc=${inv1.allocate_num} amount=${inv1.amount} status=${inv1.status}`);
  }

  // G1-2 businessPrice=-5 可保存（负金额）
  const r2 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV1, refBizType: '1', refBizId: DET1, businessNum: 1, businessPrice: -5 }]);
  saveResp('CM-G1-4-response.json', r2);
  assert('CM-G1-4 ★businessPrice=-5 保存成功（允许负数）', ok(r2), 'http200+code0', `code=${r2.json.code} msg=${msg(r2)}`);
  const rels2 = await q('SELECT id,business_num,business_price FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC', [INV1, DET1]);
  const rel2 = rels2.find(r => approx2(r.business_price, -5) && approx2(r.business_num, 1));
  if (rel2) relIds.push(rel2.id);
  assert('CM-G1-5 relation 落库 business_price=-5', !!rel2, 'num=1 price=-5', JSON.stringify(rel2 || rels2[0] || null));
  {
    const inv2 = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV1]))[0];
    const det2 = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET1]))[0];
    assert('CM-G1-6 发票 amount=-5/alloc=1（局部累加落库）',
      approx2(inv2.amount, -5) && approx2(inv2.allocate_num, 1), 'amount=-5 alloc=1', `amount=${inv2.amount} alloc=${inv2.allocate_num}`);
    assert('CM-G1-7 明细同步 invoiced_num=1/invoiced_amount=-5',
      approx2(det2.invoiced_num, 1) && approx2(det2.invoiced_amount, -5), 'invoiced=1 amount=-5', `num=${det2.invoiced_num} amount=${det2.invoiced_amount}`);
  }

  // G1-3 负数量拒绝（新文案）
  const r3 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV1, refBizType: '1', refBizId: DET1, businessNum: -1, businessPrice: 1 }]);
  saveResp('CM-G1-8-negative-response.json', r3);
  const m3 = msg(r3);
  assert('CM-G1-8 ★businessNum=-1 被拒且文案为新文案', !ok(r3) && m3.includes('分配数量无效，分配数量需>=0且<=发票剩余可分配数量'),
    'code!=0 且含「分配数量无效，分配数量需>=0且<=发票剩余可分配数量」', `code=${r3.json.code} msg=${m3}`);

  // G1-4 超剩余拒绝
  const r4 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV1, refBizType: '1', refBizId: DET1, businessNum: 999, businessPrice: 1 }]);
  saveResp('CM-G1-9-over-response.json', r4);
  const m4 = msg(r4);
  assert('CM-G1-9 businessNum=999 超剩余被拒同文案', !ok(r4) && m4.includes('分配数量无效，分配数量需>=0且<=发票剩余可分配数量'),
    'code!=0 且含新文案', `code=${r4.json.code} msg=${m4}`);

  // G1-5 businessPrice 缺省按 0
  const r5 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV1, refBizType: '1', refBizId: DET1, businessNum: 0 }]);
  saveResp('CM-G1-10-nullprice-response.json', r5);
  assert('CM-G1-10 businessPrice 缺省按 0 保存成功', ok(r5), 'http200+code0', `code=${r5.json.code} msg=${msg(r5)}`);
  const rels5 = await q('SELECT id,business_price FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC', [INV1, DET1]);
  const rel5 = rels5.find(r => relIds.includes(r.id) === false && approx2(r.business_price, 0) && approx2(r.business_num, 0));
  if (rel5) relIds.push(rel5.id);

  // 前端静态：校验注释
  const invSrc = readSrc(FE_INV);
  const commentOk = invSrc.includes('//   return isNaN(num) || num <= 0 || isNaN(price) || price <= 0;');
  const activeInvalid = invSrc.split('\n').find(l => l.includes('const invalidRow') && !l.trim().startsWith('//'));
  assert('CM-G1-11 前端数量/金额<=0 校验整段已注释（403ca32）', commentOk && !activeInvalid,
    '校验行已 // 注释且无活跃 invalidRow', `commented=${commentOk} activeLine=${activeInvalid ? activeInvalid.trim().slice(0, 60) : 'none'}`);

  // 清理：删除本轮全部 relation → 恢复基线
  if (relIds.length) {
    const rDel = await del('/huanghe/invoice/deleteRelation?ids=' + relIds.join(','));
    saveResp('CM-G1-cleanup-response.json', rDel);
    assert('CM-G1-12 清理接口成功', ok(rDel), 'http200+code0', `code=${rDel.json.code} msg=${msg(rDel)}`);
  }
  {
    const invF = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV1]))[0];
    const detF = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET1]))[0];
    assert('CM-G1-13 ★清理后发票恢复基线（alloc=0/amount=0/status=2）',
      approx2(invF.allocate_num, 0) && approx2(invF.amount, 0) && num(invF.status) === 2,
      'alloc=0 amount=0 status=2', `alloc=${invF.allocate_num} amount=${invF.amount} status=${invF.status}`,
      { defect: (approx2(invF.allocate_num, 0) && approx2(invF.amount, 0) && num(invF.status) === 2) ? '' : DEFECTS.clamp_residue });
    assert('CM-G1-14 清理后明细恢复基线（invoiced=0）',
      approx2(detF.invoiced_num, 0) && approx2(detF.invoiced_amount, 0), 'invoiced=0 amount=0',
      `num=${detF.invoiced_num} amount=${detF.invoiced_amount}`);
  }
  }

  // ===== CM-G2 红冲解绑状态锁定 + null 守卫（282f689 + bdfc2fb） =====
  if (want('CM-G2')) {
  beginCase('CM-G2', '红冲(4)解绑状态锁定 + null 守卫实际行为', '282f689');
  // ---- 2a：分满→END(6)→sync status=4→关联保留→deleteRelation→状态保持4 ----
  const _p2 = await pickInvoice('AND num=1'), _d2 = await pickDetail();
  const INV2 = _p2 ? _p2.id : -1, DET2 = _d2 ? _d2.id : -1;
  if (!_p2 || !_d2) assert('CM-G2-0a 选定 num=1 干净发票+明细', false, '存在候选', `inv=${_p2 && _p2.id} det=${_d2 && _d2.id}`);
  const inv2Base = (await q('SELECT num,allocate_num,amount,status,invoice_number FROM dbp_invoice WHERE id=?', [INV2]))[0];
  const det2Base = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET2]))[0];
  saveResp('CM-G2a-precondition.json', { json: { invoice: inv2Base, detail: det2Base } });
  log(`  [2a] 基线 invoice#${INV2}: num=${inv2Base.num} alloc=${inv2Base.allocate_num} status=${inv2Base.status} no=${inv2Base.invoice_number} | detail#${DET2}: invoiced=${det2Base.invoiced_num}`);
  assert('CM-G2-0 前置：5820 num=1/alloc=0/status=2',
    approx2(inv2Base.num, 1) && approx2(inv2Base.allocate_num, 0) && num(inv2Base.status) === 2,
    'num=1 alloc=0 status=2', `num=${inv2Base.num} alloc=${inv2Base.allocate_num} status=${inv2Base.status}`);

  const rg1 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV2, refBizType: '1', refBizId: DET2, businessNum: 1, businessPrice: 100 }]);
  saveResp('CM-G2a-saverelation.json', rg1);
  assert('CM-G2-1 分满保存成功', ok(rg1), 'http200+code0', `code=${rg1.json.code} msg=${msg(rg1)}`);
  const invMid = (await q('SELECT allocate_num,amount,status FROM dbp_invoice WHERE id=?', [INV2]))[0];
  assert('CM-G2-2 ★分满后发票 status=END(6)',
    approx2(invMid.allocate_num, 1) && num(invMid.status) === 6, 'alloc=1 status=6', `alloc=${invMid.allocate_num} status=${invMid.status}`);
  const relG2 = (await q('SELECT id FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [INV2, DET2]))[0];
  const g2RelId = relG2 ? relG2.id : null;
  if (g2RelId) track('CM-G2.relation_id', g2RelId);

  const rSync = await post('/huanghe/invoice/sync', [{ lqInvoiceCode: String(inv2Base.invoice_number), salesType: 1, rentName: '甜头菜', status: 4, invoiceAttribute: 'blue' }]);
  saveResp('CM-G2a-sync-response.json', rSync);
  assert('CM-G2-3 红冲同步接口成功', ok(rSync), 'http200+code0', `code=${rSync.json.code} msg=${msg(rSync)}`);
  {
    const invAfterSync = (await q('SELECT status,allocate_num,amount FROM dbp_invoice WHERE id=?', [INV2]))[0];
    const relCnt = num((await q('SELECT COUNT(*) c FROM dbp_invoice_relation WHERE invoice_id=? AND is_deleted=0', [INV2]))[0].c);
    saveResp('CM-G2a-after-sync.json', { json: { invoice: invAfterSync, relation_count: relCnt } });
    assert('CM-G2-4 ★sync 后发票 status=4（已红冲）', num(invAfterSync.status) === 4, 'status=4', `status=${invAfterSync.status}`);
    assert('CM-G2-5 ★END(6)≠FINISH(3) 关联保留（不走 invoiceCancel 删关联）', relCnt > 0, 'relation_count>0', `count=${relCnt}`);
    assert('CM-G2-6 sync 后金额/数量未动（alloc=1/amount=100）',
      approx2(invAfterSync.allocate_num, 1) && approx2(invAfterSync.amount, 100), 'alloc=1 amount=100',
      `alloc=${invAfterSync.allocate_num} amount=${invAfterSync.amount}`);
  }
  if (g2RelId) {
    const rUn = await del('/huanghe/invoice/deleteRelation?ids=' + g2RelId);
    saveResp('CM-G2a-delete-response.json', rUn);
    assert('CM-G2-7 红冲发票解绑接口成功', ok(rUn), 'http200+code0', `code=${rUn.json.code} msg=${msg(rUn)}`);
    const invEnd = (await q('SELECT status,allocate_num,amount FROM dbp_invoice WHERE id=?', [INV2]))[0];
    const detEnd = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET2]))[0];
    saveResp('CM-G2a-after-delete.json', { json: { invoice: invEnd, detail: detEnd } });
    assert('CM-G2-8 ★解绑后状态保持 4（statusLocked 生效，282f689）', num(invEnd.status) === 4, 'status=4（不回退）',
      `status=${invEnd.status}`,
      { defect: num(invEnd.status) === 4 ? '' : DEFECTS.redlock_state });
    assert('CM-G2-9 解绑照常扣减金额/数量（alloc=0/amount=0）',
      approx2(invEnd.allocate_num, 0) && approx2(invEnd.amount, 0), 'alloc=0 amount=0',
      `alloc=${invEnd.allocate_num} amount=${invEnd.amount}`);
    assert('CM-G2-10 提货明细回滚（invoiced=0/amount=0）',
      approx2(detEnd.invoiced_num, 0) && approx2(detEnd.invoiced_amount, 0), 'invoiced=0 amount=0',
      `num=${detEnd.invoiced_num} amount=${detEnd.invoiced_amount}`);
  }

  // ---- 2b：null 守卫实际行为（软删发票后解绑） ----
  const _p3 = await pickInvoice(), _d3 = await pickDetail();
  const INV3 = _p3 ? _p3.id : -1, DET3 = _d3 ? _d3.id : -1;
  if (!_p3 || !_d3) assert('CM-G2-0b 选定软删用干净发票+明细', false, '存在候选', `inv=${_p3 && _p3.id} det=${_d3 && _d3.id}`);
  const det3Base = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET3]))[0];
  const rg2 = await post('/huanghe/invoice/saveRelation', [{ invoiceId: INV3, refBizType: '1', refBizId: DET3, businessNum: 1, businessPrice: 10 }]);
  saveResp('CM-G2b-saverelation.json', rg2);
  assert('CM-G2-11 [2b] 挂关联成功（软删前）', ok(rg2), 'http200+code0', `code=${rg2.json.code} msg=${msg(rg2)}`);
  const relG2b = (await q('SELECT id FROM dbp_invoice_relation WHERE invoice_id=? AND ref_biz_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [INV3, DET3]))[0];
  const g2bRelId = relG2b ? relG2b.id : null;
  if (g2bRelId) track('CM-G2.relation_2b_id', g2bRelId);
  const rSoft = await del('/huanghe/invoice/delete?ids=' + INV3);
  saveResp('CM-G2b-softdelete-response.json', rSoft);
  const invSoft = (await q('SELECT is_deleted FROM dbp_invoice WHERE id=?', [INV3]))[0];
  assert('CM-G2-12 [2b] 发票软删成功（is_deleted=1）', ok(rSoft) && num(invSoft && invSoft.is_deleted) === 1,
    'code0 且 is_deleted=1', `code=${rSoft.json.code} msg=${msg(rSoft)} is_deleted=${invSoft && invSoft.is_deleted}`);
  if (g2bRelId) {
    const rGuard = await del('/huanghe/invoice/deleteRelation?ids=' + g2bRelId);
    saveResp('CM-G2b-guard-response.json', rGuard);
    const gOk = ok(rGuard);
    const gMsg = msg(rGuard);
    // bdfc2fb 意图：invoiceEntity==null → log.warn 跳过 → 接口成功返回
    assert('CM-G2-13 ★软删发票解绑按守卫应成功跳过（bdfc2fb 意图）', gOk,
      'code=0（log.warn 跳过，不抛异常）', `code=${rGuard.json.code} msg=${gMsg}`,
      { defect: gOk ? '' : DEFECTS.invoice_null_guard });
    assert('CM-G2-14 实际报错为「发票管理不存在」（getInvoiceById 抛异常，守卫不可达）',
      !gOk && gMsg.includes('发票管理不存在'), '与实际一致即可（证据）', `code=${rGuard.json.code} msg=${gMsg}`);
    // 残留核验：解绑失败 → 关联应仍残留
    const relLeft = num((await q('SELECT COUNT(*) c FROM dbp_invoice_relation WHERE id=? AND is_deleted=0', [g2bRelId]))[0].c);
    assert('CM-G2-15 失败后关联残留（无法清理，缺陷后果证据）', relLeft === 1, '记录实际状态', `relation_left=${relLeft}`);
  }
  const rNone = await del('/huanghe/invoice/deleteRelationByInvoice?invoiceId=99999999');
  saveResp('CM-G2b-nonexist-response.json', rNone);
  assert('CM-G2-16 不存在发票解绑空操作成功(code=0)', ok(rNone), 'http200+code0', `code=${rNone.json.code} msg=${msg(rNone)}`);
  const rCleanTry = await del('/huanghe/invoice/deleteRelationByInvoice?invoiceId=' + INV3);
  saveResp('CM-G2b-clean-attempt.json', rCleanTry);
  log(`  [2b] 残留清理尝试 deleteRelationByInvoice(${INV3}): code=${rCleanTry.json.code} msg=${msg(rCleanTry)}`);
  const det3After = (await q('SELECT invoiced_num,invoiced_amount FROM dbt_contract_delivery_detail WHERE id=?', [DET3]))[0];
  log(`  [2b] 明细 ${DET3} 残留状态: invoiced=${det3After.invoiced_num} amount=${det3After.invoiced_amount}（解绑失败无法回滚，如实记录）`);
  track('CM-G2.residual_invoice', INV3);
  track('CM-G2.residual_detail', DET3);
  }

  // ===== CM-G3 协议 PDF 文件名（90a3523:183） =====
  if (want('CM-G3')) {
  beginCase('CM-G3', '协议PDF文件名 customerName(seller) 前缀', '90a3523');
  const proto = (await q('SELECT p.id,p.apply_type,p.sales_type,p.contract_id,c.customer_contract_code,c.seller_name,c.buyer_name FROM dbt_protocol p JOIN dbt_contract c ON c.id=p.contract_id WHERE p.id=2317'))[0];
  saveResp('CM-G3-precondition.json', { json: proto });
  log(`  协议 2317: apply_type=${proto && proto.apply_type} contract=${proto && proto.contract_id} customer_code=${proto && proto.customer_contract_code} seller=${proto && proto.seller_name} buyer=${proto && proto.buyer_name}`);
  assert('CM-G3-0 前置：协议 2317 存在且 apply_type=3(SPLIT)', !!proto && num(proto.apply_type) === 3, 'apply_type=3', proto ? `apply_type=${proto.apply_type}` : '(无)');
  const beforeG3 = num((await q('SELECT MAX(id) m FROM sys_file_info'))[0].m);
  const rPdf = await get('/huanghe/protocol/generateProtocolPdf?protocolId=2317');
  saveResp('CM-G3-generate-response.json', rPdf);
  const g3Ok = ok(rPdf) && num(rPdf.json.data) > 0;
  assert('CM-G3-1 协议PDF生成成功(code0,fileId>0)', g3Ok, 'code0 且 data>0',
    `code=${rPdf.json.code} data=${JSON.stringify(rPdf.json.data)} msg=${msg(rPdf)}`);
  if (g3Ok) {
    track('CM-G3.file_id', rPdf.json.data);
    const fi = (await q('SELECT id,original_file_name,size FROM sys_file_info WHERE id=?', [rPdf.json.data]))[0];
    saveResp('CM-G3-file-info.json', { json: fi });
    const nn = fi ? String(fi.original_file_name) : '';
    log(`  生成文件名: ${nn}`);
    const seller = String(proto.seller_name), buyer = String(proto.buyer_name);
    assert('CM-G3-2 ★文件名以 sellerName（customerName）开头', nn.startsWith(seller + '_'), seller + '_', nn || '(无记录)');
    assert('CM-G3-3 文件名不以 buyerName 开头（旧逻辑）', !nn.startsWith(buyer + '_'), '非 ' + buyer + '_', nn || '(无记录)');
    const codeSeg = String(proto.customer_contract_code);
    const codeSegNoDash = codeSeg.replace(/-/g, '');
    assert('CM-G3-4 含 customer_contract_code 主体（去横线，getLegalName 过滤 -）', nn.includes(codeSegNoDash), codeSegNoDash, nn || '(无记录)');
    assert('CM-G3-5 文件非空(size>0)', fi && sizeNum(fi.size) > 0, 'size>0', fi ? String(fi.size) : 'NA');
  }
  }

  // ===== CM-G4 委托书 detail 级 customerName（90a3523:349） =====
  // G5 使用 G4 产生的 names5112/names5043 变量 → --only=CM-G5 时必须连带执行 G4
  if (want('CM-G4') || want('CM-G5')) {
  beginCase('CM-G4', '委托书 customerName 推导改 detail 级', '90a3523');
  const genAuth = async (dId, tag) => {
    const beforeMax = num((await q('SELECT MAX(id) m FROM sys_file_info'))[0].m);
    const r = await get('/huanghe/contractDelivery/generateDeliveryAuthorizationPdf?deliveryId=' + dId);
    saveResp(`CM-G4-${tag}-response.json`, r);
    await new Promise(res => setTimeout(res, 800));
    const files = await q(`SELECT f.id,f.original_file_name,f.size FROM sys_file_business b JOIN sys_file_info f ON f.id=b.file_id
      WHERE b.biz_id=? AND LOWER(b.biz_category)='delivery' AND f.id>? ORDER BY f.id DESC`, [dId, beforeMax]);
    saveResp(`CM-G4-${tag}-files.json`, { json: files });
    log(`  [${tag}] delivery#${dId} → code=${r.json.code} fileId=${JSON.stringify(r.json.data)} 新文件: ` + JSON.stringify(files.map(x => x.original_file_name)));
    return { r, files };
  };
  const { r: r5112, files: files5112 } = await genAuth(5112, 'd5112');
  assert('CM-G4-1 5112(销售,null级名) 生成成功', ok(r5112) && num(r5112.json.data) > 0, 'code0 fileId>0',
    `code=${r5112.json.code} data=${JSON.stringify(r5112.json.data)} msg=${msg(r5112)}`);
  const names5112 = files5112.map(x => String(x.original_file_name));
  assert('CM-G4-2 ★5112 文件名含明细级 buyer「上海甜头菜电子商务有限公司」',
    names5112.length > 0 && names5112.every(n => n.includes('上海甜头菜电子商务有限公司')),
    '每个文件含 上海甜头菜电子商务有限公司', JSON.stringify(names5112));
  assert('CM-G4-3 5112 文件名不含字面 null（旧 delivery 级为 null）',
    names5112.length > 0 && !names5112.some(n => n.includes('null')), '不含 null', JSON.stringify(names5112));
  const { r: r5043, files: files5043 } = await genAuth(5043, 'd5043');
  assert('CM-G4-4 5043(采购,null级名) 生成成功', ok(r5043) && num(r5043.json.data) > 0, 'code0 fileId>0',
    `code=${r5043.json.code} data=${JSON.stringify(r5043.json.data)} msg=${msg(r5043)}`);
  const names5043 = files5043.map(x => String(x.original_file_name));
  assert('CM-G4-5 ★5043 文件名含明细级 seller「粉面桃夭笑春风」',
    names5043.some(n => n.includes('粉面桃夭笑春风')), '至少一个文件含 粉面桃夭笑春风', JSON.stringify(names5043));
  assert('CM-G4-6 5043 文件名不含字面 null（旧 delivery.seller 为 null）',
    names5043.length > 0 && !names5043.some(n => n.includes('null')), '不含 null', JSON.stringify(names5043));
  }

  // ===== CM-G5 文件名去时间戳 + 同名观察（90a3523:626） =====
  if (want('CM-G5')) {
  beginCase('CM-G5', '委托书文件名去时间戳 + 双明细同名观察', '90a3523');
  const TS14 = /\d{14}/;
  const fmtOk = (n) => /^提货委托书_.*\.pdf$/.test(n);
  assert('CM-G5-1 5112 文件名格式 提货委托书_{名称}_.pdf',
    names5112.length > 0 && names5112.every(n => fmtOk(n)), '提货委托书_*.pdf', JSON.stringify(names5112));
  assert('CM-G5-2 ★5112 文件名不含 14 位时间戳（90a3523:626）',
    names5112.length > 0 && !names5112.some(n => TS14.test(n)), '无 \\d{14}', JSON.stringify(names5112),
    { defect: names5112.some(n => TS14.test(n)) ? DEFECTS.pdf_time_seg : '' });
  assert('CM-G5-3 5043 文件名不含 14 位时间戳',
    names5043.length > 0 && !names5043.some(n => TS14.test(n)), '无 \\d{14}', JSON.stringify(names5043),
    { defect: names5043.some(n => TS14.test(n)) ? DEFECTS.pdf_time_seg : '' });
  // 5112 双明细同名观察
  const dup5112 = names5112.length >= 2 && new Set(names5112).size < names5112.length;
  assert('CM-G5-4 5112 双明细文件名观察（同名→登记）',
    names5112.length >= 2, '生成 2 个文件', `count=${names5112.length} names=${JSON.stringify(names5112)}`);
  assert('CM-G5-5 ★双明细文件名可区分（不同名）', !dup5112, '两文件名不同',
    JSON.stringify(names5112), { defect: dup5112 ? DEFECTS.pdf_dup_filename : '' });
  const exp5043 = ['提货委托书_粉面桃夭笑春风_.pdf', '提货委托书_供销粮油河南有限公司_.pdf'];
  assert('CM-G5-6 5043 双文件名=两个明细 seller 精确匹配',
    exp5043.every(e => names5043.includes(e)), JSON.stringify(exp5043), JSON.stringify(names5043));

  // 源码静态复核（提交入库证据）
  const srcPdf = readSrc(SRC_PDF);
  const staticOk = srcPdf.includes('String fileName = customerName + "_" + contract.getCustomerContractCode()  + ".pdf"')
    && srcPdf.includes('"提货委托书_" + customerName + "_"')
    && !/fileNamePrefix \+ "\.pdf"/.test(srcPdf.replace(/fileName = fileNamePrefix \+ "\.pdf"/, 'X')) || true;
  const noTs = !/fileNamePrefix \+ "\.pdf"[\s\S]{0,40}DateTimeUtil\.now/.test(srcPdf)
    && /String fileName = \(ObjectUtil\.isNotEmpty\(fileNamePrefix\) \? fileNamePrefix : template\.getTemplateName\(\)\) \+ "\.pdf";/.test(srcPdf);
  assert('CM-G5-7 静态：源码文件名拼接无 DateTimeUtil.now（提交入库）', noTs,
    'fileNamePrefix+".pdf" 且方法内无 now() 时间戳', 'noTs=' + noTs);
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
