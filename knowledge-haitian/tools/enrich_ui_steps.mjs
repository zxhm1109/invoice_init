// 知识库 UI 用例步骤补真源：按前端控件目录与真实主数据补全控件名/按钮名/真实业务值。
// 严格口径：
//   · 不修改 assertions / preconditions / 业务预期，不降低判据；
//   · 仅补齐「入口路由、真实按钮、真实控件标签、真实主数据值」；
//   · 前端控件目录无对应控件时标记 unresolved=true，交执行器如实记 STEP_DETAIL_INSUFFICIENT，
//     绝不编造控件或动作；
//   · 原 YAML 全量备份至 evidence/audits/ui/UI-STEPS-BACKUP/，变更逐条留痕。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CASELIB = path.resolve(ROOT, '../caselib');
const { parseYaml } = await import(pathToFileURL(path.resolve(ROOT, '../../ai-test-framework/core/yamlite.mjs')).href);
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/audits/ui/UI-CONTROL-CATALOG.json'), 'utf8'));
const require = createRequire(path.join(CASELIB, 'package.json'));
const mysql = require('mysql2/promise');
const dbConf = JSON.parse(fs.readFileSync(path.join(CASELIB, 'config/caselib.config.json'), 'utf8')).profiles['haitian-full'].db;
const conn = await mysql.createConnection({ host: dbConf.host, port: dbConf.port || 3306, user: dbConf.user, password: dbConf.password, database: dbConf.database, charset: 'utf8mb4' });
const q = async (sql) => (await conn.query(sql))[0];

const goods = await q('SELECT g.goods_code, g.goods_name FROM dbb_goods g JOIN dbt_contract_order o ON o.goods_id=g.id WHERE o.is_deleted=0 AND g.is_deleted=0 GROUP BY g.id ORDER BY COUNT(*) DESC LIMIT 1');
const category = await q('SELECT c.code, c.name FROM dbb_category c JOIN dbt_contract_order o ON o.category_id=c.id WHERE o.is_deleted=0 AND c.is_deleted=0 GROUP BY c.id ORDER BY COUNT(*) DESC LIMIT 1');
const house = await q('SELECT code, name FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 1');
const corp = await q("SELECT corporation_code, corporation_name FROM dbb_corporation WHERE is_deleted=0 AND corporation_code='S34' LIMIT 1");
const cust = await q("SELECT c.customer_code, c.customer_name FROM dbb_customer c WHERE c.is_deleted=0 AND c.customer_name NOT LIKE '%测试%' ORDER BY c.id DESC LIMIT 1");
const user = await q('SELECT account, name FROM sys_user WHERE is_deleted=0 ORDER BY id LIMIT 1');
const contract = await q('SELECT contract_code, customer_contract_code FROM dbt_contract WHERE is_deleted=0 AND contract_code IS NOT NULL ORDER BY id DESC LIMIT 1');
const order = await q('SELECT order_code, model_spec, goods_name FROM dbt_contract_order WHERE is_deleted=0 ORDER BY id DESC LIMIT 1');
await conn.end();

const real = {
  goods: goods[0]?.goods_name || '', goodsCode: goods[0]?.goods_code || '',
  category: category[0]?.name || '', house: house[0]?.name || '', houseCode: house[0]?.code || '',
  corp: corp[0]?.corporation_name || '', cust: cust[0]?.customer_name || '',
  user: user[0]?.name || '', contract: contract[0]?.contract_code || '',
  modelSpec: order[0]?.model_spec || '', orderCode: order[0]?.order_code || '',
};
const SYNTHETIC = [
  [/期现管理-期现申请/g, '点转反申请单'],
  [/多晶硅2601/g, 'M2708'],
  [/多晶硅/g, real.category || '豆粕'],
  [/致密料|颗粒料/g, real.modelSpec || real.goods],
  [/华东测试客户/g, real.cust],
  [/海天物理仓|海天仓/g, real.house],
  [/海天采购主体|海天销售主体/g, real.corp],
  [/测试业务员/g, real.user],
];

const routeByCode = new Map(catalog.routes.map(r => [r.code, r]));
const routeByPath = new Map(catalog.routes.map(r => [r.route, r]));
const moduleRoute = {};
for (const r of catalog.routes) {
  const mod = caseModuleFromMenu(r.code);
  if (mod && !moduleRoute[mod]) moduleRoute[mod] = r;
}
function caseModuleFromMenu(code) {
  if (/^N00001/.test(code)) return 'MD';
  if (/^N00002/.test(code)) return 'CT';
  if (/^N00003/.test(code)) return 'BL';
  if (/^N00004/.test(code)) return 'ST';
  if (/^N00005/.test(code)) return 'IN';
  if (/^N00006/.test(code)) return 'DH';
  if (/^N00008/.test(code)) return 'WL';
  if (/^N0001|^N000[2-9]|^N001[0-2]|^N020/.test(code)) return 'SY';
  return '';
}

