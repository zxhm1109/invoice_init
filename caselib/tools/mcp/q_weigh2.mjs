import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['save_weigh_bill',{payConfirmDTOList:[{deliveryNo:'LDS34DP2261210001',deliveryId:5185,deliveryDetailId:4804,settleNum:1.7,settleAmount:3000}]}],
 ['submit_weigh_bill',{payConfirmDTOList:[{deliveryNo:'LDS34DP2261210001',deliveryId:5185,deliveryDetailId:4804,settleNum:1.7,settleAmount:3000}]}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,260));
}
