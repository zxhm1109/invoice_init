import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['save_weigh_bill',{payConfirmDTOList:[{deliveryId:5185,deliveryDetailId:4804,settleNum:1.7,settleAmount:3000}]}],
 ['record_weigh_bill',{payConfirmDTOList:[{deliveryId:5185,deliveryDetailId:4804,settleNum:1.7,settleAmount:3000}]}],
 ['submit_weigh_bill',{payConfirmDTOList:[{deliveryId:5185,deliveryDetailId:4804,settleNum:1.7,settleAmount:3000}]}],
 ['audit_weigh_bill',{deliveryId:5185,pass:true}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,240));
}
