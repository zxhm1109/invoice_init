// 海天 UI 真源测试数据解析器（采销双方向）
// 原则：不依赖知识库里的合成示例（多晶硅/海天物理仓/华东测试客户/42.5/11866.56），
//       全部从 haitian-ctrm 读取真实存在的商品、品类、仓库、客户、主体、合同与订单，
//       并按 sales_type=1(采购)/2(销售) 分别解析真源合同；逐条登记替换映射，绝不伪造 PASS。
import { formFill } from '../lib/suite.mjs';

export const FIXTURE_MAP = [
  [/多晶硅/g, (d) => d.goods?.goods_name || d.category?.name || ''],
  [/海天物理仓|海天一仓|海天二仓/g, (d) => d.warehouse?.name || ''],
  [/华东测试客户/g, (d) => d.customer?.customer_name || ''],
  [/海天采购主体|海天销售主体/g, (d) => d.corporation?.corporation_name || ''],
  [/测试业务员/g, (d) => d.user?.name || d.user?.account || ''],
  [/42\.5/g, (d) => d.order?.num || d.contract_num || ''],
  [/11866\.56/g, (d) => d.order?.unit_price || d.contract?.unit_price || ''],
  [/13%/g, (d) => d.tax_rate || ''],
];

export const DIRECTION_META = {
  purchase: { salesType: 1, label: '采购', routePrefix: '/contract/purchase', codePrefix: 'CDS34DP1' },
  sale: { salesType: 2, label: '销售', routePrefix: '/contract/sale', codePrefix: 'CDS34DP2' },
};

export async function resolveRealData(ctx, { direction = 'purchase', aiMark = '', caseId = '', contractType = null } = {}) {
  const q = async (sql) => {
    try { return await ctx.q(sql); } catch { return []; }
  };
  const first = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);
  const meta = DIRECTION_META[direction] || DIRECTION_META.purchase;
  // 逐用例稳定偏移：不同用例取不同真源生效合同，杜绝全模块共用同一张合同
  const seq = Number(String(caseId || '').match(/(\d+)$/)?.[1] || 0);
  const pickByCase = (rows) => (Array.isArray(rows) && rows.length ? rows[seq % rows.length] : null);

  const category = first(await q("SELECT id,name FROM dbb_category WHERE is_deleted=0 ORDER BY id LIMIT 1"));
  // 商品与仓库必须关联有效仓库（前端选商品后会按 stock_house_id 调 stockHouse/getById，脏关联会报「仓库不存在」）
  const goodsPool = await q(`SELECT g.id,g.goods_code,g.goods_name,g.category_id,g.brand,g.stock_house_id,g.unit_id,g.tax_rate
    FROM dbb_goods g INNER JOIN dbb_stock_house s ON s.id=g.stock_house_id AND s.is_deleted=0
    WHERE g.is_deleted=0 ORDER BY g.id LIMIT 50`);
  const goods = pickByCase(goodsPool.length ? goodsPool
    : await q("SELECT id,goods_code,goods_name,category_id,brand,stock_house_id,unit_id,tax_rate FROM dbb_goods WHERE is_deleted=0 ORDER BY id LIMIT 50"));
  const warehouse = pickByCase(await q("SELECT id,code,name,stock_type,status FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 50"));
  const customer = pickByCase(await q("SELECT id,customer_code,customer_name,customer_type,status FROM dbb_customer WHERE is_deleted=0 ORDER BY id LIMIT 50"));
  const corporation = first(await q("SELECT id,corporation_code,corporation_name,status FROM dbb_corporation WHERE is_deleted=0 ORDER BY id LIMIT 1"));
  const user = first(await q("SELECT id,account,name FROM sys_user WHERE is_deleted=0 ORDER BY id LIMIT 1"));
  // 按采销方向 + 合同类型取一批真源生效合同，再按用例序号取不同合同
  const typeCond = contractType ? ` AND contract_type=${Number(contractType)}` : '';
  const contractPool = await q(`SELECT * FROM dbt_contract WHERE is_deleted=0 AND status=5 AND sales_type=${meta.salesType}${typeCond} ORDER BY id DESC LIMIT 60`);
  const contract = pickByCase(contractPool.length ? contractPool
    : await q(`SELECT * FROM dbt_contract WHERE is_deleted=0 AND sales_type=${meta.salesType} ORDER BY id DESC LIMIT 60`));
  const order = contract
    ? first(await q(`SELECT * FROM dbt_contract_order WHERE is_deleted=0 AND contract_id=${Number(contract.id)} ORDER BY id DESC LIMIT 1`))
      || first(await q('SELECT * FROM dbt_contract_order WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'))
    : null;
  const stockRow = first(await q('SELECT COUNT(*) n FROM dbs_stock_item').catch(() => [{ n: 0 }]));
  // AI 标记 vs 人工数据源事实（不手工改库，仅只读统计）
  const markStats = first(await q(`SELECT
      SUM(CASE WHEN customer_contract_code LIKE 'HTAI-%' THEN 1 ELSE 0 END) ai_marked,
      SUM(CASE WHEN customer_contract_code=contract_code OR customer_contract_code IS NULL OR customer_contract_code='' THEN 1 ELSE 0 END) manual_like,
      COUNT(*) total
    FROM dbt_contract WHERE is_deleted=0 AND sales_type=${meta.salesType}`)) || { ai_marked: 0, manual_like: 0, total: 0 };
  const aiDelivery = first(await q(`SELECT delivery_no, contract_code, sales_type, memo, delivery_memo
    FROM dbt_contract_delivery WHERE is_deleted=0 AND memo LIKE 'HTAI-%' AND sales_type=${meta.salesType} ORDER BY id DESC LIMIT 1`));

  const data = {
    direction, directionLabel: meta.label, salesType: meta.salesType,
    routePrefix: meta.routePrefix, expectedCodePrefix: meta.codePrefix,
    aiMark: aiMark || '', caseId: caseId || '', contractType: contractType || null,
    contractPoolSize: contractPool.length, contractCaseOffset: contractPool.length ? seq % contractPool.length : 0,
    category, goods, warehouse, customer, corporation, user, contract, order,
    contract_code: contract?.contract_code || '',
    contract_num: order?.num || '',
    tax_rate: (order?.tax_rate || contract?.tax_rate || '').replace(/\.0+$/, '') + '%',
    stockRows: Number(stockRow?.n || 0),
    aiMarkStats: {
      aiMarked: Number(markStats.ai_marked || 0),
      manualLike: Number(markStats.manual_like || 0),
      total: Number(markStats.total || 0),
      aiDelivery,
    },
    source: `haitian-ctrm 真实主数据/${meta.label}方向生效合同真源`,
  };
  data.substitutions = FIXTURE_MAP.map(([re, fn]) => ({ token: re.source, realValue: String(fn(data) || '') }))
    .filter(x => x.realValue);
  return data;
}

