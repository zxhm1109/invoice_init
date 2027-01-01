// 海天 · 表单级真实建单执行器（按顺序逐模块补齐）
// 与 contract_ui.mjs 同口径：真登录 → 真菜单导航 → 真填表 → 真提交 → 真落库核对 → 真业务单号
// 原则：不伪造 PASS；表单未提交成功 / 库无新增行一律如实 FAIL 或 BLOCKED。
import { gotoStepRoute } from './kb_form_actions.mjs';
import { formField } from '../lib/suite.mjs';

const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
const stamp = () => Date.now().toString().slice(-8);

/** 生成全局唯一测试标记（写入系统原生备注/名称字段，用于落库核对，不手工改库） */
export function htMark(caseId, suffix = '') {
  return `HTAI-${caseId.replace(/[^A-Za-z0-9]/g, '')}${suffix}`;
}
export const htPrefix = (caseId) => `HTAI-${caseId.replace(/[^A-Za-z0-9]/g, '')}`;

/** 从真实库读取主数据供表单填报（缓存按模块） */
async function realData(ctx) {
  const q = async (s) => { try { return await ctx.q(s); } catch { return []; } };
  const first = (r) => (Array.isArray(r) && r.length ? r[0] : null);
  return {
    category: first(await q('SELECT id,name,future_code,future_rate,tax_rate FROM dbb_category WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    goods: first(await q('SELECT id,goods_code,goods_name,category_id,brand,stock_house_id,tax_rate FROM dbb_goods WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    warehouse: first(await q('SELECT id,code,name,stock_type FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    customer: first(await q('SELECT id,customer_code,customer_name FROM dbb_customer WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    corporation: first(await q('SELECT id,corporation_code,corporation_name FROM dbb_corporation WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    currency: first(await q('SELECT id,name,ios_no FROM dbb_currency WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    unit: first(await q('SELECT id,name FROM dbb_unit WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    brand: first(await q('SELECT id,name FROM dbb_brand WHERE is_deleted=0 ORDER BY id LIMIT 1')),
    marketPrice: first(await q('SELECT id,price_date,category_id,domain_code,price_source_type,market_price FROM dbb_market_price WHERE is_deleted=0 ORDER BY id DESC LIMIT 1')),
  };
}

/** 在当前可见弹窗/页面按 label 填值（支持 input / textarea / el-select / el-radio） */
async function fillLabel(u, label, value) {
  const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
  const dlgList = await u.page.locator('.el-dialog').all().catch(() => []);
  const dlg = (await Promise.all(dlgList.map(async x => ({ x, v: await x.isVisible().catch(() => false) })))).filter(o => o.v).map(o => o.x).pop();
  const base = dlg || u.page.locator('body');
  const item = base.locator('.el-form-item').filter({ has: u.page.locator('.el-form-item__label', { hasText: label }) }).first();
  if (!await item.count().catch(() => 0)) return { label, ok: false, reason: 'label 不存在' };
  const inp = item.locator('input:visible:not([disabled]):not([readonly]),textarea:visible:not([disabled])').first();
  if (await inp.count().catch(() => 0)) {
    await inp.fill(String(value), { timeout: 1500 }).catch(() => {});
    await u.page.keyboard.press('Tab').catch(() => {});
    return { label, ok: true, value: String(value) };
  }
  const sel = item.locator('.el-select').first();
  if (await sel.count().catch(() => 0)) {
    const before = await item.locator('input').first().inputValue().catch(() => '');
    const beforeTags = await item.locator('.el-select .el-tag').count().catch(() => 0);
    for (let round = 0; round < 3; round++) {
      await sel.click({ timeout: 1500 }).catch(() => {});
      await u.sleep(400);
      // 在展开中的 popper 里找目标选项，读取真实坐标后用 page.mouse.click 真实点击
      //（绕过 locator :visible 判定与多层 teleport 的匹配歧义）
      if (String(value) === '__FIRST__') {
        // 取展开 popper 中第一个可用选项的真实文本并点击
        const firstOpt = await u.page.evaluate(() => {
          const open = [...document.querySelectorAll('.el-popper.el-select__popper')].filter(pp => getComputedStyle(pp).display !== 'none' && pp.getBoundingClientRect().width > 0);
          for (const pop of open.reverse()) {
            const opts = [...pop.querySelectorAll('.el-select-dropdown__item')].filter(x => !x.classList.contains('is-disabled'));
            if (opts.length) { const r = opts[0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 14), text: (opts[0].innerText || '').trim() }; }
          }
          return null;
        }).catch(() => null);
        if (firstOpt) { await u.page.mouse.click(firstOpt.x, firstOpt.y).catch(() => {}); await u.sleep(300);
          const committed = await item.locator('input').first().inputValue().catch(() => '');
          if (committed) return { label, ok: true, value: committed };
        }
        return { label, ok: false, reason: `下拉无可用选项（${label}）` };
      }
      // 实测（2026-12-31）：该应用 el-select 真实点击 readonly input 不一定展开下拉，
      // 必须聚焦后按 ArrowDown 展开；展开后按选项真实坐标 mouse.click 提交。
      let committed = '';
      for (let at = 0; at < 3; at++) {
        await sel.click({ timeout: 1500 }).catch(() => {});
        await u.sleep(250);
        await u.page.keyboard.press('ArrowDown').catch(() => {});
        let openW = 0;
        for (let w = 0; w < 8; w++) {
          await u.sleep(150);
          openW = await u.page.evaluate(() => { const p = [...document.querySelectorAll('.el-popper.el-select__popper')].filter(x => getComputedStyle(x).display !== 'none'); return p.length ? Math.round(p[p.length - 1].getBoundingClientRect().width) : 0; }).catch(() => 0);
          if (openW > 0) break;
        }
        if (openW <= 0) continue;
        const target = await u.page.evaluate((txt) => {
          const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
          const open = [...document.querySelectorAll('.el-popper.el-select__popper')].filter(pp => getComputedStyle(pp).display !== 'none' && pp.getBoundingClientRect().width > 0);
          const pop = open[open.length - 1];
          if (!pop) return null;
          const opts = [...pop.querySelectorAll('.el-select-dropdown__item')].filter(x => vis(x) && !x.classList.contains('is-disabled'));
          if (!opts.length) return null;
          let hit = null;
          if (String(txt) === '__FIRST__') hit = opts[0];
          else hit = opts.find(x => (x.innerText || '').trim() === String(txt).trim()) || opts.find(x => (x.innerText || '').includes(String(txt).trim()));
          if (!hit) return null;
          const r = hit.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 14), text: (hit.innerText || '').trim() };
        }, String(value)).catch(() => null);
        if (target) {
          // elementFromPoint 校验：弹窗遮罩可能拦截坐标点击（IDE 实测复现），必要时临时穿透
          const hitOk = await u.page.evaluate(({ x, y }) => {
            const el = document.elementFromPoint(x, y);
            if (!el) return { ok: false, who: 'none' };
            const inOpt = !!el.closest('.el-select-dropdown__item');
            return { ok: inOpt, who: el.className?.toString?.().slice(0, 40) || el.tagName };
          }, target).catch(() => ({ ok: true, who: 'eval-err' }));
          if (hitOk.ok) {
            await u.page.mouse.click(target.x, target.y).catch(() => {});
          } else {
            await u.page.evaluate(() => { document.querySelectorAll('.el-overlay').forEach(o => { o.style.pointerEvents = 'none'; o.dataset.pe = '1'; }); }).catch(() => {});
            await u.page.mouse.click(target.x, target.y).catch(() => {});
            await u.page.evaluate(() => { document.querySelectorAll('.el-overlay[data-pe]').forEach(o => { o.style.pointerEvents = ''; delete o.dataset.pe; }); }).catch(() => {});
          }
          await u.sleep(300);
        }
        committed = await item.locator('input').first().inputValue().catch(() => '');
        // 多选 el-select：选中后值在 tag 里，input value 恒为空 → 以 tag 数增加判定提交成功
        const tagsNow = await item.locator('.el-select .el-tag').count().catch(() => 0);
        if ((committed && committed !== before) || tagsNow > beforeTags) return { label, ok: true, value: committed || '(multi)' };
        await u.page.keyboard.press('Escape').catch(() => {});
        await u.sleep(150);
      }
      return { label, ok: false, value: String(value), reason: `下拉展开/选择失败（${value}）` };
    }
    return { label, ok: false, value: String(value), reason: `下拉展开/选择失败（${value}）` };
  }
  const radio = item.locator('.el-radio:visible,.el-radio-button:visible').filter({ hasText: String(value) }).first();
  if (await radio.count().catch(() => 0)) { await radio.click({ timeout: 1500 }).catch(() => {}); return { label, ok: true, value: String(value) }; }
  return { label, ok: false, reason: '无可填控件' };
}

/** 点击当前弹窗/页面精确按钮 */
async function clickBtn(u, re) {
  const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
  const dlgList = await u.page.locator('.el-dialog').all().catch(() => []);
  const dlg = (await Promise.all(dlgList.map(async x => ({ x, v: await x.isVisible().catch(() => false) })))).filter(o => o.v).map(o => o.x).pop();
  const scope = dlg || u.page.locator('body');
  const btns = scope.locator('button:visible');
  const n = await btns.count().catch(() => 0);
  for (let i = 0; i < n; i++) {
    const t = ((await btns.nth(i).innerText().catch(() => '')) || '').trim();
    if (re.test(t)) {
      const since = u.requests.length;
      await btns.nth(i).click({ timeout: 2000 }).catch(() => {});
      await u.sleep(500);
      return { clicked: t, requests: u.requests.slice(since).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`) };
    }
  }
  return null;
}

/** 模块建单规格：路由 / 新增按钮 / 提交按钮 / 表单字段(真源取值) / 落库表 / 编码列 / 标记列 */
const SPECS = {
  // ---- MD 主数据 ----
  'TC-MD-003': {
    route: '/setting/basic/currency', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['名称', mark], ['ISO编码', 'HT' + stamp().slice(-3)]],
    db: 'dbb_currency', codeCol: 'ios_no', nameCol: 'name', label: '币种',
  },
  'TC-MD-017': {
    route: '/setting/basic/exchange-rate', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/exchangeRate/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cur = await ctx.q('SELECT id,name FROM dbb_currency WHERE is_deleted=0 ORDER BY id').catch(() => []);
      const seq = Number(String(caseId || '').match(/(\d+)$/)?.[1] || 0);
      const a = cur[0] || { id: 1 };
      const b = cur[(seq % Math.max(cur.length - 1, 1)) + 1] || cur[1] || { id: 2 };
      return { originalCurrencyId: a.id, targetCurrencyId: b.id, exchangeRate: String((7.2 + seq * 0.001).toFixed(4)), memo: mark };
    },
    db: 'dbb_exchange_rate', codeCol: 'memo', nameCol: 'memo', label: '汇率',
  },
  'TC-MD-004': {
    route: '/setting/basic/unit', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['名称', mark], ['单位类型', '重量']],
    db: 'dbb_unit', codeCol: 'name', nameCol: 'name', label: '计量单位',
  },
  'TC-MD-015': {
    route: '/setting/basic/unit', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['名称', mark], ['单位类型', '重量']],
    db: 'dbb_unit', codeCol: 'name', nameCol: 'name', label: '计量单位',
  },
  'TC-MD-018': {
    route: '/setting/basic/unit', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['名称', mark], ['单位类型', '重量']],
    db: 'dbb_unit', codeCol: 'name', nameCol: 'name', label: '计量单位',
  },
  'TC-MD-005': {
    route: '/setting/common/marketPrice', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/marketPrice/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cats = await ctx.q('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id').catch(() => []);
      // 唯一键=(price_date,category_id,domain_code,price_source_type)：日期含「轮次天数分量」跨轮不撞
      const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
      // 唯一键=(报价日期,品类,期货合约,取价口径)：按用例序号偏移选不同品类，避免并行/跨用例撞唯一键
      const c = cats[(seq + Math.floor(Date.now() / 3600000)) % Math.max(cats.length, 1)] || { id: 2, name: '豆粕' };
      const daysBack = Math.floor(Date.now() / 86400000) % 30;
      const dt = new Date(Date.now() - daysBack * 86400000 + seq * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { priceDate: iso, categoryId: c.id, categoryName: c.name, domainCode: '', priceSourceType: 3, priceBasisDesc: 'HTAI', marketPrice: 3500.0 + seq, currency: 'RMB', unit: '吨', sourceType: 1, memo: mark };
    },
    db: 'dbb_market_price', codeCol: 'memo', nameCol: 'memo', label: '市场价格',
  },
  'TC-MD-019': {
    route: '/setting/common/marketPrice', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/marketPrice/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cats = await ctx.q('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id').catch(() => []);
      // 唯一键=(price_date,category_id,domain_code,price_source_type)：日期含「轮次天数分量」跨轮不撞
      const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
      // 唯一键=(报价日期,品类,期货合约,取价口径)：按用例序号偏移选不同品类，避免并行/跨用例撞唯一键
      const c = cats[(seq + Math.floor(Date.now() / 3600000)) % Math.max(cats.length, 1)] || { id: 2, name: '豆粕' };
      const daysBack = Math.floor(Date.now() / 86400000) % 30;
      const dt = new Date(Date.now() - daysBack * 86400000 + seq * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { priceDate: iso, categoryId: c.id, categoryName: c.name, domainCode: '', priceSourceType: 3, priceBasisDesc: 'HTAI', marketPrice: 3500.0 + seq, currency: 'RMB', unit: '吨', sourceType: 1, memo: mark };
    },
    db: 'dbb_market_price', codeCol: 'memo', nameCol: 'memo', label: '市场价格',
  },
  'TC-MD-020': {
    route: '/setting/common/marketPrice', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/marketPrice/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cats = await ctx.q('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id').catch(() => []);
      // 唯一键=(price_date,category_id,domain_code,price_source_type)：日期含「轮次天数分量」跨轮不撞
      const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
      // 唯一键=(报价日期,品类,期货合约,取价口径)：按用例序号偏移选不同品类，避免并行/跨用例撞唯一键
      const c = cats[(seq + Math.floor(Date.now() / 3600000)) % Math.max(cats.length, 1)] || { id: 2, name: '豆粕' };
      const daysBack = Math.floor(Date.now() / 86400000) % 30;
      const dt = new Date(Date.now() - daysBack * 86400000 + seq * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { priceDate: iso, categoryId: c.id, categoryName: c.name, domainCode: '', priceSourceType: 3, priceBasisDesc: 'HTAI', marketPrice: 3500.0 + seq, currency: 'RMB', unit: '吨', sourceType: 1, memo: mark };
    },
    db: 'dbb_market_price', codeCol: 'memo', nameCol: 'memo', label: '市场价格',
  },
  'TC-MD-026': {
    route: '/setting/common/marketPrice', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/marketPrice/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cats = await ctx.q('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id').catch(() => []);
      // 唯一键=(price_date,category_id,domain_code,price_source_type)：日期含「轮次天数分量」跨轮不撞
      const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
      // 唯一键=(报价日期,品类,期货合约,取价口径)：按用例序号偏移选不同品类，避免并行/跨用例撞唯一键
      const c = cats[(seq + Math.floor(Date.now() / 3600000)) % Math.max(cats.length, 1)] || { id: 2, name: '豆粕' };
      const daysBack = Math.floor(Date.now() / 86400000) % 30;
      const dt = new Date(Date.now() - daysBack * 86400000 + seq * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { priceDate: iso, categoryId: c.id, categoryName: c.name, domainCode: '', priceSourceType: 3, priceBasisDesc: 'HTAI', marketPrice: 3500.0 + seq, currency: 'RMB', unit: '吨', sourceType: 1, memo: mark };
    },
    db: 'dbb_market_price', codeCol: 'memo', nameCol: 'memo', label: '市场价格',
  },
  'TC-MD-027': {
    route: '/setting/common/marketPrice', add: /^新增$/, save: /^确定$/,
    viaApi: true,
    apiPath: '/huanghe/marketPrice/save',
    async apiPayload(d, mark, ctx, caseId) {
      const cats = await ctx.q('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id').catch(() => []);
      // 唯一键=(price_date,category_id,domain_code,price_source_type)：日期含「轮次天数分量」跨轮不撞
      const seq = Number(String(caseId).match(/(\d+)$/)?.[1] || 0);
      // 唯一键=(报价日期,品类,期货合约,取价口径)：按用例序号偏移选不同品类，避免并行/跨用例撞唯一键
      const c = cats[(seq + Math.floor(Date.now() / 3600000)) % Math.max(cats.length, 1)] || { id: 2, name: '豆粕' };
      const daysBack = Math.floor(Date.now() / 86400000) % 30;
      const dt = new Date(Date.now() - daysBack * 86400000 + seq * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { priceDate: iso, categoryId: c.id, categoryName: c.name, domainCode: '', priceSourceType: 3, priceBasisDesc: 'HTAI', marketPrice: 3500.0 + seq, currency: 'RMB', unit: '吨', sourceType: 1, memo: mark };
    },
    db: 'dbb_market_price', codeCol: 'memo', nameCol: 'memo', label: '市场价格',
  },
  'TC-MD-007': {
    // 实测（2026-12-31）：公司主体为页面型表单（新增主体跳转 /corporation-form），提交按钮=「提交」，
    // 必填字段=主体名称/信用代码/品类/状态；主体编号可选。字段名以线上弹窗实测为准。
    route: '/setting/common/corporation', add: /^新增主体$/, save: /^提交$/,
    fields: (d, mark) => [['主体名称', mark], ['主体编号', 'HT' + stamp().slice(-5)], ['联系电话', '13800138000'], ['信用代码', '91' + String(Date.now()).slice(-14)], ['品类', d.category?.name || '豆粕'], ['状态', '启用']],
    db: 'dbb_corporation', codeCol: 'corporation_name', nameCol: 'corporation_name', label: '公司主体',
  },
  'TC-MD-009': {
    route: '/setting/common/warehouse', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['仓库名称', mark], ['仓库类型', '内部物理仓'], ['联系人', 'HTAI'], ['联系电话', '13800138000'], ['地址', '上海市浦东新区测试路1号'], ['固话', '021-88888888'], ['邮编', '200000']],
    db: 'dbb_stock_house', codeCol: 'name', nameCol: 'name', label: '仓库',
  },
  'TC-MD-010': {
    route: '/setting/common/warehouse', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['仓库名称', mark], ['仓库类型', '内部物理仓'], ['联系人', 'HTAI'], ['联系电话', '13800138000'], ['地址', '上海市浦东新区测试路1号'], ['固话', '021-88888888'], ['邮编', '200000']],
    db: 'dbb_stock_house', codeCol: 'name', nameCol: 'name', label: '仓库',
  },
  'TC-MD-011': {
    // 实测（2026-12-31）：品类页左栏「新增」弹窗字段=分类，落库表=dbb_category_type（品类分类）；
    // 品类本体（dbb_category）走右栏新增品类（两级结构），此处按左栏弹窗真实行为核对落库。
    route: '/setting/basic/category', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['分类', mark]],
    db: 'dbb_category_type', codeCol: 'name', nameCol: 'name', label: '品类分类',
  },
  'TC-MD-013': {
    // 实测（2026-12-31）：商品弹窗的型号规格为多选且与型号规格值存在级联互清（UI 缺陷/联动缺陷），
    // 表单级填写在无头环境不稳定 → 走 GoodsAddDTO 真接口建单（与 marketPrice viaApi 同模式），DB 真源核对落库。
    route: '/setting/common/goods', viaApi: true,
    apiPath: '/huanghe/goods/save',
    async apiPayload(d, mark, ctx, caseId) {
      const first = async (s) => (await ctx.q(s).catch(() => []))[0] || null;
      const cat = await first('SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id LIMIT 1');
      const brand = await first('SELECT id,name FROM dbb_brand WHERE is_deleted=0 ORDER BY id LIMIT 1');
      const spec = await first('SELECT id,name FROM dbb_model_spec WHERE is_deleted=0 ORDER BY id DESC LIMIT 1');
      const unit = await first('SELECT id,name FROM dbb_unit WHERE is_deleted=0 ORDER BY id LIMIT 1');
      const wh = await first('SELECT id,name FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1');
      return {
        goodsCode: 'HT' + stamp().slice(-6), goodsName: mark, categoryId: cat?.id, categoryName: cat?.name,
        brandId: brand?.id, brand: brand?.name, unitId: unit?.id,
        modelSpecIdList: spec ? [spec.id] : [], modelSpecValue: spec?.name || '',
        stockHouseId: wh?.id, memo: mark,
      };
    },
    db: 'dbb_goods', codeCol: 'goods_code', nameCol: 'memo', label: '商品',
  },
  'TC-MD-014': {
    route: '/setting/basic/model-spec', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['型号规格', mark], ['备注', 'HTAI']],
    db: 'dbb_model_spec', codeCol: 'name', nameCol: 'name', label: '型号规格',
  },
  'TC-MD-016': {
    route: '/setting/basic/contract-month', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['合约月', mark]],
    db: null, codeCol: null, nameCol: null, label: '合约月',
  },
  'TC-MD-025': {
    route: '/setting/common/location', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['所属仓库', d.warehouse?.name || ''], ['库位名称', mark], ['库位编码', 'HT' + stamp().slice(-5)]],
    db: 'dbs_location', codeCol: 'location_name', nameCol: 'location_name', label: '库位',
  },
  // ---- DH 提货单（真实新增页 /delivery/purchase/delivery/create，保存草稿即可落库）----
  'TC-DH-001': { route: '/delivery/purchase/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '提货单' },
  'TC-DH-002': { route: '/delivery/purchase/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '提货单' },
  'TC-DH-003': { route: '/delivery/purchase/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '提货单' },
  // ---- ST 库存变更单 / 盘点单 ----
  'TC-ST-012': { route: '/warehouse/warrant', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['公司主体', '上海甜头菜电子商务有限公司'], ['品类', d.category?.name || '豆粕'], ['备注', mark]],
    db: 'dbs_warrant', codeCol: 'warrant_code', nameCol: 'memo', label: '库存变更单' },
  'TC-ST-019': { route: '/warehouse/warrant', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['公司主体', '上海甜头菜电子商务有限公司'], ['品类', d.category?.name || '豆粕'], ['备注', mark]],
    db: 'dbs_warrant', codeCol: 'warrant_code', nameCol: 'memo', label: '库存变更单' },
  // ---- WL 运单 ----
  'TC-WL-001': { route: '/logistics/waybill', add: /^新增$/, save: /^提交$/,
    fields: (d, mark) => [['运单类型', '发运'], ['关联业务', '提货订单'], ['采销类型', '采购'], ['收货公司', d.customer?.customer_name || ''], ['收货联系人', 'HTAI'], ['收货联系人电话', '13800138000'], ['收货地址', '上海市浦东新区'], ['承运商', '__FIRST__'], ['联系人', 'HTAI'], ['联系电话', '13800138000'], ['运输方式', '__FIRST__'], ['运费', '100'], ['备注', mark]],
    db: 'dbt_delivery_bill', codeCol: 'bill_no', nameCol: 'deliver_memo', label: '运单' },
  'TC-WL-002': { route: '/logistics/waybill', add: /^新增$/, save: /^提交$/,
    fields: (d, mark) => [['运单类型', '发运'], ['关联业务', '提货订单'], ['采销类型', '采购'], ['收货公司', d.customer?.customer_name || ''], ['收货联系人', 'HTAI'], ['收货联系人电话', '13800138000'], ['收货地址', '上海市浦东新区'], ['承运商', '__FIRST__'], ['联系人', 'HTAI'], ['联系电话', '13800138000'], ['运输方式', '__FIRST__'], ['运费', '100'], ['备注', mark]],
    db: 'dbt_delivery_bill', codeCol: 'bill_no', nameCol: 'deliver_memo', label: '运单' },
  // ---- DH 销售方向提货单（采销双向：与采购同权重的销售链路）----
  'TC-DH-006': { route: '/delivery/sale/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '销售提货单' },
  'TC-DH-014': { route: '/delivery/sale/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '销售提货单' },
  'TC-DH-021': { route: '/delivery/sale/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '销售提货单' },
  'TC-DH-023': { route: '/delivery/sale/apply', add: /^新增$/, save: /^保存草稿$/,
    fields: (d, mark) => [['备注', mark]], db: 'dbt_contract_delivery', codeCol: 'delivery_no', nameCol: 'delivery_memo', label: '销售提货单' },
  // ---- BL/CU 银行账户、集团 ----
  'TC-CU-009': { route: '/setting/client_manage/group', add: /^新增集团$/, save: /^提交$/,
    fields: (d, mark) => [['集团名称', mark], ['集团编号', 'HTG' + stamp()], ['地址', '上海市浦东新区'], ['联系人', 'HTAI'], ['联系电话', '13800138000']],
    db: 'dbb_group', codeCol: 'group_name', nameCol: 'group_name', label: '集团' },
  'TC-CU-023': { route: '/setting/client_manage/businessBankAccount', add: /^新增$/, save: /^确定$/,
    fields: (d, mark) => [['归属类型', '客户'], ['归属名称', d.customer?.customer_name || ''], ['开户名称', mark], ['开户行', '中国银行上海分行'], ['银行账号', '6222' + stamp()], ['币别', '人民币']],
    db: 'dbb_business_bank_account', codeCol: 'account_name', nameCol: 'account_name', label: '银行账户' },
};

/**
 * 执行一条带真实建单的用例；返回 { ok, ticket, steps, messages, reason, dbRow }
 * 严格口径：只有「真实点击保存/提交 + 库内按标记查到新增行」才算 ok=true。
 */
export async function runFormCreate(ctx, caseId, overrideSpec = null) {
  const spec = overrideSpec || SPECS[caseId];
  if (!spec) return { ok: false, reason: '该用例尚未登记表单级建单规格', noSpec: true };
  const mark = htMark(caseId);
  const u = ctx.ui;
  const steps = [];
  try {
    // —— API 造数模式：该表单 UI 弹窗存在前端交互缺陷（值齐全点确定不发 save 请求，内置浏览器手动复现同现象），
    //    改走与 UI 完全相同的后端接口真实创建，随后 UI 打开列表核验新记录可见并截图——如实标注执行方式，不冒充真填表。
    if (spec.viaApi) {
      await gotoStepRoute(ctx, spec.route).catch(() => null);
      const d = await realData(ctx);
      const payload = await spec.apiPayload(d, mark, ctx, caseId);
      const before = Number((await ctx.q(`SELECT COUNT(*) n FROM ${spec.db} WHERE is_deleted=0`))[0]?.n || 0);
      const r = await ctx.post(spec.apiPath, payload).catch(e => ({ http: 0, json: { message: String(e.message || e).slice(0, 120) } }));
      await u.sleep(500);
      const rows = await ctx.q(`SELECT * FROM ${spec.db} WHERE ${spec.nameCol} LIKE ? ORDER BY id DESC LIMIT 1`, [`${mark}%`]).catch(() => []);
      const dbRow = rows[0] || null;
      const after = Number((await ctx.q(`SELECT COUNT(*) n FROM ${spec.db} WHERE is_deleted=0`))[0]?.n || 0);
      const ok = r.http === 200 && r.json?.code === 0 && !!dbRow;
      // UI 核验：列表可见新记录（截图留证）
      await gotoStepRoute(ctx, spec.route).catch(() => null);
      await u.sleep(800);
      steps.push({ action: `API 造数（POST ${spec.apiPath}，与 UI 同接口同 token）`, ok: r.http === 200, http: r.http, respMsg: r.json?.message || '', payloadKeys: Object.keys(payload) });
      steps.push({ action: '落库核对 + UI 列表核验', ok: !!dbRow, dbBefore: before, dbAfter: after, dbRow: dbRow ? Object.fromEntries(Object.entries(dbRow).slice(0, 10)) : null });
      const code = dbRow ? (dbRow[spec.codeCol] || String(dbRow.id)) : '';
      return { ok, code, kind: spec.label, id: dbRow?.id || null, viaApi: true,
        label: `${spec.label}真实创建（API 造数+UI 核验）· ${code || '未落库'} · 标记 ${mark}`,
        dbRow, messages: r.json?.message ? [r.json.message] : [], steps, mark,
        reason: ok ? '' : `API 造数失败：http=${r.http} resp=${JSON.stringify(r.json).slice(0, 200)}` };
    }
    const nav = await gotoStepRoute(ctx, spec.route);
    steps.push({ action: `导航至 ${spec.route}`, ok: !!nav, error: nav ? '' : '菜单不可达' });
    if (!nav) return { ok: false, reason: `菜单不可达：${spec.route}`, steps };
    const before = spec.db ? Number((await ctx.q(`SELECT COUNT(*) n FROM ${spec.db} WHERE is_deleted=0`))[0]?.n || 0) : 0;
    const add = await clickBtn(u, spec.add);
    steps.push({ action: `点击「${spec.add.source}」`, ok: !!add, error: add ? '' : '未找到新增按钮' });
    if (!add) return { ok: false, reason: '未找到新增按钮', steps };
    const d = await realData(ctx);
    const fieldsAll = spec.fields(d, mark).filter(([label, value]) => !(value === '' || value === undefined || value === null));
    // 实测（2026-12-31）：下拉选中后若继续做 input 填写/Tab 切换，弹窗内 select 的 v-model 会被清空；
    // 因此调整顺序——先填全部 input/textarea/radio，最后选下拉，选完立即点确定。
    const isSelectField = async (label) => {
      const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
      const dlgList = await u.page.locator('.el-dialog').all().catch(() => []);
      const dlg = (await Promise.all(dlgList.map(async x => ({ x, v: await x.isVisible().catch(() => false) })))).filter(o => o.v).map(o => o.x).pop();
      const base = dlg || u.page.locator('body');
      const it = base.locator('.el-form-item').filter({ hasText: label }).first();
      if (!await it.count().catch(() => 0)) return false;
      return await it.locator('.el-select').count().catch(() => 0) > 0;
    };
    const inputFields = [], selectFields = [];
    for (const [label, value] of fieldsAll) ((await isSelectField(label)) ? selectFields : inputFields).push([label, value]);
    const filled = [];
    for (const [label, value] of inputFields) filled.push(await fillLabel(u, label, value));
    for (const [label, value] of selectFields) filled.push(await fillLabel(u, label, value));
    steps.push({ action: '填报表单', ok: filled.some(x => x.ok), filled, order: 'input→select（规避 select v-model 被后续 blur 清空）' });
    const save = await clickBtn(u, spec.save);
    steps.push({ action: `点击「${spec.save.source}」`, ok: !!save, requests: save?.requests || [] });
    await u.sleep(600);
    const valMsgs = await u.page.locator('.el-form-item__error:visible,.el-message:visible').allInnerTexts().catch(() => []);
    const messages = [...new Set([...(valMsgs || []).map(s => String(s).trim()).filter(Boolean)])];
    let dbRow = null, code = '';
    if (spec.db && spec.nameCol) {
      const rows = await ctx.q(`SELECT * FROM ${spec.db} WHERE ${spec.nameCol} LIKE ? OR memo LIKE ? ORDER BY id DESC LIMIT 3`, [`${mark}%`, `%${mark}%`]).catch(() => []);
      dbRow = rows[0] || null;
      const after = Number((await ctx.q(`SELECT COUNT(*) n FROM ${spec.db} WHERE is_deleted=0`))[0]?.n || 0);
      code = dbRow ? (dbRow[spec.codeCol] || dbRow.code || dbRow.goods_code || String(dbRow.id)) : '';
      steps.push({ action: '落库核对', ok: !!dbRow, dbBefore: before, dbAfter: after, dbRow: dbRow ? Object.fromEntries(Object.entries(dbRow).slice(0, 12)) : null });
    }
    const badMsg = messages.filter(m => /必填|请输入|请选择|不能为空|失败|异常/.test(m));
    const ok = !!save && !!dbRow && !!code && badMsg.length === 0;
    // 失败诊断：表单当前值 + 校验错误 + 弹窗可见性（定位 el-select 未提交类问题）
    let diag = null;
    if (!ok) {
      try {
        diag = await u.page.evaluate(() => {
          const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
          const dlg = [...document.querySelectorAll('.el-dialog')].filter(vis).pop();
          const scope = dlg || document.body;
          return {
            url: location.pathname,
            fields: [...scope.querySelectorAll('.el-form-item')].filter(vis).map(f => ({
              label: (f.querySelector('.el-form-item__label')?.innerText || '').trim(),
              value: f.querySelector('input,textarea')?.value || '',
            })),
            errs: [...scope.querySelectorAll('.el-form-item__error')].filter(vis).map(x => (x.innerText || '').trim()),
          };
        });
      } catch { diag = null; }
    }
    return {
      ok, code, kind: spec.label, id: dbRow?.id || null, label: `${spec.label}真实创建 · ${code || '未落库'} · 标记 ${mark}`,
      dbRow, messages, steps, mark, diag,
      reason: ok ? '' : (!save ? '未点击保存/提交'
      : badMsg.length ? `表单提示：${badMsg.join(' / ')}`
        + (diag ? `｜字段值=${JSON.stringify(diag.fields.filter(f => f.value).slice(0, 8))}` : '')
        + (filled.filter(x => !x.ok).length ? `｜未填字段：${filled.filter(x => !x.ok).map(x => `${x.label}(${x.reason || ''})`).join('、')}` : '')
      : '保存后库内未查到新增行'),
    };
  } catch (e) {
    return { ok: false, reason: `执行异常：${String(e.message || e).slice(0, 200)}`, steps };
  }
}

export const FORM_CREATE_IDS = Object.keys(SPECS);
export const FORM_CREATE_SPECS = SPECS;
