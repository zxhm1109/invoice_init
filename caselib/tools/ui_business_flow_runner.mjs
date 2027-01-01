// CTRM UI 业务链写操作执行器（playwright-core 直连 Chrome headless）
// 与 ui_playwright_runner.mjs（只读导出/溯源）互补：本脚本真实走 UI 写操作——
//   采购合同列表 → 选一张 status=5 生效合同 → 行操作「修改」→ 弹出「合同修改申请」→
//   改备注 → 提交 → 断言 dbt_trade_ticket 新增变更申请(apply_type=2)。
// 关键约束（沿用 ui_playwright_runner 排障结论）：
//   1. 只注入 cookies，不注入 localStorage；2. 禁用 HttpsUpgrades；
//   3. 应用内导航，不深链；4. evaluate 读 innerText 轮询，不用可见性 waitFor；
//   5. 全程 headless，不影响本机；6. 失败即停不重试，五类归档，证据落盘。
import fs from 'fs';
import { chromium } from 'playwright-core';
import mysql from 'mysql2/promise';
import { HERE as CONFIG_HERE, WEB, chromePath, uiStatePath, dbOptions } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const BASE = WEB();
const CHROME = chromePath();
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/ui-flow-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const lines = [];
const log = (s) => { const t = String(s); console.log(t); lines.push(t); fs.writeFileSync(OUT + '/exec.log', lines.join('\n')); };
let PASS = 0, FAIL = 0;
const CLASS = { locator: 'Locator Failure', network: 'Network Failure', assertion: 'Assertion Failure', product: 'Product Bug', data: 'Data Failure' };
const pass = (n, d) => { PASS++; log(`  [PASS] ${n} | ${d}`); };
const fail = (n, cls, d) => { FAIL++; log(`  [FAIL][${CLASS[cls] || cls}] ${n} | ${d}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const state = JSON.parse(fs.readFileSync(uiStatePath(), 'utf8'));

log('# ===== CTRM UI 业务链写操作（Playwright headless）=====');
log('# 时间: ' + new Date().toISOString());
log('# 登录态 cookies=' + state.cookies.length);

let browser, page, db;
try {
  db = await mysql.createConnection(dbOptions());
  browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode']
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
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
    while (Date.now() < end) { const t = await text(); if (re.test(t)) return t; await sleep(400); }
    return '';
  };
  const shot = async (name) => page.screenshot({ path: OUT + '/' + name, animations: 'disabled', timeout: 15000 }).catch(() => {});

  // STEP1 登录态 + 应用内导航到采购合同列表
  const resp = await page.goto(BASE + '/index', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const home = await waitText(/欢迎，ttc|上午好|下午好/, 25000);
  if (home) pass('UI-F1 首页登录态', 'http=' + resp.status());
  else fail('UI-F1 首页登录态', 'data', '无登录标识');
  await page.locator('.el-tabs__item', { hasText: '合同' }).first().click();
  await sleep(1000);
  await page.locator('a[href*="/contract/purchase/list"]').first().click();
  const listOk = await waitText(/采购合同[\s\S]*合同编号/, 25000);
  if (listOk) pass('UI-F2 进入采购合同列表', 'url=' + page.url());
  else fail('UI-F2 进入采购合同列表', 'locator', 'url=' + page.url());
  await shot('01-list.png');

  // STEP2 逐行找含「修改」菜单项的生效合同（status=5 才会出现修改）
  const rows = await page.locator('.el-table__body tbody tr').count();
  let targetRow = -1, targetCode = '', menus = [];
  for (let i = 0; i < rows; i++) {
    const tr = page.locator('.el-table__body tbody tr').nth(i);
    if (await tr.locator('.el-dropdown').count() === 0) continue;
    try {
      await tr.locator('.el-dropdown').first().click({ timeout: 3000 });
      await sleep(300);
      const m = await page.evaluate(() => [...document.querySelectorAll('.el-dropdown-menu__item')]
        .filter(x => x.offsetParent).map(x => (x.innerText || '').trim()));
      if (m.includes('修改')) {
        targetRow = i;
        const tt = await tr.innerText();
        targetCode = tt.split('\n').map(x => x.trim()).find(x => /^(QA-|HT2026|JC2026)/.test(x)) || '';
        break;
      }
      await page.keyboard.press('Escape');
    } catch (e) { menus.push('row' + i + ':' + String(e.message).slice(0, 30)); }
  }
  if (targetRow >= 0) pass('UI-F3 找到可修改的生效合同', 'row=' + targetRow + ' 编码=' + targetCode);
  else fail('UI-F3 找到可修改的生效合同', 'data', '列表前' + rows + '行无「修改」菜单: ' + menus.join(','));

  // STEP3 点「修改」→ 弹出合同修改申请弹窗
  if (targetRow >= 0) {
    await page.locator('.el-dropdown-menu__item', { hasText: '修改' }).first().click();
    const dlg = await waitText(/合同修改申请[\s\S]*提交/, 20000);
    if (dlg) pass('UI-F4 打开合同修改申请弹窗', '标题与提交按钮命中');
    else fail('UI-F4 打开合同修改申请弹窗', 'locator', '未命中弹窗; text=' + (await text()).slice(-200));
    await shot('02-modify-dialog.png');

    // STEP4 断言表单加载了真实合同数据（业务编码 + 商品 + 提交按钮）
    const d = page.locator('.el-dialog:visible').first();
    const formTxt = await d.innerText().catch(() => '');
    const labels = await d.evaluate(el => [...el.querySelectorAll('.el-form-item__label')].map(x => (x.innerText || '').trim()).join(',')).catch(() => '');
    const hasFields = /业务合同编号/.test(labels) && /交提货周期/.test(labels) && /备注/.test(labels);
    const submitBtn = d.locator('button:has-text("提交"), .el-button:has-text("提交")').first();
    if (hasFields && await submitBtn.count()) pass('UI-F5 变更表单字段加载完整', 'label含业务编码/交提货周期/备注 且提交按钮可见');
    else fail('UI-F5 变更表单字段加载完整', 'assertion', 'hasFields=' + hasFields + ' submit=' + await submitBtn.count());

    // STEP5 本次运行的唯一 memo（前端变更TT落库字段：customer_contract_code=目标编码、source_contract_code=HT合同号）
    const UI_MEMO = 'QA-CORE-UI-CHANGE-' + TS;

    // STEP6 改备注（安全字段，不破坏合同核心数据）+ 提交一次
    const memoInput = d.locator('.el-form-item').filter({ has: page.locator('.el-form-item__label', { hasText: '备注' }) }).locator('input,textarea').first();
    let memoOk = false;
    if (await memoInput.count()) {
      await memoInput.fill(UI_MEMO);
      memoOk = true;
    }
    if (!memoOk) fail('UI-F6 填写变更备注', 'locator', '备注输入框未找到');
    await submitBtn.click();
    const doneTxt = await waitText(/合同变更申请提交成功|保存成功/, 15000);
    if (doneTxt) pass('UI-F6 提交变更申请', '页面提示=提交成功');
    else fail('UI-F6 提交变更申请', 'product', '未见成功提示; text=' + (await text()).slice(-150));
    await sleep(1500);

    // STEP7 DB 断言：按唯一 memo 精确反查新增的变更TT（apply_type=2、status=5）
    const [after] = await db.query('SELECT id,apply_type,status,memo,customer_contract_code,source_contract_id,source_contract_code FROM dbt_trade_ticket WHERE memo=? ORDER BY id DESC', [UI_MEMO]);
    const dialogGone = (await page.locator('.el-dialog:visible').count()) === 0;
    const created = after.length > 0 && after.every(x => Number(x.apply_type) === 2);
    if (created) pass('UI-F7 UI提交生成变更TT(apply_type=2)', '条数=' + after.length + ' ' + JSON.stringify(after.slice(0, 2)));
    else if (dialogGone) fail('UI-F7 UI提交生成变更TT(apply_type=2)', 'assertion', '弹窗已关但DB无对应TT; memo=' + UI_MEMO);
    else fail('UI-F7 UI提交生成变更TT(apply_type=2)', 'assertion', '弹窗仍在且DB无TT; memo=' + UI_MEMO);
    await shot('03-after-submit.png');
    fs.writeFileSync(OUT + '/ui-change-result.json', JSON.stringify({ targetCode, memo: UI_MEMO, after }, null, 2));
  }

  if (netErrors.length) log('  网络/JS错误: ' + JSON.stringify(netErrors.slice(-8)));
  await ctx.close();
} catch (e) {
  fail('EXECUTION', 'product', String(e.message).slice(0, 300));
  try { await page?.screenshot({ path: OUT + '/error.png', animations: 'disabled', timeout: 10000 }); } catch {}
} finally {
  if (db) await db.end();
  if (browser) await browser.close();
  log('浏览器已关闭（无残留进程）');
  log(`\n===== 汇总: PASS ${PASS} / FAIL ${FAIL} =====`);
  log('证据目录: ' + OUT);
  process.exit(FAIL === 0 ? 0 : 1);
}
