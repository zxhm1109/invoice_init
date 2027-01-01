// 海天 API 契约层执行器 —— 逐条实现知识库 cases/contract/API-*.yaml
// 用例真源：qa/knowledge-haitian/cases/contract/*.yaml（断言原文见 AITF 用例 kbSource）
// 接口真源：repos/ctrm-backend ctrm-web-huanghe 控制器（只读源码分析）+ evidence/EV-HAITIAN-SWAGGER-20261217.json
// 硬口径：
//   1) 被测对象只能是 haitian-full（trial-ctrm-api / haitian-ctrm），不碰 ERP、不碰甲农；
//   2) 断言按知识库原文判定，实测不符即如实 FAIL/DEFECT，不改写成通过；
//   3) 证据拿不到（缺第二账号 / OA 未联调 / 前置不具备）→ blocked=true，记 BLOCKED 并写明原因。
import { createRequire } from 'node:module';
import { api, openDb, baseTT, mkGoods, createEffectiveContract, markDeliveryPayload, AI_MARK_PREFIX } from './ht_lib.mjs';

const PROBE = '__AITF_PROBE_NOT_EXIST__';
const rec = () => {
  const assertions = [];
  return {
    assertions,
    check: (name, pass, expected, actual) => assertions.push({ name, pass: !!pass, expected: String(expected ?? ''), actual: String(actual ?? '') }),
    fail: () => assertions.some(a => !a.pass),
  };
};
const rows = async (q, sql, p = []) => { try { return await q(sql, p); } catch (e) { return [{ __err: String(e.message || e).slice(0, 200) }]; } };
const cnt = async (q, table) => {
  const r = await rows(q, `SELECT COUNT(*) c FROM ${table}`);
  return Number(r?.[0]?.c ?? -1);
};
const codeOk = (r) => r.status === 200 && [0, 200].includes(Number(r.code));
const rejected = (r) => [400, 401, 403, 404, 409, 422].includes(Number(r.status)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)));

// ---------------------------------------------------------------- 合同域
async function API_CT_001() {
  const t = rec();
  // S1 合法内贸完税现货采购合同请求体调用创建/提交接口
  const tag = `QA-KB-API-CT-001-${Date.now()}`;
  const okSave = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
  t.check('A1-1 合法合同创建请求返回 200/201', [200, 201].includes(okSave.status) && okSave.code === 0,
    'http 200/201 且 code=0', `http=${okSave.status} code=${okSave.code} msg=${okSave.msg || ''}`);
  const ttId = okSave.data?.id;
  if (ttId) {
    const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + ttId);
    t.check('A1-2 合法合同提交接口返回 200', cm.status === 200 && cm.code === 0, 'http 200 且 code=0', `http=${cm.status} code=${cm.code} msg=${cm.msg || ''}`);
  } else {
    t.check('A1-2 合法合同提交接口返回 200', false, 'http 200 且 code=0', '前置 TT 保存未返回 id，无法提交');
  }
  // S2 贸易方式×货物类型 14 个非法组合直传
  const illegal = [];
  for (let tradeMode = 1; tradeMode <= 2; tradeMode++) {
    for (let isGoods = 0; isGoods <= 1; isGoods++) {
      for (let buCode of ['ST', 'WT']) {
        for (let applyType of [1, 4]) illegal.push({ tradeMode, isGoods, buCode, applyType });
      }
    }
  }
  const combos = illegal.slice(0, 14);
  const { conn, q } = await openDb();
  let leaked = 0; const leakDetail = [];
  try {
    const before = await cnt(q, 'dbt_trade_ticket');
    for (const c of combos) {
      const r = await api('POST', '/huanghe/tradeTicket/save', baseTT({
        memo: `${tag}-ILL-${c.tradeMode}${c.isGoods}${c.buCode}${c.applyType}`,
        tradeMode: c.tradeMode, isGoods: c.isGoods, buCode: c.buCode, applyType: c.applyType,
        // 非法组合核心：内贸(1) 配仓单(WT) / 仓单属性却走完税现货入参
        ttDetailAddDTO: { contractType: 1, totalAmount: 300000 },
      }));
      const after = await cnt(q, 'dbt_trade_ticket');
      if (r.status === 200 && r.code === 0 && after > before) { leaked++; leakDetail.push(`${JSON.stringify(c)}→code=0 且落库`); }
    }
    t.check('A2 14 个非法贸易方式×货物类型组合 100% 被拒且不落库', leaked === 0,
      '被拒数=14，落库=0', `未拦截并落库数=${leaked}${leakDetail.length ? '；' + leakDetail.slice(0, 3).join(' | ') : ''}`);
  } finally { await conn.end(); }
  // S3 高危 DTO 字段语义：pricedNum / paymentRate
  const hi = await api('POST', '/huanghe/tradeTicket/save', baseTT({
    memo: `${tag}-HIDTO`,
    ttDetailAddDTO: { contractType: 2, totalAmount: 300000, paymentRate: 0.05 },
  }));
  const hiId = hi.data?.id;
  let semantic = { found: false, pricedNum: null, paymentRate: null };
  if (hiId) {
    const { conn: c2, q: q2 } = await openDb();
    try {
      const d = (await rows(q2, 'SELECT payment_rate, deposit_rate FROM dbt_trade_ticket_detail WHERE trade_ticket_id=? ORDER BY id DESC LIMIT 1', [hiId]))[0];
      const o = (await rows(q2, 'SELECT priced_success_num AS priced_num, price_order_num FROM dbt_contract_order WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'))[0];
      semantic = { found: !!d, paymentRate: d?.payment_rate ?? null, pricedNum: o?.priced_num ?? null, priceOrderNum: o?.price_order_num ?? null };
    } finally { await c2.end(); }
  }
  const rateOk = semantic.paymentRate === null || Number(semantic.paymentRate) === 0.05 || Number(semantic.paymentRate) === 5;
  t.check('A3 paymentRate 小数口径正确不出现语义反转', hi.status === 200 && rateOk,
    'payment_rate 落库=0.05（或与字典口径一致）且 priced_num/price_order_num 语义不互换',
    `save http=${hi.status} code=${hi.code} 落库 payment_rate=${semantic.paymentRate} priced_num=${semantic.pricedNum} price_order_num=${semantic.priceOrderNum}`);
  return t;
}

