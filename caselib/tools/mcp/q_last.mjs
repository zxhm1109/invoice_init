import { McpClient } from './mcp_client.mjs';
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['agent_contract_get_customer_business',{customerId:1897,corporationId:2,categoryId:2,salesType:1}],
 ['agent_contract_get_customer_business',{customerId:1897,corporationId:4,categoryId:2,salesType:1}],
 ['query_ctrm_pending_settlement_delivery',{license_plate:'苏A99999'}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),'::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,200));
}
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['query_model_specs_by_category_ids',{categoryIds:[2,1]}],
 ['query_model_specs_by_category_ids',{categoryIds:[1]}],
 ['invoice_list',{pageSize:2}],
 ['query_files',{bizModule:'delivery',bizId:5185}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('### ctrm/'+n,JSON.stringify(a),'::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,150));
}
