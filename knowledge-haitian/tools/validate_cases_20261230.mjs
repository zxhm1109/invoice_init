// 2026-12-30 用例资产全量校验：YAML 解析 + case.v3 schema 核对 + 退役一致性 + 旧口径残留
// 用法：node tools/validate_cases_20261230.mjs
import fs from 'node:fs';
import path from 'node:path';
import { parseYaml } from '../../../ai-test-framework/core/yamlite.mjs';

const KB = process.cwd();
const schema = JSON.parse(fs.readFileSync(path.join(KB, 'schemas/case.v3.schema.json'), 'utf8'));
const DIRS = ['cases/formal', 'cases/unit', 'cases/contract', 'cases/generated'];
const STRICT = new Set(['cases/formal', 'cases/unit', 'cases/contract']);

const OLD_PATTERNS = [
  ['双审批', /完成\s*OA\s*与页面双审批|完成双审批|双审批未全部通过前|双审批通过后|双审批通过/],
  ['页面审批生效', /页面审批通过(?!前合同保持待生效)/],
  ['旧含税手数', /\(1\s*-\s*tax_rate\)|1-tax_rate/],
  ['部分成交', /「部分成交」中间态为合法|存在部分成交状态/],
  ['调拨单独立', /调拨单独立入口|沿用原调拨单|ref_biz_type 仅 1 提货订单 \/ 2 调拨单/],
  ['垛位/垛位开关', /enable_stack_coa|stack_no\/target_stack_no/],
  ['合并付款同客户', /合并付款主体\/客户\/币种不一致返回 400/],
  ['草案占位', /场景覆盖差异扫描补充草案/],
  ['oracle布尔', /oracle:\s*true/],
];

const report = { at: new Date().toISOString(), dirs: {}, errors: [], oldResidual: [], retired: 0, activeOrDraft: 0 };
const enums = Object.fromEntries(Object.entries(schema.properties).filter(([, v]) => v.enum).map(([k, v]) => [k, new Set(v.enum)]));

for (const dir of DIRS) {
  const files = fs.readdirSync(path.join(KB, dir)).filter(f => f.endsWith('.yaml')).sort();
  const counts = { total: files.length, parseFail: 0, schemaFail: 0, retired: 0, status: {}, layers: {}, modules: {} };
  for (const f of files) {
    const rel = `${dir}/${f}`;
    const text = fs.readFileSync(path.join(KB, rel), 'utf8');
    let y;
    try { y = parseYaml(text); } catch (e) {
      counts.parseFail++; report.errors.push({ file: rel, error: `PARSE_FAIL: ${e.message}` }); continue;
    }
    if (!y || typeof y !== 'object') { counts.parseFail++; report.errors.push({ file: rel, error: 'PARSE_EMPTY' }); continue; }
    counts.status[y.status || '(空)'] = (counts.status[y.status || '(空)'] || 0) + 1;
    counts.layers[y.layer || '(空)'] = (counts.layers[y.layer || '(空)'] || 0) + 1;
    counts.modules[y.module || '(空)'] = (counts.modules[y.module || '(空)'] || 0) + 1;
    if (y.status === 'retired') { counts.retired++; report.retired++; }
    else report.activeOrDraft++;

    if (STRICT.has(dir)) {
      const errs = [];
      for (const k of schema.required) if (!(k in y)) errs.push(`MISSING:${k}`);
      for (const [k, set] of Object.entries(enums)) if (k in y && !set.has(y[k])) errs.push(`ENUM:${k}=${y[k]}`);
      if (y.id !== f.replace(/\.yaml$/, '')) errs.push(`ID_MISMATCH:${y.id}`);
      if (!Array.isArray(y.steps) || y.steps.length < 2) errs.push('STEPS_LT2');
      if (!Array.isArray(y.assertions) || y.assertions.length < 1) errs.push('ASSERTIONS_LT1');
      for (const a of (Array.isArray(y.assertions) ? y.assertions : [])) {
        if (!['http', 'body', 'db', 'field', 'ui', 'manual', 'api'].includes(a.kind)) errs.push(`ASSERT_KIND:${a.kind}`);
        if (!a.expr || typeof a.expr !== 'string') errs.push('ASSERT_EXPR_EMPTY');
        if (!a.oracle || typeof a.oracle !== 'object' || !['spec', 'rule', 'baseline', 'exploratory'].includes(a.oracle.kind) || !a.oracle.ref) errs.push('ORACLE_INVALID');
      }
      if (y.status === 'retired' && !y.retired_reason) errs.push('RETIRED_REASON_MISSING');
      if (y.status !== 'retired' && y.retired_reason) errs.push('RETIRED_REASON_ON_ACTIVE');
      if (y.pending === true && !y.pending_ref) errs.push('PENDING_REF_MISSING');
      if (errs.length) { counts.schemaFail++; report.errors.push({ file: rel, error: errs.join('; ') }); }
    } else {
      if (!y.id || !Array.isArray(y.steps) || !Array.isArray(y.assertions)) {
        counts.schemaFail++; report.errors.push({ file: rel, error: 'GENERATED_BASIC_FAIL' });
      }
    }

    if (y.status !== 'retired') {
      for (const [name, re] of OLD_PATTERNS) if (re.test(text)) report.oldResidual.push({ file: rel, pattern: name });
    }
  }
  report.dirs[dir] = counts;
}

