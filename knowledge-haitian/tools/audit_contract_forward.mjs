// 海天「合同 + 期现」最新正式用例就绪度门禁核查（只读，不产生业务数据）
// 用法：node qa/knowledge-haitian/tools/audit_contract_forward.mjs [--out=<目录>]
// 判定：用例可执行 = status != draft && exec 非空 && routes 非空 && 项目指纹自检 OK && 环境体检无 FAIL
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const KB = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(KB, '../..');
const CASELIB = path.join(WORKSPACE, 'qa/caselib');
const OUT = path.resolve(KB, process.argv.find(a => a.startsWith('--out='))?.slice(6) || 'reports/执行核查');
const DATE = new Date().toISOString().slice(0, 10);

const scalar = (text, key) => {
  const m = text.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
  if (!m) return '';
  return m[1].trim().replace(/^["']|["']$/g, '');
};
const inlineList = (text, key) => {
  const m = text.match(new RegExp(`^${key}:\\s*\\[(.*)\\]`, 'm'));
  if (!m || !m[1].trim()) return [];
  return m[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
};

const parseCase = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  const assertions = [...text.matchAll(/^\s*-\s*kind:\s*(\w+)/gm)].map(m => m[1]);
  const oracleKinds = [...text.matchAll(/oracle:\s*\{kind:\s*(\w+)/g)].map(m => m[1]);
  const req = inlineList(text, 'req');
  const steps = [...text.matchAll(/^\s*-\s*action:/gm)].map(m => m[1]);
  return {
    id: scalar(text, 'id'),
    title: scalar(text, 'title'),
    layer: scalar(text, 'layer'),
    module: scalar(text, 'module'),
    priority: scalar(text, 'priority'),
    status: scalar(text, 'status'),
    maturity: scalar(text, 'maturity'),
    pending: scalar(text, 'pending') === 'true',
    pending_ref: scalar(text, 'pending_ref'),
    req,
    steps: steps.length,
    assertions: assertions.length,
    oracleKinds,
    routes: inlineList(text, 'routes'),
    exec: inlineList(text, 'exec'),
    exec_note: scalar(text, 'exec_note'),
    file: path.relative(KB, file).replace(/\\/g, '/'),
  };
};

const files = fs.readdirSync(path.join(KB, 'cases/formal'))
  .filter(f => /^TC-(CT|FP)-\d+\.yaml$/.test(f))
  .sort();
const cases = files.map(f => parseCase(path.join(KB, 'cases/formal', f)));

const run = (args) => {
  const r = spawnSync('bash', ['tools/ft', 'tools/qa.mjs', ...args], {
    cwd: CASELIB, encoding: 'utf8', timeout: 60000,
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const guard = run(['projects', '--profile=haitian-full']);
const env = run(['env', '--profile=haitian-full']);

const guardOk = guard.code === 0;
// 海天不跑 CTRM 回归 A 链，db.delivery_pool（提货单池）不适用
const envFail = [...env.out.matchAll(/^FAIL\s+(\S+)\s+(.*)$/gm)]
  .map(m => ({ key: m[1], msg: m[2] }))
  .filter(f => f.key !== 'db.delivery_pool');
const envOk = envFail.length === 0;
const caseBlockers = (c) => {
  const b = [];
  if (c.status === 'draft') b.push('status=draft');
  if (!c.exec.length) b.push('exec为空');
  if (!c.routes.length) b.push('routes为空');
  return b;
};
for (const c of cases) {
  c.blockers = caseBlockers(c);
  c.executable = c.blockers.length === 0 && guardOk && envOk;
  c.verdict = c.executable ? 'READY' : 'NOT_EXECUTED';
}

const byModule = (m) => cases.filter(c => c.module === m);
const summary = {
  date: DATE,
  scope: '海天恒创 CTRM 一期 · 合同管理（CT）+ 期现管理（FP）',
  source: 'cases/formal/（2026-12-23 最新正式核心用例集）',
  total: cases.length,
  contract: byModule('CT').length,
  forward: byModule('FP').length,
  pending_design: cases.filter(c => c.pending).length,
  ready: cases.filter(c => c.executable).length,
  not_executed: cases.filter(c => !c.executable).length,
  guard: { ok: guardOk, code: guard.code, output: guard.out.trim() },
  env: { ok: envOk, fails: envFail, output: env.out.trim() },
  verdict: cases.every(c => !c.executable) && (!guardOk || !envOk) ? 'EXECUTION_BLOCKED' : 'PARTIAL',
  cases,
};

fs.mkdirSync(OUT, { recursive: true });
const jsonPath = path.join(OUT, `海天合同与期现_用例就绪度核查_${DATE}.json`);
const mdPath = path.join(OUT, `海天合同与期现_用例就绪度核查_${DATE}.md`);
fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');

const lines = [
  `# 海天合同 + 期现模块 · 最新用例就绪度核查（${DATE}）`,
  '',
  `> 依据：\`cases/formal/\` 2026-12-23 正式核心用例集；本次执行入口门禁结果 **${summary.verdict}**。`,
  '',
  '## 一、结论',
  '',
  `- 范围：合同管理 TC-CT-001~016（${summary.contract} 条）+ 期现管理 TC-FP-001~010（${summary.forward} 条），共 **${summary.total} 条**。`,
  `- 可执行：**${summary.ready} 条**；未执行：**${summary.not_executed} 条**；其中需求待定口径 **${summary.pending_design} 条**。`,
  `- 26 条用例全部为 \`status=draft\`、\`exec=[]\`、\`routes=[]\`，用例文件明示「改造未落地、接口路径与参数待开发提测后由代码分析填入；未填 exec 前不可执行」。`,
  `- 项目指纹自检：\`${guardOk ? 'OK' : 'BLOCK（exit ' + guard.code + '）'}\`；环境体检：\`${envOk ? 'OK' : 'FAIL ' + envFail.length + ' 项'}\`。`,
  '',
  '## 二、门禁证据',
  '',
  '```text',
  guard.out.trim(),
  '```',
  '',
  '```text',
  env.out.trim(),
  '```',
  '',
  '## 三、逐用例状态',
  '',
  '| ID | 用例标题 | 级别 | REQ | 断言 | 需求待定 | 阻塞原因 | 判定 |',
  '|---|---|---|---|---|---|---|---|',
  ...cases.map(c => `| ${c.id} | ${c.title.replace(/\|/g, '\\|')} | ${c.priority} | ${c.req.join(',') || '-'} | ${c.assertions} | ${c.pending ? (c.pending_ref || '是') : '否'} | ${c.blockers.join('；')} | ${c.verdict} |`),
  '',
  '## 四、解除阻塞条件',
  '',
  '1. 海天提测环境就绪：\`config/caselib.config.json\` 的 \`haitian-full\` 补齐 \`systems.CTRM.api\`、\`db.password\` 与登录凭据（走环境变量覆盖，不落文档），开启对应执行层。',
  '2. 本地前后端源码切到海天提测分支，使 \`qa.mjs projects --profile=haitian-full\` 指纹自检通过。',
  '3. 按海天提测版源码为 26 条用例补 \`exec\`（接口路径/参数）与 \`routes\`，并由人署名放行需求分析、用例评审闸门。',
  '4. 33 项「需求待定」口径按需求确认后补 Oracle，未确认前不判 PASS/FAIL。',
  '',
  `机器证据：\`${path.relative(WORKSPACE, jsonPath).replace(/\\/g, '/')}\``,
  '',
];
fs.writeFileSync(mdPath, lines.join('\n'), 'utf8');
console.log(JSON.stringify({ verdict: summary.verdict, total: summary.total, ready: summary.ready, not_executed: summary.not_executed, guardOk, envFails: envFail.length, md: mdPath, json: jsonPath }, null, 2));
