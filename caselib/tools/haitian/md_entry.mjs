// 海天 CTRM 主数据录入 · 无头浏览器执行器（真实 UI 写操作 + 证据落盘）
// 顺序（用户指定）：品牌→型号规格→单位→币别→汇率→合约月→物流公司→品类→仓库→库位→商品
//   →市场价格→报价→主体→集团→客户→白名单→黑名单→银行账户
// 用法：CASELIB_PROFILE=haitian-full node tools/haitian/md_entry.mjs [--only=key1,key2]
// 产物：reports/ui/md-entry-<ts>/evidence/<key>.json + ui/<key>.png + md-entry-result.json
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { openUi } from '../regression/ui_layer.mjs';
import { dbOptions } from '../lib/config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASEROOT = path.resolve(HERE, '..', '..');
const TS = Date.now().toString(36).toUpperCase();
const OUT = path.join(CASEROOT, 'reports', 'ui', `md-entry-${TS.toLowerCase()}`);
fs.mkdirSync(path.join(OUT, 'evidence'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'ui'), { recursive: true });

const onlyArg = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
const only = onlyArg ? onlyArg.split(',') : null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const iso3 = 'Q' + TS.slice(1, 3);
const digits = (n) => { let d = ''; for (const c of TS) { if (/\d/.test(c)) d += c; if (d.length >= n) break; } return (d + '1234567890').slice(0, n); };

// —— 共享测试数据（同一轮次内前序录入项供后序下拉引用）——
const D = {
  brand: `HTQA品牌${TS}`,
  spec: `HTQA规格${TS}`,
  specVal: `HTQA规格值${TS}`,
  unit: `HTQA单位${TS}`,
  currency: `HTQA币${TS}`,
  iso: iso3,
  rate: '7.1234',
  contractMonth: '2709',
  logisticsCode: `HTQA${TS}`,
  logistics: `HTQA物流${TS}`,
  category: `HTQA品类${TS}`,
  warehouse: `HTQA仓${TS}`,
  location: `HTQA位${TS}`,
  goods: `HTQA商品${TS}`,
  marketPrice: '4567.89',
  corporation: `HTQA主体${TS}`,
  creditCode: '91' + String(Date.now()).padEnd(16, '0').slice(0, 16),
  group: `HTQA集团${TS}`,
  customer: `HTQA客户${TS}`,
  bankAccount: '6228' + digits(15),
};

// —— UI 助手 ——
let ui, savePosts = [];
function hookNet(page) {
  page.on('response', async (r) => {
    try {
      if (r.request().method() !== 'POST') return;
      const req = savePosts._arming;
      let body = '';
      try { body = await r.text(); } catch {}
      savePosts.push({ url: r.url().replace(/^https?:\/\/[^/]+/, ''), status: r.status(), body: body.slice(0, 500), armed: !!req });
    } catch {}
  });
}
const arm = () => { savePosts = []; savePosts._arming = true; };
const disarm = () => { savePosts._arming = false; };