/** 仅用于证据展示：把用例原文的合成示例值替换为本次实际使用的真源值（知识库 YAML 不改写） */
export function substituteFixtureText(text, data) {
  let out = String(text || '');
  for (const [re, fn] of FIXTURE_MAP) {
    const v = String(fn(data) || '');
    if (v) out = out.replace(re, v);
  }
  return out;
}

/** 在真实页面表单中按 label 尝试填入真源值；AI 标记通过系统原生「业务合同编号」字段写入 */
export async function fillRealForm(ui, data, labels = ['商品', '客户', '主体', '申请数量', '单价', '数量', '提货地点', '仓库', '业务合同编号'], opts = {}) {
  const filled = [];
  const aiMark = opts.aiMark || data.aiMark || '';
  const candidates = {
    商品: data.goods?.goods_name,
    品类: data.category?.name,
    客户: data.customer?.customer_name,
    主体: data.corporation?.corporation_name,
    申请数量: data.order?.num,
    数量: data.order?.num,
    单价: data.order?.unit_price,
    税率: data.tax_rate,
    提货地点: data.warehouse?.name,
    仓库: data.warehouse?.name,
    业务合同编号: aiMark,
    客户合同编号: aiMark,
    备注: aiMark,
  };
  for (const label of labels) {
    const value = candidates[label];
    if (!value) continue;
    try {
      // 逐个 label 先判存在再填，避免 Playwright 默认 30s 超时叠加成数分钟空等
      const vis = ui.page.locator('.el-dialog:visible');
      const base = await vis.count() ? vis.last() : ui.page.locator('body');
      const field = base.locator('.el-form-item')
        .filter({ has: ui.page.locator('.el-form-item__label', { hasText: label }) }).first();
      if (await field.count() === 0) continue;
      const input = field.locator('input,textarea').first();
      if (await input.count() === 0) continue;
      await input.fill(String(value), { timeout: 1500 });
      filled.push({ label, value: String(value) });
    } catch { /* 该页面无此字段，跳过 */ }
  }
  return filled;
}
