import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await c.init();
const r=await c.callTool('agent_gateway_mcp_list_tools',{},60000);
const j=JSON.parse(r.contentText);
const names=['send_wxwork_message','send_wxwork_customer_group_message','send_message_test','upload_file_archive','search_delivery_order','set_delivery_weight_note','search_driver','agent_gateway_mcp_reload'];
for(const t of j.tools){ if(names.includes(t.name)) console.log(t.name,'auth_required=',t.auth_required,'system=',t.system_name); }
console.log('--- all tools count', j.tools.length);
const missing = j.tools.filter(t=>!names.includes(t.name)).map(t=>t.name);
