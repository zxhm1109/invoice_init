// 带真实 ID 的只读工具探活（临时）
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const invDir = fs.readdirSync('reports/mcp').filter((d) => fs.existsSync(path.join('reports/mcp', d, 'ctrm-tools.json'))).sort().pop();
const pool = JSON.parse(fs.readFileSync(path.join('reports/mcp', invDir, 'id-pool.json'), 'utf8'));

const c = new McpClient('http://192.168.1.42:30035/mcp', 'ctrm');
await c.init();

const cases = [
  ['get_contract', { id: pool.contractId }],
  ['get_contract_detail', { id: pool.contractId }],
  ['get_customer', { id: pool.customerId }],
  ['get_category', { id: pool.categoryId }],
  ['get_corporation', { id: pool.corporationId }],
  ['get_commodity', { id: pool.commodityId }],
  ['get_tt', { id: pool.ttId }],
  ['get_trade_by_id', { id: pool.pricingApplyId }],
  ['get_delivery_apply', { id: pool.deliveryApplyId }],
  ['get_stock_house', { id: pool.stockHouseId }],
  ['get_model_spec_by_id', { id: pool.modelSpecId }],
  ['get_brand_by_id', { id: pool.brandId }],
  ['get_customer_business_line', { id: pool.businessLineId }],
  ['get_category_type_by_id', { id: 1 }],
  ['list_corporation_businesses', { id: pool.corporationId }],
  ['list_corporation_stock_houses', { id: pool.corporationId }],
  ['list_customer_business_lines', { customerId: pool.customerId }],
  ['calc_remain_contract_amount', { contractId: pool.contractId }],
  ['calc_remain_deposit_amount', { contractId: pool.contractId }],
  ['calc_remain_deposit_num', { contractId: pool.contractId }],
  ['calc_remain_prepayment_amount', { contractId: pool.contractId }],
  ['calc_remain_prepayment_num', { contractId: pool.contractId }],
  ['calc_prepayment_num', { contractId: pool.contractId }],
  ['calc_prepayment_amount', { contractId: pool.contractId, prepaymentNum: 1 }],
  ['list_delivery_contracts', {}],
  ['query_files', { bizModule: 'contract', bizId: pool.contractId }],
  ['search_tts', { keyword: 'HT' }],
  ['get_corporation_by_name', { corporationName: '上海' }],
  ['query_model_spec_tree_by_brand_ids', { brandIds: [pool.brandId] }],
  ['query_model_specs_by_category_ids', { categoryIds: [pool.categoryId] }],
  ['search_fields', {}],
  ['list_delivery_entrust', {}],
];

const out = [];
for (const [n, a] of cases) {
  const r = await c.callTool(n, a, 60000);
  const txt = (r.contentText || r.error || '').replace(/\s+/g, ' ');
  out.push({ tool: n, ok: r.ok, ms: r.ms, text: txt.slice(0, 800) });
  console.log(`### ${n} ${r.ok ? 'OK' : 'ERR'} ${r.ms}ms`);
  console.log('   ' + txt.slice(0, 260));
}
fs.writeFileSync(path.join('reports/mcp', invDir, 'probe-ctrm-readids.json'), JSON.stringify(out, null, 2));
