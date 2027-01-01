// 生成 MCP 工具可用性清单（md + csv + json），数据来自 reports/mcp/<ts>/ 全部探针
import fs from 'node:fs';
import path from 'node:path';

const TS = '20261210-093611';
const DIR = path.join('reports/mcp', TS);

// [工具名, 状态, 说明/证据]
const ctrm = [
  ['create_commodity', 'LIMIT', '空参校验正确（缺 categoryId）；正向建库未测（避免写库）'],
  ['create_customer', 'LIMIT', '空参校验正确（缺 customerName）；正向建库未测'],
  ['deal_trade', 'OK', 'tradeId 不存在 → 「定价申请单不存在」，参数校验正常'],
  ['rollback_contract_delivery', 'OK', 'id 不存在 → 「提货回退失败: 提货单不存在」'],
  ['invalid_contract_delivery', 'LIMIT', '失败原因被吞成 null（「提货作废失败: null」）'],
  ['list_corporation_businesses', 'LIMIT', '真实主体 id=4 返回 []，未取到正向数据'],
  ['create_tt_for_pricing', 'LIMIT', '「创建失败: null」，失败原因丢失'],
  ['save_weigh_bill', 'OK', '按 schema 传 payConfirmDTOList → 「保存结算数据失败: 提货单不存在」，链路通'],
  ['calc_remain_prepayment_num', 'OK', 'contractId=239087 → 5.2000'],
  ['search_customers', 'OK', '返回真实客户列表（三河汇福等）'],
  ['search_brands', 'OK', '关键字命中品牌 id=43「上海」'],
  ['list_delivery_applies', 'OK', '返回 applyAmount/applyNum 真实提货申请'],
  ['get_category_type_by_id', 'OK', 'id=1 → 饲料'],
  ['calc_prepayment_num', 'OK', 'contractId=239087 → 5.20'],
  ['get_corporation_by_credit_code', 'OK', '不存在信用代码 → 「主体不存在」'],
  ['get_trade_by_id', 'OK', 'tradeId=118 → 明细/商品/成交记录'],
  ['get_customer', 'OK', 'id=1897 → 客户详情（含业务线）'],
  ['create_contract', 'LIMIT', '空参校验正常；负向「创建失败: 公司主体不存在」'],
  ['list_contracts', 'OK', '返回合同列表（含 availableNum）'],
  ['create_delivery_confirm', 'OK', '实测创建成功 DC20261210000001（探针产物已清理）'],
  ['validate_tt_for_change_contract', 'OK', '返回 applyType=2 校验规则清单'],
  ['query_model_spec_tree_by_brand_ids', 'BAD', 'brandIds=[43] → []；传规格节点 148 才有树（参数语义与文档不符）'],
  ['create_tt_for_change_contract', 'LIMIT', '负向「创建失败: 公司主体不存在」，正向未测'],
  ['list_delivery_contracts', 'LIMIT', '必须带 salesType（763 条）；空参/仅分页/仅主体/buCode → TooManyResultsException；pageSize 不生效'],
  ['calc_remain_deposit_amount', 'OK', 'contractId=239087 → 0.000000（该合同无保证金）'],
  ['change_customer_business_line_status', 'OK', 'id=987654321 → 「客户业务线不存在」'],
  ['calc_remain_prepayment_amount', 'OK', 'contractId=239087 → 0.000000'],
  ['get_contract_detail', 'LIMIT', '真实 id 正常；不存在 id → isError 且 content 为空（未捕获异常）'],
  ['create_category', 'LIMIT', '空参校验正确；正向建库未测'],
  ['search_commodities', 'OK', '关键字「豆粕/益海」命中'],
  ['find_commodities', 'OK', '结构化条件筛选命中'],
  ['create_corporation', 'LIMIT', '正向可用（探活时建成 QA-PROBE-X）；无参直接裸异常、无提示'],
  ['record_weigh_bill', 'OK', '同 save_weigh_bill，链路通'],
  ['get_contract', 'OK', 'id=239087 → 合同全字段'],
  ['get_brand_by_id', 'OK', 'id=43 → 品牌详情'],
  ['manage_customer_blacklist', 'OK', '返回黑白名单客户列表'],
  ['list_delivery_orders', 'OK', '返回提货单明细行'],
  ['change_category_status', 'OK', 'id 不存在 → 「品类不存在」'],
  ['get_stock_house', 'OK', 'id=1 → W1812 仪征仓'],
  ['cancel_trade', 'OK', 'id 不存在 → 「定价申请单不存在」'],
  ['list_categories', 'OK', '返回品类列表'],
  ['list_pricing_applies', 'OK', '返回定价单列表'],
  ['find_customers', 'OK', '结构化条件筛选命中'],
  ['change_customer_status', 'BAD', '真实 id=1897（幂等 enabled）→ isError 且内容为空；只有不存在 id 才有提示'],
  ['update_commodity', 'OK', 'id 不存在 → 「商品信息不存在」'],
  ['search_corporations', 'BAD', 'keyword「上海/甜头菜/S38/91310」全部 0 条；仅无参能出 4 条（关键字过滤失效）'],
  ['list_model_specs', 'OK', '返回型号规格列表'],
  ['update_category', 'OK', 'id 不存在 → 「品类不存在」'],
  ['create_trade', 'OK', '实测创建成功 HTXZ261210001（探针产物已清理）'],
  ['update_tt', 'BAD', '真实 TT 2608 只传 memo → 空错误；全量字段回写同样空错误'],
  ['search_tts', 'OK', 'keyword 命中 TT 列表'],
  ['create_customer_business_line', 'OK', '负向「客户信息不存在」'],
  ['match_purchase_contracts', 'LIMIT', '参数校验通过；带明细正向曾报「添加提货明细失败: null」'],
  ['get_model_spec_by_id', 'OK', 'id=153 → 吨包'],
  ['update_customer', 'BAD', '真实 id=1897 同值回写 → 空错误；仅传 id 同样空错误'],
  ['get_tt', 'LIMIT', '真实 id 正常；不存在 id → 空异常'],
  ['invoice_manual_match_async', 'OK', '返回「发票匹配任务已启动」'],
  ['create_tt_for_modify_or_close_contract', 'LIMIT', '负向「创建失败: 公司主体不存在」'],
  ['get_delivery_apply', 'LIMIT', '真实 id 正常；不存在 id → 空异常'],
  ['list_categories_type', 'OK', '返回树形品类分类'],
  ['search_fields', 'LIMIT', '仅 systemId 有效（50 条）；dictCode/keyword 恒 0，parentCode 报「字典不存在」'],
  ['audit_weigh_bill', 'LIMIT', '缺 pass 校验正确；补 pass 后「结算审核失败: null」'],
  ['validate_category_masterdata', 'OK', '返回校验规则清单'],
  ['delete_file', 'LIMIT', 'fileId=987654321 不存在仍回「删除成功」（假成功）'],
  ['upload_file', 'OK', '实测上传成功（探针文件已清理）'],
  ['calc_remain_deposit_num', 'OK', 'contractId=239087 → 0'],
  ['commit_distribute_trade', 'OK', 'tradeId 不存在 → 「定价申请单不存在」'],
  ['get_commodity', 'OK', 'id=1690002 → 益海麸皮'],
  ['invoice_list', 'OK', '返回发票列表'],
  ['get_category', 'OK', 'id=1 → 饲料'],
  ['list_customer_business_lines', 'OK', '返回业务线列表'],
  ['get_customer_business_line', 'OK', '返回业务线详情'],
  ['search_categories', 'OK', '关键字命中'],
  ['update_delivery_apply', 'OK', '负向「更新提货信息失败: 提货单不存在」'],
  ['get_corporation_by_name', 'OK', '精确匹配；不存在 → 「主体不存在」'],
  ['validate_tt_for_modify_or_close_contract', 'OK', '返回校验规则清单'],
  ['validate_commodity_masterdata', 'OK', '返回校验规则清单'],
  ['query_model_specs_by_category_ids', 'BAD', 'categoryIds=[2] → []；传规格父节点 148 → 12 条（参数语义与文档不符）'],
  ['update_customer_business_line', 'OK', '负向「客户业务线不存在」'],
  ['confirm_contract_delivery', 'OK', '负向「确认提货失败: 提货单不存在」'],
  ['validate_customer_masterdata', 'OK', '返回校验规则清单'],
  ['calc_prepayment_amount', 'OK', 'contractId=239087 → 1205.00'],
  ['query_files', 'OK', '返回文件列表（空结果正常）'],
  ['list_delivery_entrust', 'OK', '返回提货委托汇总真实数据'],
  ['get_corporation', 'OK', 'id=4 → 主体详情'],
  ['change_tt_status', 'OK', '真实 TT 2608 → 「只有草稿状态(1)的TT才能提交，当前状态=6」'],
  ['delete_contract_delivery', 'LIMIT', '不存在 id 返回 "false" 不报错；真实 id 直接删除成功（无二次确认，风险高）'],
  ['list_stock_houses', 'OK', '返回仓库列表'],
  ['delete_contract', 'OK', '负向「合同删除失败，可能不存在」'],
  ['find_corporations', 'OK', '结构化条件筛选命中'],
  ['create_tt_for_new_contract', 'LIMIT', '负向「创建失败: 公司主体不存在」'],
  ['validate_tt_for_pricing_or_switch_month', 'OK', '返回校验规则清单'],
  ['change_commodity_status', 'OK', 'id 不存在 → 「商品信息不存在」'],
  ['list_tts', 'OK', '返回 TT 列表（2604-2608）'],
  ['pay_prepayment', 'OK', '负向「发起预付款失败: 合同不存在」'],
  ['list_corporation_stock_houses', 'LIMIT', '主体 id=4 → []；不存在主体 → 「公司主体不存在」'],
  ['validate_customer_business_line', 'OK', '返回校验规则清单'],
  ['submit_weigh_bill', 'OK', '规范 DTO → 「提交结算申请失败: 提货单不存在」，链路通'],
  ['calc_remain_contract_amount', 'OK', 'contractId=239087 → 6266.00'],
  ['update_corporation', 'OK', 'id 不存在 → 「公司主体不存在」'],
  ['validate_tt_for_new_contract', 'OK', '返回校验规则清单'],
  ['save_file_relation', 'OK', '负向「未找到对应的文件记录」'],
];