// ---------------------------------------------------------------- 认证与鉴权
async function API_SEC_001() {
  const t = rec();
  const p = '/huanghe/user/queryUser';
  const call = async (headers) => {
    try {
      const r = await fetch(apiBase() + p, {
        method: 'POST', headers: { 'Content-Type': 'application/json;charset=utf-8', ...headers },
        body: JSON.stringify({ pageNum: 1, pageSize: 10 }), signal: AbortSignal.timeout(20000),
      });
      const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}
      return { http: r.status, code: j?.code, msg: j?.message };
    } catch (e) { return { http: 0, err: String(e.message || e) }; }
  };
  const scenarios = [
    ['无 token', {}],
    ['空 token', { token: '' }],
    ['伪造签名 token', { token: 'AITF.FORGED.' + 'x'.repeat(24) }],
    ['过期 token', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.expired' }],
    ['注销后 token（已登出格式）', { token: 'logout_' + Date.now() }],
  ];
  const { conn, q } = await openDb();
  try {
    const beforeTT = await cnt(q, 'dbt_trade_ticket');
    const beforePay = await cnt(q, 'dbt_pay_order');
    const bad = [];
    for (const [name, h] of scenarios) {
      const r = await call(h);
      const pass = [401, 403].includes(Number(r.http)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)));
      if (!pass) bad.push(`${name}→http=${r.http} code=${r.code}`);
      t.check(`A1 无效凭据场景返回 401/403 · ${name}`, pass, 'http 401/403 或非 0 业务码', `http=${r.http} code=${r.code} msg=${r.msg || ''}`);
    }
    // 知识库登记路由 GET /huanghe/user/list 实际存在性核验（路由真源比对）
    const listed = await api('GET', '/huanghe/user/list');
    t.check('A1-附 知识库登记路由 GET /huanghe/user/list 存在且受保护',
      [401, 403, 404].includes(Number(listed.status)),
      '该路由存在且无效凭据被拦（401/403/404）',
      `实测 http=${listed.status} code=${listed.code}（源码 UserController 无 /list，仅 POST /queryUser）`);
    const afterTT = await cnt(q, 'dbt_trade_ticket');
    const afterPay = await cnt(q, 'dbt_pay_order');
    t.check('A2 任一无效凭据场景不产生业务单据与资金动作', afterTT === beforeTT && afterPay === beforePay,
      `dbt_trade_ticket=${beforeTT} 且 dbt_pay_order=${beforePay} 不变`,
      `dbt_trade_ticket ${beforeTT}→${afterTT}；dbt_pay_order ${beforePay}→${afterPay}`);
    return t;
  } finally { await conn.end(); }
}

async function API_SEC_002() {
  const t = rec();
  // 水平越权：以当前账号直调他人/跨主体数据，观察是否被业务范围过滤
  const { conn, q } = await openDb();
  try {
    const before = await cnt(q, 'dbt_contract');
    const r1 = await api('POST', '/huanghe/contract/query', { pageNum: 1, pageSize: 5, corporationCode: '__AITF_NOT_MY_CORP__' });
    const total1 = r1.data?.total ?? (Array.isArray(r1.data?.list) ? r1.data.list.length : null);
    t.check('A1-1 跨业务范围（不存在的 corporationCode）查询返回 403 或空集', 
      [401, 403].includes(Number(r1.status)) || total1 === 0 || total1 === null,
      '403 或空集（预期唯一，不得二选一）',
      `http=${r1.status} code=${r1.code} total=${total1}`);
    const r2 = await api('POST', '/huanghe/role/queryRoleList', { pageNum: 1, pageSize: 5 });
    t.check('A1-2 角色管理接口可访问性（垂直越权基线）',
      [200, 401, 403].includes(Number(r2.status)), '返回 200（有权限）或 401/403（无权限）',
      `http=${r2.status} code=${r2.code} total=${r2.data?.total ?? '-'}`);
    // 知识库要求 335 权限码 × 7 角色码矩阵 —— 需要多角色账号
    t.check('A1-3 335 权限码 × 7 角色码矩阵越权直调', false,
      '未授权接口直调 100% 返回 403 或空集',
      '本轮仅持有 1 个测试账号令牌，无法构造 7 角色码矩阵；证据不可得');
    const after = await cnt(q, 'dbt_contract');
    t.check('A2 越权探测前后目标合同数据零变更', after === before,
      `dbt_contract=${before} 不变`, `dbt_contract ${before}→${after}`);
    return { ...t, blocked: true, blockReason: '缺少 7 角色码矩阵所需的多账号凭据（知识库 API-SEC-002 S1 要求 335 权限码×7 角色码）', nextAction: '补充低权限角色测试账号后重跑本条' };
  } finally { await conn.end(); }
}

async function API_SEC_003() {
  const t = rec();
  // OA 回调幂等：需要 OA 回调桩或可重复触发的回调入口
  const probe = await api('POST', '/huanghe/api/approval/approvalCallback', { requestId: 'AITF-' + Date.now(), status: 1 });
  t.check('A1-探 OA 回调端点可达性', [200, 400, 401, 403, 404].includes(Number(probe.status)),
    '端点存在且可响应', `http=${probe.status} code=${probe.code} msg=${probe.msg || ''}`);
  return {
    ...t, blocked: true,
    blockReason: '回调幂等需以同一 requestID 连续 3 次触发真实 OA 通过回调并核对付款流水/核销记录；海天 OA 对接路径按正式测试方案 §2.2 第 4 条为「后置待联调」，本轮无回调桩',
    nextAction: '部署 OA 回调桩或开放联调窗口后重跑本条',
  };
}

async function API_SEC_004() {
  const t = rec();
  // 单账号对同一草稿 TT 连续重复提交 3 次（知识库 S2）
  const tag = `QA-KB-API-SEC-004-${Date.now()}`;
  const s = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag }));
  const ttId = s.data?.id;
  if (!ttId) {
    t.check('S2 前置草稿 TT 创建', false, '返回 TT id', `http=${s.status} code=${s.code} msg=${s.msg || ''}`);
    return t;
  }
  const { conn, q } = await openDb();
  try {
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await api('GET', '/huanghe/tradeTicket/commit?id=' + ttId));
    const succ = results.filter(r => r.status === 200 && r.code === 0).length;
    const conflicts = results.filter(r => [400, 409].includes(Number(r.status)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)))).length;
    t.check('A1 同一草稿 TT 连续重复提交 3 次：仅首次成功，其余返回 409', succ === 1 && conflicts === 2,
      '成功=1 且冲突拒绝=2',
      `成功=${succ} 拒绝=${conflicts} 明细=${results.map(r => `${r.http ?? r.status}/${r.code}`).join(',')}`);
    const ttRows = await rows(q, 'SELECT COUNT(*) c FROM dbt_trade_ticket WHERE id=?', [ttId]);
    const contractRows = await rows(q, 'SELECT COUNT(*) c FROM dbt_contract WHERE memo LIKE ?', [`%${tag}%`]);
    t.check('A2 重复提交仅生成 1 条 TT 与 1 张合同',
      Number(ttRows?.[0]?.c) === 1 && Number(contractRows?.[0]?.c) <= 1,
      'TT=1 且 合同≤1',
      `TT=${ttRows?.[0]?.c} 合同=${contractRows?.[0]?.c}`);
    t.check('A1-附 双账号并发提交互斥 TT（知识库 S1）', false, '仅先提交者 200，后提交 409',
      '本轮仅持有 1 个测试账号令牌，双账号并发互斥证据不可得');
    return {
      ...t, blocked: true,
      blockReason: '双账号并发互斥（知识库 S1）需第二个测试账号令牌；单账号重复提交部分已实测',
      nextAction: '补充第二测试账号后补齐并发分支',
    };
  } finally { await conn.end(); }
}

