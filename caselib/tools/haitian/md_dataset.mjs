// 海天 · HTAI-TEST-* 主数据前置数据集（幂等：已存在即跳过）
// 依据：cases/formal/TC-CT-001 等重写用例 preconditions：
//   主体 HTAI-TEST-主体、客户 HTAI-TEST-客户A、商品 HTAI-TEST-商品1/商品2、
//   启用中仓库 HTAI-TEST-仓库1/仓库2、业务员、币别(人民币·已有)、税率字典、客户业务线配置
// 顺序：品牌→规格(子项)→单位→分类/品类→仓库→主体→集团→客户(业务范围)→商品
// 用法：CASELIB_PROFILE=haitian-full node tools/haitian/md_dataset.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { openUi } from '../regression/ui_layer.mjs';
import { dbOptions } from '../lib/config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'md_dataset_result.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const D = {
  brand: 'HTAI-TEST-品牌',
  spec: 'HTAI-TEST-规格',
  specVal: 'HTAI-TEST-规格值',
  unit: 'HTAI-TEST-单位',
  categoryType: 'HTAI-TEST-分类',
  category: 'HTAI-TEST-品类',
  wh1: 'HTAI-TEST-仓库1',
  wh2: 'HTAI-TEST-仓库2',
  corp: 'HTAI-TEST-主体',
  corpCredit: '91310000HTAI00001A',
  group: 'HTAI-TEST-集团',
  groupCode: 'HTGTEST01',
  customer: 'HTAI-TEST-客户A',
  custCredit: '91310000HTAI00002A',
  goods1: 'HTAI-TEST-商品1',
  goods2: 'HTAI-TEST-商品2',
};

const db = await mysql.createConnection(dbOptions());
const dbOne = async (sql, p) => (await db.query(sql, p))[0];
const exists = async (table, col, val) => {
  try { return (await dbOne(`SELECT COUNT(*) n FROM ${table} WHERE \`${col}\`=? AND is_deleted=0`, [val]))[0].n > 0; }
  catch { return false; }
};

