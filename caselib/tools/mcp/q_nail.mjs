import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['update_tt',{id:2606,applyType:1,corporationCode:'S34',categoryCode:'DP',categoryId:2,salesType:2,buyerId:2,buyerName:'上海甜头菜供应链有限公司',sellerId:1,sellerName:'上海甜头菜电子商务有限公司',futureRate:1,status:1,applyNum:1}],
 ['update_tt',{id:2606,applyType:1,corporationCode:'S34',categoryCode:'DP',categoryId:2,salesType:2,buyerId:1897,buyerName:'三河汇福粮油集团饲料蛋白有限公司',sellerId:1,sellerName:'上海甜头菜电子商务有限公司',futureRate:1,status:1,applyNum:1}],
 ['update_customer',{id:1897,customerName:'三河汇福粮油集团饲料蛋白有限公司',customerType:'2',status:1,contactName:'三河',contactPhone:'13120806666',address:'',bank:'上海银行',bankName:'三河汇福粮油集团饲料蛋白有限公司',bankNo:'66666111666',creditCode:'',taxNo:'',invoiceName:''}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a).slice(0,60),r.ok?'OK':'ERR','::',JSON.stringify(String(r.contentText||'')).slice(0,200));
}