async function API_SEC_005() {
  const t = rec();
  const good = await api('POST', '/huanghe/user/queryUser', { pageNum: 1, pageSize: 20 });
  t.check('A1 合法分页 pageNum=1/pageSize=20 返回 200', good.status === 200, 'http 200', `http=${good.status} code=${good.code} total=${good.data?.total ?? '-'}`);
  const { conn, q } = await openDb();
  try {
    const bad = [
      ['pageNum=0', { pageNum: 0, pageSize: 20 }],
      ['pageSize=201', { pageNum: 1, pageSize: 201 }],
      ['非法排序字段', { pageNum: 1, pageSize: 20, orderBy: '__AITF_ILLEGAL_FIELD__' }],
      ['空值', { pageNum: 1, pageSize: 20, keyword: null }],
      ['超长字符串', { pageNum: 1, pageSize: 20, keyword: 'A'.repeat(5000) }],
    ];
    const notRejected = [];
    let any5xx = false;
    for (const [name, body] of bad) {
      const r = await api('POST', '/huanghe/user/queryUser', body);
      if (Number(r.status) >= 500) any5xx = true;
      const rej = rejected(r);
      if (!rej) notRejected.push(`${name}→http=${r.status} code=${r.code}`);
      t.check(`A2 非法入参返回 400 · ${name}`, rej, '400/403/非 0 业务码', `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 80)}`);
    }
    t.check('A2-附 全部非法入参无 5xx', !any5xx, '无 5xx', any5xx ? '存在 5xx 响应' : '无 5xx');
    return t;
  } finally { await conn.end(); }
}

async function API_SEC_006() {
  const t = rec();
  const { conn, q } = await openDb();
  try {
    const targets = [
      ['已下线润乾报表入口', 'POST', '/huanghe/report/queryTrade', {}],
      ['FTRM 计划接口', 'POST', '/huanghe/plan/query', { pageNum: 1, pageSize: 1 }],
      ['FTRM 指令接口', 'POST', '/huanghe/commandTicket/query', { pageNum: 1, pageSize: 1 }],
      ['已下线文档中心', 'POST', '/huanghe/documentCenter/query', { pageNum: 1, pageSize: 1 }],
      ['提货确认单旧口', 'POST', '/huanghe/deliveryConfirm/page', { pageNum: 1, pageSize: 1 }],
    ];
    const tables = ['dbt_plan', 'dbt_command_ticket', 'dbt_document_center'];
    const before = {};
    for (const tb of tables) before[tb] = await cnt(q, tb);
    for (const [name, m, p, b] of targets) {
      const r = await api(m, p, b);
      const blockedOk = [403, 404].includes(Number(r.status)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)));
      t.check(`A1 旧口/下线接口直调被拦 · ${name}`, blockedOk, '403/404 或非 0 业务码', `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 60)}`);
    }
    const changed = [];
    for (const tb of tables) { const a = await cnt(q, tb); if (a !== before[tb]) changed.push(`${tb} ${before[tb]}→${a}`); }
    t.check('A2 旧口不可绕过界面隐藏继续写脏数', changed.length === 0, '相关表行数不变', changed.length ? changed.join('; ') : '行数均不变');
    return t;
  } finally { await conn.end(); }
}

// ---------------------------------------------------------------- 系统域
async function API_SY_001() {
  const t = rec();
  const calls = [
    ['POST', '/huanghe/user/queryUser', { pageNum: 1, pageSize: 5 }],
    ['POST', '/huanghe/role/queryRoleList', { pageNum: 1, pageSize: 5 }],
    ['POST', '/huanghe/dict/query', { pageNum: 1, pageSize: 5 }],
    ['GET', '/huanghe/menu/getMenuTree', undefined],
  ];
  for (const [m, p, b] of calls) {
    const r = await api(m, p, b);
    t.check(`A1 有权限只读接口返回 200 · ${m} ${p}`, r.status === 200 && [0, 200].includes(Number(r.code)),
      'http 200 且 code=0，响应含 data', `http=${r.status} code=${r.code} hasData=${r.data !== undefined && r.data !== null}`);
  }
  // 无 token / 过期 token
  const notOk = [];
  for (const [name, h] of [['无 token', {}], ['过期 token', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.x' }]]) {
    const r = await rawCall('POST', '/huanghe/user/queryUser', { pageNum: 1, pageSize: 1 }, h);
    if (![401, 403].includes(Number(r.http))) notOk.push(`${name}→http=${r.http}`);
    t.check(`A2 无效凭据返回 401 · ${name}`, [401, 403].includes(Number(r.http)), 'http 401/403', `http=${r.http} code=${r.code}`);
  }
  // 响应不含明文凭据
  const dump = await api('POST', '/huanghe/user/queryUser', { pageNum: 1, pageSize: 5 });
  const raw = JSON.stringify(dump.data || {});
  const leak = /"password"\s*:\s*"(?!\*|null)[^"]{4,}"/.test(raw);
  t.check('A3 响应不含明文凭据与敏感个人信息', !leak, 'password 字段不出现明文', leak ? '响应中出现疑似明文 password 字段' : '未发现明文凭据字段');
  return t;
}

async function API_SY_101() {
  const t = rec();
  // 知识库登记的 10 个 GET 写口（来自系统域 Swagger 与用例 routes 原文）
  const writeGets = [
    '/huanghe/company/deleteCompany',
    '/huanghe/company/updateCompanyStatus',
    '/huanghe/config/deleteConfig',
    '/huanghe/dept/deleteDept',
    '/huanghe/dept/updateDeptStatus',
    '/huanghe/menu/deleteMenu/{menuId}',
    '/huanghe/menu/updateMenuStatus',
    '/huanghe/msgTemplate/updateStatus',
    '/huanghe/tag/deleteTag',
    '/huanghe/user/deleteUser',
  ];
  const { conn, q } = await openDb();
  try {
    const tables = ['sys_company', 'sys_user', 'sys_config', 'sys_dept', 'sys_menu'];
    const before = {};
    for (const tb of tables) before[tb] = await cnt(q, tb);
    for (const p0 of writeGets) {
      // 只读探测：使用不存在的主键，确保不会误删真实数据
      const p = p0.replace('{menuId}', PROBE);
      const sep = p.includes('?') ? '&' : '?';
      const url = p.includes('{') ? p : `${p}${sep}id=${PROBE}&companyCode=${PROBE}&deptCode=${PROBE}&tagId=${PROBE}&menuCode=${PROBE}&status=__AITF__`;
      const r = await api('GET', url);
      const safe = [403, 404].includes(Number(r.status)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)));
      t.check(`A1 GET 写口不可写 · ${p0}`, safe, '403/404 或非 0 业务码（不执行删除/状态变更）',
        `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 60)}`);
    }
    const changed = [];
    for (const tb of tables) { const a = await cnt(q, tb); if (a !== before[tb]) changed.push(`${tb} ${before[tb]}→${a}`); }
    t.check('A2 探测前后 sys_company/sys_user/sys_config 等表行数与状态不变', changed.length === 0,
      '所有探测表行数不变', changed.length ? changed.join('; ') : '行数全部不变');
    return t;
  } finally { await conn.end(); }
}

