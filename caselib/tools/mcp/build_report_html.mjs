// 由 MCP-TOOL-AVAILABILITY.json 渲染单页 HTML（无外链，浅色）
import fs from 'node:fs';
import path from 'node:path';

const TS = '20261210-093611';
const DIR = path.join('reports/mcp', TS);
const data = JSON.parse(fs.readFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.json'), 'utf8'));

const { ctrm, erp } = data.summary;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ROOT_CAUSE = {
  'ctrm': [
    ['search_corporations', 'keyword 同时塞进主体名称与主体编码两个 LIKE 条件，AND 语义互斥 → 带关键字恒 0 条'],
    ['update_customer', '查到客户后进入更新逻辑即抛未捕获异常，异常文本被吞 → isError=true 且 content 为空'],
    ['change_customer_status', '同一更新路径，同上'],
    ['update_tt', '同上；真实 ID + 同值回写同样空错误，确定性损坏'],
    ['query_model_specs_by_category_ids', 'DAO 实际 SQL 为 parent_id IN (categoryIds)，参数语义是「规格父节点」而非「品类」'],
    ['query_model_spec_tree_by_brand_ids', '同上，brandIds 实际按规格节点 ID 匹配'],
  ],
  'erp': [
    ['send_wxwork_message / send_wxwork_customer_group_message / send_message_test / upload_file_archive / search_delivery_order / set_delivery_weight_note / search_driver', '网关 tool 配置 bearer 为空串 → 调用即 Auth failed（7 个同因）'],
    ['agent_gateway_mcp_reload', '登记 auth_required=false 但实际走鉴权分支，配置自相矛盾'],
    ['query_money_payment_apply_summary / query_bank_record_summary', "SQL 里 %Y 未转义 → unsupported format character 'Y'"],
    ['agent_contract_save_trade_ticket', '固定 401，网关未透传 CTRM 鉴权'],
    ['send_wecom_app_message', '目标服务 500 Internal Server Error'],
    ['send_chat_robot_message', 'code=506 且 message=null'],
  ],
};

const rows = (server) => data.tools.filter((t) => t.server === server);
const chip = (s) => `<span class="chip ${s === 'OK' ? 'ok' : s === 'LIMIT' ? 'lim' : 'bad'}">${s === 'OK' ? '可用' : s === 'LIMIT' ? '受限' : '不可用'}</span>`;

function table(server, status) {
  const list = rows(server).filter((t) => t.status === status);
  if (!list.length) return '<p class="empty">无</p>';
  return `<table><thead><tr><th style="width:34%">工具</th><th>验证证据 / 说明</th></tr></thead><tbody>${list
    .map((t) => `<tr><td><code>${esc(t.tool)}</code></td><td>${esc(t.note)}</td></tr>`).join('')}</tbody></table>`;
}

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>MCP 工具可用性清单</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--line:#e5e7eb;--txt:#1f2329;--dim:#6b7280;--ok:#0f7b3f;--okbg:#e8f5ee;--lim:#8a5a00;--limbg:#fdf3e0;--bad:#b42318;--badbg:#fdeceb;}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.65 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:32px 24px 64px}
h1{font-size:24px;margin:0 0 6px}
.sub{color:var(--dim);font-size:13px;margin-bottom:24px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:28px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card .k{color:var(--dim);font-size:12px}.card .v{font-size:22px;font-weight:600;margin-top:2px}
.card.ok .v{color:var(--ok)}.card.lim .v{color:var(--lim)}.card.bad .v{color:var(--bad)}
h2{font-size:18px;margin:30px 0 10px;padding-left:10px;border-left:3px solid #2563eb}
h3{font-size:15px;margin:20px 0 8px;color:#374151}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{background:#f2f4f7;font-weight:600;color:#374151}
tr:last-child td{border-bottom:none}
code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;background:#f3f4f6;padding:1px 5px;border-radius:4px}
.chip{display:inline-block;padding:1px 7px;border-radius:99px;font-size:12px}
.chip.ok{color:var(--ok);background:var(--okbg)}.chip.lim{color:var(--lim);background:var(--limbg)}.chip.bad{color:var(--bad);background:var(--badbg)}
.empty{color:var(--dim)}
.note{background:var(--card);border:1px solid var(--line);border-left:3px solid #2563eb;border-radius:8px;padding:12px 16px;margin:12px 0;font-size:13px}
.note li{margin:4px 0}
</style></head><body><div class="wrap">
<h1>MCP 工具可用性清单</h1>
<div class="sub">ctrm-mcp（102 个） · erp-mcp（72 个） | 采集 2026-12-10 | 判定：实测调用（真实业务 ID + 不存在 ID 负向）</div>

<div class="cards">
 <div class="card"><div class="k">工具总数</div><div class="v">174</div></div>
 <div class="card ok"><div class="k">可用</div><div class="v">${ctrm.ok + erp.ok}</div></div>
 <div class="card lim"><div class="k">受限可用</div><div class="v">${ctrm.limit + erp.limit}</div></div>
 <div class="card bad"><div class="k">不可用</div><div class="v">${ctrm.bad + erp.bad}</div></div>
</div>

<h2>ctrm-mcp</h2>
<div class="note"><b>${ctrm.total}</b> 个工具：可用 ${ctrm.ok} · 受限 ${ctrm.limit} · 不可用 ${ctrm.bad}</div>
<h3>不可用（${ctrm.bad}）与根因</h3>
${table('ctrm', 'BAD')}
<table><thead><tr><th style="width:34%">根因</th><th>说明</th></tr></thead><tbody>
${ROOT_CAUSE.ctrm.map(([a, b]) => `<tr><td><code>${esc(a)}</code></td><td>${esc(b)}</td></tr>`).join('')}
</tbody></table>
<h3>受限可用（${ctrm.limit}）</h3>
${table('ctrm', 'LIMIT')}
<h3>可用（${ctrm.ok}）</h3>
${table('ctrm', 'OK')}

<h2>erp-mcp</h2>
<div class="note"><b>${erp.total}</b> 个工具：可用 ${erp.ok} · 受限 ${erp.limit} · 不可用 ${erp.bad}</div>
<h3>不可用（${erp.bad}）与根因</h3>
${table('erp', 'BAD')}
<table><thead><tr><th style="width:34%">根因</th><th>说明</th></tr></thead><tbody>
${ROOT_CAUSE.erp.map(([a, b]) => `<tr><td><code>${esc(a)}</code></td><td>${esc(b)}</td></tr>`).join('')}
</tbody></table>
<h3>受限可用（${erp.limit}）</h3>
${table('erp', 'LIMIT')}
<h3>可用（${erp.ok}）</h3>
${table('erp', 'OK')}

<h2>使用建议</h2>
<div class="note"><ul>
<li><b>ctrm 查主体</b>用 <code>find_corporations</code>（结构化，正常），不要用 <code>search_corporations</code>。</li>
<li><b>ctrm 型号规格</b>：<code>query_model_specs_by_category_ids</code> / <code>query_model_spec_tree_by_brand_ids</code> 请传<b>规格节点 ID</b>（如 148）；按品类取规格改用 <code>list_model_specs</code> 或 ERP 的 <code>agent_contract_get_category_specs</code>。</li>
<li><b>ctrm 改客户/改 TT</b>不可用，改走 <code>create_tt_for_*</code> + <code>change_*_status</code> 组合。</li>
<li><b><code>list_delivery_contracts</code></b> 必带 <code>salesType</code>，且不分页（一次最多 763 条）。</li>
<li><b>erp POST 工具</b> body 不能传 <code>{}</code>，否则误报 "Required request body is missing"。</li>
<li><b>写操作风险</b>：<code>delete_contract_delivery</code> / <code>delete_file</code> 不校验影响行数，不存在也报成功。</li>
</ul></div>

<h2>探活副作用</h2>
<div class="note"><ul>
<li>已清理：ctrm 主体 <code>QA-PROBE-X</code>、<code>dbt_trade.id=119</code>、<code>dbt_delivery_confirm.id=287</code>、<code>sys_file_info.id=7739</code>。</li>
<li>无法回滚：<code>dbt_contract_delivery.id=5184</code> 被 <code>delete_contract_delivery</code> 实测删除（提货池 20→19，可用 <code>qa.mjs seed</code> 补池）。</li>
<li>待人工处理：ERP 客户 <code>id=1855</code>（<code>QA-CORE-MCP-PROBE-20261210</code>），ERP 侧无删除工具。</li>
</ul></div>
</div></body></html>`;

fs.writeFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.html'), html, 'utf8');
console.log('written', path.join(DIR, 'MCP-TOOL-AVAILABILITY.html'));
