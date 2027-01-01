import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['query_model_specs_by_category_ids',{categoryIds:[90]}],
 ['query_model_specs_by_category_ids',{categoryIds:[148]}],
 ['query_model_spec_tree_by_brand_ids',{brandIds:[90]}],
 ['query_model_spec_tree_by_brand_ids',{brandIds:[5]}],
]){
 const r=await c.callTool(n,a,60000);
 const t=String(r.contentText||'');
 console.log('###',n,JSON.stringify(a),'len=',t.length,'::',t.slice(0,120));
}