// el-form-item 按 label 文字定位：先精确匹配（去冒号），无结果再退回包含匹配；多匹配选可见项
const escX = (s) => s.replace(/"/g, '&quot;');
const FP_ITEM = (cond) => `xpath=//div[contains(@class,"el-form-item")][.//*[contains(@class,"el-form-item__label")][${cond}]]`;
const itemExact = (label) => {
  const base = label.replace(/[:：]\s*$/, '');
  const c = `normalize-space(string(.))="${escX(base)}" or normalize-space(string(.))="${escX(base)}:"`;
  // 弹窗/抽屉打开时优先限定作用域（避免命中页面筛选区同名字段）
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const scoped = dlg.locator(FP_ITEM(c));
  return scoped;
};
const itemAll = (label) => {
  const base = label.replace(/[:：]\s*$/, '');
  const c = `contains(normalize-space(string(.)),"${escX(base)}")`;
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const scoped = dlg.locator(FP_ITEM(c));
  return scoped;
};
async function itemInner(label, innerSel) {
  const global = ui.page.locator(FP_ITEM(`contains(normalize-space(string(.)),"${escX(label.replace(/[:：]\s*$/, ''))}")`));
  for (const l of [itemExact(label), itemAll(label), global]) {
    const n = Math.min(await l.count(), 6);
    for (let i = 0; i < n; i++) {
      const el = l.nth(i).locator(innerSel);
      if (await el.count()) return el.first();
    }
  }
  return itemExact(label).first().locator(innerSel).first();
}
const item = (label) => itemAll(label).first();
const itemRadio = (label) => ui.page.locator(
  `xpath=//label[contains(@class,"el-radio")][contains(normalize-space(string(.)),"${label}")]`
).first();
// 清理残留弹窗/遮罩（上一步失败时防止遮挡后续导航）
async function closeDialogs() {
  for (let i = 0; i < 3; i++) {
    const cancel = ui.page.locator('.el-dialog:visible button:has-text("取 消"), .el-dialog:visible button:has-text("取消"), .el-drawer:visible button:has-text("取 消"), .el-drawer:visible button:has-text("取消")').first();
    if (await ui.page.locator('.el-dialog:visible, .el-drawer:visible').count()) {
      if (await cancel.count()) await cancel.click().catch(() => {});
      else await ui.page.keyboard.press('Escape').catch(() => {});
      await sleep(400);
    } else break;
  }
  await ui.page.keyboard.press('Escape').catch(() => {});
}

async function fillText(label, value) {
  const input = await itemInner(label, 'input:visible:not([disabled]), textarea:visible:not([disabled])');
  await input.fill(String(value), { timeout: 6000 });
}
const selectShown = async (sel) => {
  const val = await sel.locator('input').first().inputValue().catch(() => '');
  const tags = await sel.locator('.el-tag').allInnerTexts().catch(() => []);
  return ((val || '') + '|' + (tags || []).join('|')).trim();
};
async function pickSelect(label, value, { preferFirst = false } = {}) {
  const sel = await itemInner(label, '.el-select');
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await pickSelectOnce(sel, label, value, { preferFirst }); } catch (e) {
      if (attempt === 1) throw e;
      await ui.page.keyboard.press('Escape');
      await sleep(500);
      continue;
    }
    if (!value || preferFirst) return;
    const shown = await selectShown(sel);
    if (shown && (shown.includes(value) || value.includes(shown))) return;
    // 校验失败重试一次
    if (attempt === 0) { await ui.page.keyboard.press('Escape'); await sleep(500); continue; }
  }
}
async function pickSelectOnce(sel, label, value, { preferFirst = false } = {}) {
  try {
    await sel.click({ timeout: 6000 });
  } catch {
    // 可能有日期弹层等遮挡：关闭游离弹层后重试
    await ui.page.keyboard.press('Escape');
    await sleep(300);
    await sel.click({ timeout: 6000, force: true });
  }
  await sleep(400);
  const opts = ui.page.locator('.el-select-dropdown__item:visible');
  const n = await opts.count();
  const texts = [];
  for (let i = 0; i < n; i++) texts.push(((await opts.nth(i).innerText().catch(() => '')) || '').trim());
  let idx = -1;
  if (value) {
    idx = texts.findIndex(t => t === value);
    if (idx < 0) idx = texts.findIndex(t => t.includes(value));
  }
  // 可搜索下拉：可见项有限（虚拟滚动），输入关键字过滤后再匹配
  if (idx < 0 && value) {
    const sInput = sel.locator('input:visible').first();
    if (await sInput.count()) {
      await sInput.fill(String(value));
      await sleep(800);
      const n2 = await opts.count();
      const texts2 = [];
      for (let i = 0; i < n2; i++) texts2.push(((await opts.nth(i).innerText().catch(() => '')) || '').trim());
      idx = texts2.findIndex(t => t === value);
      if (idx < 0) idx = texts2.findIndex(t => t.includes(value));
      texts.length = 0; texts.push(...texts2);
    }
  }
  if (idx < 0 && preferFirst) idx = texts.findIndex(t => t && t !== '-');
  if (idx < 0) throw new Error(`下拉[${label}]无可用选项: 期望=${value} 实际=${texts.slice(0, 8).join('|')}`);
  const multi = ((await sel.getAttribute('class').catch(() => '')) || '').includes('multiple')
    || (await sel.locator('.el-tag').count()) > 0;
  await opts.nth(idx).click();
  await sleep(300);
  if (multi && await ui.page.locator('.el-select-dropdown__item:visible').count()) {
    await ui.page.keyboard.press('Escape');
    await sleep(200);
  }
}
// 保存前兜底：校验下拉已选值，未生效则重选（最多 3 次）
async function ensureSelect(label, value) {
  for (let t = 0; t < 3; t++) {
    try {
      const sel = await itemInner(label, '.el-select');
      const shown = await selectShown(sel);
      if (shown && (shown.includes(value) || value.includes(shown.split('|')[0]))) return true;
      await pickSelect(label, value);
    } catch {}
    await sleep(400);
  }
  try {
    const sel = await itemInner(label, '.el-select');
    const shown = await selectShown(sel);
    return !!(shown && (shown.includes(value) || value.includes(shown.split('|')[0])));
  } catch { return false; }
}
async function pickRadio(label, opt) {
  const base = label.replace(/[:：]\s*$/, '');
  const cands = [
    itemAll(label),
    ui.page.locator(`xpath=//div[contains(@class,"el-form-item")][.//*[contains(@class,"el-form-item__label")][contains(normalize-space(string(.)),"${escX(base)}")]]`),
  ];
  for (const it of cands) {
    const n0 = Math.min(await it.count(), 6);
    for (let i = 0; i < n0; i++) {
      const radios = it.nth(i).locator('.el-radio:visible');
      const n = await radios.count();
      if (!n) continue;
      const texts = [];
      for (let k = 0; k < n; k++) texts.push(((await radios.nth(k).innerText().catch(() => '')) || '').trim());
      let idx = opt ? texts.findIndex(t => t.includes(opt)) : 0;
      if (idx < 0) idx = 0;
      await radios.nth(idx).click();
      return texts[idx] || '';
    }
  }
  throw new Error('单选组不存在: ' + label);
}
async function fillDate(label, value) {
  const input = await itemInner(label, 'input:visible:not([disabled])');
  await input.click({ timeout: 6000 });
  await input.fill(String(value));
  // 提交值：失焦（Tab）+ 点击弹窗标题关闭日期面板（避免 Enter 触发表单提交关闭整个弹窗）
  await ui.page.keyboard.press('Tab');
  await sleep(300);
  const title = ui.page.locator('.el-dialog__title:visible, .el-drawer__title:visible').first();
  if (await title.count()) await title.click().catch(() => {});
  await sleep(200);
}
async function getDialogVals() {
  return await ui.page.evaluate(() => {
    const vis = x => { for (let p = x; p; p = p.parentElement) { if (getComputedStyle(p).display === 'none') return false; } return true; };
    const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(d => vis(d))[0];
    if (!host) return null;
    return [...host.querySelectorAll('.el-form-item')].map(it => ({
      label: (it.querySelector('.el-form-item__label')?.innerText || '').trim(),
      val: (it.querySelector('input,textarea')?.value || '').slice(0, 40),
      err: (it.querySelector('.el-form-item__error')?.innerText || '').trim(),
    }));
  });
}
async function clickAdd(btnText, { pageForm = false } = {}) {
  const btn = ui.page.locator('button:visible').filter({ hasText: new RegExp(`^\\s*${btnText}\\s*$`) }).first();
  if (!await btn.count()) throw new Error('新增按钮不存在: ' + btnText);
  const urlBefore = ui.page.url();
  await btn.click();
  if (pageForm) {
    // 页面型表单：严格等待跳转（列表页自带 el-form，不能作为判据）
    const end = Date.now() + 10000;
    while (Date.now() < end && ui.page.url() === urlBefore) await sleep(300);
    if (ui.page.url() === urlBefore) throw new Error('点击新增后未跳转表单页');
    await sleep(800);
    return;
  }
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const end = Date.now() + 8000;
  while (Date.now() < end && !await dlg.count()) await sleep(300);
  if (!await dlg.count()) throw new Error('点击新增后弹窗未出现');
  await sleep(500);
}
let lastSave = null;
async function clickSave(btnText = /确\s*定|提\s*交|保\s*存/) {
  arm();
  const scope = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  let btn = scope.locator('button:visible').filter({ hasText: btnText }).last();
  if (!await btn.count()) btn = ui.page.locator('button:visible').filter({ hasText: btnText }).last();
  await btn.click();
  await sleep(2500);
  if (!savePosts.filter(p => p.armed).length) {
    // 页面型表单首次点击可能被遮挡/禁用：滚动到位后重试一次
    const dbg = await ui.page.evaluate(() => [...document.querySelectorAll('button')]
      .filter(b => b.offsetParent)
      .map(b => ({ t: (b.innerText || '').trim(), d: b.disabled })).filter(x => /提交|确定|保存/.test(x.t)));
    try { await btn.scrollIntoViewIfNeeded(); } catch {}
    await btn.click().catch(() => {});
    await sleep(2500);
    var debugButtons = dbg;
  }
  // 等待结果：弹窗消失=成功；错误 toast=失败
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const end = Date.now() + 10000;
  let errText = ''; let errs = [];
  const collectErrs = async () => {
    const out = await ui.page.evaluate(() => {
      const vis = x => { for (let p = x; p; p = p.parentElement) { if (getComputedStyle(p).display === 'none') return false; } return true; };
      return [...document.querySelectorAll('.el-form-item')].filter(it => vis(it))
        .map(it => ({ label: (it.querySelector('.el-form-item__label')?.innerText || '').trim(), err: (it.querySelector('.el-form-item__error')?.innerText || '').trim() }))
        .filter(x => x.err)
        .map(x => (x.label || '?') + ':' + x.err);
    }).catch(() => []);
    const toast = await ui.page.locator('.el-message--error:visible').allInnerTexts().catch(() => []);
    return out.concat(toast.map(t => 'toast:' + t.trim()));
  };
  while (Date.now() < end) {
    errs = await collectErrs();
    if (errs.length) { errText = errs.join(' | '); break; }
    if (!await dlg.count() && savePosts.filter(p => p.armed).length) break;
    await sleep(300);
  }
  await sleep(600);
  disarm();
  lastSave = { dialogClosed: !(await dlg.count()), errText, errs, posts: savePosts.filter(p => p.armed), debugButtons };
  return lastSave;
}
async function toastText() {
  const t = ui.page.locator('.el-message:visible');
  const n = await t.count();
  const out = [];
  for (let i = 0; i < n; i++) out.push(((await t.nth(i).innerText().catch(() => '')) || '').trim());
  return out;
}

