// 抓取「零檬软件测试+AI知识库全栈版」全部页面正文，存入测试平台外部知识库
// 用法：node tools/crawl_limeng_kb.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// tools -> knowledge-haitian -> qa -> workspace root
const ROOT = path.resolve(HERE, '../../..');
const require2 = createRequire(path.resolve(ROOT, 'qa/caselib/package.json'));
const pw = require2('playwright-core');

const OUT_DIR = path.resolve(ROOT, 'qa/knowledge-haitian/external-kb/limeng/pages');
const TREE_FILE = path.resolve(ROOT, '.tmp_out/wiki_full_tree.json');
const SPACE = '7507825034247733267';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const slug = s => String(s || 'untitled').replace(/[\\/:*?"<>|\s🔥💰🧭🍋🤖💥✴️🔐⚛️💻🗜️⬇️🌟🔱🧿🪵❗️📘]/g, '').slice(0, 60) || 'untitled';

const tree = JSON.parse(fs.readFileSync(TREE_FILE, 'utf8'));
fs.mkdirSync(OUT_DIR, { recursive: true });

const done = new Set(fs.readdirSync(OUT_DIR).map(f => f.split('__')[0]).filter(x => /^[A-Za-z0-9]{20,}$/.test(x)));
const tokens = Object.keys(tree).filter(t => !done.has(t));
console.log(`total=${Object.keys(tree).length} done=${done.size} todo=${tokens.length}`);

const browser = await pw.chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', viewport: { width: 1440, height: 1200 } });
const page = await ctx.newPage();
await page.goto(`https://kxfgae3nvd.feishu.cn/wiki/${tokens[0] || 'SPQlwL7ktiWpmukLyYncFm12nlh'}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(6000);

let ok = 0, empty = 0, fail = 0;
for (const tok of tokens) {
  const meta = tree[tok] || {};
  const title = meta.title || tok;
  const url = `https://kxfgae3nvd.feishu.cn/wiki/${tok}`;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4500);
    const text = await page.evaluate(() => {
      const doc = document.querySelector('.rendered-docx') || document.querySelector('[class*=docx-page]') || document.body;
      const t = (doc.innerText || '').replace(/\n{3,}/g, '\n\n');
      return t;
    });
    const cleaned = String(text)
      .split('登录/注册')[1] || String(text); // 去掉侧边栏与导航（正文在「登录/注册」之后）
    const body = cleaned.replace(/帮助中心\s*快捷键\s*评论（\d+）[\s\S]*$/, '').trim();
    const isDocx = (meta.obj_type ?? 22) === 22;
    const header = `# ${title}\n\n- 来源: ${url}\n- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）\n- 抓取时间: ${new Date().toISOString()}\n- 节点类型: obj_type=${meta.obj_type ?? '?'}${isDocx ? '' : '（非文档页，内容可能有限）'}\n\n`;
    const content = body.length > 200 ? body : String(text).trim();
    const fname = `${tok}__${slug(title)}.md`;
    fs.writeFileSync(path.join(OUT_DIR, fname), header + (content.length > 200 ? content : '（页面未渲染出正文，可能是视频/附件/权限页）') + '\n');
    if (content.length > 200) ok++; else empty++;
    console.log(`OK ${ok + empty}/${tokens.length} ${title.slice(0, 40)} len=${content.length}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${tok} ${title.slice(0, 40)}: ${String(e.message).slice(0, 100)}`);
  }
}
fs.writeFileSync(path.resolve(ROOT, '.tmp_out/crawl_limeng_summary.json'), JSON.stringify({ total: Object.keys(tree).length, ok, empty, fail, at: new Date().toISOString() }, null, 1));
console.log(`DONE ok=${ok} empty=${empty} fail=${fail}`);
await browser.close();
