// 列表页添加预付款 写操作 E2E（playwright-core 直连系统 Chrome headless）
// 四段断言：UI 操作 -> 接口响应 -> DB 落库 -> UI 回显；全程测试环境；证据落盘可审计
import { chromium } from 'playwright-core';
import fs from 'fs';
import crypto from 'crypto';
import { HERE as CONFIG_HERE, WEB, chromePath, uiStatePath, dbOptions } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const CHROME = chromePath();
const BASE = WEB();
const STATE = uiStatePath();
const CID = 238277;
const CCODE = 'HT2026112015110401';
const PREPAY = 1; // 小额验证
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/e2e-prepay-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const LOG = OUT + '/exec.log';

let PASS = 0, FAIL = 0;
const say = (...a) => { const s = a.join(' '); console.log(s); fs.appendFileSync(LOG, s + '\n'); };
const assert = (name, ok, actual) => {
  say(`  [${name}] ${ok ? 'PASS' : 'FAIL'} | ${actual}`);
  ok ? PASS++ : FAIL++;
};
const scriptHash = crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');

// DB 连接（只读断言 + 基线）
import pymysql from 'mysql2/promise';
const db = await pymysql.createConnection(dbOptions());
const q = async (sql, params) => (await db.query(sql, params))[0];

say('# ===== 列表页添加预付款 写操作 E2E 真实执行 =====');
say('# 时间:', new Date().toISOString());
say('# 用例: E2E-PREPAY-LIST-01');
say('# 执行引擎: playwright-core 直连系统 Chrome headless（绕开 agent-browser daemon）');
say('# 脚本SHA256:', scriptHash);
say('# 目标合同:', CID, CCODE, '预付量:', PREPAY);

// 基线
const before = (await q('SELECT COUNT(*) AS n, COALESCE(MAX(prepay_quantity),0) AS maxq FROM dbp_pay_order WHERE contract_id=?', [CID]))[0];
const cBefore = (await q('SELECT prepaid_num FROM dbt_contract WHERE id=?', [CID]))[0];
say('# DB基线: dbp_pay_order行数=', before.n, ' 合同prepaid_num=', String(cBefore.prepaid_num));

