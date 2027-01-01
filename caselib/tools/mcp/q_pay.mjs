import { McpClient } from './mcp_client.mjs';
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['get_pay_order_by_id',{id:16034}],
 ['pre_amount',{id:16034}],
 ['get_pay_payment_by_pay_order_id',{payOrderId:16034}],
 ['get_customer_account_info',{customerId:1}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,260));
}
