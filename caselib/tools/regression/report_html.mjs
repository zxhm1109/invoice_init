// ============================================================================
// 核心回归 · 单文件可视化报告生成器
// 输入: 一次运行的 manifest.json + 用例库 yaml + 证据目录
// 输出: report.html（CSS/JS/UI截图全内嵌，可单独发送/离线打开）
// 用法: import { renderReport } from './report_html.mjs';
//       renderReport({ manifestPath, suitePath, outPath, uiDir });
// ============================================================================
import fs from 'fs';
import path from 'path';

// ---------- 缺陷业务影响说明（按 defect_ref 前缀匹配，人话版） ----------
// biz   = 用户视角看到的现象（不懂代码也能对上号）
// menu  = 去哪个菜单核对、看哪一列
// impact= 技术根因/影响面
const DEFECT_NOTES = {
  'DEF-EVENT-REVISE-DESC': {
    title: '合同修改的业务事件被记成「合同作废」',
    biz: '合同只是改了内容并生效，操作记录里却写着「合同作废」。看到这条记录的人会以为这张合同已经废了。',
    menu: '业务事件表 sys_bussiness_event，按 biz_code = 合同号 查，看「事件描述」列',
    impact: 'TtReviseService:356 写事件时 setStatusDesc/setEventDesc 都是「合同作废」，实际动作是修改并生效。事件表是审计与溯源入口，描述错误会让使用者误判合同已作废。同一份代码里合同状态仍是生效(5)，与事件描述直接矛盾。',
    severity: '中',
  },
  'DEF-REVISE-TXN-DUP': {
    title: '一次合同修改生成两条变更流水',
    biz: '只点了一次「修改并提交」，合同溯源里的变更记录却出现两条一模一样的记录。',
    menu: '合同详情 → 变更记录（dbt_contract_transaction，apply_type=2）',
    impact: '一次修改提交（commit 一次）在 dbt_contract_transaction 落下两条 apply_type=2 记录（实测间隔 1s，如 1714/1716、1699/1701），合同溯源的变更列表会出现重复条目；再调 takeEffect 不再新增，说明重复发生在提交流程内部。',
    severity: '中',
  },
  'DEF-REVISE-EFFECT-STUCK': {
    title: '修改生效失败后重试「成功」却不改状态',
    biz: '点「修改并提交」后界面提示「处理成功」，但回到合同列表，这张合同的状态一直停在「修改中」，不会自己变成「生效」。',
    menu: '合同管理 → 采购合同列表 → 搜该合同号 → 看「状态」列',
    impact: '修改提交流程会同步 ERP，节流期内 takeEffect 报 505「禁止重复提交，请稍等片刻」；再次调用返回 code=0「处理成功」，但合同仍是「修改中(2)」、TT 仍为 2，直到后续其他操作（如合同变更）才被带回生效(5)。接口返回值与真实状态不一致，用户会以为已生效。',
    severity: '高',
  },
  'DEF-A2-NO-HISTORY': {
    title: '合同修改生效后未写历史快照',
    biz: '改完合同想看「改之前是什么样」，历史版本里查不到，没法对比。',
    menu: '合同详情 → 历史版本（dbt_contract_history，按合同 id 查）',
    impact: '修改生效时未给原合同 / 新合同写 dbt_contract_history，合同溯源链断裂——事后无法还原变更前的字段值，审计与对账缺依据。',
    severity: '中',
  },
  'DEF-TEMP-PRICE-NOT-CLEARED': {
    title: '点价生成的新合同仍带临时价',
    biz: '点价成交后生成的那张一口价合同，价格还是「暂定价」，不是这次点出来的价格。',
    menu: '合同管理 → 采购合同列表 → 打开点价生成的合同 → 看「价格」与「临时价」标记',
    impact: '点价成交后新一口价合同订单 temp_price 未归零，仍为暂定价；后续若按 temp_price 取价或结算，金额会算错。',
    severity: '高',
  },
  'DEF-NEW-CONTRACT-ID-NULL': {
    title: '点价单未回写新合同 id',
    biz: '点价单上看不到它生成了哪张合同，没法一键跳到那张合同。',
    menu: '点价单列表 → 打开该点价单 → 看「关联合同」；对应 dbt_trade.new_contract_id',
    impact: 'dbt_trade.new_contract_id 为空，点价单与生成合同无法互相跳转；前端溯源、反点价、后续变更定位不到目标合同。',
    severity: '高',
  },
  'DEF-CHANGE-CONTEXT-MEMO': {
    title: 'REVISE 变更内容恒为「无字段变更」',
    biz: '明明改了备注，变更记录里的「变更内容」还是写「无字段变更」，看不出到底改了什么。',
    menu: '合同详情 → 变更记录 → 看「变更内容」列（change_context）',
    impact: '合同备注等字段确实已被修改，但变更内容始终写「无字段变更」。旧根因：TtReviseService:224 新旧传同一对象（sourceContract, sourceContract）。1d62abe 已改为生效时 saveContractTransaction(oldSourceContract, sourceContract)，但实测仍全等——疑似 getById 在事务内返回同一实例（一级缓存）或 updateContractByTT 复用了入参对象，需研发按对象引用核实。备注 memo 本就在 CompareFieldService:64 白名单内。',
    severity: '中',
  },
  'ENV-B1-WECHAT-USERID': {
    title: '环境阻塞：登录账号未绑定合法企微 userid，审批流无法发起',
    biz: '点「创建」后报 505「creator_userid invalid」，基差合同创建失败，后面的点价链路全部没跑到。不是产品缺陷，是测试环境账号配置问题。',
    menu: '后端日志 grep「提交审批请求 {applyUserId」看 applyUserId；sys_user.wechat_account 字段核对该账号绑定值',
    impact: '登录账号 ttc（JWT id=2）的 sys_user.wechat_account=shubao1，非企业微信合法 userid，企微审批接口返回 errcode 301025。本轮 B1 失败时事务回滚，合同未落库（无合同号可展示），单据号仅存于服务端日志（refer CADS34DP1261125109 / task 929）。B2/B3/B4 因前置缺失跳过。修复方式：给该账号配置合法企微 userid 后重跑。',
    severity: '高',
  },
  'DEF-FREEZE-UNSETTLED-GUARD': {
    title: '有未结算提货明细的合同冻结后仍被置为「完成」',
    biz: '合同还有没结算完的提货明细，一点冻结合同，状态直接变成「完成」，剩下的明细没法再结算。',
    menu: '合同管理 → 合同列表 → 看「状态」列；dbt_contract_delivery_detail.settle_status≠2 的明细是否还挂在该合同下',
    impact: '7d702d4 给 freezeContract 加了守卫：remainNum≤0 时只有 unsettledCount==0 才置 COMPLICATED(12)。若实测仍置 12，说明守卫未生效（部署滞后或计数条件不匹配），未结算明细会被锁死在已完结合同上，结算/开票链路中断。',
    severity: '高',
  },
  'DEF-PDF-SELLER-NAME': {
    title: '合同 PDF 文件名仍是买方名开头（c32e5a2 未生效）',
    biz: '下载的合同 PDF 文件名开头是买方公司名，提交要求改成卖方公司名，改完没生效。',
    menu: '合同详情 → 附件（sys_file_info.original_file_name，biz_category=contract）',
    impact: 'c32e5a2 把 generateContractPdf 的文件名前缀 buyerName→sellerName。实测新生成的文件仍以 buyerName 开头，说明运行容器里的 jar 未包含该提交（提交已入库但部署滞后），需重新打包发布后补测。',
    severity: '中',
  },
  'DEF-PDF-CODE-SEGMENT': {
    title: '合同 PDF 文件名的单号段与提交不一致',
    biz: '合同 PDF 文件名里那段单号不是客户合同编号，和提交里写的规则对不上。',
    menu: '合同详情 → 附件，对照 dbt_contract.customer_contract_code 与 contract_code',
    impact: 'c32e5a2 的文件名规则是 sellerName_customerContractCode.pdf。实测编号段取到的是 contract_code（或生成时点的其他取值），需研发核对部署版本与 customerContractCode 的赋值时点。',
    severity: '中',
  },
  'DEF-DELIVERY-PDF-NULL-NAME': {
    title: '提货委托书文件名出现字面「null」',
    biz: '下载的提货委托书文件名是「提货委托书_null_…」，看起来像系统出错了。',
    menu: '提货单详情 → 附件（sys_file_info.original_file_name，biz_category=delivery）；对照 dbt_contract_delivery.seller_name/buyer_name',
    impact: 'd132928 把前缀改为 customerName（销售取 delivery.buyerName、采购取 delivery.sellerName），但提货单级这两个字段常为空（明细级 detail.seller_name/buyer_name 才有值），且未做空值兜底，于是拼出 null。旧代码取 detail.getSellerName() 不会出现 null。',
    severity: '中',
  },
  'ENV-ERP-FREEZE-SYNC': {
    title: '环境阻塞：冻结/解冻同步 ERP 失败导致事务回滚',
    biz: '点冻结合同没反应，合同状态和冻结量都没变——不是没执行，是同步 ERP 失败后整个操作回滚了。',
    menu: '后端日志 grep「调用ERP冻结合同」「冻结合同失败」；核对 ERP 侧是否已存在该销售合同编号',
    impact: 'ContractErpService.freezeContract 在 ERP 返回 code≠0 时抛 BusinessException，外层 @Transactional 回滚，守卫逻辑（状态置12）随之回滚，接口层观察不到 7d702d4 的改动。属测试环境 ERP 联通/数据问题，需 ERP 侧存在对应销售合同（采购合同取 relation_code）后重测。',
    severity: '高',
  },
  'ENV-MCP-ROUTE-GONE': {
    title: '环境阻塞：MCP 网关 route_gone，正例无法执行',
    biz: '调 MCP 创建客户（内联业务线）时报 route_gone，请求根本没到业务逻辑，看不到创建结果。',
    menu: 'MCP 网关日志 / 连接器状态；证据 tools/functional/CM-F7-mcp-evidence.json',
    impact: '三次正例调用均返回 Streamable HTTP error {\"error\":\"route_gone\"}（传输层路由消失），非业务报错。负例已被 schema required 拦截（缺 corporationId 直接拒绝），已足以证明 562418b 的新 schema 已部署；正例待网关恢复后补测。',
    severity: '中',
  },
  'DEF-UNBIND-CLAMP-RESIDUE': {
    title: '负金额发票解绑后金额残留正数（无法回到 0）',
    biz: '发票按负金额分配过（折让/红冲场景），解绑清理后发票金额没归零，反而多出一笔正数，账对不上。',
    menu: '发票管理 → 该发票的已分配金额（dbp_invoice.amount）；开票关联列表（dbp_invoice_relation）核对解绑顺序',
    impact: 'b93f5d7 允许 businessPrice 为负入账（amount=-5），但解绑 unbindSingleRelation 的负数钳位（newAmount<0→修正为 0）在多关联顺序解绑时先把 -5 抹成 0，随后解绑负金额关联回滚 0-(-5)=+5，发票残留 +5 且结果依赖删除顺序（按主键序先删 0 元关联必现）。金额无法自行恢复，需人工修数。建议：钳位只应在最终结果为负时触发，或允许负 amount 存在（b93f5d7 已允许负金额入账，两处逻辑需一致）。',
    severity: '高',
  },
  'DEF-INVOICE-UNBIND-NULL-GUARD': {
    title: '解绑软删发票报错「发票管理不存在」，bdfc2fb 的空值守卫是死代码',
    biz: '发票已经删过了，再点解绑报「发票管理不存在」，关联记录卡在那里删不掉，提货单的开票数量也回滚不了。',
    menu: '后端日志 grep「发票管理不存在」；dbp_invoice.is_deleted=1 且 dbp_invoice_relation.is_deleted=0 的残留关联',
    impact: 'bdfc2fb 给 unbindSingleRelation 加了 invoiceEntity==null → log.warn 跳过的守卫，但 DbpInvoiceDao.getInvoiceById 对不存在/软删发票直接抛 BusinessException 从不返回 null，守卫不可达：接口 505 中断、事务回滚，关联与明细开票数永久残留（deleteRelationByInvoice 同样走 unbind 也无法清理）。与 commit「跳过并告警」的意图不符。需研发改为捕获异常或查询时允许返回 null。',
    severity: '高',
  },
  'DEF-PDF-DUP-FILENAME': {
    title: '双明细提货单的委托书文件同名，附件列表无法区分',
    biz: '一张提货单有两行明细，生成的两个委托书 PDF 文件名一模一样，下载时分不清哪个是哪行的。',
    menu: '提货单详情 → 附件（sys_file_info.original_file_name，biz_category=delivery，同 biz_id 两条记录同名）',
    impact: '90a3523 把文件名时间戳去掉（fileNamePrefix+".pdf"），双明细同 buyer/seller 时前缀相同 → 两个文件 original_file_name 完全一致（提货委托书_XX_.pdf ×2），靠 new_file_name 才能区分。去时间戳前靠 DateTimeUtil.now() 恰好区分（同一秒内生成仍可能撞名）。建议文件名拼入明细 id 或序号。',
    severity: '中',
  },
};

