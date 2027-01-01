// 复核第二轮：真实 ID 的幂等写 / 字典 parentCode / list_delivery_contracts 参数分支
import { McpClient } from './mcp_client.mjs';
import fs from 'node:fs';

const OUT = 'reports/mcp/20261210-093611/probe-ctrm-verify2.json';
const c = new McpClient('http://192.168.1.42:30035/mcp', 'ctrm');
await c.init();

const rows = [];
async function run(tool, args, note) {
  const r = await c.callTool(tool, args, 60000);
  const t = String(r.contentText ?? '');
  let n = '?';
  try {
    const o = JSON.parse(t);
    const d = o.text !== undefined ? JSON.parse(o.text) : o;
    n = Array.isArray(d) ? d.length : (d && Array.isArray(d.data) ? 'data:' + d.data.length : '-');
  } catch (e) { n = 'unparsed'; }
  rows.push({ tool, note, args, ok: r.ok, ms: r.ms, rows: n, text: t.replace(/\s+/g, ' ').slice(0, 600) });
  console.log(`### ${tool} | ${note} | ok=${r.ok} rows=${n} :: ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
  return t;
}

// 1. 字典 parentCode / keyword（用真实字典编码）
await run('search_fields', { dictCode: 'yes_no' }, '1 dictCode=yes_no 精确');
await run('search_fields', { parentCode: 'yes_no' }, '2 parentCode=yes_no 真实编码');
await run('search_fields', { keyword: 'yes' }, '3 keyword=yes 模糊');
await run('search_fields', { keyword: '是否' }, '4 keyword=是否 中文本');
await run('search_fields', { systemId: 0, pageSize: 100 }, '5 systemId=0 全量');

// 2. list_delivery_contracts 参数分支
await run('list_delivery_contracts', {}, '6 空参');
await run('list_delivery_contracts', { pageNo: 1, pageSize: 5 }, '7 仅分页');
await run('list_delivery_contracts', { corporationId: 4 }, '8 仅主体');
await run('list_delivery_contracts', { salesType: 1, pageNo: 2, pageSize: 5 }, '9 采销+第2页');
await run('list_delivery_contracts', { buCode: 'ST' }, '10 buCode=ST');

// 3. 称重/结算：补全必填 pass
await run('audit_weigh_bill', { deliveryId: 987654321, pass: true }, '11 不存在提货单+pass');

// 4. 真实 ID 幂等写（同值回写，验证是否可用）
await run('update_customer', {
  id: 1897, customerName: 'QA-CORE-MCP-PROBE-20261210', customerType: '2', status: 1,
}, '12 真实客户同值回写');
await run('update_customer', { id: 1897 }, '13 真实客户仅 id');

// 5. TT：先取一条已审批的 TT，用错误动作看错误表达
const ttsRaw = String((await c.callTool('list_tts', { pageSize: 5 }, 60000)).contentText ?? '');
let ttId = null;
try {
  const o = JSON.parse(ttsRaw); const d = JSON.parse(o.text);
  const arr = d.data || d;
  console.log('list_tts sample ids:', arr.slice(0, 5).map(x => `${x.id}/${x.applyNo}/status=${x.approveStatus}`).join(', '));
  ttId = arr[0] && arr[0].id;
} catch (e) { console.log('parse list_tts fail'); }
if (ttId) {
  await run('change_tt_status', { id: ttId, action: 'commit' }, `14 真实TT(${ttId}) commit`);
  await run('update_tt', { id: ttId, memo: 'mcp-probe' }, `15 真实TT(${ttId}) 仅备注`);
}

fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
console.log('\nwritten', OUT, rows.length);
