// UI 层共享底座 v2（2026-12-21）——核心回归 UI 执行的唯一底座
// 目标：同时治「不到位」与「不稳定」，且不改变 openUi() 返回接口（回归脚本零改动）
//
// 稳定性改造（治不稳定）：
//   1. 登录态判据通用化：ready() 用框架级标志（侧边栏/顶部 tab + 非登录页），账号从配置读、只做日志不进判据；
//   2. 条件等待替代固定 sleep：waitFor/settle（网络空闲 + loading 退场），底座内部不再裸 sleep；
//   3. 语义定位：cellByHeader 按表头文字找列、locateByText 按可见文本定位，不硬编码列序号；
//   4. 应用内导航（tab → 侧边栏），不深链；只注入 cookies，不注入 localStorage；禁用 HttpsUpgrades。
//
// 有效性改造（治不到位）：
//   5. 全量网络留痕：requests[] 记录所有 xhr/fetch（method/url/参数/status），netReport() 给出参数与收敛性统计；
//   6. 收支类型归一：normalizeAmountType 兼容字典 label 与原始码，断言按 dir 判断，禁用 includes('划出')；
//   7. 失败快照：snapshot() 落 DOM 片段 + 网络摘要 + 截图，排障不再临时写探查脚本。
//
// 边界：本模块只提供能力，不产生断言；断言与用例判定由 run_core_regression.mjs 统一记录。
// 写操作仍走真实 UI 点击（UI 是 E2E，不是观测器）；可重跑靠「样本工厂」——用例用 API 预置专属样本，
// UI 只操作自己的样本，失败重放同一预置样本（见 UI-EXECUTION.md §3.2）。
import fs from 'fs';
import { chromium } from 'playwright-core';
import { HERE as CONFIG_HERE, WEB, chromePath, uiStatePath, profileName, runtime, cfg } from '../lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const BASE = WEB();
const CHROME = chromePath();
const ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-features=HttpsUpgrades,HttpsFirstMode,HttpsFirstBalancedMode'];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---- 可独立测试的纯函数（ui_layer.test.mjs 覆盖；不依赖浏览器）----

/** 收支类型归一：兼容字典 label 与原始码，返回 {dir, raw, label}；dir ∈ in|out|unknown */
export function normalizeAmountType(raw) {
  const s = String(raw ?? '').trim();
  const DICT = {
    '1': { dir: 'out', label: '转出' }, '2': { dir: 'in', label: '转入' },
    '3': { dir: 'in', label: '划入' }, '4': { dir: 'out', label: '划出' },
    '5': { dir: 'out', label: '退款' }, '6': { dir: 'in', label: '收回' },
  };
  if (DICT[s]) return { ...DICT[s], raw: s };
  const hit = Object.entries(DICT).find(([, v]) => s.includes(v.label));
  if (hit) return { ...hit[1], raw: hit[0] };
  const dir = /转入|划入|收入|收回|充值/.test(s) ? 'in' : /转出|划出|支出|退款|扣减/.test(s) ? 'out' : 'unknown';
  return { dir, raw: s, label: s };
}

/** 请求收敛统计：按去 query 的 URL 分组，count > threshold 标记 repeat，附首次参数样本 */
export function summarizeRequests(requests, threshold = 5) {
  const groups = new Map();
  for (const r of requests || []) {
    const path = String(r.url || '').split('?')[0];
    const key = (r.method || 'GET') + ' ' + path;
    if (!groups.has(key)) groups.set(key, { api: key, method: r.method || 'GET', count: 0, params: r.postData || '', status: {} });
    const g = groups.get(key);
    g.count++;
    if (r.status) g.status[r.status] = (g.status[r.status] || 0) + 1;
  }
  const byUrl = [...groups.values()].map(g => ({ ...g, repeat: g.count > threshold }));
  return {
    total: (requests || []).length,
    repeats: byUrl.filter(g => g.repeat).sort((a, b) => b.count - a.count),
    byUrl: byUrl.sort((a, b) => b.count - a.count),
  };
}

/** 按表头文字找列索引（语义定位，不硬编码列序号）；返回 -1 表示未找到 */
export function headerColumnIndex(headers, text) {
  const list = (headers || []).map(h => String(h || '').trim());
  const idx = list.findIndex(h => h === text);
  if (idx >= 0) return idx;
  return list.findIndex(h => h.includes(text));
}

