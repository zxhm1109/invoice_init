import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const g=await c.callTool('get_customer',{id:1897},60000);
const raw=JSON.parse(JSON.parse(g.contentText).text);
console.log('customer keys:',Object.keys(raw).join(','));
const full={id:1897,customerName:raw.customerName,customerType:raw.customerType,status:raw.status,contactName:raw.contactName,contactPhone:raw.contactPhone,address:raw.address,isBlack:raw.isBlack,creditCode:raw.creditCode,bank:raw.bank,bankName:raw.bankName,bankNo:raw.bankNo,taxNo:raw.taxNo,invoiceName:raw.invoiceName};
for(const [n,a] of [
 ['update_customer',full],
 ['update_customer',{id:1897,status:1}],
 ['update_customer',{id:1897,customerName:raw.customerName,status:1,isBlack:0}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a).slice(0,90),r.ok?'OK':'ERR','::',JSON.stringify(String(r.contentText||'')).slice(0,180));
}