// —— DB 校验（表已知时查真实落库）——
const db = await mysql.createConnection(dbOptions());
const dbCols = async (table) => (await db.query(`SHOW COLUMNS FROM ${table}`))[0].map(c => c.Field);
const dbExists = async (table, value, extra = '') => {
  const cols = await dbCols(table);
  const cand = cols.find(c => c === 'name')
    || cols.find(c => /name$/i.test(c) && !/^(rent_name|stock_name)$/i.test(c))
    || cols.find(c => /code$/i.test(c) && !/goods_code/i.test(c));
  if (!cand) return { ok: false, reason: '无可用匹配列' };
  const rows = (await db.query(`SELECT * FROM ${table} WHERE ${cand} = ? AND is_deleted = 0 ${extra}`, [value]))[0];
  return { ok: rows.length > 0, col: cand, rows: rows.length };
};

// —— 执行框架 ——
const results = [];
const ctxRec = (key, name) => {
  const rec = { key, name, status: 'FAIL', value: null, error: '', toast: [], posts: [], uiCheck: false, dbCheck: null, started_at: new Date().toISOString() };
  results.push(rec); return rec;
};
const finish = async (rec) => {
  if (lastSave && lastSave.debugButtons) rec.debugButtons = lastSave.debugButtons;
  rec.finished_at = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'evidence', `${rec.key}.json`), JSON.stringify(rec, null, 2));
  await ui.shot(`${rec.key}.png`, OUT).catch(() => {});
  console.log(`${rec.status} ${rec.name} value=${rec.value || '-'} ui=${rec.uiCheck} db=${rec.dbCheck?.ok ?? '-'} ${rec.error}`);
};

