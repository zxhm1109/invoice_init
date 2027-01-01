import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const cases=[
 ['create_customer',{customerName:'三河汇福粮油集团饲料蛋白有限公司',customerType:'2',status:1}],
 ['create_corporation',{corporationCode:'S38',corporationName:'dup',creditCode:'91310000MA1FL5H13F',categoryIdList:[1]}],
 ['create_category',{categoryTypeId:2,name:'豆粕',futureCode:'M',futureRate:1,brandIdList:[1],modelSpecIdList:[1],unitId:1,taxRate:0.09,serviceTaxCode:'1010101',serviceTaxName:'饲料'}],
 ['create_commodity',{categoryId:2,brandId:5,unitId:1,modelSpecIdList:[1],modelSpecValue:'x',goodsCode:'G002024',goodsName:'dup'}],
 ['create_customer_business_line',{customerId:1897,corporationId:2,categoryId:2,salesType:1,isCredit:0,isAdvance:1,currency:'CNY'}],
 ['update_customer',{id:1897}],
 ['change_customer_status',{id:1897,targetStatus:'enabled'}],
 ['change_category_status',{id:1,targetStatus:'enabled'}],
 ['change_commodity_status',{id:1690002,targetStatus:'enabled'}],
 ['change_customer_business_line_status',{id:115,targetStatus:'enabled'}],
 ['create_customer',{customerName:'',customerType:'2',status:1}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 console.log('### '+n+' '+(r.ok?'OK':'ERR')+' :: '+String(r.contentText||r.error||'(empty)').replace(/\s+/g,' ').slice(0,220));
}
