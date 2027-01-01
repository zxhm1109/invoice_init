// ERP 工具带真实参数探活
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const invDir = fs.readdirSync('reports/mcp').filter((d) => fs.existsSync(path.join('reports/mcp', d), 'erp-tools.json') || fs.existsSync(path.join('reports/mcp', d, 'erp-tools.json'))).sort().pop();
const outFile = path.join('reports/mcp', invDir, 'probe-erp-real.json');

const cases = [
  ['agent_contract_get_dict', { parentCode: 'CONTRACT_TYPE' }],
  ['agent_contract_select_corporations', { all: 1 }],
  ['agent_contract_get_category', { id: 2 }],
  ['agent_contract_query_categories', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_select_customers', {}],
  ['agent_contract_query_customers', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_select_goods', {}],
  ['agent_contract_query_goods', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_get_category_specs', { id: 2 }],
  ['agent_contract_select_domains', {}],
  ['agent_contract_get_customer_business', { customerId: 1897, corporationId: 4, categoryId: 2, salesType: 1 }],
  ['agent_contract_get_stock_house', { id: 1 }],
  ['agent_contract_get_trade_ticket', { id: 2608 }],
  ['agent_contract_query_trade_tickets', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_query_contracts', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_query_deliveries', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_get_delivery', { id: 5184 }],
  ['get_pay_order_by_id', { id: 1 }],
  ['pre_amount', { id: 1 }],
  ['get_customer_account_info', { customerId: 1897 }],
  ['get_pay_payment_by_pay_order_id', { payOrderId: 1 }],
  ['get_customer_by_name', { customerName: '上海甜头菜电子商务有限公司' }],
  ['get_customer_list_by_name', { body: { customerName: '甜头菜' } }],
  ['fresh_customer_simple_info_list', { identityType: 1 }],
  ['fresh_customer_list_industry', {}],
  ['fresh_customer_search_categories', { body: { status: 1 } }],
  ['fresh_customer_get_tag_categories', {}],
  ['fresh_customer_search_tag_list', {}],
  ['fresh_goods_list_enable', {}],
  ['newerp_get_son_area_info', { body: { pid: 0 } }],
  ['newerp_get_all_enabled_companies', {}],
  ['newerp_get_contract_type_list', {}],
  ['newerp_get_template_list', { body: { page: 1, limit: 3 } }],
  ['newerp_get_template_param_list', {}],
  ['newerp_get_template_detail', { body: { id: 2 } }],
  ['query_money_payment_apply_summary', { begin_time: '2026-11-01', end_time: '2026-12-10' }],
  ['query_money_payment_apply_detail', { begin_time: '2026-11-01', end_time: '2026-12-10' }],
  ['query_money_payment_order_summary', { begin_time: '2026-11-01', end_time: '2026-12-10' }],
  ['query_money_payment_order_detail', { begin_time: '2026-11-01', end_time: '2026-12-10' }],
  ['query_bank_record_summary', { begin_time: '2026-11-01', end_time: '2026-12-10', transfer_type: 1 }],
  ['query_bank_record_detail', { begin_time: '2026-11-01', end_time: '2026-12-10', transfer_type: 1 }],
  ['query_ctrm_pending_settlement_delivery', { license_plate: '苏A12345' }],
  ['search_bank_flow', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_contract_save_trade_ticket', { body: {} }],
  ['agent_contract_save_delivery_settlement', { body: [] }],
  ['save_trade_ticket', { body: {} }],
  ['save_delivery_settlement', { body: [] }],
  ['submit_pay_order', { body: {} }],
  ['submit_pay_payment', { body: {} }],
  ['fresh_account_create_account', { body: {} }],
  ['fresh_customer_create_customer', { body: {} }],
  ['fresh_customer_create_tag', { body: {} }],
  ['fresh_create_contract_draft_from_agent', { body: {} }],
  ['newerp_add_sell_contract_from_agent', { body: {} }],
  ['newerp_add_template', { body: {} }],
  ['newerp_edit_template', { body: {} }],
  ['import_bank_flow', { body: {} }],
  ['confirm_bank_flow_storage', { batchNo: 'QA-NOTEXIST-BATCH' }],
  ['send_wecom_app_message', { body: {} }],
  ['send_chat_robot_message', { body: {} }],
  ['send_wxwork_message', { body: {} }],
  ['send_wxwork_customer_group_message', { body: {} }],
  ['send_message_test', { to: 'qa-probe', msg: 'probe' }],
  ['upload_file_archive', { file: {}, fileUploadDTO: {} }],
  ['search_delivery_order', { body: { pageNum: 1, pageSize: 5 } }],
  ['set_delivery_weight_note', { body: {} }],
  ['search_driver', { body: { pageNum: 1, pageSize: 5 } }],
  ['agent_gateway_mcp_reload', {}],
];

const c = new McpClient('http://192.168.1.34:8000/mcp/streamable/', 'erp');
await c.init();
const out = [];
for (const [n, a] of cases) {
  const r = await c.callTool(n, a, 60000);
  const txt = (r.contentText || r.error || '').replace(/\s+/g, ' ');
  out.push({ tool: n, ok: r.ok, ms: r.ms, text: txt.slice(0, 1500) });
  console.log(`### ${n} ${r.ok ? 'OK' : 'ERR'} ${r.ms}ms :: ${txt.slice(0, 240)}`);
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
