import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['update_tt',{id:2606,buyerId:2}],
 ['update_tt',{id:2606,memo:'x'}],
 ['change_customer_status',{id:1680,targetStatus:'enabled'}],
 ['update_customer',{id:1680}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),r.ok?'OK':'ERR','::',JSON.stringify(String(r.contentText||'')).slice(0,160));
}