const erp = [
  ['agent_contract_get_dict', 'OK', 'parentCode=CONTRACT_TYPE → 真实字典'],
  ['agent_contract_select_corporations', 'OK', '返回主体下拉树'],
  ['agent_contract_get_category', 'OK', 'id=2 → 品类详情'],
  ['agent_contract_query_categories', 'OK', '分页品类列表'],
  ['agent_contract_select_customers', 'OK', '返回客户下拉'],
  ['agent_contract_query_customers', 'OK', '分页客户列表'],
  ['agent_contract_select_goods', 'OK', '返回商品下拉'],
  ['agent_contract_query_goods', 'OK', '分页商品列表'],
  ['agent_contract_get_category_specs', 'OK', 'id=2 → 规格两级树'],
  ['agent_contract_select_domains', 'OK', '期货合约下拉'],
  ['agent_contract_get_customer_business', 'LIMIT', 'customerId=1897 返回 data:null，正向未验证'],
  ['agent_contract_get_stock_house', 'OK', 'id=1 → 仓库信息'],
  ['agent_contract_save_trade_ticket', 'BAD', '固定 401（网关未透传 CTRM 鉴权）'],
  ['agent_contract_get_trade_ticket', 'OK', 'id=2608 → 申请单主表+明细+日志'],
  ['agent_contract_query_trade_tickets', 'OK', '分页申请单'],
  ['agent_contract_query_contracts', 'OK', '分页合同'],
  ['agent_contract_query_deliveries', 'OK', '分页提货单'],
  ['agent_contract_get_delivery', 'OK', 'id=5184 → 提货单全量'],
  ['agent_contract_save_delivery_settlement', 'OK', '非空 body → 「提货单不存在」（透传正常）'],
  ['agent_gateway_ping', 'OK', 'pong'],
  ['agent_gateway_echo', 'OK', '参数回显'],
  ['agent_gateway_server_time', 'OK', '返回服务器时间'],
  ['agent_gateway_mcp_list_tools', 'OK', '列出网关登记 65 个工具'],
  ['agent_gateway_mcp_reload', 'BAD', 'Auth failed（登记 auth_required=false，与实际不符）'],
  ['get_pay_order_by_id', 'OK', 'id=16033 → 真实账单'],
  ['pre_amount', 'OK', 'id=16033 → 支付额度明细'],
  ['get_customer_account_info', 'OK', 'customerId=1680 → 账户/保证金/授信'],
  ['submit_pay_order', 'OK', '非空 body → 「账单不存在」'],
  ['get_pay_payment_by_pay_order_id', 'OK', 'payOrderId=15656 → 应付单 161'],
  ['submit_pay_payment', 'OK', '非空 body → 「应付单不存在，ID：987654321」'],
  ['get_customer_by_name', 'OK', '真实客户详情'],
  ['get_customer_list_by_name', 'OK', '模糊查询返回多客户'],
  ['save_trade_ticket', 'OK', '非空 body → 「客户不存在，卖家名称：null」'],
  ['save_delivery_settlement', 'OK', '非空 body → 「提货单不存在」'],
  ['fresh_account_create_account', 'OK', '字段级必填校验正常'],
  ['send_wxwork_customer_group_message', 'BAD', 'Auth failed（网关 bearer 为空）'],
  ['send_message_test', 'BAD', 'Auth failed'],
  ['upload_file_archive', 'BAD', 'Auth failed'],
  ['send_wxwork_message', 'BAD', 'Auth failed'],
  ['fresh_customer_simple_info_list', 'OK', 'identityType=1 → 客户简要列表'],
  ['fresh_customer_list_industry', 'OK', '行业枚举'],
  ['fresh_customer_create_customer', 'OK', '实测创建成功 id=1855'],
  ['fresh_customer_search_categories', 'OK', 'status=1 → 客户分类'],
  ['fresh_customer_create_tag', 'LIMIT', '不存在的 customerId 仍返回「处理成功」（静默空操作）'],
  ['fresh_customer_get_tag_categories', 'OK', '标签种类列表'],
  ['fresh_customer_search_tag_list', 'OK', '标签列表'],
  ['import_bank_flow', 'LIMIT', '假文件也返回 success（total=0+warnings），无失败信号'],
  ['confirm_bank_flow_storage', 'OK', '「批次不存在或已全部撤销」'],
  ['search_bank_flow', 'OK', '必须带 body.condition（传 {} 即可）'],
  ['fresh_goods_list_enable', 'OK', '启用商品列表'],
  ['send_wecom_app_message', 'BAD', 'HTTP 500 Internal Server Error'],
  ['send_chat_robot_message', 'BAD', 'code=506 且 message=null'],
  ['fresh_create_contract_draft_from_agent', 'LIMIT', '@Validated 校验生效；正向未测（会建合同）'],
  ['newerp_get_son_area_info', 'OK', 'pid=0 → 省级列表'],
  ['newerp_get_all_enabled_companies', 'OK', '启用主体列表'],
  ['newerp_get_contract_type_list', 'OK', '7 种合同类型'],
  ['newerp_add_sell_contract_from_agent', 'LIMIT', '缺 body → 400 校验；正向未测（会建合同）'],
  ['search_delivery_order', 'BAD', 'Auth failed'],
  ['set_delivery_weight_note', 'BAD', 'Auth failed'],
  ['search_driver', 'BAD', 'Auth failed'],
  ['newerp_get_template_list', 'OK', 'total=60'],
  ['newerp_get_template_param_list', 'OK', '四组筛选项'],
  ['newerp_get_template_detail', 'LIMIT', '未传必填 template_id 也返回详情（参数校验缺失）'],
  ['newerp_edit_template', 'LIMIT', '空 body → 400；非空未测（会改模板）'],
  ['newerp_add_template', 'OK', '非空 body → 「此类型模板已存在」'],
  ['query_money_payment_apply_summary', 'BAD', "SQL 格式化异常 unsupported format character 'Y'"],
  ['query_money_payment_apply_detail', 'OK', '返回 rows（空结果正常）'],
  ['query_money_payment_order_summary', 'OK', '返回汇总行'],
  ['query_money_payment_order_detail', 'OK', '返回明细行'],
  ['query_bank_record_summary', 'BAD', "SQL 格式化异常 unsupported format character 'Y'"],
  ['query_bank_record_detail', 'OK', '返回明细行'],
  ['query_ctrm_pending_settlement_delivery', 'OK', '按车牌查询，空结果正常'],
];

