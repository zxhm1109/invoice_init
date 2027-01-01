// 2026-12-30 定稿对齐（L1 规则单元 / L2 接口契约 / 自动规则用例）：
// 口径真源：requirements/source/ 01~08（02/06 V1.1 同步 CR-009）、SOURCE-OF-TRUTH.md、总方案 V2.1 §2.2/§4.x
// 用法：node tools/align_unit_contract_20261230.mjs
import fs from 'node:fs';
import path from 'node:path';

const KB = process.cwd();
const PLAN = 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md';
const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"';
const sc = v => (v === null || v === undefined) ? '""' : typeof v === 'string' ? q(v) : typeof v === 'boolean' ? String(v) : Array.isArray(v) ? '[]' : typeof v === 'object' ? '{' + Object.entries(v).map(([kk, vv]) => `${kk}: ${sc(vv)}`).join(', ') + '}' : String(v);

function emitBlock(o, indent = 0) {
  const pad = ' '.repeat(indent);
  const lines = [];
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(`${pad}${k}: []`); continue; }
      lines.push(`${pad}${k}:`);
      for (const item of v) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const entries = Object.entries(item);
          lines.push(`${pad}- ${entries[0][0]}: ${sc(entries[0][1])}`);
          for (const [kk, vv] of entries.slice(1)) {
            if (Array.isArray(vv) && !vv.length) lines.push(`${pad}  ${kk}: []`);
            else if (typeof vv === 'string' || typeof vv === 'boolean' || typeof vv === 'number') lines.push(`${pad}  ${kk}: ${sc(vv)}`);
            else lines.push(`${pad}  ${kk}: ${sc(vv)}`);
          }
        } else {
          lines.push(`${pad}- ${sc(item)}`);
        }
      }
    } else if (v && typeof v === 'object') {
      lines.push(`${pad}${k}:`);
      lines.push(...emitBlock(v, indent + 2));
    } else {
      lines.push(`${pad}${k}: ${sc(v)}`);
    }
  }
  return lines;
}

function patch(rel, pairs) {
  const p = path.join(KB, rel);
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const orig = t;
  for (const [from, to] of pairs) {
    if (!t.includes(from)) {
      if (t.includes(to)) continue;
      throw new Error(`${rel}: 未找到待替换片段: ${from.slice(0, 80)}`);
    }
    t = t.replace(from, to);
  }
  if (t !== orig) fs.writeFileSync(p, t, 'utf8');
}

// A. 修订 6 份与 2026-12-30 定稿冲突的既有 L1/L2 用例
let patched = 0;

patch('cases/contract/API-ST-001.yaml', [
  ['title: 库存域五维唯一键与出入库永久有效契约', 'title: 库存域三轴防空转与同仓/跨仓库存变更单（含调拨）契约'],
  ['- action: 查询五维唯一键垛位库存', '- action: 以「仓库×库位×货物属性」三轴全同提交库存变更单（含调拨）'],
  ['- action: 库存变更（场景 1 跨库调拨）审核通过触发调出仓出库单',
   '- action: 同仓库存变更单审核通过，查询源出库单、目标入库单与状态\n- action: 跨仓库存变更单审核通过并分批调拨入库，查询在途与状态'],
  ["  expr: 五维查询返回 200，未用垛位 stack_no=''，无负库存行",
   '  expr: 三轴全同被唯一防空转不变量强拦截；无库位仓库 location_id=0（非 NULL），无 stack_no/enable_stack_coa 入口，无负库存行'],
  ['  expr: 库存变更（场景 1 跨库）审核通过仅生成 1 张调出仓出库单 -Q、调拨在途量 +Q，不生成调入仓入库单',
   '  expr: 同仓审核通过事务内生成 1 出 1 入直达 40 已完成、无在途；跨仓仅生成调出仓出库单进入 35 调拨中，支持 1:N 分批调拨入库、在途归 0 自动 40 已完成'],
  ['    note: 用户 2026-12-25 裁决，状态机沿用原调拨单', '    note: 05 定稿合二为一 / D-32 关闭 / 出入库不冲红'],
  ["updated: '2026-12-25'", "updated: '2026-12-30'"],
]); patched++;