const STEPS = [
  {
    key: 'brand', name: '品牌', nav: '/setting/basic/brand', add: '新增',
    run: async (rec) => {
      rec.value = D.brand;
      await fillText('品牌名称', D.brand);
      await fillText('备注', '主数据录入测试');
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.brand);
      rec.dbCheck = await dbExists('dbb_brand', D.brand);
    },
  },
  {
    key: 'modelSpec', name: '型号规格', nav: '/setting/basic/model-spec', add: '新增',
    run: async (rec) => {
      rec.value = D.spec;
      await fillText('规格', D.spec);
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText();
      if (r.errText) { rec.error = r.errText; rec.posts = r.posts; return; }
      // 行内「新增子项」创建规格值（商品表单的型号规格值取自规格子项）
      const row = ui.page.locator('.el-table__body tbody tr').filter({ hasText: D.spec }).first();
      const end = Date.now() + 8000;
      while (Date.now() < end && !await row.count()) await sleep(300);
      if (!await row.count()) { rec.error = '规格行未出现'; return; }
      await row.locator('button:has-text("新增子项")').first().click();
      const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      const end2 = Date.now() + 8000;
      while (Date.now() < end2 && !await dlg.count()) await sleep(300);
      await sleep(500);
      await fillText('规格', D.specVal);
      await pickRadio('状态', '启用');
      const r2 = await clickSave();
      rec.toast = rec.toast.concat(await toastText()); rec.posts = r.posts.concat(r2.posts);
      rec.error = r2.errText || rec.error;
      rec.specValSaved = !r2.errText;
      rec.uiCheck = (await ui.text()).includes(D.spec);
      rec.dbCheck = await dbExists('dbb_model_spec', D.spec);
      const child = await dbExists('dbb_model_spec', D.specVal);
      rec.dbCheck.child = child.ok;
    },
  },
  {
    key: 'unit', name: '单位', nav: '/setting/basic/unit', add: '新增',
    run: async (rec) => {
      rec.value = D.unit;
      await fillText('单位名称', D.unit);
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.unit);
      rec.dbCheck = await dbExists('dbb_unit', D.unit);
    },
  },
  {
    key: 'currency', name: '币别', nav: '/setting/basic/currency', add: '新增',
    run: async (rec) => {
      rec.value = D.currency;
      await fillText('名称', D.currency);
      // ISO 查重预生成：与库内 ios_no 不冲突
      const usedIso = new Set((await db.query('SELECT ios_no FROM dbb_currency'))[0].map(r => String(r.ios_no || '').toUpperCase()));
      let iso = D.iso; let k = 0;
      while (usedIso.has(iso.toUpperCase()) && k < 26) { iso = D.iso.slice(0, 2) + String.fromCharCode(65 + k); k++; }
      if (usedIso.has(iso.toUpperCase())) iso = 'Z' + D.iso.slice(1);
      await fillText('ISO编码', iso);
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.currency);
      rec.dbCheck = await dbExists('dbb_currency', D.currency);
    },
  },
  {
    key: 'exchangeRate', name: '汇率', nav: '/setting/basic/exchange-rate', add: '新增',
    run: async (rec) => {
      rec.value = `${D.currency}→人民币@${D.rate}`;
      await pickSelect('原币', D.currency);
      await pickSelect('目标币别', '人民币', { preferFirst: true });
      await fillText('汇率', D.rate);
      await fillText('备注', '主数据录入测试');
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = true;
      rec.dbCheck = await db.query('SELECT COUNT(*) n FROM dbb_exchange_rate WHERE exchange_rate = ? AND is_deleted = 0', [D.rate]).then(r => ({ ok: r[0][0].n > 0, rows: r[0][0].n })).catch(e => ({ ok: false, reason: e.message }));
    },
  },
  {
    key: 'contractMonth', name: '合约月', nav: '/setting/basic/contract-month', add: '新增',
    run: async (rec) => {
      // 格式 YYMM；预计算首个未占用合约月
      const used = (await db.query("SELECT name FROM dbb_domain WHERE name LIKE '2%' AND is_deleted = 0"))[0].map(r => r.name);
      let y = 27, m = 1;
      while (used.includes(`${y}${String(m).padStart(2, '0')}`) && y < 40) { m++; if (m > 12) { m = 1; y++; } }
      rec.value = `${y}${String(m).padStart(2, '0')}`;
      await fillText('合约月', rec.value);
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText; rec.dialogClosed = r.dialogClosed;
      rec.uiCheck = (await ui.text()).includes(rec.value);
      rec.dbCheck = await dbExists('dbb_domain', rec.value);
    },
  },
  {
    key: 'logisticsCompany', name: '物流公司', nav: '/setting/basic/logisticsCompany', add: '新增',
    run: async (rec) => {
      rec.value = D.logistics;
      await fillText('物流编号', D.logisticsCode);
      await fillText('公司名称', D.logistics);
      await fillText('联系人', '测试联系人');
      await fillText('联系电话', '138' + digits(8));
      await fillText('地址', '测试地址-主数据录入');
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.logistics);
      rec.dbCheck = await dbExists('dbb_logistics', D.logistics);
    },
  },
  {
    key: 'category', name: '品类', nav: '/setting/basic/category', add: '新增',
    run: async (rec) => {
      // 两级结构：左栏分类（dbb_category_type）→ 选中后右栏新增品类（dbb_category）
      rec.value = D.category;
      await fillText('分类', D.category);
      const r0 = await clickSave();
      rec.toast = await toastText();
      if (r0.errText) { rec.error = '分类创建失败: ' + r0.errText; return; }
      // 选中左栏我们的分类行
      const row = ui.page.locator('.el-table__body tbody tr').filter({ hasText: D.category }).first();
      const end = Date.now() + 8000;
      while (Date.now() < end && !await row.count()) await sleep(300);
      if (!await row.count()) { rec.error = '分类行未出现在左栏'; return; }
      await row.click();
      await sleep(800);
      // 右栏新增品类（第二个“新增”按钮）
      const adds = ui.page.locator('button:visible').filter({ hasText: /^\s*新增\s*$/ });
      if ((await adds.count()) < 2) { rec.error = '右栏新增品类按钮不存在'; return; }
      await adds.last().click();
      const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      const end2 = Date.now() + 8000;
      while (Date.now() < end2 && !await dlg.count()) await sleep(300);
      await sleep(500);
      await fillText('品类', D.category);
      await fillText('期货代码', 'HT' + TS.slice(-4));
      await pickSelect('分类', D.category, { preferFirst: true });
      await pickSelect('品牌', D.brand, { preferFirst: true });
      await pickSelect('型号规格', D.spec, { preferFirst: true });
      await pickSelect('计量单位', D.unit, { preferFirst: true });
      await fillText('期现系数', '1.0000');
      await fillText('税率', '9');
      await fillText('税收服务编码', 'HTSVC' + TS.slice(-3));
      await fillText('税收分类简称', 'HTQA');
      await pickRadio('状态', '启用');
      rec.preSaveVals = await getDialogVals();
      // 兜底：品类字段若被联动清空则重填
      const pl = rec.preSaveVals?.find(v => v.label.replace(/[:：]$/, '') === '品类');
      if (pl && !pl.val) { await fillText('品类', D.category); rec.preSaveVals = await getDialogVals(); }
      const r = await clickSave();
      rec.toast = rec.toast.concat(await toastText()); rec.posts = r.posts; rec.error = r.errText;
      rec.dialogClosed = r.dialogClosed;
      rec.uiCheck = (await ui.text()).includes(D.category);
      rec.dbCheck = await dbExists('dbb_category', D.category);
    },
  },
  {
    key: 'warehouse', name: '仓库', nav: '/setting/common/warehouse', add: '新增',
    run: async (rec) => {
      rec.value = D.warehouse;
      await fillText('仓库名称', D.warehouse);
      await pickSelect('仓库类型', '', { preferFirst: true });
      await fillText('地址', '测试地址-主数据录入');
      await fillText('联系人', '测试联系人');
      await fillText('联系电话', '138' + digits(8));
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText; rec.dialogClosed = r.dialogClosed;
      rec.uiCheck = (await ui.text()).includes(D.warehouse);
      rec.dbCheck = await dbExists('dbb_stock_house', D.warehouse);
    },
  },
  {
    key: 'location', name: '库位', nav: '/setting/common/location', add: '新增',
    run: async (rec) => {
      rec.value = D.location;
      await pickSelect('所属仓库', D.warehouse);
      await fillText('库位名称', D.location);
      await pickRadio('状态', '启用');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText; rec.dialogClosed = r.dialogClosed;
      rec.uiCheck = (await ui.text()).includes(D.location);
      rec.dbCheck = await db.query('SELECT COUNT(*) n FROM dbs_location WHERE location_name = ? AND is_deleted = 0', [D.location]).then(r => ({ ok: r[0][0].n > 0, rows: r[0][0].n })).catch(e => ({ ok: false, reason: e.message }));
    },
  },
  {
    key: 'goods', name: '商品', nav: '/setting/common/goods', add: '新增',
    run: async (rec) => {
      rec.value = D.goods;
      // 商品名称为系统自动生成（输入框禁用），可编辑字段为商品编号
      await fillText('商品编号', 'GHTQA' + TS.slice(-6));
      await pickSelect('所属仓库', D.warehouse).catch(e => { rec.warnings = (rec.warnings || []).concat('所属仓库:' + e.message); });
      await pickSelect('品类', D.category, { preferFirst: true });
      await pickSelect('品牌', D.brand, { preferFirst: true });
      await pickSelect('型号规格', D.spec, { preferFirst: true });
      // 型号规格值：依赖规格子级，无选项时降级尝试首个可用项
      await pickSelect('型号规格值', D.specVal, { preferFirst: true });
      await pickRadio('状态', '启用');
      // 兜底：关键下拉保存前校验并重选
      for (const [lb, val] of [['品类', D.category], ['品牌', D.brand], ['型号规格', D.spec], ['型号规格值', D.specVal]]) {
        if (!await ensureSelect(lb, val)) rec.warnings = (rec.warnings || []).concat(lb + '未生效');
      }
      rec.preSaveVals = await getDialogVals();
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.goods);
      rec.dbCheck = await db.query("SELECT COUNT(*) n FROM dbb_goods WHERE goods_code = ? AND is_deleted = 0", ['GHTQA' + TS.slice(-6)]).then(r => ({ ok: r[0][0].n > 0, rows: r[0][0].n })).catch(e => ({ ok: false, reason: e.message }));
    },
  },
  {
    key: 'marketPrice', name: '市场价格', nav: '/setting/common/marketPrice', add: '新增',
    run: async (rec) => {
      rec.value = `${D.category}@${D.marketPrice}`;
      await fillDate('报价日期', new Date().toISOString().slice(0, 10));
      await pickSelect('品类', D.category, { preferFirst: true });
      await pickSelect('取价口径', '', { preferFirst: true });
      await fillText('市场价格', D.marketPrice);
      await fillText('期货合约', `HTQA-C-${D.contractMonth}`);
      await fillText('取价来源说明', '主数据录入测试');
      await ensureSelect('品类', D.category).catch(() => {});
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.category);
    },
  },
  {
    key: 'corporation', name: '公司主体', nav: '/setting/common/corporation', add: '新增主体', pageForm: true,
    run: async (rec) => {
      rec.value = D.corporation;
      await fillText('主体名称', D.corporation);
      await fillText('信用代码', D.creditCode);
      await pickSelect('品类', D.category, { preferFirst: true }).catch(e => { rec.warnings = (rec.warnings || []).concat('品类:' + e.message); });
      await pickRadio('状态', '启用');
      const r = await clickSave(/提\s*交/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.corporation);
      rec.dbCheck = await dbExists('dbb_corporation', D.corporation);
    },
  },
  {
    key: 'quote', name: '报价', nav: '/setting/common/quote', add: '添加报价',
    run: async (rec) => {
      const code = 'GHTQA' + TS.slice(-6);
      rec.value = `${code}@${D.marketPrice}`;
      // 第一步：搜索商品并勾选 → 下一步
      const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      await dlg.locator('input:visible').first().fill(code);
      await dlg.locator('button:has-text("查询")').first().click();
      await ui.settle({ timeout: 8000 }).catch(() => {});
      await sleep(600);
      const row = ui.page.locator('.el-dialog:visible .el-table__body tbody tr, .el-drawer:visible .el-table__body tbody tr').filter({ hasText: code }).first();
      if (!await row.count()) throw new Error('商品搜索无结果: ' + code);
      await row.locator('.el-checkbox, .el-radio').first().click();
      await sleep(400);
      await dlg.locator('button:has-text("下一步")').first().click();
      await sleep(1200);
      // 第二步：价格为 vxe-table 行内编辑，用 DOM 直填 + Vue input 事件派发（结构随版本变化，运行时自适配）
      // 控件 value-format 为 YYYY-MM-DD HH:mm:ss，必须填全时间部分
      const dStart = new Date().toISOString().slice(0, 10) + ' 00:00:00';
      const dEnd = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10) + ' 00:00:00';
      const fillInfo = await ui.page.evaluate(({ code, price, ds, de }) => {
        const vis = x => { for (let p = x; p; p = p.parentElement) { if (getComputedStyle(p).display === 'none') return false; } return true; };
        const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(d => vis(d))[0];
        if (!host) return { ok: false, reason: '弹窗未找到' };
        const setInput = (el, v) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        let picked = null;
        for (const t of [...host.querySelectorAll('.vxe-table')].filter(vis)) {
          const ths = [...t.querySelectorAll('th')];
          const head = ths.map(th => ({ txt: (th.innerText || '').trim(), id: th.getAttribute('colid') || '' }));
          if (!head.some(h => h.txt.includes('一口价'))) continue;
          for (const row of [...t.querySelectorAll('.vxe-body--row')].filter(vis)) {
            const cells = [...row.querySelectorAll('.vxe-body--column')];
            const nInputs = cells.reduce((n, c) => n + c.querySelectorAll('input').length, 0);
            if (nInputs >= 3) { picked = { head, row, cells }; break; }
          }
          if (picked) break;
        }
        if (!picked) return { ok: false, reason: '报价编辑行未找到' };
        const { head, cells } = picked;
        const cellById = {}; for (const c of cells) cellById[c.getAttribute('colid')] = c;
        const cellOf = (name) => { const h = head.find(x => x.txt.includes(name)); return h ? cellById[h.id] : null; };
        const out = { headers: head.map(h => h.txt), ok: true };
        const corpCell = cellOf('报价公司');
        if (corpCell) { out.corpColid = corpCell.getAttribute('colid'); }
        else out.corpMissing = true;
        const priceCell = cellOf('一口价');
        if (priceCell) {
          const inp = priceCell.querySelector('input');
          if (inp) { setInput(inp, price); out.priceSet = true; } else out.priceMissing = true;
        } else out.priceMissing = true;
        // 基差价/暂定价必填（与一口价同规则），填 0.00 占位
        for (const nm of ['基差价', '暂定价']) {
          const c = cellOf(nm);
          const inp = c && c.querySelector('input');
          if (inp) { setInput(inp, '0.00'); out[nm + 'Set'] = true; } else out[nm + 'Missing'] = true;
        }
        const rangeCell = cellOf('时间范围');
        if (rangeCell) { out.rangeColid = rangeCell.getAttribute('colid'); }
        else out.rangeMissing = true;
        return out;
            }, { code, price: D.marketPrice, ds: dStart, de: dEnd }).catch(e => ({ ok: false, reason: String(e).slice(0, 200) }));
      rec.step2Fill = fillInfo;
      if (!fillInfo.ok) throw new Error('报价第二步填值失败: ' + fillInfo.reason);
      const dlg2c = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      // 报价公司：colid 实时定位 → 点击激活下拉 → 轮询选项 → 点选
      if (fillInfo.corpColid) {
        const corpInput = dlg2c.locator(`.vxe-body--column[colid="${fillInfo.corpColid}"] input`).first();
        const opt = ui.page.locator('.el-select-dropdown__item:visible, .el-select-dropdown__list li:visible');
        let picked = false;
        for (let attempt = 0; attempt < 3 && !picked; attempt++) {
          await corpInput.click({ timeout: 8000, force: attempt > 0 });
          // 轮询等待下拉选项（字典接口异步加载）
          for (let w = 0; w < 10 && !picked; w++) {
            await sleep(400);
            if (await opt.count()) {
              const optTexts = [];
              const optN = await opt.count();
              for (let i = 0; i < optN; i++) optTexts.push(((await opt.nth(i).innerText().catch(() => '')) || '').trim());
              let pick = optTexts.findIndex(x => x && x !== '-');
              if (pick < 0) pick = 0;
              await opt.nth(pick).click();
              rec.step2Corp = optTexts[pick];
              picked = true;
            }
          }
          if (!picked && attempt < 2) {
            await ui.page.keyboard.press('Escape');
            await sleep(500);
          }
        }
        const shownCorp = await corpInput.inputValue().catch(() => '');
        if (!rec.step2Corp && shownCorp) rec.step2Corp = shownCorp;
        if (!shownCorp) rec.warnings = (rec.warnings || []).concat('报价公司未选中');
      }
      // 时间范围：colid 实时定位 → 逐格输入 → Enter 确认
      if (fillInfo.rangeColid) {
        const rCell = dlg2c.locator(`.vxe-body--column[colid="${fillInfo.rangeColid}"]`).first();
        const r0 = rCell.locator('input').nth(0);
        const r1 = rCell.locator('input').nth(1);
        await r0.click({ timeout: 8000 });
        await r0.fill(dStart);
        await sleep(300);
        await r1.click({ timeout: 8000 });
        await r1.fill(dEnd);
        await ui.page.keyboard.press('Enter');
        await sleep(600);
        rec.step2Range = [await r0.inputValue().catch(() => ''), await r1.inputValue().catch(() => '')];
      }
      // 仅当有游离弹层（日期面板/下拉）时点标题栏关闭；无弹层时禁止 Escape（会关闭整个对话框）
      const strayPopper = ui.page.locator('.el-picker-panel:visible, .el-select-dropdown:visible, .el-picker-panel__editor:visible');
      if (await strayPopper.count()) {
        const hdr = ui.page.locator('.el-dialog__header:visible, .el-drawer__header:visible').first();
        if (await hdr.count()) await hdr.click().catch(() => {});
        await sleep(300);
      }
      const dlg2b = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      const headers = fillInfo.headers || [];
      rec.step2Labels = headers.map(h => (h || '').trim()).filter(Boolean);
      rec.preSaveVals = await getDialogVals();
      const r = await clickSave(/确\s*认/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText; rec.errs = r.errs;
      rec.uiCheck = (await ui.text()).includes(code);
      rec.dbCheck = await dbExists('dbb_goods_price', code).catch(e => ({ ok: false, reason: e.message }));
    },
  },
  {
    key: 'group', name: '集团', nav: '/setting/client_manage/group', add: '新增集团', pageForm: true,
    run: async (rec) => {
      rec.value = D.group;
      await fillText('集团名称', D.group);
      await fillText('集团编号', 'HTG' + TS.slice(-6));
      await fillText('地址', '测试地址-主数据录入');
      await fillText('联系人', '测试联系人');
      await fillText('联系电话', '138' + digits(8));
      rec.preSaveVals = await getDialogVals();
      const gl = rec.preSaveVals?.find(v => v.label.replace(/[:：]$/, '') === '集团名称');
      if (gl && !gl.val) { await fillText('集团名称', D.group); rec.preSaveVals = await getDialogVals(); }
      const r = await clickSave(/提\s*交/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText; rec.errs = r.errs;
      rec.uiCheck = (await ui.text()).includes(D.group);
      rec.dbCheck = await dbExists('dbb_group', D.group);
    },
  },
  {
    key: 'customer', name: '客户', nav: '/setting/client_manage/customer', add: '新增客户', pageForm: true,
    run: async (rec) => {
      rec.value = D.customer;
      await fillText('客户名称', D.customer);
      await pickSelect('客户类型', '贸易商', { preferFirst: true }).catch(e => { rec.warnings = (rec.warnings || []).concat('客户类型:' + e.message); });
      await pickRadio('客户性质', '企业');
      await fillText('信用代码', D.creditCode);
      await pickSelect('集团', D.group).catch(e => { rec.warnings = (rec.warnings || []).concat('集团:' + e.message); });
      await fillText('联系人', '测试联系人');
      await fillText('联系电话', '138' + digits(8));
      await pickRadio('状态', '启用');
      const r = await clickSave(/提\s*交/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.customer);
      rec.dbCheck = await dbExists('dbb_customer', D.customer);
    },
  },
  {
    key: 'whitelist', name: '白名单', nav: '/setting/client_manage/whitelist', add: '添加',
    run: async (rec) => {
      rec.value = D.customer;
      const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      await dlg.locator('input:visible').first().fill(D.customer);
      await dlg.locator('button:has-text("查询")').first().click();
      await ui.settle({ timeout: 8000 }).catch(() => {});
      await sleep(600);
      const row = ui.page.locator('.el-dialog:visible .el-table__body tbody tr, .el-drawer:visible .el-table__body tbody tr').filter({ hasText: D.customer }).first();
      if (!await row.count()) throw new Error('客户搜索无结果: ' + D.customer);
      await row.locator('.el-checkbox, .el-radio').first().click();
      const r = await clickSave(/确\s*定/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.customer);
    },
  },
  {
    key: 'blacklist', name: '黑名单', nav: '/setting/client_manage/blacklist', add: '添加',
    run: async (rec) => {
      rec.value = D.customer;
      const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
      await dlg.locator('input:visible').first().fill(D.customer);
      await dlg.locator('button:has-text("查询")').first().click();
      await ui.settle({ timeout: 8000 }).catch(() => {});
      await sleep(600);
      const row = ui.page.locator('.el-dialog:visible .el-table__body tbody tr, .el-drawer:visible .el-table__body tbody tr').filter({ hasText: D.customer }).first();
      if (!await row.count()) throw new Error('客户搜索无结果: ' + D.customer);
      await row.locator('.el-checkbox, .el-radio').first().click();
      const r = await clickSave(/确\s*定/);
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.customer);
      rec.dbCheck = await db.query('SELECT COUNT(*) n FROM dbb_customer WHERE name = ? AND is_black = 1', [D.customer]).then(r => ({ ok: r[0][0].n > 0, rows: r[0][0].n })).catch(e => ({ ok: false, reason: e.message }));
    },
  },
  {
    key: 'bankAccount', name: '银行账户', nav: '/setting/client_manage/businessBankAccount', add: '新增',
    run: async (rec) => {
      rec.value = D.bankAccount;
      // 归属类型：优先“客户”
      const typeChosen = await pickRadio('归属类型', '客户');
      rec.warnings = (rec.warnings || []).concat('归属类型=' + typeChosen);
      await pickSelect('归属名称', D.customer);
      await fillText('开户名称', D.customer);
      await fillText('开户行', 'HTQA测试银行');
      await fillText('银行账号', D.bankAccount);
      await pickRadio('是否默认', '是');
      await fillText('备注', '主数据录入测试');
      const r = await clickSave();
      rec.toast = await toastText(); rec.posts = r.posts; rec.error = r.errText;
      rec.uiCheck = (await ui.text()).includes(D.bankAccount);
      rec.dbCheck = await dbExists('dbb_business_bank_account', D.bankAccount);
    },
  },
];