// 校验与 tools/list 完全对齐
for (const [srv, rows] of [['ctrm', ctrm], ['erp', erp]]) {
  const inv = JSON.parse(fs.readFileSync(path.join(DIR, `${srv}-tools.json`), 'utf8'));
  const names = inv.tools.map((t) => t.name);
  const mine = rows.map((r) => r[0]);
  const miss = names.filter((n) => !mine.includes(n));
  const extra = mine.filter((n) => !names.includes(n));
  if (miss.length || extra.length) {
    console.error(`[${srv}] 对齐失败 miss=${JSON.stringify(miss)} extra=${JSON.stringify(extra)}`);
    process.exitCode = 1;
  } else {
    console.log(`[${srv}] 对齐 OK：${names.length} 个`);
  }
}

const DESC = {};
for (const srv of ['ctrm', 'erp']) {
  const inv = JSON.parse(fs.readFileSync(path.join(DIR, `${srv}-tools.json`), 'utf8'));
  for (const t of inv.tools) DESC[`${srv}/${t.name}`] = (t.description || '').replace(/\s+/g, ' ');
}

const LABEL = { OK: '可用', LIMIT: '受限可用', BAD: '不可用' };
const stat = (rows) => ({
  total: rows.length,
  ok: rows.filter((r) => r[1] === 'OK').length,
  limit: rows.filter((r) => r[1] === 'LIMIT').length,
  bad: rows.filter((r) => r[1] === 'BAD').length,
});
const sc = stat(ctrm);
const se = stat(erp);