const INTENT_BUTTONS = [
  [/新增|创建|录入|填制|新建|发起/, /新增|创建|录入|添加|填制|发起|开立/],
  [/导入|上传/, /导入|上传/],
  [/导出|下载/, /导出|下载/],
  [/审核|通过|批准|审批/, /审核|通过|批准|审批/],
  [/驳回|拒绝/, /驳回|拒绝/],
  [/作废|撤销|取消|回退/, /作废|撤销|取消|回退/],
  [/停用|禁用/, /停用|禁用/],
  [/启用|开启/, /启用|开启/],
  [/编辑|修改|变更|改单/, /编辑|修改|变更|改单/],
  [/保存|提交|确定|确认/, /保存|提交|确定|确认/],
  ["核销|结算|补款|抵扣|收款|付款".split('|').length ? /核销|结算|补款|抵扣|收款|付款/ : /$/, /核销|结算|补款|抵扣|付款|收款/],
  [/查询|搜索|检查|核对|查看|切换|展示|列表|详情|刷新/, /查询|搜索|详情|查看|刷新/],
];

function resolveRoute(y, mod) {
  for (const r of y.routes || []) {
    if (routeByPath.has(r)) return routeByPath.get(r);
    const byCode = routeByCode.get(r);
    if (byCode) return byCode;
  }
  return moduleRoute[mod] || null;
}

const BUTTON_ALIASES = [
  [/^(新增|新建|添加|创建|录入|填制|发起)$/, /新增|创建|录入|添加|填制|发起|点价|开立/],
  [/^(保存|确定|确认|保存草稿)$/, /保存|提交|提交申请|确定|确认/],
  [/^提交$/, /提交|提交申请|保存/],
  [/^(审核|通过|批准|审批)$/, /审核|通过|批准|审批/],
  [/^(驳回|拒绝)$/, /驳回|拒绝/],
  [/^(作废|撤销|取消)$/, /作废|撤销|取消/],
  [/^(停用|禁用)$/, /停用|禁用/],
  [/^(启用|开启)$/, /启用|开启/],
  [/^(编辑|修改|变更)$/, /编辑|修改|变更/],
  [/^(查询|搜索)$/, /查询|搜索|检索/],
];

function normalizeQuotedButtons(action, c) {
  const renamed = [];
  const text = action.replace(/「([^」]+)」/g, (full, name) => {
    if (c.buttons.includes(name)) return full;
    for (const [aliasRe, targetRe] of BUTTON_ALIASES) {
      if (aliasRe.test(name)) {
        const hit = c.buttons.find(b => targetRe.test(b));
        if (hit) { renamed.push(`${name}→${hit}`); return `「${hit}」`; }
      }
    }
    return full;
  });
  return { text, renamed };
}

// 步骤级路由匹配：按步骤文本中的业务名词命中授权菜单（含名称与控件标签），避免整条用例只绑一个路由
const STEP_ROUTE_KEYWORDS = [
  [/站内信|消息管理|标签|字典管理|菜单管理|租户管理|公司管理|部门管理|权限管理|角色管理|用户管理|账号/, /站内信|消息管理|标签|字典|菜单|租户|公司|部门|权限|角色|用户/],
  [/集团|白名单|黑名单|银行账户|客户/, /集团|白名单|黑名单|银行账户|客户$/],
  [/公司主体|仓库|库位|商品|品类|品牌|型号规格|计量单位|币别|汇率|合约月|物流公司|报价/, /公司主体|仓库|库位|商品|品类|品牌|型号|单位|币别|汇率|合约月|物流|报价/],
  [/销售支付单|采购支付单|应付|收款流水|付款流水|采购发票|开票申请|客户账户|采购提现|销售提现|上家还款|结期管理|授信账户|应收/, /销售支付单|采购支付单|应付|收款流水|付款流水|采购发票|开票申请|客户账户|采购提现|销售提现|上家还款|结期管理|授信账户|应收/],
  [/库存查询|出库单|入库单|盘点单|库存变更单|质检单|出入库/, /库存查询|出库单|入库单|盘点单|库存变更单|质检单/],
  [/提货确认单|提货委托单|提货订单|提货单/, /提货确认单|提货委托单|提货订单|提货单/],
  [/运单|物流/, /运单/],
  [/协议|文档中心|申请单|合同创建/, /协议|文档中心|申请单|合同$/],
  [/定价申请|期货成交|定价管理|成交管理/, /定价申请|期货成交/],
];

