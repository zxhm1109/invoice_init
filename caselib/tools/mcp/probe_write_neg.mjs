// 写类工具负面探针：用不存在的 ID / 明显非法参数，验证是否走到业务校验层
// 目的：区分「参数校验正常」与「内部异常/500/NPE」。不产生真实数据。
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp_client.mjs';

const invDir = fs.readdirSync('reports/mcp').filter((d) => fs.existsSync(path.join('reports/mcp', d, 'ctrm-tools.json'))).sort().pop();
const outFile = path.join('reports/mcp', invDir, 'probe-ctrm-write-negative.json');

const BAD = 987654321;
const cases = [
  ['get_corporation_by_credit_code', { creditCode: 'NONEXIST9999' }],
  ['rollback_contract_delivery', { id: BAD }],
  ['invalid_contract_delivery', { id: BAD }],
  ['change_customer_business_line_status', { id: BAD, targetStatus: 'disabled' }],
  ['change_customer_status', { id: BAD, targetStatus: 'disabled' }],
  ['change_category_status', { id: BAD, targetStatus: 'disabled' }],
  ['change_commodity_status', { id: BAD, targetStatus: 'disabled' }],
  ['change_tt_status', { id: BAD, action: 'submit' }],
  ['cancel_trade', { id: BAD }],
  ['deal_trade', { tradeId: BAD }],
  ['update_commodity', { id: BAD }],
  ['update_category', { id: BAD }],
  ['update_customer', { id: BAD }],
  ['update_corporation', { id: BAD }],
  ['update_tt', { id: BAD }],
  ['update_delivery_apply', { id: BAD }],
  ['update_customer_business_line', { id: BAD }],
  ['delete_contract', { contractId: BAD }],
  ['delete_contract_delivery', { id: BAD }],
  ['delete_file', { fileId: BAD, bizModule: 'contract', bizId: 1 }],
  ['confirm_contract_delivery', { id: BAD }],
  ['audit_weigh_bill', { deliveryId: BAD, pass: true }],
  ['pay_prepayment', { contractId: BAD, prepaymentAmount: 1, prepayQuantity: 1 }],
  ['commit_distribute_trade', { tradeId: BAD, tradeGoodsEntityList: [] }],
  ['create_trade', { tradeType: 2, contractId: BAD, categoryId: 1, applyNum: 1 }],
  ['create_customer_business_line', { customerId: BAD, corporationId: 4, categoryId: 1, salesType: 1, isCredit: 0, isAdvance: 1, currency: 'CNY' }],
  ['create_tt_for_new_contract', { corporationCode: 'ZZZZ-NOTEXIST', categoryCode: 'DP', categoryId: 2, salesType: 1, buyerId: BAD, buyerName: 'x', sellerId: BAD, sellerName: 'x', futureRate: 1, status: 1 }],
  ['create_tt_for_pricing', { pricingType: 'price', sourceContractId: BAD, sourceContractCode: 'HT-NOTEXIST', corporationCode: 'ZZZZ-NOTEXIST', categoryCode: 'DP', categoryId: 2, salesType: 1, buyerId: BAD, buyerName: 'x', sellerId: BAD, sellerName: 'x', futureRate: 1, status: 1 }],
  ['create_tt_for_change_contract', { sourceContractId: BAD, sourceContractCode: 'HT-NOTEXIST', corporationCode: 'ZZZZ-NOTEXIST', categoryCode: 'DP', categoryId: 2, salesType: 1, buyerId: BAD, buyerName: 'x', sellerId: BAD, sellerName: 'x', futureRate: 1, status: 1 }],
  ['create_tt_for_modify_or_close_contract', { action: 'modify', sourceContractId: BAD, sourceContractCode: 'HT-NOTEXIST', corporationCode: 'ZZZZ-NOTEXIST', categoryCode: 'DP', categoryId: 2, salesType: 1, buyerId: BAD, buyerName: 'x', sellerId: BAD, sellerName: 'x', futureRate: 1, status: 1 }],
  ['create_contract', { corporationCode: 'ZZZZ-NOTEXIST', categoryCode: 'DP', categoryId: 2, salesType: 1, buyerId: BAD, buyerName: 'x', sellerId: BAD, sellerName: 'x', futureRate: 1, status: 1 }],
  ['match_purchase_contracts', { deliveryId: BAD, detailList: [] }],
  ['save_weigh_bill', { payConfirmDTOList: [] }],
  ['record_weigh_bill', { payConfirmDTOList: [] }],
  ['submit_weigh_bill', { payConfirmDTOList: [] }],
  ['manage_customer_blacklist', { action: 'query' }],
  ['invoice_manual_match_async', {}],
  ['invoice_list', {}],
  ['save_file_relation', { bizModule: 'contract', bizId: 1, bizCategory: 'contract', fileIds: [BAD] }],
  ['upload_file', { fileBase64: 'aGVsbG8=', fileName: 'qa-probe.txt', bizModule: 'contract', bizCategory: 'contract' }],
  ['query_model_spec_tree_by_brand_ids', { brandIds: [999999] }],
  ['list_corporation_businesses', { id: BAD }],
  ['list_corporation_stock_houses', { id: BAD }],
  ['list_customer_business_lines', { customerId: BAD }],
  ['get_contract', { id: BAD }],
  ['get_contract_detail', { id: BAD }],
  ['get_customer', { id: BAD }],
  ['get_commodity', { id: BAD }],
  ['get_tt', { id: BAD }],
  ['get_trade_by_id', { id: BAD }],
  ['get_delivery_apply', { id: BAD }],
  ['get_customer_business_line', { id: BAD }],
  ['get_category', { id: BAD }],
  ['get_corporation', { id: BAD }],
  ['get_stock_house', { id: BAD }],
  ['get_brand_by_id', { id: BAD }],
  ['get_model_spec_by_id', { id: BAD }],
  ['get_category_type_by_id', { id: BAD }],
];

function pool() { return 239087; }

const c = new McpClient('http://192.168.1.42:30035/mcp', 'ctrm');
await c.init();
const out = [];
for (const [n, a] of cases) {
  const r = await c.callTool(n, a, 60000);
  const txt = (r.contentText || r.error || '').replace(/\s+/g, ' ');
  out.push({ tool: n, ok: r.ok, ms: r.ms, text: txt.slice(0, 1200) });
  console.log(`### ${n} ${r.ok ? 'OK' : 'ERR'} ${r.ms}ms :: ${txt.slice(0, 220)}`);
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
