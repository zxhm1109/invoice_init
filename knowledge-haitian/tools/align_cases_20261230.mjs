// 2026-12-30 定稿对齐：空壳占位退役 + 合同双审批旧口径重写 + 新增定稿/CR-009 权威用例
// 口径真源：requirements/source/ 01~08（02/06 V1.1 同步 CR-009）、SOURCE-OF-TRUTH.md、总方案 V2.1 §2.2/§4.x
import fs from 'node:fs';
import path from 'node:path';

const KB = process.cwd();
const FORMAL = path.join(KB, 'cases/formal');
const REVIEW_REF = 'reports/评审输入/海天恒创CTRM一期_核心用例集评审报告_20261230.md P0-1';
const PLAN = 'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md';

function retireReason(text, id) {
  if (/质检单|垛位品类开关/.test(text)) return '空壳占位：通用质检单（CR-006）按 05 定稿一期暂不做；垛位品类开关与 enable_stack_coa 按 01 定稿彻底取消（P0-1 / P0-3 / P0-4）';
  if (/D-32|调拨入库量约束|调拨单\\/.test(text)) return '空壳占位：调拨与库存变更合二为一、跨仓 1:N 分批入库，D-32 按 05 定稿关闭（P0-1 / P1-1）';
  if (/D-40|四类变更对象/.test(text)) return '空壳占位：同仓移位走库存变更单一步直达、纯数量调整走盘点单，D-40 按 05 定稿关闭（P0-1）';
  if (/模板 GAP|D-35|D-36/.test(text)) return '空壳占位：一期不做电子合同 PDF 在线生成与模板 CRUD，D-02/D-35/D-36 按 02 定稿关闭（P0-1 / P1-1）';
  if (/版本差异|真源编号|已定案|已关闭|表述作废/.test(text)) return '空壳占位：断言/步骤为修订日志或版本差异说明，不可判定（P0-1）';
  return '空壳占位：断言/步骤为修订日志或已关闭说明，不可判定，场景已由 V2.1 正式用例与 2026-12-30 新增定稿用例覆盖（P0-1）';
}

// A. 退役 138 条空壳占位（保留追溯，不物理删除；清除 oracle 中的草案标注）
let retired = 0, already = 0;
for (const f of fs.readdirSync(FORMAL).filter(x => x.endsWith('.yaml'))) {
  const p = path.join(FORMAL, f);
  let t = fs.readFileSync(p, 'utf8');
  if (!t.includes('场景覆盖差异扫描补充草案')) continue;
  if (/^status:[ ]*retired/m.test(t)) { already++; } else {
    const reason = retireReason(t, f);
    if (/^status:[ ]*.*$/m.test(t)) t = t.replace(/^status:[ ]*.*$/m, 'status: retired');
    else t = t.replace(/^(id: .*)$/m, '$1\nstatus: retired');
    if (!/^retired_reason:/m.test(t)) {
      t = t.replace(/^(owner:|updated:|pending:)/m, `retired_reason: "${reason}"\nretired_ref: "${REVIEW_REF}"\n$1`);
    }
    t = t.replace(/场景覆盖差异扫描补充草案/g, '已退役占位（P0-1）');
    t = t.replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"');
    fs.writeFileSync(p, t, 'utf8');
    retired++;
  }
}

// B. 合同 30 条 OA 双审批旧口径重写（02 V1.1：首次 APPROVAL 即生效、ARCHIVE 补归档）
const OA_REWRITES = [
  [/完成 OA 与页面双审批/g, '经 OA 首次 APPROVAL 回调生效后'],
  [/完成双审批/g, '经 OA 首次 APPROVAL 回调生效后'],
  [/并完成双审批/g, '并经 OA 首次 APPROVAL 回调生效后'],
  [/双审批进行中/g, 'OA 首次 APPROVAL 回调进行中'],
  [/双审批未全部通过前/g, 'OA 首次 APPROVAL 回调到达前'],
  [/双审批通过后/g, 'OA 首次 APPROVAL 回调生效后'],
  [/双审批通过/g, 'OA 首次 APPROVAL 回调生效'],
];
let ctRewritten = 0;
for (const f of fs.readdirSync(FORMAL).filter(x => /^TC-CT-\d{3}\.yaml$/.test(x))) {
  const p = path.join(FORMAL, f);
  let t = fs.readFileSync(p, 'utf8');
  const orig = t;
  for (const [re, to] of OA_REWRITES) t = t.replace(re, to);
  t = t.replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"');
  if (t !== orig) { fs.writeFileSync(p, t, 'utf8'); ctRewritten++; }
}