const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
let ctx;
try {
  ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await ctx.addCookies(st.cookies.map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || '/', expires: c.expires === -1 ? -1 : c.expires })));
  const page = await ctx.newPage();

  // 捕获接口请求/响应 + 页面弹窗（Event-driven，不靠事后 snapshot）
  const apiCalls = [];
  page.on('request', r => { if (r.url().includes('payPrepayment')) apiCalls.push({ url: r.url(), method: r.method(), body: r.postData() }); });
  page.on('response', async r => { if (r.url().includes('payPrepayment')) { try { const j = await r.json(); apiCalls.push({ response: { code: j.code, success: j.success, message: j.message } }); } catch (e) {} } });
  await page.addInitScript(() => {
    window.__cap = [];
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
      if (n.nodeType === 1 && /el-message|el-notification|el-message-box/.test(n.className || '')) window.__cap.push((n.innerText || n.textContent || '').trim());
    }))).observe(document, { childList: true, subtree: true });
  });

  // STEP1 登录态
  await page.goto(BASE + '/index', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const bodyText = await page.locator('body').innerText();
  assert('登录态(欢迎ttc)', bodyText.includes('欢迎') && bodyText.includes('ttc'), 'body含欢迎/ttc=' + (bodyText.includes('欢迎') && bodyText.includes('ttc')));

  // STEP2 进列表
  await page.getByRole('tab', { name: '合同' }).click();
  await page.waitForTimeout(4000);
  assert('进入采购合同列表', page.url().includes('/contract/purchase/list'), 'url=' + page.url());

  // STEP3 搜目标合同
  const box = page.locator('.filter-item').filter({ has: page.locator('#label-customerContractCode') }).locator('input');
  await box.fill(CCODE);
  await page.getByRole('button', { name: '查询' }).click();
  await page.waitForTimeout(4000);
  const hit = await page.locator('tr').filter({ hasText: CCODE }).count();
  assert('查询结果含目标合同', hit >= 1, '命中行数=' + hit);
  fs.writeFileSync(OUT + '/01-list.png', await page.screenshot());

  // STEP4 行操作 → 下拉 → 弹窗
  const row = page.locator('tr').filter({ hasText: CCODE }).first();
  await row.getByText('操作', { exact: true }).click();
  await page.waitForTimeout(600);
  const prepayItem = page.locator('.el-dropdown-menu__item').filter({ hasText: '添加预付款账单' });
  assert('下拉含添加预付款账单', await prepayItem.count() >= 1, '菜单项数=' + await prepayItem.count());
  await prepayItem.first().click({ force: true }); // span 包裹拦截 pointer events，force 点
  await page.waitForTimeout(2500);
  const dlg = page.locator('.el-dialog').filter({ hasText: '添加预付款账单' });
  const dlgOk = await dlg.count() >= 1;
  assert('弹窗打开', dlgOk, '弹窗数=' + await dlg.count());
  if (!dlgOk) throw new Error('弹窗未打开，停止执行');
  const dlgText = (await dlg.first().innerText()).replace(/\n/g, ' | ');
  fs.writeFileSync(OUT + '/02-dialog-before.txt', dlgText);
  say('  弹窗初始字段: ' + dlgText.slice(0, 300));
  // 动态解析可预付数量，避免写死绝对值导致重跑假 FAIL
  const availBeforeUI = Number(dlgText.match(/可预付数量 \| ([\d.]+) 吨/)?.[1]);
  say('  弹窗可预付数量(动态读取)=' + availBeforeUI);
  assert('弹窗显示可预付数量(>0)', Number.isFinite(availBeforeUI) && availBeforeUI > 0, '解析值=' + availBeforeUI);
  assert('弹窗显示保证金剩余5吨', dlgText.includes('5 吨'), '含5吨=' + dlgText.includes('5 吨'));
  assert('弹窗释放方式按比例冲抵', dlgText.includes('按比例冲抵'), '含按比例冲抵=' + dlgText.includes('按比例冲抵'));

  // STEP5 填预付数量 1 吨（预付数量是 el-input-number，定位 label 相邻 input）
  const numInput = dlg.first().locator('.el-form-item').filter({ hasText: '预付数量' }).locator('input').first();
  await numInput.fill(String(PREPAY));
  await numInput.press('Tab');
  await page.waitForTimeout(800);
  const dlgAfter = (await dlg.first().innerText()).replace(/\n/g, ' | ');
  fs.writeFileSync(OUT + '/03-dialog-filled.txt', dlgAfter);
  say('  填1吨后公式: ' + dlgAfter.match(/预付金额 =.*?元/)?.[0]);
  assert('自动算预付金额900元', /预付金额 =.*?900/.test(dlgAfter), '公式=' + (dlgAfter.match(/预付金额 =.*?元/)?.[0] || '无'));

  // STEP6 提交：确定按钮（弹窗 footer）
  const confirmBtn = dlg.first().getByRole('button', { name: '确定' });
  await confirmBtn.click();
  await page.waitForTimeout(3000);
  const cap = await page.evaluate(() => JSON.stringify({ toast: window.__cap }));
  fs.writeFileSync(OUT + '/04-captured.json', cap);
  say('  捕获的瞬时提示: ' + cap);
  assert('提交提示操作成功', cap.includes('操作成功'), '捕获=' + cap);

  // STEP7 接口断言
  const payReq = apiCalls.find(x => x.body);
  const payResp = apiCalls.find(x => x.response);
  fs.writeFileSync(OUT + '/05-api.json', JSON.stringify(apiCalls, null, 2));
  say('  接口请求: ' + (payReq ? payReq.body : '未捕获'));
  say('  接口响应: ' + (payResp ? JSON.stringify(payResp.response) : '未捕获'));
  assert('payPrepayment 接口成功', !!payResp && payResp.response.code === 0 && payResp.response.success === true,
    '响应=' + (payResp ? JSON.stringify(payResp.response) : '无'));
  if (payReq) {
    const b = JSON.parse(payReq.body);
    assert('接口入参 prepayQuantity=1', Number(b.prepayQuantity) === PREPAY, 'prepayQuantity=' + b.prepayQuantity);
    assert('接口入参 prepaymentAmount=900', Number(b.prepaymentAmount) === 900, 'prepaymentAmount=' + b.prepaymentAmount);
  }

  // STEP8 DB 断言
  const after = (await q('SELECT COUNT(*) AS n FROM dbp_pay_order WHERE contract_id=?', [CID]))[0];
  const newRow = (await q('SELECT id,prepay_quantity,total_amount,pay_order_no FROM dbp_pay_order WHERE contract_id=? ORDER BY id DESC LIMIT 1', [CID]))[0];
  const cAfter = (await q('SELECT prepaid_num FROM dbt_contract WHERE id=?', [CID]))[0];
  say('  DB: 行数', before.n, '→', after.n, ' prepaid_num', String(cBefore.prepaid_num), '→', String(cAfter.prepaid_num), ' 最新单', JSON.stringify(newRow));
  assert('DB 预付单新增1条', after.n === before.n + 1, `${before.n}→${after.n}`);
  assert('DB prepay_quantity=1', Number(newRow.prepay_quantity) === PREPAY, 'prepay_quantity=' + newRow.prepay_quantity);
  // 源码 ContractService.java:1281 payPrepayment 将 prepaid_num 直接置为本次预付量（覆盖语义，非累加）
  assert('DB 合同prepaid_num=本次预付量(覆盖语义)', Number(cAfter.prepaid_num) === PREPAY, `${cBefore.prepaid_num}→${cAfter.prepaid_num}，期望=${PREPAY}，依据ContractService:1281`);

  // STEP9 UI 回显：重开弹窗看可预付数量
  await row.getByText('操作', { exact: true }).click();
  await page.waitForTimeout(600);
  await page.locator('.el-dropdown-menu__item').filter({ hasText: '添加预付款账单' }).first().click({ force: true });
  await page.waitForTimeout(2500);
  const dlg2 = page.locator('.el-dialog').filter({ hasText: '添加预付款账单' });
  const dlg2Text = (await dlg2.first().innerText()).replace(/\n/g, ' | ');
  fs.writeFileSync(OUT + '/06-dialog-after.txt', dlg2Text);
  say('  回显弹窗: ' + dlg2Text.slice(0, 250));
  const availAfterUI = Number(dlg2Text.match(/可预付数量 \| ([\d.]+) 吨/)?.[1]);
  assert('UI回显 可预付数量减少1吨', Math.abs(availAfterUI - (availBeforeUI - PREPAY)) < 0.0001,
    `${availBeforeUI}→${availAfterUI}，期望=${availBeforeUI - PREPAY}`);
  fs.writeFileSync(OUT + '/07-final.png', await page.screenshot());

} catch (e) {
  say('  [异常终止] ' + e.message);
  FAIL++;
} finally {
  if (ctx) await ctx.close();
  await browser.close();
  await db.end();
  say('# 浏览器会话与DB连接已关闭（无残留）');
}

say('');
say('===== 汇总: PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
say('# 证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', `PASS=${PASS} FAIL=${FAIL}\nSCRIPT_SHA256=${scriptHash}\n`);
process.exit(FAIL === 0 && PASS > 0 ? 0 : 1);
