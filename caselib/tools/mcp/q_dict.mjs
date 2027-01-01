import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['search_fields',{parentCode:'sales_type'}],
 ['search_fields',{keyword:'客户'}],
 ['search_fields',{dictCode:'sales_type'}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',JSON.stringify(a),'::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,220));
}
