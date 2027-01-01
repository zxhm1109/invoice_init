import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const cases=[
 ['get_tt',{id:2608}],
 ['change_tt_status',{id:2608,action:'submit'}],
 ['change_tt_status',{id:987654321,action:'xx'}],
 ['update_tt',{id:987654321}],
 ['get_delivery_apply',{id:987654321}],
 ['get_contract_detail',{id:987654321}],
 ['get_contract',{id:987654321}],
 ['delete_contract_delivery',{id:987654321}],
 ['delete_file',{fileId:987654321,bizModule:'contract',bizId:1}],
 ['invoice_manual_match_async',{}],
 ['list_corporation_stock_houses',{id:4}],
 ['list_corporation_stock_houses',{id:3}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 console.log('### '+n+' '+JSON.stringify(a)+' '+(r.ok?'OK':'ERR')+' :: '+String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,300));
}
