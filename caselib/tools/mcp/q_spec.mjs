import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
for(const [n,a] of [
 ['query_model_specs_by_category_ids',{categoryIds:[2]}],
 ['query_model_specs_by_category_ids',{categoryIds:[5]}],
 ['query_model_specs_by_category_ids',{categoryIds:[7]}],
 ['query_model_spec_tree_by_brand_ids',{brandIds:[5]}],
 ['get_model_spec_by_id',{id:90}],
 ['list_model_specs',{parentId:90}],
]){
 const r=await c.callTool(n,a,60000);
 console.log('###',n,JSON.stringify(a),r.ok?'OK':'ERR','::',String(r.contentText||'').replace(/\s+/g,' ').slice(0,180));
}
