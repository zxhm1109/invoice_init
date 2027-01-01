import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.42:30035/mcp','ctrm');
await c.init();
// 验证 create_commodity / create_category 正向是否可用（用明显冲突值已验证校验；这里验证另一路径）
for(const [n,a] of [
 ['search_corporations',{keyword:'甜头菜',pageSize:50}],
 ['find_corporations',{keyword:'甜头菜'}],
 ['search_commodities',{keyword:'益海',pageSize:50}],
 ['list_categories',{}],
]){
 const r=await c.callTool(n,a,60000);
 const t=String(r.contentText||'');
 let n2='?'; try{const o=JSON.parse(t);const d=o.text!==undefined?JSON.parse(o.text):o;n2=Array.isArray(d)?d.length:(d.data?d.data.length:'-');}catch(e){}
 console.log(n,JSON.stringify(a),'rows=',n2);
}
