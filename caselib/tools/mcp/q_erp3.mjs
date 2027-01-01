import { McpClient } from './mcp_client.mjs';
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['newerp_add_template',{body:{content:'<div>x</div>',purchaseType:2,contractType:1,deliveryType:1,categoryId:2}}],
 ['newerp_get_template_detail',{body:{id:999999}}],
 ['newerp_get_son_area_info',{body:{pid:1}}],
 ['fresh_customer_create_tag',{body:{customerId:1897,tagId:4}}],
 ['import_bank_flow',{body:{fileName:'x.xlsx',fileBase64:'aGVsbG8='}}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,220));
}
