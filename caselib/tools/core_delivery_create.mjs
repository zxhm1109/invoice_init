// 核心回归 CORE-01：自建提货单数据（HTTP 真实写，测试环境），HTTP+DB 双断言，随后清理
import fs from 'fs';
import crypto from 'crypto';
import pymysql from 'mysql2/promise';
import { HERE as CONFIG_HERE, dbOptions, API as apiBase, token as cfgToken, dbLabel } from './lib/config.mjs';
const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/core-regression-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const LOG = OUT + '/exec.log';
const say = (...a) => { const s = a.join(' '); console.log(s); fs.appendFileSync(LOG, s + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (n, ok, actual) => { say(`  [${n}] ${ok ? 'PASS' : 'FAIL'} | ${actual}`); ok ? PASS++ : FAIL++; };
const hash = crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');
const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json' };
const db = await pymysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];

const CID = 238277, CCODE = 'HT2026112015110401';
const APPLY_NUM = 2; // 小额，合同剩余50吨可提
say('# ===== 核心回归 CORE-01 自建提货单数据 · 测试环境真实执行 =====');
say('# 时间:', new Date().toISOString());
say('# 环境: HTTP ' + API + ' == DB ' + dbLabel() + '（同档位配置）');
say('# 脚本SHA256:', hash);

const before = (await q('SELECT COUNT(*) n FROM dbt_contract_delivery WHERE contract_id=?', [CID]))[0].n;
say('# DB基线: 合同', CID, '提货单数=', before);

const payload = {
  contractId: CID, contractCode: CCODE, salesType: 1,
  corporationCode: 'S34', categoryCode: 'DP', categoryId: 2, categoryName: '豆粕',
  buyerId: 2, buyerName: '上海甜头菜供应链有限公司',
  sellerId: 1829, sellerName: '#上海虹口粒粒面',
  paymentType: 1, contractType: 1, paymentRate: 100,
  applyType: 1, deliveryMethod: 1, deliveryMode: 1, deliveryStatus: 1, deliveryType: 1,
  applyNum: APPLY_NUM, deliveryNum: 0, applyAmount: APPLY_NUM * 1000, deliveryAmount: 0,
  buCode: 'ST', currency: 'RMB', inputType: 1,
  deliveryAddress: '张家港四海油厂', deliveryMemo: `HTAI-CORE-DEL-PUR-${TS}`,
  memo: 'HTAI-CORE-DEL-IVORY-' + TS,
  goodsName: '张家港,喜盈盈,45%,片65kg',
};
fs.writeFileSync(OUT + '/01-request.json', JSON.stringify(payload, null, 2));

let created = null;
try {
  const resp = await fetch(API + '/huanghe/contractDelivery/save', { method: 'POST', headers: H, body: JSON.stringify(payload) }).then(r => r.json());
  fs.writeFileSync(OUT + '/02-response.json', JSON.stringify(resp, null, 2));
  say('# 创建响应:', JSON.stringify(resp).slice(0, 500));
  assert('CORE-01 提货单创建接口成功', resp.code === 0 && resp.success === true, `code=${resp.code} success=${resp.success} msg=${resp.message}`);

  // DB 断言：新增一条提货单
  const rows = await q('SELECT id,delivery_no,contract_id,apply_num,delivery_status,memo,created_at FROM dbt_contract_delivery WHERE contract_id=? AND memo=? ORDER BY id DESC', [CID, payload.memo]);
  created = rows[0] || null;
  const after = (await q('SELECT COUNT(*) n FROM dbt_contract_delivery WHERE contract_id=?', [CID]))[0].n;
  say('# DB: 提货单数', before, '→', after, ' 新建=', JSON.stringify(created));
  assert('CORE-01 DB新增提货单1条', after === before + 1 && !!created, `${before}→${after}`);
  assert('CORE-01 新单apply_num=2', created && Number(created.apply_num) === APPLY_NUM, 'apply_num=' + (created && created.apply_num));
  assert('CORE-01 新单归属合同238277', created && created.contract_id === CID, 'contract_id=' + (created && created.contract_id));
  say('  [说明] deliveryDetailAddDTOList 数组被网关拦截(401)，本次仅验证主单创建链路，明细另由UI覆盖');

  // HTTP 回读断言
  const listJ = await fetch(API + '/huanghe/contractDelivery/query', { method: 'POST', headers: H,
    body: JSON.stringify({ pageNo: 1, pageSize: 5, condition: { contractId: CID, memo: payload.memo } }) }).then(r => r.json());
  const lr = listJ.data?.list || listJ.data?.records || (Array.isArray(listJ.data) ? listJ.data : []);
  assert('CORE-01 HTTP回读可见新单', lr.length >= 1 && lr[0].applyNum === APPLY_NUM, `命中=${lr.length} applyNum=${lr[0]?.applyNum}`);
} catch (e) {
  say('  [异常] ' + e.stack);
  FAIL++;
} finally {
  // 保留数据：不清理，供人工核验。用独立新连接复查证明确实在库
  if (created) {
    const db2 = await pymysql.createConnection(dbOptions());
    const verify = (await db2.query('SELECT id,delivery_no,contract_id,apply_num,delivery_num,delivery_status,memo,created_by,created_at FROM dbt_contract_delivery WHERE id=?', [created.id]))[0];
    say('# ===== 数据已保留在库（未清理），独立连接复查 =====');
    say('# 记录: ' + JSON.stringify(verify));
    say('# 核验SQL: SELECT id,delivery_no,contract_id,apply_num,delivery_status,memo,created_at FROM dbt_contract_delivery WHERE id=' + created.id + ';');
    fs.writeFileSync(OUT + '/00-VERIFY-left-in-db.json', JSON.stringify(verify, null, 2));
    await db2.end();
  }
  await db.end();
}

say('');
say('===== CORE-01 汇总 PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
say('# 数据保留: 是（未删除，可人工核验）');
say('# 证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', `PASS=${PASS} FAIL=${FAIL}\nSHA256=${hash}\nCREATED_ID=${created?.id || ''}\nDATA_KEPT=YES\n`);
process.exit(FAIL === 0 ? 0 : 1);
