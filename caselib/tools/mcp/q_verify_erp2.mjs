// ERP 侧第三轮：POST 工具是否透传 body（区分「缺 body 报错」是网关丢包还是参数不足）
import { McpClient } from './mcp_client.mjs';
import fs from 'node:fs';

const OUT = 'reports/mcp/20261210-093611/probe-erp-verify.json';
const c = new McpClient('http://192.168.1.34:8000/mcp/streamable/', 'erp');
await c.init();

const rows = [];
async function run(tool, args, note) {
  const r = await c.callTool(tool, args, 60000);
  const t = String(r.contentText ?? '');
  rows.push({ tool, note, args, ok: r.ok, ms: r.ms, text: t.replace(/\s+/g, ' ').slice(0, 500) });
  console.log(`### ${tool} | ${note} | ok=${r.ok} :: ${t.replace(/\s+/g, ' ').slice(0, 190)}`);
}

// 1. 非空 body 是否能到达后端（用必然不存在的业务 ID，只观察错误类型）
await run('submit_pay_payment', { body: { paymentIds: [987654321], purpose: 'mcp-probe' } }, '1 非空body-不存在应付单');
await run('submit_pay_order', { body: { payOrderId: 987654321, contractId: 239087, contractCode: 'HT2026120918143101', deliveryId: 4804, totalAmount: 1, payWayList: [] } }, '2 非空body-不存在账单');
await run('save_trade_ticket', { body: { futureRate: 1, categoryId: 2, salesType: 2, applyType: 1, applyNum: 1, buyerId: 987654321 } }, '3 非空body-不存在客户');
await run('agent_contract_save_delivery_settlement', { body: [{ payOrderId: 987654321 }] }, '4 非空body-缺字段');
await run('save_delivery_settlement', { body: [{ contractId: 987654321 }] }, '5 非空body-缺字段');
await run('fresh_customer_create_tag', { body: { customerId: 987654321, tagId: 4 } }, '6 非空body-不存在客户');
await run('newerp_add_template', { body: { content: '<p>probe</p>', contractPurchaseType: 1, contractType: 1, categoryType: 2, deliveryType: 1 } }, '7 非空body-最小模板(会写库)');
await run('import_bank_flow', { body: { companyId: 1, fileName: 'x.csv', fileBase64: 'YQ==' } }, '8 非空body-假文件');

// 2. search_bank_flow 的 condition 语义
await run('search_bank_flow', { body: { pageNo: 1, pageSize: 5, condition: {} } }, '9 condition={}');
await run('search_bank_flow', { body: { pageNo: 1, pageSize: 5, condition: { transferType: 1 } } }, '10 condition.transferType=1');

// 3. 已知坏的 SQL 工具再确认（换参数组合）
await run('query_money_payment_apply_summary', { begin_time: '2026-11-01', end_time: '2026-12-10', company_id: 1 }, '11 summary 加 company_id');
await run('query_bank_record_summary', { begin_time: '2026-11-01', end_time: '2026-12-10' }, '12 bank summary 去掉 transfer_type');

// 4. Auth failed 组再确认一条（排除偶发）
await run('search_driver', { body: { keyword: '张' } }, '13 search_driver 重试');
await run('upload_file_archive', { body: { fileName: 'x.txt', fileBase64: 'YQ==' } }, '14 upload_file_archive 重试');

fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
console.log('\nwritten', OUT, rows.length);
