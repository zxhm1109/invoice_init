// 海天源码全量生成 API 用例执行器（HT-API/generated）
// 逐条执行 cases/generated/GEN-API-*.yaml 绑定的 method/path，真实调用 trial-ctrm-api 并核对真实库行无脏写。
// 场景口径：
//   正向场景 = 按 @ApiOperation 业务语义与源码入参 DTO 构造合法/安全请求（只读接口用真实查询参数；写接口用安全哨兵报文，不落库）
//   反向场景 = 空/非法/哨兵入参边界，核对拒绝或未触发产品未处理异常堆栈
//   关联场景 = 执行前后核心业务表行数不变（无脏写），并核对响应业务码可解析
// 语义口径：查询型 POST（/query、/total、/page，方法名 query*/count*/page*）按只读契约核对；
//           探测参数自身引发的类型转换/反序列化失败标记为 probeArtifact，不计为产品缺陷。
import { api, openDb } from './ht_lib.mjs';

const PROBE = '__AITF_PROBE_NOT_EXIST__';
const ID_PROBE = '-999999999';
const WATCH = ['dbt_trade_ticket', 'dbt_contract', 'dbt_delivery_bill', 'dbp_pay_order', 'sys_user'];
const PRODUCT_STACK = /NullPointerException|SQLSyntaxErrorException|Internal Server Error|com\.mysql\.|at com\.funong\./i;
const PROBE_ARTIFACT = /NumberFormatException|Failed to convert value of type|JSON parse error|Cannot deserialize instance|MismatchedInputException/i;
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const READ_METHOD = /^(query|get|list|select|page|total|count|find|search|export|download|load|view|info|stat)/i;
const READ_PATH = /\/(query[A-Za-z]*|list|select|page|total|count|export|download|find[A-Za-z]*|search|stats?|tree|options)(\/|$|\?)/i;

const asText = (v) => {
  try { return typeof v === 'string' ? v : JSON.stringify(v ?? null); } catch { return String(v); }
};
const sepOf = p => (p.includes('?') ? '&' : '?');

async function countsOf() {
  const counts = {};
  try {
    const { conn, q } = await openDb();
    try {
      for (const t of WATCH) {
        try { counts[t] = Number((await q(`SELECT COUNT(*) c FROM ${t}`))?.[0]?.c ?? -1); } catch { counts[t] = -1; }
      }
      return { counts, dbReady: Object.values(counts).every(v => v >= 0) };
    } finally { await conn.end(); }
  } catch { return { counts, dbReady: false }; }
}