// —— UI 助手（与 md_entry 同口径）——
let ui;
const escX = (s) => s.replace(/"/g, '&quot;');
const FP_ITEM = (cond) => `xpath=//div[contains(@class,"el-form-item")][.//*[contains(@class,"el-form-item__label")][${cond}]]`;
const itemExact = (label) => {
  const base = label.replace(/[:：]\s*$/, '');
  return ui.page.locator('.el-dialog:visible, .el-drawer:visible').locator(FP_ITEM(`normalize-space(string(.))="${escX(base)}" or normalize-space(string(.))="${escX(base)}:"`));
};
const itemAll = (label) => {
  const base = label.replace(/[:：]\s*$/, '');
  return ui.page.locator('.el-dialog:visible, .el-drawer:visible').locator(FP_ITEM(`contains(normalize-space(string(.)),"${escX(base)}")`));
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
  try { await sel.click({ timeout: 6000 }); }
  catch { await ui.page.keyboard.press('Escape'); await sleep(300); await sel.click({ timeout: 6000, force: true }); }
  await sleep(400);
  const opts = ui.page.locator('.el-select-dropdown__item:visible');
  let idx = -1, texts = [];
  const scan = async () => {
    const n = await opts.count(); const t = [];
    for (let i = 0; i < n; i++) t.push(((await opts.nth(i).innerText().catch(() => '')) || '').trim());
    return t;
  };
  texts = await scan();
  if (value) { idx = texts.findIndex(t => t === value); if (idx < 0) idx = texts.findIndex(t => t.includes(value)); }
  if (idx < 0 && value) {
    const sInput = sel.locator('input:visible').first();
    if (await sInput.count()) {
      await sInput.fill(String(value)); await sleep(800);
      texts = await scan();
      idx = texts.findIndex(t => t === value); if (idx < 0) idx = texts.findIndex(t => t.includes(value));
    }
  }
  if (idx < 0 && preferFirst) idx = texts.findIndex(t => t && t !== '-');
  if (idx < 0) { await ui.page.keyboard.press('Escape'); throw new Error(`下拉[${label}]无可用选项: ${texts.slice(0, 6).join('|')}`); }
  const multi = (await sel.locator('.el-tag').count()) > 0;
  await opts.nth(idx).click();
  await sleep(300);
  if (multi && await ui.page.locator('.el-select-dropdown__item:visible').count()) { await ui.page.keyboard.press('Escape'); await sleep(200); }
}
async function pickRadio(label, opt) {
  const it = await itemInner(label, '.el-radio:visible');
  await it.filter({ hasText: opt }).first().click().catch(async () => { await it.first().click(); });
}
async function clickAdd(btnText) {
  const btn = ui.page.locator('button:visible').filter({ hasText: new RegExp(`^\\s*${btnText}\\s*$`) }).first();
  await btn.click({ timeout: 8000 });
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const end = Date.now() + 8000;
  while (Date.now() < end && !await dlg.count()) await sleep(300);
  await sleep(500);
}
async function clickSave(btnText = /确\s*定|提\s*交/) {
  const scope = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  let btn = scope.locator('button:visible').filter({ hasText: btnText }).last();
  if (!await btn.count()) btn = ui.page.locator('button:visible').filter({ hasText: btnText }).last();
  await btn.click();
  const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
  const end = Date.now() + 8000;
  let errText = '';
  while (Date.now() < end) {
    const err = ui.page.locator('.el-message--error:visible, .el-form-item__error:visible');
    if (await err.count()) { errText = (await err.first().innerText().catch(() => '')).trim(); break; }
    if (!await dlg.count()) break;
    await sleep(300);
  }
  await sleep(400);
  return { dialogClosed: !(await dlg.count()), errText };
}
async function closeDialogs() {
  for (let i = 0; i < 3; i++) {
    if (!await ui.page.locator('.el-dialog:visible, .el-drawer:visible').count()) break;
    const cancel = ui.page.locator('.el-dialog:visible button:has-text("取 消"), .el-dialog:visible button:has-text("取消"), .el-drawer:visible button:has-text("取 消"), .el-drawer:visible button:has-text("取消")').first();
    if (await cancel.count()) await cancel.click().catch(() => {});
    else await ui.page.keyboard.press('Escape').catch(() => {});
    await sleep(400);
  }
}
// 页面型表单导航（新增集团/客户/主体跳转独立页）
async function clickAddPage(btnText) {
  const urlBefore = ui.page.url();
  const btn = ui.page.locator('button:visible').filter({ hasText: new RegExp(`^\\s*${btnText}\\s*$`) }).first();
  await btn.click({ timeout: 8000 });
  const end = Date.now() + 10000;
  while (Date.now() < end && ui.page.url() === urlBefore) await sleep(300);
  await sleep(800);
}

// —— 执行 ——
const results = [];
const rec = (key, name) => { const r = { key, name, status: 'SKIP', detail: '' }; results.push(r); return r; };
const done = async () => {
  await ui.shot('dataset.png', OUT.replace(/\.json$/, '')).catch(() => {});
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
};

ui = await openUi();
if (!await ui.gotoHome()) { console.error('UI 登录态失效'); process.exit(1); }
console.log('UI ready');

// 1 品牌
if (await exists('dbb_brand', 'name', D.brand)) results.push({ key: 'brand', name: '品牌', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('brand', '品牌');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/basic/brand');
    await clickAdd('新增'); await fillText('品牌名称', D.brand); await fillText('备注', '测试前置数据'); await pickRadio('状态', '启用');
    const sv = await clickSave();
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 2 规格 + 子项
if (await exists('dbb_model_spec', 'name', D.specVal)) results.push({ key: 'spec', name: '规格+子项', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('spec', '规格+子项');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/basic/model-spec');
    await clickAdd('新增'); await fillText('规格', D.spec); await pickRadio('状态', '启用');
    const sv = await clickSave();
    if (sv.errText) throw new Error('规格: ' + sv.errText);
    const row = ui.page.locator('.el-table__body tbody tr').filter({ hasText: D.spec }).first();
    const end = Date.now() + 8000;
    while (Date.now() < end && !await row.count()) await sleep(300);
    await row.locator('button:has-text("新增子项")').first().click();
    const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
    const end2 = Date.now() + 8000;
    while (Date.now() < end2 && !await dlg.count()) await sleep(300);
    await sleep(400);
    await fillText('规格', D.specVal); await pickRadio('状态', '启用');
    const sv2 = await clickSave();
    r.status = sv2.errText ? 'FAIL' : 'OK'; r.detail = sv2.errText || '已创建(含子项)';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 3 单位
if (await exists('dbb_unit', 'name', D.unit)) results.push({ key: 'unit', name: '单位', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('unit', '单位');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/basic/unit');
    await clickAdd('新增'); await fillText('单位名称', D.unit); await pickRadio('状态', '启用');
    const sv = await clickSave();
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 4 分类+品类（两级）
if (await exists('dbb_category', 'name', D.category)) results.push({ key: 'category', name: '品类', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('category', '品类');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/basic/category');
    await clickAdd('新增'); await fillText('分类', D.categoryType);
    const sv0 = await clickSave();
    if (sv0.errText) throw new Error('分类: ' + sv0.errText);
    const row = ui.page.locator('.el-table__body tbody tr').filter({ hasText: D.categoryType }).first();
    const end = Date.now() + 8000;
    while (Date.now() < end && !await row.count()) await sleep(300);
    await row.click(); await sleep(800);
    const adds = ui.page.locator('button:visible').filter({ hasText: /^\s*新增\s*$/ });
    await adds.last().click();
    const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
    const end2 = Date.now() + 8000;
    while (Date.now() < end2 && !await dlg.count()) await sleep(300);
    await sleep(500);
    await fillText('品类', D.category);
    await fillText('期货代码', 'HTT1');
    await pickSelect('分类', D.categoryType, { preferFirst: true });
    await pickSelect('品牌', D.brand, { preferFirst: true });
    await pickSelect('型号规格', D.spec, { preferFirst: true });
    await pickSelect('计量单位', D.unit, { preferFirst: true });
    await fillText('期现系数', '1.0000');
    await fillText('税率', '9');
    await fillText('税收服务编码', 'HTSVC1');
    await fillText('税收分类简称', 'HTAI');
    await pickRadio('状态', '启用');
    const sv = await clickSave();
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 5 仓库 ×2
for (const wh of [D.wh1, D.wh2]) {
  if (await exists('dbb_stock_house', 'name', wh)) { results.push({ key: 'wh', name: wh, status: 'SKIP', detail: '已存在' }); continue; }
  const r = rec('wh', wh);
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/common/warehouse');
    await clickAdd('新增');
    await fillText('仓库名称', wh);
    await pickSelect('仓库类型', '', { preferFirst: true });
    await fillText('地址', '测试地址-前置数据');
    await fillText('联系人', '测试联系人');
    await fillText('联系电话', '13800001111');
    const sv = await clickSave();
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 6 公司主体（页面型表单）
if (await exists('dbb_corporation', 'corporation_name', D.corp)) results.push({ key: 'corp', name: '主体', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('corp', '主体');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/common/corporation');
    await clickAddPage('新增主体');
    await fillText('主体名称', D.corp);
    await fillText('信用代码', D.corpCredit);
    await pickSelect('品类', D.category, { preferFirst: true }).catch(() => {});
    await pickRadio('状态', '启用');
    const sv = await clickSave(/提\s*交/);
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 7 集团（页面型表单，集团编号/地址必填）
if (await exists('dbb_group', 'group_name', D.group)) results.push({ key: 'group', name: '集团', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('group', '集团');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/client_manage/group');
    await clickAddPage('新增集团');
    await fillText('集团名称', D.group);
    await fillText('集团编号', D.groupCode);
    await fillText('地址', '测试地址-前置数据');
    await fillText('联系人', '测试联系人');
    await fillText('联系电话', '13800001112');
    const sv = await clickSave(/提\s*交/);
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || '已创建';
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 8 客户（页面型表单 + 集团 + 业务范围改绑主体/品类）
if (await exists('dbb_customer', 'customer_name', D.customer)) results.push({ key: 'customer', name: '客户', status: 'SKIP', detail: '已存在' });
else {
  const r = rec('customer', '客户');
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/client_manage/customer');
    await clickAddPage('新增客户');
    await fillText('客户名称', D.customer);
    await pickSelect('客户类型', '贸易商', { preferFirst: true }).catch(() => {});
    await pickRadio('客户性质', '企业');
    await fillText('信用代码', D.custCredit);
    // 集团：可搜索下拉，输入过滤后选择
    const grpSel = await itemInner('集团', '.el-select');
    await grpSel.click({ timeout: 6000 });
    await sleep(400);
    await grpSel.locator('input:visible').first().fill(D.group);
    await sleep(800);
    const gOpts = ui.page.locator('.el-select-dropdown__item:visible');
    const gN = await gOpts.count();
    let gHit = -1;
    for (let i = 0; i < gN; i++) if (((await gOpts.nth(i).innerText().catch(() => '')) || '').includes(D.group)) { gHit = i; break; }
    if (gHit < 0) throw new Error('集团下拉无 HTAI-TEST-集团');
    await gOpts.nth(gHit).click();
    await fillText('联系人', '测试联系人');
    await fillText('联系电话', '13800001113');
    await pickRadio('状态', '启用');
    // 业务范围默认行改绑：公司主体→HTAI-TEST-主体、品类→HTAI-TEST-品类
    try {
      const scope = ui.page.locator('.el-form:visible').filter({ hasText: '业务范围' }).first();
      const row = scope.locator('.el-table__body tbody tr').first();
      const cellSels = row.locator('.el-select');
      const n = await cellSels.count();
      for (let i = 0; i < n; i++) {
        const cur = (await cellSels.nth(i).innerText().catch(() => '')) || '';
        const target = /主体|公司/.test(cur) || i === 0 ? D.corp : null;
        // 单元格内 select 的可选文案无法预判，按列顺序：0=公司主体 1=采销类型 2=品类
        if (i === 0 || n >= 3 && i === 2) {
          await cellSels.nth(i).click();
          await sleep(500);
          const opts = ui.page.locator('.el-select-dropdown__item:visible');
          const oN = await opts.count();
          const want = i === 0 ? D.corp : D.category;
          let hit = -1;
          for (let k = 0; k < oN; k++) if (((await opts.nth(k).innerText().catch(() => '')) || '').includes(want)) { hit = k; break; }
          await opts.nth(hit >= 0 ? hit : 0).click();
          await sleep(300);
        }
      }
      r.detail = '业务范围已改绑';
    } catch (e2) { r.detail = '业务范围改绑失败(不影响建档): ' + String(e2.message || e2).slice(0, 120); }
    const sv = await clickSave(/提\s*交/);
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || (r.detail || '已创建');
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

// 下拉兜底：校验已选值，未生效重选（最多 3 次）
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
  return false;
}

// 9 商品 ×2
for (const g of [D.goods1, D.goods2]) {
  const gCode0 = g.endsWith('1') ? 'GHTAI0001' : 'GHTAI0002';
  if (await exists('dbb_goods', 'goods_code', gCode0)) { results.push({ key: 'goods', name: g, status: 'SKIP', detail: '已存在' }); continue; }
  const r = rec('goods', g);
  try {
    await closeDialogs(); await ui.nav('基础设置', '/setting/common/goods');
    await clickAdd('新增');
    const code = gCode0;
    await fillText('商品编号', code);
    // 型号规格→型号规格值：值选择会级联清空型号规格模型，选完值后必须重选型号规格（实测行为）
    const dlg = ui.page.locator('.el-dialog:visible, .el-drawer:visible');
    const itemOf = (label) => dlg.locator(`xpath=//div[contains(@class,"el-form-item")][.//*[contains(@class,"el-form-item__label")][normalize-space(string(.))="${label}" or normalize-space(string(.))="${label}:"]]`).first();
    const selPick = async (label, text, { filter = true } = {}) => {
      const sel = itemOf(label).locator('.el-select').first();
      await sel.click({ timeout: 6000 });
      await sleep(500);
      const inp = sel.locator('input:visible').first();
      if (filter && await inp.count()) { await inp.fill(text); await sleep(700); }
      const opts = ui.page.locator('.el-select-dropdown__item:visible');
      const n = await opts.count();
      let idx = -1;
      for (let i = 0; i < n; i++) if (((await opts.nth(i).innerText().catch(() => '')) || '').trim() === text) { idx = i; break; }
      if (idx < 0) idx = 0;
      await opts.nth(idx).click();
      await sleep(500);
    };
    r.steps=(r.steps||[]).concat('仓库');
    await pickSelect('所属仓库', D.wh1, { preferFirst: true }).catch(e => { r.detail = '仓库ERR:' + String(e.message||e).slice(0, 80); });
    r.steps=(r.steps||[]).concat('品类');
    await selPick('品类', D.category, { filter: false });
    r.steps=(r.steps||[]).concat('品牌');
    await selPick('品牌', D.brand);
    r.steps=(r.steps||[]).concat('规格');
    await selPick('型号规格', D.spec);
    r.steps=(r.steps||[]).concat('预保存');
    // 实测序列：选规格后先点一次保存（触发规格值必填校验，规格模型不会被清），再选规格值，再保存
    await dlg.locator('button:visible').filter({ hasText: /确\s*定/ }).last().click();
    await sleep(1200);
    r.steps=(r.steps||[]).concat('规格值');
    // 预保存可能清掉规格模型：为空则重选
    let specNow = await itemOf('型号规格').locator('input').first().inputValue().catch(() => '');
    if (!specNow) await selPick('型号规格', D.spec);
    await selPick('型号规格值', D.specVal);
    specNow = await itemOf('型号规格').locator('input').first().inputValue().catch(() => '');
    if (!specNow) await selPick('型号规格', D.spec);
    r.steps=(r.steps||[]).concat('终验');
    await itemOf('状态').locator('.el-radio').filter({ hasText: '启用' }).first().click({ force: true }).catch(() => {});
    await sleep(300);
    // 终验：两个下拉都必须有值
    const specShown = await itemOf('型号规格').locator('input').first().inputValue().catch(() => '');
    const valShown = await itemOf('型号规格值').locator('input').first().inputValue().catch(() => '');
    if (!specShown || !valShown) throw new Error(`规格下拉未生效 spec=${specShown} value=${valShown}`);
    r.preSave = await ui.page.evaluate(() => {
      const vis = x => { for (let p = x; p; p = p.parentElement) { if (getComputedStyle(p).display === 'none') return false; } return true; };
      const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(d => vis(d))[0];
      if (!host) return null;
      return [...host.querySelectorAll('.el-form-item')].map(it => ({
        label: (it.querySelector('.el-form-item__label')?.innerText || '').trim(),
        val: (it.querySelector('input,textarea')?.value || '').slice(0, 24),
        err: (it.querySelector('.el-form-item__error')?.innerText || '').trim(),
      }));
    });
    const sv = await clickSave();
    r.status = sv.errText ? 'FAIL' : 'OK'; r.detail = sv.errText || `已创建(${code})`;
  } catch (e) { r.status = 'FAIL'; r.detail = String(e.message || e).slice(0, 200); }
}

await ui.close();
await done();

// DB 终验
const final = {};
for (const [t, c, v] of [
  ['dbb_brand', 'name', D.brand], ['dbb_model_spec', 'name', D.specVal], ['dbb_unit', 'name', D.unit],
  ['dbb_category', 'name', D.category], ['dbb_stock_house', 'name', D.wh1], ['dbb_stock_house', 'name', D.wh2],
  ['dbb_corporation', 'corporation_name', D.corp], ['dbb_group', 'group_name', D.group],
  ['dbb_customer', 'customer_name', D.customer], ['dbb_goods', 'goods_code', 'GHTAI0001'], ['dbb_goods', 'goods_code', 'GHTAI0002'],
]) final[`${t}.${v}`] = await exists(t, c, v);
console.log('\n=== HTAI-TEST-* 数据集结果 ===');
for (const r of results) console.log(`${r.status.padEnd(5)} ${r.name} ${r.detail}`);
console.log('=== DB 终验 ===');
for (const [k, v] of Object.entries(final)) console.log(`${v ? 'OK' : 'MISS'} ${k}`);
const miss = Object.values(final).filter(x => !x).length;
console.log(miss ? `缺失 ${miss} 项` : '数据集就绪');
process.exit(miss ? 1 : 0);