/** 打开一个已登录的 UI 会话（懒加载：回归脚本在需要 UI 的用例首次调用时才启动浏览器） */
export async function openUi() {
  const state = JSON.parse(fs.readFileSync(uiStatePath(), 'utf8'));
  const account = (() => { try { return (cfg().systems?.CTRM?.auth?.account || cfg().tester || ''); } catch { return ''; } })();
  // 有头模式：AITF_UI_HEADFUL=1 时打开真实浏览器窗口（slowMo 250ms 放慢操作便于人工旁观）
  const headful = /^(1|true)$/i.test(process.env.AITF_UI_HEADFUL || '');
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: headful ? false : (runtime().headless !== false),
    args: ARGS,
    ...(headful ? { slowMo: 250 } : {}),
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await ctx.addCookies(state.cookies.map(c => ({
    name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
    httpOnly: !!c.httpOnly, secure: !!c.secure, sameSite: c.sameSite || 'Lax'
  })));
  const page = await ctx.newPage();

  // 全量网络留痕：requests[] 记所有 xhr/fetch；netErrors 保留（兼容 u.netErrors.slice(-3)）
  const requests = [];
  const netErrors = [];
  let inflight = 0;
  const isXhr = (r) => ['xhr', 'fetch'].includes(r.resourceType());
  page.on('request', r => {
    if (!isXhr(r)) return;
    inflight++;
    requests.push({ method: r.method(), url: r.url(), postData: r.postData() || '', status: 0, ts: Date.now() });
  });
  page.on('response', r => {
    if (!isXhr(r.request())) return;
    if (r.status() >= 400) netErrors.push(r.status() + ' ' + r.url().slice(-80));
    const rec = [...requests].reverse().find(x => x.url === r.url() && x.status === 0);
    if (rec) rec.status = r.status();
  });
  page.on('requestfinished', r => { if (isXhr(r)) inflight = Math.max(0, inflight - 1); });
  page.on('requestfailed', r => { if (isXhr(r)) { inflight = Math.max(0, inflight - 1); netErrors.push('REQ_FAIL ' + r.url().slice(-80)); } });
  page.on('pageerror', e => netErrors.push('JS_ERROR ' + String(e.message).slice(0, 100)));

  const text = async () => page.evaluate(() => document.body?.innerText || '').catch(() => '');
  const waitText = async (re, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const t = await text(); if (re.test(t)) return t; await sleep(400); }
    return '';
  };
  // 条件等待：waitForFunction 轮询 DOM 条件，替代「点了就 sleep(N)」
  const waitFor = async (fn, timeout = 15000, label = '') => {
    try { await page.waitForFunction(fn, null, { timeout, polling: 200 }); return true; }
    catch { throw new Error('条件等待超时' + (label ? ': ' + label : '')); }
  };
  // 网络空闲 + loading 退场：查询/提交后的稳定判据
  const settle = async (opts = {}) => {
    const { quietMs = 300, timeout = 10000 } = opts;
    const end = Date.now() + timeout;
    let quietSince = 0;
    while (Date.now() < end) {
      const loading = await page.evaluate(() => [...document.querySelectorAll('.el-loading-mask')].some(x => x.offsetParent)).catch(() => false);
      if (inflight === 0 && !loading) {
        if (!quietSince) quietSince = Date.now();
        if (Date.now() - quietSince >= quietMs) return true;
      } else quietSince = 0;
      await sleep(150);
    }
    return false;
  };
  // 通用登录态判据：框架级标志 + 非登录页；账号只写日志，不进判据
  const ready = async () => {
    const t = await text();
    const hasFrame = /login|登录/.test(page.url()) ? false
      : await page.evaluate(() => !!document.querySelector('.el-menu,.el-tabs__item,.sidebar')).catch(() => false);
    return hasFrame && t.length > 20;
  };
  const gotoHome = async () => {
    await page.goto(BASE + '/index', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const end = Date.now() + 25000;
    while (Date.now() < end && !await ready()) await sleep(400);
    return await ready() ? (await text()).slice(0, 120) : '';
  };
  // 应用内导航：顶部一级菜单（兼容 el-menu 本系统实现 / el-tabs）→ 侧边栏链接；
  // 点击后校验 URL 含目标路由，不符即抛错——**全局禁止 URL 直跳**（用户 2026-12-30 两次旁观反馈整改）
  const nav = async (tabText, hrefPart) => {
    const top = page.locator('.el-menu-item:visible, .el-sub-menu__title:visible, .el-tabs__item:visible')
      .filter({ hasText: new RegExp(`^\\s*${tabText}\\s*$`) }).first();
    if (!await top.count()) throw new Error('顶部菜单不存在: ' + tabText);
    await top.click({ scrollBehavior: 'if-needed' });
    await sleep(500);
    const loc = page.locator(`a[href*="${hrefPart}"]`).first();
    const end = Date.now() + 15000;
    while (Date.now() < end && await loc.count() === 0) await sleep(400);
    if (await loc.count() === 0) throw new Error('侧边栏链接不存在: ' + hrefPart);
    await loc.click({ scrollBehavior: 'if-needed' });
    await settle({ timeout: 8000 }).catch(() => {});
    const cur = new URL(page.url()).pathname;
    if (!cur.includes(hrefPart)) throw new Error(`菜单点击后 URL 不符：期望含 ${hrefPart}，实际 ${cur}`);
  };
  // CommonFilter 筛选：span#label-<key> 后第一个 input 填值，点「查询」，等网络空闲
  const filter = async (key, value) => {
    const input = page.locator(`xpath=//span[@id="label-${key}"]/following::input[1]`);
    const end = Date.now() + 10000;
    while (Date.now() < end && await input.count() === 0) await sleep(400);
    if (await input.count() === 0) throw new Error('筛选输入框不存在: ' + key);
    await input.fill(String(value));
    await page.locator('button:has-text("查询")').first().click();
    await settle({ timeout: 10000 }).catch(() => {});
  };
  const row = (txt) => page.locator('.el-table__body tbody tr').filter({ hasText: txt }).first();
  // 语义定位：按表头文字读指定行的单元格值（rowLoc 省略则取首行）
  const cellByHeader = async (headerText, rowLoc) => {
    const headers = await page.evaluate(() => [...document.querySelectorAll('.el-table__header th')].map(x => (x.innerText || '').trim())).catch(() => []);
    const idx = headerColumnIndex(headers, headerText);
    if (idx < 0) return null;
    const target = rowLoc || page.locator('.el-table__body tbody tr').first();
    return await target.locator('td').nth(idx).innerText().catch(() => null);
  };
  // 语义定位：按可见文本找按钮/链接（不硬编码选择器列序号）
  const locateByText = (textVal) => page.locator(`button:has-text("${textVal}"), a:has-text("${textVal}"), .el-dropdown-menu__item:has-text("${textVal}")`).first();
  const openRowMenu = async (rowLoc) => {
    await rowLoc.locator('.el-dropdown').first().click({ timeout: 6000 });
    await waitFor(() => [...document.querySelectorAll('.el-dropdown-menu__item')].some(x => x.offsetParent), 6000, '行菜单展开').catch(() => {});
    return page.evaluate(() => [...document.querySelectorAll('.el-dropdown-menu__item')]
      .filter(x => x.offsetParent).map(x => (x.innerText || '').trim()));
  };
  const clickMenuItem = async (exact) => {
    const items = page.locator('.el-dropdown-menu__item').filter({ hasText: exact });
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      if (((await items.nth(i).innerText()) || '').trim() === exact) { await items.nth(i).click(); return true; }
    }
    return false;
  };
  const confirmBox = async () => {
    const btn = page.locator('.el-message-box__btns button:has-text("确定")').first();
    const end = Date.now() + 8000;
    while (Date.now() < end && await btn.count() === 0) await sleep(300);
    if (await btn.count() === 0) throw new Error('确认弹窗未出现');
    await btn.click();
  };
  const shot = (name, outDir) => page.screenshot({ path: outDir + '/ui/' + name, animations: 'disabled', timeout: 15000 }).catch(() => {});
  // 失败快照：DOM 片段 + 网络摘要 + 截图，排障不再临时写探查脚本
  const snapshot = async (name, outDir) => {
    fs.mkdirSync(outDir + '/ui', { recursive: true });
    const dom = (await text()).slice(0, 6000);
    const net = summarizeRequests(requests);
    fs.writeFileSync(`${outDir}/ui/${name}.dom.txt`, dom);
    fs.writeFileSync(`${outDir}/ui/${name}.network.json`, JSON.stringify({ ...net, errors: netErrors.slice(-20) }, null, 2));
    await page.screenshot({ path: `${outDir}/ui/${name}.png`, animations: 'disabled', timeout: 15000 }).catch(() => {});
    return { domBytes: dom.length, netTotal: net.total, repeats: net.repeats.length };
  };
  const netReport = () => ({ ...summarizeRequests(requests), errors: netErrors.slice(-20) });
  const close = async () => { try { await ctx.close(); } catch {} try { await browser.close(); } catch {} };

  return {
    browser, ctx, page, netErrors, requests,
    text, waitText, waitFor, settle, ready, gotoHome, nav, filter, row,
    cellByHeader, locateByText, openRowMenu, clickMenuItem, confirmBox,
    shot, snapshot, netReport, close, sleep,
    meta: { profile: profileName(), account, base: BASE },
  };
}
