import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
const cases=[
 ['search_corporations',{}],
 ['search_corporations',{keyword:'S38'}],
 ['search_corporations',{keyword:'甜头菜'}],
 ['search_commodities',{}],
 ['search_commodities',{keyword:'益海'}],
 ['search_commodities',{keyword:'G002024'}],
 ['search_customers',{}],
 ['search_customers',{customerKeyword:'嘉吉'}],
 ['list_categories',{}],
 ['list_categories',{categoryTypeId:2}],
 ['list_categories',{name:'豆粕'}],
 ['search_categories',{}],
 ['search_brands',{}],
 ['query_model_specs_by_category_ids',{categoryIds:[2]}],
 ['query_model_specs_by_category_ids',{categoryIds:[1]}],
 ['query_model_spec_tree_by_brand_ids',{brandIds:[1,5]}],
];
for(const [n,a] of cases){
 const r=await c.callTool(n,a,60000);
 const t=String(r.contentText||r.error||'').replace(/\s+/g,' ');
 let cnt='?';
 try{const o=JSON.parse(t);const d=o.text?JSON.parse(o.text):o;cnt=Array.isArray(d)?d.length:(d.data?d.data.length:'-');}catch(e){}
 console.log('### '+n+' '+JSON.stringify(a)+' -> rows='+cnt);
 console.log('    '+t.slice(0,150));
}
