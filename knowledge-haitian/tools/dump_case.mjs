import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'cases/formal');
const ids = process.argv.slice(2);
for (const id of ids) {
  const p = path.join(DIR, id + '.yaml');
  if (!fs.existsSync(p)) { console.log('=== ' + id + ' [MISSING] ==='); continue; }
  const t = fs.readFileSync(p, 'utf8');
  console.log('=== ' + id + ' ===');
  for (const l of t.split('\n')) {
    if (/^(title:|- action:|  - action:|    expr:|  - kind:|    oracle:|status:|pending:|pending_ref:|exec_note:|retired)/.test(l)) console.log(l.slice(0, 320));
  }
}
