import fs from 'node:fs';
const files = fs.readdirSync('cases/formal').filter(f => f.endsWith('.yaml'));
let active = 0, retired = 0;
for (const f of files) {
  const t = fs.readFileSync('cases/formal/' + f, 'utf8');
  const st = (t.match(/^status:/s*"?(/w+)"?/m) || [])[1];
  if (st === 'retired') retired++; else active++;
}
console.log('formal: 有效', active, '退役', retired, '（人读版声称 362 有效 → 现差', 362 - active, '条，含本轮退役 6 条）');
