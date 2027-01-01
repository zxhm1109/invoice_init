const mysql = require('mysql2/promise');
const { dbOptions } = require('./lib/config.mjs'); // 连接信息统一取自 config/caselib.config.json
(async () => {
  const c = await mysql.createConnection(dbOptions());
  // 复现明细导出司机列空值根因：同一明细集合，严格口径 vs 宽松口径
  const [strict] = await c.query(`SELECT COUNT(*) n FROM dbt_contract_deriver WHERE is_deleted = 0 AND status = 1`);
  const [loose] = await c.query(`SELECT COUNT(*) n FROM dbt_contract_deriver WHERE (is_deleted = 0 OR is_deleted IS NULL) AND status = 1`);
  console.log('status=1 rows: strict(is_deleted=0) =', strict[0].n, '| loose(0 or NULL) =', loose[0].n);
  const [nullCnt] = await c.query('SELECT COUNT(*) n FROM dbt_contract_deriver WHERE is_deleted IS NULL');
  const [zeroCnt] = await c.query('SELECT COUNT(*) n FROM dbt_contract_deriver WHERE is_deleted = 0');
  console.log('is_deleted NULL =', nullCnt[0].n, '| is_deleted = 0 =', zeroCnt[0].n);
  const [firstNull] = await c.query('SELECT MIN(id) mid FROM dbt_contract_deriver WHERE is_deleted IS NULL');
  console.log('first is_deleted=NULL record id =', firstNull[0].mid);
  // 按明细导出 SQL 同口径：258 行中有司机的行数
  const [m] = await c.query(`SELECT
    SUM(CASE WHEN EXISTS(SELECT 1 FROM dbt_contract_deriver dr WHERE dr.delivery_id=g.id AND dr.is_deleted=0 AND dr.status=1) THEN 1 ELSE 0 END) strict_hit,
    SUM(CASE WHEN EXISTS(SELECT 1 FROM dbt_contract_deriver dr WHERE dr.delivery_id=g.id AND (dr.is_deleted=0 OR dr.is_deleted IS NULL) AND dr.status=1) THEN 1 ELSE 0 END) loose_hit,
    COUNT(*) total
    FROM dbt_contract_delivery_detail a JOIN dbt_contract_delivery g ON a.contract_delivery_id=g.id AND g.is_deleted=0
    WHERE a.is_deleted=0 AND g.delivery_status<>6`);
  console.log('detail-export same-grain driver hit:', JSON.stringify(m[0]));
  // 客户列来源对照：g.buyer_name 为空的明细行数
  const [b] = await c.query(`SELECT SUM(CASE WHEN g.buyer_name IS NULL OR g.buyer_name='' THEN 1 ELSE 0 END) empty_buyer, COUNT(*) total
    FROM dbt_contract_delivery_detail a JOIN dbt_contract_delivery g ON a.contract_delivery_id=g.id AND g.is_deleted=0
    WHERE a.is_deleted=0 AND g.delivery_status<>6`);
  console.log('g.buyer_name empty rows:', JSON.stringify(b[0]));
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
