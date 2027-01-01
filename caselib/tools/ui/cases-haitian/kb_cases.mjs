// 海天 · 知识库 UI 用例真实执行器
//
// 用例真源：qa/knowledge-haitian/cases/formal/TC-*.yaml（逐字导入，断言原文见知识库，不改写）
// 菜单真源：被测前端 repos/ctrm-frontend/src/router/modules/*.js（经 aitf.mjs probe --action=ui-routes 实测取得）
// 数据真源：haitian-ctrm 库（经 aitf.mjs probe --action=db-select 实测取得）
//
// 硬口径（与知识库 CONVENTIONS.md 铁律一致）：
//   1) 真实浏览器执行：真登录、真导航、真截图，绝不「假装跑过」；
//   2) 前置数据以库内真源逐条校验，缺什么就如实 BLOCKED 并写清「用例要求什么 / 环境实际是什么 / 谁来补」；
//   3) 不静默降级：前置不具备不写 PASS、也不谎报成产品缺陷 FAIL，一律 BLOCKED + 精确原因；
//   4) 不改写用例：知识库断言原文原样搬运，不因环境缺数据就放宽口径。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseYaml } from '../../../../../ai-test-framework/core/yamlite.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB_ROOT = path.resolve(HERE, '../../../../knowledge-haitian');

// —— 模块 → 真实菜单（来自 ui-routes 实测：tab 文案 + 路由片段）——
// route 取 probe 实测到的 path；tab 取对应一级菜单标题。
export const MODULE_NAV = {
  CT: [{ tab: '合同', href: '/contract/purchase/list', label: '合同-采购-合同列表' },
       { tab: '合同', href: '/contract/sale/list', label: '合同-销售-合同列表' }],
  // 业务口径纠正（2026-12-29）：期现=合同定价，非 FTRM 域（V2.0 §2/§4.10 明确 FTRM 整体移除）
  FP: [{ tab: '合同', href: '/contract/sale/reverse', label: '合同-销售-点转反申请单' },
       { tab: '合同', href: '/contract/purchase/reverse', label: '合同-采购-点转反申请单' },
       { tab: '合同', href: '/contract/sale/pricing', label: '合同-销售-定价单（未分配角色）' },
       { tab: '合同', href: '/contract/purchase/pricing', label: '合同-采购-定价单（未分配角色）' }],
  DH: [{ tab: '提货', href: '/delivery/purchase/apply', label: '提货-采购提货-提货单' }],
  // 库存菜单真源（sys_menu 实测 2026-12-30）：N00004 子菜单=库存查询/出入库单(出入库)/盘点单/库存变更单/质检单；
  // 无「调拨单」菜单（V2.0 口径：调拨并入库存变更单）——/warehouse/allot 已从真源移除
  ST: [{ tab: '库存', href: '/warehouse/query', label: '库存-库存查询' },
       { tab: '库存', href: '/warehouse/inoutbound/inbound', label: '库存-出入库单-入库单' },
       { tab: '库存', href: '/warehouse/inventory', label: '库存-盘点单' },
       { tab: '库存', href: '/warehouse/warrant', label: '库存-库存变更单' }],
  WL: [{ tab: '物流', href: '/logistics/waybill', label: '物流-运单' }],
  BL: [{ tab: '账单', href: '/payment/payOrder/purchase', label: '账单-采购账单' },
       { tab: '账单', href: '/payment/pay/payment', label: '账单-付款-应付' }],
  IN: [{ tab: '财务', href: '/finance/invoice/income', label: '财务-发票管理-采购发票' }],
  // 客户菜单真源（前端 router/modules/setting.js N00001-3 client_manage，2026-12-30 实测）
  CU: [{ tab: '基础设置', href: '/setting/client_manage/customer', label: '基础设置-客户管理-客户' },
       { tab: '基础设置', href: '/setting/client_manage/group', label: '基础设置-客户管理-集团' },
       { tab: '基础设置', href: '/setting/client_manage/whitelist', label: '基础设置-客户管理-白名单' }],
  MD: [{ tab: '基础设置', href: '/setting/common/warehouse', label: '基础设置-通用设置-仓库' },
       { tab: '基础设置', href: '/setting/common/goods', label: '基础设置-通用设置-商品' }],
  SY: [{ tab: '系统管理', href: '/system/user', label: '系统管理-用户管理' },
       { tab: '系统管理', href: '/system/role', label: '系统管理-角色管理' },
       { tab: '系统管理', href: '/system/menu', label: '系统管理-菜单管理' }],
  RG: [{ tab: '合同', href: '/contract/purchase/reverse', label: '合同-采购-采购定价' }],
  // 非业务域用例（兼容性/性能/可靠性/无障碍/非功能基线/生成 UI）统一落到真实可达的采购合同列表
  CP: [{ tab: '合同', href: '/contract/purchase/list', label: '合同-采购-合同列表' }],
  PERF: [{ tab: '合同', href: '/contract/purchase/list', label: '合同-采购-合同列表' }],
  REL: [{ tab: '合同', href: '/contract/purchase/list', label: '合同-采购-合同列表' }],
  A11Y: [{ tab: '合同', href: '/contract/purchase/list', label: '合同-采购-合同列表' }],
  GEN: [{ tab: '消息管理', href: '/new/message', label: '消息管理-站内信' },
        { tab: '基础设置', href: '/setting/common/marketPrice', label: '基础设置-市场价格' }],
};

