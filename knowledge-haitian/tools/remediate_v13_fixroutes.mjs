import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
let n = 0;
for (const f of fs.readdirSync(DIR).filter(x => x.endsWith('.yaml'))) {
  const p = path.join(DIR, f);
  let lines = fs.readFileSync(p, 'utf8').split('\n');
  const out = [];
  let prev = false;
  for (const l of lines) {
    if (/^routes:\s*\[[^\]]*\]\s*$/.test(l)) { prev = true; out.push(l); continue; }
    if (prev && /^\s+-\s+\S/.test(l)) { n += 1; continue; }
    if (l.trim() !== '') prev = false;
    out.push(l);
  }
  const t = out.join('\n');
  if (t !== lines.join('\n')) fs.writeFileSync(p, t, 'utf8');
}
console.log('orphanRemoved', n);
