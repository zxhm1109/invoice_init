// ============================================================================
// ST 脚本脚手架（脚本化，替代每轮手写 200 行框架 / 复制粘贴旧脚本改）
//   生成 tools/functional/run_commit_<日期>_<名称>.mjs：
//     已含 initRun / CASE_META / R.run / --only 分组骨架 / 用例区 TODO
//   模型只填「用例体」（断言），不再重复搭框架。
// 用法：
//   bash tools/ft tools/functional/scaffold_st.mjs <名称> --sha=<后端sha>
//        [--cases="CM-A|用例名|API,CM-B|用例名|UI,CM-C|用例名|静态"] [--title=...] [--force]
// 例：
//   bash tools/ft tools/functional/scaffold_st.mjs bankcode --sha=96773d20 \
//        --cases="CM-A|bankCode 源码核对|静态,CM-B|创建客户 bankCode 落库|API"
// 生成后：recon --smoke 冒烟 → 填断言 → bash tools/ft <新脚本> → --only=<用例ID> 单组重跑
// ============================================================================
import fs from 'fs';
import path from 'path';
import { HERE, gitInfo } from './ftlib.mjs';
import { repoPath } from '../lib/config.mjs';

const [first, ...rest] = process.argv.slice(2);
// 可选：--type=ut 生成 UT 草稿（node:test 正确骨架，避开 test() 不返回 Promise / test.after 不存在等坑）
const typeArg = (rest.find(x => x.startsWith('--type=')) || '').split('=')[1] || (first === 'ut' ? 'ut' : 'st');
const name = typeArg === 'ut' ? (first === 'ut' ? rest.find(x => !x.startsWith('--')) : first) : first;
if (!name) { console.error('用法: scaffold_st.mjs <名称> --sha=<sha> [--cases="ID|名称|层,..."] [--type=ut]'); process.exit(2); }
const opt = (k, d) => { const a = rest.find(x => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const force = rest.includes('--force');
const sha = opt('sha', gitInfo(repoPath('backend')).sha);
const date = new Date().toISOString().slice(0, 10);
const compact = date.replace(/-/g, '');
const title = opt('title', `${date} 提交功能测试`);
const FE = gitInfo(repoPath('frontend'));

const rawCases = opt('cases', 'CM-A|待填用例名|API,CM-B|待填用例名|UI');
const cases = rawCases.split(',').map(s => s.trim()).filter(Boolean).map((s, i) => {
  const [id, cname, layer] = s.split('|').map(x => (x || '').trim());
  return { id: id || `CM-${String.fromCharCode(65 + i)}`, name: cname || '待填用例名', layer: layer || 'API' };
});
const ids = cases.map(c => c.id).join(', ');
const file = path.join(HERE, 'tools/functional', `run_commit_${compact}_${name}.mjs`);
if (fs.existsSync(file) && !force) {
  console.error(`已存在：${path.relative(HERE, file)}\n如需覆盖加 --force（会用骨架冲掉已有用例体，慎用）`);
  process.exit(1);
}

const quote = (s) => `'${String(s).replace(/'/g, "\\'")}'`;

// ---------- UT 草稿（node:test 正确骨架）----------
if (typeArg === 'ut') {
  const utFile = path.join(HERE, 'tools/ut', `_draft_${name}.mjs`);
  if (fs.existsSync(utFile) && !force) { console.error(`已存在：${path.relative(HERE, utFile)}（--force 覆盖）`); process.exit(1); }
  const utContent = `// ============================================================================
// UT 草稿 · ${name}（由 scaffold_st.mjs --type=ut 生成）
// 定位：验证「单个改动方法的输入输出契约」——一次 HTTP facade 触发 + DB/源码断言，
//       不造业务数据、不串多步流程（多步业务流程是 ST 的职责）。
// 合并：把 test(...) 用例挪进 tools/ut/method_ut.mjs（常驻累积），或先单跑本文件验证。
// 单跑：bash tools/ft tools/ut/_draft_${name}.mjs
// ============================================================================
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { openDb, approx2, num, readSrc } from '../functional/ftlib.mjs';
import { API as apiBase, repoPath, token as cfgToken } from '../lib/config.mjs';

const B = repoPath('backend');
const API = apiBase();
const token = cfgToken();
const H = { token, 'Content-Type': 'application/json;charset=utf-8' };
const call = async (method, path, body) => {
  const opt = { method, headers: H };
  if (body !== undefined) opt.body = JSON.stringify(body);
  const r = await fetch(API + path, opt);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  return { http: r.status, json: j };
};
const { db, q } = await openDb();          // 注意：openDb 返回 {db,q}，不是裸 db
after(async () => { await db.end(); });    // test.after 不存在，必须 import { after }

test('UT-${name}-待填契约（${sha}）', async () => {
  // 方法：<类.方法>（源码 文件:行号）——先 recon --smoke 拿真实响应，再写断言口径
  const rows = await q(\`SELECT id FROM dbt_contract WHERE is_deleted=0 ORDER BY id DESC LIMIT 1\`);
  assert.ok(rows.length > 0, '存在可用样本（无样本如实 skip，禁止造假数据）');
  const r = await call('POST', '/huanghe/<path>', { condition: {} });
  assert.equal(r.http, 200, 'HTTP 200');
  assert.equal(r.json.code, 0, '业务码 0');
  assert.ok(true, 'TODO 换成真实契约断言（字段值/归零/映射/状态）');
});
`;
  fs.writeFileSync(utFile, utContent);
  console.log(`已生成 ${path.relative(HERE, utFile)}`);
  console.log(`下一步：填断言 → bash tools/ft ${path.relative(HERE, utFile).replace(/\\/g, '/')} → 通过后并入 tools/ut/method_ut.mjs`);
  process.exit(0);
}

const metaBlock = cases.map(c => `  {
    id: '${c.id}', short: ${quote(c.name.slice(0, 12))}, layer: '${c.layer}',
    name: ${quote(c.name)},
    api: 'TODO 入口 API（跑 recon --smoke 确认）',
    precondition: 'TODO 前置（数据可重跑，禁用一次性 ID）',
    source: 'TODO 源码文件:行号',
    expected: ['TODO 期望 1', 'TODO 期望 2'],
  },`).join('\n');

const bodyBlock = cases.map(c => `  // ---- ${c.id} ${c.name}（${c.layer}）----
  if (R.want('${c.id}')) {
    R.beginCase('${c.id}', ${quote(c.name)}, '${sha}');
    // TODO 1) 选样：await R.pickXxx() / DB 动态查询，禁止硬编码 ID
    // TODO 2) 触发：const r = await R.post('/huanghe/...', {...}); 或 openUi() 真实点击
    // TODO 3) 断言：R.assert('<${c.id}-1 断言名>', R.ok(r), '期望说明', R.msg(r));
    R.assert('${c.id}-0 占位断言（换成真实断言）', false, '骨架未填：请先 recon --smoke 拿真实响应再写', 'TODO');
  }
`).join('\n');

const content = `// ============================================================================
// 提交功能测试 · ${date}（后端 ${sha} / 前端 ${FE.sha}）
// 本文件由 scaffold_st.mjs 生成，只填「用例体」，框架（initRun/manifest/报告/--only）已就绪。
// 提交点：TODO 逐笔写清 commit → 改动方法 → 影响的业务行为（不信 commit message，看 diff）
// 用法：bash tools/ft ${path.relative(HERE, file).replace(/\\/g, '/')}
//       bash tools/ft ${path.relative(HERE, file).replace(/\\/g, '/')} --only=${cases[0].id}
// 骨架生成后必做：recon --smoke 冒烟 → 填断言 → 全量跑 → 报告落 reports/functional/<日期>/<sha>/<HHmmss>/
// ============================================================================
import { initRun } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs'; // layer=UI 的用例用（headless Chrome 真实点击）

const CASE_META = [
${metaBlock}
];

const R = await initRun({
  script: 'tools/functional/${path.basename(file)}',
  title: ${quote(title)},
  case_meta: CASE_META,
});

await R.run(async () => {
${bodyBlock}});
`;

fs.writeFileSync(file, content);
console.log(`已生成 ${path.relative(HERE, file)}`);
console.log(`用例：${ids}`);
console.log(`下一步：`);
console.log(`  1) 冒烟拿真实响应  bash tools/ft tools/functional/recon.mjs --smoke POST /huanghe/<path> '{"condition":{}}'`);
console.log(`  2) 填用例体（把占位断言换成真实断言，CASE_META 的 api/source/expected 补全）`);
console.log(`  3) 执行            bash tools/ft ${path.relative(HERE, file).replace(/\\/g, '/')}`);
console.log(`  4) 单组重跑        bash tools/ft ${path.relative(HERE, file).replace(/\\/g, '/')} --only=${cases[0].id}`);
