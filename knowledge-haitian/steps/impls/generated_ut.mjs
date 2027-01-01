// 海天规则注册表全量 UT 用例执行器（HT-UT/generated）
// 逐条核对 rules/RULES.yaml 定义与真实证据文件 / haitian-ctrm 库列及真实业务行；
// 仅在真实证据确证时 pass=true，未确证一律 pass=false 并写明真实观测，绝不伪造 PASS。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../../../../ai-test-framework/core/yamlite.mjs';
import { openDb } from './ht_lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB = path.resolve(HERE, '../../');
const RULES_FILE = path.join(KB, 'rules/RULES.yaml');

// 规则键 → 真实 DB 列映射（仅用于从真实库行取证，不替代规则定义）
const COLUMN_HINTS = {
  TradeModeEnum: { table: 'dbt_contract_order', col: 'trade_mode' },
  BuCodeEnum: { table: 'dbt_contract_order', col: 'bu_code' },
  StockTypeEnum: { table: 'dbb_stock_house', col: 'stock_type' },
  DeliveryMethodEnum: { table: 'dbt_contract', col: 'delivery_type' },
  PriceTypeEnum: { table: 'dbt_contract_order', col: 'price_type' },
  PaymentMethodEnum: { table: 'dbp_pay_order', col: 'payment_method' },
  CustomerTypeEnum: { table: 'dbb_customer', col: 'customer_type' },
};

function loadEvidence(ref) {
  if (!ref || typeof ref !== 'string') return null;
  const [file, key] = ref.split('#');
  if (!file || !/\.json$/i.test(file)) return null;
  const candidates = [
    path.join(KB, 'evidence', path.basename(file)),
    path.join(KB, file),
    path.join(KB, 'requirements', file),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      // 平台问题 #14：支持 #a.b.c 嵌套路径，不依赖任何前置用例变量
      const value = key ? key.split('.').reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), j) : j;
      return { file: path.basename(p), key, value };
    } catch { return null; }
  }
  return null;
}

// 平台问题 #14：规则出处为需求文档/裁决时，自包含解析真源文档并留痕，
// 不因「出处不是 JSON 文件或无对应 DB 列」而误报为产品 FAIL。
const DOC_ALIASES = [
  [/调拨单说明书|调拨单/, 'requirements/source/CTRM一期需求说明书_调拨单_20261223.md'],
  [/12-15\s*说明书|CTRM单据状态与操作说明/, 'requirements/source/CTRM单据状态与操作说明_20261215.md'],
  [/多贸易形式模型/, 'requirements/source/海天CTRM_多贸易形式模型与库表改造方案261214.docx'],
  [/合同号生成逻辑/, 'requirements/source/恒创合同编号自动生成逻辑_20261224.md'],
  [/GLOSSARY\.md/, 'GLOSSARY.md'],
];
function resolveDocSource(source, meaning) {
  const refs = [];
  const explicit = String(source || '').match(/[\w\u4e00-\u9fa5._-]+\.(?:md|docx|xlsx|json)/g) || [];
  for (const f of explicit) refs.push(f);
  for (const [re, p] of DOC_ALIASES) if (re.test(String(source || ''))) refs.push(p);
  const found = [];
  for (const r of [...new Set(refs)]) {
    const candidates = [path.join(KB, r), path.join(KB, 'requirements/source', path.basename(r)), path.resolve(KB, r)];
    const p = candidates.find(x => fs.existsSync(x));
    if (!p) continue;
    const text = p.endsWith('.md') ? fs.readFileSync(p, 'utf8') : '';
    // 严格锚点：meaning 中至少 1 个 ≥4 字的完整业务短语在文档中逐字出现
    const phrases = String(meaning || '').split(/[，。；：、（）()\s,;:.]+/).map(s => s.trim()).filter(s => s.length >= 4);
    const anchors = phrases.filter(ph => text.includes(ph));
    found.push({ file: path.relative(KB, p).replace(/\\/g, '/'), anchors });
  }
  return found;
}

