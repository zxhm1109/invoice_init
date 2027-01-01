import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['search_fields',{parentCode:'CONTRACT_TYPE'}],
 ['search_fields',{systemId:1}],
 ['update_tt',{id:2608,memo:'qa-probe-noop'}],
 ['change_tt_status',{id:2608,action:'invalid'}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('### '+n+' '+JSON.stringify(a)+' '+(r.ok?'OK':'ERR')+' :: '+String(r.contentText||r.error||'(empty)').slice(0,200));
}
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['query_money_payment_apply_detail',{begin_time:'2025-01-01',end_time:'2026-12-31'}],
 ['query_money_payment_apply_summary',{begin_time:'2025-01-01 00:00:00',end_time:'2026-12-31 00:00:00'}],
 ['send_chat_robot_message',{body:{receivers:['qa'],msgType:'text',content:'probe'}}],
 ['search_delivery_order',{body:{page:1,type:'2',where:{}}}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('### erp/'+n+' '+(r.ok?'OK':'ERR')+' :: '+String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,180));
}