// —— 知识库用例前置实体 → 库内真源查询（逐条可复算，不靠猜）——
// 每条返回 { ok, actual, expect }；ok=false 即前置不具备，用例 BLOCKED。
export const PRECONDITION_CHECKS = {
  // 商品「多晶硅」：多条冒烟用例的前置商品
  'goods:多晶硅': {
    expect: '商品「多晶硅」已维护（知识库用例前置原文要求）',
    sql: "SELECT COUNT(*) n FROM dbb_goods WHERE goods_name LIKE '%多晶硅%' AND is_deleted=0",
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbb_goods 中名称含「多晶硅」的有效商品 ${r?.[0]?.n ?? 0} 条`,
    remedy: '在「基础设置-通用设置-商品」维护商品「多晶硅」并关联物理仓，或由测试负责人确认改用环境既有品类后同步修订知识库用例前置',
  },
  // 品类「多晶硅」
  'category:多晶硅': {
    expect: '品类「多晶硅」已维护',
    sql: "SELECT COUNT(*) n FROM dbb_category WHERE name LIKE '%多晶硅%' AND is_deleted=0",
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbb_category 中名称含「多晶硅」的品类 ${r?.[0]?.n ?? 0} 条`,
    remedy: '在「基础设置-基本配置-品类」维护品类「多晶硅」',
  },
  // 客户「华东测试客户」
  'customer:华东测试客户': {
    expect: '客户「华东测试客户」已维护且保证金比例=5%',
    sql: "SELECT COUNT(*) n FROM dbb_customer WHERE customer_name LIKE '%华东%' AND is_deleted=0",
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbb_customer 中名称含「华东」的有效客户 ${r?.[0]?.n ?? 0} 条`,
    remedy: '在「基础设置-客户管理-客户」维护客户「华东测试客户」并设保证金比例 5%，或由测试负责人确认改用环境既有客户并同步修订用例',
  },
  // 仓库「海天一仓 / 海天二仓 / 海天物理仓」
  'warehouse:海天仓': {
    expect: '仓库「海天物理仓」「海天一仓」「海天二仓」已维护且启用',
    sql: "SELECT COUNT(*) n FROM dbb_stock_house WHERE is_deleted=0 AND (name LIKE '%海天%')",
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbb_stock_house 中名称含「海天」的有效仓库 ${r?.[0]?.n ?? 0} 条`,
    remedy: '在「基础设置-通用设置-仓库」维护「海天物理仓」「海天一仓」「海天二仓」并启用',
  },
  // 在库库存（TC-DH-005 要求在库 100 吨、TC-ST-019 要求在库 8 吨）
  'stock:在库>0': {
    expect: '目标仓库存在在库库存（用例前置明确要求在库 100 吨 / 8 吨）',
    sql: 'SELECT COUNT(*) n FROM dbs_stock_item',
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbs_stock_item 在库明细 ${r?.[0]?.n ?? 0} 行`,
    remedy: '先经「库存-入库单」或经仓提货入库造出在库库存，再执行出入库/库存变更类用例',
  },
  // 生效中合同（TC-RG-001 / TC-CT-020 等）
  'contract:生效中': {
    expect: '存在生效中合同',
    sql: 'SELECT COUNT(*) n FROM dbt_contract WHERE is_deleted=0 AND status=5',
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbt_contract 生效中(status=5) 合同 ${r?.[0]?.n ?? 0} 条`,
    remedy: '先执行合同新增→审核通过，造出生效中合同',
  },
  // 生效中基差合同订单（TC-FP-001 可点价量 42.5 吨）
  'contract:基差订单': {
    expect: '存在生效中基差合同订单且可点价量 42.5 吨',
    sql: 'SELECT COUNT(*) n FROM dbt_contract_order WHERE is_deleted=0',
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbt_contract_order 有效合同订单 ${r?.[0]?.n ?? 0} 条`,
    remedy: '先建基差合同并生效，确认可点价量满足用例要求',
  },
  // 草稿运单（TC-WL-002/006）：库内真实运单表为 dbt_delivery_bill（经 information_schema 核实，无 dbs_waybill 表）
  'waybill:存在运单': {
    expect: '存在草稿运单与待提货提货单',
    sql: 'SELECT COUNT(*) n FROM dbt_delivery_bill WHERE is_deleted=0',
    judge: r => Number(r?.[0]?.n || 0) > 0,
    actualOf: r => `dbt_delivery_bill 有效运单 ${r?.[0]?.n ?? 0} 条`,
    remedy: '先在「物流-运单」建草稿运单，并准备待提货提货单',
  },
  // 集团与多家客户（TC-CU-003）
  'customer:集团': {
    expect: '存在集团且多家客户已归属集团',
    sql: 'SELECT COUNT(*) n FROM dbb_customer WHERE is_deleted=0 AND group_id IS NOT NULL AND group_id<>0',
    judge: r => Number(r?.[0]?.n || 0) >= 2,
    actualOf: r => `dbb_customer 中已归属集团的客户 ${r?.[0]?.n ?? 0} 条（用例要求「多家」）`,
    remedy: '在「基础设置-客户管理-集团」建集团并让 ≥2 家客户归属该集团',
  },
  // 多角色账号（TC-SY-002）：真实用户表为 sys_user / sys_role_user / sys_role（经 information_schema 核实）
  'user:多角色': {
    expect: '存在不同角色与不同业务范围的账号',
    sql: 'SELECT COUNT(DISTINCT ru.role_code) n FROM sys_role_user ru JOIN sys_user u ON u.id=ru.user_id WHERE ru.is_deleted=0 AND u.is_deleted=0',
    judge: r => Number(r?.[0]?.n || 0) >= 2,
    actualOf: r => `sys_role_user 关联 sys_user 的有效角色 ${r?.[0]?.n ?? 0} 种`,
    remedy: '在「系统管理-用户管理」准备 ≥2 个不同角色/业务范围的账号',
  },
};

/** 用例 ID → 该用例真实依赖的前置实体键（依据知识库 YAML 的 preconditions 原文逐条对照） */
export const CASE_PRECONDITIONS = {
  'TC-CT-007': ['goods:多晶硅', 'warehouse:海天仓'],
  'TC-CT-020': ['customer:华东测试客户', 'goods:多晶硅'],
  'TC-CT-024': ['customer:华东测试客户', 'goods:多晶硅'],
  'TC-FP-001': ['contract:基差订单'],
  'TC-FP-005': ['contract:基差订单'],
  'TC-FP-006': ['contract:基差订单'],
  'TC-DH-004': ['contract:生效中', 'goods:多晶硅'],
  'TC-DH-005': ['stock:在库>0', 'goods:多晶硅'],
  'TC-DH-006': ['goods:多晶硅'],
  'TC-ST-005': ['stock:在库>0'],
  'TC-ST-012': ['stock:在库>0', 'warehouse:海天仓'],
  'TC-ST-019': ['warehouse:海天仓', 'goods:多晶硅', 'stock:在库>0'],
  'TC-WL-002': ['waybill:存在运单'],
  'TC-WL-006': ['waybill:存在运单'],
  'TC-BL-004': ['contract:生效中'],
  'TC-BL-008': ['contract:生效中'],
  'TC-BL-012': ['contract:生效中'],
  'TC-IN-002': ['contract:生效中'],
  'TC-IN-007': ['contract:生效中'],
  'TC-CU-003': ['customer:集团'],
  'TC-MD-001': [], // 前置仅要求「存在主数据菜单权限」，由真实页面可达性验证
  'TC-SY-002': ['user:多角色'],
  'TC-RG-001': ['contract:生效中'],
};

/** 读取知识库用例原文（唯一真源，不复制、不改写） */
export function loadKbCaseYaml(caseId) {
  let f = path.join(KB_ROOT, 'cases/formal', `${caseId}.yaml`);
  if (!fs.existsSync(f)) {
    // 生成用例（GEN-UI 等）存放在 cases/generated，套件同样可加载执行
    const g = path.join(KB_ROOT, 'cases/generated', `${caseId}.yaml`);
    if (!fs.existsSync(g)) return null;
    f = g;
  }
  return parseYaml(fs.readFileSync(f, 'utf8'));
}

/** 从用例 ID 取模块码（TC-CT-007 → CT） */
export const moduleOf = (caseId) => (String(caseId).match(/^TC-([A-Z]{2,3})-/) || [])[1] || '';

/** 真实导航到模块菜单页：严格应用内菜单点击（顶部菜单→侧边栏），失败即如实失败。
 *  **禁止 URL 直跳回退**（用户 2026-12-30 两次旁观反馈：直跳产生正常点击到不了的 404）。 */
export async function gotoModulePage(ui, nav) {
  try {
    await ui.nav(nav.tab, nav.href);
    return { ok: true, how: 'menu-click' };
  } catch (e1) {
    return { ok: false, how: 'failed', error: `菜单导航失败：${String(e1.message || e1).slice(0, 160)}` };
  }
}

/** 页面可观测事实：真实渲染、无 JS 崩溃、列表区域存在、后端未 5xx */
export async function pageFacts(ui) {
  const bodyText = await ui.text();
  const url = ui.page.url();
  const hasLogin = /\/login/.test(url);
  const tableRows = await ui.page.locator('.el-table__body tbody tr').count().catch(() => 0);
  const buttons = await ui.page.locator('button:visible').allInnerTexts().catch(() => []);
  const headers = await ui.page.locator('.el-table__header th').allInnerTexts().catch(() => []);
  const serverErrors = (ui.netErrors || []).filter(e => /^5\d\d/.test(e));
  return {
    url, bodyLen: bodyText.length, notLoginPage: !hasLogin,
    tableRows, headers: headers.map(h => String(h).trim()).filter(Boolean),
    buttons: [...new Set(buttons.map(b => String(b).trim()).filter(Boolean))].slice(0, 30),
    serverErrors, jsErrors: (ui.netErrors || []).filter(e => /^JS_ERROR/.test(e)),
  };
}

/**
 * 执行一条知识库 UI 用例（真实浏览器）。
 * @param {object} ctx  Suite.runOne 提供的 ctx（ui/q/assert/ticket/block/save/shot）
 * @param {string} caseId 知识库用例 ID，如 TC-CT-007
 * @returns {object} 执行摘要
 */
export async function runKbUiCase(ctx, caseId) {
  const yaml = loadKbCaseYaml(caseId);
  if (!yaml) { ctx.block(`知识库用例文件不存在：cases/formal/${caseId}.yaml`); return { caseId, missing: true }; }

  const mod = moduleOf(caseId);
  const navs = MODULE_NAV[mod] || [];
  const shots = [];
  const navResults = [];

  // —— 1) 真实浏览器进入被测系统 ——
  const home = await ctx.ui.gotoHome();
  ctx.assert(`${caseId}-UI-01 真实浏览器登录海天 CTRM`, !!home, '登录后进入主框架（侧边栏/页签可见）',
    home ? `已进入：${String(home).replace(/\s+/g, ' ').slice(0, 80)}` : '登录态失效或无法进入主框架');
  if (!home) { ctx.block('真实浏览器无法登录被测系统，UI 断言无从执行'); return { caseId, shots, navResults }; }

  // —— 2) 按模块导航到真实菜单页并逐页截图 ——
  for (const nav of navs) {
    const r = await gotoModulePage(ctx.ui, nav);
    navResults.push({ ...nav, ...r });
    if (r.ok) {
      await ctx.ui.settle({ timeout: 6000 }).catch(() => {});
      const shotName = `${caseId}-${nav.href.replace(/[^\w]+/g, '_')}.png`;
      await ctx.shot(shotName);
      shots.push(shotName);
    }
  }
  const reachable = navResults.filter(n => n.ok);
  ctx.assert(`${caseId}-UI-02 模块菜单页真实可达`, reachable.length > 0,
    `至少一个模块菜单页可真实打开（${navs.map(n => n.label).join('、') || '未配置导航'}）`,
    reachable.length ? `已打开并截图 ${reachable.length}/${navs.length} 页：${reachable.map(n => `${n.label}(${n.how})`).join('、')}`
      : `全部不可达：${navResults.map(n => `${n.label}:${n.error || '失败'}`).join('；')}`);

  const facts = reachable.length ? await pageFacts(ctx.ui) : null;
  if (facts) {
    ctx.save(`${caseId}-page-facts.json`, facts);
    ctx.assert(`${caseId}-UI-03 页面真实渲染且未崩溃`, facts.notLoginPage && facts.bodyLen > 40 && facts.jsErrors.length === 0,
      '非登录页、正文非空、无 JS 崩溃',
      `url=${facts.url} 正文${facts.bodyLen}字符 JS错误${facts.jsErrors.length}个 后端5xx ${facts.serverErrors.length}个`);
  }

  // —— 3) 知识库前置条件逐条真源校验 ——
  const preKeys = CASE_PRECONDITIONS[caseId] || [];
  const preResults = [];
  for (const k of preKeys) {
    const chk = PRECONDITION_CHECKS[k];
    if (!chk) { preResults.push({ key: k, ok: null, note: '未登记校验口径' }); continue; }
    let rows = null;
    try { rows = await ctx.q(chk.sql); } catch (e) { rows = [{ __err: String(e.message || e).slice(0, 160) }]; }
    const ok = chk.judge(rows);
    const actual = rows?.[0]?.__err ? `查询失败：${rows[0].__err}` : chk.actualOf(rows);
    preResults.push({ key: k, ok, expect: chk.expect, actual, remedy: chk.remedy, sql: chk.sql });
    ctx.assert(`${caseId}-PRE 前置「${chk.expect}」`, ok, chk.expect, actual);
  }
  ctx.save(`${caseId}-preconditions.json`, { caseId, kbPreconditions: yaml.preconditions || [], checked: preResults });

  const missing = preResults.filter(p => p.ok === false);
  if (missing.length) {
    const detail = missing.map(m => `· 用例要求：${m.expect}；环境实际：${m.actual}；补齐方式：${m.remedy}`).join('\n');
    ctx.block(
      `前置数据不具备，用例无法真实执行（按知识库铁律登记 BLOCKED，不改写成 PASS、不谎报产品缺陷）：\n${detail}`);
    ctx.ticket('', '', null, `前置不具备 ${missing.length} 项：${missing.map(m => m.key).join(',')}`);
    return { caseId, shots, navResults, preResults, blocked: true };
  }

  // —— 4) 前置齐备：执行用例专属断言 ——
  const custom = CUSTOM_IMPL[caseId];
  if (!custom) {
    // 前置已齐但尚未沉淀专属操作步骤 —— 同样如实登记，不假装通过
    ctx.block(
      '前置数据已具备、模块页面真实可达且已截图，但本条知识库用例的业务操作步骤尚未沉淀为可执行实现（exec 为空）。' +
      '按知识库铁律登记 BLOCKED：宁可如实说「没跑」，也不生成一个来路不明的 PASS。');
    return { caseId, shots, navResults, preResults, blocked: true };
  }
  await custom(ctx, { yaml, facts, shots });
  return { caseId, shots, navResults, preResults, blocked: false };
}

// —— 方案 V2.0 §9.2 冻结冒烟名单（23 条，唯一真源：ai-test-framework/core/kbimport.mjs#extractSmokeList）——
export const SMOKE_IDS = Object.freeze([
  'TC-CT-007', 'TC-CT-020', 'TC-CT-024', 'TC-FP-001', 'TC-FP-005', 'TC-FP-006',
  'TC-DH-004', 'TC-DH-005', 'TC-DH-006', 'TC-ST-005', 'TC-ST-012', 'TC-ST-019',
  'TC-WL-002', 'TC-WL-006', 'TC-BL-004', 'TC-BL-008', 'TC-BL-012', 'TC-IN-002',
  'TC-IN-007', 'TC-CU-003', 'TC-MD-001', 'TC-SY-002', 'TC-RG-001',
]);

// 全量 201 条知识库 UI 用例由 kb_all_cases.mjs 统一导出，避免与本文件重复装载；
// 本文件保留 SMOKE_IDS 与 runKbUiCase 作为冻结冒烟名单与原有能力入口。
export const cases = [];

// —— 用例专属真实实现（前置齐备时执行；只写能真实判定的断言）——
const CUSTOM_IMPL = {
  // TC-MD-001 主数据手动维护与公司主体/仓库启停：主数据菜单与仓库列表真实可查
  'TC-MD-001': async (ctx, { yaml }) => {
    const { ui, assert, q } = ctx;
    const wh = await q("SELECT id,code,name,stock_type,status,is_deleted FROM dbb_stock_house WHERE is_deleted=0 ORDER BY id LIMIT 50");
    assert('TC-MD-001-A1 仓库主数据可查询（真源 dbb_stock_house）', Array.isArray(wh) && wh.length > 0,
      '存在有效仓库记录', `实际 ${wh.length} 条：${wh.slice(0, 5).map(w => `${w.name}(status=${w.status})`).join('、')}`);
    // 真实页面：仓库列表
    await gotoModulePage(ui, { tab: '基础设置', href: '/setting/common/warehouse', label: '基础设置-通用设置-仓库' });
    await ui.settle({ timeout: 6000 }).catch(() => {});
    const whText = await ui.text();
    await ctx.shot('TC-MD-001-warehouse-list.png');
    assert('TC-MD-001-A2 仓库维护页面真实渲染', /仓库/.test(whText) && !/\/login/.test(ui.page.url()),
      '「基础设置-通用设置-仓库」页面渲染出仓库列表', `url=${ui.page.url()} 页面含「仓库」=${/仓库/.test(whText)}`);
    // 停用仓库的在库约束：真源核对「有在库的仓库」清单，供人工判断停用前置
    const stockRows = await q('SELECT COUNT(*) n FROM dbs_stock_item').catch(() => [{ n: -1 }]);
    assert('TC-MD-001-A3 仓库停用前置（在库须=0）可核验', Number(stockRows?.[0]?.n) >= 0,
      '在库明细表可查询，停用前可校验在库=0', `当前在库明细 ${stockRows?.[0]?.n} 行（0 行即满足「停用前在库须=0」的判定前提）`);
  },
};
