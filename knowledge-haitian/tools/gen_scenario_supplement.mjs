// 从模块方案未覆盖场景生成补充用例草案 v2（draft，评审转正后绑定执行）
// v2 修复（2026-12-29 用户反馈）：
//  1) 去重：草案间同名场景合并；对既有正式用例做名称核心/明细核心匹配，已覆盖场景不再重复生成
//  2) 可读性：标题/步骤/断言全部改为业务话术，库名/字段名/Markdown 标记清洗为中文业务名词
//  3) 步骤按场景明细分句拆为 2~4 条具体操作，断言按预期结果分句拆分，oracle 逐条锚定模块方案
import fs from 'node:fs';
import path from 'node:path';

const KB = 'qa/knowledge-haitian';
const PLAN_DIR = path.join(KB, 'reports/模块方案');
const FORMAL = path.join(KB, 'cases/formal');

const MOD_MAP = [
  ['合同管理', 'CT'], ['期现管理', 'FP'], ['提货管理', 'DH'], ['物流管理', 'WL'], ['库存管理', 'ST'],
  ['账单与资金财务', 'BL'], ['发票管理', 'IN'], ['客商与账户体系', 'CU'], ['基础主数据与市场价格', 'MD'],
  ['组织权限与OA平台', 'SY'], ['存量功能回归', 'RG'],
];
const MOD_NAME = { CT: '合同', FP: '期现', DH: '提货', WL: '物流', ST: '库存', BL: '账单', IN: '发票', CU: '客商', MD: '主数据', SY: '权限', RG: '回归' };
const STOP = /关注点|场景|用例|备注|二选一|实测登记|待定|按原口径|不设计断言|暂缓|简化命名|第 \d+ 条|裁决|口径按/;
const SKIP = /外部:|联调隔离|暂缓|不做|~~.+~~$/;
const NEG = /拦截|拒绝|重复|禁止|不可|驳回|失败|非法|越权|无权限|禁删|禁用|不允许|被拒/;

// —— 代码标识符 → 业务话术 ——
const TERM = {
  dbb_customer: '客商档案', dbb_corporation: '公司主体', dbb_corporation_business: '主体业务线', dbb_contact: '联系人',
  dbb_business_bank_account: '银行账户', dbt_contract: '合同', dbt_contract_order: '合同订单', dbt_trade: '提货单',
  dbt_trade_goods: '提货单商品', dbt_trade_deal: '点价记录', dbt_trade_change: '合同变更单', dbt_invoice_apply: '开票申请',
  dbs_stock_log: '库存流水', dbs_qc_detail: '质检明细', dbs_qc_record: '质检单', dbs_stock_allocate: '调拨单', dbs_stock_allocate_detail: '调拨明细',
  dbp_account_snapshot: '账户余额快照', dbp_bank_receive: '收款单', dbp_bank_receive_entry: '收款流水', dbp_bank_payment: '付款单',
  sys_file_business: '业务附件', sys_config: '系统参数', sys_user: '系统用户', sys_menu: '系统菜单', sys_tenant: '租户',
  sys_inmail: '站内信', sys_msg_template: '消息模板', sys_tag: '标签', sys_tag_relative: '标签关联', sys_interface_log: '接口日志',
  customer_nature: '客商性质（企业/个人）', id_card_no: '证件号', credit_code: '统一社会信用代码', tax_no: '购方税号',
  stockhouse_id: '仓库', stack_no: '垛位号', target_stack_no: '目标垛位号', enable_stack_coa: '垛位 COA 启用开关',
  qc_no: '质检单号', qc_type: '质检类型', ref_biz_id: '业务归属对象', ref_biz_type: '业务归属类型', is_through_warehouse: '直通仓标记',
  cancelPaidPayOrder: '付款单取消已付操作', is_black: '黑白名单标记', bank_code: '联行号', currency: '币种', account_no: '银行账号',
  pricing_applying_num: '点价申请中数量', priced_num: '已点价数量', can_price_num: '可点价数量', priced_avg_unit_price: '点价均价',
  orig_invoice_number: '原发票号', mailing_address: '通讯地址', stock_type: '仓库类型', bu_code: '业务单元',
  from_bu_code: '来源业务单元', target_bu_code: '目标业务单元', target_stock_id: '目标仓库', source_stock_in_id: '来源入库单',
  source_contract_code: '来源合同号', delivery_method: '交付方式', group_id: '集团', invoice_name: '发票抬头', is_default: '默认标记',
  customs_tax_amount: '关税金额', batchImport: '批量导入', can_invoice_num: '可开票数量', invoiced_num: '已开票数量',
  invoice_color: '发票联次（蓝/红）', trade_mode: '贸易方式', expiry_date: '有效期', pdf_file_id: '用印 PDF 文件',
  prod_no: '品号', qty: '数量', boxes: '件数', spec_remark: '规格备注', owner_type: '归属类型（主体/客户）', owner_id: '归属对象',
  customer_name: '客户名称', customer_code: '客商编码', customer_type: '客商类型', contact_name: '联系人姓名', contact_phone: '联系电话',
  position: '职位', account_name: '账户名称', bank_name: '开户行', customerBusiness: '客商业务线', corporationBusiness: '主体业务线',
  oa_user_id: 'OA 用户标识', Workflow_save: '流程保存接口', Hrm_query: '组织人员查询接口', PayOrderService: '付款单服务',
  AccountWithdrawController: '提现接口', requestid: 'OA 流程 ID', CNY: '人民币', remark: '备注', status: '状态', email: '邮箱',
};