// B2. 5 条审批链路核心用例按 02 V1.1 精确重写
function replaceBlock(p, fn) {
  const t = fs.readFileSync(p, 'utf8');
  const out = fn(t);
  fs.writeFileSync(p, out, 'utf8');
}
replaceBlock(path.join(FORMAL, 'TC-CT-019.yaml'), t => t
  .replace('title: "双审批顺序·OA 先/页面先均通过才生效"', 'title: "OA 双节点回调·首次 APPROVAL 即生效、ARCHIVE 补归档、页面禁止提前审核"')
  .replace('"3 条已提交待审批 TT（订单 1、2、3），各自合同均为待生效"', '"3 条已提交待审批 TT（订单 1、2、3），各自合同均为待生效；OA 总开关与场景开关均开启"')
  .replace('"待审批 TT ×3"', '"待审批 TT ×3；OA 回调模拟桩（APPROVAL / ARCHIVE）"')
  .replace(/  - action: "【控件真源未匹配，待补真实控件】对订单 1 先模拟 OA 审批通过回调，再进入页面审批列表点击「审批通过」，查询合同状态"[\s\S]*?  - action: "【控件真源未匹配，待补真实控件】订单 3 仅完成 OA 审批通过、不操作页面审批，查询 TT 与合同状态"\n    ui: \{route: .*?\}/
    , `  - action: "对订单 1 模拟 OA 首次 APPROVAL 回调（requestId+APPROVAL 幂等键），查询 TT、合同状态与初始保证金账单"
    ui: {route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true}
  - action: "对订单 1 用印双签完成后模拟 ARCHIVE 二次回调（requestId+ARCHIVE），查询双签 PDF、归档编号与合同状态"
    ui: {route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true}
  - action: "订单 2 在 OA 已开启态尝试页面人工提前审核生效，并模拟 APPROVAL 回调重复到达 3 次，查询 TT 与合同状态"
    ui: {route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true}
  - action: "订单 3 仅完成 APPROVAL 回调、不触发 ARCHIVE，尝试进入下游点价与提货单，查询合同与下游单据状态"
    ui: {route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true}`)
  .replace(/  - kind: ui\n    expr: "订单 1 与订单 2 两种先后顺序完成双审批后，合同状态均变为生效中、TT 状态均为审批完成"[\s\S]*?  - kind: ui\n    expr: "页面审批通过但 OA 未通过时合同不得提前生效"\n    oracle: \{.*?\}/,
    `  - kind: ui
    expr: "订单 1 首次 APPROVAL 回调即令 TT 状态=40 已完成、合同状态=生效中，并生成合同账户与初始保证金账单，无需页面二次审批"
    oracle: {kind: spec, ref: "${PLAN}#§4.1 合同管理（REQ-01-01～11）", note: "REQ-01-02 / 02 定稿 §3.1"}
  - kind: ui
    expr: "订单 1 ARCHIVE 回调仅补回双签 PDF 与归档编号，合同状态保持生效中、不重建合同账户与保证金账单、不冲毁已发生业务"
    oracle: {kind: spec, ref: "${PLAN}#§4.1 合同管理（REQ-01-01～11）", note: "REQ-01-02 / 02 定稿 §4.1"}
  - kind: ui
    expr: "订单 2 正常启用 OA 态页面人工提前审核生效入口禁用（接口直调被拦），APPROVAL 重复回调 3 次仅生效 1 次、无重复账单"
    oracle: {kind: spec, ref: "${PLAN}#§2.2 全局关键口径基线", note: "02 定稿 OA 强管控"}
  - kind: ui
    expr: "订单 3 仅 APPROVAL 回调即放行下游点价与提货单，不等待 ARCHIVE 归档"
    oracle: {kind: spec, ref: "${PLAN}#§4.1 合同管理（REQ-01-01～11）", note: "02 定稿首次回调即生效"}`)
  .replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"'));

replaceBlock(path.join(FORMAL, 'TC-CT-020.yaml'), t => t
  .replace('title: "双审批通过·合同生效中与初始保证金账单"', 'title: "OA 首次 APPROVAL 回调·合同生效中与初始保证金账单"')
  .replace('"提交 TT 并完成 OA 与页面两路审批通过，进入合同详情查询合同状态｜入口=/contract/sale/list｜按钮=「保存草稿」/「提交」"', '"提交 TT 并模拟 OA 首次 APPROVAL 回调，进入合同详情与合同账单页签查询合同状态、合同账户与初始保证金账单｜入口=/contract/sale/list｜按钮=「保存草稿」/「提交」"')
  .replace('"两路审批均通过后合同状态=生效中，并生成合同账户"', '"OA 首次 APPROVAL 回调后合同状态=生效中、TT 状态=40 已完成，并生成合同账户（无需页面二次审批）"')
  .replace('"OA 首次 APPROVAL 回调生效前不生成初始保证金账单"', '"OA 首次 APPROVAL 回调到达前合同保持待生效、不生成初始保证金账单"')
  .replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"'));

replaceBlock(path.join(FORMAL, 'TC-CT-021.yaml'), t => t
  .replace('"已提交普通 TT A（待审批、合同待生效）、普通 TT B 各 1 条"', '"已提交普通 TT A（待审批、合同待生效）、降级态待审批普通 TT B 各 1 条"')
  .replace('"【控件真源未匹配，待补真实控件】对普通 TT B 在页面审批列表点击「审批不通过」，查询 TT 与合同状态"', '"【控件真源未匹配，待补真实控件】OA 降级态下对普通 TT B 在页面审批列表点击「审批不通过」，查询 TT 与合同状态"')
  .replace('"页面审批不通过后普通 TT B 同样作废、合同 B 一并作废，与 OA 驳回结果一致"', '"仅降级态页面审批不通过后普通 TT B 作废、合同 B 一并作废；正常启用 OA 态页面无此入口"')
  .replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"'));

replaceBlock(path.join(FORMAL, 'TC-CT-023.yaml'), t => t
  .replace('"OA 关闭下提交不推送 OA、不产生 OA 审批编号，TT 保持待审批等待页面审批"', '"OA 容灾降级态（总开关或场景开关关闭）提交不推送 OA、不产生 OA 审批编号，仅等待本地页面审核"')
  .replace('"页面审批通过前合同保持待生效、不生效"', '"本地页面审核通过前合同保持待生效、不生效；正常启用 OA 态该页面入口禁用"')
  .replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"'));

replaceBlock(path.join(FORMAL, 'TC-CT-024.yaml'), t => t
  .replace('"【控件真源未匹配，待补真实控件】进入页面审批列表对该 TT 点击「审批通过」"', '"【控件真源未匹配，待补真实控件】仅 OA 容灾降级态进入页面审批列表对该 TT 点击「审批通过」"')
  .replace('"页面审批通过后合同状态=生效中、TT 状态=审批完成"', '"降级态本地审核通过后合同状态=生效中、TT 状态=40 已完成，并生成合同账户与初始保证金账单"')
  .replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"'));

// C. 新增 2026-12-30 定稿与 CR-009 权威用例
function q(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"';
}
function bool(b) { return b ? 'true' : 'false'; }
function val(v) {
  if (v === null || v === undefined) return '""';
  if (typeof v === 'string') return q(v);
  if (typeof v === 'boolean') return bool(v);
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return `[${v.map(val).join(', ')}]`;
  if (typeof v === 'object') return `{${Object.entries(v).map(([kk, vv]) => `${kk}: ${val(vv)}`).join(', ')}}`;
  return String(v);
}
function inlineObj(o) {
  return `{${Object.entries(o).map(([kk, vv]) => `${kk}: ${val(vv)}`).join(', ')}}`;
}
function toYaml(c) {
  const lines = [];
  for (const [k, v] of Object.entries(c)) {
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(`${k}: []`); continue; }
      if (v.every(x => typeof x !== 'object' || x === null)) {
        lines.push(`${k}: [${v.map(val).join(', ')}]`);
      } else {
        lines.push(`${k}:`);
        for (const item of v) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const entries = Object.entries(item);
            lines.push(`  - ${entries[0][0]}: ${val(entries[0][1])}`);
            for (const [kk, vv] of entries.slice(1)) {
              const s = vv && typeof vv === 'object' && !Array.isArray(vv) ? inlineObj(vv) : val(vv);
              lines.push(`    ${kk}: ${s}`);
            }
          } else lines.push(`  - ${val(item)}`);
        }
      }
    } else if (v && typeof v === 'object') {
      lines.push(`${k}: ${inlineObj(v)}`);
    } else {
      lines.push(`${k}: ${val(v)}`);
    }
  }
  return lines.join('\n') + '\n';
}

const NEW_CASES = [
  // ---- 合同 02 V1.1 / CR-009 ----
  {
    id: 'TC-CT-095', title: 'CR-009 合同资金对象必填与条件校验（非仓单锁交易对手方、仓单可选交易所）',
    layer: 'ui', domain: 'contract', module: 'CT', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-01-01', 'REQ-01-02'], routes: ['/contract/sale/list'],
    source: { file: PLAN, locator: '§4.1 合同管理（CR-009 资金对象）', confidence: 'high' },
    preconditions: ['已建档期货交易所客商（DCE/ZCE/SHFE/GFEX）与内贸完税现货商品', '具备合同创建权限'],
    data: { needs: ['交易对手方客商', '期货交易所类型客商', 'ST 与 WT 商品'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建非仓单（bu_code=ST）采购 TT，观察「资金对象」字段默认值与可编辑性并保存草稿', ui: { route: '/contract/sale/list', buttons: ['合同创建', '保存草稿'], fields: ['资金对象', '货物属性'], unresolved: true } },
      { action: '新建标准仓单（bu_code=WT）采购 TT，将资金对象选为已建档期货交易所客商并提交，经 OA 首次 APPROVAL 回调生效', ui: { route: '/contract/sale/list', buttons: ['合同创建', '提交'], fields: ['资金对象', '交易所编码'], unresolved: true } },
      { action: '对非仓单 TT 尝试将资金对象改为交易所、对仓单 TT 尝试选择未建档交易所，观察拦截提示', ui: { route: '/contract/sale/list', buttons: ['提交'], fields: ['资金对象'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '非仓单合同 fund_party_type=1 且锁定不可改，fund_customer_id 自动等于交易对手方', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '02 V1.1 CR-009' } },
      { kind: 'ui', expr: '仓单 WT 合同可选择 fund_party_type=2 交易所，fund_customer_id 等于该交易所客商且按 exchange_code 过滤', oracle: { kind: 'spec', ref: `${PLAN}#§4.1 合同管理（REQ-01-01～11）`, note: '02 V1.1 CR-009' } },
      { kind: 'ui', expr: '非仓单选交易所、仓单选未建档或非对应交易所客商均被拦截，不生成合同', oracle: { kind: 'spec', ref: `${PLAN}#§4.1 合同管理（REQ-01-01～11）`, note: '负向边界' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'CT', 'CR-009'],
  },
  {
    id: 'TC-CT-096', title: 'CR-009 仓单 WT 经仓（货转/过户）与不经仓（背靠背）双模式',
    layer: 'ui', domain: 'contract', module: 'CT', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-01-01', 'REQ-03-01'], routes: ['/contract/sale/list', '/delivery/sale/apply'],
    source: { file: PLAN, locator: '§4.1 合同管理（CR-009 仓单执行模式）', confidence: 'high' },
    preconditions: ['标准仓单 WT 商品与上交/大商所编码已备', '对应交易对手方客商已启用'],
    data: { needs: ['WT 仓单合同 ×2', '上游采购合同'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建 WT 仓单合同 A，选择经仓执行与提货方式=3 仓库货转（或 4 仓单过户），提交并经 OA APPROVAL 生效', ui: { route: '/contract/sale/list', buttons: ['合同创建', '提交'], fields: ['是否经仓执行', '提货方式'], unresolved: true } },
      { action: '新建 WT 仓单合同 B，选择不经仓执行，提交并经 OA APPROVAL 生效后进入下游提货单', ui: { route: '/contract/sale/list', buttons: ['合同创建', '提交'], fields: ['是否经仓执行'], unresolved: true } },
      { action: '在合同 A、B 详情与下游提货单查询客户字段与资金对象继承值', ui: { route: '/delivery/sale/apply', buttons: [], fields: ['客户'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: 'WT 合同允许 is_through_warehouse=1（货转/仓单过户）与 0（背靠背）两种模式，仅转口贸易锁 0', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '02 V1.1 CR-009' } },
      { kind: 'ui', expr: '经仓仓单提货生成出入库与仓单过户记录；不经仓仓单按背靠背匹配、不生成出入库与在库', oracle: { kind: 'spec', ref: `${PLAN}#§4.3 提货管理（REQ-03-01～10）`, note: '02 V1.1 CR-009' } },
      { kind: 'ui', expr: '两类提货单客户字段均锚定合同交易对手方，不随资金对象切至交易所', oracle: { kind: 'spec', ref: `${PLAN}#§4.1 合同管理（REQ-01-01～11）`, note: 'CR-009 货票流/资金流解耦' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'CT', 'CR-009'],
  },
  {
    id: 'TC-CT-097', title: 'OA ARCHIVE 二次回调补双签 PDF 与归档编号且不冲毁已发生业务',
    layer: 'ui', domain: 'contract', module: 'CT', type: '功能', priority: 'P0', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-01-02'], routes: ['/contract/sale/list'],
    source: { file: PLAN, locator: '§4.1 合同管理（OA 双节点回调）', confidence: 'high' },
    preconditions: ['已由 APPROVAL 回调生效的合同与已发生的点价/提货业务', 'OA 用印双签模拟桩'],
    data: { needs: ['生效合同', '已发生下游单据'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '对已生效并已发生点价/提货的合同模拟 OA 用印双签完成后的 ARCHIVE 二次回调（带双签 PDF 与归档编号）', ui: { route: '/contract/sale/list', buttons: [], fields: ['归档编号'], unresolved: true } },
      { action: '在合同详情、TT 详情与合同账单页签查询归档附件、归档编号、合同状态与下游单据', ui: { route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true } },
      { action: '重复发送同一 requestId+ARCHIVE 回调 3 次，查询附件与归档编号条数', ui: { route: '/contract/sale/list', buttons: [], fields: ['操作'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: 'ARCHIVE 回调补回双签 PDF 与归档编号并挂接 TT/合同，合同状态保持生效中', oracle: { kind: 'spec', ref: `${PLAN}#§4.1 合同管理（REQ-01-01～11）`, note: '02 定稿 §4.1' } },
      { kind: 'ui', expr: '已发生的点价、提货、账单与流水零变更，不重复生成合同账户与初始保证金账单', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '不冲毁已发生业务' } },
      { kind: 'ui', expr: '同 requestId+ARCHIVE 重复回调 3 次仅 1 份双签附件、归档编号不重复覆盖', oracle: { kind: 'spec', ref: `${PLAN}#§4.1 合同管理（REQ-01-01～11）`, note: '幂等' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'CT', 'OA双节点'],
  },
  // ---- 期现 03 V1.0 ----
  {
    id: 'TC-FP-026', title: '期现申请单挂单方式与申请价/价差必填校验',
    layer: 'ui', domain: 'fp', module: 'FP', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-01'], routes: ['/trade/apply'],
    source: { file: PLAN, locator: '§4.2 期现管理（REQ-02-01～06）', confidence: 'high' },
    preconditions: ['已生效可点价合同', '具备期现申请权限'],
    data: { needs: ['可点价合同', '期货合约'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建期现申请单，选择挂单方式=2 指定价且不填申请价格，观察校验并保存', ui: { route: '/trade/apply', buttons: ['保存', '提交'], fields: ['挂单方式', '申请价格'], unresolved: true } },
      { action: '补填申请价格与申请价差后提交，查询申请单状态与字段落库值', ui: { route: '/trade/apply', buttons: ['提交'], fields: ['申请价格', '申请价差'], unresolved: true } },
      { action: '另建申请单选择挂单方式=1 随盘，不填申请价格直接提交', ui: { route: '/trade/apply', buttons: ['提交'], fields: ['挂单方式'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: 'confirm_price_type 必填且仅允许 1 随盘 / 2 指定价，其他枚举界面与接口直调均被拦', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '03 定稿' } },
      { kind: 'ui', expr: '挂单方式=2 指定价时 apply_price 必填且 >0，缺失或 <=0 被拦；申请价差可填', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '03 定稿条件必填' } },
      { kind: 'ui', expr: '挂单方式=1 随盘时不要求 apply_price，提交后生成待成交申请单', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '正向' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'FP', '03定稿'],
  },
  {
    id: 'TC-FP-027', title: '期现含税手数换算 calc_lots 与旧税率公式反例',
    layer: 'ui', domain: 'fp', module: 'FP', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-01'], routes: ['/trade/apply'],
    source: { file: PLAN, locator: '§4.2 期现管理（含税手数换算）', confidence: 'high' },
    preconditions: ['品类已维护税率与期货合约乘数（必填）', '可点价合同'],
    data: { needs: ['税率系数', '合约乘数', '申请数量'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '在期现申请单输入 apply_num 与品类税率、合约乘数，观察系统换算的参考手数', ui: { route: '/trade/apply', buttons: ['保存'], fields: ['申请数量', '参考手数'], unresolved: true } },
      { action: '构造恰好 0.5 手进位边界值重新输入并观察手数取整结果', ui: { route: '/trade/apply', buttons: ['保存'], fields: ['申请数量', '参考手数'], unresolved: true } },
      { action: '手工微调整数手数并提交，查询申请单手数与对应吨数', ui: { route: '/trade/apply', buttons: ['提交'], fields: ['手数'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '参考手数 = HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0)，0.5 手按四舍五入进位', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '03 定稿含税手数' } },
      { kind: 'ui', expr: '结果不等于旧公式 apply_num/(future_rate*(1-tax_rate))，且未漏除 (1+tax_rate)', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '反例校核' } },
      { kind: 'ui', expr: '品类税率系数或合约乘数缺失时提示而非静默按 0/1 算错', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '异常系数' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'FP', '03定稿'],
  },
  {
    id: 'TC-FP-028', title: '期现一次性成交与自动分配直达 30 / 手动分配 20 禁作废',
    layer: 'ui', domain: 'fp', module: 'FP', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-02', 'REQ-02-04'], routes: ['/trade/apply', '/deal/list'],
    source: { file: PLAN, locator: '§4.2 期现管理（成交与分配）', confidence: 'high' },
    preconditions: ['申请单 A 已关联单条合同订单', '申请单 B 无合同发起', 'OA APPROVAL 模拟桩'],
    data: { needs: ['期现申请单 ×2', '合同订单'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '对申请单 A 录入成交方式/价格/成交量并一次性提交成交，查询申请单状态与自动分配记录', ui: { route: '/trade/apply', buttons: ['成交录入', '成交提交'], fields: ['成交量'], unresolved: true } },
      { action: '对申请单 B 录入成交并提交，尝试作废落 20 成交待分配的申请单', ui: { route: '/trade/apply', buttons: ['成交提交', '作废'], fields: [], unresolved: true } },
      { action: '对申请单 B 手动分配至合同订单，超出本次成交量或合同可点价量时观察拦截', ui: { route: '/trade/apply', buttons: ['分配'], fields: ['分配量'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '成交一次性完结、无「部分成交」中间态；A 满足「已关联单条合同订单且全量成交」自动分配直达 30 已完成', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '03 定稿' } },
      { kind: 'ui', expr: 'B 落 20 成交待分配且禁作废；分配量≤本次成交量且≤合同可点价量，超限/未选合同/分配量 0 被拦', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '03 定稿' } },
      { kind: 'ui', expr: '分配后生成定价 TT，OA 首次 APPROVAL 回调即回写合同定价量；期现侧不生成保证金账单', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '02/03 定稿' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'FP', '03定稿'],
  },
  {
    id: 'TC-FP-029', title: '独立期货成交台账 dbt_future_deal 不与期现申请单关联及状态拦截',
    layer: 'ui', domain: 'fp', module: 'FP', type: '功能', priority: 'P2', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-02-05'], routes: ['/deal/list'],
    source: { file: PLAN, locator: '§4.2 期现管理（独立期货成交台账）', confidence: 'high' },
    preconditions: ['存在待成交、成交待分配、已完成三种状态期现申请单'],
    data: { needs: ['期货成交记录'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '在期货成交记录页手工新增 1 条成交记录并 Excel 导入 1 批记录', ui: { route: '/deal/list', buttons: ['新增', '导入'], fields: [], unresolved: true } },
      { action: '对上述成交记录执行编辑与逻辑作废，并在各状态期现申请单下查询关联与拦截情况', ui: { route: '/deal/list', buttons: ['编辑', '作废'], fields: [], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '期货成交记录可独立新增/导入/编辑/逻辑作废/查询导出，无需先解除与期现申请单的关联', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '03 定稿独立台账' } },
      { kind: 'ui', expr: '对期现申请单待成交/成交待分配/已完成任一状态，期货成交台账均不产生关联校验或状态拦截', oracle: { kind: 'spec', ref: `${PLAN}#§4.2 期现管理（REQ-02-01～06）`, note: '不联动' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'FP', '03定稿'],
  },
  // ---- 仓储 05 V1.0 ----
  {
    id: 'TC-ST-061', title: '库存变更同仓自动分支·审核通过 1 出 + 1 入直达 40 已完成',
    layer: 'ui', domain: 'inventory', module: 'ST', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-05-02', 'REQ-05-06'], routes: ['/warehouse/warrant'],
    source: { file: PLAN, locator: '§4.5 仓储与库存（同仓自动分支）', confidence: 'high' },
    preconditions: ['同仓不同库位（或不同货物属性）存在可用实时库存', '库位已启用'],
    data: { needs: ['同仓库位 A/B', '在库库存'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建库存变更单，调出仓与调入仓相同、调出库位 A 与调入库位 B 不同（或货物属性不同），填写调出数量并提交审核', ui: { route: '/warehouse/warrant', buttons: ['新增', '提交审核'], fields: ['调出仓库', '调入仓库', '调出库位', '调入库位', '调出数量'], unresolved: true } },
      { action: '审核通过，在出入库单与库存台账查询自动生成的源出库单与目标入库单及在库量', ui: { route: '/warehouse/warrant', buttons: ['审核通过'], fields: [], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '同仓 out_stock_id == in_stock_id 审核通过事务内自动生成 1 张源出库单（-Q）+ 1 张目标入库单（+Q），直达 40 已完成', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 仓储与库存（REQ-05-01～10）`, note: '05 定稿同仓分支' } },
      { kind: 'ui', expr: '无 35 调拨中、无调拨在途、无调拨入库操作；账货守恒且出入库单永久生效不冲红', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 库存变更状态机`, note: '05 定稿' } },
      { kind: 'ui', expr: '同仓变更单不关联物流运单', oracle: { kind: 'spec', ref: `${PLAN}#§4.4 物流管理（REQ-04-01～04）`, note: '05 定稿' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'ST', '05定稿'],
  },
  {
    id: 'TC-ST-062', title: '库存变更跨仓 1:N 分批调拨入库与在途归零自动完成',
    layer: 'ui', domain: 'inventory', module: 'ST', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-05-02', 'REQ-05-06'], routes: ['/warehouse/warrant'],
    source: { file: PLAN, locator: '§4.5 仓储与库存（跨仓自动分支）', confidence: 'high' },
    preconditions: ['跨仓两启用仓库均有匹配仓型与货物属性', '调出仓有可用实时库存'],
    data: { needs: ['调出仓', '调入仓', '调出量 100 吨'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建跨仓库存变更单（调出仓≠调入仓，调出量 100 吨）并提交审核', ui: { route: '/warehouse/warrant', buttons: ['新增', '提交审核'], fields: ['调出仓库', '调入仓库', '调出数量'], unresolved: true } },
      { action: '审核通过，查询生成的调出仓出库单、调拨中状态与调拨在途量', ui: { route: '/warehouse/warrant', buttons: ['审核通过'], fields: [], unresolved: true } },
      { action: '第 1 次调拨入库 40 吨，第 2 次调拨入库 35 吨，第 3 次调拨入库 25 吨；每次查询状态与在途量', ui: { route: '/warehouse/warrant', buttons: ['调拨入库'], fields: ['本次实入量', '入库库位'], unresolved: true } },
      { action: '累计实入后再次尝试调拨入库 1 吨，观察拦截提示', ui: { route: '/warehouse/warrant', buttons: ['调拨入库'], fields: ['本次实入量'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '跨仓审核通过仅生成 1 张调出仓出库单（-Q）、进入 35 调拨中、调拨在途 +100 吨，不生成调入仓入库单', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 库存变更状态机`, note: '05 定稿跨仓分支' } },
      { kind: 'ui', expr: '支持 1:N 分批调拨入库（40+35+25），前两批保持 35 调拨中且在途分别 60/25 吨，末批在途归 0 自动流转 40 已完成', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 仓储与库存（REQ-05-01～10）`, note: '05 定稿 1:N 分批' } },
      { kind: 'ui', expr: '累计实入达调出量后再入库、或单次实入超过剩余待入量均被拦截', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 库存变更状态机`, note: '负向边界 / D-32 关闭' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'ST', '05定稿'],
  },
  {
    id: 'TC-ST-063', title: '库存变更三轴防空转不变量与仓型×货物属性兼容强校验',
    layer: 'ui', domain: 'inventory', module: 'ST', type: '功能', priority: 'P2', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-05-02'], routes: ['/warehouse/warrant'],
    source: { file: PLAN, locator: '§4.5 仓储与库存（防空转不变量）', confidence: 'high' },
    preconditions: ['仓库 5 类仓型与货物属性组合已备'],
    data: { needs: ['仓库/库位/货物属性三轴相同明细', '不兼容仓型明细'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '新建库存变更单，明细调出仓、调出库位、调出货物属性与调入三轴完全相同并提交', ui: { route: '/warehouse/warrant', buttons: ['新增', '提交审核'], fields: ['调出仓库', '调出库位', '调出货物属性', '调入仓库', '调入库位', '调入货物属性'], unresolved: true } },
      { action: '修改为仅库位不同与仅货物属性不同各提交一次，查询自动派生的 biz_scene 与 stock_io_type', ui: { route: '/warehouse/warrant', buttons: ['提交审核'], fields: [], unresolved: true } },
      { action: '构造海运提单虚拟仓（BL）配置实体库位、或保税仓 BD 与完税现货 ST 不兼容组合提交', ui: { route: '/warehouse/warrant', buttons: ['提交审核'], fields: ['调入仓库'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '三轴全同 (out_stock_id, out_location_id, out_bu_code) == (in_stock_id, in_location_id, in_bu_code) 被唯一防空转不变量强拦截', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '05 定稿' } },
      { kind: 'ui', expr: '仅库位不同派生 biz_scene=2 库内移位/stock_io_type=10；属性变更按矩阵派生对应 biz_scene 与 stock_io_type', oracle: { kind: 'spec', ref: `${PLAN}#§4.5 仓储与库存（REQ-05-01～10）`, note: '05 定稿自动派生' } },
      { kind: 'ui', expr: '仓型×货物属性不兼容（如 BL 虚拟仓配实体库位）被拦，无需手选流转方式', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '05 定稿' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'ST', '05定稿'],
  },
  {
    id: 'TC-MD-025', title: 'REQ-10-11 仓库库位管理与停用强校在库归零',
    layer: 'ui', domain: 'master', module: 'MD', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-10-11', 'REQ-10-02'], routes: ['/setting/basic/stock'],
    source: { file: PLAN, locator: '§4.9 基础主数据与市场价格（REQ-10-11）', confidence: 'high' },
    preconditions: ['仓库 5 类仓型已备', '库位有在库与无在库两种场景'],
    data: { needs: ['启用库位', '在库>0 的库位'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '在仓库库位管理新增库位、编辑名称并停用无在库库位，查询新单据下拉', ui: { route: '/setting/basic/stock', buttons: ['新增', '修改', '停用'], fields: ['所属仓库', '库位编码', '状态'], unresolved: true } },
      { action: '对存在在库（Σ existing_num > 0）的库位尝试停用，观察拦截提示', ui: { route: '/setting/basic/stock', buttons: ['停用'], fields: [], unresolved: true } },
      { action: '在无库位仓库新建业务单据，查询 location_id 落值与库位字段显隐', ui: { route: '/warehouse/warrant', buttons: ['新增'], fields: ['调出库位'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '库位新增/编辑/启停生效，统一落 dbb_stock_location；enable_stack_coa 与仓库级开关无入口', oracle: { kind: 'spec', ref: `${PLAN}#§4.9 基础主数据与市场价格（REQ-10-01～10）`, note: '01 定稿 / REQ-10-11' } },
      { kind: 'ui', expr: '库位停用强校该库位 Σ existing_num == 0，在库>0 禁止停用；停用库位不出现在新单据下拉、存量单据不变', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '01 定稿' } },
      { kind: 'ui', expr: '无库位仓库业务单据 location_id 固定为 0（非 NULL），库位字段隐藏', oracle: { kind: 'spec', ref: `${PLAN}#§4.9 基础主数据与市场价格（REQ-10-01～10）`, note: '01 定稿' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'MD', 'REQ-10-11'],
  },
  {
    id: 'TC-MD-026', title: '市场价格台账 dbb_market_price 唯一键与取价校验',
    layer: 'ui', domain: 'master', module: 'MD', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-10-10'], routes: ['/setting/market/price'],
    source: { file: PLAN, locator: '§4.9 基础主数据与市场价格（08 定稿）', confidence: 'high' },
    preconditions: ['品类与期货合约主数据已备'],
    data: { needs: ['价格日期', '品类', '取价来源类型 1/2'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '录入无期货合约的市场价格记录（price_source_type=1），再以同日期+同品类+同 domain_code+同来源类型重复录入', ui: { route: '/setting/market/price', buttons: ['新增', '保存'], fields: ['价格日期', '品类', '合约', '取价来源类型', '市场价格'], unresolved: true } },
      { action: '录入价格=0、负数与 5 位小数各 1 条，观察校验', ui: { route: '/setting/market/price', buttons: ['保存'], fields: ['市场价格'], unresolved: true } },
      { action: '编辑已录入价格并逻辑删除，查询台账与 BI 视图边界', ui: { route: '/setting/market/price', buttons: ['修改', '删除'], fields: [], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '唯一键 (price_date, category_id, domain_code, price_source_type, delete_ts) 生效，重复录入被拦；无合约时 domain_code 存空字符串而非 NULL', oracle: { kind: 'spec', ref: `${PLAN}#§4.9 基础主数据与市场价格（REQ-10-01～10）`, note: '08 定稿' } },
      { kind: 'ui', expr: 'price_source_type=1/2 必填期货合约且缺失被拦；市场价格 >0 且最多 4 位小数，0/负数/5 位小数均被拦', oracle: { kind: 'spec', ref: `${PLAN}#§4.9 基础主数据与市场价格（REQ-10-01～10）`, note: '08 定稿' } },
      { kind: 'ui', expr: '本期仅台账维护，不含 BI 视图与风控联动入口', oracle: { kind: 'spec', ref: `${PLAN}#§4.9 基础主数据与市场价格（REQ-10-01～10）`, note: '08 定稿边界' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'MD', '08定稿'],
  },
  // ---- 提货 04 V1.3 / CR-007 ----
  {
    id: 'TC-DH-052', title: 'CR-007 weight_bill_num 磅单数量与结算量差/磅差双分支',
    layer: 'ui', domain: 'delivery', module: 'DH', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-03-05', 'REQ-03-06'], routes: ['/delivery/sale/apply'],
    source: { file: PLAN, locator: '§4.3 提货管理（CR-007 双分支）', confidence: 'high' },
    preconditions: ['已审核待结算提货单（申请量、结算量、磅单数量已备）'],
    data: { needs: ['提货单', '结算量', '磅单数量'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '发起结算，填写结算单价 delivery_price 与结算量（与申请量不等），不录磅单数量，观察补退款账单', ui: { route: '/delivery/sale/apply', buttons: ['发起结算'], fields: ['结算单价', '结算量'], unresolved: true } },
      { action: '另一提货单填写磅单数量 weight_bill_num 与结算量不等，观察磅差分支补退款账单与合同量', ui: { route: '/delivery/sale/apply', buttons: ['发起结算'], fields: ['磅单数量', '结算量'], unresolved: true } },
      { action: '构造磅差恰好 2‰ 边界值提交结算，查询补退款金额与合同提货量', ui: { route: '/delivery/sale/apply', buttons: ['结算确认'], fields: ['磅单数量'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '结算量差分支：settle_num≠apply_num 只生成结算退款/补款账单，不改合同量与可提量', oracle: { kind: 'spec', ref: `${PLAN}#§4.3 提货管理（REQ-03-01～10）`, note: '04 定稿 CR-007' } },
      { kind: 'ui', expr: '磅差分支：weight_bill_num≠settle_num 按磅单数量差额走资金补退款，不改合同量；结算单价取 delivery_price', oracle: { kind: 'spec', ref: `${PLAN}#§4.3 提货管理（REQ-03-01～10）`, note: '04 定稿 CR-007' } },
      { kind: 'ui', expr: '背靠背关联仅记录 relation_id / relation_code，客户字段在提货订单明细层维护', oracle: { kind: 'spec', ref: `${PLAN}#§4.3 提货管理（REQ-03-01～10）`, note: '04 定稿 V1.3' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'DH', 'CR-007'],
  },
  // ---- 资金 06 V1.1 / CR-009 ----
  {
    id: 'TC-BL-028', title: 'CR-009 资金对象全链继承与货票流/资金流锚点分离',
    layer: 'ui', domain: 'finance', module: 'BL', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-06-01', 'REQ-07-02'], routes: ['/finance/bill', '/finance/pay/apply'],
    source: { file: PLAN, locator: '§4.6 账单与资金财务（CR-009 资金对象）', confidence: 'high' },
    preconditions: ['仓单 WT 合同资金对象已选交易所客商', '交易所客商启用默认银行账户已维护'],
    data: { needs: ['资金对象=交易所的 WT 合同', '交易对手方客商'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '对资金对象为交易所的 WT 合同模拟 OA APPROVAL 生效，查询合同账户与初始保证金账单的客商字段', ui: { route: '/finance/bill', buttons: [], fields: ['客商'], unresolved: true } },
      { action: '进入应付单与付款申请单，查询实际付款对象与默认银行账户带出值', ui: { route: '/finance/pay/apply', buttons: ['新增'], fields: ['实际付款对象', '银行账户'], unresolved: true } },
      { action: '在该合同下游提货单与销项开票申请查询客户/购方字段', ui: { route: '/delivery/sale/apply', buttons: [], fields: ['客户'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '合同账户、客户现金账户、账单、应付、付款申请与收付款流水 customer_id 统一继承 fund_customer_id（交易所客商）', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '06 V1.1 CR-009' } },
      { kind: 'ui', expr: '银行账户按 CR-008 自动带出资金对象启用默认账户；付款申请实际付款对象默认带出应付单资金对象，可改选 LC 受益人/特殊代付方', oracle: { kind: 'spec', ref: `${PLAN}#§4.6 账单与资金财务（REQ-06-01～05 + REQ-07-01～08）`, note: '06 V1.1 CR-009' } },
      { kind: 'ui', expr: '提货单与进销项发票购/销方始终锚定交易对手方，不随资金对象切至交易所', oracle: { kind: 'spec', ref: `${PLAN}#§4.7 发票管理（REQ-08-01～06）`, note: '货票流与资金流解耦' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'BL', 'CR-009'],
  },
  {
    id: 'TC-BL-029', title: 'CR-009 交易所出入金流水承接与仓单采销账单双向 1:N 核销',
    layer: 'ui', domain: 'finance', module: 'BL', type: '功能', priority: 'P0', criticality: 'C', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-07-05', 'REQ-07-06', 'REQ-07-07'], routes: ['/finance/bank/flow'],
    source: { file: PLAN, locator: '§4.6 账单与资金财务（CR-009 交易所出入金）', confidence: 'high' },
    preconditions: ['期货交易所客商已建档', '资金对象为该交易所的仓单采购/销售账单各 2 张', 'CBS8/导入模板已备'],
    data: { needs: ['交易所入金付款流水', '交易所出金收款流水', '仓单采销账单 ×4'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '通过 CBS8 同步/手工录入/Excel 模板导入交易所入金付款流水（flow_biz_type=2，exchange_code=DCE），绑定交易所客商', ui: { route: '/finance/bank/flow', buttons: ['同步', '新增', '导入'], fields: ['流水业务类型', '交易所编码', '客商'], unresolved: true } },
      { action: '将入金付款流水按同主体+同币种+同客商 1:N 拆分认领到 2 张仓单采购账单（其中 1 张已有未发起的 10 待支付应付单）', ui: { route: '/finance/bank/flow', buttons: ['拆分认领'], fields: ['认领金额'], unresolved: true } },
      { action: '导入交易所出金收款流水（flow_biz_type=3），同三同 1:N 认领到 2 张仓单销售账单', ui: { route: '/finance/bank/flow', buttons: ['拆分认领'], fields: ['流水业务类型', '认领金额'], unresolved: true } },
      { action: '对普通客商货款付款流水尝试直接进入拆分认领绕过应付→付款申请单，观察拦截', ui: { route: '/finance/bank/flow', buttons: ['拆分认领'], fields: ['流水业务类型'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: 'flow_biz_type=2 须为付款方向、=3 须为收款方向且 2/3 必填 exchange_code（DCE/ZCE/SHFE/GFEX）并绑定交易所客商', oracle: { kind: 'spec', ref: `${PLAN}#§4.6 账单与资金财务（REQ-06-01～05 + REQ-07-01～08）`, note: '06 V1.1 CR-009' } },
      { kind: 'ui', expr: '交易所入金付款流水按同主体+同币种+同客商 1:N 直认仓单采购账单，未发起的 10 待支付应付单随账单核销同步自动完结/释放，无重复付款', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '06 V1.1 §3.4' } },
      { kind: 'ui', expr: '交易所出金收款流水按同三同 1:N 核销仓单销售账单；普通客商货款禁走付款流水直认，仍须应付单→付款申请单', oracle: { kind: 'spec', ref: `${PLAN}#§4.6 账单与资金财务（REQ-06-01～05 + REQ-07-01～08）`, note: '防绕过 OA 审批' } },
      { kind: 'ui', expr: '被交易所出入金流水认领核销的账单逆流程时，严格按账单状态裁决并直接扣减 dbp_bank_order_verify.verify_amount、不加红冲记录', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '逆流程统一裁决' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'BL', 'CR-009'],
  },
  {
    id: 'TC-BL-030', title: 'CR-009 银行流水 40 无需认领与人工撤销回退',
    layer: 'ui', domain: 'finance', module: 'BL', type: '功能', priority: 'P2', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-07-06'], routes: ['/finance/bank/flow'],
    source: { file: PLAN, locator: '§4.6 账单与资金财务（CR-009 40 无需认领）', confidence: 'high' },
    preconditions: ['交易所纯出入金调拨流水 1 条（claimed_amount=0）', '部分认领交易所流水 1 条（claimed_amount>0）'],
    data: { needs: ['10 待认领流水', '20 部分认领流水'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '对 10 待认领纯调拨流水点击「标记无需认领」，查询状态', ui: { route: '/finance/bank/flow', buttons: ['标记无需认领'], fields: [], unresolved: true } },
      { action: '对 20 部分认领流水点击「标记无需认领」并查询状态与已认领金额', ui: { route: '/finance/bank/flow', buttons: ['标记无需认领'], fields: ['已认领金额'], unresolved: true } },
      { action: '分别对两条 40 无需认领流水点击「撤销无需认领」，查询回退状态与可认领余额', ui: { route: '/finance/bank/flow', buttons: ['撤销无需认领'], fields: [], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '10/20 状态交易所出入金流水可标记 40 无需认领结清纯调拨或认领余量', oracle: { kind: 'spec', ref: `${PLAN}#§4.6 账单与资金财务（REQ-06-01～05 + REQ-07-01～08）`, note: '06 V1.1 CR-009' } },
      { kind: 'ui', expr: '撤销无需认领时 claimed_amount=0 回退 10 待认领、claimed_amount>0 回退 20 部分认领，已认领金额与核销关联量不变', oracle: { kind: 'spec', ref: `${PLAN}#§6 单据状态机与级联拦截`, note: '06 V1.1 状态机' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'BL', 'CR-009'],
  },
  {
    id: 'TC-CU-041', title: 'CR-009 期货交易所类型客商主档建档与过滤',
    layer: 'ui', domain: 'customer', module: 'CU', type: '功能', priority: 'P1', criticality: 'B', core: true,
    status: 'draft', maturity: 'draft', basis: '需求', req: ['REQ-09-01'], routes: ['/setting/basic/customer'],
    source: { file: PLAN, locator: '§4.8 客商与账户体系（REQ-09-01～08）', confidence: 'high' },
    preconditions: ['具备客商主档维护权限'],
    data: { needs: ['期货交易所客商', '银行启用默认账户'], pool: 'synthetic', refs: [], cleanup: '按 V2.1 §7 逆序清理' },
    steps: [
      { action: '在客商主档新建客商类型=期货交易所、交易所编码=DCE 的客商并维护启用默认银行账户', ui: { route: '/setting/basic/customer', buttons: ['新增', '保存'], fields: ['客商类型', '交易所编码'], unresolved: true } },
      { action: '在 WT 仓单合同资金对象下拉与交易所出入金流水客商下拉查询可选范围，停用该交易所客商后复查', ui: { route: '/contract/sale/list', buttons: ['合同创建'], fields: ['资金对象'], unresolved: true } },
    ],
    assertions: [
      { kind: 'ui', expr: '期货交易所可作为独立客商类型录入 dbb_customer，并按 exchange_code（DCE/ZCE/SHFE/GFEX）识别', oracle: { kind: 'spec', ref: `${PLAN}#§4.8 客商与账户体系（REQ-09-01～08）`, note: '06 V1.1 CR-009' } },
      { kind: 'ui', expr: 'WT 合同资金对象=2 与交易所出入金流水仅可选启用中的交易所客商；停用后拦新单下拉、存量业务不变', oracle: { kind: 'spec', ref: `${PLAN}#§2.2 全局关键口径基线`, note: '01 定稿全域启停 + CR-009' } },
    ],
    exec: [], exec_note: '接口路径与控件真源待开发提测后补齐；未填 exec 前不可执行。', pending: false, pending_ref: '', owner: '', updated: '2026-12-30', tags: ['核心用例', 'CU', 'CR-009'],
  },
];

// D. 退役占位用例的中文 domain 归一到 v3 枚举（保留追溯，不改业务语义）
const DOMAIN_MAP = { 合同: 'contract', 库存: 'inventory', 提货: 'delivery', 客商: 'customer', 发票: 'invoice', 物流: 'logistics', 回归: 'regression', 期现: 'fp', 权限: 'system', 主数据: 'master' };
let domainFixed = 0;
for (const f of fs.readdirSync(FORMAL).filter(x => x.endsWith('.yaml'))) {
  const p = path.join(FORMAL, f);
  let t = fs.readFileSync(p, 'utf8');
  if (!/^status:[ ]*retired/m.test(t)) continue;
  const m = t.match(/^domain:[ ]*(.+)$/m);
  if (!m || !DOMAIN_MAP[m[1].trim()]) continue;
  t = t.replace(/^domain:[ ]*.+$/m, `domain: ${DOMAIN_MAP[m[1].trim()]}`);
  fs.writeFileSync(p, t, 'utf8');
  domainFixed++;
}

// E. 第二次精修：退役 01 定稿取消的垛位开关用例；库存 1:N 分批与 OA 强管控残留旧口径
function patchFormal(id, pairs) {
  const p = path.join(FORMAL, `${id}.yaml`);
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const orig = t;
  for (const [from, to] of pairs) {
    if (!t.includes(from)) {
      if (t.includes(to)) continue;
      throw new Error(`${id}: 未找到待替换片段: ${from.slice(0, 80)}`);
    }
    t = t.replace(from, to);
  }
  if (t !== orig) {
    t = t.replace(/^updated:[ ]*.*$/m, 'updated: "2026-12-30"');
    fs.writeFileSync(p, t, 'utf8');
  }
}
let refined = 0;

patchFormal('TC-MD-012', [
  ['status: draft', 'status: retired\nretired_reason: "01 定稿彻底取消 enable_stack_coa 品类垛位开关与仓库级开关，仓库扩展为 5 类仓型并新建 dbb_stock_location；场景由 TC-MD-025 与 TC-ST-061~063 覆盖"\nretired_ref: "SOURCE-OF-TRUTH.md#2026-12-30 定稿口径裁决"'],
]); refined++;

patchFormal('TC-CT-019', [
  ['expr: "页面审批通过但 OA 未通过时合同不得提前生效"', 'expr: "正常启用 OA 态页面人工提前审核生效入口禁用（接口直调被拦），APPROVAL 回调到达前合同不得提前生效"'],
]); refined++;

patchFormal('TC-CT-022', [
  ['模拟 OA 审批驳回（或页面审批不通过）', '模拟 OA 审批驳回（或容灾降级态页面审批不通过）'],
]); refined++;

patchFormal('TC-CT-024', [
  ['title: "OA 关闭环境下页面审批通过·合同生效并打降级标"', 'title: "OA 容灾降级态本地页面审核通过·合同生效并打降级标"'],
]); refined++;

patchFormal('TC-ST-008', [
  ['title: "库存变更（5 类场景含跨库调拨、一次全部入库）审核生效与运单关联"', 'title: "库存变更单（含调拨 5 类场景、跨仓 1:N 分批入库）审核生效与运单关联"'],
  ['再手动一次全部入库生成调入仓入库单', '再按 1:N 分批调拨入库生成调入仓入库单'],
  ['手动一次全部入库不分批生成调入仓入库单 +q、累计实入≥调出量自动完成', '跨仓审核通过仅生成调出仓出库单进入 35 调拨中，支持 1:N 分批调拨入库，末批在途归 0 自动流转 40 已完成'],
  ['（2026-12-25 合并调拨单，名称统一「库存变更」，状态机沿用原调拨单）', '（05 定稿调拨单与库存变更单合二为一，唯一「库存变更单（含调拨）」）'],
]); refined++;

patchFormal('TC-ST-012', [
  ['在调拨中手动操作调拨入库（一次全部入库、不分批）', '在调拨中分 3 次手动操作调拨入库（1:N 分批）'],
  ['调拨中手动调拨入库一次全部入库不分批（生成调入仓入库单 +q、在途 −q），累计实入≥调出量自动流转已完成、在途归 0', '调拨中支持 1:N 分批调拨入库（每批生成调入仓入库单 +q、在途 −q），累计实入达调出量时在途归 0 自动流转已完成、超额入库被拦'],
  ['note: "用户 2026-12-25 补充裁决：状态机沿用原调拨单、入库一次全部不分批"', 'note: "05 定稿 1:N 分批调拨入库 / D-32 关闭"'],
]); refined++;

patchFormal('TC-ST-013', [
  ['note: "用户 2026-12-25 补充裁决：沿用原调拨单边界"', 'note: "05 定稿库存变更单（含调拨）作废边界"'],
]); refined++;

patchFormal('TC-ST-015', [
  ['note: "用户 2026-12-25 补充裁决：沿用原调拨单状态机"', 'note: "05 定稿库存变更单（含调拨）状态机"'],
]); refined++;

patchFormal('TC-ST-016', [
  ['title: "库存变更手动调拨入库一次全部入库（实入必填/库位/超额拦截 D-32）"', 'title: "库存变更跨仓 1:N 分批调拨入库（实入必填/库位/超额拦截）"'],
  ['expr: "实入数量未填/为 0/负数提交被拦截；实入 10（=调出量）生成 1 张调入仓入库单、调拨在途归 0、单据自动流转已完成（一次全部入库、不分批）"', 'expr: "单次实入未填/为 0/负数提交被拦截；1:N 分批实入（40+35+25）各生成调入仓入库单、在途按 60/25/0 递减，末批实入达调出量后在途归 0、单据自动流转 40 已完成"'],
  ['oracle: {kind: exploratory, ref: "—", note: "一次全部入库超额拦截（D-32）"}', `oracle: {kind: spec, ref: "${PLAN}#§4.5 库存变更状态机", note: "05 定稿 1:N 分批 / D-32 关闭"}`],
]); refined++;

patchFormal('TC-ST-017', [
  ['操作调拨入库填实入数量 10（一次全部入库）提交', '分 3 次操作调拨入库填入实入数量 40、35、25（1:N 分批）并提交'],
  ['expr: "一次全部入库 10 吨后生成调入仓入库单，单据自动流转已完成、调拨在途量归 0，全程无需人工确认完成操作"', 'expr: "前两批 40/35 吨后单据保持 35 调拨中、在途分别 60/25 吨；末批 25 吨后在途归 0 自动流转 40 已完成，全程无需人工确认完成操作"'],
]); refined++;

patchFormal('TC-ST-020', [
  ['title: "库存变更跨库场景（场景 1）端到端（出库→在途→手动一次全部入库/库位/作废拦截）"', 'title: "库存变更跨仓场景（场景 1）端到端（出库→在途→1:N 分批调拨入库/库位/作废拦截）"'],
  ['实入数量=10（一次全部入库）、入库库位选「B-01」', '分 3 批实入 40/35/25、入库库位选「B-01」'],
  ['expr: "手动入库 10 吨（一次全部入库不分批）生成 1 张调入仓入库单、B-01 库位在库增加 10 吨、调拨在途量归 0、单据自动流转已完成（0 库存的启用库位可作为入库库位选择）"', 'expr: "1:N 分批入库累计 100 吨生成各批调入仓入库单、B-01 库位在库累计增加 100 吨、在途按 60/25/0 递减归 0、末批自动流转 40 已完成（0 库存的启用库位可作为入库库位选择）"'],
]); refined++;

patchFormal('TC-E2E-08', [
  ['title: E2E-08 库存变更（含跨库调拨、一次全部入库）+盘点仓内调账', 'title: E2E-08 库存变更（含跨仓调拨、1:N 分批调拨入库）+盘点仓内调账'],
  ['手动调拨入库一次全部入库（不分批）生成调入仓入库单至自动完成', '分 3 批手动调拨入库（40+35+25）生成各批调入仓入库单至自动完成'],
  ['expr: 库存变更（含跨库调拨）不依赖 dbs_warrant，审核通过生成调出仓出库单 -Q 进入调拨中（调拨在途 +Q），手动入库一次全部不分批生成调入仓入库单 +q、在途归 0 自动完成', 'expr: 库存变更单（含调拨）不依赖 dbs_warrant，同仓审核通过事务内生成 1 出 1 入直达 40 已完成；跨仓审核通过仅生成调出仓出库单 -Q 进入 35 调拨中（调拨在途 +Q），支持 1:N 分批调拨入库、末批在途归 0 自动完成'],
  ['note: 用户 2026-12-25 裁决，状态机沿用原调拨单', 'note: 05 定稿同仓/跨仓自动分支与 1:N 分批 / D-32 关闭'],
]); refined++;

let created = 0, repaired = 0;
for (const c of NEW_CASES) {
  const p = path.join(FORMAL, `${c.id}.yaml`);
  if (fs.existsSync(p)) {
    const old = fs.readFileSync(p, 'utf8');
    if (!old.includes('oracle: true') && !old.includes('  - {kind:')) continue;
    fs.writeFileSync(p, toYaml(c), 'utf8');
    repaired++;
    continue;
  }
  fs.writeFileSync(p, toYaml(c), 'utf8');
  created++;
}

console.log(JSON.stringify({ 退役空壳: retired, 原已退役: already, 合同旧口径重写: ctRewritten, 退役domain归一: domainFixed, 精修旧口径: refined, 新增定稿用例: created, 修复嵌套字段: repaired }, null, 2));