const tbl = (srv, rows, status) => {
  const body = rows.filter((r) => r[1] === status)
    .map((r) => `| \`${r[0]}\` | ${r[2]} |`).join('\n');
  return `| 工具 | 验证证据 / 说明 |\n|---|---|\n${body}`;
};

const md = `# MCP 工具可用性清单（ctrm-mcp / erp-mcp）

> 采集时间：2026-12-10 | 探针批次：\`reports/mcp/${TS}/\`
> 判定口径：**实测调用**（真实业务 ID + 不存在 ID 负向），不依赖 schema 推断。

## 一、总体结论

| Server | 地址 | 工具总数 | 可用 | 受限可用 | 不可用 |
|---|---|---:|---:|---:|---:|
| ctrm-mcp | http://192.168.1.42:30035/mcp | ${sc.total} | ${sc.ok} | ${sc.limit} | ${sc.bad} |
| erp-mcp | http://192.168.1.34:8000/mcp/streamable/ | ${se.total} | ${se.ok} | ${se.limit} | ${se.bad} |
| **合计** | | **${sc.total + se.total}** | **${sc.ok + se.ok}** | **${sc.limit + se.limit}** | **${sc.bad + se.bad}** |

- **可用**：真实数据返回正确，或负向调用返回准确业务错误（说明链路与参数校验正常）。
- **受限可用**：能用但对参数有隐性约束（文档未写）、错误信息被吞、或存在静默假成功；按文档直调容易踩坑。
- **不可用**：任意参数都失败，或核心能力失效（恒返回空、恒抛未捕获异常、鉴权失败）。

## 二、ctrm-mcp（${sc.total} 个）

### 2.1 可用（${sc.ok} 个）

${tbl('ctrm', ctrm, 'OK')}

### 2.2 受限可用（${sc.limit} 个）

${tbl('ctrm', ctrm, 'LIMIT')}

### 2.3 不可用（${sc.bad} 个）与根因

${tbl('ctrm', ctrm, 'BAD')}

| 工具 | 根因 |
|---|---|
| \`search_corporations\` | 把 keyword 同时塞进 \`corporationName\` 与 \`corporationCode\` 两个 LIKE 条件，AND 语义互斥 → 带关键字恒 0 条（源码 \`CorporationTools\`） |
| \`update_customer\` | 查到客户后进入更新逻辑即抛未捕获异常，网关层无 try/catch，异常文本被吞 → isError=true 且 content 为空 |
| \`change_customer_status\` | 同上（同一 Service 更新路径） |
| \`update_tt\` | 同上；真实 ID + 同值回写同样空错误，属确定性损坏 |
| \`query_model_specs_by_category_ids\` | DAO 实际 SQL 为 \`parent_id IN (categoryIds)\`，参数语义是"规格父节点"而非"品类"，按文档传品类 ID 必得 [] |
| \`query_model_spec_tree_by_brand_ids\` | 同上，\`brandIds\` 实际按规格节点 ID 匹配，传品牌 ID 恒 [] |

## 三、erp-mcp（${se.total} 个）

### 3.1 可用（${se.ok} 个）

${tbl('erp', erp, 'OK')}

### 3.2 受限可用（${se.limit} 个）

${tbl('erp', erp, 'LIMIT')}

### 3.3 不可用（${se.bad} 个）与根因

${tbl('erp', erp, 'BAD')}

| 工具 | 根因 |
|---|---|
| \`send_wxwork_message\` / \`send_wxwork_customer_group_message\` / \`send_message_test\` / \`upload_file_archive\` / \`search_delivery_order\` / \`set_delivery_weight_note\` / \`search_driver\` | 网关 tool 配置里 bearer 为空串 → 调用即 \`Auth failed for tool: xxx\`（7 个同因） |
| \`agent_gateway_mcp_reload\` | 工具登记 \`auth_required=false\` 但实际走鉴权分支，配置自相矛盾 |
| \`query_money_payment_apply_summary\` / \`query_bank_record_summary\` | SQL 里 \`%Y\` 未转义，Python 侧格式化报 \`unsupported format character 'Y'\`（同批 detail 类工具正常，仅 summary 两条坏） |
| \`agent_contract_save_trade_ticket\` | 固定 401（网关未把 CTRM 鉴权透传到目标接口） |
| \`send_wecom_app_message\` | 目标服务 500 Internal Server Error |
| \`send_chat_robot_message\` | 返回 code=506 且 message=null（无诊断信息） |

## 四、判定方法（可复现）

1. **清点**：\`initialize\` → \`tools/list\`（游标分页），导出完整 \`inputSchema\` → \`reports/mcp/${TS}/{ctrm,erp}-tools.json\`。
2. **空参探活**：全部工具空参调用，区分「缺参校验」与「直接拿数据」。
3. **真实 ID 只读**：用现网 ID 池调用（合同 239087 / 客户 1897 / 商品 1690002 / TT 2608 / 提货单 5184 / 账单 16033 / 应付单 15656 等）。
4. **不存在 ID 负向**：区分「准确业务错误」与「空错误 / 未捕获异常 / TooManyResultsException」。
5. **写类最小合法体**：校验参数结构是否与 schema 一致（如 ERP 的 POST 工具必须传**非空** body，传 \`{}\` 会被误报 "Required request body is missing"）。

证据文件：\`probe-ctrm-schema.json\`、\`probe-ctrm-readids.json\`、\`probe-ctrm-write-negative.json\`、\`probe-ctrm-verify.json\`、\`probe-ctrm-verify2.json\`、\`probe-erp-schema.json\`、\`probe-erp-real.json\`、\`probe-erp-verify.json\`、\`probe-erp-pay.json\`。

## 五、使用建议

- **ctrm 侧优先用同族替代**：查主体用 \`find_corporations\`（结构化、正常）而非 \`search_corporations\`；改客户/改 TT 走 \`create_tt_for_*\` + \`change_*_status\` 组合，不要依赖 \`update_customer\`/\`update_tt\`。
- **型号规格**：\`query_model_specs_by_category_ids\` / \`query_model_spec_tree_by_brand_ids\` 请传**规格节点 ID**（如 148）；要按品类取规格，改用 \`list_model_specs\` 或 ERP 的 \`agent_contract_get_category_specs\`（按品类 ID 正常）。
- **\`list_delivery_contracts\`**：必带 \`salesType\`，且结果不分页（一次最多 763 条），需自行截断。
- **erp 侧 POST 工具**：body 不能为 \`{}\`，否则报 "Required request body is missing"（易被误判为工具损坏）。
- **写操作风险**：\`delete_contract_delivery\` / \`delete_file\` 不校验影响行数（不存在也报成功），批量清理类场景建议先查后删。

## 六、探活副作用说明

已清理：ctrm 主体 \`QA-PROBE-X\`、\`dbt_trade.id=119\`、\`dbt_delivery_confirm.id=287\`、\`sys_file_info.id=7739\`。
无法回滚：\`dbt_contract_delivery.id=5184\` 被 \`delete_contract_delivery\` 实测删除（提货池由 20 → 19，可用 \`qa.mjs seed\` 补池）。
待人工处理：ERP 客户 \`id=1855\`（\`QA-CORE-MCP-PROBE-20261210\`，ERP 侧无删除工具）。
`;

fs.writeFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.md'), md, 'utf8');

const csv = ['server,tool,status,note'];
for (const [srv, rows] of [['ctrm', ctrm], ['erp', erp]]) {
  for (const [n, s, note] of rows) csv.push(`${srv},${n},${LABEL[s]},"${note.replace(/"/g, "'")}"`);
}
fs.writeFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.csv'), csv.join('\n'), 'utf8');

fs.writeFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  batch: TS,
  summary: { ctrm: sc, erp: se },
  tools: [...ctrm.map((r) => ({ server: 'ctrm', tool: r[0], status: r[1], note: r[2], description: DESC[`ctrm/${r[0]}`] })),
    ...erp.map((r) => ({ server: 'erp', tool: r[0], status: r[1], note: r[2], description: DESC[`erp/${r[0]}`] }))],
}, null, 1), 'utf8');

console.log('summary ctrm', sc, 'erp', se);
console.log('written md/csv/json →', DIR);