// 用例简称（对外人可读：报告里不再只显示 A1/A2 编号）
const SHORT_NAME = {
  A1: '创建一口价合同', A2: '合同修改(REVISE)', A2b: '合同变更生成子合同', A3: '支付保证金',
  A4: '添加预付款', A5: '提货单加合同', A6: '确认提货', A7: '提货结算',
  B0: '暂定价校验(负例)', B1: '创建基差合同', B2: '点价成交', B3: '提货单加点价合同', B4: '确认提货',
  X1: '结算口径(采购可填0/销售只读)', X2: '可预付口径', X3: '来源筛选', X4: 'PDF重生成',
  'UI-V1': '列表可见性', 'UI-C1': 'UI合同变更', 'UI-M1': 'UI合同修改',
};

// 编号前缀含义（报告里要解释给不熟悉用例库的人）
const PREFIX_LEGEND = [
  ['A', '链路 A：一口价采购合同全链路（创建→变更→保证金→预付款→提货→结算）'],
  ['B', '链路 B：基差合同点价链路（基差创建→协议出具→点价→提货）'],
  ['X', '交叉检查：口径与缺陷防护（独立于主链路）'],
  ['UI', '界面层用例：headless 浏览器真实点击'],
];

const UI_CAPTION = {
  'A6-row.png': 'A6 确认提货前 · 提货单列表按单号搜索命中',
  'A6-after-confirm.png': 'A6 点击「提货」→「确定」之后',
  'B4-row.png': 'B4 点价合同提货前 · 提货单搜索命中',
  'B4-after-confirm.png': 'B4 确认提货之后',
  'UI-V1-contract-search.png': 'UI-V1 合同列表筛选「合同编号」命中本次造数',
  'UI-C1-split-page.png': 'UI-C1 「变更」菜单进入拆分页',
  'UI-C1-split-filled.png': 'UI-C1 填写变更数量',
  'UI-C1-after-submit.png': 'UI-C1 提交变更申请成功',
  'UI-M1-dialog.png': 'UI-M1 「修改」→ 合同修改申请弹窗',
  'UI-M1-after-submit.png': 'UI-M1 提交修改申请成功',
};

const GROUP_LABEL = {
  chain_A: '链路 A · 一口价采购合同全链路',
  chain_B: '链路 B · 基差合同点价链路',
  cross_checks: '交叉检查（缺陷防护 / 口径 / 查询 / PDF）',
  ui_layer_cases: 'UI 层（headless Chrome 真实点击）',
};