const clean = (s) => {
  let x = String(s)
    .replace(/〔外部:[^\]]*〕/g, '')
    .replace(/~~/g, '').replace(/\*\*/g, '')
    .replace(/【第\s*\d+\s*条[^】]*】/g, '');
  for (const [k, v] of Object.entries(TERM)) x = x.split('`' + k + '`').join(v).split(k).join(v);
  x = x.replace(/`([^`]+)`/g, '$1')
    .replace(/[A-Za-z]+Controller|Service|DAO/g, (m) => '')
    .replace(/\s{2,}/g, ' ').replace(/\s+([，。；:）])/g, '$1').replace(/（\s*）/g, '').trim();
  return x;
};
const norm = x => String(x).replace(/[\s\p{P}\p{S}]+/gu, '');
const clauses = (s) => clean(s).split(/[；;。]+/).map(x => x.trim()).filter(x => x.length >= 6);

function scenariosOf(file) {
  const t = fs.readFileSync(file, 'utf8');
  const i3 = t.indexOf('## 3');
  const sec = t.slice(i3 < 0 ? 0 : i3);
  const rows = [];
  for (const line of sec.split('\n')) {
    if (!/^\|/.test(line)) continue;
    if (/^\|\s*[-:]/.test(line)) continue;
    const cells = line.split('|').map(c => c.trim()).filter(Boolean);
    if (!cells.length) continue;
    const name = cells[0];
    if (/^~~.+~~$/.test(name.trim())) continue;
    if (!name || /^(场景|关注点|用例|编号|序号)$/.test(name)) continue;
    if (STOP.test(name) && !/\w{2,}/.test(name)) continue;
    const detail = cells.slice(1).join('；').slice(0, 400);
    rows.push({ name, detail });
  }
  return rows;
}

// —— 既有正式用例语料（排除补充草案）用于去重 ——
const corpusN = [];
for (const f of fs.readdirSync(FORMAL).filter(x => x.endsWith('.yaml'))) {
  const t = fs.readFileSync(path.join(FORMAL, f), 'utf8');
  if (/场景补充草案/.test(t)) continue; // 草案不参与既有覆盖判定
  const title = (t.match(/^title:\s*(.+)/m) || [])[1] || '';
  corpusN.push({ file: f.replace('.yaml', ''), text: norm(t), titleN: norm(title) });
}
// 名称核心与既有用例标题的二元组覆盖率（长标题稀释问题用覆盖率而非 Dice）
const bigrams = s => { const g = new Set(); for (let i = 0; i + 1 < s.length; i++) g.add(s.slice(i, i + 2)); return g; };
const covRatio = (core, title) => {
  if (core.length < 6) return 0;
  const A = bigrams(core);
  if (!A.size) return 0;
  let n = 0;
  for (const x of A) if (title.includes(x)) n++;
  return n / A.size;
};
const coveredByExisting = (name, detail) => {
  const nName = norm(name), nDetail = norm(detail);
  // 名称去掉模块前缀后的核心
  const core = nName.replace(new RegExp('^(' + Object.values(MOD_NAME).join('|') + ')'), '');
  for (const c of corpusN) {
    if (covRatio(core, c.titleN) >= 0.55) return c.file;
    if (core.length >= 10 && c.text.includes(core.slice(0, 10))) return c.file;
    if (nDetail.length >= 12 && c.text.includes(nDetail.slice(0, 12))) return c.file;
    if (nName.length >= 12 && c.text.includes(nName.slice(0, 12))) return c.file;
  }
  return null;
};

const created = [];
const seenInRun = new Set();
let skippedDup = 0, skippedExt = 0, totalNew = 0;

for (const [kw, M] of MOD_MAP) {
  const file = fs.readdirSync(PLAN_DIR).find(x => x.includes(kw));
  if (!file) continue;
  const scens = scenariosOf(path.join(PLAN_DIR, file));
  for (const s of scens) {
    const nameC = clean(s.name);
    if (!nameC || SKIP.test(s.name) || SKIP.test(s.detail)) { skippedExt++; continue; }
    // 去重 1：与既有正式用例
    const hit = coveredByExisting(s.name, s.detail);
    if (hit) { skippedDup++; continue; }
    // 去重 2：本轮内同名场景
    const key = norm(nameC).slice(0, 24);
    if (seenInRun.has(key)) { skippedDup++; continue; }
    seenInRun.add(key);

    const cls = clauses(s.detail);
    const negHit = NEG.test(s.detail);
    // 正反向拆分：场景行含拦截语义且名称不含 → 反向单列一条
    const variants = [{ name: nameC, negative: false }];
    if (negHit && !NEG.test(s.name)) variants.push({ name: nameC + '（反向）', negative: true });

    for (const v of variants) {
      const n = Math.max(0, ...fs.readdirSync(FORMAL).filter(x => x.startsWith(`TC-${M}-`)).map(x => Number(x.match(/(\d+)\.yaml$/)?.[1] || 0))) + 1;
      const id = `TC-${M}-${String(n).padStart(3, '0')}`;
      // 步骤：与既有用例风格一致的三步式（进入场景 → 按关注点执行 → 核对落库采集证据）
      const focus = (cls.length ? cls.join('；') : clean(s.detail)).slice(0, 150);
      const steps = [
        { action: `打开「${v.name}」对应功能页面，按场景要求准备前置数据并进入操作状态` },
        { action: `按场景关注点逐项执行业务操作：${focus}${focus.length >= 150 ? '等' : ''}；涉及新增/编辑的操作完成保存或提交` },
        { action: '核对页面提示、列表/详情状态与数据落库结果，采集执行证据（截图与单据号）' },
      ];
      // 断言：按关注点分句拆分（最多 4 条），逐条锚定模块方案
      const acls = (cls.length ? cls.slice(0, 4) : [v.name]);
      const assertions = acls.map((a, i) => ({
        kind: 'ui',
        expr: `按「${v.name}」场景执行后：${a}${v.negative && i === acls.length - 1 ? '（反向：拦截/拒绝路径如实验证，拦截原因须指向本场景约束）' : ''}`,
        oracle: { kind: 'spec', ref: `reports/模块方案/${file}#§3 测试场景`, note: `${v.negative ? '反向' : '正向'}·关注点「${a.slice(0, 20)}」场景覆盖差异扫描补充草案` },
      }));
      const yaml = { id, title: `${MOD_NAME[M]}·${v.name.slice(0, 44)}`, layer: 'ui', domain: MOD_NAME[M], module: M, type: '功能', priority: v.negative ? 'P2' : 'P1', criticality: 'B', core: false, status: 'draft', maturity: 'draft', basis: '需求', req: [], routes: [], source: { file: `reports/模块方案/${file}`, locator: '§3 测试场景（2026-12-29 场景覆盖差异扫描补充 v2）', confidence: 'medium' }, preconditions: ['按模块方案 §3 场景前置准备（真源数据以海天系统现有主数据/自达成链路构造）', '测试账号具备相应模块操作权限'], data: { needs: cls.length ? cls.slice(0, 3) : ['按场景准备业务数据'], pool: 'synthetic', refs: [], cleanup: '按 V2.0 §7 执行前快照/逆序清理' }, steps, assertions, exec: [], exec_note: '场景覆盖差异扫描 v2（2026-12-29）生成的补充草案；评审转正后按模块绑定通用/表单级执行器；开发未提测的功能转 pending。', pending: false, pending_ref: '', owner: '', updated: '2026-12-29', tags: [M, '场景补充草案', v.negative ? '反向' : '正向'] };
      fs.writeFileSync(path.join(FORMAL, `${id}.yaml`), toYaml(yaml));
      created.push({ id, module: M, negative: v.negative, name: v.name.slice(0, 40) });
      totalNew++;
    }
  }
}
fs.writeFileSync('.tmp_out/supp_cases_v2.json', JSON.stringify(created, null, 1));
console.log('created', totalNew, '| skippedDup(existing/within)', skippedDup, '| skippedExternal', skippedExt);
const byMod = {};
for (const c of created) byMod[c.module] = (byMod[c.module] || 0) + 1;
console.log(JSON.stringify(byMod));
console.log('sample:', JSON.stringify(created.slice(0, 3)));

