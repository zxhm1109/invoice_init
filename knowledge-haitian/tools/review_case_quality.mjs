// 海天正式用例质量评审脚本（只读，不改用例）
// 用法：node qa/knowledge-haitian/tools/review_case_quality.mjs [CT|FP|ALL]
// 兼容两代格式：旧版 steps/expect 为纯字符串列表；新版 steps 为 - action:、断言在 assertions[].expr
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const prefix = (process.argv[2] || 'ALL').toUpperCase();
const dir = path.join(KB, 'cases/formal');
const files = fs.readdirSync(dir).filter(f => /^TC-(CT|FP)-\d{3}\.yaml$/.test(f))
  .filter(f => prefix === 'ALL' || f.startsWith(`TC-${prefix}-`)).sort();

const scalar = (t, k) => (t.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1] || '';
const bullets = (t, k) => {
  const m = t.match(new RegExp(`^${k}:[ \\t]*\\n((?:  - .*\\n)+)`, 'm'));
  return m ? m[1].trim().split('\n').map(s => s.replace(/^  - /, '').replace(/^"|"$/g, '')) : [];
};
const actions = (t) => [...t.matchAll(/^  - action:\s*"?(.*?)"?$/gm)].map(m => m[1]);
const exprs = (t) => [...t.matchAll(/^    expr:\s*"(.*)"$/gm)].map(m => m[1]);

const rows = files.map(f => {
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  const isV2 = actions(t).length > 0;
  const steps = isV2 ? actions(t) : bullets(t, 'steps');
  const expect = bullets(t, 'expect');
  const expr = exprs(t);
  const assertions = (t.match(/^\s*- kind:/gm) || []).length;
  const oracleKinds = [...t.matchAll(/oracle:\s*\{kind:\s*(\w+)(?:,\s*ref:\s*"([^"]*)")?/g)].map(m => ({ kind: m[1], ref: m[2] || '' }));
  const stepText = steps.join(' ');
  const oracleText = (expect.concat(expr)).join(' ');
  const flags = [];
  const badRefs = oracleKinds.filter(o => o.ref === 'spec' || /^D-\d+$/.test(o.ref)).map(o => o.ref);
  if (badRefs.length) flags.push('PLACEHOLDER_REF');
  if (oracleKinds.some(o => /^§3\.1/.test(o.ref))) flags.push('WRONG_SECTION_REF');
  if (!scalar(t, 'exec') || scalar(t, 'exec') === '[]') flags.push('EXEC_EMPTY');
  if (!scalar(t, 'routes') || scalar(t, 'routes') === '[]') flags.push('ROUTES_EMPTY');
  if (scalar(t, 'status') !== 'verified') flags.push('DRAFT');
  if (assertions === 0) flags.push('NO_ASSERTION');
  if (assertions !== oracleKinds.length) flags.push('ORACLE_COUNT_MISMATCH');
  if (oracleKinds.some(o => o.kind === 'pending')) flags.push('PENDING_ORACLE');
  if (oracleKinds.some(o => !o.ref)) flags.push('ORACLE_REF_MISSING');
  if (expect.length === 0 && expr.length === 0) flags.push('NO_EXPECT_SECTION');
  if (steps.length < 2) flags.push('SINGLE_STEP');
  if (expr.length + expect.length === 1 && (expect[0] || expr[0] || '').length > 45) flags.push('COMPOUND_ASSERTION');
  if (!/接口|POST|GET|PUT|DELETE|huanghe|进入|页面|表单|点击|选择|输入|保存|提交|导出|上传|删除|新建|填写|查询/.test(stepText)) flags.push('ABSTRACT_STEP');
  if (!/拦截|禁止|不可|不得|不允许|校验|失败|空|非法|异常|不生成|不自动/.test(stepText + oracleText)) flags.push('NO_NEGATIVE');
  if (!/dbt_|dbf_|_num|_price|_rate|_amount|_id|status|code|0|1|2|3|%|null|字段|表|账单/.test(oracleText)) flags.push('NON_SPECIFIC_ORACLE');
  if (!/cleanup:\s*测试结束冲销本次生成的单据与数据、恢复初始状态/.test(t)) flags.push('GENERIC_CLEANUP');
  return {
    id: scalar(t, 'id'), title: scalar(t, 'title').replace(/^"|"$/g, ''),
    format: isV2 ? 'v2(action+expr)' : 'v1(bullet+expect)',
    layer: scalar(t, 'layer'), criticality: scalar(t, 'criticality'), status: scalar(t, 'status'),
    pending: scalar(t, 'pending'), req: scalar(t, 'req'),
    steps: steps.length, expect: expect.length + expr.length, assertions,
    oracleKinds: oracleKinds.map(o => o.kind), oracleRefs: oracleKinds.map(o => o.ref),
    pre: bullets(t, 'preconditions').length,
    needs: (t.match(/needs:\s*\[(.*)\]/) || [])[1] || '',
    stepChars: stepText.length, oracleChars: oracleText.length,
    flags,
  };
});

const freq = {};
for (const r of rows) for (const f of r.flags) freq[f] = (freq[f] || 0) + 1;
const okr = {};
for (const r of rows) for (const k of r.oracleKinds) okr[k] = (okr[k] || 0) + 1;
const refKinds = {};
for (const r of rows) for (const k of r.oracleRefs) {
  const c = k.startsWith('reports/') ? '方案文件#锚点' : k.startsWith('§') ? '节号' : k || '(空)';
  refKinds[c] = (refKinds[c] || 0) + 1;
}
const formats = rows.reduce((a, r) => (a[r.format] = (a[r.format] || 0) + 1, a), {});
const layers = rows.reduce((a, r) => (a[r.layer] = (a[r.layer] || 0) + 1, a), {});

const themes = [
  ['必填校验', /必填|校验/], ['付款方式', /付款方式/], ['提货方式', /提货方式/],
  ['银行账户', /银行账户/], ['草稿编辑删除', /草稿.*(编辑|删除)|编辑与删除/],
  ['附件', /附件/], ['OA审批', /OA|双审批|审批/], ['保证金', /保证金/],
  ['拆分/变更', /拆分|变更|移库/], ['定价/点价', /定价|点价|换月|反点价/],
  ['作废/关闭', /作废|关闭/], ['采销独立', /单独创建|不自动生成/],
];
const themeHits = themes.map(([name, re]) => ({
  name, ids: rows.filter(r => re.test(r.title)).map(r => r.id),
})).filter(x => x.ids.length > 1);

const out = {
  at: new Date().toISOString(), scope: `TC-${prefix}-*`, total: rows.length,
  formats, layers, oracleKinds: okr, refKinds, flagFreq: freq, themeOverlap: themeHits, rows,
};
const outFile = path.join(KB, 'evidence/audits/ui/CASE-QUALITY-REVIEW.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(`范围 ${out.scope} · 共 ${rows.length} 条`);
console.log('格式分布:', JSON.stringify(formats), '| 层级:', JSON.stringify(layers));
console.log('Oracle:', JSON.stringify(okr), '| ref 形态:', JSON.stringify(refKinds));
console.log('质量标记:', JSON.stringify(freq));
console.log('主题重叠:');
for (const x of themeHits) console.log(`  ${x.name}: ${x.ids.join(', ')}`);
console.log('逐条:');
for (const r of rows) console.log(`  ${r.id} [${r.format.split('(')[0]}] S${r.steps}/E${r.expect}/A${r.assertions} ${r.flags.join(',') || 'OK'}`);
console.log('证据:', path.relative(process.cwd(), outFile));
