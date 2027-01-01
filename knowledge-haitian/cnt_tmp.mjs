import fs from 'node:fs';
const byMod = {};
const files = fs.readdirSync('cases/formal').filter(f => f.endsWith('.yaml'));
for (const f of files) {
  const t = fs.readFileSync('cases/formal/' + f, 'utf8');
  const st = (t.match(/^status:/s*"?(/w+)"?/m) || [])[1];
  if (st === 'retired') continue;
  const mod = (t.match(/^module:/s*"?([A-Z]+)"?/m) || [])[1] || '?';
  byMod[mod] = (byMod[mod] || 0) + 1;
}
const total = Object.values(byMod).reduce((a, b) => a + b, 0);
console.log('formal 有效(非退役):', total, '| 人读版声称 362 →', total === 362 ? '✓一致' : '✗差 ' + (total - 362));
console.log('byMod:', JSON.stringify(byMod));
// 断言粒度问题用例：含多条断言但步骤 ui 全 unresolved 的（诊断员指出的问题模式）
let looseAssert = 0;
for (const f of files) {
  const t = fs.readFileSync('cases/formal/' + f, 'utf8');
  if ((t.match(/^status:/s*"?(/w+)"?/m) || [])[1] === 'retired') continue;
  const asserts = (t.match(/expr:/g) || []).length;
  const steps = (t.match(/- action:/g) || []).length;
  if (asserts >= 3 && steps <= 2) looseAssert++;
}
console.log('断言多而步骤≤2 的用例（粒度风险模式）:', looseAssert);