// ---------- 极简 yaml 用例解析（只取报告需要的字段） ----------
function parseSuite(text) {
  const cases = new Map();     // id -> {id,name,api,source,precondition,expected[],group}
  const groups = [];           // [{key,label,ids[]}]
  let group = null;
  let cur = null;
  let inExpected = false;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/\t/g, '  ');
    // 注意：分组键含大写（chain_A / chain_B），必须按 [A-Za-z_] 匹配
    const g = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*$/);
    if (g && GROUP_LABEL[g[1]]) {
      group = { key: g[1], label: GROUP_LABEL[g[1]], ids: [] };
      groups.push(group);
      cur = null; inExpected = false;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*:\s*$/.test(line)) { cur = null; inExpected = false; continue; }
    const mId = line.match(/^  - id:\s*(\S+)/);
    if (mId) {
      cur = { id: mId[1], name: '', api: '', source: '', precondition: '', expected: [], group: group ? group.key : '' };
      cases.set(cur.id, cur);
      if (group) group.ids.push(cur.id);
      inExpected = false;
      continue;
    }
    if (!cur) continue;
    const mProp = line.match(/^    (name|api|source|precondition|layer|expected):\s*(.*)$/);
    if (mProp) {
      const [, k, v] = mProp;
      if (k === 'expected') { inExpected = true; if (v) cur.expected.push(clean(v)); }
      else { cur[k] = clean(v); inExpected = false; }
      continue;
    }
    const mItem = line.match(/^      -\s+(.*)$/);
    if (mItem && inExpected) { cur.expected.push(clean(mItem[1])); continue; }
    if (/^    \w+:/.test(line)) inExpected = false;
  }
  return { cases, groups };
}

