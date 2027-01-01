import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['get_trade_by_id',{id:119}],
 ['deal_trade',{tradeId:119,dealNum:1,dealAverPrice:3000}],
 ['change_customer_status',{id:1897,targetStatus:'disabled'}],
 ['get_customer',{id:1897}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',JSON.stringify(String(r.contentText||'')).slice(0,260));
}
