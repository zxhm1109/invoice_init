import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['update_customer',{id:1897}],
 ['change_customer_status',{id:1897,targetStatus:'enabled'}],
 ['update_customer',{id:1}],
 ['change_customer_status',{id:1,targetStatus:'enabled'}],
 ['get_customer',{id:1}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),r.ok?'OK':'ERR','text=',JSON.stringify(String(r.contentText||'')).slice(0,120),'raw=',String(r.raw||'').slice(0,200));
}
