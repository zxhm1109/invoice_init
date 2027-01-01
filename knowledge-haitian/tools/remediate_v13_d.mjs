// V1.3 阶段 D：补齐 genmini 报告 P0-7 覆盖真空 9 项 + P1-2 SIT 高危缺陷回归 10 类
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const arr = xs => `[${xs.map(q).join(', ')}]`;

function makeCase(c) {
  const src = c.source || { file: 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md', locator: '§4 各模块测试设计', confidence: 'high' };
  const lines = [
    `id: ${q(c.id)}`,
    `title: ${q(c.title)}`,
    `layer: ${q(c.layer || 'ui')}`,
    `domain: ${q(c.domain)}`,
    `module: ${q(c.module)}`,
    `type: ${q(c.type || '功能')}`,
    `priority: ${q(c.priority || 'P1')}`,
    `criticality: ${q(c.criticality || 'B')}`,
    `core: ${c.core !== false}`,
    `status: ${q(c.status || 'draft')}`,
    `maturity: ${q(c.maturity || 'draft')}`,
    `basis: ${q(c.basis || '需求')}`,
    `req: ${arr(c.req || [])}`,
    `routes: ${arr(c.routes || [])}`,
    `source: {file: ${q(src.file)}, locator: ${q(src.locator)}, confidence: ${q(src.confidence || 'high')}}`,
    `preconditions: ${arr(c.preconditions || ['测试账号具备相应操作权限且基础主数据已就绪'])}`,
    `data: {needs: ${arr(c.dataNeeds || [])}, pool: ${q('synthetic')}, refs: [], cleanup: ${q('按 V2.1 §7 执行前快照/逆序清理；登记本次单据编号与回滚顺序')}}`,
    'steps:',
    ...c.steps.map(s => `  - action: ${q(s)}`),
    'assertions:',
    ...c.assertions.map(a => [
      `  - kind: ${q(a.kind || 'ui')}`,
      `    expr: ${q(a.expr)}`,
      `    oracle: {kind: ${q(a.okind || 'spec')}, ref: ${q(a.ref)}, note: ${q(a.note || '')}}`,
    ].join('\n')),
    'exec: []',
    `exec_note: ${q('改造未落地、接口路径与参数待开发提测后由代码分析填入；未填 exec 前不可执行。')}`,
    'pending: false',
    'pending_ref: ""',
    'owner: ""',
    'updated: "2026-12-30"',
    `tags: ${arr(c.tags || ['核心用例', c.module, 'V1.3增补'])}`,
    '',
  ].join('\n');
  return lines;
}

const PLAN = 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§4 各模块测试设计';
const S02 = 'requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md';
const S06 = 'requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md';
const S07 = 'requirements/source/海天CTRM一期_发票管理功能需求数据结构与业务流程说明_20261228.md';
const S11 = 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§4.10 组织权限与 OA 容灾平台';
const S04 = 'requirements/source/海天CTRM一期_提货单数据结构与业务流程说明_20261225.md';
const S08 = 'requirements/source/海天CTRM一期_市场价格管理数据结构与业务流程说明_20261228.md';

const cases = [
  // ===== P0-7 覆盖真空 1：CR-001 合同主表 5 业务字段 =====
  {
    id: 'TC-CT-098', module: 'CT', domain: 'contract', priority: 'P0', criticality: 'C',
    title: 'CR-001 合同主表价格术语/款票顺序/溢短装比例/作价方/补货比例全字段落库与镜像',
    req: ['REQ-01-01', 'RG-06'], routes: ['/contract/sale/list'],
    dataNeeds: ['采购与销售合同主子表', '价格术语与款票顺序字典', '溢短装比例与作价方'],
    steps: [
      '新建草稿 TT 并填写 price_term（价格术语）、payment_invoice_order（款票先后顺序）、tolerance_ratio（溢短装比例）、pricing_party（作价方）、replenish_ratio（补货比例）',
      '经 OA 首次 APPROVAL 回调生效生成正式合同，查询合同主表与 TT 详情对应字段值',
      '分别录入非法枚举与超范围溢短装比例保存草稿，观察拦截',
    ],
    assertions: [
      { expr: 'CR-001 5 个业务字段在草稿 TT 与正式合同主表 dbt_contract 均完整落库且取值一致，字段无丢失', ref: S02, note: 'CR-001 / BUG-010' },
      { expr: 'price_term、payment_invoice_order、pricing_party 仅允许字典合法枚举；tolerance_ratio、replenish_ratio 为 0~100 比例值且小数位符合全域精度，非法值保存被拒', ref: S02, note: 'CR-001 字段校验' },
    ],
    tags: ['核心用例', 'CT', 'CR-001', 'BUG-010'],
  },
  // ===== P0-7 覆盖真空 2 + BUG-010/020：CR-003 +24/+4 字段与 TT→合同 1:1 镜像 =====
  {
    id: 'TC-CT-099', module: 'CT', domain: 'contract', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: 'CR-003 合同主子表 +24/+4 字段补齐与 TT→合同 1:1 镜像（含 contractTemplateOwner）',
    req: ['REQ-01-01', 'RG-06'], routes: ['/contract/sale/list'],
    dataNeeds: ['含买卖方送达地址/仓单交易编码/签约代理人的 TT', '合同主子表 DTO 字段清单'],
    steps: [
      '在草稿 TT 中填写 CR-003 主表 +24 字段与子表 +4 字段（含买卖方送达地址、仓单交易编码、签约代理人、contractTemplateOwner）',
      '经 OA 首次 APPROVAL 回调生效后逐字段比对 dbt_trade_ticket 与 dbt_contract 主子表及合同详情 DTO 返回',
      '对合同发起修改/补充协议 TT 并生效，复查全字段镜像与旧版历史快照',
    ],
    assertions: [
      { expr: 'CR-003 主表 +24 与子表 +4 字段一次性补齐，TT 生效为正式合同后主子表 1:1 镜像、无字段丢失或错位；contractTemplateOwner 不丢失', ref: S02, note: 'CR-003 / BUG-020' },
      { expr: '合同详情接口 DTO 完整返回全部新增字段且类型与库表一致，null/空串口径与真源一致，无 DTO 缺字段', ref: S02, note: 'BUG-010/020 契约校验' },
    ],
    tags: ['核心用例', 'CT', 'CR-003', 'BUG-010', 'BUG-020'],
  },
  // ===== SIT BUG-004：未核销保证金合同拆分/转月禁扣负 =====
  {
    id: 'TC-CT-100', module: 'CT', domain: 'contract', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: 'BUG-004 初始保证金未核销（账户余额=0）时合同拆分/转月禁扣负与已关闭合同可提量清零',
    req: ['REQ-01-03', 'RG-02'], routes: ['/contract/sale/list'],
    dataNeeds: ['初始保证金账单 10 待核销且现金账户可用余额=0 的生效合同', '合同拆分/转月 TT'],
    steps: [
      '以初始保证金未核销（现金账户余额=0）的生效合同发起拆分 TT 与转月 TT',
      '观察保证金扣减、账户余额与合同可提量变化',
      '关闭合同后查询已关闭合同的可提量与可操作量',
    ],
    assertions: [
      { expr: '未核销保证金不得强行扣减导致账户余额或保证金为负，拆分/转月须按保证金足额校验拦截或按已核销口径处理，账户余额与账单状态守恒', ref: S02, note: 'BUG-004 P0 回归' },
      { expr: '已关闭合同可提量与可操作量均为 0，不残留可提货开放量', ref: S02, note: 'BUG-004 P0 回归' },
    ],
    tags: ['核心用例', 'CT', 'BUG-004', '高危回归'],
  },
  // ===== SIT BUG-002：多商品按行拆分与子合同作废逐行精确还原 =====
  {
    id: 'TC-CT-101', module: 'CT', domain: 'contract', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: 'BUG-002 多商品合同按行拆分逐行扣减与子合同作废后原合同逐行 can_operate_num/can_deliver_num 精确还原',
    req: ['REQ-01-03', 'RG-02'], routes: ['/contract/sale/list'],
    dataNeeds: ['含 2 个及以上商品明细的多商品生效合同', '按行拆分 TT'],
    steps: [
      '对多商品合同按指定商品行拆分出子合同（拆分量小于该行总量），核对原合同每行与子合同每行数量',
      '作废该子合同，查询原合同各行 can_operate_num、can_deliver_num 与拆分前逐行快照',
    ],
    assertions: [
      { expr: '按行拆分仅扣减所选商品行对应数量，不得对每行误扣总拆分量；各行拆分量之和等于本次总拆分量', ref: S02, note: 'BUG-002 P0 回归' },
      { expr: '子合同作废后原合同逐行 can_operate_num / can_deliver_num 精确还原至拆分前快照，无永久丢失', ref: S02, note: 'BUG-002 P0 回归' },
    ],
    tags: ['核心用例', 'CT', 'BUG-002', '高危回归'],
  },
  // ===== SIT BUG-019：部分点价后剩余未点价量转月 =====
  {
    id: 'TC-CT-102', module: 'CT', domain: 'contract', priority: 'P1', criticality: 'B',
    basis: '缺陷回归',
    title: 'BUG-019 基差合同部分点价后对剩余未点价量发起转月',
    req: ['REQ-01-03', 'REQ-01-06'], routes: ['/contract/sale/list'],
    dataNeeds: ['部分点价基差合同（已点价量>0 且剩余未点价量>0）'],
    steps: [
      '对部分点价后的基差合同按剩余未点价量发起转月 TT',
      '核对已点价部分与未点价余量的点价记录、合同量与保证金',
    ],
    assertions: [
      { expr: '允许仅对剩余未点价量发起转月，不因已存在部分点价记录而整单拦截；已点价部分保持原合约与点价结果不变', ref: S02, note: 'BUG-019 回归' },
      { expr: '转月子合同承接未点价余量并可继续点价/提货，原合同已点价量与加权均价不被改写', ref: S02, note: 'BUG-019 回归' },
    ],
    tags: ['核心用例', 'CT', 'BUG-019', '高危回归'],
  },
  // ===== P0-7 覆盖真空 3 + BUG-067：付款申请推 OA / 手动付款双模式 =====
  {
    id: 'TC-BL-031', module: 'BL', domain: 'finance', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: '付款申请单必选「推 OA 审批」或「手动付款」双模式与支付中手动录入付款结果',
    req: ['REQ-06-02', 'RG-03'], routes: ['/fund/payment/apply'],
    dataNeeds: ['10 待支付应付单', '推 OA 与手动付款两类付款申请'],
    steps: [
      '基于应付单发起付款申请，不选择审批/付款模式直接提交',
      '选择「推 OA 审批」提交，OA 审批通过后核对回调与应付/账单状态',
      '选择「手动付款」提交，置 20 支付中后手动录入付款结果与银行流水并核对核销',
    ],
    assertions: [
      { expr: '发起付款申请时必须二选一「推 OA 审批」或「手动付款」，未选提交被拦截并提示必选', ref: S06, note: '06 V1.1 / BUG-067' },
      { expr: '推 OA 模式经 OA 审批通过回调置 30 已支付并核销原账单；手动付款模式在 20 支付中支持手动录入付款结果完结并核销原账单，流水与账单一致', ref: S06, note: '06 V1.1 / BUG-067' },
    ],
    tags: ['核心用例', 'BL', 'BUG-067', '06定稿'],
  },
  // ===== SIT BUG-056：授信核销父账单红冲触发额度双重释放 =====
  {
    id: 'TC-BL-032', module: 'BL', domain: 'finance', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: 'BUG-056 授信核销货款→还款核销归还额度→父货款账单红冲的授信额度守恒闭环',
    req: ['REQ-06-04', 'RG-03'], routes: ['/fund/account/credit'],
    dataNeeds: ['授信已核销的货款账单', '1:1 伴生授信还款账单（已核销归还额度）'],
    steps: [
      '构造授信核销货款账单→伴生授信还款账单核销归还额度完整链路，记录授信可用额度基线',
      '执行父货款账单红冲/逆流程（30 已核销 4 步铁律），核对伴生还款账单、账户流水与授信可用额度',
    ],
    assertions: [
      { expr: '父货款账单红冲须联动冲回已归还的授信额度，不得出现父账单红冲与伴生还款核销双重释放导致授信额度永久白增', ref: S06, note: 'BUG-056 P0 回归' },
      { expr: '4 步铁律完成后授信可用额度与初始基线严格相等，账单明细红冲、账户收支与银行流水认领 verify_amount 扣减一致无重复', ref: S06, note: 'BUG-056 P0 回归' },
    ],
    tags: ['核心用例', 'BL', 'BUG-056', '高危回归'],
  },
  // ===== P0-7 覆盖真空 4：授信账户模型变更 =====
  {
    id: 'TC-CU-042', module: 'CU', domain: 'customer', priority: 'P0', criticality: 'C',
    title: '06 V1.1 授信账户取消管控级别、主体主表单选与关联表多选客户共用额度池',
    req: ['REQ-09-05', 'REQ-06-04'], routes: ['/customer/select'],
    dataNeeds: ['公司主体与多个客户（含个人客户）', '赊销/赊购/预付授信账户'],
    steps: [
      '打开授信账户新增/编辑页检查「管控级别」字段入口',
      '主表选择单一公司主体，关联表多选多个客户并更新共用额度池',
      '尝试将个人客户关联集团授信，并在额度池内并发占用与释放',
    ],
    assertions: [
      { expr: '授信账户不再展示或落库「管控级别」字段；公司主体在主表单选，关联表支持多选客户共用同一额度池', ref: S06, note: '06 V1.1 授信账户模型' },
      { expr: '个人客户禁关联集团；同一额度池多客户占用合计≤额度上限，释放后池余量精确还原', ref: S06, note: '06 V1.1 / D-22 关闭' },
    ],
    tags: ['核心用例', 'CU', '06定稿', '覆盖补齐'],
  },
  // ===== SIT BUG-055：现金账户划转负数/0 与跨维拦截 =====
  {
    id: 'TC-CU-043', module: 'CU', domain: 'customer', priority: 'P0', criticality: 'C',
    basis: '缺陷回归',
    title: 'BUG-055 客户现金账户划转负数/0 金额与跨客户/跨主体/跨品类拦截',
    req: ['REQ-09-06', 'RG-05'], routes: ['/customer/select'],
    dataNeeds: ['同客户同主体同品类两个现金账户', '不同客户/主体/品类现金账户'],
    steps: [
      '在同客户现金账户间发起金额为 -10 与 0 的划转',
      '发起跨客户、跨主体、跨品类现金账户划转',
      '发起合法正数划转并核对源/目标账户余额',
    ],
    assertions: [
      { expr: '负数与 0 金额划转均被拦截并提示金额须>0，源账户余额不得倒增，账户收支流水不落账', ref: S06, note: 'BUG-055 P0 回归' },
      { expr: '跨客户、跨主体、跨品类现金账户划转被拒；合法划转源账户 -Q 与目标账户 +Q 严格守恒', ref: S06, note: 'BUG-055 P0 回归' },
    ],
    tags: ['核心用例', 'CU', 'BUG-055', '高危回归'],
  },
  // ===== P0-7 覆盖真空 5：销项发票税额倒挤 =====
  {
    id: 'TC-FP-030', module: 'FP', domain: 'invoice', priority: 'P0', criticality: 'C',
    title: '07 发票管理 V1.0 税额严格倒挤 tax = total_amount - not_tax_amount 与尾差校验',
    req: ['REQ-07-01', 'REQ-07-05'], routes: ['/invoice/sale/apply'],
    dataNeeds: ['含税总额与不含税金额不同精度组合的销项发票', '税率字典'],
    steps: [
      '录入含税总额 total_amount 与不含税金额 not_tax_amount，观察税额自动计算与小数位',
      '构造含税与不含税金额尾差 0.01 的边界数据保存发票',
      '尝试手工改写税额使其不等于倒挤值后提交审核',
    ],
    assertions: [
      { expr: '税额严格按 tax = total_amount - not_tax_amount 倒挤计算，金额 2 位小数，total_amount = not_tax_amount + tax 恒成立', ref: S07, note: '07 定稿 V1.0' },
      { expr: '尾差 0.01 归入税额不产生额外账单差；手工改写税额与倒挤值不一致时保存/审核被拒', ref: S07, note: '07 定稿 V1.0' },
    ],
    tags: ['核心用例', 'FP', '07定稿', '覆盖补齐'],
  },
  // ===== P0-7 覆盖真空 6：销项发票 Excel 导入按发票号覆盖 =====
  {
    id: 'TC-FP-031', module: 'FP', domain: 'invoice', priority: 'P1', criticality: 'B',
    title: '07 发票管理 V1.0 销项 Excel 导入按开票申请单号初次匹配、按发票号覆盖更新',
    req: ['REQ-07-02', 'REQ-07-09'], routes: ['/invoice/sale/apply'],
    dataNeeds: ['销项开票申请单', '含同发票号重复行的 Excel 模板'],
    steps: [
      '按标准模板导入尚未存在发票号的销项发票 Excel，核对按开票申请单号初次匹配结果',
      '再次导入包含相同发票号但金额不同的 Excel，观察覆盖更新行为',
      '导入同批次内发票号重复、必填缺失的非法行，观察行级错误与部分成功',
    ],
    assertions: [
      { expr: '初次导入按开票申请单号匹配并生成发票；重复导入已有发票号的记录按发票号覆盖更新，不重复生成新发票', ref: S07, note: '07 定稿 V1.0' },
      { expr: '同批次发票号重复或必填缺失给行级错误提示，合法行可部分成功，非法行不覆盖已有发票', ref: S07, note: '07 定稿 V1.0' },
    ],
    tags: ['核心用例', 'FP', '07定稿', '覆盖补齐'],
  },
  // ===== P0-7 覆盖真空 7：OA 回调 HMAC-SHA256 验签与防重放 =====
  {
    id: 'TC-SY-026', module: 'SY', domain: 'platform', priority: 'P0', criticality: 'C',
    basis: '需求',
    title: 'OA 回调 /api/oa/callback HMAC-SHA256 验签与时间戳防重放',
    req: ['REQ-11-01', 'REQ-11-03'], routes: ['/api/oa/callback'],
    dataNeeds: ['OA 回调 APPROVAL 与 ARCHIVE 报文', '正确/错误签名与过期时间戳'],
    steps: [
      '以正确 HMAC-SHA256 签名与有效时间戳发送 APPROVAL 回调，核对合同首次生效',
      '以错误签名、过期时间戳及篡改业务字段的报文重放同一回调',
      '以同一合法报文在有效时间窗内重复提交两次',
    ],
    assertions: [
      { expr: '仅通过 HMAC-SHA256 验签且时间戳在允许窗口内的回调被受理；伪造签名、过期时间戳或报文篡改一律返回 401/403 且不改变业务状态', ref: S11, note: '11 组织权限 V1.0' },
      { expr: '同一回调请求重放触发幂等保护，不二次生效、不重建合同账户/账单、不冲毁已发生业务', ref: S11, note: 'OA 双节点回调防重放' },
    ],
    tags: ['核心用例', 'SY', 'OA回调', '安全'],
  },
  // ===== P0-7 覆盖真空 8：品牌清理 =====
  {
    id: 'TC-SY-027', module: 'SY', domain: 'platform', priority: 'P2', criticality: 'B',
    title: '全站品牌清理：无 FN CTRM / 南京菲纳 残留与正确海天恒创标识',
    req: ['REQ-11-09'], routes: ['/'],
    dataNeeds: ['全站页面文案清单', '登录页/页眉/页脚/报表与导出模板'],
    steps: [
      '逐一检查登录页、主框架页眉页脚、菜单、弹窗与报表导出文件',
      '检索前端静态文案与导出模板中的旧品牌关键字',
    ],
    assertions: [
      { expr: '全站页面与导出文件中不出现 FN CTRM、南京菲纳 等旧品牌残留，统一显示海天恒创 CTRM 标识', ref: S11, note: '11 组织权限 V1.0 / 品牌清理' },
      { expr: '文档中心 REQ-11-07 保留并按 contract_code / root_id 汇总（由 TC-SY-019 承接），不受品牌清理影响', ref: S11, note: '2026-12-30 用户裁决' },
    ],
    tags: ['核心用例', 'SY', '品牌清理', '覆盖补齐'],
  },
  // ===== SIT BUG-022：FTRM 裁剪后端路由直调拒绝 =====
  {
    id: 'TC-SY-028', module: 'SY', domain: 'platform', priority: 'P1', criticality: 'B',
    basis: '缺陷回归',
    title: 'BUG-022 一期裁剪 FTRM 后端接口 /priceApply /hedgeApply /commandTicket 直调拒绝',
    req: ['REQ-11-08'], routes: ['/priceApply', '/hedgeApply', '/commandTicket'],
    dataNeeds: ['已认证测试会话', '历史 FTRM 接口请求报文'],
    steps: [
      '以已登录会话直接调用 /priceApply、/hedgeApply、/commandTicket 与期现计划/指令/头寸相关后端路由',
      '核对路由返回码、菜单可见性与期现管理统一入口 /trade/*、/deal/*',
    ],
    assertions: [
      { expr: 'FTRM 非成交后端接口直调一律返回 404/403 或明确下线提示，不再产生任何业务数据写入', ref: S11, note: 'BUG-022 回归' },
      { expr: '期现入口统一收口为「期现申请单 /trade/*」与「期货成交记录 /deal/*」，FTRM 计划/指令/头寸菜单不可见', ref: 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§2.2 全局关键口径基线', note: '03 定稿入口收口' },
    ],
    tags: ['核心用例', 'SY', 'BUG-022', '高危回归'],
  },
  // ===== P0-7 覆盖真空 9 + BUG-051/052：委托确认单选单过滤与改量联动重算 =====
  {
    id: 'TC-DH-053', module: 'DH', domain: 'delivery', priority: 'P1', criticality: 'B',
    basis: '缺陷回归',
    title: 'BUG-051/052 提货确认单选单仅 70 已完成且改「本次确认数量」联动重算「确认总金额」',
    req: ['REQ-03-10', 'RG-04'], routes: ['/delivery/sale/apply'],
    dataNeeds: ['70 已完成提货订单', '50 待结算/40 待提货未结算提货订单'],
    steps: [
      '新建提货确认单打开选单弹窗，核对可勾选提货订单状态范围',
      '勾选 2 张 70 已完成提货订单生成确认单，修改「本次确认数量」并观察「确认总金额」',
    ],
    assertions: [
      { expr: '选单弹窗仅展示并允许勾选 70 已完成提货订单，50 待结算（结算量=0）及 40 待提货等未结算订单被过滤不可选', ref: S04, note: 'BUG-052 回归' },
      { expr: '修改「本次确认数量」后「确认总金额」按确认数量×单价即时联动重算，与提交保存后的确认单金额一致', ref: S04, note: 'BUG-051 回归' },
    ],
    tags: ['核心用例', 'DH', 'BUG-051', 'BUG-052', '高危回归'],
  },
  // ===== SIT BUG-072/073：市场价格模板合法性与选品类联动 =====
  {
    id: 'TC-MD-027', module: 'MD', domain: 'master', priority: 'P1', criticality: 'B',
    basis: '缺陷回归',
    title: 'BUG-072/073 市场价格导出/下载 .xlsx 标准 OOXML 文件头与选品类联动带出交易所编码/计量单位',
    req: ['REQ-10-11', 'RG-07'], routes: ['/setting/common/marketPrice'],
    dataNeeds: ['市场价格台账数据', '导出与下载模板文件'],
    steps: [
      '在市场价格页选择品类，观察自动带出的 exchange_code 与计量单位',
      '执行市场价格导出与下载模板，校验生成 .xlsx 文件头与可解析性',
    ],
    assertions: [
      { expr: '选品类后自动带出对应交易所编码 exchange_code 与计量单位，且与品类主数据一致', ref: S08, note: 'BUG-073 回归' },
      { expr: '导出与下载模板 .xlsx 文件头为标准 OOXML（PK\\x03\\x04，zip/xlsx 可正常打开解析），不得为 HTML 或伪造扩展名', ref: S08, note: 'BUG-072 回归' },
    ],
    tags: ['核心用例', 'MD', 'BUG-072', 'BUG-073', '高危回归'],
  },
];

let created = 0;
for (const c of cases) {
  const p = path.join(DIR, `${c.id}.yaml`);
  if (fs.existsSync(p)) { console.log(`SKIP exists: ${c.id}`); continue; }
  fs.writeFileSync(p, makeCase(c), 'utf8');
  created += 1;
}

// 顺带修复阶段 B/C 发现的元数据与断行引号瑕疵
function safePatch(id, from, to) {
  const p = path.join(DIR, `${id}.yaml`);
  if (!fs.existsSync(p)) return;
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  if (t.includes(from)) { fs.writeFileSync(p, t.split(from).join(to), 'utf8'); console.log(`PATCH ${id}`); }
}
safePatch('TC-CT-003', 'note: "监督 6 合法组合"', 'note: "监督 8 合法组合"');
safePatch('TC-DH-011', '- action: "作废该委托单，查 2 张提货单状态\n', '- action: "作废该委托单，查 2 张提货单状态"\n');

console.log(JSON.stringify({ created, total: cases.length }, null, 2));