// V1.3 语义一致性门禁（active formal：暂缓项残留 / 已定案 D-xx / 过期 pending_ref / REQ 格式）
const UNRESOLVED_D = new Set(['D-03', 'D-04', 'D-09', 'D-11', 'D-15', 'D-18', 'D-21', 'D-29', 'D-30', 'D-31', 'D-36', 'D-39']);
const DEFERRED = [
  ['质检单', /质检单/],
  ['电子合同模板生成', /电子合同.*模板|模板.*生成.*PDF|生成未签署|未签署 PDF|选模板/],
  ['stack_no', /stack_no/],
  ['stockhouse_id', /stockhouse_id/],
  ['enable_stack_coa', /enable_stack_coa/],
  ['控件占位', /【控件真源未匹配/],
  ['生效后后', /生效后后/],
  ['文档中心下线', /文档中心[^。；\n]{0,20}(下线|移除|不测)/],
];
const semantic = { deferredResidue: [], settledDxx: [], stalePendingRef: [], reqPatternFail: [], retiredRefMissing: [] };
for (const f of fs.readdirSync(path.join(KB, 'cases/formal')).filter(x => x.endsWith('.yaml')).sort()) {
  const rel = `cases/formal/${f}`;
  const text = fs.readFileSync(path.join(KB, rel), 'utf8');
  let y;
  try { y = parseYaml(text); } catch { continue; }
  if (y.status === 'retired') {
    if (!y.retired_ref) semantic.retiredRefMissing.push(rel);
    continue;
  }
  for (const [name, re] of DEFERRED) if (re.test(text)) semantic.deferredResidue.push({ file: rel, pattern: name });
  for (const k of new Set(text.match(/\bD-\d{2}\b/g) || [])) if (!UNRESOLVED_D.has(k)) semantic.settledDxx.push({ file: rel, code: k });
  if (y.pending === true && y.pending_ref && /^D-\d{2}$/.test(y.pending_ref) && !UNRESOLVED_D.has(y.pending_ref)) semantic.stalePendingRef.push(rel);
  for (const r of (y.req || [])) if (!/^(REQ-\d{2}-\d{2}|RG-\d{2}|R-[A-Z]{2}-\d{3})$/.test(String(r))) semantic.reqPatternFail.push({ file: rel, req: r });
}
report.semantic = semantic;
const semanticErrors = Object.values(semantic).reduce((n, list) => n + list.length, 0);

const out = path.join(KB, 'evidence/audits/CASE-VALIDATION-20261230.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  dirs: Object.fromEntries(Object.entries(report.dirs).map(([k, v]) => [k, {
    total: v.total, parseFail: v.parseFail, schemaFail: v.schemaFail, retired: v.retired, status: v.status,
  }])),
  errors: report.errors.length,
  semanticErrors,
  semantic: Object.fromEntries(Object.entries(semantic).map(([k, v]) => [k, v.length])),
  errorSamples: report.errors.slice(0, 12),
  oldResidualCount: report.oldResidual.length,
  oldResidual: report.oldResidual.slice(0, 20),
}, null, 2));
if (semanticErrors) process.exitCode = 1;