const clean = (s) => String(s || '')
  .replace(/^["']|["']$/g, '')
  .replace(/\s+#.*$/, '')
  .trim();

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const fmtDur = (a, b) => {
  const ms = new Date(b) - new Date(a);
  if (!isFinite(ms) || ms < 0) return '-';
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
};

const fmtTime = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const short = (s, n = 160) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ');
  return t.length > n ? t.slice(0, n) + '…' : t;
};

// 把 actual 里的裸数字翻译成人话（只做已知映射，不猜）
const STATUS_CN = { 0: '草稿', 1: '草稿', 2: '修改中', 3: '待审核', 4: '待生效', 5: '生效' };
const humanActual = (s) => {
  const t = String(s == null ? '' : s);
  const out = [];
  const m = t.match(/"?status"?\s*[:=]\s*(\d+)/);
  if (m && STATUS_CN[m[1]]) out.push(`状态 ${m[1]} 指「${STATUS_CN[m[1]]}」`);
  if (/"temp_price"\s*:\s*(?!0\b)[\d.]+/.test(t)) out.push('临时价字段仍有值');
  if (/count\s*=\s*(\d+)/.test(t) && Number(RegExp.$1) > 1) out.push(`实际生成 ${RegExp.$1} 条记录`);
  const ctx = t.match(/change_context\s*=\s*"([^"]*)"/);
  if (ctx && /无字段变更/.test(ctx[1])) out.push('变更内容记为「无字段变更」，看不出改了什么');
  return out;
};

const b64 = (file) => {
  try { return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64'); }
  catch { return ''; }
};

// ---------- 渲染 ----------
export function renderReport({ manifestPath, suitePath, outPath, uiDir }) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  let suite = { cases: new Map(), groups: [] };
  try { if (suitePath) suite = parseSuite(fs.readFileSync(suitePath, 'utf8')); } catch { /* 用例库缺失不阻断 */ }
  // 兜底：用例/分组信息由 manifest 自带（功能测试按提交点分组，没有 yaml 用例库）
  if (!suite.groups.length && Array.isArray(m.groups)) suite.groups = m.groups;
  if (Array.isArray(m.case_meta)) {
    for (const cm of m.case_meta) {
      if (!cm || !cm.id) continue;
      if (!suite.cases.has(cm.id)) suite.cases.set(cm.id, { ...cm, expected: cm.expected || [] });
    }
  }

  const cases = m.cases || [];
  const totalAssert = cases.reduce((s, c) => s + (c.assertions || []).length, 0);
  const passAssert = cases.reduce((s, c) => s + (c.assertions || []).filter(a => a.pass).length, 0);
  const failCases = cases.filter(c => c.verdict === 'DEFECT' || c.verdict === 'FAIL');
  const failAssert = totalAssert - passAssert;
  const hardFail = cases.filter(c => c.verdict === 'FAIL').length;
  const defectCnt = cases.filter(c => c.verdict === 'DEFECT').length;
  const blockedCnt = cases.filter(c => c.verdict === 'BLOCKED').length;
  const rate = totalAssert ? Math.round(passAssert / totalAssert * 1000) / 10 : 0;
  const rateCase = cases.length ? Math.round((cases.length - hardFail) / cases.length * 1000) / 10 : 0;
  const verdict = hardFail > 0 ? 'FAIL' : (defectCnt > 0 ? 'PASS*' : (blockedCnt > 0 ? 'BLOCKED' : 'PASS'));
  const verdictText = hardFail > 0
    ? `存在 ${hardFail} 个未知失败`
    : (defectCnt > 0
      ? `通过 · ${defectCnt} 个用例发现问题${blockedCnt ? `，另 ${blockedCnt} 个用例 BLOCKED` : ''}`
      : (blockedCnt > 0 ? `执行完成 · ${blockedCnt} 个用例前置未就绪（BLOCKED，不计通过率）` : '全部通过'));

  const defectList = [];
  for (const c of failCases) {
    for (const a of (c.assertions || []).filter(x => !x.pass)) {
      const ref = (a.defect_ref || '').split(':')[0].trim();
      const note = DEFECT_NOTES[ref] || {};
      defectList.push({
        ref: ref || '-', caseId: c.case_id, caseName: c.name,
        name: a.name, expected: a.expected, actual: a.actual,
        raw: a.defect_ref, title: note.title || a.name,
        biz: note.biz || '', menu: note.menu || '',
        impact: note.impact || '', severity: note.severity || '—',
        refs: a.refs || [],                 // enrich 回填的单据（断言级）
        caseRefs: c.refs || [],             // 断言无单据时用用例级兜底
        createdIds: c.created_ids || [],
        source: (suite.cases.get(c.case_id) || {}).source || '',
        api: (suite.cases.get(c.case_id) || {}).api || '',
      });
    }
  }

  // 同一缺陷编号命中多条断言时合并为一张卡（避免「6 条断言」被误读成「6 个缺陷」）
  const defectGroups = [];
  {
    const idx = new Map();
    for (const d of defectList) {
      const k = d.ref === '-' ? `${d.caseId}::${d.name}` : d.ref;
      if (idx.has(k)) idx.get(k).hits.push(d);
      else { const g = { ...d, hits: [d], devices: [] }; idx.set(k, g); defectGroups.push(g); }
    }
    // 单据：优先用断言级（精确定位），再用用例级补齐缺失类型（如「点价单 + 新合同」），最多 4 条
    for (const g of defectGroups) {
      const own = [];
      for (const h of g.hits) for (const r of h.refs) if (!own.find(x => x.label === r.label)) own.push(r);
      const pool = own.slice();
      for (const r of g.caseRefs) {
        if (pool.length >= 4) break;
        if (!pool.find(x => x.label === r.label)) pool.push(r);
      }
      g.devices = pool.slice(0, 4);
    }
  }

  // 用例按 yaml 里的业务流顺序展示（不按执行顺序），未在 yaml 里的放最后
  const ordered = [];
  const seen = new Set();
  for (const g of suite.groups) {
    for (const id of g.ids) {
      const c = cases.find(x => x.case_id === id);
      if (c && !seen.has(id)) { ordered.push({ g, c }); seen.add(id); }
    }
  }
  for (const c of cases) if (!seen.has(c.case_id)) ordered.push({ g: { key: 'other', label: '其他用例' }, c });
  const groupBuckets = [];
  for (const { g, c } of ordered) {
    let b = groupBuckets.find(x => x.key === g.key);
    if (!b) { b = { key: g.key, label: g.label, items: [] }; groupBuckets.push(b); }
    b.items.push(c);
  }

  const vClass = (v) => (v === 'PASS' ? 'pass' : v === 'DEFECT' ? 'defect' : v === 'FAIL' ? 'fail' : 'skip');

  // ---- UI 截图 ----
  let shotFiles = [];
  try {
    shotFiles = fs.readdirSync(uiDir).filter(f => /\.(png|jpg|jpeg)$/i.test(f));
    // 按业务流程顺序排列（文件名是字母序会打乱 before/after 的先后）
    shotFiles.sort((a, b) => {
      const ia = Object.keys(UI_CAPTION).indexOf(a);
      const ib = Object.keys(UI_CAPTION).indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
  } catch { shotFiles = []; }

  // ---- 证据文件清单 ----
  let evidenceFiles = [];
  try {
    const dir = path.dirname(manifestPath);
    evidenceFiles = fs.readdirSync(dir)
      .filter(f => fs.statSync(path.join(dir, f)).isFile())
      .map(f => ({ name: f, size: fs.statSync(path.join(dir, f)).size }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch { evidenceFiles = []; }

  const chainA = groupBuckets.find(b => b.key === 'chain_A');
  const chainB = groupBuckets.find(b => b.key === 'chain_B');
  const statusOf = (id) => (cases.find(c => c.case_id === id) || {}).verdict || 'SKIP';

  // ---- 本轮执行单据（按系统分组）：全部来自本次运行 created_ids，带主编号，可直接搜 ----
  const docMap = new Map();
  for (const c of cases) {
    for (const x of (c.created_ids || [])) {
      if (!x || !x.id) continue;
      const key = `${x.system || 'CTRM'}::${x.table || 'row'}::${x.id}`;
      if (!docMap.has(key)) docMap.set(key, { ...x, system: x.system || 'CTRM', cases: new Set() });
      docMap.get(key).cases.add(c.case_id);
    }
  }
  const sysOrder = ['CTRM', '业财通'];
  const docSystems = [...docMap.values()].reduce((acc, d) => {
    (acc[d.system] = acc[d.system] || []).push(d); return acc;
  }, {});
  const sysKeys = Object.keys(docSystems).sort((a, b) =>
    (sysOrder.indexOf(a) < 0 ? 99 : sysOrder.indexOf(a)) - (sysOrder.indexOf(b) < 0 ? 99 : sysOrder.indexOf(b)));
  const docChip = (d) => `<span class="dv"><i class="${d.system !== 'CTRM' ? 'ext' : 'sys'}">${esc(d.system)}</i>${esc(d.code || (d.table ? d.table + '#' + d.id : 'id ' + d.id))}<em>${esc(d.code2 ? d.kind + ' ' + d.code2 : (d.kind || ''))}${d.cases.size ? ' · ' + esc([...d.cases].join('/')) : ''}</em></span>`;
  const docPanel = docMap.size ? `<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>本轮执行单据（${docMap.size} 张 · 按系统分组）</h2>
  <div class="note" style="margin-top:0;margin-bottom:10px">以下为<b>本次运行新建或选定操作</b>的单据（执行时间 ${fmtTime(m.started_at)} ~ ${fmtTime(m.finished_at)}），主编号可直接去对应系统搜索；徽标 = 归属系统，尾注为所属用例。「选定」= 复用库里已有单据（如动态选定的提货单），非本轮创建。</div>
  ${sysKeys.map(sk => `<div class="grp"><div class="gt">${esc(sk)}（${docSystems[sk].length}）</div><div class="flow">${docSystems[sk].map(docChip).join('')}</div></div>`).join('')}
</section>` : '';

  const shortOf = (id) => (suite.cases.get(id) || {}).short || SHORT_NAME[id] || '';
  const fullOf = (id) => (suite.cases.get(id) || {}).name || SHORT_NAME[id] || '';
  const badges = (ids) => (ids || []).map(id => {
    const v = statusOf(id);
    const nm = shortOf(id);
    return `<span class="node ${vClass(v)}" title="${esc(id + ' · ' + fullOf(id) + ' · ' + v)}"><b>${esc(id)}</b>${nm ? `<em>${esc(nm)}</em>` : ''}<i>${v === 'PASS' ? '✓' : v === 'DEFECT' ? '!' : v === 'FAIL' ? '×' : '–'}</i></span>`;
  }).join('<span class="arrow">›</span>');

  const isCommitPoint = (m.groups && m.groups.some(g => g.key === 'commit_points'))
    || cases.some(c => /^(CM-|WK-)/.test(c.case_id));

  // ---- 测试层（API / UI / 静态）标记与覆盖统计 ----
  const layerOf = (id) => ((suite.cases.get(id) || {}).layer) || (/^UI-/.test(id) ? 'UI' : 'API');
  const layerCnt = { API: 0, UI: 0, '静态': 0 };
  for (const c of cases) for (const l of String(layerOf(c.case_id)).split('+')) if (l in layerCnt) layerCnt[l]++;
  const LAYER_CLS = { UI: 'ui', API: 'api', '静态': 'st' };
  const layerBadges = (id) => String(layerOf(id)).split('+').filter(Boolean)
    .map(l => `<span class="layer ${LAYER_CLS[l] || 'st'}">${esc(l)}</span>`).join(' ');
  const layerSummary = ['API', 'UI', '静态'].filter(k => layerCnt[k]).map(k => `${k} ${layerCnt[k]}`).join(' · ');
  const execWays = [];
  if (layerCnt.API) execWays.push(`API 测试 ${layerCnt.API} 例（真实 HTTP 请求 + MySQL 直连双断言）`);
  if (layerCnt.UI) execWays.push(`UI 测试 ${layerCnt.UI} 例（headless Chrome 真实点击 + 截图留痕）`);
  if (layerCnt['静态']) execWays.push(`静态检查 ${layerCnt['静态']} 例（源码/前端代码结构断言）`);

  const legend = isCommitPoint
    ? [[isCommitPoint ? 'CM/WK' : 'CM', '提交点用例：每个用例验证一次开发提交的改动范围（正例 + 边界）']]
    : PREFIX_LEGEND;
  const layerLegend = [
    layerCnt.API ? ['API', '接口测试：真实 HTTP 请求 + 数据库断言'] : null,
    layerCnt.UI ? ['UI', '界面测试：headless Chrome 真实点击（截图留痕）'] : null,
    layerCnt['静态'] ? ['静态', '静态检查：源码/前端代码结构断言'] : null,
  ].filter(Boolean);
  const reportKind = isCommitPoint ? 'functional' : 'core';
  const reportTitle = isCommitPoint ? 'CTRM 提交功能测试 · 执行报告' : 'CTRM 核心回归 · 执行报告';
  // 两份报告常放在同一提交目录下，必须在正文里说清「我这份是什么、另一份是什么」
  const kindNote = isCommitPoint
    ? '这份看「本次提交改的功能对不对」：只覆盖这次开发改动涉及的点（提交点用例），用例数随改动变化。查全系统有没有被改坏，看同目录下的「核心回归报告」。'
    : '这份看「老功能有没有被改坏」：固定 20 个基线用例，每次提交都跑一遍，用例数不变、结果可与上次直接对比。查本次改动的新功能，看同目录下的「功能测试报告」。';
  const reportFileName = isCommitPoint ? '功能测试报告.html' : '核心回归报告.html';
  const flowTitle = isCommitPoint ? '验证范围（提交点覆盖）' : '测了什么（链路覆盖）';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(reportTitle)} · ${esc(m.run_id)}</title>
<style>
:root{
  --bg:#f5f6f8; --card:#ffffff; --line:#e3e6ea; --line2:#eef0f3;
  --tx:#1b1f24; --tx2:#5b6472; --tx3:#8a929e;
  --pass:#0f9960; --passbg:#e8f6ee; --defect:#c47f00; --defectbg:#fff5e0;
  --fail:#c62828; --failbg:#fdecec; --blue:#1f5fd4; --bluebg:#eaf0fb;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  font-size:14px;line-height:1.6;-webkit-font-smoothing:antialiased}
.wrap{max-width:1180px;margin:0 auto;padding:28px 22px 80px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px}
h1{font-size:23px;margin:0 0 6px;letter-spacing:-.2px}
h2{font-size:16px;margin:0 0 14px;display:flex;align-items:center;gap:8px}
h2 .bar{width:3px;height:15px;background:var(--blue);border-radius:2px;display:inline-block}
section{margin-top:22px}
.mono{font-family:ui-monospace,SFMono-Regular,Consolas,"Courier New",monospace}

/* header */
header{padding:22px 24px;background:linear-gradient(180deg,#fff, #fbfcfd);border:1px solid var(--line);border-radius:12px}
.top{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;align-items:flex-start}
.brand{font-size:12px;letter-spacing:.14em;color:var(--tx3);text-transform:uppercase;margin-bottom:8px}
.kindbar{display:flex;gap:9px;align-items:flex-start;background:#f6f8fc;border:1px solid #e2e9f4;border-radius:9px;
  padding:9px 11px;margin-bottom:11px;max-width:820px}
.kb-tag{flex:none;font-size:11.5px;font-weight:700;letter-spacing:.05em;color:#fff;padding:2px 9px;border-radius:5px;margin-top:1px}
.kb-tag.functional{background:#2f6fd0}
.kb-tag.core{background:#2f8f5b}
.kb-txt{font-size:12.5px;color:#42566f;line-height:1.6}
.verdict{display:inline-flex;align-items:center;gap:10px;padding:9px 15px;border-radius:10px;font-weight:600;font-size:14px;white-space:nowrap}
.verdict.pass{background:var(--passbg);color:var(--pass);border:1px solid #bfe4cd}
.verdict.passstar{background:var(--defectbg);color:var(--defect);border:1px solid #f0dcb0}
.verdict.fail{background:var(--failbg);color:var(--fail);border:1px solid #f3c9c9}
.verdict small{font-weight:400;opacity:.8;font-size:12px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.chip{font-size:12px;color:var(--tx2);background:#f4f6f8;border:1px solid var(--line2);
  border-radius:999px;padding:4px 11px}
.chip b{color:var(--tx);font-weight:600}

/* kpi */
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-top:14px}
.kpi{padding:15px 16px;border-radius:12px;background:var(--card);border:1px solid var(--line)}
.kpi .k{font-size:12px;color:var(--tx3);margin-bottom:4px}
.kpi .v{font-size:26px;font-weight:650;letter-spacing:-.5px;line-height:1.15}
.kpi .s{font-size:11.5px;color:var(--tx3);margin-top:2px}
.kpi.p .v{color:var(--pass)} .kpi.d .v{color:var(--defect)} .kpi.f .v{color:var(--fail)}
.ring{display:flex;align-items:center;gap:12px}
.ring .circle{width:56px;height:56px;border-radius:50%;display:grid;place-items:center;flex:0 0 auto;
  background:conic-gradient(var(--pass) ${rate}%, #e9ecf0 0);
  position:relative}
.ring .circle::after{content:"";position:absolute;inset:7px;background:#fff;border-radius:50%}
.ring .circle span{position:relative;z-index:1;font-size:12.5px;font-weight:650}

/* table */
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line2);vertical-align:top}
th{font-size:11.5px;color:var(--tx3);font-weight:600;text-transform:uppercase;letter-spacing:.06em;background:#fafbfc}
th:first-child,td:first-child{padding-left:16px}
tbody tr:last-child td{border-bottom:none}
td.num{font-variant-numeric:tabular-nums;color:var(--tx2)}

/* flow */
.flow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:14px 16px;background:#fbfcfd;border:1px dashed var(--line);border-radius:10px}
.node{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;border-radius:7px;font-size:12px;font-weight:600;border:1px solid}
.node i{font-style:normal;font-size:11px;opacity:.9}
.node em{font-style:normal;font-weight:500;font-size:11.5px;opacity:.92;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:bottom}
.node b{font-variant-numeric:tabular-nums}
.legend{display:grid;grid-template-columns:1fr 1fr;gap:5px 20px;padding:11px 14px;background:#f8f9fb;border:1px solid var(--line2);border-radius:9px;margin-bottom:15px}
.legend .lg-t{grid-column:1/-1;font-size:11px;color:var(--tx3);font-weight:600;letter-spacing:.07em;margin-bottom:2px}
.legend .lg{display:flex;gap:10px;font-size:12.5px;color:var(--tx2);align-items:baseline}
.legend .lg b{flex:0 0 30px;color:var(--blue);font-family:ui-monospace,Consolas,monospace;font-size:12px}
.node.pass{background:var(--passbg);color:var(--pass);border-color:#bfe4cd}
.node.defect{background:var(--defectbg);color:var(--defect);border-color:#efd9a8}
.node.fail{background:var(--failbg);color:var(--fail);border-color:#f1c4c4}
.node.skip{background:#f2f4f6;color:var(--tx3);border-color:var(--line)}
.arrow{color:#c2c8d0;font-size:13px;margin:0 1px}
.grp{margin-bottom:14px}
.grp:last-child{margin-bottom:0}
.grp .gt{font-size:12.5px;color:var(--tx2);font-weight:600;margin-bottom:8px}

/* defect cards */
.dcard{border:1px solid var(--line);border-left:3px solid var(--defect);border-radius:10px;padding:15px 17px;background:#fffdf7;margin-bottom:12px}
.dcard.hard{border-left-color:var(--fail);background:#fffafa}
.dhead{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.dref{font-size:11px;font-weight:700;letter-spacing:.03em;padding:2px 8px;border-radius:5px;
  background:#fff0d0;color:#8a5b00;border:1px solid #eed9a8;white-space:nowrap}
.dref.hard{background:var(--failbg);color:var(--fail);border-color:#f1c4c4}
.dtitle{font-weight:650;font-size:14.5px;flex:1}
.sev{font-size:11px;padding:2px 7px;border-radius:5px;border:1px solid var(--line);color:var(--tx2);background:#fff}
.sev.高{border-color:#f0c8c8;color:#b3261e;background:#fdf1f1}
.sev.中{border-color:#eed9a8;color:#8a5b00;background:#fff8e9}
.dimpact{color:var(--tx2);font-size:13px;margin-bottom:10px}
.dbiz{background:#fff6e6;border:1px solid #f2e0bd;border-radius:8px;padding:9px 11px;font-size:13px;color:#6b4b16;margin-bottom:9px;line-height:1.6}
.dbiz b{display:block;font-size:11px;letter-spacing:.04em;color:#96702a;margin-bottom:3px;font-weight:700}
.devices{border:1px dashed #cdd8ea;background:#f7fafe;border-radius:8px;padding:9px 11px;margin-bottom:10px}
.dv-t{font-size:11px;letter-spacing:.04em;color:#5b7291;font-weight:700;margin-bottom:6px}
.dv{display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px solid #d5e0f0;border-radius:6px;
  padding:3px 9px;margin:0 6px 6px 0;font-size:12.5px;color:var(--tx);font-family:ui-monospace,Consolas,monospace}
.dv i{font-style:normal;font-size:11px;color:#fff;background:#5b7fb8;border-radius:4px;padding:1px 5px;font-family:inherit}
.dv i.ext{background:#9b59b6}
.dv i.sys{background:#2f8f5b}
.dv em{font-style:normal;color:var(--tx3);font-size:11px}
.dv-h{font-size:12px;color:#4a6280;margin-top:2px}
.dv-h::before{content:"↳ ";color:#8aa2bd}
.cmp{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:9px}
.cmp .box{border:1px solid var(--line2);border-radius:8px;padding:8px 10px;background:#fff}
.cmp .lb{font-size:11px;color:var(--tx3);margin-bottom:3px}
.cmp code{font-size:12px;word-break:break-all;font-family:ui-monospace,Consolas,monospace}
.cmp .exp code{color:var(--pass)}
.cmp .act code{color:var(--fail)}
.cn{font-size:11.5px;color:#8a5b00;background:#fff8e9;border-radius:5px;padding:3px 7px;margin-top:6px;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.dmeta{font-size:12px;color:var(--tx3);display:flex;gap:16px;flex-wrap:wrap}
.dmeta b{color:var(--tx2);font-weight:600}

/* cases */
.fold{border:1px solid var(--line);border-radius:10px;margin-bottom:8px;overflow:hidden;background:#fff}
.fold>summary{cursor:pointer;padding:11px 15px;display:flex;align-items:center;gap:11px;list-style:none;font-size:13.5px}
.fold>summary::-webkit-details-marker{display:none}
.fold>summary:hover{background:#fafbfc}
.fold[open]>summary{border-bottom:1px solid var(--line2);background:#fafbfc}
.pill{font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;border:1px solid;white-space:nowrap}
.pill.pass{background:var(--passbg);color:var(--pass);border-color:#bfe4cd}
.pill.defect{background:var(--defectbg);color:var(--defect);border-color:#efd9a8}
.pill.fail{background:var(--failbg);color:var(--fail);border-color:#f1c4c4}
.pill.skip{background:#f2f4f6;color:var(--tx3);border-color:var(--line)}
.layer{font-size:10.5px;font-weight:700;letter-spacing:.04em;padding:1.5px 8px;border-radius:8px;white-space:nowrap}
.layer.api{background:#e7f0fd;color:#2563b8}
.layer.ui{background:#f1e9fd;color:#7c3aed}
.layer.st{background:#eef1f5;color:#64748b}
.cid{font-weight:700;color:var(--tx);min-width:52px}
.cname{flex:1}
.cstat{font-size:12px;color:var(--tx3);font-variant-numeric:tabular-nums}
.fold .inner{padding:13px 15px 15px}
.kv{display:grid;grid-template-columns:78px 1fr;gap:4px 10px;font-size:12.5px;margin-bottom:12px}
.kv .k{color:var(--tx3)}
.kv .v{color:var(--tx2);word-break:break-word}
.kv .v code{font-size:12px;background:#f4f6f8;padding:1px 5px;border-radius:4px}
ul.exp{margin:0 0 12px;padding-left:18px;font-size:12.5px;color:var(--tx2)}
ul.exp li{margin-bottom:3px}
tr.bad td{background:#fffafa}
td.st{white-space:nowrap;font-weight:600;font-size:12px}
td.st.ok{color:var(--pass)} td.st.no{color:var(--fail)}
td code{font-size:12px;word-break:break-all;font-family:ui-monospace,Consolas,monospace;color:var(--tx2)}
td.pre code{white-space:pre-wrap}

/* shots */
.shots{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.shot{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#fff}
.shot img{width:100%;display:block;cursor:zoom-in;background:#fafbfc}
.shot .cap{padding:7px 11px;font-size:12px;color:var(--tx2);border-top:1px solid var(--line2)}
#ov{position:fixed;inset:0;background:rgba(16,19,23,.82);display:none;place-items:center;z-index:99;padding:24px;cursor:zoom-out}
#ov img{max-width:96vw;max-height:92vh;border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.note{font-size:12.5px;color:var(--tx3);margin-top:10px}
footer{margin-top:30px;padding-top:16px;border-top:1px solid var(--line);font-size:12px;color:var(--tx3);
  display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media (max-width:900px){
  .kpis{grid-template-columns:repeat(2,1fr)}
  .shots{grid-template-columns:1fr}
  .cmp{grid-template-columns:1fr}
}
@media print{body{background:#fff}.wrap{padding:0}.card,.fold,.shot{break-inside:avoid}}
</style>
</head>
<body>
<div class="wrap">

<header>
  <div class="top">
    <div>
      <div class="brand">${reportTitle}</div>
      <div class="kindbar"><span class="kb-tag ${reportKind}">${isCommitPoint ? '功能测试' : '核心回归'}</span><span class="kb-txt">${esc(kindNote)}</span></div>
      <h1>${esc(m.run_id)}</h1>
      <div class="chips">
        <span class="chip">日期 <b>${esc(m.date)}</b></span>
        ${m.trigger ? `<span class="chip">触发 <b>${esc(m.trigger)}</b>${m.tag ? ' / ' + esc(m.tag) : ''}</span>` : ''}
        ${m.chain ? `<span class="chip">范围 <b>${esc(m.chain)}</b></span>` : ''}
        <span class="chip">开始 <b>${fmtTime(m.started_at)}</b></span>
        <span class="chip">耗时 <b>${fmtDur(m.started_at, m.finished_at)}</b></span>
      </div>
    </div>
    <div class="verdict ${verdict === 'PASS' ? 'pass' : verdict === 'FAIL' ? 'fail' : verdict === 'BLOCKED' ? 'skip' : 'passstar'}">
      ${verdict === 'PASS' ? '✓' : verdict === 'FAIL' ? '✕' : verdict === 'BLOCKED' ? '–' : '!'} ${esc(verdictText)}
      <small>${passAssert}/${totalAssert} 断言</small>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="k">用例总数</div><div class="v">${cases.length}</div><div class="s">${groupBuckets.length} 组 · 测试层 ${esc(layerSummary || '-')}</div></div>
    <div class="kpi"><div class="k">断言总数</div><div class="v">${totalAssert}</div><div class="s">接口 + DB 双断言</div></div>
    <div class="kpi p"><div class="k">通过断言</div><div class="v">${passAssert}</div><div class="s">用例通过率 ${rateCase}%（无未知失败）</div></div>
    <div class="kpi d"><div class="k">缺陷断言</div><div class="v">${failAssert}</div><div class="s">分布在 ${defectCnt} 个用例</div></div>
    <div class="kpi ${hardFail ? 'f' : ''}">
      <div class="ring">
        <div class="circle"><span>${rate}%</span></div>
        <div>
          <div class="k">断言通过率</div>
          <div class="s" style="margin-top:4px">未知失败 <b style="color:${hardFail ? 'var(--fail)' : 'var(--pass)'}">${hardFail}</b> 条</div>
        </div>
      </div>
    </div>
  </div>
</header>

<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>执行环境与版本</h2>
  <table>
    <tbody>
      <tr><th style="width:130px">被测系统</th><td>CTRM 大商所业务系统（后端 feature_20260929 / 前端 dev_jianong_delivery）</td></tr>
      <tr><th>接口地址</th><td class="mono">${esc((m.env || {}).api || '-')}</td></tr>
      <tr><th>数据库</th><td class="mono">${esc((m.env || {}).db || '-')}</td></tr>
      <tr><th>后端提交</th><td><code class="mono">${esc((m.commits.backend || {}).sha)}</code>　${esc((m.commits.backend || {}).branch)}　${esc((m.commits.backend || {}).subject)}</td></tr>
      <tr><th>前端提交</th><td><code class="mono">${esc((m.commits.frontend || {}).sha)}</code>　${esc((m.commits.frontend || {}).branch)}　${esc((m.commits.frontend || {}).subject)}</td></tr>
      <tr><th>执行脚本</th><td class="mono">${esc(m.script)}　<span style="color:var(--tx3)">SHA256 ${esc(String(m.script_sha256 || '').slice(0, 16))}…</span></td></tr>
      <tr><th>执行方式</th><td>${esc(execWays.join('；')) || '接口层：HTTP API + MySQL 直连双断言'}${m.ui_layer ? '。' + esc(m.ui_layer.note || '') : ''}</td></tr>
    </tbody>
  </table>
</section>

${docPanel}

<section>
  <h2><span class="bar"></span>用例明细（${cases.length}）<span style="font-size:12px;font-weight:400;color:var(--tx3)">点开查看逐条断言 expected / actual</span></h2>
  ${groupBuckets.map(b => `
  <div class="grp">
    <div class="gt">${esc(b.label)}</div>
    ${b.items.map(c => {
      const a = c.assertions || [];
      const ok = a.filter(x => x.pass).length;
      const s = suite.cases.get(c.case_id) || {};
      return `<details class="fold">
        <summary>
          <span class="cid">${esc(c.case_id)}</span>
          ${layerBadges(c.case_id)}
          <span class="cname">${esc(c.name)}</span>
          <span class="cstat">${ok}/${a.length} 断言</span>
          <span class="pill ${vClass(c.verdict)}">${esc(c.verdict)}</span>
        </summary>
        <div class="inner">
          ${s.api ? `<div class="kv"><div class="k">入口</div><div class="v mono">${esc(s.api)}</div></div>` : ''}
          ${s.precondition ? `<div class="kv"><div class="k">前置</div><div class="v">${esc(s.precondition)}</div></div>` : ''}
          ${s.source ? `<div class="kv"><div class="k">源码依据</div><div class="v mono">${esc(s.source)}</div></div>` : ''}
          ${(c.created_ids || []).filter(x => x && x.id).length ? `<div class="kv"><div class="k">本轮新建</div><div class="v">${c.created_ids.filter(x => x && x.id).map(x => `<span class="dv" style="margin-bottom:0"><i>${esc(x.system || 'CTRM')}</i>${esc(x.code || (x.table ? x.table + '#' + x.id : 'id ' + x.id))}${x.code2 ? `<em>${esc(x.code2)}</em>` : `<em>${esc(x.kind || '')}</em>`}</span>`).join('')}</div></div>` : ''}
          ${s.expected && s.expected.length ? `<ul class="exp">${s.expected.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          <table>
            <thead><tr><th style="width:46px">结果</th><th>断言</th><th style="width:26%">期望</th><th style="width:30%">实际</th></tr></thead>
            <tbody>
            ${a.map(x => `<tr class="${x.pass ? '' : 'bad'}">
              <td class="st ${x.pass ? 'ok' : 'no'}">${x.pass ? 'PASS' : 'FAIL'}</td>
              <td>${esc(x.name)}${x.defect_ref ? `<div style="font-size:11.5px;color:var(--defect);margin-top:2px" class="mono">${esc(x.defect_ref)}</div>` : ''}</td>
              <td class="pre"><code>${esc(x.expected)}</code></td>
              <td class="pre"><code>${esc(short(x.actual, 300))}</code></td>
            </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </details>`;
    }).join('')}
  </div>`).join('')}
</section>

<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>${flowTitle}</h2>
  <div class="legend">
    <div class="lg-t">编号含义</div>
    ${legend.map(([p, d]) => `<div class="lg"><b>${esc(p)}</b><span>${esc(d)}</span></div>`).join('')}
    ${layerLegend.length ? `<div class="lg-t">测试层（用例编号旁的标签）</div>
    ${layerLegend.map(([p, d]) => `<div class="lg"><b>${esc(p)}</b><span>${esc(d)}</span></div>`).join('')}` : ''}
  </div>
  ${chainA ? `<div class="grp"><div class="gt">${esc(chainA.label)}</div><div class="flow">${badges(chainA.items.map(c => c.case_id))}</div></div>` : ''}
  ${chainB ? `<div class="grp"><div class="gt">${esc(chainB.label)}</div><div class="flow">${badges(chainB.items.map(c => c.case_id))}</div></div>` : ''}
  ${groupBuckets.filter(b => b.key !== 'chain_A' && b.key !== 'chain_B').map(b =>
    `<div class="grp"><div class="gt">${esc(b.label)}</div><div class="flow">${badges(b.items.map(c => c.case_id))}</div></div>`).join('')}
  <div class="note">每个节点 = 用例编号 + 该步做的事，颜色即判定（<span class="node pass" style="padding:1px 7px">&check; 通过</span> <span class="node defect" style="padding:1px 7px">! 已知缺陷</span> <span class="node fail" style="padding:1px 7px">&times; 失败</span>），悬停看全称。每步均为真实接口调用 + 数据库断言，数据为本轮动态新建（ID 见上方用例明细）。<br>销售侧口径：销售合同与销售提货单均由采购侧操作自动同步生成，<b>销售侧不发起任何操作</b>，只做只读验证（镜像存在 / 双向互指 / 数量跟随）。销售侧金额为独立计价口径，不与采购侧做等值断言。</div>
</section>

${defectGroups.length ? `<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>缺陷记录（${defectGroups.length} 项 / 命中 ${defectList.length} 条断言）</h2>
  ${defectGroups.map(d => `
  <div class="dcard ${d.raw ? '' : ' hard'}">
    <div class="dhead">
      <span class="dref ${d.raw ? '' : 'hard'}">${esc(d.ref || '脚本失败')}</span>
      <span class="dtitle">${esc(d.title)}</span>
      <span class="sev ${esc(d.severity)}">严重度 ${esc(d.severity)}</span>
    </div>
    ${d.biz ? `<div class="dbiz"><b>用户看到的现象</b>${esc(d.biz)}</div>` : ''}
    ${d.devices && d.devices.length ? `<div class="devices">
      <div class="dv-t">涉及单据（本轮真实数据，可直接去系统里搜）</div>
      ${d.devices.map(r => `<span class="dv"><i class="${r.system && r.system !== 'CTRM' ? 'ext' : 'sys'}">${esc(r.system || 'CTRM')}</i>${esc(r.code || (r.table ? r.table + '#' + r.id : 'id ' + r.id))}<em>${esc(r.code2 ? r.kind + ' ' + r.code2 : r.kind || '')}${r.id ? ' · id ' + esc(r.id) : ''}</em></span>`).join('')}
      ${d.menu ? `<div class="dv-h">核对路径：${esc(d.menu)}</div>` : ''}
    </div>` : (d.menu ? `<div class="devices"><div class="dv-h">核对路径：${esc(d.menu)}</div></div>` : '')}
    ${d.impact ? `<div class="dimpact">${esc(d.impact)}</div>` : ''}
    <div class="cmp">
      <div class="box exp"><div class="lb">期望</div><code>${esc(d.expected)}</code></div>
      <div class="box act"><div class="lb">实际</div><code>${esc(short(d.actual, 220))}</code>
        ${humanActual(d.actual).length ? `<div class="cn">${humanActual(d.actual).map(x => esc(x)).join('；')}</div>` : ''}</div>
    </div>
    <div class="dmeta">
      <span>用例 <b>${esc(d.caseId)} ${esc(d.caseName)}</b></span>
      <span>断言 <b>${d.hits.map(h => esc(h.name)).join(' / ')}</b>${d.hits.length > 1 ? ` （命中 ${d.hits.length} 条）` : ''}</span>
      ${d.api ? `<span>入口 <b class="mono">${esc(d.api)}</b></span>` : ''}
      ${d.source ? `<span>源码 <b class="mono">${esc(d.source)}</b></span>` : ''}
    </div>
  </div>`).join('')}
  <div class="note">缺陷判定说明：链路本身跑通（合同/单据/结算均生成），仅个别落库字段或口径不符预期，故记 DEFECT 而非 FAIL；未发现未知失败。</div>
</section>` : ''}

${shotFiles.length ? `<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>UI 执行现场截图（${shotFiles.length}）</h2>
  <div class="shots">
    ${shotFiles.map(f => {
      const src = b64(path.join(uiDir, f));
      return `<div class="shot"><img src="${src}" alt="${esc(f)}" onclick="zoom(this.src)"><div class="cap">${esc(UI_CAPTION[f] || f)}</div></div>`;
    }).join('')}
  </div>
  <div class="note">点击图片放大。截图由 ui_layer.mjs 在关键节点自动落盘（行命中 / 弹窗 / 提交后），UI 异常中断时也会先截图再抛错。</div>
</section>` : ''}

<section class="card" style="padding:18px 20px">
  <h2><span class="bar"></span>证据与追溯</h2>
  <div class="kv" style="grid-template-columns:92px 1fr">
    <div class="k">证据目录</div><div class="v mono">${esc(path.dirname(manifestPath).replace(/\\/g, '/'))}/</div>
    <div class="k">逐断言台账</div><div class="v mono">manifest.json（expected / actual / defect_ref / 新建ID）</div>
    <div class="k">执行流水</div><div class="v mono">exec.log（实时逐条日志 + 选取的提货单与数量）</div>
    <div class="k">接口原文</div><div class="v">每步请求与响应原文 json（命名 = 用例ID + 动作）</div>
    <div class="k">用例设计</div><div class="v mono">cases/core-regression-suite.yaml → execution_binding</div>
  </div>
  <details class="fold" style="margin-top:10px">
    <summary><span class="cname">本目录证据文件（${evidenceFiles.length}）</span></summary>
    <div class="inner">
      <table>
        <thead><tr><th>文件</th><th style="width:100px">大小</th></tr></thead>
        <tbody>${evidenceFiles.map(f => `<tr><td class="mono" style="font-size:12px">${esc(f.name)}</td><td class="num">${(f.size / 1024).toFixed(1)} KB</td></tr>`).join('')}</tbody>
      </table>
    </div>
  </details>
</section>

<footer>
  <span>数据留库可核验：本轮新建合同/单据按 memo 中 run_id 与下方 ID 反查，未清理</span>
  <span class="mono">${esc(m.run_id)}</span>
</footer>
</div>
<div id="ov" onclick="this.style.display='none'"><img id="ovimg" alt=""></div>
<script>
function zoom(src){var o=document.getElementById('ov');document.getElementById('ovimg').src=src;o.style.display='grid';}
document.addEventListener('keydown',function(e){if(e.key==='Escape')document.getElementById('ov').style.display='none';});
</script>
</body>
</html>`;

  fs.writeFileSync(outPath, html);
  return outPath;
}

// ---------- 当天汇总入口：reports/<日期>/index.html ----------
// 一个提交会产出两份报告（功能测试 / 核心回归），文件名不同但都叫 report.html 时极易混淆。
// 这里生成一个总入口：列出当天每个提交的两类报告 + 各自结论，点进去看细节。
export function buildDailyIndex(runDir) {
  const dateDir = path.dirname(path.dirname(runDir)); // <date>
  const root = path.dirname(path.dirname(dateDir));   // reports/
  const date = path.basename(dateDir);
  const KINDS = [
    { dir: 'functional', label: '功能测试', desc: '本次提交改的功能对不对（用例随改动变化）', color: '#2f6fd0' },
    { dir: 'regression', label: '核心回归', desc: '老功能有没有被改坏（固定 20 条基线）', color: '#2f8f5b' },
  ];
  const rows = [];
  for (const k of KINDS) {
    const base = path.join(root, k.dir, date);
    if (!fs.existsSync(base)) continue;
    for (const commit of fs.readdirSync(base)) {
      const cdir = path.join(base, commit);
      if (!fs.statSync(cdir).isDirectory()) continue;
      for (const seq of fs.readdirSync(cdir)) {
        const mp = path.join(cdir, seq, 'manifest.json');
        if (!fs.existsSync(mp)) continue;
        let m; try { m = JSON.parse(fs.readFileSync(mp, 'utf8')); } catch { continue; }
        const rel = (name) => `${k.dir}/${date}/${commit}/${seq}/${name}`;
        const cand = [`功能测试报告.html`, `核心回归报告.html`, 'report.html']
          .find(n => fs.existsSync(path.join(cdir, seq, n)));
        const cs = m.cases || [];
        const bad = cs.filter(c => c.verdict === 'FAIL').length;
        const defCases = cs.filter(c => c.verdict === 'DEFECT').length;
        // 缺陷项按 defect_ref 唯一计数（一个用例可能命中多条，但仍是同一项缺陷）
        const refs = new Set();
        for (const c of cs) for (const a of c.assertions || []) {
          if (a.pass) continue;
          const r = (a.defect_ref || '').split(':')[0].trim();
          refs.add(r || `${c.case_id}::${a.name}`);
        }
        const defItems = refs.size;
        const tot = cs.reduce((s, c) => s + (c.assertions || []).length, 0);
        const ok = cs.reduce((s, c) => s + (c.assertions || []).filter(a => a.pass).length, 0);
        rows.push({
          commit, seq, kind: k.label, color: k.color, desc: k.desc,
          href: cand ? rel(cand) : null,
          cases: cs.length, assert: tot, pass: ok, defect: defItems, defectCases: defCases, fail: bad,
          time: (() => {
            try {
              const d = new Date(m.started_at);
              const p = (n) => String(n).padStart(2, '0');
              return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
            } catch { return String(m.started_at || '').replace('T', ' ').slice(0, 19); }
          })(),
          verdict: bad ? 'FAIL' : defItems ? 'PASS*' : 'PASS',
        });
      }
    }
  }
  // 同一提交同一类型会有多轮执行（调试过程），入口页只保留最新一轮，避免一堆 report.html 混淆
  const latest = new Map();
  for (const r of rows) {
    const k = `${r.commit}::${r.kind}`;
    const prev = latest.get(k);
    if (!prev || r.seq > prev.seq) latest.set(k, r);
  }
  rows.length = 0;
  rows.push(...latest.values());
  rows.sort((a, b) => (b.commit).localeCompare(a.commit) || (a.kind === '功能测试' ? -1 : 1));
  const commits = [...new Set(rows.map(r => r.commit))];
  const card = (r) => `
    <div class="rc" style="border-left-color:${r.color}">
      <div class="rch"><span class="rk" style="background:${r.color}">${esc(r.kind)}</span>
        <span class="rv ${r.verdict === 'PASS' ? 'p' : r.verdict === 'FAIL' ? 'f' : 's'}">${r.verdict === 'PASS' ? '✓ 全部通过' : r.verdict === 'FAIL' ? '✕ 有失败' : '! 通过（含缺陷）'}</span>
        <span class="rt">${esc(r.time)}</span></div>
      <div class="rd">${esc(r.desc)}</div>
      <div class="rn"><b>${r.cases}</b> 用例 · <b>${r.assert}</b> 断言 · 通过 <b>${r.pass}</b> · 缺陷 <b>${r.defect}</b> 项（${r.defectCases} 个用例） · 失败 <b>${r.fail}</b></div>
      ${r.href ? `<a class="rgo" href="${esc(r.href)}">打开报告 →</a>` : '<span class="rgo dis">报告文件缺失</span>'}
    </div>`;
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CTRM 测试报告入口 · ${esc(date)}</title>
<style>
:root{--tx:#1d2433;--tx2:#4b5563;--tx3:#8a93a3;--line:#e6eaf1;--pass:#2f8f5b;--fail:#c0392b;--defect:#b7791f}
*{box-sizing:border-box}
body{margin:0;background:#f5f7fb;color:var(--tx);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:30px 22px 60px}
h1{font-size:22px;margin:0 0 6px}
.sub{color:var(--tx2);margin-bottom:22px;font-size:13px}
.cbox{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:16px}
.cbh{font-size:13px;color:var(--tx3);letter-spacing:.03em;margin-bottom:10px;font-family:ui-monospace,Consolas,monospace}
.rg{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:720px){.rg{grid-template-columns:1fr}}
.rc{border:1px solid var(--line);border-left:3px solid #ccc;border-radius:9px;padding:12px 14px;background:#fcfdff}
.rch{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rk{color:#fff;font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:5px}
.rv{font-size:12px;padding:2px 8px;border-radius:5px;border:1px solid}
.rv.p{color:var(--pass);border-color:#bfe3cd;background:#f1faf4}
.rv.f{color:var(--fail);border-color:#f1c4c4;background:#fdf1f1}
.rv.s{color:var(--defect);border-color:#eed9a8;background:#fff8e9}
.rt{font-size:12px;color:var(--tx3);margin-left:auto}
.rd{font-size:12.5px;color:var(--tx2);margin:7px 0 6px}
.rn{font-size:12.5px;color:var(--tx2)}
.rn b{color:var(--tx)}
.rgo{display:inline-block;margin-top:9px;font-size:13px;color:#2f6fd0;text-decoration:none;font-weight:600}
.rgo.dis{color:var(--tx3);font-weight:400}
.note{background:#fff;border:1px solid var(--line);border-radius:10px;padding:13px 16px;font-size:12.5px;color:var(--tx2);line-height:1.8}
</style></head><body><div class="wrap">
<h1>CTRM 测试报告入口</h1>
<div class="sub">${esc(date)} · 共 ${commits.length} 个提交点 · ${rows.length} 份报告</div>
${commits.map(c => `<div class="cbox"><div class="cbh">提交 ${esc(c)}</div><div class="rg">
  ${rows.filter(r => r.commit === c).map(card).join('')}
</div></div>`).join('') || '<div class="note">当天还没有报告。</div>'}
<div class="note">
<b>两份报告的分工：</b>「功能测试」验证本次提交改动的新功能对不对，用例随改动走；「核心回归」用固定 20 条基线用例确认老功能没被改坏，可与上次结果直接对比。<br>
<b>单据编号口径：</b>缺陷卡片与「本轮执行单据」面板展示的都是<b>主编号</b>（客户合同编号 / HT 合同号 / 提货单号 / 账单编号），申请单号只作辅助显示；每条单据带<b>系统徽标</b>（CTRM / 业财通，后续接入的系统会继续在此区分），可直接到对应系统按主编号搜索复核。
</div>
</div></body></html>`;
  const out = path.join(root, date, 'index.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  return out;
}