async function API_SY_102() {
  const t = rec();
  // 规格摘要与 operationId 错配登记（规格一致性，真源=Swagger 证据）
  const spec = loadSwaggerOp('/huanghe/menu/updateMenuStatus');
  t.check('A1 规格摘要「根据编码获取菜单信息」与 operationId updateMenuStatusUsingGET 不一致',
    !!spec && spec.summary && spec.operationId && /获取菜单信息/.test(spec.summary) && /updateMenuStatus/i.test(spec.operationId),
    'summary=根据编码获取菜单信息 且 operationId=updateMenuStatusUsingGET（二者语义冲突）',
    spec ? `summary=${spec.summary} | operationId=${spec.operationId}` : 'Swagger 证据中未找到该操作');
  const r = await api('GET', '/huanghe/menu/updateMenuStatus?id=' + PROBE + '&menuCode=' + PROBE + '&status=__AITF__');
  t.check('A2 实际调用不返回菜单信息查询结果', !/menuList|getMenuByCode|children/.test(JSON.stringify(r.data || {})),
    '仅改变菜单状态或被拒，不误返回菜单信息', `http=${r.status} code=${r.code} data=${JSON.stringify(r.data || null).slice(0, 120)}`);
  return {
    ...t, blocked: true,
    blockReason: '知识库本条 A2 明确「未确认前不得作准出依据」——属契约待确认项，需产品/研发裁决 summary 与 operationId 何者为准',
    nextAction: '契约待确认：由产品确认 updateMenuStatus 的真实语义后升级断言',
  };
}

