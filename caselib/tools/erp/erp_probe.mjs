import { erpUrl } from '../lib/config.mjs';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const BASE = erpUrl();
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.resolve('reports/erp-probe-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode']
});
const ctx = await browser.newContext();
const page = await ctx.newPage();
const net = [];
page.on('request', req => {
  if (/auth\/login|dealer-web|erp-php/.test(req.url())) {
    net.push({ kind: 'req', url: req.url(), method: req.method(), headers: req.headers(), post: req.postData() });
  }
});
page.on('response', async res => {
  if (/auth\/login|dealer-web/.test(res.url())) {
    let body = '';
    try { body = (await res.text()).slice(0, 2000); } catch {}
    net.push({ kind: 'res', url: res.url(), status: res.status(), body });
  }
});

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(4000);
console.log('LANDED_URL=' + page.url());
console.log('TITLE=' + await page.title());
const inputs = await page.locator('input').evaluateAll(els => els.map(e => ({
  type: e.type, name: e.name, id: e.id, placeholder: e.placeholder, value: e.value, cls: e.className
})));
console.log('INPUTS=' + JSON.stringify(inputs));
const buttons = await page.locator('button').evaluateAll(els => els.map(e => ({ text: e.innerText.trim(), cls: e.className })));
console.log('BUTTONS=' + JSON.stringify(buttons));
fs.writeFileSync(path.join(OUT, 'landing.html'), await page.content());
fs.writeFileSync(path.join(OUT, 'net-before.json'), JSON.stringify(net, null, 2));
console.log('OUT=' + OUT);
await browser.close();
