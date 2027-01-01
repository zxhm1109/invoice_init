import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../../../ai-test-framework/core/yamlite.mjs';
const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
const re = /^(REQ-\d{2}-\d{2}|RG-\d{2}|R-[A-Z]{2}-\d{3})$/;
const bad = new Map();
for (const f of fs.readdirSync(DIR).filter(x => x.endsWith('.yaml')).sort()) {
  const y = parseYaml(fs.readFileSync(path.join(DIR, f), 'utf8'));
  if (!y || y.status === 'retired') continue;
  for (const r of (y.req || [])) {
    if (typeof r !== 'string' || !re.test(r)) {
      if (!bad.has(r)) bad.set(r, []);
      bad.get(r).push(f.replace(/\.yaml$/, ''));
    }
  }
}
console.log([...bad.entries()].sort().map(([k, v]) => `${k}(${v.length}): ${v.join(',')}`).join('\n') || 'ALL REQ CODES VALID');
