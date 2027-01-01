// layer 枚举仅 unit/api/ui——C5 改用 type=可用性/兼容/性能（schema 枚举内）+ tags 表达「不进自动执行」
import fs from 'node:fs';
import path from 'node:path';
const files = fs.readdirSync('cases/formal').filter(f => f.endsWith('.yaml'));
let n = 0;
for (const f of files) {
  const p = path.join('cases/formal', f);
  let t = fs.readFileSync(p, 'utf8');
  if (!/^layer: manual/m.test(t)) continue;
  const orig = t;
  t = t.replace(/^layer:/s*manual/m, 'layer: ui');
  // tags 已有 [非功能参考, 不进自动执行, ...]（执行集按 tags+前缀双过滤）
  if (t !== orig) { fs.writeFileSync(p, t, 'utf8'); n++; }
}
console.log('layer 还原 ui =', n, '条；执行集剔除改由 tags[非功能参考]+前缀规则承载（kb_all_cases 已按前缀剔除）');
