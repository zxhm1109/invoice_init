const mysql = require('mysql2/promise');
const { dbOptions } = require('./lib/config.mjs'); // 连接信息统一取自 config/caselib.config.json
(async () => {
  const c = await mysql.createConnection(dbOptions());
  const [d] = await c.query('SHOW COLUMNS FROM dbt_contract_deriver');
  console.log('deriver cols:', d.map(x => x.Field).join(','));
  const [s] = await c.query('SELECT status, COUNT(*) n FROM dbt_contract_deriver WHERE is_deleted=0 GROUP BY status');
  console.log('status dist:', JSON.stringify(s));
  const [r] = await c.query('SELECT id, delivery_id, driver_name, license_plate, status, created_at FROM dbt_contract_deriver WHERE is_deleted=0 ORDER BY id DESC LIMIT 10');
  console.log('latest rows:', JSON.stringify(r, null, 1));
  // 检查导出SQL关联口径：delivery_id 是否指向 dbt_contract_delivery.id
  const [join] = await c.query(`SELECT dcd.id delivery_id, dcd.delivery_no, dd.id deriver_id, dd.driver_name, dd.license_plate, dd.status
    FROM dbt_contract_delivery dcd
    LEFT JOIN dbt_contract_deriver dd ON dcd.id = dd.delivery_id AND dd.status = 1
    WHERE dcd.is_deleted = 0 AND dcd.delivery_status != 6
    ORDER BY dcd.id DESC LIMIT 8`);
  console.log('export-join sample (list export口径):', JSON.stringify(join, null, 1));
  await c.end();
})().catch(e => { console.error(e); process.exit(1); });