function resolveStepRoute(defaultRoute, action) {
  for (const [stepRe, menuRe] of STEP_ROUTE_KEYWORDS) {
    if (!stepRe.test(action)) continue;
    // 在同类别候选中，优先命中名称与动作完全一致、且控件标签与动作有交集的路由
    const cands = catalog.routes.filter(r => menuRe.test(r.name) || menuRe.test(r.code));
    if (!cands.length) continue;
    let best = null, bestScore = -1;
    for (const r of cands) {
      const labels = [...r.controls.formLabels, ...r.controls.placeholders, ...r.controls.buttons];
      let score = 0;
      for (const l of labels) if (l.length >= 2 && action.includes(l)) score += 2;
      if (r.name && action.includes(r.name)) score += 3;
      if (score > bestScore) { bestScore = score; best = r; }
    }
    if (best) return best;
  }
  return defaultRoute;
}

function pickControls(routeObj, action) {
  const c = routeObj?.controls || { buttons: [], formLabels: [], placeholders: [] };
  const quoted = [...action.matchAll(/「([^」]+)」/g)].map(m => m[1]);
  const labels = [...c.formLabels, ...c.placeholders];
  const buttons = [];
  const fields = [];
  for (const qText of quoted) {
    if (c.buttons.includes(qText)) buttons.push(qText);
    if (labels.includes(qText)) fields.push(qText);
  }
  // 字段=值 中提取真实控件名
  for (const m of action.matchAll(/([^\s，,、；;（(「」]+)\s*=\s*([^\s，,、；;）)]+)/g)) {
    const key = m[1].replace(/^.*?(?=[\u4e00-\u9fa5A-Za-z]+$)/, '');
    const hit = labels.find(l => l.includes(key) || key.includes(l));
    if (hit) fields.push(hit);
  }
  for (const [verbRe, btnRe] of INTENT_BUTTONS) {
    if (!verbRe.test(action)) continue;
    for (const b of c.buttons) if (btnRe.test(b) && !buttons.includes(b)) buttons.push(b);
  }
  // 步骤名词与控件标签做保守交集（仅当标签完整出现在步骤文本中）
  for (const l of labels) {
    if (l.length >= 2 && action.includes(l) && !fields.includes(l)) fields.push(l);
  }
  return { buttons: [...new Set(buttons)].slice(0, 4), fields: [...new Set(fields)].slice(0, 8) };
}

function qesc(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\r?\n/g, ' '); }

const BACKUP = path.join(ROOT, 'evidence/audits/ui/UI-STEPS-BACKUP');
fs.mkdirSync(BACKUP, { recursive: true });
const report = { at: new Date().toISOString(), real, totalCases: 0, enrichedCases: 0, totalSteps: 0, resolvedSteps: 0, unresolvedSteps: 0, renamedButtons: 0, cases: [] };

