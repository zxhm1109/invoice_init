#!/usr/bin/env node
// AITF 流程收口守卫（WorkBuddy PreToolUse hook）· v2 阶段感知
// 作用：强制测试执行经 AITF 轮次闸门，同时允许「需求分析 / 用例编写阶段」进入被测系统做只读信息采集。
// 规则：
//   1. 仅审视 Bash / PowerShell 命令文本；
//   2. 正规入口直接放行：bin/aitf.mjs 任意子命令（含受控只读采集 `aitf.mjs probe`）、refresh_auth.mjs 登录态刷新；
//   3. 纯文本读取（grep/cat/git diff 等）不拦截；
//   4. 访问被测环境（被测 API 域名 / 测试库主机 / mysql 连接 / 业务接口路径 / 认证令牌文件）时按轮次阶段裁决：
//      - 最近轮次处于「执行前阶段」（WAIT_ANALYSIS_REVIEW / WAIT_CASE_REVIEW / REWORK）：
//        只读采集（HTTP GET / SQL SELECT·SHOW·DESC·EXPLAIN 等）放行并记审计；写操作仍拒绝；
//      - 其余阶段（READY / EXECUTING / WAIT_REPORT_REVIEW / ARCHIVED 或无轮次）：除正规入口外一律拒绝；
//   5. 每次判定写审计日志 hooks/guard-audit.log，便于复盘。
//
// 反复被拦的根因与正门：
//   需求分析/用例设计阶段必须先看清被测系统的真实菜单、表单字段、接口契约、库里真源，
//   否则用例只能靠猜。过去这一步靠临时脚本（node /tmp/xxx.mjs、curl、mysql），命令文本不含正规入口特征，
//   于是反复撞上第 4 条被拦。守卫拦得对，错在没给只读采集留正门——现已补上：
//     node bin/aitf.mjs probe --root=<root> --id=<轮次> --action=<动作> --arg k=v
//   该命令命中第 2 条白名单直接放行，但它自己内部会做更严的校验（阶段白名单 + 只读硬约束 + 审计留痕），
//   所以这是「补正门」，不是「开后门」。执行期的写操作仍然只能由 aitf.mjs execute 驱动的受控片段完成。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(here, 'guard-audit.log');

