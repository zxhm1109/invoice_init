const mysql = require('mysql2/promise');
const { dbOptions } = require('./lib/config.mjs'); // 连接信息统一取自 config/caselib.config.json
(async () => {
  const c = await mysql.createConnection(dbOptions());
  // 1. deriver 表 is_deleted 分布（验证 NULL 假说）
  const [d1] = await c.query('SELECT is_deleted, status, COUNT(*) n FROM dbt_contract_deriver GROUP BY is_deleted, status');
  console.log('deriver is_deleted/status dist:', JSON.stringify(d1));
  // 2. delivery 表 is_deleted 分布
  const [d2] = await c.query('SELECT is_deleted, COUNT(*) n FROM dbt_contract_delivery GROUP BY is_deleted');
  console.log('delivery is_deleted dist:', JSON.stringify(d2));
  // 3. 明细导出同口径：多少明细行 join 得上 delivery（g.is_deleted=0）vs 不过滤
  const [j1] = await c.query(`SELECT COUNT(*) n FROM dbt_contract_delivery_detail a
    JOIN dbt_contract_delivery g ON a.contract_delivery_id = g.id AND g.is_deleted = 0
    WHERE a.is_deleted = 0 AND g.delivery_status <> 6`);
  const [j2] = await c.query(`SELECT COUNT(*) n FROM dbt_contract_delivery_detail a
    JOIN dbt_contract_delivery g ON a.contract_delivery_id = g.id
    WHERE a.is_deleted = 0 AND g.delivery_status <> 6`);
  console.log('detail rows join delivery (is_deleted=0):', j1[0].n, ' (no filter):', j2[0].n);
  // 4. 明细导出司机子查询同口径：有当前司机的 delivery 数（两种过滤）
  const [k1] = await c.query(`SELECT COUNT(DISTINCT dr.delivery_id) n FROM dbt_contract_deriver dr WHERE dr.is_deleted = 0 AND dr.status = 1`);
  const [k2] = await c.query(`SELECT COUNT(DISTINCT dr.delivery_id) n FROM dbt_contract_deriver dr WHERE dr.status = 1`);
  const [k3] = await c.query(`SELECT COUNT(DISTINCT dr.delivery_id) n FROM dbt_contract_deriver dr WHERE (dr.is_deleted = 0 OR dr.is_deleted IS NULL) AND dr.status = 1`);
  console.log('driver deliveries: is_deleted=0 ->', k1[0].n, '| no filter ->', k2[0].n, '| is_deleted=0 or null ->', k3[0].n);
  // 5. 全量对照：明细行中 导出口径(is_deleted=0) 有司机 vs 无过滤有司机
  const [m1] = await c.query(`SELECT
    SUM(CASE WHEN EXISTS(SELECT 1 FROM dbt_contract_deriver dr WHERE dr.delivery_id=g.id AND dr.is_deleted=0 AND dr.status=1) THEN 1 ELSE 0 END) with_driver_strict,
    SUM(CASE WHEN EXISTS(SELECT 1 FROM dbt_contract_deriver dr WHERE dr.delivery_id=g.id AND dr.status=1) THEN 1 ELSE 0 END) with_driver_loose,
    COUNT(*) total
    FROM dbt_contract_delivery_detail a JOIN dbt_contract_delivery g ON a.contract_delivery_id=g.id
    WHERE a.is_deleted=0 AND g.delivery_status<>6`);
  console.log('detail rows with driver (strict vs loose):', JSON.stringify(m1[0]));
  await c.end();
})().catch(e => { console.error(e); process.exit(1); });