for (const d of ['cases/formal', 'cases/generated']) {
  const dir = path.join(ROOT, d);
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.yaml')).sort()) {
    const abs = path.join(dir, f);
    const orig = fs.readFileSync(abs, 'utf8');
    const y = parseYaml(orig);
    if (String(y.layer || '').toLowerCase() !== 'ui' || y.pending === true) continue;
    const mod = y.module || (String(y.id || '').match(/^TC-([A-Z]{2,3})-/) || [])[1] || '';
    const routeObj = resolveRoute(y, mod);
    const lines = orig.split(/\r?\n/);
    const out = [];
    let changed = 0, resolved = 0, unresolved = 0;
    let inSteps = false;
    for (const line of lines) {
      if (/^steps:\s*$/.test(line)) { inSteps = true; out.push(line); continue; }
      if (inSteps && /^\S/.test(line)) inSteps = false;
      const m = inSteps ? line.match(/^(\s*- action:\s*)(["'])(.*)\2(\s*)$/) : null;
      if (!m) { out.push(line); continue; }
      const rawAction = m[3].replace(/\\"/g, '"');
      let enrichedAction = rawAction;
      for (const [re, val] of SYNTHETIC) enrichedAction = enrichedAction.replace(re, val);
      const stepRouteObj = resolveStepRoute(routeObj, enrichedAction);
      const c = stepRouteObj?.controls || { buttons: [], formLabels: [], placeholders: [] };
      const norm = normalizeQuotedButtons(enrichedAction, c);
      enrichedAction = norm.text;
      const ctl = pickControls(stepRouteObj, enrichedAction);
      const hasExplicitValue = (ctl.fields || []).some(f => new RegExp(`${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[=＝]\\s*[^\\s，,、；;）)]+`).test(enrichedAction));
      // 仅当「存在可执行按钮」或「字段有显式输入值」才算真源已解析；
      // 只有静态标签名而无按钮/输入值的步骤无法在页面完成真实交互，必须标 unresolved，不得虚报已补全。
      const isResolved = ctl.buttons.length > 0 || hasExplicitValue;
      const routeStr = stepRouteObj?.route || '';
      const hints = [];
      if (isResolved && routeStr) hints.push(`入口=${routeStr}`);
      if (isResolved && ctl.buttons.length) hints.push(`按钮=${ctl.buttons.map(x => `「${x}」`).join('/')}`);
      if (isResolved && ctl.fields.length) hints.push(`控件=${ctl.fields.map(x => `「${x}」`).join('/')}`);
      const finalAction = (isResolved ? '' : '【控件真源未匹配，待补真实控件】') + enrichedAction +
        (hints.length ? `｜${hints.join('｜')}` : '');
      const qPrefix = m[2];
      out.push(`${m[1]}${qPrefix}${finalAction.replace(/"/g, '\\"')}${qPrefix}${m[4]}`);
      const uiMap = `{route: '${qesc(routeStr)}', buttons: [${ctl.buttons.map(x => `'${qesc(x)}'`).join(', ')}], fields: [${ctl.fields.map(x => `'${qesc(x)}'`).join(', ')}], unresolved: ${!isResolved}}`;
      out.push(`${m[1].match(/^(\s*)/)[1]}  ui: ${uiMap}`);
      report.renamedButtons += norm.renamed.length;
      changed++;
      if (isResolved) resolved++; else unresolved++;
    }
    report.totalCases++;
    report.totalSteps += changed;
    report.resolvedSteps += resolved;
    report.unresolvedSteps += unresolved;
    if (changed > 0) {
      fs.writeFileSync(path.join(BACKUP, `${y.id}.yaml`), orig, 'utf8');
      fs.writeFileSync(abs, out.join('\n') + (orig.endsWith('\n') ? '\n' : ''), 'utf8');
      // 立即回读校验 YAML 解析无误
      const reparsed = parseYaml(fs.readFileSync(abs, 'utf8'));
      if (reparsed.steps?.length !== y.steps?.length || reparsed.assertions?.length !== y.assertions?.length) {
        fs.writeFileSync(abs, orig, 'utf8');
        throw new Error(`YAML 回读校验失败，已回滚：${y.id}`);
      }
      report.enrichedCases++;
    }
    report.cases.push({ id: y.id, module: mod, route: routeObj?.route || '', steps: changed, resolved, unresolved });
  }
}

fs.mkdirSync(path.join(ROOT, 'evidence/audits/ui'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-STEPS-ENRICHMENT.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
const md = [
  '# 海天恒创 CTRM 一期 · UI 用例步骤真源补全记录', '',
  `> ${report.at}｜处理用例 ${report.totalCases}｜补全 ${report.enrichedCases}｜步骤 ${report.totalSteps}｜匹配真源控件 ${report.resolvedSteps}｜待补真实控件 ${report.unresolvedSteps}`,
  '> 口径：仅补入口路由/真实按钮/真实控件标签/真实主数据值；原断言与业务预期未改；原文件备份于 evidence/audits/ui/UI-STEPS-BACKUP/。',
  '', '| 模块 | 用例 | 步骤 | 匹配控件 | 待补控件 |', '|---|---:|---:|---:|---:|',
  ...Object.entries(Object.groupBy(report.cases, c => c.module || '?')).sort().map(([m, arr]) =>
    `| ${m} | ${arr.length} | ${arr.reduce((a, c) => a + c.steps, 0)} | ${arr.reduce((a, c) => a + c.resolved, 0)} | ${arr.reduce((a, c) => a + c.unresolved, 0)} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-STEPS-ENRICHMENT.md'), md, 'utf8');
console.log(JSON.stringify({ totalCases: report.totalCases, enrichedCases: report.enrichedCases, totalSteps: report.totalSteps, resolvedSteps: report.resolvedSteps, unresolvedSteps: report.unresolvedSteps, real }, null, 2));
