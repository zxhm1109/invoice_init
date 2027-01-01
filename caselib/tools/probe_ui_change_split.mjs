// 受控实测：合同变更（applyType=3）UI 路径
// 1) API 建一张本脚本专用的生效采购合同（0 保证金，避免保证金干扰）
// 2) UI：采购合同列表 → 行菜单「变更」→ 拆分/变更页 → 填拆分数量 → 提交
// 3) 抓 POST /huanghe/tradeTicket/save 请求体 + 页面提示 + 截图 + DB 断言
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { openUi } from './regression/ui_layer.mjs';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const OUT = HERE + '/reports/ui-change-probe-' + Date.now();
fs.mkdirSync(OUT + '/ui', { recursive: true });
const log = (s) => { console.log(s); fs.appendFileSync(OUT + '/probe.log', String(s) + '\n'); };

const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json;charset=utf-8' };
const post = async (p, b) => { const r = await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } return { http: r.status, json: j }; };
const get = async (p) => { const r = await fetch(API + p, { headers: H }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } return { http: r.status, json: j }; };

// 模板取最近一次回归的 A1 payload（测试库真实初始数据，非臆造）
const tplPath = HERE + '/reports/regression/2026-11-24/16e3456c_895f716d/171158/A1-create-payload.json';
const tpl = JSON.parse(fs.readFileSync(tplPath, 'utf8'));
const suffix = String(Date.now()).slice(-10);
const CODE = 'QA-CORE-UIC-' + suffix;
const payload = {
  ...tpl, customerContractCode: CODE, memo: 'QA核心-UI变更实测-' + suffix,
  ttDetailAddDTO: { ...tpl.ttDetailAddDTO, depositRate: 0, depositAmount: 0 }
};
fs.writeFileSync(OUT + '/create-payload.json', JSON.stringify(payload, null, 2));
const cr = await post('/huanghe/tradeTicket/save', payload);
fs.writeFileSync(OUT + '/create-response.json', JSON.stringify(cr.json, null, 2));
log('CREATE code=' + cr.json.code + ' msg=' + (cr.json.message || cr.json.msg));
const ttId = cr.json.data?.id;
if (ttId) {
  const ef = await get('/huanghe/tradeTicket/takeEffect?id=' + ttId);
  log('TAKEEFFECT code=' + ef.json.code + ' msg=' + (ef.json.message || ef.json.msg));
}
const db = await mysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];
const c = (await q('SELECT id,contract_code,customer_contract_code,status,contract_num FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [CODE]))[0];
log('CONTRACT=' + JSON.stringify(c));
if (!c || Number(c.status) !== 5) { log('!! 造数未生效，终止'); await db.end(); process.exit(1); }

const u = await openUi();
const netSave = [];
u.page.on('request', (r) => {
  if (r.url().includes('tradeTicket/save') || r.url().includes('tradeTicket/update')) netSave.push({ url: r.url(), body: r.postData() });
});
try {
  if (!await u.gotoHome()) throw new Error('登录态失效');
  await u.nav('合同', '/contract/purchase/list');
  await u.waitText(/合同编号[\s\S]*导出/, 20000);
  await u.filter('customerContractCode', CODE);
  await u.sleep(1200);
  const rw = u.row(CODE);
  if (await rw.count() === 0) throw new Error('列表未命中新合同');
  const menus = await u.openRowMenu(rw);
  log('行菜单=' + JSON.stringify(menus));
  if (!menus.includes('变更')) throw new Error('行菜单无「变更」');
  await u.clickMenuItem('变更');
  await u.sleep(3000);
  log('跳转后 url=' + u.page.url());
  await u.shot('01-split-page.png', OUT);
  // 填拆分数量：第一个 el-input-number
  const numInput = u.page.locator('.el-table__body .el-input-number input').first();
  const hasNum = await numInput.count();
  log('拆分数量输入框=' + hasNum);
  if (hasNum) {
    const canSplit = await u.page.locator('.el-table__body tbody tr').first().innerText();
    log('首行=' + canSplit.replace(/\s+/g, ' ').slice(0, 200));
    await numInput.click({ clickCount: 3 });
    await numInput.fill('5');
    await u.page.keyboard.press('Tab');
    await u.sleep(800);
  }
  await u.shot('02-split-filled.png', OUT);
  // 提交
  await u.page.locator('button:has-text("提交")').last().click();
  await u.sleep(4000);
  const t = await u.text();
  await u.shot('03-after-submit.png', OUT);
  log('=== 提交后页面文本(尾部) ===\n' + t.slice(-600));
  fs.writeFileSync(OUT + '/after-submit.txt', t);
} catch (e) {
  log('UI ERROR: ' + e.message);
  await u.shot('error.png', OUT).catch(() => {});
} finally {
  fs.writeFileSync(OUT + '/net-save.json', JSON.stringify(netSave, null, 2));
  log('== tradeTicket/save 请求数=' + netSave.length + ' ==');
  for (const n of netSave) log('  POST body=' + String(n.body).slice(0, 600));
  await u.close();
}

// DB 核实：本次变更是否落库
const tt3 = await q('SELECT id,apply_no,apply_type,status,source_contract_id,source_contract_code,customer_contract_code,memo FROM dbt_trade_ticket WHERE apply_type=3 AND source_contract_id=? ORDER BY id DESC LIMIT 3', [c.id]);
const child = await q('SELECT id,contract_code,customer_contract_code,contract_source,parent_id,status,contract_num FROM dbt_contract WHERE customer_contract_code LIKE ? AND is_deleted=0 ORDER BY id DESC LIMIT 2', [CODE + '-%']);
log('TT(applyType=3)=' + JSON.stringify(tt3));
log('CHILD=' + JSON.stringify(child));
fs.writeFileSync(OUT + '/db-result.json', JSON.stringify({ contract: c, tt3, child }, null, 2));
await db.end();
log('证据目录: ' + OUT);