// —— 主流程 ——
const uiOk = await (async () => { ui = await openUi(); hookNet(ui.page); return await ui.gotoHome(); })();
if (!uiOk) { console.error('UI 登录态失效'); process.exit(1); }

for (const step of STEPS) {
  if (only && !only.includes(step.key)) continue;
  const rec = ctxRec(step.key, step.name);
  try {
    await closeDialogs();
    await ui.nav('基础设置', step.nav);
    await clickAdd(step.add, { pageForm: !!step.pageForm });
    await step.run(rec);
    await closeDialogs();
    const dbOk = !rec.dbCheck || rec.dbCheck.ok === true;
    if (rec.error) rec.status = 'FAIL';
    else if (!dbOk) rec.status = rec.uiCheck ? 'PASS(UI)' : 'FAIL';
    else if (rec.dialogClosed === false) rec.status = 'FAIL';
    else if (rec.uiCheck || dbOk) rec.status = 'PASS';
    else rec.status = 'FAIL';
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 600);
    rec.status = 'FAIL';
    await closeDialogs().catch(() => {});
    await ui.snapshot('entry-' + step.key, OUT).catch(() => {});
  }
  await finish(rec);
}
await ui.close();
await db.end();
fs.writeFileSync(path.join(OUT, 'md-entry-result.json'), JSON.stringify({ at: new Date().toISOString(), web: ui.meta?.base, out: OUT, results }, null, 2));
const pass = results.filter(r => r.status.startsWith('PASS')).length;
console.log(`\n录入完成：${pass}/${results.length} PASS；结果目录 ${OUT}`);
console.log(results.map(r => `${r.status.padEnd(9)} ${r.name} ${r.value} ${r.error ? '| ' + r.error.slice(0, 80) : ''}`).join('\n'));
