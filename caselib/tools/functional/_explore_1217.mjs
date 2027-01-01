import { openDb } from './ftlib.mjs';
const { db, q } = await openDb();
const show = async (label, sql) => {
  try {
    const rows = await q(sql);
    console.log('\n### ' + label + ' (' + rows.length + ')');
    console.log(JSON.stringify(rows.slice(0, 12)));
  } catch (e) { console.log('\n### ' + label + ' ERROR: ' + e.message); }
};

await show('same delivery_no multi detail', `
  SELECT g.delivery_no, COUNT(*) cnt, GROUP_CONCAT(DISTINCT a.sales_type) st
  FROM dbt_contract_delivery_detail a
  JOIN dbt_contract_delivery g ON g.id=a.contract_delivery_id AND g.is_deleted=0
  WHERE a.is_deleted=0 AND g.delivery_status<>6
  GROUP BY g.delivery_no HAVING cnt>=2 ORDER BY cnt DESC LIMIT 12`);

await show('4810 details', `
  SELECT a.id, a.goods_name, a.apply_num, a.settle_num, a.invoiced_num, a.invoice_status, a.sales_type,
         a.pay_status, a.contract_id, a.goods_id, a.category_name, a.customer_contract_code,
         g.delivery_no, g.delivery_status
  FROM dbt_contract_delivery_detail a
  JOIN dbt_contract_delivery g ON g.id=a.contract_delivery_id AND g.is_deleted=0
  WHERE g.delivery_no='4810' AND a.is_deleted=0 ORDER BY a.id`);

await show('detail with multi valid invoices', `
  SELECT r.ref_biz_id AS did, COUNT(DISTINCT i.id) cnt_valid, GROUP_CONCAT(DISTINCT i.invoice_number) nums,
         SUM(r.business_num) sum_biz, MAX(i.invoice_date) max_date, a.invoice_status, a.invoiced_num, a.settle_num
  FROM dbp_invoice_relation r
  JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0 AND i.status NOT IN (4,5)
  JOIN dbt_contract_delivery_detail a ON a.id=r.ref_biz_id AND a.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1'
  GROUP BY r.ref_biz_id HAVING cnt_valid>=2 ORDER BY cnt_valid DESC LIMIT 10`);

await show('invoice status distribution in relations', `
  SELECT i.status, COUNT(*) cnt FROM dbp_invoice_relation r
  JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1' GROUP BY i.status ORDER BY i.status`);

await show('detail only invalid invoices', `
  SELECT r.ref_biz_id AS did, COUNT(*) rel_cnt, GROUP_CONCAT(DISTINCT i.invoice_number) nums, SUM(r.business_num) sum_biz,
         a.invoice_status, a.invoiced_num
  FROM dbp_invoice_relation r
  JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0
  JOIN dbt_contract_delivery_detail a ON a.id=r.ref_biz_id AND a.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1' AND i.status IN (4,5)
    AND NOT EXISTS (SELECT 1 FROM dbp_invoice_relation r2 JOIN dbp_invoice i2 ON i2.id=r2.invoice_id AND i2.is_deleted=0
                    WHERE r2.ref_biz_id=r.ref_biz_id AND r2.ref_biz_type='1' AND r2.is_deleted=0 AND i2.status NOT IN (4,5))
  GROUP BY r.ref_biz_id LIMIT 10`);

await show('detail with invalid + valid invoices', `
  SELECT r.ref_biz_id AS did,
         SUM(CASE WHEN i.status NOT IN (4,5) THEN r.business_num ELSE 0 END) valid_biz,
         SUM(r.business_num) all_biz,
         GROUP_CONCAT(DISTINCT CASE WHEN i.status NOT IN (4,5) THEN i.invoice_number END) valid_nums,
         COUNT(DISTINCT CASE WHEN i.status NOT IN (4,5) THEN i.id END) valid_cnt,
         COUNT(DISTINCT CASE WHEN i.status IN (4,5) THEN i.id END) invalid_cnt
  FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1'
  GROUP BY r.ref_biz_id HAVING invalid_cnt>0 AND valid_cnt>0 LIMIT 10`);

await show('invoice date range distribution', `
  SELECT MIN(i.invoice_date) mn, MAX(i.invoice_date) mx, COUNT(*) cnt,
         COUNT(DISTINCT r.ref_biz_id) details
  FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1'`);

await show('cross-boundary candidates (multi invoice dates around) ', `
  SELECT r.ref_biz_id AS did, MIN(i.invoice_date) mn, MAX(i.invoice_date) mx, COUNT(DISTINCT i.invoice_date) dc
  FROM dbp_invoice_relation r JOIN dbp_invoice i ON i.id=r.invoice_id AND i.is_deleted=0
  WHERE r.is_deleted=0 AND r.ref_biz_type='1'
  GROUP BY r.ref_biz_id HAVING dc>=2 ORDER BY dc DESC LIMIT 10`);

await show('settle events multi per detail', `
  SELECT l.delivery_detail_id AS did, COUNT(*) cnt, COUNT(DISTINCT l.event_time) dc,
         MIN(l.event_time) mn, MAX(l.event_time) mx, GROUP_CONCAT(l.event_type) ets
  FROM dbt_contract_delivery_detail_log l
  JOIN dbt_contract_delivery_detail a ON a.id=l.delivery_detail_id AND a.is_deleted=0
  WHERE l.event_type IN (2,4) AND l.is_valid=1 AND l.is_deleted=0
  GROUP BY l.delivery_detail_id HAVING cnt>=2 ORDER BY dc DESC, cnt DESC LIMIT 10`);

await show('settle same-day different-time', `
  SELECT l.delivery_detail_id AS did, DATE(l.event_time) d, COUNT(*) cnt, MIN(l.event_time) mn, MAX(l.event_time) mx
  FROM dbt_contract_delivery_detail_log l
  JOIN dbt_contract_delivery_detail a ON a.id=l.delivery_detail_id AND a.is_deleted=0
  WHERE l.event_type IN (2,4) AND l.is_valid=1 AND l.is_deleted=0
  GROUP BY l.delivery_detail_id, DATE(l.event_time) HAVING cnt>=2 LIMIT 10`);

await show('filter distinct values', `
  SELECT COUNT(*) total, COUNT(DISTINCT a.sales_type) st, COUNT(DISTINCT a.contract_id) cid,
         COUNT(DISTINCT a.goods_id) gid, COUNT(DISTINCT a.pay_status) ps,
         COUNT(DISTINCT a.category_name) cn, COUNT(DISTINCT a.customer_contract_code) ccc
  FROM dbt_contract_delivery_detail a
  JOIN dbt_contract_delivery g ON g.id=a.contract_delivery_id AND g.is_deleted=0
  WHERE a.is_deleted=0 AND g.delivery_status<>6`);

await show('candidate filter values top', `
  SELECT a.sales_type, a.pay_status, a.category_name, COUNT(*) cnt
  FROM dbt_contract_delivery_detail a
  JOIN dbt_contract_delivery g ON g.id=a.contract_delivery_id AND g.is_deleted=0
  WHERE a.is_deleted=0 AND g.delivery_status<>6
  GROUP BY a.sales_type, a.pay_status, a.category_name ORDER BY cnt DESC LIMIT 10`);

await db.end();
