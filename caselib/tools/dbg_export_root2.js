const mysql = require('mysql2/promise');
const { dbOptions } = require('./lib/config.mjs'); // 连接信息统一取自 config/caselib.config.json
(async () => {
  const c = await mysql.createConnection(dbOptions());
  const [d] = await c.query("SHOW COLUMNS FROM dbt_contract_deriver WHERE Field IN ('is_deleted','status')");
  console.log('DDL:', JSON.stringify(d));
  // 4533 样本司机记录的 is_deleted（BIZ-DEXP-04 用过的样本）
  const [s] = await c.query('SELECT id,delivery_id,driver_name,is_deleted,status FROM dbt_contract_deriver WHERE delivery_id=4579');
  console.log('sample 4579:', JSON.stringify(s));
  // 11-23 之后新写入的提货单是否有司机且 is_deleted NULL
  const [n] = await c.query(`SELECT d.id delivery_id, d.delivery_no, v.id deriver_id, v.driver_name, v.is_deleted
    FROM dbt_contract_delivery d JOIN dbt_contract_deriver v ON d.id=v.delivery_id
    WHERE d.id >= 5000 ORDER BY d.id DESC LIMIT 6`);
  console.log('recent deliveries with driver:', JSON.stringify(n));
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
