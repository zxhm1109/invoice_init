// ERP 支付查询类工具：用真实账单ID正向验证
import { McpClient } from './mcp_client.mjs';
import fs from 'node:fs';

const OUT = 'reports/mcp/20261210-093611/probe-erp-pay.json';
const c = new McpClient('http://192.168.1.34:8000/mcp/streamable/', 'erp');
await c.init();
const rows = [];
async function run(tool, args) {
  const r = await c.callTool(tool, args, 60000);
  const t = String(r.contentText ?? '');
  rows.push({ tool, args, ok: r.ok, text: t.replace(/\s+/g, ' ').slice(0, 400) });
  console.log(`### ${tool} ${JSON.stringify(args)} ok=${r.ok} :: ${t.replace(/\s+/g, ' ').slice(0, 170)}`);
}
await run('get_pay_order_by_id', { id: 16033 });
await run('get_pay_order_by_id', { id: 16040 });
await run('pre_amount', { id: 16033 });
await run('get_pay_payment_by_pay_order_id', { payOrderId: 15656 });
await run('get_customer_account_info', { customerId: 1680 });
fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
console.log('written', OUT);