patch('cases/contract/API-WL-001.yaml', [
  ['  expr: 合法关联返回 200/201，ref_biz_type 仅 1 提货订单 / 2 调拨单',
   '  expr: 合法关联返回 200/201，ref_biz_type 仅 1 提货订单 / 2 库存变更单（含调拨），调拨单独立入口已下线'],
  ["updated: '2026-12-24'", "updated: '2026-12-30'"],
]); patched++;

patch('cases/contract/API-FP-001.yaml', [
  ['title: 期现域成交两步与分配量契约', 'title: 期现域挂单方式、含税手数与成交一次性完结契约'],
  ['- action: 调用成交录入与成交提交接口\n- action: 调用成交分配接口，分配量=合同可点价量\n- action: 分配量=可点价量+0.000001 直传',
   '- action: 以 confirm_price_type=1/2 与条件必填 apply_price 调用期现申请单创建接口\n- action: 构造 apply_num/future_rate/tax_rate 边界组合读取 calc_lots\n- action: 调用一次性成交接口（无部分成交中间态）\n- action: 分别对「建单已关联单条合同订单且全量成交」与其余成交调用分配，分配量=可点价量+0.000001 直传'],
  ['- kind: http\n  expr: 成交录入/提交分步返回 200/201，提交后状态=成交待分配\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: 期现域契约',
   '- kind: http\n  expr: confirm_price_type 必填且仅 1 随盘 / 2 指定价；=2 时 apply_price 条件必填（点价/反点价/套保 >0、转月为价差允许为负），缺失或非法枚举返回 400\n  oracle:\n    kind: spec\n    ref: requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md#§2 期现申请单字段与 §3.1 状态流转\n    note: 03 定稿挂单方式'],
  ['- kind: body\n  expr: 分配总量≤min(本次成交量, 合同可点价量)，响应与落库一致\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: 分配量上限',
   '- kind: body\n  expr: calc_lots = HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0)，废除 *(1-tax_rate) 与前端漏除税率；request_lots 默认等于 calc_lots 且允许手工微调为正整数\n  oracle:\n    kind: spec\n    ref: requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md#§3.1 含税手数换算\n    note: 03 定稿公式纠偏'],
  ['- kind: body\n  expr: 超量 0.000001 返回 400/409 且定价申请中量不变\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: 负向边界',
   '- kind: body\n  expr: 成交一次性完结、无部分成交中间态；仅「建单已关联单条合同订单且全量成交」自动分配直达 30 已完成，其余落 20 成交待分配且禁作废；分配总量≤min(本次成交量, 合同可点价量)\n  oracle:\n    kind: spec\n    ref: requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md#§3.2 成交与分配\n    note: 03 定稿 / 超量 0.000001 返回 400/409 且定价申请中量不变'],
  ["updated: '2026-12-24'", "updated: '2026-12-30'"],
]); patched++;

patch('cases/contract/API-BL-001.yaml', [
  ['- action: 多应付合并付款提交不同付款主体', '- action: 多应付合并付款分别提交不同付款主体 / 不同币种 / 不同客户'],
  ['  expr: 合并付款主体/客户/币种不一致返回 400，不生成付款申请单\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: N:1 合并/负向',
   '  expr: 合并付款仅强校同主体+同币种，同客户限制已放开（不同客户可合并）；主体或币种不一致返回 400，不生成付款申请单\n  oracle:\n    kind: spec\n    ref: requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md#§3.2 合并付款\n    note: 06 V1.1 放开同客户 / N:1 合并负向'],
  ["updated: '2026-12-24'", "updated: '2026-12-30'"],
]); patched++;

