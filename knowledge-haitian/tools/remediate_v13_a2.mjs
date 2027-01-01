// V1.3 整改 · 阶段 A2：修复 routes 块解析与残留错注内联路由
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const BAD = /\/(ftrm\/|contractPriceOrder|priceApply|hedgeApply|bank-satement)/;

function pickRoute(mod, text, file) {
  const t = text || '';
  if (mod === 'CT') {
    if (/反点价|点转反/.test(t)) return /采购|purchase/.test(t + ' ' + file) ? '/contract/purchase/reverse' : '/contract/sale/reverse';
    if (/采购|purchase/.test(t + ' ' + file)) return '/contract/purchase/list';
    return '/contract/sale/list';
  }
  if (mod === 'FP') return /成交记录|期货成交/.test(t) ? '/deal/record' : '/trade/apply';
  if (mod === 'ST') return /盘点单/.test(t) ? '/warehouse/inventory' : /库存查询/.test(t) ? '/warehouse/query' : '/warehouse/warrant';
  if (mod === 'BL') return /银行流水| CBS|流水|认领|出入金/.test(t) ? '/finance/bank/flow' : /付款申请|应付|支付单/.test(t) ? '/payment/pay/payment' : '/finance/account/customer';
  if (mod === 'IN') return /开票申请/.test(t) ? '/finance/invoice/invoiceDetailPurchase/invoice' : /采购发票|进项/.test(t) ? '/finance/invoice/income' : '/finance/invoice/output';
  if (mod === 'DH') {
    if (/确认单/.test(t)) return /采购/.test(t) ? '/delivery/purchase/confirm' : '/delivery/sale/confirm';
    if (/委托单/.test(t)) return '/delivery/purchase/deliveryLetter';
    if (/提货订单/.test(t)) return /采购/.test(t) ? '/delivery/purchase/deliveryOrder' : '/delivery/sale/deliveryOrder';
    return /采购/.test(t) ? '/delivery/purchase/apply' : '/delivery/sale/apply';
  }
  if (mod === 'WL') return '/logistics/waybill';
  if (mod === 'MD') {
    if (/市场价格/.test(t)) return '/setting/market/price';
    if (/库位|仓库/.test(t)) return '/setting/common/warehouse';
    if (/品类/.test(t)) return '/setting/basic/category';
    if (/型号规格/.test(t)) return '/setting/basic/model-spec';
    if (/公司主体/.test(t)) return '/setting/common/corporation';
    return '/setting/common/goods';
  }
  if (mod === 'CU') return '/customer/select';
  if (mod === 'SY') {
    if (/站内信/.test(t)) return '/new/message';
    if (/角色/.test(t)) return '/system/role';
    if (/权限/.test(t)) return '/system/permission';
    if (/菜单/.test(t)) return '/system/menu';
    if (/用户|工号|SSO/.test(t)) return '/customer/user';
    return '/system/menu';
  }
  return null;
}

const stats = { orphanFixed: 0, inlineStripped: 0, badRouteFixed: 0, mixedFixed: 0 };
for (const f of fs.readdirSync(DIR).filter(x => /^TC-[A-Z0-9]+-\d{2,3}[A-Z]?\.yaml$/.test(x)).sort()) {
  const p = path.join(DIR, f);
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  if (/^status:\s*retired/m.test(t)) continue;
  const id = f.replace(/\.yaml$/, '');
  const mod = (t.match(/^module:\s*"?([A-Z0-9]+)"?/m) || [])[1] || '';
  const orig = t;

  // 1) 修复 routes 行后残留的孤儿列表项
  const lines = t.split('\n');
  const out = [];
  let prevRoutes = false;
  for (const line of lines) {
    if (/^routes:\s*\[[^\]]*\]\s*$/.test(line)) { prevRoutes = true; out.push(line); continue; }
    if (prevRoutes && /^\s+-\s+\//.test(line)) { stats.orphanFixed += 1; continue; }
    if (line.trim() !== '') prevRoutes = false;
    out.push(line);
  }
  t = out.join('\n');

  // 2) 残留内联路由清洗
  const lines2 = t.split('\n');
  const out2 = [];
  let lastAction = '';
  for (const line of lines2) {
    let s = line;
    const mAct = s.match(/^(\s*-\s*action:\s*)(["']?)(.*)\2$/);
    if (mAct) lastAction = mAct[3];
    if (/｜入口=/.test(s)) {
      const oldRoute = (s.match(/｜入口=([^\s｜]+)/) || [])[1] || '';
      const canonical = pickRoute(mod, lastAction, f);
      const wrongModule = (mod === 'FP' && /\/contract\/sale\/reverse/.test(oldRoute)) ||
                          (mod !== 'MD' && /^\/setting\//.test(oldRoute)) ||
                          (mod === 'CT' && /采购/.test(lastAction + ' ' + f) && /\/contract\/sale\/list|\/contract\/sale\/reverse/.test(oldRoute)) ||
                          BAD.test(oldRoute) ||
                          (canonical && oldRoute !== canonical);
      if (wrongModule) {
        s = s.replace(/｜入口=.*$/, '');
        stats.inlineStripped += 1;
      }
    }
    if (BAD.test(s) && /^(\s*-\s*action:|\s*ui:|routes:|\s+-\s+)/.test(s)) {
      const canonical = pickRoute(mod, lastAction, f);
      if (/^(\s*ui:|routes:|\s+-\s+)/.test(s) && canonical) {
        s = s.replace(/(\/ftrm\/[A-Za-z0-9_/]+|\/finance\/bank-satement\/[A-Za-z0-9_/]+)/g, canonical);
        stats.badRouteFixed += 1;
      }
    }
    out2.push(s);
  }
  t = out2.join('\n');

  // 3) TC-CT-008 混写补齐
  if (id === 'TC-CT-008' && /多晶硅/.test(t)) {
    t = t.split('多晶硅2601').join('M2708').split('多晶硅').join('豆粕');
    stats.mixedFixed += 1;
  }

  if (t !== orig) fs.writeFileSync(p, t, 'utf8');
}
console.log(JSON.stringify(stats, null, 2));
