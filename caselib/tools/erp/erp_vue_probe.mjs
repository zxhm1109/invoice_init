import { erpUrl, erpAuth } from '../lib/config.mjs';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const BASE = erpUrl();
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const route = (process.argv[2] || 'addsellcontract').replace(/^\/+/, '');
const OUT = path.resolve('reports/erp-vue-probe-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode']
});
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.locator('input[placeholder="账号/手机号"]').fill(erpAuth().account);
await page.locator('input[placeholder="密码"]').fill(erpAuth().password);
await page.getByRole('button', { name: /登\s*录/ }).click();
await page.waitForTimeout(3000);
await page.goto(BASE + '/' + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(4000);

const dump = await page.evaluate(() => {
  let root = null;
  for (const el of document.querySelectorAll('*')) { if (el.__vue__) { root = el.__vue__; break; } }
  if (!root) return [{ name: 'NO_VUE_ROOT', depth: 0, keys: [], data: document.body.innerHTML.slice(0, 500) }];
  const out = [];
  function walk(vm, depth) {
    if (!vm || depth > 12) return;
    const name = vm.$options && vm.$options.name;
    let data = {};
    try { data = JSON.parse(JSON.stringify(vm.$data || {})); } catch {}
    const keys = Object.keys(data);
    if (keys.some(k => /customers_id|temporary_price|delivery_order|contract_id|formData|where|paramsData/i.test(k))) {
      out.push({ name: name || '(anonymous)', depth, keys, data: JSON.stringify(data).slice(0, 12000) });
    }
    (vm.$children || []).forEach(c => walk(c, depth + 1));
  }
  walk(root, 0);
  return out;
});
fs.writeFileSync(path.join(OUT, 'vue-data.json'), JSON.stringify(dump, null, 2));
console.log('COMPONENTS=' + dump.length);
for (const d of dump) console.log('--- ' + d.name + ' (d' + d.depth + ') keys=' + d.keys.join(','));
console.log('OUT=' + OUT);
await browser.close();
