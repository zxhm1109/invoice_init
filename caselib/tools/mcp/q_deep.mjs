import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const cases=[
 ['query_model_spec_tree_by_brand_ids',{brandIds:[43]}],
 ['query_model_spec_tree_by_brand_ids',{brandIds:[1]}],
 ['query_model_specs_by_category_ids',{categoryIds:[2]}],
 ['search_fields',{}],
 ['list_corporation_businesses',{id:1}],
 ['list_corporation_businesses',{id:2}],
 ['list_corporation_stock_houses',{id:1}],
 ['list_corporation_stock_houses',{id:2}],

 ['get_corporation_by_name',{corporationName:'甜头菜电子商务（上海）'}],
 ['search_corporations',{keyword:'甜头菜'}],
 ['find_corporations',{}],
 ['search_customers',{customerKeyword:'甜头菜'}],
 ['find_customers',{customerName:'甜头菜'}],
 ['search_commodities',{keyword:'豆粕'}],
 ['find_commodities',{categoryId:2}],
 ['list_categories',{categoryTypeId:1}],
 ['search_categories',{name:'豆粕'}],
 ['search_brands',{keyword:'益海'}],
 ['list_model_specs',{parentId:148}],
 ['list_tts',{applyType:1}],
 ['list_contracts',{status:'5'}],
 ['list_pricing_applies',{tradeType:2}],
 ['list_delivery_applies',{salesType:1}],
 ['list_delivery_orders',{salesType:1}],
 ['list_delivery_contracts',{salesType:1}],
 ['list_delivery_contracts',{corporationId:4}],
 ['list_delivery_entrust',{}],
 ['invoice_list',{}],
 ['manage_customer_blacklist',{action:'query',pageSize:3}],
 ['query_files',{bizModule:'contract',bizId:239087}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 const t=String(r.contentText||r.error||'').replace(/\s+/g,' ');
 console.log('### '+n+' '+JSON.stringify(a)+' -> '+(r.ok?'OK':'ERR')+' '+r.ms+'ms :: '+t.slice(0,200));
}