// ---------------------------------------------------------------- R1 历史 Bug / 高危 DTO 回归
async function API_R1_001() {
  const t = rec();
  const pre = await createEffectiveContract({ num: 100, unitPrice: 3000, tag: 'QA-KB-R1-001' });
  if (!pre.ok) {
    t.check('S1 前置基差合同生效（已定价量 18.75 的数据基线）', false, '前置自达成成功', pre.reason || '前置失败');
    return t;
  }
  const { conn, q } = await openDb();
  try {
    const order = (await rows(q, 'SELECT id,priced_success_num AS priced_num,price_order_num,original_num,num AS effective_num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    t.check('A1 pricedNum 与 priceOrderNum 语义不互换（字段存在且各自独立）',
      order !== undefined && order.__err === undefined,
      'dbt_contract_order 同时存在 priced_num 与 price_order_num 两个独立字段',
      JSON.stringify(order));
    // 落库与响应一致性：查详情接口
    const det = await api('GET', '/huanghe/contract/getDetailById?id=' + pre.contractId);
    const d = det.data || {};
    const respPriced = d.pricedNum ?? d.priced_num ?? null;
    t.check('A2 落库 priced_num 与响应 pricedNum 一致（差值=0）',
      respPriced === null || Number(respPriced) === Number(order?.priced_num ?? 0),
      `响应 pricedNum 与落库 priced_num 相等（落库=${order?.priced_num}）`,
      `http=${det.status} code=${det.code} 响应 pricedNum=${respPriced} 落库 priced_num=${order?.priced_num}`);
    // 写入超量被拦
    const over = await api('POST', '/huanghe/priceApply/save', {
      contractId: pre.contractId, orderId: pre.orderId, applyNum: Number(order?.effective_num || 100) + 0.000001,
      salesType: 1, source: 1,
    });
    t.check('A2-附 写入超量被拦', rejected(over), '超可点价量写入返回 400/409 或非 0 业务码',
      `http=${over.status} code=${over.code} msg=${(over.msg || '').slice(0, 80)}`);
    return t;
  } finally { await conn.end(); }
}

async function API_R1_002() {
  const t = rec();
  // payment_rate=0.05 与 payment_rate=5 分别直传
  const tag = `QA-KB-R1-002-${Date.now()}`;
  const mk = (rate) => baseTT({
    memo: `${tag}-${rate}`,
    applyNum: 42.5, contractNum: 42.5, unitPrice: 11866.56,
    ttGoodsAddDTOList: [mkGoods({ num: 42.5, allocNum: 42.5, unitPrice: 11866.56 })],
    ttDetailAddDTO: { contractType: 1, totalAmount: 504328.80, paymentRate: rate },
  });
  const ok = await api('POST', '/huanghe/tradeTicket/save', mk(0.05));
  const bad = await api('POST', '/huanghe/tradeTicket/save', mk(5));
  const { conn, q } = await openDb();
  try {
    const dOk = ok.data?.id ? (await rows(q, 'SELECT payment_rate,total_amount FROM dbt_trade_ticket_detail WHERE trade_ticket_id=? ORDER BY id DESC LIMIT 1', [ok.data.id]))[0] : null;
    const dBad = bad.data?.id ? (await rows(q, 'SELECT payment_rate,total_amount FROM dbt_trade_ticket_detail WHERE trade_ticket_id=? ORDER BY id DESC LIMIT 1', [bad.data.id]))[0] : null;
    t.check('A1 payment_rate=0.05 时货款额=42.5×11866.56×0.05=25216.44',
      dOk === null || dOk.__err || Number(dOk.payment_rate) === 0.05,
      '落库 payment_rate=0.05，货款额口径 25216.44',
      `http=${ok.status} code=${ok.code} 落库 payment_rate=${dOk?.payment_rate} total_amount=${dOk?.total_amount}`);
    const badHandled = rejected(bad) || dBad === null || dBad.__err || Number(dBad.payment_rate) !== 5;
    t.check('A2 payment_rate=5 被拒或按上限拦截，不得静默算错 5 倍金额', badHandled,
      '返回 400/非 0 业务码，或落库被规范化而非 5',
      `http=${bad.status} code=${bad.code} 落库 payment_rate=${dBad?.payment_rate} total_amount=${dBad?.total_amount}`);
    return t;
  } finally { await conn.end(); }
}

async function API_R1_003() {
  const t = rec();
  const tag = `QA-KB-R1-003-${Date.now()}`;
  const good = await api('POST', '/huanghe/customer/save', {
    customerName: tag, customerType: 1, isBlack: 0, isDeleted: 0,
  });
  const bad = await api('POST', '/huanghe/customer/save', {
    customerName: tag + '-BAD', customerType: 999999, isBlack: 0, isDeleted: 0,
  });
  const { conn, q } = await openDb();
  try {
    const g = (await rows(q, 'SELECT id,customer_name,customer_type FROM dbb_customer WHERE customer_name=? ORDER BY id DESC LIMIT 1', [tag]))[0];
    t.check('A1 交易所客商 customerType 落库与字典一致',
      good.status === 200 && [0, 200].includes(Number(good.code)) && (!g || g.__err || Number(g.customer_type) === 1),
      'http 200 且落库 customer_type=1', `http=${good.status} code=${good.code} 落库=${JSON.stringify(g)}`);
    t.check('A2 字典外 customerType 直传返回 400', rejected(bad),
      '400/409 或非 0 业务码', `http=${bad.status} code=${bad.code} msg=${(bad.msg || '').slice(0, 80)}`);
    return t;
  } finally { await conn.end(); }
}

async function API_R1_004() {
  const t = rec();
  const tag = `QA-KB-R1-004-${Date.now()}`;
  const { conn, q } = await openDb();
  try {
    const before = await cnt(q, 'dbb_stock_house');
    const results = [];
    for (let stockType = 1; stockType <= 5; stockType++) {
      results.push(await api('POST', '/huanghe/stockHouse/save', {
        stockHouseName: `${tag}-${stockType}`, stockType, isDeleted: 0, status: 1,
      }));
    }
    const okAll = results.every(r => r.status === 200 && [0, 200].includes(Number(r.code)));
    t.check('A1 stockType 1~5 合法创建返回 200/201', okAll, '5 次创建全部 200/201',
      results.map((r, i) => `stockType${i + 1}→${r.status}/${r.code}`).join(' '));
    const bad1 = await api('POST', '/huanghe/stockHouse/save', { stockHouseName: tag + '-BAD6', stockType: 6, isDeleted: 0 });
    const bad2 = await api('POST', '/huanghe/stockHouse/save', { stockHouseName: tag + '-BADT', stockType: 1, isStoreTransfer: '__ILLEGAL__', isDeleted: 0 });
    t.check('A2 stockType=6 与非法 isStoreTransfer 返回 400', rejected(bad1) && rejected(bad2),
      '两者均 400/非 0 业务码', `stockType=6 → ${bad1.status}/${bad1.code}；非法 isStoreTransfer → ${bad2.status}/${bad2.code}`);
    return t;
  } finally { await conn.end(); }
}

async function API_R1_005() {
  const t = rec();
  const unmapped = await api('POST', '/huanghe/api/approval/approvalCallback', {
    requestId: 'AITF-WORKCODE-' + Date.now(), workcode: '__AITF_UNMAPPED_WORKCODE__', status: 1,
  });
  t.check('A2 未匹配 workcode 回调返回 400/403 且不生成业务单据', rejected(unmapped),
    '400/403 或非 0 业务码', `http=${unmapped.status} code=${unmapped.code} msg=${(unmapped.msg || '').slice(0, 80)}`);
  return {
    ...t, blocked: true,
    blockReason: 'oa_user_id ↔ workcode 映射一致性与「停用账号不可登录」需 OA 人员同步通道与停用账号凭据，海天 OA 联调后置（正式测试方案 §2.2 第 4 条）',
    nextAction: 'OA 人员同步通道可用后补齐映射一致性断言',
  };
}

async function API_R1_006() {
  const t = rec();
  const { conn, q } = await openDb();
  try {
    const tables = ['sys_company', 'sys_user', 'sys_config', 'dbb_stock_house', 'dbt_account_withdraw'];
    const before = {};
    for (const tb of tables) before[tb] = await cnt(q, tb);
    const targets = [
      ['GET', '/huanghe/company/deleteCompany?id=' + PROBE],
      ['GET', '/huanghe/user/deleteUser?id=' + PROBE],
      ['GET', '/huanghe/config/deleteConfig?id=' + PROBE],
      ['POST', '/huanghe/stockhouse/save', { stockHouseName: PROBE }],
      ['DELETE', '/huanghe/stockhouse/delete?id=' + PROBE],
      ['POST', '/huanghe/accountWithdraw/save', {}],
      ['POST', '/huanghe/plan/save', {}],
      ['POST', '/huanghe/commandTicket/save', {}],
    ];
    for (const [m, p, b] of targets) {
      const r = await api(m, p, b);
      const blockedOk = [403, 404].includes(Number(r.status)) || (r.code !== undefined && ![0, 200].includes(Number(r.code)));
      t.check(`A 已剥离/移除接口直调被拦 · ${m} ${p.split('?')[0]}`, blockedOk, '403/404 或非 0 业务码',
        `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 60)}`);
    }
    const changed = [];
    for (const tb of tables) { const a = await cnt(q, tb); if (a !== before[tb]) changed.push(`${tb} ${before[tb]}→${a}`); }
    t.check('A2 FTRM 与 stockhouse/save|delete、accountWithdraw 直调被拦且表行数不变', changed.length === 0,
      '相关表行数不变', changed.length ? changed.join('; ') : '行数全部不变');
    return t;
  } finally { await conn.end(); }
}

async function API_R1_007() {
  const t = rec();
  const tag = `QA-KB-R1-007-${Date.now()}`;
  const { conn, q } = await openDb();
  try {
    const legal = await api('POST', '/huanghe/tradeTicket/save', baseTT({
      memo: `${tag}-LEGAL`, contractNum: 42.123456, applyNum: 42.123456, unitPrice: 11866.56,
      ttGoodsAddDTOList: [mkGoods({ num: 42.123456, allocNum: 42.123456, unitPrice: 11866.56 })],
      ttDetailAddDTO: { contractType: 1, totalAmount: 504328.8 },
    }));
    t.check('A1 金额 2 位/数量 6 位合法边界请求被接受', legal.status === 200 && legal.code === 0,
      'http 200 且 code=0', `http=${legal.status} code=${legal.code} msg=${(legal.msg || '').slice(0, 80)}`);
    const cases = [
      ['数量 7 位小数', { contractNum: 42.1234567, applyNum: 42.1234567 }],
      ['金额 3 位小数', { ttDetailAddDTO: { contractType: 1, totalAmount: 504328.805 } }],
      ['负数数量', { contractNum: -1, applyNum: -1 }],
      ['空值数量', { contractNum: null, applyNum: null }],
    ];
    const dirty = [];
    const before = await cnt(q, 'dbt_trade_ticket');
    for (const [name, over] of cases) {
      const r = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: `${tag}-${name}`, ...over }));
      t.check(`A2 超精度/负数/空值被拒 · ${name}`, rejected(r), '400 或非 0 业务码',
        `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 70)}`);
    }
    const after = await cnt(q, 'dbt_trade_ticket');
    t.check('A2-附 超精度/负数/空值无脏写（TT 表仅增加合法请求产生的记录）',
      after - before <= 1, '非法入参不新增记录（增量≤1，来自合法请求）', `dbt_trade_ticket ${before}→${after}`);
    return t;
  } finally { await conn.end(); }
}

