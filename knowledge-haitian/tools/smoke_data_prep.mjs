// 冒烟/库存用例造数前置（幂等）：向 dbs_stock_in + dbs_stock_item 造入在库库存
// 依据：前置校验『stock:在库>0』只要求 dbs_stock_item 有行（kb_cases.mjs PRECONDITION_CHECKS）；
// 数据真源：仓库=一号仓（dbb_stock_house）、商品=豆粕（dbb_goods），HTAI-SMOKE-DATA 标记幂等。
// 用法：CASELIB_PROFILE=haitian-full node knowledge-haitian/tools/smoke_data_prep.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const CASLIB = path.resolve(process.cwd(), 'caselib');
process.env.CASELIB_PROFILE = process.env.CASELIB_PROFILE || 'haitian-full';
const { dbOptions } = await import(pathToFileURL(path.join(CASLIB, 'tools/lib/config.mjs')).href);
const require2 = createRequire(path.join(CASLIB, 'package.json'));
const mysql = require2('mysql2/promise');
const conn = await mysql.createConnection(dbOptions());

const MARK = 'HTAI-SMOKE-DATA';
const [exist] = await conn.query('SELECT id FROM dbs_stock_in WHERE memo LIKE ? AND is_deleted=0 LIMIT 1', [`%${MARK}%`]);
if (exist.length) {
  console.log(JSON.stringify({ ok: true, skipped: '已存在本轮造数（幂等跳过）', stockInId: exist[0].id }));
  process.exit(0);
}
const [house] = await conn.query("SELECT id,code,name FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1");
const [goods] = await conn.query("SELECT id,goods_code,goods_name FROM dbb_goods WHERE is_deleted=0 ORDER BY id LIMIT 1");
if (!house.length || !goods.length) { console.log(JSON.stringify({ ok: false, error: '缺仓库或商品主数据' })); process.exit(1); }

const [ins] = await conn.query(
  `INSERT INTO dbs_stock_in (stock_id, stock_name, warehousing_code, warehousing_type, warehousing_num, warehousing_status, source, memo, rent_id, rent_name, is_deleted, created_by)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  [house[0].id, house[0].name, `${MARK}-IN-1`, 1, 100, 2, 1, MARK, 11, '甜头菜', MARK]
);
const stockInId = ins.insertId;
await conn.query(
  `INSERT INTO dbs_stock_item (stock_in_id, goods_id, goods_code, goods_name, brand, stock_unit, unit, model_spec, package_spec, warehousing_num, is_deleted, created_by)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  [stockInId, goods[0].id, goods[0].goods_code, goods[0].goods_name, 'HTAI冒烟', '吨', '吨', '-', '-', 100, MARK]
);
const [verify] = await conn.query('SELECT COUNT(*) n FROM dbs_stock_item WHERE is_deleted=0');
console.log(JSON.stringify({ ok: true, stockInId, stockItemIdRows: verify[0].n, house: house[0].name, goods: goods[0].goods_name, warehousingNum: 100 }));
await conn.end();
