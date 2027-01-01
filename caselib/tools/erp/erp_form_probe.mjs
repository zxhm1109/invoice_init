import { erpUrl, erpAuth } from '../lib/config.mjs';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const BASE = erpUrl();
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const route = (process.argv[2] || 'addsellcontract').replace(/^\/+/, '');
const OUT = path.resolve('reports/erp-form-probe-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode']
});
const ctx = await browser.newContext();
const page = await ctx.newPage();
const captured = [];
page.on('request', req => {
  if (/gateway\/erp\/|dealer-web\//.test(req.url()) && req.method() === 'POST') {
    captured.push({ url: req.url(), post: req.postData() });
  }
});

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.locator('input[placeholder="账号/手机号"]').fill(erpAuth().account);
await page.locator('input[placeholder="密码"]').fill(erpAuth().password);
await page.getByRole('button', { name: /登\s*录/ }).click();
await page.waitForTimeout(3000);
await page.goto(BASE + '/' + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(4000);
console.log('URL=' + page.url());
const fields = await page.locator('input,textarea,select').evaluateAll(els => els.map(e => ({
  tag: e.tagName, type: e.type || '', name: e.name || '', id: e.id || '',
  ph: e.placeholder || '', val: (e.value || '').slice(0, 60), cls: (e.className || '').slice(0, 80)
})));
console.log('FIELDS=' + JSON.stringify(fields, null, 1));
const labels = await page.locator('.el-form-item__label, label').evaluateAll(els => els.map(e => e.innerText.trim()).filter(Boolean));
console.log('LABELS=' + JSON.stringify(labels));
const btns = await page.locator('button').evaluateAll(els => els.map(e => e.innerText.trim()).filter(Boolean));
console.log('BUTTONS=' + JSON.stringify(btns));
fs.writeFileSync(path.join(OUT, 'page.html'), await page.content());
fs.writeFileSync(path.join(OUT, 'net.json'), JSON.stringify(captured, null, 2));
console.log('OUT=' + OUT);
await browser.close();
