// 可用工具清单：按 MCP → 模块分组，字段仅「名称 + 描述」
import fs from 'node:fs';
import path from 'node:path';

const TS = '20261210-093611';
const DIR = path.join('reports/mcp', TS);
const data = JSON.parse(fs.readFileSync(path.join(DIR, 'MCP-TOOL-AVAILABILITY.json'), 'utf8'));

// ctrm 原始 MCP 未暴露模块元数据，按业务域归类（先命中 override，再按名称关键词）
const CTRM_OVERRIDE = {
  // 资金计算（避免被 contract / pay 关键词抢走）
  calc_remain_contract_amount: '资金计算与预付款', calc_remain_prepayment_amount: '资金计算与预付款',
  calc_remain_prepayment_num: '资金计算与预付款', calc_remain_deposit_amount: '资金计算与预付款',
  calc_remain_deposit_num: '资金计算与预付款', calc_prepayment_amount: '资金计算与预付款',
  calc_prepayment_num: '资金计算与预付款', pay_prepayment: '资金计算与预付款',
  // 提货 / 结算（名称含 contract 但属提货域）
  rollback_contract_delivery: '提货·磅单·结算', invalid_contract_delivery: '提货·磅单·结算',
  confirm_contract_delivery: '提货·磅单·结算', delete_contract_delivery: '提货·磅单·结算',
  match_purchase_contracts: '提货·磅单·结算', list_delivery_contracts: '提货·磅单·结算',
  // 定价申请单（名称含 trade 但归定价域）
  deal_trade: '定价申请单', get_trade_by_id: '定价申请单', cancel_trade: '定价申请单',
  create_trade: '定价申请单', commit_distribute_trade: '定价申请单', list_pricing_applies: '定价申请单',
  create_tt_for_pricing: '定价申请单',
  // 文件 / 字典
  query_files: '文件', upload_file: '文件', save_file_relation: '文件', delete_file: '文件',
  search_fields: '字典',
};
const CTRM_RULES = [
  [/customer|corporation|blacklist/, '客户与主体'],
  [/commodit|categor|brand|model_spec|stock_house/, '商品与主数据'],
  [/delivery|weigh|entrust|confirm/, '提货·磅单·结算'],
  [/tt|contract/, '合同与合同申请单'],
  [/trade|pricing|distribute|deal|cancel/, '定价申请单'],
  [/invoice/, '发票'],
];
function ctrmModule(name) {
  if (CTRM_OVERRIDE[name]) return CTRM_OVERRIDE[name];
  for (const [re, mod] of CTRM_RULES) if (re.test(name)) return mod;
  return '其他';
}

const groups = { ctrm: new Map(), erp: new Map() };
const add = (srv, mod, t) => {
  if (!groups[srv].has(mod)) groups[srv].set(mod, []);
  groups[srv].get(mod).push(t);
};

for (const t of data.tools.filter((x) => x.status === 'OK')) {
  if (t.server === 'ctrm') {
    add('ctrm', ctrmModule(t.tool), t);
  } else {
    const m = t.description.match(/^\[([^\]]+)\]\s*/);
    const mod = m ? m[1] : '数据库直查（SQL）';
    const desc = m ? t.description.slice(m[0].length) : t.description;
    add('erp', mod, { ...t, description: desc });
  }
}

// 完整性检查：所有 ctrm 工具（含非 OK）都能归类
const unassigned = data.tools.filter((t) => t.server === 'ctrm' && ctrmModule(t.tool) === '其他').map((t) => t.tool);
if (unassigned.length) console.warn('[ctrm] 未归类:', unassigned.join(', '));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const okCount = (srv) => data.tools.filter((t) => t.server === srv && t.status === 'OK').length;
const MOD_LABEL = {
  ctrm_agent_contract: 'CTRM 合同/主数据代理', agent_gateway_builtin: '网关内置工具',
  ctrm_payment_apply: 'CTRM 支付与账单', fresh_account: 'Fresh 资金账户',
  fresh_customer: 'Fresh 客户', fresh_customer_tag: 'Fresh 客户标签', fresh_finance: 'Fresh 财务流水',
  fresh_goods: 'Fresh 商品', newerp_areainfos: '新 ERP 区域', newerp_company: '新 ERP 公司',
  newerp_contract: '新 ERP 合同', newerp_template: '新 ERP 模板',
  '数据库直查（SQL）': '数据库直查（SQL，无网关模块标记）',
};

// ---------- Markdown ----------
const md = ['# 可用 MCP 工具清单（名称 + 描述）', '',
  '> 口径：`status = 可用`（实测通过）。「受限可用」与「不可用」不在本清单内，见 MCP-TOOL-AVAILABILITY.md。',
  '> ctrm-mcp 原始 MCP 未提供模块元数据，以下按业务域归类；erp-mcp 直接采用其工具描述中的 `[模块]` 标记。', ''];