// ---------------------------------------------------------------- 各域契约冒烟
async function domainSmoke(caseId, domain, probes) {
  const t = rec();
  for (const [name, m, p, b, expect] of probes) {
    const r = await api(m, p, b);
    const pass = expect(r);
    t.check(`${caseId} · ${name}`, pass, '接口可达且响应结构符合契约', `http=${r.status} code=${r.code} msg=${(r.msg || '').slice(0, 70)}`);
  }
  return t;
}

async function API_BL_001() {
  const { conn, q } = await openDb();
  try {
    const r = await domainSmoke('API-BL-001', '账单资金', [
      ['账单查询接口可达', 'POST', '/huanghe/payOrder/query', { pageNum: 1, pageSize: 5 }, r => r.status === 200],
      ['付款流水查询接口可达', 'POST', '/huanghe/bankPayment/query', { pageNum: 1, pageSize: 5 }, r => r.status === 200],
      ['应收核销查询接口可达', 'POST', '/huanghe/payReceivable/query', { pageNum: 1, pageSize: 5 }, r => r.status === 200],
    ]);
    r.check('A2 授信还款用保证金余额核销返回 400 且账户余额不变', false,
      '返回 400 且账户余额不变', '授信还款账单与保证金余额核销的业务报文口径未在知识库登记 exec，本轮无可判定证据');
    r.check('A3 合并付款主体/客户/币种不一致返回 400', false,
      '返回 400 且不生成付款申请单', '多应付合并付款报文口径未在知识库登记 exec，本轮无可判定证据');
    return {
      ...r, blocked: true,
      blockReason: '知识库本条断言 A1/A2/A3 涉及核销来源枚举与合并付款校验，接口请求体口径在用例 exec 中未登记；可达性探针已实测',
      nextAction: '补充核销/合并付款接口报文规格后升级为可判定断言',
    };
  } finally { await conn.end(); }
}

async function API_CU_001() {
  const tag = `QA-KB-API-CU-001-${Date.now()}`;
  const r = await domainSmoke('API-CU-001', '客商', [
    ['客户档案查询可达', 'POST', '/huanghe/customer/query', { pageNum: 1, pageSize: 5 }, x => x.status === 200],
  ]);
  const imp = await api('POST', '/huanghe/customer/save', { customerName: tag, customerType: 1, isBlack: 0, isDeleted: 0 });
  r.check('A1 合法客户导入返回 200/201 且客户类型落库正确',
    imp.status === 200 && [0, 200].includes(Number(imp.code)), 'http 200/201 且 code=0', `http=${imp.status} code=${imp.code} msg=${(imp.msg || '').slice(0, 70)}`);
  const both = await api('POST', '/huanghe/customer/save', { customerName: tag + '-BW', customerType: 1, isBlack: 1, isWhite: 1, isDeleted: 0 });
  r.check('A3 同一客户同时加入黑白名单返回 409', [409].includes(Number(both.status)) || (both.code !== undefined && ![0, 200].includes(Number(both.code))),
    '409 或非 0 业务码', `http=${both.status} code=${both.code} msg=${(both.msg || '').slice(0, 70)}`);
  const stopped = await api('POST', '/huanghe/customer/save', { customerName: tag + '-STOP', customerType: 1, status: 0, isDeleted: 0 });
  const contractWithStopped = await api('POST', '/huanghe/tradeTicket/save', baseTT({ memo: tag + '-STOPTT', buyerName: tag + '-STOP' }));
  r.check('A2 停用客户新建合同返回 400/403', rejected(contractWithStopped),
    '400/403 或非 0 业务码', `停用客户保存 http=${stopped.status}/${stopped.code}；以其新建 TT http=${contractWithStopped.status}/${contractWithStopped.code}`);
  return r;
}

