import { McpClient } from './mcp_client.mjs';
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
const cases=[
 ['submit_pay_order',{body:{payOrderId:16034,contractId:239087,contractCode:'HT2026120918143101',deliveryId:5185,totalAmount:1,payWayList:[]}}],
 ['submit_pay_payment',{body:{payPaymentIds:[]}}],
 ['save_delivery_settlement',{body:[{id:4804,settleNum:1,settleAmount:1}]}],
 ['agent_contract_save_delivery_settlement',{body:[{id:4804,settleNum:1,settleAmount:1}]}],
 ['save_trade_ticket',{body:{futureRate:1,applyType:1,status:1,buyerId:1,buyerName:'x',sellerId:1,sellerName:'x',categoryId:2,salesType:2}}],
];
for(const [n,a] of cases){
 const r=await e.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,230));
}
