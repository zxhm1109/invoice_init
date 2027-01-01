// V1.3 整改 · 阶段 A：清除脚本污染与脏数据
// 1) 剥离「【控件真源未匹配，待补真实控件】」占位，保留 unresolved: true 诚实标注
// 2) 按模块与动作语义校正错注路由（清理 /contract/sale/list 错注采购、/contract/sale/reverse 错注期现、
//    /ftrm/*、/setting/* 错注、bank-satement 拼写缺陷）
// 3) 统一 9 条豆粕/多晶硅混写用例数据
// 4) 清除「生效后后」错字
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const PLACEHOLDER = '【控件真源未匹配，待补真实控件】';

function pickRoute(mod, text, file) {
  const t = text || '';
  if (mod === 'CT') {
    if (/反点价|点转反/.test(t)) return /采购|purchase/.test(t + file) ? '/contract/purchase/reverse' : '/contract/sale/reverse';
    if (/采购|purchase/.test(t + ' ' + file)) return '/contract/purchase/list';
    return '/contract/sale/list';
  }
  if (mod === 'FP') {
    if (/成交记录|期货成交|deal/.test(t)) return '/deal/record';
    return '/trade/apply';
  }
  if (mod === 'ST') {
    if (/盘点单/.test(t)) return '/warehouse/inventory';
    if (/库存查询/.test(t)) return '/warehouse/query';
    return '/warehouse/warrant';
  }
  if (mod === 'BL') {
    if (/银行流水| CBS|流水|认领|出入金/.test(t)) return '/finance/bank/flow';
    if (/付款申请|应付|支付单/.test(t)) return '/payment/pay/payment';
    return '/finance/account/customer';
  }
  if (mod === 'IN') {
    if (/开票申请/.test(t)) return '/finance/invoice/invoiceDetailPurchase/invoice';
    if (/采购发票|进项/.test(t)) return '/finance/invoice/income';
    return '/finance/invoice/output';
  }
  if (mod === 'DH') {
    if (/确认单/.test(t)) return /采购/.test(t) ? '/delivery/purchase/confirm' : '/delivery/sale/confirm';
    if (/委托单/.test(t)) return '/delivery/purchase/deliveryLetter';
    if (/提货订单/.test(t)) return /采购/.test(t) ? '/delivery/purchase/deliveryOrder' : '/delivery/sale/deliveryOrder';
    return /采购/.test(t) ? '/delivery/purchase/apply' : '/delivery/sale/apply';
  }
  if (mod === 'WL') return '/logistics/waybill';
  if (mod === 'MD') {
    if (/市场价格/.test(t)) return '/setting/market/price';
    if (/库位/.test(t) || /仓库/.test(t)) return '/setting/common/warehouse';
    if (/品类/.test(t)) return '/setting/basic/category';
    if (/型号规格/.test(t)) return '/setting/basic/model-spec';
    if (/公司主体/.test(t)) return '/setting/common/corporation';
    if (/商品/.test(t)) return '/setting/common/goods';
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
  if (mod === 'RG') {
    if (/发票/.test(t)) return pickRoute('IN', t, file);
    if (/流水|银行/.test(t)) return pickRoute('BL', t, file);
    if (/提货/.test(t)) return pickRoute('DH', t, file);
    if (/库存|调拨/.test(t)) return pickRoute('ST', t, file);
    if (/合同/.test(t)) return pickRoute('CT', t, file);
    return null;
  }
  return null;
}

const BAD_ROUTE = /\/(ftrm\/|contractPriceOrder|priceApply|hedgeApply|bank-satement)/;
const MIXED = new Set(['TC-CT-001','TC-CT-002','TC-CT-007','TC-CT-008','TC-CT-040','TC-CT-044','TC-DH-006','TC-ST-019','TC-ST-020']);
const stats = { placeholderRemoved: 0, routeFixed: 0, inlineStripped: 0, mixedFixed: 0, typoFixed: 0, filesChanged: 0 };

for (const f of fs.readdirSync(DIR).filter(x => /^TC-[A-Z0-9]+-\d{2,3}[A-Z]?\.yaml$/.test(x)).sort()) {
  const p = path.join(DIR, f);
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  if (/^status:\s*retired/m.test(t)) continue;
  const id = f.replace(/\.yaml$/, '');
  const mod = (t.match(/^module:\s*"?([A-Z0-9]+)"?/m) || [])[1] || '';
  const orig = t;

  // 4) 错字
  const typos = (t.match(/生效后后/g) || []).length;
  if (typos) { t = t.split('生效后后').join('生效后'); stats.typoFixed += typos; }

  // 3) 豆粕/多晶硅混写统一
  if (MIXED.has(id) && /豆粕/.test(t) && /多晶硅/.test(t)) {
    t = t.split('多晶硅2601').join('M2708')
         .split('多晶硅').join('豆粕')
         .split('致密料').join('张家港,喜盈盈,45%,片65kg')
         .split('颗粒料').join('张家港,喜盈盈,45%,片65kg')
         .split('螺纹钢').join('玉米');
    stats.mixedFixed += 1;
  }

  const lines = t.split('\n');
  let lastAction = '';
  const out = [];
  for (const line of lines) {
    let s = line;
    const ph = (s.match(new RegExp(PLACEHOLDER, 'g')) || []).length;
    if (ph) { s = s.split(PLACEHOLDER + '').join('').split(PLACEHOLDER).join(''); stats.placeholderRemoved += ph; }

    const mAct = s.match(/^(\s*-\s*action:\s*)(["']?)(.*)\2$/);
    if (mAct) lastAction = mAct[3];

    // 2a) 行内 ｜入口=...｜按钮=...｜控件=... 校正
    if (/｜入口=/.test(s)) {
      const oldRoute = (s.match(/｜入口=([^\s｜]+)/) || [])[1] || '';
      const canonical = pickRoute(mod, lastAction, f);
      const hadPlaceholder = ph > 0;
      const bad = BAD_ROUTE.test(oldRoute) || (canonical && oldRoute !== canonical);
      if (hadPlaceholder || bad) {
        // 剥离关键词脚本硬注的入口/按钮/控件，业务文本保留
        s = s.replace(/｜入口=[^｜]*$/, '');
        stats.inlineStripped += 1;
      } else if (canonical && oldRoute !== canonical) {
        s = s.replace(/｜入口=([^\s｜]+)/, `｜入口=${canonical}`);
        stats.routeFixed += 1;
      }
      // 仍保留的行内标注若含已下线/拼写缺陷路由，再校正一次
      if (BAD_ROUTE.test(s) && canonical) {
        s = s.replace(/｜入口=[^｜]*$/, `｜入口=${canonical}`);
        stats.routeFixed += 1;
      }
    }

    // 2b) ui: {route: ...} 块校正
    const mUi = s.match(/^(\s*ui:\s*\{)(.*)(\}\s*)$/);
    if (mUi) {
      const body = mUi[2];
      const oldRoute = (body.match(/route:\s*['"]?([^'",\s]+)['"]?/) || [])[1] || '';
      const unresolved = /unresolved:\s*true/.test(body);
      const canonical = pickRoute(mod, lastAction, f);
      const bad = BAD_ROUTE.test(oldRoute) || (canonical && oldRoute !== canonical);
      if (bad || (unresolved && /buttons:\s*\[[^\]]+\]|fields:\s*\[[^\]]+\]/.test(body))) {
        const newRoute = canonical || (BAD_ROUTE.test(oldRoute) ? '' : oldRoute);
        const unres = unresolved ? 'true' : 'false';
        s = `${mUi[1]}route: '${newRoute}', buttons: [], fields: [], unresolved: ${unres}${mUi[3]}`;
        stats.routeFixed += 1;
      }
    }

    out.push(s);
  }
  t = out.join('\n');

  // 2c) 顶层 routes: 块校正
  if (['CT','FP','ST','BL','IN','DH','WL','MD','CU','SY','RG'].includes(mod)) {
    const lines2 = t.split('\n');
    const out2 = [];
    let inRoutes = false, replaced = false;
    for (const line of lines2) {
      if (/^routes:\s*(\[\s*\])?\s*$/.test(line)) {
        inRoutes = true;
        if (!replaced) {
          replaced = true;
          const texts = lines2.filter(x => /^\s*- action:/.test(x)).join(' ');
          const r = pickRoute(mod, texts, f);
          if (r) {
            out2.push(`routes: ["${r}"]`);
            continue;
          }
        }
      }
      if (inRoutes && (/^\s+-\s+\//.test(line) || /^\s*-\s*['"]\//.test(line))) {
        if (BAD_ROUTE.test(line)) { stats.routeFixed += 1; continue; }
        // 模块级错注集合校验
        const r = (line.match(/['"]?(\/[^'"\s]+)['"]?/) || [])[1] || '';
        const expected = pickRoute(mod, lines2.filter(x => /^\s*- action:/.test(x)).join(' '), f);
        if (expected && r !== expected) { stats.routeFixed += 1; continue; }
      }
      if (inRoutes && line.trim() !== '' && !/^routes:/.test(line)) inRoutes = false;
      out2.push(line);
    }
    t = out2.join('\n');
  }

  if (t !== orig) { fs.writeFileSync(p, t, 'utf8'); stats.filesChanged += 1; }
}
console.log(JSON.stringify(stats, null, 2));
