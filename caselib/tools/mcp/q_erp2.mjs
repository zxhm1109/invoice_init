import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await c.init();
const cases=[
 ['search_bank_flow',{body:{pageNo:1,pageSize:3,condition:{}}}],
 ['search_bank_flow',{body:{pageNo:1,pageSize:3,condition:{accountId:1}}}],
 ['save_trade_ticket',{body:{futureRate:1}}],
 ['agent_contract_save_trade_ticket',{body:{categoryId:2,salesType:1,applyType:1,status:1,buyerId:1,buyerName:'x',sellerId:1,sellerName:'x',futureRate:1}}],
 ['query_money_payment_apply_summary',{begin_time:'2026-11-01 00:00:00',end_time:'2026-12-10 23:59:59'}],
 ['query_bank_record_summary',{begin_time:'2026-11-01',end_time:'2026-12-10',transfer_type:1}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 console.log('### '+n+' '+(r.ok?'OK':'ERR')+' :: '+String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,300));
}
