import fs from 'node:fs';
import path from 'node:path';
const dir = path.resolve('cases/formal');
const canonical = ['routes:', '  - /contract/sale/pricing', '  - /contract/sale/reverse', '  - /contract/purchase/pricing', '  - /contract/purchase/reverse'];
for (const f of fs.readdirSync(dir).filter(x => /^TC-FP-\d+\.yaml$/.test(x))) {
  const p = path.join(dir, f);
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  const out = [];
  let inBlock = false;
  let done = false;
  for (const line of lines) {
    if (/^routes:/.test(line)) {
      if (!done) {
        inBlock = true;
        done = true;
        out.push(...(/^TC-FP-(00[1-9]|01[0-9])\.yaml$/.test(f) ? canonical : ['routes: []]']));
        if (!/^TC-FP-(00[1-9]|01[0-9])\.yaml$/.test(f)) out[out.length - 1] = 'routes: []';
      }
      continue;
    }
    if (inBlock && (/^\s+-\s+\//.test(line) || /^\s*$/.test(line))) continue;
    inBlock = false;
    out.push(line);
  }
  fs.writeFileSync(p, out.join('\n'), 'utf8');
}
console.log('normalized');
