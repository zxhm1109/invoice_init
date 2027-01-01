// 海天主数据录入 · 第二步：补探测（仓库/库位/主体/集团/客户/报价/白名单/黑名单）
// 兼容：弹窗（el-dialog/el-drawer）与独立表单页（corporation-form/group-update/customer-form）两种形态。
// 用法：CASELIB_PROFILE=haitian-full node tools/haitian/md_probe2.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { openUi } from '../regression/ui_layer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'md_probe2_result.json');

const PAGES = [
  { key: 'warehouse', name: '仓库', href: 'warehouse', add: ['新增'] },
  { key: 'location', name: '库位', href: 'location', add: ['新增'] },
  { key: 'corporation', name: '公司主体', href: 'corporation', add: ['新增主体'] },
  { key: 'group', name: '集团', href: 'client_manage/group/group-update', add: ['新增集团'] },
  { key: 'customer', name: '客户', href: 'customer-form', add: ['新增客户'] },
  { key: 'quote', name: '报价', href: 'quote', add: ['添加报价'] },
  { key: 'whitelist', name: '白名单', href: 'whitelist', add: ['添加'] },
  { key: 'blacklist', name: '黑名单', href: 'blacklist', add: ['添加'] },
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const ui = await openUi();
const homeText = await ui.gotoHome();
if (!homeText) { console.error('UI 登录态失效'); process.exit(1); }
console.log('UI ready:', homeText.replace(/\s+/g, ' ').slice(0, 80));

// 侧边栏导航：优先复用 ui.nav（顶部菜单→侧边栏链接）；失败再手工展开子菜单组
async function navSidebar(href) {
  try {
    await ui.nav('基础设置', href);
    return new URL(ui.page.url()).pathname;
  } catch { /* fallthrough */ }
  const top = ui.page.locator('.el-menu-item:visible, .el-sub-menu__title:visible').filter({ hasText: /基础设置/ }).first();
  if (!await top.count()) {
    const t = await ui.text();
    throw new Error('顶部菜单不存在: 基础设置 | body=' + t.replace(/\s+/g, ' ').slice(0, 150));
  }
  await top.click({ scrollBehavior: 'if-needed' });
  await sleep(600);
  let loc = ui.page.locator(`a[href*="${href}"]`).first();
  if (await loc.count() === 0) {
    // 展开所有子菜单组，再找链接
    const groups = ui.page.locator('.el-sub-menu__title');
    const gn = await groups.count();
    for (let i = 0; i < gn; i++) {
      const t = (await groups.nth(i).innerText()).trim();
      if (/通用设置|基本配置|客户管理/.test(t)) await groups.nth(i).click().catch(() => {});
      await sleep(300);
    }
    loc = ui.page.locator(`a[href*="${href}"]`).first();
    const end = Date.now() + 10000;
    while (Date.now() < end && await loc.count() === 0) await sleep(400);
  }
  if (await loc.count() === 0) throw new Error('侧边栏链接不存在: ' + href);
  await loc.click({ scrollBehavior: 'if-needed' });
  await ui.settle({ timeout: 8000 }).catch(() => {});
  return new URL(ui.page.url()).pathname;
}

async function captureForm() {
  return await ui.page.evaluate(() => {
    const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(x => x.offsetParent)[0]
      || (document.querySelector('.el-form') && document.body);
    if (!host) return null;
    const isDialog = host !== document.body;
    const items = [...host.querySelectorAll('.el-form-item')];
    const buttons = [...host.querySelectorAll('button')].map(b => (b.innerText || '').trim()).filter(Boolean);
    return {
      host: isDialog ? 'dialog' : 'page',
      title: isDialog ? (host.querySelector('.el-dialog__title, .el-drawer__title')?.innerText || '').trim() : document.title,
      buttons,
      fields: items.map(it => {
        const label = (it.querySelector('.el-form-item__label')?.innerText || '').trim();
        const required = it.classList.contains('is-required');
        const input = it.querySelector('input, textarea');
        const placeholder = input?.placeholder || '';
        let type = 'text';
        if (it.querySelector('textarea')) type = 'textarea';
        else if (it.querySelector('.el-select')) type = 'select';
        else if (it.querySelector('.el-date-editor')) type = 'date';
        else if (it.querySelector('.el-cascader')) type = 'cascader';
        else if (it.querySelector('.el-radio')) type = 'radio';
        else if (it.querySelector('.el-switch')) type = 'switch';
        else if (it.querySelector('.el-upload')) type = 'upload';
        else if (it.querySelector('.el-input-number') || it.querySelector('input[type="number"]')) type = 'number';
        const radioOpts = [...it.querySelectorAll('.el-radio')].map(x => (x.innerText || '').trim());
        return { label, required, type, placeholder, radioOpts };
      }).filter(f => f.label),
    };
  });
}

const results = [];
for (const p of PAGES) {
  const rec = { key: p.key, name: p.name, ok: false };
  try {
    const cur = await navSidebar(p.href);
    rec.url = cur;
    if (!cur.includes(p.href.split('/').pop())) throw new Error('URL 不含目标: ' + cur);
    rec.ok = true;
    const btns = ui.page.locator('button:visible');
    const n = await btns.count();
    const texts = [];
    for (let i = 0; i < n; i++) texts.push((await btns.nth(i).innerText()).trim());
    rec.buttons = [...new Set(texts.filter(Boolean))];
    const addName = p.add.find(a => texts.includes(a));
    rec.addButton = addName || null;
    if (addName) {
      const urlBefore = ui.page.url();
      await btns.nth(texts.indexOf(addName)).click();
      await sleep(1200);
      await ui.settle({ timeout: 6000 }).catch(() => {});
      rec.urlAfter = ui.page.url();
      rec.navigated = rec.urlAfter !== urlBefore;
      rec.form = await captureForm();
      if (!rec.form?.fields?.length && rec.navigated) {
        await sleep(800);
        rec.form = await captureForm();
      }
      // 关闭/返回
      const cancel = ui.page.locator('.el-dialog button:has-text("取 消"), .el-dialog button:has-text("取消"), .el-drawer button:has-text("取 消"), .el-drawer button:has-text("取消")').first();
      if (await cancel.count()) await cancel.click().catch(() => {});
      else await ui.page.goBack().catch(() => {});
      await sleep(600);
    }
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 300);
    await ui.snapshot('probe2-' + p.key, path.join(HERE, 'probe-fail')).catch(() => {});
  }
  results.push(rec);
  const f = rec.form?.fields;
  console.log(`${rec.ok ? 'OK ' : 'ERR'} ${p.name} url=${rec.url || ''} nav=${rec.navigated} host=${rec.form?.host || '-'} fields=${f ? f.map(x => (x.required ? '*' : '') + x.label + ':' + x.type + (x.radioOpts?.length ? '(' + x.radioOpts.join('/') + ')' : '')).join(', ') : (rec.error || '-')}`);
}
await ui.close();
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
console.log('补探测完成 →', OUT);
