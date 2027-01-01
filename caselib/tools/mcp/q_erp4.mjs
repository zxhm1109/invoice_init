import { McpClient } from './mcp_client.mjs';
const e=new McpClient('http://192.168.1.34:8000/mcp/streamable/','erp');
await e.init();
for(const [n,a] of [
 ['send_wecom_app_message',{body:{businessCode:'test',receivers:['qa'],msgType:'text',content:'probe'}}],
 ['send_chat_robot_message',{body:{webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test',msgType:'text',content:'probe'}}],
 ['fresh_customer_create_customer',{body:{companyId:1,businessType:1,identityType:1,name:'QA-CORE-MCP-PROBE-20261210',contactPhone:'13800000000',industry:1,province:1,city:1,county:1,address:'x',addressDetails:'x',earnestType:1}}],
]){
 const r=await e.callTool(n,a,60000);
 console.log('###',n,r.ok?'OK':'ERR','::',String(r.contentText||r.error||'').replace(/\s+/g,' ').slice(0,260));
}