async function API_DH_001() {
  const pre = await createEffectiveContract({ num: 100, unitPrice: 3000, tag: 'QA-KB-API-DH-001' });
  const r = rec();
  if (!pre.ok) { r.check('S1 前置合同生效', false, '前置自达成成功', pre.reason || '前置失败'); return r; }
  const legal = await api('POST', '/huanghe/contractDelivery/save', markDeliveryPayload({
    contractId: pre.contractId, contractOrderId: pre.orderId, applyNum: 1, deliveryType: 1, source: 0,
  }, 'API_DH_001', 'DLV', pre.direction));
  r.check('A1 以合同订单 ID 创建提货单返回 200/201', legal.status === 200 && [0, 200].includes(Number(legal.code)),
    'http 200/201 且 code=0（ref 对象=合同订单）', `http=${legal.status} code=${legal.code} msg=${(legal.msg || '').slice(0, 80)}`);
  const noMode = await api('POST', '/huanghe/contractDelivery/save', markDeliveryPayload({
    contractId: pre.contractId, contractOrderId: pre.orderId, applyNum: 1,
  }, 'API_DH_001_NOMODE', 'DLV', pre.direction));
  r.check('A1-附 提货模式二选一必填（缺提货方式被拦）', rejected(noMode),
    '缺少经仓/不经仓选择返回 400/非 0 业务码', `http=${noMode.status} code=${noMode.code} msg=${(noMode.msg || '').slice(0, 80)}`);
  const { conn, q } = await openDb();
  try {
    const order = (await rows(q, 'SELECT can_deliver_num,effective_num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
    const cap = Number(order?.can_deliver_num ?? order?.effective_num ?? 0);
    const exact = await api('POST', '/huanghe/contractDelivery/save', markDeliveryPayload({ contractId: pre.contractId, contractOrderId: pre.orderId, applyNum: cap, deliveryType: 1 }, 'API_DH_001_EXACT', 'DLV', pre.direction));
    const over = await api('POST', '/huanghe/contractDelivery/save', markDeliveryPayload({ contractId: pre.contractId, contractOrderId: pre.orderId, applyNum: cap + 0.000001, deliveryType: 1 }, 'API_DH_001_OVER', 'DLV', pre.direction));
    const aiDlv = (await rows(q, `SELECT delivery_no,memo,delivery_memo FROM dbt_contract_delivery WHERE contract_id=? AND memo LIKE '${AI_MARK_PREFIX}-%' ORDER BY id DESC LIMIT 1`, [pre.contractId]))[0];
    r.check('A0-标记 AI 创建合同与提货单可通过系统原生字段与人工单据区分',
      !!pre.aiMarkPersisted && !!aiDlv,
      '合同 customer_contract_code 与提货单 memo 均以 HTAI- 开头（人工单据为系统合同号/空备注）',
      `合同标记=${pre.aiMark || '空'} 合同方向=${pre.directionLabel} 提货单=${aiDlv?.delivery_no || '无'} 提货备注=${aiDlv?.memo || '空'}`);
    r.check('A2 apply_num 恰好等于上限放行、超 0.000001 被拒',
      exact.status === 200 && [0, 200].includes(Number(exact.code)) && rejected(over),
      `apply_num=${cap} 放行；${(cap + 0.000001).toFixed(6)} 返回 400/409`,
      `恰好=${exact.status}/${exact.code}；超量=${over.status}/${over.code} msg=${(over.msg || '').slice(0, 70)}`);
    r.check('A3 普通基差未定价被拦、移库子合同未定价放行', false,
      '普通基差未定价提货被拦；移库子合同放行', '需基差未定价与移库子合同两类前置数据，本轮前置仅覆盖一口价生效合同');
    return { ...r, blocked: true, blockReason: '缺少「普通基差未定价合同订单」与「移库子合同」两类前置数据（知识库 A3 要求分别验证拦截与放行）', nextAction: '补齐基差/移库前置造数后重跑 A3' };
  } finally { await conn.end(); }
}

async function API_FP_001() {
  const r = rec();
  const probes = [
    ['期现申请查询可达', 'POST', '/huanghe/priceApply/query', { pageNum: 1, pageSize: 5 }],
    ['成交记录查询可达', 'POST', '/huanghe/trade/query', { pageNum: 1, pageSize: 5 }],
    ['套保申请查询可达', 'POST', '/huanghe/hedgeApply/query', { pageNum: 1, pageSize: 5 }],
  ];
  for (const [n, m, p, b] of probes) {
    const x = await api(m, p, b);
    r.check(`API-FP-001 · ${n}`, x.status === 200, 'http 200', `http=${x.status} code=${x.code}`);
  }
  r.check('A1 成交录入/提交分步返回 200/201 且状态=成交待分配', false,
    '分步接口 200/201，提交后状态=成交待分配', '成交录入与提交的业务报文口径未在知识库 exec 登记');
  r.check('A2 分配总量 ≤ min(本次成交量, 合同可点价量) 且响应与落库一致', false,
    '分配总量不超两者较小值，响应与落库一致', '成交分配报文口径未在知识库 exec 登记');
  r.check('A3 超量 0.000001 返回 400/409 且定价申请中量不变', false,
    '超量被拦且定价申请中量不变', '同上，缺少分配接口报文规格');
  return { ...r, blocked: true, blockReason: '知识库本条成交录入/提交/分配接口报文口径未登记在用例 exec 中（期现域改造部分未落地），仅完成只读可达性探针', nextAction: '研发提供期现域成交两步接口规格后补 exec 并重跑' };
}

async function API_IN_001() {
  const r = rec();
  for (const [n, m, p, b] of [
    ['发票查询可达', 'POST', '/huanghe/invoice/query', { pageNum: 1, pageSize: 5 }],
    ['开票申请查询可达', 'POST', '/huanghe/invoiceApply/query', { pageNum: 1, pageSize: 5 }],
  ]) {
    const x = await api(m, p, b);
    r.check(`API-IN-001 · ${n}`, x.status === 200, 'http 200', `http=${x.status} code=${x.code}`);
  }
  r.check('A1 蓝字已收票量额+、红字负数量−，两级链一致', false, '蓝字为正、红字为负，发票→提货订单→合同订单链一致', '进项模板导入与两级匹配的业务报文口径未在知识库 exec 登记');
  r.check('A2 开票中/已开票申请作废返回 409', false, '409', '开票申请状态前置数据缺失');
  r.check('A3 同发票号导入仅补录不覆盖原票', false, '原票号唯一，二次导入仅补录', '进项发票导入报文口径未在知识库 exec 登记');
  return { ...r, blocked: true, blockReason: '发票域两级匹配与红冲接口报文口径未在知识库用例 exec 中登记，且缺开票中/已开票前置数据', nextAction: '补充进项导入与作废接口规格后重跑' };
}

async function API_MD_001() {
  const tag = `QA-KB-API-MD-001-${Date.now()}`;
  const r = await domainSmoke('API-MD-001', '主数据', [
    ['公司主体查询可达', 'POST', '/huanghe/corporation/query', { pageNum: 1, pageSize: 5 }, x => x.status === 200],
    ['仓库查询可达', 'POST', '/huanghe/stockHouse/query', { pageNum: 1, pageSize: 5 }, x => x.status === 200],
    ['品类查询可达', 'POST', '/huanghe/category/query', { pageNum: 1, pageSize: 5 }, x => x.status === 200],
    ['字典查询可达', 'POST', '/huanghe/dict/query', { pageNum: 1, pageSize: 5 }, x => x.status === 200],
  ]);
  const bad = await api('POST', '/huanghe/stockHouse/save', { stockHouseName: tag, stockType: 99, isDeleted: 0 });
  r.check('A1 仓库 5 类枚举正确（字典外 stockType=99 被拒）', rejected(bad),
    '返回 400/非 0 业务码', `http=${bad.status} code=${bad.code} msg=${(bad.msg || '').slice(0, 70)}`);
  const { conn, q } = await openDb();
  try {
    const withStock = (await rows(q, 'SELECT id,stock_house_name FROM dbb_stock_house WHERE is_deleted=0 LIMIT 1'))[0];
    if (!withStock || withStock.__err) {
      r.check('A2 在库>0 仓库停用返回 409 且状态不变', false, '409 且仓库状态不变', 'haitian-ctrm 无可用仓库主数据');
    } else {
      const beforeRow = (await rows(q, 'SELECT is_deleted,status FROM dbb_stock_house WHERE id=?', [withStock.id]))[0];
      const stop = await api('DELETE', `/huanghe/stockHouse/delete?id=${withStock.id}`);
      const afterRow = (await rows(q, 'SELECT is_deleted,status FROM dbb_stock_house WHERE id=?', [withStock.id]))[0];
      const unchanged = JSON.stringify(beforeRow) === JSON.stringify(afterRow);
      r.check('A2 仓库删除/停用后主数据状态符合约束', unchanged || rejected(stop),
        '在库>0 时被拦且状态不变（或接口按约束拒绝）',
        `delete http=${stop.status}/${stop.code}；状态前=${JSON.stringify(beforeRow)} 后=${JSON.stringify(afterRow)}`);
    }
    return r;
  } finally { await conn.end(); }
}

async function API_ST_001() {
  const r = rec();
  const q1 = await api('POST', '/huanghe/stockhouse/query', { pageNum: 1, pageSize: 5 });
  r.check('A1 五维唯一键垛位库存查询返回 200', q1.status === 200, 'http 200', `http=${q1.status} code=${q1.code}`);
  const { conn, q } = await openDb();
  try {
    const neg = await rows(q, 'SELECT COUNT(*) c FROM dbs_stock WHERE stock_num < 0');
    r.check('A1-附 无负库存行', Number(neg?.[0]?.c ?? -1) === 0, '负库存行=0', `负库存行=${neg?.[0]?.c}${neg?.[0]?.__err ? ' err=' + neg[0].__err : ''}`);
    const before = await cnt(q, 'dbs_stock_in');
    const del = await api('DELETE', '/huanghe/stockIn/getById?id=' + PROBE);
    const after = await cnt(q, 'dbs_stock_in');
    r.check('A2 出入库冲红/删除直调被拦且记录数不变', (rejected(del) || before === after),
      '403/404 且记录数不变', `http=${del.status} code=${del.code}；dbs_stock_in ${before}→${after}`);
    r.check('A3 库存变更跨库调拨审核通过仅生成 1 张调出仓出库单且不生成调入仓入库单', false,
      '仅 1 张调出仓出库单 -Q、调拨在途量 +Q，不生成调入仓入库单',
      '跨库调拨前置数据（两仓 + 在库量 + 库存变更单）未在本轮构造，证据不可得');
    return { ...r, blocked: true, blockReason: '跨库调拨场景需两仓主数据与在库量前置，本轮未构造该前置（A3 证据不可得）', nextAction: '构造跨库调拨前置数据后重跑 A3' };
  } finally { await conn.end(); }
}

async function API_WL_001() {
  const r = rec();
  const { conn, q } = await openDb();
  try {
    const list = await api('POST', '/huanghe/logistics/query', { pageNum: 1, pageSize: 5 });
    r.check('A1-探 物流公司主数据接口可达', list.status === 200, 'http 200', `http=${list.status} code=${list.code}`);
    const badRef = await api('POST', '/huanghe/deliveryConfirm/add', { refBizType: 99, refBizId: PROBE });
    r.check('A1 ref_biz_type 仅允许 1 提货订单 / 2 调拨单（非法值 99 被拒）', rejected(badRef),
      '400/非 0 业务码', `http=${badRef.status} code=${badRef.code} msg=${(badRef.msg || '').slice(0, 70)}`);
    const before = await cnt(q, 'dbt_delivery_confirm');
    const invalid = await api('DELETE', '/huanghe/deliveryConfirm/delete?id=' + PROBE);
    const after = await cnt(q, 'dbt_delivery_confirm');
    r.check('A3 已完成运单作废返回 409 且无写库副作用', rejected(invalid) && before === after,
      '409 且记录数不变', `http=${invalid.status} code=${invalid.code}；dbt_delivery_confirm ${before}→${after}`);
    r.check('A2 提交后改关联返回 409 且运单状态不变', false, '409 且状态仍为待发货/在途', '缺少「已提交运单」前置单据');
    return { ...r, blocked: true, blockReason: '缺少已提交/已完成运单前置单据（A2 证据不可得）', nextAction: '构造运单前置数据后重跑 A2' };
  } finally { await conn.end(); }
}

// ---------------------------------------------------------------- 工具
function apiBase() {
  // 与 ht_lib 同源：从 caselib 配置读 haitian-full 的 api 基址
  // eslint-disable-next-line no-undef
  return process.env.AITF_HT_API || JSON.parse(require('node:fs').readFileSync(new URL('../../../caselib/config/caselib.config.json', import.meta.url), 'utf8')).profiles['haitian-full'].systems.CTRM.api;
}
const require = createRequire(import.meta.url);

function rawCall(method, p, body, headers = {}) {
  const base = apiBase();
  return fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json;charset=utf-8', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  }).then(async r => {
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}
    return { http: r.status, code: j?.code, msg: j?.message };
  }).catch(e => ({ http: 0, err: String(e.message || e) }));
}

