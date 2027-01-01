import mysql from 'mysql2/promise';
import { dbOptions } from '../lib/config.mjs';
const c = await mysql.createConnection(dbOptions());
const q = async (s, p) => (await c.query(s, p))[0];

const a = await q(`SELECT d.id,d.delivery_no,d.delivery_status,d.delivery_mode,d.sales_type,
 (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det,
 (SELECT COUNT(*) FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1) drv
 FROM dbt_contract_delivery d WHERE d.is_deleted=0 AND d.delivery_mode=2 ORDER BY d.id DESC LIMIT 8`);
console.log('背靠背提货单:'); console.table(a);

const b = await q(`SELECT d.id,d.delivery_no,d.delivery_status,
 (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det,
 (SELECT COUNT(*) FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1) drv
 FROM dbt_contract_delivery d WHERE d.is_deleted=0 AND d.delivery_mode=2
 HAVING drv=0 ORDER BY d.id DESC LIMIT 5`);
console.log('无司机提货单:'); console.table(b);

const c2 = await q(`SELECT d.id,d.delivery_no,d.delivery_status,d.delivery_mode,
 (SELECT COUNT(*) FROM dbt_contract_delivery_detail x WHERE x.contract_delivery_id=d.id) det,
 (SELECT COUNT(*) FROM dbt_contract_deriver y WHERE y.delivery_id=d.id AND y.status=1) drv
 FROM dbt_contract_delivery d WHERE d.is_deleted=0 AND d.delivery_status IN (3,4) ORDER BY d.id DESC LIMIT 6`);
console.log('已提货/待结算(可回退):'); console.table(c2);

// 回退条件：deliveryStatus = WAIT_SETTLE(4?) 时 rollbackDelivery 清附件
const [cols] = await c.query(`SELECT * FROM dbt_contract_delivery LIMIT 1`);
const [files] = await q(`SELECT COUNT(*) c FROM information_schema.tables WHERE table_schema='jianong-ctrm' AND table_name LIKE '%file%'`).then(r => [r]);
console.log('file 相关表:', JSON.stringify(files));
const ft = await q(`SELECT table_name FROM information_schema.tables WHERE table_schema='jianong-ctrm' AND (table_name LIKE '%file%' OR table_name LIKE '%attachment%')`);
console.log(ft.map(x => x.table_name).join(', '));
await c.end();
