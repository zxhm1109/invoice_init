import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.yaml')).sort();
const docs = files.map(f => ({ file: f, id: f.replace(/\.yaml$/, ''), text: fs.readFileSync(path.join(DIR, f), 'utf8') }));
const active = docs.filter(d => !/^status:\s*retired/m.test(d.text));
const retired = docs.filter(d => /^status:\s*retired/m.test(d.text));
const A = new Map(active.map(d => [d.id, d.text]));

const pats = [
  ['控件真源未匹配', /【控件真源未匹配，待补真实控件】/g],
  ['生效后后', /生效后后/g],
  ['质检单', /质检单/g],
  ['stockhouse_id', /stockhouse_id/g],
  ['stack_no', /stack_no/g],
  ['enable_stack_coa', /enable_stack_coa/g],
  ['电子合同模板', /电子合同.*模板|模板.*生成.*PDF|生成未签署|未签署 PDF|选模板/g],
  ['应收台账', /应收台账/g],
  ['豆粕', /豆粕/g],
  ['多晶硅', /多晶硅/g],
  ['文档中心下线', /文档中心[^。；\n]{0,20}(下线|移除|不测)/g],
  ['文档中心', /文档中心/g],
  ['OA未归档可直接审核', /OA\s*未归档[^。\n]{0,30}可直接审核|可直接审核通过/g],
  ['双审批', /双审批/g],
  ['2‰', /2‰/g],
  ['旧含税手数', /1\s*-\s*tax_rate/g],
  ['exchange_code', /exchange_code/g],
  ['price_source_type', /price_source_type/g],
  ['quality', /quality/g],
  ['bank-satement', /bank-satement/g],
  ['/contract/sale/list', /\/contract\/sale\/list/g],
  ['/contract/purchase/list', /\/contract\/purchase\/list/g],
  ['/contract/sale/reverse', /\/contract\/sale\/reverse/g],
  ['/ftrm/', /\/ftrm\//g],
  ['/setting/', /\/setting\//g],
  ['D-xx', /\bD-\d{2}\b/g],
  ['exploratory', /exploratory/g],
  ['layer: ui', /^layer:\s*ui\s*$/gm],
  ['layer: api', /^layer:\s*api\s*$/gm],
  ['status: draft', /^status:\s*draft\s*$/gm],
  ['status: executable', /^status:\s*executable\s*$/gm],
  ['需求总表', /需求总表/g],
];

console.log('=== BASIC ===');
console.log(JSON.stringify({ formalTotal: docs.length, active: active.length, retired: retired.length }, null, 2));

console.log('\n=== PATTERN COUNTS (active formal only) ===');
for (const [label, re] of pats) {
  let count = 0, nDocs = 0;
  const docHits = [];
  for (const d of active) {
    const m = d.text.match(re);
    if (m) {
      count += m.length;
      nDocs += 1;
      docHits.push(`${d.id}:${m.length}`);
    }
  }
  console.log(`${label}: ${count} hits / ${nDocs} docs` + (nDocs <= 20 ? ` | ${docHits.join(', ')}` : ` | top: ${docHits.slice(0, 8).join(', ')}`));
}

console.log('\n=== D-xx DETAIL ===');
const dmap = new Map();
for (const d of active) {
  const m = d.text.match(/\bD-\d{2}\b/g) || [];
  for (const k of new Set(m)) {
    if (!dmap.has(k)) dmap.set(k, []);
    dmap.get(k).push(d.id);
  }
}
console.log([...dmap.entries()].sort().map(([k, v]) => `${k}(${v.length}): ${v.join(',')}`).join('\n'));

console.log('\n=== REPORT NAMED CASES ===');
const named = ['TC-CT-019','TC-CT-015','TC-CT-012','TC-CT-010','TC-CT-003','TC-CT-006','TC-CU-029','TC-CU-027','TC-CU-001','TC-CU-005','TC-CU-014','TC-CU-016','TC-CU-023','TC-FP-006','TC-FP-028','TC-FP-004','TC-FP-013','TC-FP-027','TC-FP-018','TC-DH-052','TC-DH-001','TC-DH-009','TC-DH-026','TC-DH-010','TC-DH-013','TC-DH-019','TC-DH-027','TC-DH-011','TC-ST-001','TC-ST-003','TC-ST-004','TC-ST-007','TC-ST-008','TC-ST-011','TC-ST-012','TC-ST-016','TC-ST-022','TC-ST-025','TC-ST-027','TC-ST-029','TC-ST-033','TC-ST-034','TC-ST-035','TC-ST-061','TC-ST-062','TC-ST-063','TC-BL-029','TC-BL-006','TC-BL-009','TC-BL-010','TC-BL-014','TC-BL-017','TC-BL-020','TC-BL-023','TC-BL-027','TC-MD-026','TC-MD-005','TC-MD-020','TC-MD-012','TC-MD-025','TC-SY-019','TC-SY-017','TC-SY-014','TC-SY-004','TC-SY-006A','TC-SY-006B','TC-SY-007','TC-WL-016','TC-IN-007','TC-IN-020','TC-RG-003','TC-RG-013','TC-E2E-01','TC-E2E-04','TC-E2E-07','TC-E2E-08','TC-CP-09','TC-REL-01','TC-REL-06','TC-PERF-01','TC-A11Y-01'];
for (const id of named) {
  const t = A.get(id);
  if (!t) { console.log(`${id}: [NOT IN ACTIVE FORMAL]`); continue; }
  const layer = (t.match(/^layer:\s*(.+)$/m) || [])[1] || '';
  const status = (t.match(/^status:\s*(.+)$/m) || [])[1] || '';
  const prio = (t.match(/^priority:\s*(.+)$/m) || [])[1] || '';
  const ds = [...new Set(t.match(/D-\d{2}/g) || [])].join(',');
  console.log(`${id}: layer=${layer} status=${status} prio=${prio} D=${ds}`);
}
