// CTRM UI 稳定执行器（playwright-core 直连 Chrome headless，应用内导航）
// 排障结论（2026-11-24）：
//   1. agent-browser 0.27.0 引擎 doctor/open 全卡死 → 改用 playwright-core（已装）+ 本机 Chrome；
//   2. Chrome 158 HttpsUpgrades 把 http:// 内网地址拦成 ERR_BLOCKED_BY_CLIENT →
//      启动参数必须 --disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode；
//   3. 登录态只注入 cookies；localStorage initScript 每次导航重设 CTRM_VERSION 会触发 SPA 循环刷新；
//   4. 深链 goto 被路由守卫弹回 /index → 必须应用内导航：点顶部 tab → 点侧边栏链接；
//   5. SPA 渲染期 content() 会抛异常 → 用 evaluate 读 body.innerText 轮询，不用可见性 waitFor。
import fs from 'fs';
import { chromium } from 'playwright-core';
import { HERE as CONFIG_HERE, WEB, chromePath, uiStatePath } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const BASE = WEB();
const CHROME = chromePath();
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/ui-pw-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const lines = [];
const log = (s) => { const t = String(s); console.log(t); lines.push(t); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
let PASS = 0, FAIL = 0;
const CLASS = { locator: 'Locator Failure', network: 'Network Failure', assertion: 'Assertion Failure', product: 'Product Bug', data: 'Data Failure' };
const pass = (n, d) => { PASS++; log(`  [PASS] ${n} | ${d}`); };
const fail = (n, cls, d) => { FAIL++; log(`  [FAIL][${CLASS[cls] || cls}] ${n} | ${d}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const state = JSON.parse(fs.readFileSync(uiStatePath(), 'utf8'));
log('# ===== CTRM UI 真实执行（Playwright headless / 应用内导航）=====');
log('# 时间: ' + new Date().toISOString());
log('# Chrome: ' + CHROME);
log('# 登录态: raw/uistate/logged.json (cookies=' + state.cookies.length + ')');

let browser, page;
try {
  browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, acceptDownloads: true });
  await ctx.addCookies(state.cookies.map(c => ({
    name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
    httpOnly: !!c.httpOnly, secure: !!c.secure, sameSite: c.sameSite || 'Lax'
  })));
  page = await ctx.newPage();
  const netErrors = [];
  page.on('response', r => { if (r.status() >= 400) netErrors.push(r.status() + ' ' + r.url().slice(-80)); });
  page.on('pageerror', e => netErrors.push('JS_ERROR ' + String(e.message).slice(0, 100)));

  const text = async () => page.evaluate(() => document.body?.innerText || '').catch(() => '');
  const waitText = async (re, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const t = await text();
      if (re.test(t)) return t;
      await sleep(400);
    }
    return '';
  };
  const clickTab = async (name) => {
    await page.locator('.el-tabs__item', { hasText: name }).first().click();
    await sleep(1200);
  };
  const clickSideLink = async (hrefPart) => {
    const loc = page.locator(`a[href*="${hrefPart}"]`).first();
    const end = Date.now() + 15000;
    while (Date.now() < end && await loc.count() === 0) await sleep(400);
    if (await loc.count() === 0) throw new Error('侧边栏链接不存在: href*=' + hrefPart);
    await loc.click();
    await sleep(1800);
  };
  const shot = async (name) => page.screenshot({ path: OUT + '/' + name, animations: 'disabled', timeout: 15000 }).catch(() => {});
  const hasExport = async () => (await page.locator('button:has-text("导出")').count()) > 0;

  // STEP1 登录态
  const resp = await page.goto(BASE + '/index', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const homeText = await waitText(/欢迎，ttc|上午好|下午好/, 25000);
  if (homeText) pass('STEP1 首页登录态', 'http=' + resp.status() + ' 命中=' + (homeText.match(/欢迎，ttc|上午好，ttc/) || [])[0]);
  else fail('STEP1 首页登录态', 'data', '无登录标识; text=' + (await text()).slice(0, 80));
  await shot('01-home.png');

  // 进入合同模块（应用内导航）
  await clickTab('合同');
  pass('STEP2 应用内进入合同模块', 'url=' + page.url());
  if (!await hasExport()) fail('STEP2b 采购合同页导出按钮', 'locator', '未找到导出按钮');
  else pass('STEP2b 采购合同页导出按钮', '可见');

  // STEP3 销售合同列表：新增导出按钮（895f716）
  await clickSideLink('/contract/sale/list');
  let ok3 = false;
  for (let i = 0; i < 25; i++) {
    if (await hasExport() && /\/contract\/sale\/list/.test(page.url())) { ok3 = true; break; }
    await sleep(400);
  }
  if (ok3) pass('STEP3 销售合同页导出按钮可见', 'url=' + page.url());
  else fail('STEP3 销售合同页导出按钮可见', 'locator', 'url=' + page.url() + ' 导出按钮=' + await hasExport());
  await shot('02-sale-contract.png');

  // STEP4 点击导出 → 真实下载
  if (ok3) {
    const dlPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
    await page.locator('button:has-text("导出")').first().click();
    const dl = await dlPromise;
    if (dl) {
      const f = OUT + '/02-sale-contract-export.xlsx';
      await dl.saveAs(f);
      pass('STEP4 点击导出产生xlsx', dl.suggestedFilename() + ' bytes=' + fs.statSync(f).size);
    } else fail('STEP4 点击导出产生xlsx', 'network', '未捕获download; netErrors=' + JSON.stringify(netErrors.slice(-3)));
  }

  // STEP5 提货模块 → 提货单
  await clickTab('提货');
  await clickSideLink('/delivery/sale/apply');
  let ok5 = false;
  for (let i = 0; i < 25; i++) { if (await hasExport()) { ok5 = true; break; } await sleep(400); }
  if (ok5) pass('STEP5 提货单页导出按钮可见', 'url=' + page.url());
  else fail('STEP5 提货单页导出按钮可见', 'locator', 'url=' + page.url());
  await shot('03-sale-apply.png');

  // STEP6 提货订单页
  const links = await page.evaluate(() => [...document.querySelectorAll('a')].map(a => ({ t: (a.innerText || '').trim(), h: a.getAttribute('href') })).filter(x => x.t.includes('提货订单')));
  log('  提货订单链接: ' + JSON.stringify(links));
  if (links.length) {
    await page.locator('a[href*="/delivery/sale/deliveryOrder"]').first().click();
    await sleep(1800);
    let ok6 = false;
    for (let i = 0; i < 25; i++) { if (await hasExport()) { ok6 = true; break; } await sleep(400); }
    if (ok6) pass('STEP6 提货订单页导出按钮可见', 'url=' + page.url());
    else fail('STEP6 提货订单页导出按钮可见', 'locator', 'url=' + page.url());
    await shot('04-sale-order.png');
  } else fail('STEP6 提货订单页导出按钮可见', 'locator', '侧边栏无提货订单链接');

  // STEP7 采购合同详情溯源（c133cd9 字段key）
  // 取样修正：只有「有变更记录」的合同才有“合同溯源”tab，列表首个新合同往往没有。
  // 改为遍历列表多个编号，找到确有溯源tab的样本再断言（数据驱动，不硬编码特定编号）。
  await clickTab('合同');
  await clickSideLink('/contract/purchase/list');
  await sleep(2500);
  const listText = await waitText(/(HT2026\d{10,}|QA-[A-Z0-9-]+|JC2026\d{10,}[-\d]*)/, 25000);
  // 列表实际展示的是业务编码列（QA-*/JC2026*），HT 编号多在详情里，故两者都作为候选
  const candidates = [...new Set((listText.match(/HT2026\d{10,}|QA-[A-Z0-9]{2,}-[A-Za-z0-9-]+|JC2026\d{10,}[-\d]*/g) || []))].slice(0, 10);
  let traced = false, entered = false, tried = [];
  for (const code of candidates) {
    try {
      await page.locator('td:has-text("' + code + '")').first().click({ timeout: 8000 });
      await sleep(1200);
      const trace = page.locator('.el-tabs__item', { hasText: '合同溯源' }).first();
      if (await trace.count()) {
        entered = true;
        pass('STEP7 进入合同详情', '样本=' + code + ' url=' + page.url() + ' 尝试=' + tried.length);
        await trace.click();
        await sleep(1500);
        const tt = await text();
        const hasBizCol = /子合同编号[\s\S]*父合同编号/.test(tt);
        const hasCode = /(QA-|HT2026|JC2026)/.test(tt);
        if (hasBizCol && hasCode) pass('STEP7b 溯源表显示业务编码列', '表头与编码值均命中 样本=' + code);
        else fail('STEP7b 溯源表显示业务编码列', 'assertion', '表头=' + hasBizCol + ' 编码=' + hasCode + ' 文本=' + tt.slice(-200));
        await shot('05-trace.png');
        fs.writeFileSync(OUT + '/05-trace.html', await page.evaluate(() => document.documentElement.outerHTML).catch(() => ''));
        traced = true;
        break;
      }
      tried.push(code + '(无溯源tab)');
      // 关闭详情抽屉，回到列表尝试下一个
      await page.keyboard.press('Escape');
      await sleep(500);
    } catch (e) { tried.push(code + '(' + String(e.message).slice(0, 40) + ')'); }
  }
  if (!traced) fail('STEP7b 溯源表显示业务编码列', entered ? 'assertion' : 'data',
    '列表前' + candidates.length + '个样本均无溯源tab: ' + tried.join(', '));

  if (netErrors.length) log('  网络/JS错误: ' + JSON.stringify(netErrors.slice(-8)));
  await ctx.close();
} catch (e) {
  fail('EXECUTION', 'product', String(e.message).slice(0, 300));
  try { await page?.screenshot({ path: OUT + '/error.png', animations: 'disabled', timeout: 10000 }); } catch {}
} finally {
  if (browser) await browser.close();
  log('浏览器已关闭（无残留进程）');
  log(`\n===== 汇总: PASS ${PASS} / FAIL ${FAIL} =====`);
  log('证据目录: ' + OUT);
  process.exit(FAIL === 0 ? 0 : 1);
}