for (const srv of ['ctrm', 'erp']) {
  md.push(`## ${srv === 'ctrm' ? 'ctrm-mcp' : 'erp-mcp'}（${okCount(srv)} 个）`, '');
  for (const [mod, list] of groups[srv]) {
    md.push(`### ${MOD_LABEL[mod] || mod}（${list.length}）`, '', '| 名称 | 描述 |', '|---|---|');
    for (const t of list) md.push(`| \`${t.tool}\` | ${esc(t.description).replace(/\|/g, '\\|')} |`);
    md.push('');
  }
}
fs.writeFileSync(path.join(DIR, 'AVAILABLE-TOOLS.md'), md.join('\n'), 'utf8');

// ---------- CSV ----------
const csv = ['mcp,模块,名称,描述'];
for (const srv of ['ctrm', 'erp']) {
  for (const [mod, list] of groups[srv]) {
    for (const t of list) {
      const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
      csv.push([srv, q(MOD_LABEL[mod] || mod), q(t.tool), q(t.description)].join(','));
    }
  }
}
fs.writeFileSync(path.join(DIR, 'AVAILABLE-TOOLS.csv'), csv.join('\n'), 'utf8');

// ---------- HTML ----------
const nav = ['ctrm', 'erp'].map((srv) => {
  const mods = [...groups[srv].keys()].map((mod, i) =>
    `<a href="#${srv}-${i}" class="mod">${esc(MOD_LABEL[mod] || mod)} <span>${groups[srv].get(mod).length}</span></a>`).join('');
  return `<div class="navgroup"><div class="navtitle">${srv === 'ctrm' ? 'ctrm-mcp' : 'erp-mcp'} <b>${okCount(srv)}</b></div>${mods}</div>`;
}).join('');

let sections = '';
for (const srv of ['ctrm', 'erp']) {
  sections += `<h1 class="srv">${srv === 'ctrm' ? 'ctrm-mcp' : 'erp-mcp'} <small>${okCount(srv)} 个可用工具</small></h1>`;
  [...groups[srv].keys()].forEach((mod, i) => {
    const list = groups[srv].get(mod);
    sections += `<h2 id="${srv}-${i}">${esc(MOD_LABEL[mod] || mod)} <small>${list.length}</small></h2>
<table><thead><tr><th style="width:32%">名称</th><th>描述</th></tr></thead><tbody>
${list.map((t) => `<tr><td><code>${esc(t.tool)}</code></td><td>${esc(t.description)}</td></tr>`).join('')}
</tbody></table>`;
  });
}

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>可用 MCP 工具清单</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--line:#e5e7eb;--txt:#1f2329;--dim:#6b7280;--accent:#2563eb}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.65 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1120px;margin:0 auto;padding:28px 28px 72px;display:grid;grid-template-columns:216px 1fr;gap:28px}
.side{position:sticky;top:20px;align-self:start;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;max-height:calc(100vh - 40px);overflow:auto}
.navgroup{margin-bottom:16px}.navtitle{font-weight:600;font-size:13px;color:var(--dim);padding:4px 6px}.navtitle b{color:var(--accent)}
a.mod{display:flex;justify-content:space-between;gap:6px;color:#374151;text-decoration:none;padding:5px 7px;border-radius:6px;font-size:12.5px}
a.mod:hover{background:#eef2ff;color:var(--accent)}a.mod span{color:var(--dim)}
h1{font-size:21px;margin:0 0 14px}h1.srv{margin-top:36px}h1.srv:first-child{margin-top:0}
h1 small,h2 small{font-size:12px;color:var(--dim);font-weight:400;margin-left:6px}
h2{font-size:16px;margin:26px 0 8px;padding-left:10px;border-left:3px solid var(--accent)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;font-size:13px}
th,td{padding:7px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{background:#f2f4f7;font-weight:600;color:#374151}tr:last-child td{border-bottom:none}
code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;background:#f3f4f6;padding:1px 5px;border-radius:4px}
.intro{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:8px;padding:10px 16px;font-size:13px;color:#374151}
@media(max-width:900px){.wrap{grid-template-columns:1fr}.side{position:static;max-height:none}}
</style></head><body><div class="wrap">
<div class="side">${nav}</div>
<div class="main">
<div class="intro">口径：仅列实测「可用」工具（${okCount('ctrm') + okCount('erp')} 个）；不含「受限可用」与「不可用」。ctrm 按业务域归类，erp 按工具自带模块标记。</div>
${sections}
</div></div></body></html>`;
fs.writeFileSync(path.join(DIR, 'AVAILABLE-TOOLS.html'), html, 'utf8');

for (const srv of ['ctrm', 'erp']) {
  console.log(srv, 'OK=', okCount(srv), '|', [...groups[srv]].map(([m, l]) => `${m}:${l.length}`).join('  '));
}
console.log('written AVAILABLE-TOOLS.{md,csv,html} →', DIR);
