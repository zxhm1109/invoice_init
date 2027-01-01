// 采集真实 ID 池，供参数化探活使用（只读工具，不改数据）
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const URL = 'http://192.168.1.42:30035/mcp';
const invDir = fs.readdirSync('reports/mcp').filter((d) => fs.existsSync(path.join('reports/mcp', d, 'ctrm-tools.json'))).sort().pop();
const outFile = path.join('reports/mcp', invDir, 'id-pool.json');

const c = new McpClient(URL, 'ctrm');
await c.init();

const pool = {};
async function take(key, tool, args, pick) {
  const r = await c.callTool(tool, args || {}, 45000);
  let data = null;
  try {
    const t = r.contentText || '';
    let obj = t;
    try { obj = JSON.parse(t); } catch { /* keep text */ }
    if (obj && obj.text) { try { obj = JSON.parse(obj.text); } catch { /* keep */ } }
    data = obj?.data ?? obj;
  } catch { /* ignore */ }
  if (Array.isArray(data) && data.length) {
    const row = data[0];
    pool[key] = pick ? pick(row) : row.id;
    if (pick) pool[key + '_raw_keys'] = Object.keys(row).slice(0, 40);
    console.log(`OK ${key} = ${JSON.stringify(pool[key])}  (from ${tool}, ${data.length} rows)`);
  } else {
    pool[key] = null;
    console.log(`MISS ${key} (from ${tool}) :: ${(r.contentText || r.error || '').slice(0, 200)}`);
  }
}

await take('contractId', 'list_contracts');
await take('customerId', 'search_customers');
await take('commodityId', 'search_commodities');
await take('categoryId', 'search_categories');
await take('corporationId', 'search_corporations');
await take('stockHouseId', 'list_stock_houses');
await take('deliveryApplyId', 'list_delivery_applies');
await take('deliveryOrderId', 'list_delivery_orders');
await take('ttId', 'list_tts');
await take('modelSpecId', 'list_model_specs');
await take('brandId', 'search_brands');
await take('pricingApplyId', 'list_pricing_applies');
await take('businessLineId', 'list_customer_business_lines', { customerId: pool.customerId });
await take('deliveryContractId', 'list_delivery_contracts');
await take('contractDetailId', 'get_contract_detail', { id: pool.contractId });

fs.writeFileSync(outFile, JSON.stringify(pool, null, 2));
console.log('\nwritten', outFile);
console.log(JSON.stringify(pool, null, 2));
