// TC-HT-FD-04：合同提货方式字典 delivery_method 子项不应重复
import { openDb } from './ht_lib.mjs';

export default async function run() {
  const { conn, q } = await openDb();
  try {
    const rows = await q(`
      SELECT c.dict_value AS v, COUNT(*) AS n
      FROM sys_dict c JOIN sys_dict p ON c.parent_id = p.id
      WHERE p.dict_code = 'delivery_method' AND c.is_deleted = 0
      GROUP BY c.dict_value HAVING COUNT(*) > 1 ORDER BY c.dict_value`);
    const detail = await q(`
      SELECT c.dict_value AS v, c.dict_name AS name, c.order_num AS ord
      FROM sys_dict c JOIN sys_dict p ON c.parent_id = p.id
      WHERE p.dict_code = 'delivery_method' AND c.is_deleted = 0
      ORDER BY c.dict_value, c.order_num`);
    const dup = rows.map(r => ({ value: String(r.v), count: Number(r.n) }));
    const deviated = dup.length > 0;
    return { ok: !deviated, defect: deviated, result: { expect: 'delivery_method 子项值唯一', duplicates: dup, items: detail.length, sample: detail.slice(0, 8) } };
  } finally { await conn.end(); }
}
