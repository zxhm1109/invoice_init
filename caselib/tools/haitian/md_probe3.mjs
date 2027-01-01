// 海天主数据 · 补探测 3：集团/客户（直接点侧边栏链接）+ 报价/白名单/黑名单弹窗内容转储
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { openUi } from '../regression/ui_layer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'md_probe3_result.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const ui = await openUi();
if (!await ui.gotoHome()) { console.error('UI 登录态失效'); process.exit(1); }

// 统一导航：ui.nav（顶部 el-tabs + 侧边栏链接）
async function gotoSidebar(href) {
  await ui.nav('基础设置', href);
  return new URL(ui.page.url()).pathname;
}

async function dumpDialog() {
  return await ui.page.evaluate(() => {
    const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(x => x.offsetParent)[0];
    if (!host) return null;
    return {
      title: (host.querySelector('.el-dialog__title, .el-drawer__title')?.innerText || '').trim(),
      text: (host.innerText || '').slice(0, 800),
      buttons: [...host.querySelectorAll('button')].map(b => (b.innerText || '').trim()).filter(Boolean),
      inputs: [...host.querySelectorAll('input, textarea')].map(i => ({ placeholder: i.placeholder || '', type: i.type || '', cls: (i.closest('.el-select') ? 'select' : i.closest('.el-date-editor') ? 'date' : 'input') })),
      selects: [...host.querySelectorAll('.el-select')].map(s => (s.innerText || '').trim().slice(0, 60)),
      tables: host.querySelectorAll('.el-table').length,
      radios: [...host.querySelectorAll('.el-radio')].map(x => (x.innerText || '').trim()),
    };
  });
}

const results = {};
// 集团
try {
  results.group = { url: await gotoSidebar('client_manage/group') };
  // 若落到列表页则点新增集团
  const btn = ui.page.locator('button:has-text("新增集团")').first();
  if (await btn.count()) {
    await btn.click(); await sleep(1200); await ui.settle({ timeout: 6000 }).catch(() => {});
    results.group.urlAfter = ui.page.url();
  }
  results.group.text = (await ui.text()).replace(/\s+/g, ' ').slice(0, 500);
  results.group.form = await dumpDialog();
  await ui.page.goBack().catch(() => {}); await sleep(800);
  await ui.gotoHome();
} catch (e) { results.group = { error: String(e.message || e).slice(0, 300) }; }
console.log('集团:', JSON.stringify(results.group).slice(0, 700));

// 客户
try {
  results.customer = { url: await gotoSidebar('client_manage/customer') };
  const btn = ui.page.locator('button:has-text("新增客户")').first();
  if (await btn.count()) {
    await btn.click(); await sleep(1500); await ui.settle({ timeout: 6000 }).catch(() => {});
    results.customer.urlAfter = ui.page.url();
  }
  results.customer.text = (await ui.text()).replace(/\s+/g, ' ').slice(0, 700);
  await ui.page.goBack().catch(() => {}); await sleep(800);
  await ui.gotoHome();
} catch (e) { results.customer = { error: String(e.message || e).slice(0, 300) }; }
console.log('客户:', JSON.stringify(results.customer).slice(0, 900));

// 报价 / 白名单 / 黑名单弹窗
for (const [key, href, btnText] of [['quote', 'quote', '添加报价'], ['whitelist', 'whitelist', '添加'], ['blacklist', 'blacklist', '添加']]) {
  try {
    await gotoSidebar(href);
    const btn = ui.page.locator(`button:has-text("${btnText}")`).first();
    await btn.click(); await sleep(1200); await ui.settle({ timeout: 6000 }).catch(() => {});
    results[key] = await dumpDialog();
    const cancel = ui.page.locator('.el-dialog button:has-text("取 消"), .el-dialog button:has-text("取消"), .el-drawer button:has-text("取 消"), .el-drawer button:has-text("取消")').first();
    if (await cancel.count()) await cancel.click().catch(() => {});
    else await ui.page.keyboard.press('Escape').catch(() => {});
    await sleep(500);
    await ui.gotoHome();
  } catch (e) { results[key] = { error: String(e.message || e).slice(0, 300) }; }
  console.log(key, ':', JSON.stringify(results[key]).slice(0, 800));
}
await ui.close();
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
console.log('完成 →', OUT);
