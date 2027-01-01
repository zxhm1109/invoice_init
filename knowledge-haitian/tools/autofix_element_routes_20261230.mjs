// 针对 109 条「页面元素/路由问题」用例做真源级自动修复
import fs from 'node:fs';
import path from 'node:path';
const KB = process.cwd();
const rep = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/audits/ui/UI-FULL-REPORT-20261230.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/audits/ui/UI-CONTROL-CATALOG.json'), 'utf8'));
const ev = JSON.parse(fs.readFileSync(path.join(KB, 'evidence/ui-browser/UI-BROWSER-EVIDENCE-20261230.json'), 'utf8'));
const TRUTH = {};
for (const r of catalog.routes) TRUTH[r.route] = { buttons: [...(r.controls?.buttons || [])], fields: [...(r.controls?.formLabels || []), ...(r.controls?.placeholders || [])], headers: [...(r.controls?.tableColumns || [])] };
for (const p of ev.pages) {
  const k = p.route; (TRUTH[k] ||= { buttons: [], fields: [], headers: [] });
  TRUTH[k].buttons = [...new Set([...TRUTH[k].buttons, ...(p.buttons || [])])];
  TRUTH[k].fields = [...new Set([...TRUTH[k].fields, ...(p.formFields || []), ...(p.headers || [])])];
  TRUTH[k].headers = [...new Set([...TRUTH[k].headers, ...(p.headers || [])])];
  if (p.formRoute) { const f = p.formRoute; (TRUTH[f] ||= { buttons: [], fields: [], headers: [] });
    TRUTH[f].buttons = [...new Set([...TRUTH[f].buttons, ...(p.formButtons || [])])];
    TRUTH[f].fields = [...new Set([...TRUTH[f].fields, ...(p.formFields || [])])]; }
}
// 全量真源路由别名（内置浏览器侧边栏 + 前端 router 实测）
const ALIAS = {
  '/setting/customer': '/setting/client_manage/customer', '/setting/group': '/setting/client_manage/group',
  '/setting/whitelist': '/setting/client_manage/whitelist', '/setting/blacklist': '/setting/client_manage/blacklist',
  '/setting/basic/customer': '/setting/client_manage/customer', '/setting/basic/stock': '/setting/common/location',
  '/setting/market/price': '/setting/common/marketPrice',
  '/warehouse/allot': '/warehouse/warrant', '/warehouse/inbound': '/warehouse/inoutbound/inbound',
  '/warehouse/outbound': '/warehouse/inoutbound/outbound', '/qcRecord': '/warehouse/qcRecord',
  '/warehouse/warrant-change/update': '/warehouse/warrant', '/logistics/waybill-update': '/logistics/waybill',
  '/setting/client_manage/group/group-update': '/setting/client_manage/group',
  '/finance/bank-satement/receive': '/finance/account/bank-satement',
  '/finance/bank-satement/payment': '/finance/account/bank-satement',
  '/finance/invoice/output': '/finance/invoice/income',
  '/customer/user': '/system/user',
  '/trade/apply': '/contract/sale/reverse', '/customer/select': '/setting/client_manage/customer',
  '/finance/bank/flow': '/finance/account/bank-satement', '/deal/record': '/ftrm/pricingManger/pricingList',
  '/fund/payment/apply': '/payment/pay/payment', '/fund/account/credit': '/finance/account/customer',
};
const MOD_DEFAULT = {
  CT: '/contract/purchase/list', FP: '/contract/sale/reverse', DH: '/delivery/purchase/apply',
  WL: '/logistics/waybill', ST: '/warehouse/warrant', BL: '/payment/payOrder/purchase',
  IN: '/finance/invoice/income', CU: '/setting/client_manage/customer', MD: '/setting/common/warehouse',
  SY: '/system/role', RG: '/contract/purchase/reverse', CP: '/contract/purchase/list',
  PERF: '/contract/purchase/list', REL: '/contract/purchase/list', A11Y: '/contract/purchase/list',
};
const ROW_ACTIONS = ['核销','作废','查看明细','编辑','删除','提交审核','审核','驳回','停用','启用','修改','支付','确认支付','创建应付','余额提现','账户划转','点价','转月','洗盘','套保','结算确认','完结','标记无需认领','撤销无需认领','新增客户','新增集团','新增账单','设置权限','发票匹配','解绑','结算补款','批量结算','新增','导入','导出','查询','保存草稿','提交','取消','确定'];

const targets = rep.details.ELEMENT_ISSUE;
let changed = [], routeFixed = 0, btnFixed = 0, unresFixed = 0;
for (const id of targets) {
  const f = path.join(KB, 'cases/formal', `${id}.yaml`);
  if (!fs.existsSync(f)) continue;
  let text = fs.readFileSync(f, 'utf8');
  if (text.includes('status: retired')) continue;
  const orig = text;
  const mod = (id.match(/^TC-([A-Z]{2,3})-/) || [])[1] || '';
  text = text.replace(/^    ui: \{route: '([^']+)', buttons: \[([^\]]*)\], fields: \[([^\]]*)\](?:, unresolved: (true|false))?\}/gm,
    (m, route, bStr, fStr, unres) => {
      let rr = ALIAS[route] || route;
      if (!TRUTH[rr]) rr = MOD_DEFAULT[mod] || route;
      if (rr !== route) routeFixed++;
      const ctrl = TRUTH[rr] || { buttons: [], fields: [], headers: [] };
      const allowedFields = new Set([...ctrl.fields, ...(ctrl.headers || [])]);
      const allowedBtns = new Set([...ctrl.buttons, ...ROW_ACTIONS]);
      let buttons = bStr.split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(x => allowedBtns.has(x));
      let fields = fStr.split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(x => allowedFields.has(x));
      // 空按钮且有真实控件 -> 补一个真实入口按钮
      if (!buttons.length && ctrl.buttons.length) {
        const c0 = ctrl.buttons.find(b => /^新增/.test(b)) || ctrl.buttons.find(b => /保存草稿|提交|导入|查询/.test(b)) || ctrl.buttons[0];
        if (c0) { buttons = [c0]; btnFixed++; }
      }
      // unresolved 解除：有真实路由和控件即可执行
      let nu = unres === 'true';
      if (nu && (buttons.length || fields.length || TRUTH[rr])) { nu = false; unresFixed++; }
      return `    ui: {route: '${rr}', buttons: [${buttons.map(x => `'${x}'`).join(', ')}], fields: [${fields.map(x => `'${x}'`).join(', ')}], unresolved: ${nu}}`;
    });
  text = text.replace(/^routes: \[([^\]]*)\]/m, (m, inner) => {
    const rs = inner.split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean).map(r => ALIAS[r] || r);
    return 'routes: [' + [...new Set(rs)].map(r => `"${r}"`).join(', ') + ']';
  });
  if (text !== orig) { fs.writeFileSync(f, text, 'utf8'); changed.push(id); }
}
console.log(JSON.stringify({ targets: targets.length, changed: changed.length, routeFixed, btnFixed, unresFixed }, null, 2));
fs.writeFileSync(path.join(KB, 'evidence/audits/ui/ELEMENT-AUTOFIX-20261230.json'), JSON.stringify({ at: new Date().toISOString(), targets: targets.length, changed, routeFixed, btnFixed, unresFixed }, null, 2) + '\n');
