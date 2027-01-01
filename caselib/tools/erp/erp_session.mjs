import { erpUrl, erpAuth, erpApiBase } from '../lib/config.mjs';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const BASE = erpUrl();
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const STATE = path.resolve('raw/erp/state.json');
const OUT = path.resolve('reports/erp-session-' + Date.now());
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
  if (/auth\/login/.test(req.url())) net.push({ kind: 'req', url: req.url(), method: req.method(), headers: req.headers(), post: req.postData() });
});
page.on('response', async res => {
  if (/auth\/login/.test(res.url())) {
    let body = ''; try { body = await res.text(); } catch {}
    net.push({ kind: 'res', url: res.url(), status: res.status(), body: body.slice(0, 4000) });
  }
});

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.locator('input[placeholder="账号/手机号"]').fill(erpAuth().account);
await page.locator('input[placeholder="密码"]').fill(erpAuth().password);
await page.getByRole('button', { name: /登\s*录/ }).click();
await page.waitForTimeout(5000);

const ls = await page.evaluate(() => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
  return o;
});
const ok = !!ls.token && page.url().indexOf('/login') < 0;
const state = {
  captured_at: new Date().toISOString(),
  base_page: BASE,
  api_base: erpApiBase() + '/',
  url_after_login: page.url(),
  localStorage: ls,
  token: ls.token || null,
  account_id: ls.ACCOUNTID || null,
  auth_satoken: ls['Auth-satoken'] || ls[ls.tokenHead] || null,
  token_head: ls.tokenHead || null
};
fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
fs.writeFileSync(path.join(OUT, 'login-net.json'), JSON.stringify(net, null, 2));
fs.writeFileSync(path.join(OUT, 'page.html'), await page.content());
console.log(JSON.stringify({ ok, url: state.url_after_login, token_prefix: state.token ? state.token.slice(0, 12) : null, account_id: state.account_id, out: OUT, state: STATE }, null, 2));
await browser.close();
if (!ok) process.exit(2);
