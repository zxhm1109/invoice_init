// MCP 工具探活：schema 层（空参/最小参）+ 只读工具真实调用
// 输出：reports/mcp/<ts>/probe-<server>.json
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const SERVERS = {
  ctrm: 'http://192.168.1.42:30035/mcp',
  erp: 'http://192.168.1.34:8000/mcp/streamable/',
};

const WRITE_RE = /^(create|update|delete|save|submit|audit|confirm|rollback|invalid|cancel|deal|pay|commit|change|manage|record|upload|import|add|edit|approve|reject|send|set_|reload|clear)/i;

const argServer = process.argv.find((a) => a.startsWith('--server='))?.split('=')[1];
const mode = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'schema';

const invDir = process.argv.find((a) => a.startsWith('--inv='))?.split('=')[1] ||
  fs.readdirSync('reports/mcp').filter((d) => fs.existsSync(path.join('reports/mcp', d, 'ctrm-tools.json'))).sort().pop();
const invRoot = path.join('reports/mcp', invDir);

const outDir = path.join(invRoot);
const results = {};
for (const [name, url] of Object.entries(SERVERS)) {
  if (argServer && argServer !== name) continue;
  const inv = JSON.parse(fs.readFileSync(path.join(invRoot, `${name}-tools.json`), 'utf8'));
  const c = new McpClient(url, name);
  await c.init();
  const rows = [];
  for (const t of inv.tools) {
    const required = t.inputSchema?.required || [];
    const isWrite = WRITE_RE.test(t.name);
    let r;
    if (mode === 'schema' || isWrite) {
      r = await c.callTool(t.name, {}, 30000);
    } else {
      r = await c.callTool(t.name, synthArgs(t.inputSchema), 45000);
    }
    rows.push({
      tool: t.name,
      write: isWrite,
      required,
      mode: mode === 'schema' || isWrite ? 'empty' : 'synth',
      ok: r.ok,
      kind: r.kind,
      ms: r.ms,
      text: (r.contentTextShort || r.error || r.raw || '').slice(0, 600),
    });
    const flag = r.ok ? 'OK  ' : 'ERR ';
    console.log(`${flag}${name}/${t.name} ${r.ms}ms ${(r.contentText || r.error || '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  results[name] = rows;
  fs.writeFileSync(path.join(outDir, `probe-${name}-${mode}.json`), JSON.stringify(rows, null, 2));
}

function synthArgs(schema) {
  const out = {};
  const props = schema?.properties || {};
  for (const key of schema?.required || []) {
    out[key] = synthVal(props[key]);
  }
  return out;
}

function synthVal(p) {
  if (!p) return 1;
  if (Array.isArray(p.enum) && p.enum.length) return p.enum[0];
  if (p.type === 'integer' || p.type === 'number') return p.default ?? 1;
  if (p.type === 'boolean') return true;
  if (p.type === 'array') return [];
  if (p.type === 'object') return {};
  return p.default ?? '1';
}
