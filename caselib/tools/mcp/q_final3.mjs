import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['create_corporation',{}],
 ['create_corporation',{corporationCode:'QA-PROBE-X',corporationName:'QA探针主体',creditCode:'QA0000000000000000',categoryIdList:[1]}],
 ['create_tt_for_pricing',{pricingType:'price',sourceContractId:239087,sourceContractCode:'HT2026120918143101',corporationCode:'S34',categoryCode:'DP',categoryId:2,salesType:2,buyerId:2,buyerName:'上海甜头菜供应链有限公司',sellerId:1,sellerName:'上海甜头菜电子商务有限公司',futureRate:1,status:1,applyNum:1}],
 ['search_corporations',{keyword:'S38',pageSize:50}],
 ['search_corporations',{keyword:'S38',systemId:1,pageSize:50}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a).slice(0,80),r.ok?'OK':'ERR','::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,240));
}
