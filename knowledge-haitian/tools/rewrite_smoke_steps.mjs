// 冒烟阻塞 17 条：按控件真源重写 ui:{route,buttons,fields}（2026-12-30，控件目录+前端路由+sys_menu 实测）
// 原则：只写真实存在的路由与按钮；依赖未开发功能/复杂状态机的步骤保留 unresolved:true 诚实阻塞
import fs from 'node:fs';

const ROOT = process.cwd();

// 每条 = [route, buttons[], fields[], unresolved]
const MAP = {
  // ST：库存变更单功能未在运行前端实现（repo 无 change_scene/库存变更），新增表单按钮/字段按理想真源填写，执行器将诚实报 FORM_FIELD_UNRESOLVED
  'TC-ST-019': [
    ['/warehouse/warrant', ['新增'], ['调出仓', '调入仓', '商品', '货物属性', '数量', '调出库位'], false],
    ['/warehouse/warrant', ['新增'], ['调出仓', '调入仓', '商品', '货物属性'], true],
    ['/warehouse/warrant', ['新增'], ['调出仓', '调入仓', '商品', '数量'], true],
    ['/warehouse/warrant', ['新增'], ['商品'], true],
    ['/warehouse/warrant', ['新增'], ['调出库位'], true],
    ['/warehouse/warrant', ['新增', '提交'], ['调出仓', '调入仓', '商品', '货物属性', '数量', '调出库位'], true],
  ],
  'TC-ST-012': [
    ['/warehouse/warrant', ['新增'], ['调出仓', '调入仓', '商品', '数量'], false],
    ['/warehouse/warrant', [], [], true],
    ['/warehouse/warrant', [], [], true],
    ['/warehouse/warrant', [], [], true],
  ],
  'TC-ST-005': [
    ['/warehouse/warrant', [], [], true], // 依赖经仓提货出库链路
    ['/warehouse/warrant', ['新增'], [], false], // 负向：手工新增出入库单预期无入口
    ['/warehouse/warrant', [], [], true], // 冲红依赖已生成单据
  ],
  // CU：真实路由 /setting/group、/setting/customer（sys_menu+前端路由实测）
  'TC-CU-003': [
    ['/setting/group', ['新增', '修改'], ['集团名称'], false],
    ['/setting/customer', ['修改'], ['保证金比例'], false],
    ['/setting/customer', ['修改'], [], false],
  ],
  // WL：运单列表按钮=新增（控件目录实测）
  'TC-WL-002': [
    ['/logistics/waybill', ['新增'], ['车船号', '提货订单'], false],
    ['/delivery/sale/deliveryOrder', [], [], false],
  ],
  'TC-WL-006': [
    ['/logistics/waybill', ['新增', '提交'], ['车船号'], false],
    ['/logistics/waybill', ['新增'], ['车船号'], false],
    ['/logistics/waybill', [], ['车船号'], false],
    ['/logistics/waybill', [], [], false],
  ],
  // IN：发票管理真实按钮（控件目录实测：发票匹配/导出/解绑）
  'TC-IN-002': [
    ['/finance/invoice/income', ['发票匹配'], ['发票号码'], false],
    ['/finance/invoice/income', ['发票匹配'], [], false],
    ['/finance/invoice/income', ['解绑'], [], false],
    ['/finance/invoice/income', [], [], true], // 作废入口需行级确认
  ],
  'TC-IN-007': [
    ['/finance/invoice/output', ['导入'], ['发票号码'], true], // OA 回调/导入入口待提测
    ['/finance/invoice/output', [], [], true], // 红冲依赖蓝字发票
    ['/finance/invoice/output', [], [], true],
  ],
  // DH：提货列表真实按钮（控件目录实测：新增/驳回/结算确认等）；创建/审核流依赖专用执行器
  'TC-DH-004': [
    ['/delivery/sale/apply', ['新增'], ['申请量', '提货模式'], false],
    ['/delivery/sale/apply', ['新增'], ['申请量', '提货模式'], false],
    ['/delivery/sale/apply', ['驳回'], [], true], // 审核流依赖专用执行器
    ['/delivery/sale/apply', [], [], true],
  ],
  'TC-DH-005': [
    ['/delivery/sale/apply', [], [], true], // 出库依赖专用执行器
    ['/delivery/sale/apply', ['结算确认'], [], true],
    ['/delivery/sale/apply', [], [], false],
    ['/delivery/sale/apply', [], [], true],
  ],
  'TC-DH-006': [
    ['/delivery/purchase/apply', ['新增'], ['申请量', '提货模式'], false],
    ['/delivery/purchase/apply', [], [], true],
    ['/delivery/sale/apply', [], [], false],
    ['/delivery/purchase/apply', ['新增'], [], true],
  ],
  // BL：客户账户/应付观测
  'TC-BL-004': [
    ['/finance/account/customer', ['查看明细'], [], false],
    ['/finance/account/customer', ['查看明细'], [], true], // 核销抵扣依赖专用资金执行器
  ],
  'TC-BL-012': [
    ['/finance/account/customer', ['查看明细'], [], false],
    ['/finance/account/customer', ['查看明细'], [], true],
  ],
  // MD：仓库/商品真实按钮（控件目录实测：新增/修改/删除）
  'TC-MD-001': [
    ['/setting/common/warehouse', ['新增', '修改'], ['仓库名称'], false],
    ['/setting/common/warehouse', ['修改'], [], true], // 停用后下游验证依赖合同/发票联动
    ['/setting/common/warehouse', ['修改'], [], true],
  ],
};

let changed = 0;
for (const [id, plans] of Object.entries(MAP)) {
  const f = `${ROOT}/cases/formal/${id}.yaml`;
  const t = fs.readFileSync(f, 'utf8');
  const stepCount = (t.split(/^steps:\s*$/m)[1] || '').split(/\n  - action: /).length - 1;
  if (stepCount !== plans.length) throw new Error(`${id} 步骤数不匹配：yaml=${stepCount} map=${plans.length}`);
  // 逐个替换 steps 区内的 ui: {...}（按出现顺序；action 可能含换行，不依赖其闭合）
  let idx = 0;
  const out = t.replace(/^    ui: \{[^\n]*\}/gm, () => {
    if (idx >= plans.length) return '    ui: {}';
    const [route, buttons, fields, unres] = plans[idx++];
    const b = buttons.map(x => `'${x}'`).join(', ');
    const fl = fields.map(x => `'${x}'`).join(', ');
    return `    ui: {route: '${route}', buttons: [${b}], fields: [${fl}], unresolved: ${unres}}`;
  });
  if (idx < plans.length) console.warn(`${id} 警告：yaml ui 行数(${idx}) 少于 map(${plans.length})，多出的 plan 未应用`);
  fs.writeFileSync(f, out, 'utf8');
  changed++;
  console.log(id, '→', plans.length, '步 ui 真源已重写');
}
console.log('rewritten', changed);