function audit(line) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`, 'utf8'); } catch {}
}

const deny = (reason) => {
  const out = {
    continue: false,
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
  process.stdout.write(JSON.stringify(out));
  process.stderr.write(reason);
  audit(`DENY ${reason.replace(/\n/g, ' ').slice(0, 300)}`);
  process.exit(2);
};

function safeDirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
}

// 发现轮次：从输入 cwd 向上 4 层找 qa/*/campaigns/*/state.json；兜底用 hook 所在仓库的 ../qa
function discoverCampaigns(cwd) {
  const bases = new Set();
  let d = cwd || process.cwd();
  for (let i = 0; i < 5 && d; i++) {
    bases.add(d);
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  bases.add(path.resolve(here, '..', '..')); // framework 的同级目录（如 spaces/<id>）
  const found = [];
  const seen = new Set();
  for (const base of bases) {
    const qa = path.join(base, 'qa');
    for (const kb of safeDirs(qa)) {
      const croot = path.join(qa, kb, 'campaigns');
      for (const c of safeDirs(croot)) {
        const sp = path.join(croot, c, 'state.json');
        if (seen.has(sp) || !fs.existsSync(sp)) continue;
        seen.add(sp);
        try {
          const stat = fs.statSync(sp);
          const s = JSON.parse(fs.readFileSync(sp, 'utf8'));
          found.push({ file: sp, id: s.id || c, stage: s.stage, mtime: stat.mtimeMs });
        } catch {}
      }
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime);
}

const PRE_EXEC_STAGES = new Set(['INTAKE', 'WAIT_ANALYSIS_REVIEW', 'WAIT_CASE_REVIEW', 'REWORK']);

// 写操作特征（HTTP 非 GET / SQL 非查询）
const WRITE_SIGNALS = [
  /curl[^\n]*\s(-X|--request)\s*['"]?(POST|PUT|PATCH|DELETE)\b/i,
  /curl[^\n]*\s(-d|--data|--data-raw|--data-binary|-F|--form)\b/i,
  /Invoke-(RestMethod|WebRequest)[^\n]*-Method\s*['"]?(Post|Put|Patch|Delete)\b/i,
  /\bfetch\s*\([^)]*\{[^}]*method\s*:\s*['"`](POST|PUT|PATCH|DELETE)/i,
  /\bmethod\s*:\s*['"](POST|PUT|PATCH|DELETE)['"]/i,
  /\btype\s*:\s*['"](POST|PUT|PATCH|DELETE)['"]/i,
  /\b(INSERT\s+INTO|UPDATE\s+[`\w.]+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|TRUNCATE\b|CREATE\s+TABLE|REPLACE\s+INTO)\b/i,
];

let raw = '';
for await (const chunk of process.stdin) raw += chunk;
let input;
try { input = JSON.parse(raw); } catch { process.exit(0); }

const tool = String(input.tool_name || '');
const cmd = String(input.tool_input?.command || '');
if (!/Bash|PowerShell|Shell/i.test(tool) || !cmd.trim()) process.exit(0);

// 正规入口：AITF CLI（start/review/execute/resume/report/archive/...）与登录态刷新
if (/bin[\\/]aitf\.mjs/.test(cmd)) { audit('ALLOW aitf-cli'); process.exit(0); }
if (/refresh_auth\.mjs/.test(cmd)) { audit('ALLOW refresh-auth'); process.exit(0); }

// 纯文本读取（读源码/读证据/查 git 历史）豁免：命令中不出现任何网络/数据库/脚本执行动作即放行。
const EXEC_ACTION = /\bfetch\s*\(|curl\s|wget\s|Invoke-(RestMethod|WebRequest)|\bmysql\b|createConnection\s*\(|writeFile|appendFile|\bnode\s+(?!-v|--version)[-\w./:"']|\bpython\b|\bpy\s|\bnpm\s|\bnpx\s/i;
const isReadonly = !EXEC_ACTION.test(cmd);

// 本地只读审计：脚本仅读取本地 JSON/源码/证据（无网络、无 DB、无子进程、无写文件），
// 即使命令文本里出现接口路径或认证文件名，也没有触碰被测环境，不应误拦。
const LOCAL_READ_ONLY = /\b(open\(|readFileSync|json\.load|read_text|JSON\.parse|require\(|import\s+\{|console\.log|print\()/i;
const ENV_IO_ACTION = /\bfetch\s*\(|curl\s|wget\s|Invoke-(RestMethod|WebRequest)|\brequests\.|urllib|axios|mysql2?|createConnection\s*\(|pymysql|sqlalchemy|child_process|spawn\s*\(|execSync|execFile|writeFile|appendFile|unlink|rmSync|mkdirSync/i;
const localAudit = !ENV_IO_ACTION.test(cmd) && LOCAL_READ_ONLY.test(cmd);

// 被测环境访问特征
const TARGETS = [
  { re: /public\.inner\.ai-xinke\.com/i, why: '被测环境 API/Web 域名' },
  { re: /192\.168\.1\.20/, why: '测试库主机' },
  { re: /mysql2?\s*\/?\s*promise|createConnection\s*\(|mysql\s+-[uph]|mysql\s+--/i, why: '数据库直连' },
  { re: /\/huanghe\//i, why: '业务接口路径 /huanghe/' },
  { re: /haitian_auth\.json/i, why: '被测环境认证令牌文件' },
];
const hit = TARGETS.find(t => t.re.test(cmd));
if (!hit) process.exit(0);
if (isReadonly || localAudit) { audit(`ALLOW readonly${localAudit ? '-local-audit' : ''}`); process.exit(0); }

const latest = discoverCampaigns(String(input.cwd || ''));
const active = latest[0];
const probing = !!active && PRE_EXEC_STAGES.has(active.stage);

if (probing) {
  const writeHit = WRITE_SIGNALS.find(re => re.test(cmd));
  if (!writeHit) {
    audit(`ALLOW probe-read stage=${active.stage} campaign=${active.id} hit=${hit.why}`);
    process.exit(0);
  }
  deny(
    `[AITF_GUARD] 已拦截：当前轮次 ${active.id} 处于 ${active.stage}（需求分析/用例编写阶段），` +
    `写操作（${writeHit.source.slice(0, 60)}）属于测试执行。\n` +
    `本阶段只允许只读采集，且请走正门（不要写临时探测脚本）：\n` +
    `  node bin/aitf.mjs probe --root=<root> --id=${active.id} --action=<动作> --arg k=v\n` +
    `  （只读硬约束：HTTP 仅 GET/HEAD/OPTIONS，SQL 仅 SELECT/SHOW/DESC/EXPLAIN；产物与审计自动落 0-analysis/probe/）\n` +
    `继续推进的完整路径（不要重复尝试被拦命令）：\n` +
    `1) 完成需求分析/用例设计并跑 L0：node bin/aitf.mjs review --root=<root> --id=${active.id} --kind=cases；\n` +
    `2) 起审核页由用户在页面放行 cases 闸门：node bin/aitf.mjs serve --root=<root>（终端 approve 已停用）；\n` +
    `3) node bin/aitf.mjs execute --root=<root> --id=${active.id}（受控执行，片段内的写操作此时放行）。`
  );
}

deny(
  `[AITF_GUARD] 已拦截流程外直接访问被测环境（命中：${hit.why}；当前阶段：${active ? `${active.id}/${active.stage}` : '无轮次'}）。\n` +
  '轮次外直接调接口/查库一律禁止（含 node -e、curl、mysql 客户端、临时探测脚本）。\n' +
  '正确做法——按你要做的事选一条正门（不要重复尝试被拦命令）：\n' +
  '· 需求分析/用例设计阶段要看被测系统的真实菜单、字段、接口、库里数据 → 用受控只读采集：\n' +
  `    node bin/aitf.mjs probe --root=<root> --id=${active ? active.id : '<id>'} --action=<动作> --arg k=v\n` +
  '    （须存在轮次且处于 INTAKE/WAIT_ANALYSIS_REVIEW/WAIT_CASE_REVIEW/REWORK；只读硬约束 + 全量审计留痕）\n' +
  '· 要真正执行测试（发请求、建单、写库）→ 必须走受控执行：\n' +
  '    1) 若尚无轮次：node bin/aitf.mjs start --root=<root> --id=<id> --title=<标题> --text=<需求> --source=<真源文件>；\n' +
  '    2) node bin/aitf.mjs next --root=<root> --id=<id>（需求分析/用例设计）；\n' +
  '    3) 起审核页由用户在页面放行 cases 闸门：node bin/aitf.mjs serve --root=<root>（终端 approve 已停用）；\n' +
  `    4) node bin/aitf.mjs execute --root=<root> --id=<id>（受控执行+报告${active ? '' : '；若已有 READY 轮次直接从此步继续'}）。`
);