patch('cases/contract/API-CT-001.yaml', [
  ['- action: 以 pricedNum/paymentRate 高风险 DTO 字段传值',
   '- action: 以 pricedNum/paymentRate 高风险 DTO 字段传值\n- action: 分别以 ST 非仓单与 WT 仓单提交含 fund_party_type/fund_customer_id 的请求体，并模拟 OA APPROVAL / ARCHIVE 双节点回调'],
  ['- kind: body\n  expr: pricedNum 表示已定价量、paymentRate 小数口径正确，不出现语义反转\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: 高危 DTO',
   '- kind: body\n  expr: pricedNum 表示已定价量、paymentRate 小数口径正确，不出现语义反转\n  oracle:\n    kind: spec\n    ref: reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§3.2 R1 接口契约 + 历史 Bug 与高危 DTO 专项\n    note: 高危 DTO\n- kind: body\n  expr: 非仓单 fund_party_type=1 且自动等于交易对手方；WT 仓单可选 fund_party_type=2 已建档期货交易所客商（按 exchange_code 过滤）；非法资金对象返回 400\n  oracle:\n    kind: spec\n    ref: requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md#§2.1 合同资金对象\n    note: 02 V1.1 CR-009 资金对象',
  ],
  ["updated: '2026-12-24'", "updated: '2026-12-30'"],
]); patched++;

patch('cases/unit/UT-DH-007.yaml', [
  ['title: loss_num 磅差量与 2‰ 边界（分母待裁决）', 'title: 结算量差/磅差（weight_bill_num 双分支）与 2‰ 边界（分母 D-38 待裁决）'],
  ["    ref: requirements/source/CTRM需求与GAP改造说明书_20261215.md#第三章 3.2 提货订单关键变量清单\n    note: loss_num",
   "    ref: requirements/source/海天CTRM一期_提货单数据结构与业务流程说明_20261225.md#§3.4 结算量差与磅差区分 / §5 待确认事项 1\n    note: 04 定稿 CR-007；两分支均不改合同量，loss_num 分母仍待裁决（D-38）"],
  ["updated: '2026-12-24'", "updated: '2026-12-30'"],
]); patched++;

// GEN-UT-016：基于 D-40 旧规则定义的自动生成口径核查，D-40 已按 05 定稿关闭
patch('cases/generated/GEN-UT-016.yaml', [
  ['status: executable', 'status: retired\nretired_reason: "空壳/旧口径核查：同仓移位与四类变更对象口径已按 05 定稿收口为库存变更单（含调拨）三轴坐标，stack_no 与 D-40 已关闭"\nretired_ref: "SOURCE-OF-TRUTH.md#2026-12-30 定稿口径裁决"'],
  ['updated: 2026-12-28', 'updated: 2026-12-30'],
]); patched++;

