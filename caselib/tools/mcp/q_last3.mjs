import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['update_delivery_apply',{id:5186}],
 ['update_delivery_apply',{id:5187,memo:'qa-probe'}],
 ['change_tt_status',{id:2607,action:'commit'}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),r.ok?'OK':'ERR','::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,200));
}
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['send_chat_robot_message',{body:{receivers:['qa'],msgType:'text',content:'probe',webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x'}}],
 ['agent_contract_save_trade_ticket',{body:{categoryId:2,salesType:2,applyType:1,status:1,buyerId:2,buyerName:'上海甜头菜供应链有限公司',sellerId:1,sellerName:'上海甜头菜电子商务有限公司',futureRate:1}}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('### erp/'+n,r.ok?'OK':'ERR','::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,200));
}
