import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['update_commodity',{id:1690002}],
 ['update_category',{id:1}],
 ['update_corporation',{id:4}],
 ['update_delivery_apply',{id:5184}],
 ['update_customer_business_line',{id:115}],
 ['update_tt',{id:2606}],
 ['update_customer',{id:1897}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),r.ok?'OK':'ERR','::',JSON.stringify(String(r.contentText||'')).slice(0,200));
}
