const mysql = require('mysql2/promise');
const { dbOptions } = require('./lib/config.mjs'); // 连接信息统一取自 config/caselib.config.json
(async () => {
  const c = await mysql.createConnection(dbOptions());
  const [r] = await c.query('SELECT id,delivery_id,driver_name,is_deleted,status FROM dbt_contract_deriver ORDER BY id DESC LIMIT 5');
  console.log('newest:', JSON.stringify(r));
  const [o] = await c.query('SELECT id,delivery_id,driver_name,is_deleted,status FROM dbt_contract_deriver ORDER BY id ASC LIMIT 3');
  console.log('oldest:', JSON.stringify(o));
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
