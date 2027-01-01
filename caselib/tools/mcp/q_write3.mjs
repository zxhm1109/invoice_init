import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const BAD=987654321;
const cases=[
 ['pay_prepayment',{contractId:239087,prepaymentAmount:1,prepayQuantity:1}],
 ['deal_trade',{tradeId:118,dealNum:1,dealAverPrice:3000}],
 ['cancel_trade',{id:118}],
 ['commit_distribute_trade',{tradeId:118,tradeGoodsEntityList:[]}],
 ['match_purchase_contracts',{deliveryId:5184,detailList:[{contractId:239087,applyNum:1}]}],
 ['save_weigh_bill',{payConfirmDTOList:[{deliveryId:5184,settleNum:1}]}],
 ['record_weigh_bill',{payConfirmDTOList:[{deliveryId:5184,settleNum:1}]}],
 ['submit_weigh_bill',{payConfirmDTOList:[{deliveryId:5184,settleNum:1}]}],
 ['audit_weigh_bill',{deliveryId:5184,pass:true}],
 ['confirm_contract_delivery',{id:5184}],
 ['invalid_contract_delivery',{id:5184}],
 ['rollback_contract_delivery',{id:5184}],
 ['delete_contract_delivery',{id:5184}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 console.log('### '+n+' '+(r.ok?'OK':'ERR')+' :: '+JSON.stringify(String(r.contentText||'')).slice(0,220));
}
