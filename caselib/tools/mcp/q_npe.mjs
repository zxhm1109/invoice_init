import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
// 判断空错误是否为异常堆栈（content 空但 isError=true）
const tests=[
 ['update_customer',{id:1897}],
 ['update_tt',{id:2606}],
 ['change_customer_status',{id:1897,targetStatus:'enabled'}],
 ['get_contract_detail',{id:987654321}],
 ['get_delivery_apply',{id:987654321}],
 ['deal_trade',{tradeId:118}],
];
for(const [n,a] of tests){
 const r=await c.callTool(n,a,60000);
 console.log(n,'ok=',r.ok,'kind=',r.kind,'ms=',r.ms,'textLen=',(r.contentText||'').length);
}