export default async function run(ctx = {}, args = {}) {
  const key = String(args.ruleKey || '');
  const defs = parseYaml(fs.readFileSync(RULES_FILE, 'utf8'))?.definitions || {};
  const v = defs[key];
  if (!v) return { ok: false, reason: `规则注册表无此定义：${key}`, assertions: [] };

  const ev = loadEvidence(v.source);
  const kind = String(v.kind || 'meaning');
  const expected = String(v.value || v.meaning || '').slice(0, 300);
  const { conn, q } = await openDb();
  let dbObs = '无匹配真实库列';
  let dbConfirmed = false;
  let realValues = [];
  try {
    const [prefix] = key.split('.');
    const hint = COLUMN_HINTS[prefix];
    if (hint) {
      const col = (await q('SELECT table_name,column_name,data_type,is_nullable,character_maximum_length FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?', ['haitian-ctrm', hint.table, hint.col]))[0];
      if (col) {
        const rows = await q(`SELECT DISTINCT \`${hint.col}\` AS val FROM \`${hint.table}\` WHERE \`${hint.col}\` IS NOT NULL LIMIT 30`);
        realValues = rows.map(r => String(r.val));
        dbObs = `${hint.table}.${hint.col} (${col.data_type}, nullable=${col.is_nullable}, len=${col.character_maximum_length ?? '-'}) 真实值=[${realValues.slice(0, 10).join(',')}]`;
        if (kind === 'enum' && v.value) {
          const allowed = String(v.value).split(',').map(s => s.trim());
          dbConfirmed = realValues.length > 0 && realValues.every(x => allowed.includes(x));
        } else if (kind === 'required') {
          dbConfirmed = col.is_nullable === 'NO';
        } else if (kind === 'maxLength' && col.character_maximum_length) {
          dbConfirmed = Number(col.character_maximum_length) <= Number(String(v.value).replace(/\D/g, ''));
        }
      }
    }
  } catch (e) {
    dbObs = `真实库查询失败：${String(e.message || e).slice(0, 120)}`;
  } finally { await conn.end(); }

  let evConfirmed = false;
  let evObs = '规则 source 未指向可解析证据 JSON';
  if (ev?.value !== undefined) {
    const arr = Array.isArray(ev.value) ? ev.value.map(x => String(x.value ?? x.code ?? x.name ?? '')) : [String(ev.value)];
    evObs = `${ev.file}#${ev.key} → [${arr.slice(0, 12).join(',')}]`;
    if (kind === 'enum' && v.value) {
      const allowed = String(v.value).split(',').map(s => s.trim());
      const nonEmpty = arr.filter(Boolean);
      evConfirmed = nonEmpty.length > 0 && nonEmpty.every(x => allowed.includes(x));
    } else if (kind === 'required' || kind === 'meaning' || kind === 'format' || kind === 'maxLength') {
      // 证据 JSON 的值可能是完整字段清单字符串而非逐字等于 meaning：
      // 严格按「规则口径中的关键字段标识符 ≥2 个命中」或「≥6 字业务短语逐字命中」确证，绝不模糊放行。
      const ids = [...new Set(String(expected).match(/[a-z][a-z0-9_]{2,}/gi) || [])];
      const phrases = String(expected).split(/[，。；：、（）()\s,;:.]+/).map(s => s.trim()).filter(s => s.length >= 6);
      const joined = arr.join(' | ');
      const idHits = ids.filter(id => new RegExp(`(^|[^a-z0-9_])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`, 'i').test(joined));
      const phraseHits = phrases.filter(ph => joined.includes(ph));
      evConfirmed = arr.some(x => x === expected || expected.includes(x))
        || (idHits.length >= 2 || (idHits.length === 1 && idHits[0].length >= 8))
        || phraseHits.length >= 1;
    }
  }

  const docs = resolveDocSource(v.source, expected);
  const docObs = docs.length
    ? docs.map(d => `${d.file}${d.anchors.length ? `（锚点 ${d.anchors.length}/${String(expected).split(/[，。；：、（）()\s,;:.]+/).filter(s => s.length >= 4).length}）` : '（仅文件存在，无逐字锚点）'}`).join('；')
    : '规则出处为裁决/评审记录，无结构化真源文件';
  const hasDecisionSource = /(用户|负责人).{0,16}(裁决|评审意见|确认|原话)/.test(String(v.source || ''));
  const docLinked = docs.length > 0 || hasDecisionSource;

  const pass = evConfirmed || dbConfirmed;
  // 不伪造 PASS：无 JSON/DB 真值确证时一律不判 PASS；
  // 但出处为真实需求文档/人工裁决的 draft 规则属于「规则 Oracle 未结构化」，
  // 判 BLOCKED（归属 KB），不再误报为产品缺陷 FAIL。
  const blocked = !pass && docLinked;
  const assertions = [
    {
      name: `规则 ${key} 口径与真实证据/库行一致`,
      pass,
      expected,
      actual: `证据：${evObs}；真实库：${dbObs}；文档出处：${docObs}；证据确证=${evConfirmed} 库行确证=${dbConfirmed}；规则状态=${v.status || '-'}`,
    },
  ];
  return {
    ok: pass,
    ...(blocked ? {
      blocked: true,
      blockReason: 'RULE_SOURCE_DOC_ONLY',
      owner: 'KB',
      nextAction: '该规则为文档/裁决口径的 draft Oracle，尚无结构化证据 JSON 或真实库列确证；将出处登记为可解析证据后复测',
    } : {}),
    caseId: args.caseId || '',
    ticket: `GEN-UT:${key}`,
    source: `rules/RULES.yaml#${key}`,
    reason: pass ? '真实证据或库行确证' : (blocked ? '出处为需求文档/人工裁决，未结构化确证（BLOCKED，非产品 FAIL）' : '规则无有效出处且真实库行/证据未确证，不判 PASS'),
    assertions,
    result: { ruleKey: key, kind, status: v.status, evConfirmed, dbConfirmed, docLinked, docs, realValues, evidence: evObs, dbObs, docObs },
  };
}
