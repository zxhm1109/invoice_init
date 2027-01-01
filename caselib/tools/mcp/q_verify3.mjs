// 最终定向复核：为报告里全部「存疑/损坏」判定提供可复现证据
import { McpClient } from './mcp_client.mjs';
import fs from 'node:fs';

const OUT = 'reports/mcp/20261210-093611/probe-ctrm-verify.json';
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
  rows.push({ tool, note, args, ok: r.ok, ms: r.ms, rows: n, text: t.replace(/\s+/g, ' ').slice(0, 500) });
  console.log(`### ${tool} | ${note} | ok=${r.ok} rows=${n} :: ${t.replace(/\s+/g, ' ').slice(0, 160)}`);
}

// A. search_corporations 关键字语义（名称 vs 编码 vs 信用代码）
await run('search_corporations', {}, 'A1 无参分页');
await run('search_corporations', { keyword: '上海' }, 'A2 keyword=名称片段(上海)');
await run('search_corporations', { keyword: '甜头菜' }, 'A3 keyword=名称片段(甜头菜)');
await run('search_corporations', { keyword: 'S38' }, 'A4 keyword=主体编码');
await run('search_corporations', { keyword: '91310' }, 'A5 keyword=信用代码前缀');

// B. 型号规格查询参数语义
await run('query_model_specs_by_category_ids', { categoryIds: [2] }, 'B1 品类ID=2');
await run('query_model_specs_by_category_ids', { categoryIds: [148] }, 'B2 规格父节点=148');
await run('query_model_spec_tree_by_brand_ids', { brandIds: [43] }, 'B3 品牌ID=43');
await run('query_model_spec_tree_by_brand_ids', { brandIds: [148] }, 'B4 规格节点=148');

// C. 字典
await run('search_fields', { systemId: 1 }, 'C1 systemId=1');
await run('search_fields', { parentCode: 'sales_type' }, 'C2 parentCode=sales_type');
await run('search_fields', { keyword: '合同' }, 'C3 keyword=合同');

// D. 结算四件套
await run('save_weigh_bill', { payConfirmDTOList: [{ deliveryDetailId: 987654321, settleNum: 0, settleAmount: 0 }] }, 'D1 不存在明细');
await run('submit_weigh_bill', { payConfirmDTOList: [{ deliveryDetailId: 987654321, settleNum: 0, settleAmount: 0 }] }, 'D2 不存在明细');
await run('record_weigh_bill', { payConfirmDTOList: [{ deliveryDetailId: 987654321, settleNum: 0, settleAmount: 0 }] }, 'D3 不存在明细');
await run('audit_weigh_bill', { deliveryId: 987654321 }, 'D4 不存在提货单');

// E. 详情类错误表达
await run('get_contract_detail', { id: 987654321 }, 'E1 不存在合同 → 是否裸异常');
await run('get_delivery_apply', { id: 987654321 }, 'E2 不存在提货申请 → 是否裸异常');
await run('get_tt', { id: 987654321 }, 'E3 不存在TT → 是否裸异常');

// F. list_delivery_contracts 是否任意参数必炸
await run('list_delivery_contracts', { salesType: 1 }, 'F1 salesType=1');
await run('list_delivery_contracts', { contractCode: 'HT2026120918143101' }, 'F2 精确合同号');
await run('list_delivery_contracts', { corporationId: 4, salesType: 1, pageNo: 1, pageSize: 5 }, 'F3 主体+分页');

// G. 写类错误表达（不存在 ID，安全）
await run('change_customer_status', { id: 987654321, targetStatus: 'enabled' }, 'G1 不存在客户');
await run('update_customer', { id: 987654321, customerName: 'x' }, 'G2 不存在客户');
await run('update_tt', { id: 987654321, memo: 'x' }, 'G3 不存在TT');
await run('change_tt_status', { id: 987654321, action: 'commit' }, 'G4 不存在TT');

fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
console.log('\nwritten', OUT, rows.length);