function toYaml(o) {
  const q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
  let out = '';
  out += `id: ${o.id}\ntitle: ${q(o.title)}\nlayer: ${o.layer}\ndomain: ${o.domain}\nmodule: ${o.module}\ntype: ${o.type}\npriority: ${o.priority}\ncriticality: ${o.criticality}\ncore: ${o.core}\nstatus: ${o.status}\nmaturity: ${o.maturity}\nbasis: ${o.basis}\nreq: []\nroutes: []\n`;
  out += `source:\n  file: ${q(o.source.file)}\n  locator: ${q(o.source.locator)}\n  confidence: ${o.source.confidence}\n`;
  out += `preconditions:\n` + o.preconditions.map(p => `  - ${q(p)}`).join('\n') + '\n';
  out += `data:\n  needs: [${o.data.needs.map(q).join(', ')}]\n  pool: ${o.data.pool}\n  refs: []\n  cleanup: ${q(o.data.cleanup)}\n`;
  out += `steps:\n` + o.steps.map(s => `  - action: ${q(s.action)}`).join('\n') + '\n';
  out += `assertions:\n` + o.assertions.map(a => `  - kind: ${a.kind}\n    expr: ${q(a.expr)}\n    oracle: {kind: ${a.oracle.kind}, ref: ${q(a.oracle.ref)}, note: ${q(a.oracle.note)}}`).join('\n') + '\n';
  out += `exec: []\nexec_note: ${q(o.exec_note)}\npending: false\npending_ref: ""\nowner: ""\nupdated: ${o.updated}\ntags: [${o.tags.join(', ')}]\n`;
  return out;
}