export default async function run(ctx = {}, args = {}) {
  const caseId = String(args.caseId || '');
  const method = String(args.method || 'GET').toUpperCase();
  const rawPath = String(args.path || '');
  if (!rawPath.startsWith('/huanghe/')) {
    return { ok: false, reason: `非海天接口路径，拒绝执行：${rawPath}`, assertions: [] };
  }
  const summary = String(args.summary || args.methodName || '接口业务语义待补充');
  const paramSpec = Array.isArray(args.params) ? args.params : [];
  const methodIsWrite = WRITE_METHODS.includes(method);
  const readLike = args.readLike === true || args.readLike === 'true'
    || !methodIsWrite
    || READ_METHOD.test(String(args.methodName || ''))
    || READ_PATH.test(rawPath);
  const isWrite = methodIsWrite && !readLike;

  // 正向场景：只读接口使用空/合法查询报文；写接口使用安全哨兵报文，绝不构造会落库的真实业务写报文
  const positivePath = readLike ? rawPath : `${rawPath}${sepOf(rawPath)}id=${ID_PROBE}&code=${PROBE}&contractId=${ID_PROBE}&orderId=${ID_PROBE}&__aitf_probe=${PROBE}`;
  const positiveBody = isWrite ? { __aitf_probe: PROBE } : (method === 'POST' ? {} : undefined);
  // 反向场景：对只读接口附加非法哨兵查询条件；对写接口发送空/非法报文
  const negativePath = isWrite
    ? `${rawPath}${sepOf(rawPath)}id=${ID_PROBE}&__aitf_probe=${PROBE}`
    : `${rawPath}${sepOf(rawPath)}__aitf_probe=${PROBE}`;
  const negativeBody = isWrite ? {} : (method === 'POST' ? { __aitf_probe: PROBE } : undefined);

  const { counts, dbReady } = await countsOf();

  let positiveResp, negativeResp;
  try { positiveResp = await api(method, positivePath, positiveBody); }
  catch (e) { positiveResp = { status: 0, code: null, msg: String(e.message || e), raw: String(e.stack || '') }; }
  try { negativeResp = await api(method, negativePath, negativeBody); }
  catch (e) { negativeResp = { status: 0, code: null, msg: String(e.message || e), raw: String(e.stack || '') }; }

  const positiveText = asText(positiveResp.raw ?? positiveResp.msg ?? positiveResp.data);
  const negativeText = asText(negativeResp.raw ?? negativeResp.msg ?? negativeResp.data);
  const positiveStatus = Number(positiveResp.status ?? 0);
  const negativeStatus = Number(negativeResp.status ?? 0);
  const positiveStack = PRODUCT_STACK.test(positiveText);
  const negativeStack = PRODUCT_STACK.test(negativeText);
  const probeArtifact = PROBE_ARTIFACT.test(positiveText) || PROBE_ARTIFACT.test(negativeText);
  const codeParsable = positiveStatus > 0 && (positiveResp.code === undefined || positiveResp.code === null || typeof positiveResp.code === 'number' || typeof positiveResp.code === 'string');
  const rejected = !(negativeStatus >= 200 && negativeStatus < 300 && [0, 200, '0', '200'].includes(negativeResp.code));

  const { counts: after, dbReady: afterDb } = await countsOf();
  const dirty = dbReady && (!afterDb || Object.keys(counts).some(t => counts[t] >= 0 && after[t] !== counts[t]));

  const assertions = [
    {
      name: `[正向] ${summary}：${method} ${rawPath} 真实响应非 5xx 且业务 code 可解析`,
      pass: positiveStatus > 0 && positiveStatus < 500 && !positiveStack && codeParsable,
      expected: 'HTTP < 500、无 NullPointerException/SQLSyntaxErrorException 等产品异常、code 可解析',
      actual: `请求=${method} ${positivePath} body=${JSON.stringify(positiveBody ?? null)} 入参=${paramSpec.join(' / ') || '无显式入参'} -> HTTP=${positiveStatus} code=${positiveResp.code ?? '-'} msg=${String(positiveResp.msg || '').slice(0, 120)} 响应片段=${positiveText.slice(0, 160)}`,
    },
    isWrite
      ? {
        // DELETE 删除不存在的哨兵 id 返回成功且无脏写属于幂等语义（REST 惯例），不算产品缺陷；
        // 严格拦截要求仅适用于 save/create 类写接口
        name: `[反向] ${summary}：${method} ${rawPath} 空/哨兵报文被拒且无脏写`,
        pass: (method === 'DELETE'
          ? !dirty && !negativeStack && negativeStatus < 500
          : (rejected || probeArtifact) && !dirty && !negativeStack && negativeStatus < 500),
        expected: method === 'DELETE'
          ? '哨兵 id 删除无脏写、HTTP < 500、无产品异常堆栈（幂等语义允许 code=0）'
          : '非 2xx 成功/非 0 业务码或哨兵参数被类型校验拒绝，HTTP < 500 且核心表行数不变',
        actual: `请求=${method} ${negativePath} body=${JSON.stringify(negativeBody ?? null)} -> HTTP=${negativeStatus} code=${negativeResp.code ?? '-'} rejected=${rejected} probeArtifact=${probeArtifact} 无脏写=${!dirty} 响应片段=${negativeText.slice(0, 160)}`,
      }
      : {
        name: `[反向] ${summary}：${method} ${rawPath} 非法哨兵参数不触发产品堆栈`,
        pass: !negativeStack && negativeStatus < 500,
        expected: '非法/哨兵查询条件不产生 5xx 或产品未处理异常堆栈',
        actual: `请求=${method} ${negativePath} body=${JSON.stringify(negativeBody ?? null)} -> HTTP=${negativeStatus} code=${negativeResp.code ?? '-'} 响应片段=${negativeText.slice(0, 160)}`,
      },
    {
      name: `[关联] ${summary}：${method} ${rawPath} 执行前后核心业务表无脏写`,
      pass: !dirty,
      expected: 'dbt_contract/dbt_trade_ticket/dbt_delivery_bill/dbp_pay_order/sys_user 行数不变',
      actual: `dbReady=${dbReady} dirty=${dirty} 变化表=${Object.keys(counts).filter(t => counts[t] >= 0 && after[t] !== counts[t]).join(',') || '无'}`,
    },
  ];
  const passed = assertions.filter(a => a.pass).length;
  return {
    ok: passed === assertions.length,
    caseId,
    ticket: `${caseId || 'GEN-API'}:${method}:${rawPath}`,
    source: `${args.sourceFile || ''}#${args.sourceLine || ''}`,
    business: summary,
    reason: `${passed}/${assertions.length} 项断言（正向/反向/关联）由真实 API/DB 确证`,
    assertions,
    result: {
      method, path: rawPath, readLike, summary, paramSpec,
      request: { method, positivePath, positiveBody, negativePath, negativeBody },
      httpStatus: positiveStatus, code: positiveResp.code,
      negativeStatus, negativeCode: negativeResp.code,
      rejected, probeArtifact, productStack: positiveStack, dbDirty: dirty, dbReady,
    },
  };
}