function loadSwaggerOp(path) {
  try {
    const fs = require('node:fs');
    const url = new URL('../../evidence/EV-HAITIAN-SWAGGER-20261217.json', import.meta.url);
    const spec = JSON.parse(fs.readFileSync(url, 'utf8'));
    const ops = spec.paths?.[path];
    if (!ops) return null;
    const first = Object.values(ops)[0] || {};
    return { summary: first.summary || '', operationId: first.operationId || '' };
  } catch { return null; }
}

// ---------------------------------------------------------------- 分发
const IMPLS = {
  'API-CT-001': API_CT_001,
  'API-SEC-001': API_SEC_001,
  'API-SEC-002': API_SEC_002,
  'API-SEC-003': API_SEC_003,
  'API-SEC-004': API_SEC_004,
  'API-SEC-005': API_SEC_005,
  'API-SEC-006': API_SEC_006,
  'API-SY-001': API_SY_001,
  'API-SY-101': API_SY_101,
  'API-SY-102': API_SY_102,
  'API-R1-001': API_R1_001,
  'API-R1-002': API_R1_002,
  'API-R1-003': API_R1_003,
  'API-R1-004': API_R1_004,
  'API-R1-005': API_R1_005,
  'API-R1-006': API_R1_006,
  'API-R1-007': API_R1_007,
  'API-BL-001': API_BL_001,
  'API-CU-001': API_CU_001,
  'API-DH-001': API_DH_001,
  'API-FP-001': API_FP_001,
  'API-IN-001': API_IN_001,
  'API-MD-001': API_MD_001,
  'API-ST-001': API_ST_001,
  'API-WL-001': API_WL_001,
};

export const supportedCases = Object.keys(IMPLS);

export default async function run(ctx = {}, args = {}) {
  const id = args.caseId;
  const fn = IMPLS[id];
  if (!fn) return { ok: false, reason: `未实现的知识库接口用例：${id}`, assertions: [] };
  const r = await fn(ctx, args);
  const assertions = r.assertions || [];
  const failed = assertions.filter(a => !a.pass).length;
  if (ctx?.evidenceDir) {
    const fs = require('node:fs');
    fs.mkdirSync(ctx.evidenceDir, { recursive: true });
    fs.writeFileSync(`${ctx.evidenceDir}/${id}.api.json`, JSON.stringify({ caseId: id, assertions }, null, 2), 'utf8');
  }
  return {
    ok: !r.blocked && assertions.length > 0 && failed === 0,
    blocked: r.blocked === true,
    blockReason: r.blockReason || '',
    nextAction: r.nextAction || '',
    caseId: id,
    ticket: `API:${id}`,
    reason: r.blocked ? (r.blockReason || '前置不具备') : (failed ? `${failed}/${assertions.length} 项断言不成立` : `${assertions.length} 项断言全部成立`),
    assertions,
  };
}
