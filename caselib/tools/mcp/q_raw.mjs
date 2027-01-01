import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [['update_tt',{id:987654321}],['get_delivery_apply',{id:987654321}],['get_contract_detail',{id:987654321}],['change_tt_status',{id:987654321,action:'xx'}]]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify({ok:r.ok,kind:r.kind,raw:r.raw,structured:r.structured,text:r.contentText}));
}
