// 导出两个 MCP server 的 tools/list 清单 + 入参 schema
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const SERVERS = {
  ctrm: 'http://192.168.1.42:30035/mcp',
  erp: 'http://192.168.1.34:8000/mcp/streamable/',
};

const outDir = path.resolve('reports/mcp', nowStamp());
fs.mkdirSync(outDir, { recursive: true });

const only = process.argv.find((a) => a.startsWith('--server='))?.split('=')[1];

for (const [name, url] of Object.entries(SERVERS)) {
  if (only && only !== name) continue;
  const c = new McpClient(url, name);
  const info = await c.init();
  const tools = await c.listTools();
  fs.writeFileSync(path.join(outDir, `${name}-tools.json`), JSON.stringify({ serverInfo: info, tools }, null, 2));
  console.log(`[${name}] tools=${tools.length} serverInfo=${JSON.stringify(info?.serverInfo)}`);
  const reqd = tools.filter((t) => (t.inputSchema?.required || []).length > 0).length;
  console.log(`  required-params tools=${reqd}, zero-param tools=${tools.length - reqd}`);
}

function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
