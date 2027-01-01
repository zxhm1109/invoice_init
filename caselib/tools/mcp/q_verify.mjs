import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
async function rows(tool,args){
  const r=await c.callTool(tool,args,60000);
  const t=String(r.contentText||r.error||'');
  let n='?';
  try{const o=JSON.parse(t);const d=o.text!==undefined?JSON.parse(o.text):o;n=Array.isArray(d)?d.length:(d&&Array.isArray(d.data)?d.data.length:'-');}catch(e){}
  return {n,t:t.replace(/\s+/g,' ').slice(0,120)};
}
for(const [tool,args] of [
 ['search_commodities',{keyword:'豆粕',pageSize:50}],
 ['search_commodities',{keyword:'益海',pageSize:50}],
 ['search_commodities',{keyword:'G002024',pageSize:50}],
 ['search_commodities',{keyword:'不存在的商品XYZ',pageSize:50}],
 ['search_commodities',{pageSize:50}],
 ['search_corporations',{keyword:'S38'}],
 ['search_corporations',{keyword:'不存在的公司XYZ'}],
 ['search_corporations',{}],
 ['list_categories',{categoryTypeId:3}],
 ['list_categories',{categoryTypeId:2}],
 ['query_model_specs_by_category_ids',{categoryIds:[3]}],
 ['query_model_specs_by_category_ids',{categoryIds:[1,2,3]}],
]){
  const r=await rows(tool,args);
  console.log(tool,JSON.stringify(args),'rows=',r.n,'|',r.t.slice(0,100));
}