// B. 新增 2026-12-30 定稿权威 L1 规则单元与 L2 接口契约用例
const SPEC = k => ({ kind: 'spec', ref: `${PLAN}#${k}`, note: '2026-12-30 定稿对齐' });
const NEWS = [
  {
    id: 'UT-FP-001', title: 'calc_lots 含税手数换算等价类与 HALF_UP 边界',
    layer: 'unit', domain: 'fp', module: 'FP', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-02'], routes: [],
    source: { file: 'requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md', locator: '§3.1 含税手数换算', confidence: 'high' },
    preconditions: ['按 03 定稿公式与 RULES.yaml 登记口径核对，使用合成数据集'],
    data: { needs: ['apply_num/future_rate/tax_rate 黄金值组'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '取 apply_num=100、future_rate=10、tax_rate=0.13 计算 calc_lots 并与旧公式 *(1-tax_rate) 结果比对' },
      { action: '取 apply_num=5.65、future_rate=10、tax_rate=0.13 验证 0.5 手 HALF_UP 进位边界' },
      { action: '取 apply_num=56.5、future_rate=10、tax_rate=0.13 验证整除 5 手与 request_lots 手工微调正整数限制' },
      { action: '构造 future_rate=0 或品类税率系数缺失的组合，观察是否提示而非静默按 0/1 算错' },
    ],
    assertions: [
      { kind: 'field', expr: 'calc_lots = HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0)：100/(10*1.13)=8.8496→9 手，而非旧公式 100/(10*0.87)→11 手，且已除 (1+tax_rate) 未漏除', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md#§3.1 含税手数换算', note: '03 定稿 Bug 纠偏' } },
      { kind: 'field', expr: '5.65/(10*1.13)=0.5 按 HALF_UP 进位为 1 手；56.5/(10*1.13)=5.0 精确 5 手，request_lots 默认=calc_lots 且手工微调仅允许 >=1 整数', oracle: SPEC('§4.2 期现管理（REQ-02-01～06）') },
      { kind: 'field', expr: 'future_rate <=0 或 tax_rate 缺失时提示并阻断计算，不落 calc_lots=0 或静默按 1 计算', oracle: SPEC('§4.2 期现管理（REQ-02-01～06）') },
    ],
    exec: [], exec_note: '纯计算规则；接口路径与控件真源待开发提测后补齐，未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L1规则单元', 'CR-含税手数'],
  },
  {
    id: 'UT-ST-001', title: '库存变更单三轴坐标与同仓/跨仓分支判定规则',
    layer: 'unit', domain: 'inventory', module: 'ST', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-05-01', 'REQ-05-02'], routes: [],
    source: { file: 'requirements/source/海天CTRM一期_仓储与物流管理数据结构与业务流程说明_20261230.md', locator: '§3 库存变更单（含调拨）三轴坐标与分支', confidence: 'high' },
    preconditions: ['仓库/库位/货物属性主数据按 01/05 定稿就绪'],
    data: { needs: ['同仓不同库位/属性样本', '跨仓样本', '三轴全同样本'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '构造 (out_stock_id, out_location_id, out_bu_code) 与 (in_stock_id, in_location_id, in_bu_code) 三轴全同的输入' },
      { action: '构造仅 out_stock_id == in_stock_id、库位或货物属性不同的输入' },
      { action: '构造 out_stock_id != in_stock_id 的跨仓输入并分解为 40+35+25 三批入库' },
      { action: '对无库位仓库构造入库单据的 location_id 落值' },
    ],
    assertions: [
      { kind: 'field', expr: '唯一防空转不变量 (out_stock_id, out_location_id, out_bu_code) != (in_stock_id, in_location_id, in_bu_code) 强制拦截三轴全同，不允许生成库存变更单', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_仓储与物流管理数据结构与业务流程说明_20261230.md#§3 三轴防空转不变量', note: '05 定稿' } },
      { kind: 'field', expr: '同仓分支派生 1 张源出库单(-Q)+1 张目标入库单(+Q)直达 40 已完成、无 35 调拨中；仅库位不同派生 biz_scene=2 / stock_io_type=10，无需手选流转方式', oracle: SPEC('§4.5 仓储与库存（REQ-05-01～10）') },
      { kind: 'field', expr: '跨仓分支审核通过仅生成调出仓出库单(-Q)进入 35 调拨中，1:N 分批实入 40/35/25 时在途分别 60/25/0，累计实入达调出量后在途归 0 自动流转 40 已完成，超额入库被拦', oracle: SPEC('§4.5 库存变更状态机') },
      { kind: 'field', expr: '无库位仓库业务单据 location_id 固定为 0（非 NULL）；出入库单永久生效不冲红', oracle: SPEC('§2.2 全局关键口径基线') },
    ],
    exec: [], exec_note: '纯规则校验；接口路径与控件真源待开发提测后补齐，未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L1规则单元', '05定稿'],
  },
  {
    id: 'UT-BL-001', title: '银行流水 40 无需认领状态机与撤销回退规则',
    layer: 'unit', domain: 'finance', module: 'BL', type: '状态机', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-07-06'], routes: [],
    source: { file: 'requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md', locator: '§3.4 银行流水状态机（40 无需认领）', confidence: 'high' },
    preconditions: ['dbp_bank_flow 按 06 V1.1 含 flow_biz_type/exchange_code/status=40'],
    data: { needs: ['10 待认领纯调拨流水', '20 部分认领流水'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '对 claimed_amount=0 的 10 待认领交易所出入金调拨流水标记无需认领' },
      { action: '对 claimed_amount>0 的 20 部分认领交易所流水标记无需认领' },
      { action: '分别撤销两条 40 无需认领流水，核对回退状态、claimed_amount 与核销关联量' },
    ],
    assertions: [
      { kind: 'field', expr: 'status=40 无需认领仅由 10/20 状态的交易所出入金流水进入，用于结清纯调拨或部分认领余量；0 ≤ claimed_amount ≤ trade_amount 恒成立', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md#§3.4 银行流水状态机', note: '06 V1.1 CR-009' } },
      { kind: 'field', expr: '撤销无需认领按当前 claimed_amount 回退：=0 → 10 待认领，>0 → 20 部分认领；已认领金额与核销关联量均不变，不新增红冲记录', oracle: SPEC('§6 单据状态机与级联拦截') },
    ],
    exec: [], exec_note: '纯状态机规则；接口路径与控件真源待开发提测后补齐，未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L1规则单元', 'CR-009'],
  },
  {
    id: 'UT-CT-023', title: 'CR-009 合同资金对象条件必填与资金账户锚点映射',
    layer: 'unit', domain: 'contract', module: 'CT', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-01-01', 'REQ-06-01'], routes: [],
    source: { file: 'requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md', locator: '§2.1 合同资金对象与账户锚点', confidence: 'high' },
    preconditions: ['交易对手方客商、DCE/ZCE/SHFE/GFEX 期货交易所类型客商已建档启用'],
    data: { needs: ['ST/WT 合同样本', '交易对手方与交易所客商'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '对非仓单 bu_code=ST 合同计算资金对象默认值与 fund_customer_id' },
      { action: '对标准仓单 bu_code=WT 合同分别以 fund_party_type=1/2 计算资金对象并按 exchange_code 过滤' },
      { action: '核对合同下游合同账户、客户现金账户、账单、应付、付款申请与银行流水的 customer_id 来源' },
      { action: '核对提货单与进销项发票购/销方客商来源' },
    ],
    assertions: [
      { kind: 'field', expr: '非仓单合同 fund_party_type=1 锁定且 fund_customer_id 自动等于交易对手方；WT 仓单可选 1 交易对手方或 2 已建档「期货交易所」类型客商（按 exchange_code 匹配 DCE/ZCE/SHFE/GFEX）', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md#§2.1 资金对象', note: '02 V1.1 CR-009' } },
      { kind: 'field', expr: '合同账户、客户现金账户、账单、应付、付款申请、收付款流水 customer_id 一律继承 fund_customer_id；提货单与进销项发票购/销方始终锚定交易对手方，货票流与资金流解耦', oracle: SPEC('§2.2 全局关键口径基线') },
    ],
    exec: [], exec_note: '纯规则校验；接口路径与控件真源待开发提测后补齐，未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L1规则单元', 'CR-009'],
  },
  {
    id: 'API-CT-002', title: 'OA 双节点回调与 CR-009 资金对象接口契约',
    layer: 'api', domain: 'contract', module: 'CT', type: '契约', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-01-01', 'REQ-01-02'], routes: [],
    source: { file: PLAN, locator: '§4.1 合同管理（OA 双节点回调 / CR-009）', confidence: 'high' },
    preconditions: ['OA 总开关与场景开关均开启', '已备 requestId+APPROVAL / requestId+ARCHIVE 回调模拟桩'],
    data: { needs: ['待审批 TT', '交易所客商'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '正常启用 OA 态直调页面人工审核生效接口' },
      { action: '以同一 requestId+APPROVAL 重复回调 3 次，查询 TT、合同、合同账户与初始保证金账单' },
      { action: '以同一 requestId+ARCHIVE 重复回调 3 次，查询双签 PDF、归档编号与下游点价/提货单' },
    ],
    assertions: [
      { kind: 'http', expr: '正常启用 OA 态页面人工提前审核生效直调返回 403；仅容灾降级态可本地审核并打标「降级本地通过」', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_合同管理数据结构与业务流程说明_20261230.md#§3.1 OA 强管控', note: '02 V1.1' } },
      { kind: 'body', expr: '首次 APPROVAL 回调即令 TT=40 已完成、合同=生效中，生成正式合同、合同账户与初始保证金账单并放行下游点价/提货/付款；重复回调 3 次仅生效 1 次、无重复账单', oracle: SPEC('§4.1 合同管理（REQ-01-01～11）') },
      { kind: 'body', expr: 'ARCHIVE 回调仅补回双签 PDF 与归档编号，合同保持生效中、不重建账户与账单、不冲毁已发生业务；重复回调幂等', oracle: SPEC('§2.2 全局关键口径基线') },
    ],
    exec: [], exec_note: '接口路径与回调入参待开发提测与 OA 规格补采后填入；未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L2接口契约', 'CR-009'],
  },
  {
    id: 'API-BL-002', title: '交易所出入金流水 1:N 认领与 40 无需认领接口契约',
    layer: 'api', domain: 'finance', module: 'BL', type: '契约', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-07-05', 'REQ-07-06'], routes: [],
    source: { file: PLAN, locator: '§4.6 账单与资金财务（CR-009 交易所出入金）', confidence: 'high' },
    preconditions: ['交易所客商与仓单采销账单已备', 'CBS8 同步/模板导入测试通道可用'],
    data: { needs: ['flow_biz_type=2/3 流水', '仓单采销账单 ×4'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '分别以 flow_biz_type=2 收款方向、=3 付款方向及缺 exchange_code 调用流水创建/导入接口' },
      { action: '将入金付款流水按同主体+同币种+同客商 1:N 拆分认领至 2 张仓单采购账单（含 1 张未发起 10 待支付应付单）' },
      { action: '以普通客商货款付款流水（flow_biz_type=1）直调拆分认领接口' },
      { action: '对 10/20 状态流水标记 40 无需认领，再撤销无需认领' },
    ],
    assertions: [
      { kind: 'http', expr: 'flow_biz_type=2 须付款方向、=3 须收款方向，且 2/3 必填 exchange_code（DCE/ZCE/SHFE/GFEX）并绑定交易所客商；方向或编码非法返回 400', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md#§2.4 银行收付款流水字段', note: '06 V1.1 CR-009' } },
      { kind: 'body', expr: '交易所入金付款流水按三同 1:N 直认仓单采购账单并随账单核销自动完结未发起的 10 待支付应付单；出金收款流水按三同 1:N 核销仓单销售账单；逆流程直接扣减 dbp_bank_order_verify.verify_amount、不加红冲记录', oracle: SPEC('§2.2 全局关键口径基线') },
      { kind: 'body', expr: 'flow_biz_type=1 普通客商货款付款流水直调拆分认领返回 403/400，仍须应付单→付款申请单，防绕过 OA 审批', oracle: SPEC('§4.6 账单与资金财务（REQ-06-01～05 + REQ-07-01～08）') },
      { kind: 'body', expr: '10/20 标记 40 无需认领返回 200；撤销时 claimed_amount=0 回退 10、>0 回退 20，已认领金额与核销关联量不变', oracle: SPEC('§6 单据状态机与级联拦截') },
    ],
    exec: [], exec_note: '接口路径与入参待开发提测与 8 域规格补采后填入；未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L2接口契约', 'CR-009'],
  },
  {
    id: 'API-ST-002', title: '库存变更单（含调拨）同仓/跨仓 1:N 与三轴防空转接口契约',
    layer: 'api', domain: 'inventory', module: 'ST', type: '契约', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-05-01', 'REQ-05-03'], routes: [],
    source: { file: PLAN, locator: '§4.5 仓储与库存（库存变更单含调拨）', confidence: 'high' },
    preconditions: ['仓库/库位/货物属性主数据已备', '独立调拨单与库存变更单旧入口已下线'],
    data: { needs: ['同仓变更单', '跨仓变更单 ×2'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '直调旧调拨单/库存变更单拆分入口与通用质检单关联入口' },
      { action: '以三轴全同坐标提交库存变更单' },
      { action: '同仓变更单审核通过，查询源出库单与目标入库单' },
      { action: '跨仓变更单审核通过并调用 3 次调拨入库接口（40+35+25），查询状态与在途；第 4 次超额入库直调' },
    ],
    assertions: [
      { kind: 'http', expr: '旧调拨单独立入口、通用质检单关联/透传/拦截入口返回 404/410；BG+YYYYMMDD+4位 单号与唯一库存变更单入口生效', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_仓储与物流管理数据结构与业务流程说明_20261230.md#§3 合二为一', note: '05 定稿 / CR-006 暂缓' } },
      { kind: 'body', expr: '三轴全同返回 400/409 且不落库；同仓审核通过事务内生成 1 出 1 入并直达 40 已完成、无 35 调拨中与在途', oracle: SPEC('§4.5 仓储与库存（REQ-05-01～10）') },
      { kind: 'body', expr: '跨仓审核通过仅生成调出仓出库单进入 35 调拨中；1:N 分批入库在途按 60/25/0 递减、末批归 0 自动流转 40 已完成；累计达量后超额入库返回 400/409', oracle: SPEC('§4.5 库存变更状态机') },
    ],
    exec: [], exec_note: '接口路径与入参待开发提测与 8 域规格补采后填入；未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L2接口契约', '05定稿'],
  },
  {
    id: 'API-FP-002', title: '期现申请单含税手数、一次性成交与独立期货台账接口契约',
    layer: 'api', domain: 'fp', module: 'FP', type: '契约', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-01', 'REQ-02-03'], routes: [],
    source: { file: PLAN, locator: '§4.2 期现管理（03 定稿）', confidence: 'high' },
    preconditions: ['合约乘数与品类税率系数已配置', '期现申请单/期货成交台账测试通道可用'],
    data: { needs: ['期现申请单样本 ×2', '独立期货成交记录'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 执行前快照/逆序清理' },
    steps: [
      { action: '以 confirm_price_type=2 但缺 apply_price 直调期现申请单创建接口，再以合法指定价创建' },
      { action: '读取响应 calc_lots 并与 HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0) 比对' },
      { action: '提交一次性成交（0 < deal_num <= apply_num），分别查询自动分配与 20 成交待分配两类结果' },
      { action: '在期现申请单待成交/成交待分配/已完成各状态下直调独立期货成交台账新增/作废接口' },
    ],
    assertions: [
      { kind: 'http', expr: 'confirm_price_type 必填且仅 1/2；=2 缺 apply_price 或 apply_price<=0（非转月）返回 400；旧 /contractPriceOrder、/priceApply、/hedgeApply 与 FTRM 直调返回 404/410', oracle: SPEC('§4.2 期现管理（REQ-02-01～06）') },
      { kind: 'body', expr: 'calc_lots 严格等于 HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0)，request_lots 默认=calc_lots 且允许微调正整数；旧 *(1-tax_rate) 或漏除税率结果不出现', oracle: { kind: 'spec', ref: 'requirements/source/海天CTRM一期_期现管理数据结构与业务流程说明_20261230.md#§3.1 含税手数换算', note: '03 定稿' } },
      { kind: 'body', expr: '成交一次性完结无部分成交中间态，未成交余量自动释放；仅建单已关联单条合同订单且全量成交自动分配直达 30 已完成，其余落 20 成交待分配且禁作废、分配生成定价 TT 并经 OA APPROVAL 回写定价量', oracle: SPEC('§4.2 期现管理（REQ-02-01～06）') },
      { kind: 'body', expr: 'dbt_future_deal 独立期货成交台账新增/编辑/逻辑作废/查询导出不受期现申请单状态拦截，不产生关联校验', oracle: SPEC('§2.2 全局关键口径基线') },
    ],
    exec: [], exec_note: '接口路径与入参待开发提测与 8 域规格补采后填入；未填 exec 前不可执行。',
    pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['V2.1补强', 'L2接口契约', '03定稿'],
  },
];

let created = 0, repaired = 0;
for (const c of NEWS) {
  const dir = c.layer === 'unit' ? 'cases/unit' : 'cases/contract';
  const p = path.join(KB, dir, `${c.id}.yaml`);
  if (fs.existsSync(p)) {
    if (!fs.readFileSync(p, 'utf8').includes('oracle: {}')) continue;
    fs.writeFileSync(p, emitBlock(c).join('\n') + '\n', 'utf8');
    repaired++;
    continue;
  }
  fs.writeFileSync(p, emitBlock(c).join('\n') + '\n', 'utf8');
  created++;
}

console.log(JSON.stringify({ 修订旧口径: patched, 新增L1L2用例: created, 修复嵌套字段: repaired }, null, 2));
