import { McpClient } from './mcp_client.mjs';
const c=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await c.init();
const r=await c.callTool('agent_gateway_mcp_list_tools',{},60000);
console.log(r.contentText.slice(0,6000));
