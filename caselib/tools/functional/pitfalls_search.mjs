// ============================================================================
// 陷阱库检索（脚本化，替代模型 grep 整个 50KB pitfalls.md 再读上下文）
//   用法：
//     bash tools/ft tools/functional/pitfalls_search.mjs <关键词...>   # 检索（多个词 AND）
//     bash tools/ft tools/functional/pitfalls_search.mjs --show=90      # 查看第 90 条全文
//     bash tools/ft tools/functional/pitfalls_search.mjs --list         # 列出全部条目标题
// 条目标识：#NN（编号条目）或 段名-序号（未编号的旧条目）
// ============================================================================
import fs from 'fs';
import path from 'path';

const SKILL = 'C:/Users/admin1/.workbuddy/skills/funong-ctrm-qa-scenario-design/references/pitfalls.md';
const ARG = process.argv.slice(2);
const showArg = ARG.find(a => a.startsWith('--show='));
const listAll = ARG.includes('--list');

if (!fs.existsSync(SKILL)) { console.error(`陷阱库不存在：${SKILL}`); process.exit(2); }
const lines = fs.readFileSync(SKILL, 'utf8').split('\n');

// 解析：段落标题 + 条目（## #NN 优先，其次 N. **标题**：正文）
const entries = [];
let section = '';
let cur = null;
const flush = () => { if (cur) { entries.push(cur); cur = null; } };
lines.forEach((line, i) => {
  const h2 = line.match(/^## (.+)$/);
  if (h2 && !line.startsWith('###')) {
    flush();
    const num = h2[1].match(/^#(\d+)\s+(.+)$/);
    if (num) { cur = { key: `#${num[1]}`, no: Number(num[1]), section: '编号条目', title: num[2].trim(), body: [], line: i + 1 }; }
    else section = h2[1].trim();
    return;
  }
  const item = line.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s*[：:]?\s*(.*)$/);
  if (item) {
    flush();
    cur = { key: `${section}-${item[1]}`, no: Number(item[1]), section, title: item[2].trim(), body: [item[3]], line: i + 1 };
    return;
  }
  if (cur) cur.body.push(line);
});
flush();
entries.forEach(e => { e.text = `${e.title}\n${e.body.join('\n')}`.trim(); });

if (listAll || (!ARG.length)) {
  let sec = '';
  for (const e of entries) {
    if (e.section !== sec) { sec = e.section; console.log(`\n## ${sec}`); }
    console.log(`  ${String(e.key).padEnd(24)} ${e.title}`);
  }
  console.log(`\n共 ${entries.length} 条。检索：pitfalls_search.mjs <关键词>；全文：--show=<key>`);
  process.exit(0);
}

if (showArg) {
  const key = showArg.split('=')[1];
  const e = entries.find(x => x.key === key || x.key === `#${key}` || x.title.includes(key));
  if (!e) { console.error(`未找到条目 ${key}`); process.exit(1); }
  console.log(`\n【${e.key}】${e.section}（pitfalls.md:${e.line}）\n${e.text}\n`);
  process.exit(0);
}

const words = ARG.filter(a => !a.startsWith('--')).map(w => w.toLowerCase());
const hits = entries.filter(e => words.every(w => e.text.toLowerCase().includes(w)));
console.log(`命中 ${hits.length} 条（关键词：${words.join(' + ')}）\n`);
for (const e of hits) {
  const body = e.text.replace(/\s+/g, ' ');
  console.log(`【${e.key}】${e.section}  pitfalls.md:${e.line}`);
  console.log(`  ${body.slice(0, 240)}${body.length > 240 ? '…' : ''}\n`);
}
if (!hits.length) console.log('无命中：换更短的关键词（如「NPE」「contract/query」「提货单」），或 --list 看全部标题');
console.log(`全文：--show=<key>；文件：${path.basename(SKILL)}`);
