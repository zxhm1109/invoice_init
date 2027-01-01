// 取真实账单/应付单 ID 供 ERP 支付类工具正向探活
import mysql from 'mysql2/promise';
import { cfg } from '../lib/config.mjs';

const d = cfg().db;
const conn = await mysql.createConnection({
  host: d.host, port: d.port, user: d.user, password: d.password,
  database: d.database, charset: d.charset || 'utf8mb4',
});
const [po] = await conn.execute(
  `SELECT * FROM dbp_pay_order WHERE is_deleted=0 ORDER BY id DESC LIMIT 5`);
console.log('pay_order:', JSON.stringify(po));
const [pm] = await conn.execute(
  `SELECT * FROM dbp_pay_payment WHERE is_deleted=0 ORDER BY id DESC LIMIT 5`);
console.log('pay_payment:', JSON.stringify(pm));
await conn.end();
