// CTRM 项目适配器（B3 加固）：argv 数组调用 + 枚举/白名单校验，不做 shell 字符串拼接
// 配置示例：{ "ctrm": { "caselibRoot": "F:/.../qa/caselib" } }
import path from 'node:path';
import { runArgv } from './command.mjs';

const MODES = ['st-only', 'regression-only', 'full'];
const SAFE_ARG = /^[A-Za-z0-9_,.-]{1,128}$/;

export async function runCtrm(ctx, args = {}) {
  const caselib = path.resolve(ctx.root, ctx.config?.ctrm?.caselibRoot || '../qa/caselib');
  if (args.mode && !MODES.includes(args.mode)) {
    return { ok: false, code: 2, error: `非法 mode：${args.mode}（允许：${MODES.join('|')}）` };
  }
  for (const k of ['st', 'only']) {
    if (args[k] && !SAFE_ARG.test(args[k])) {
      return { ok: false, code: 2, error: `非法 ${k} 参数：${args[k]}（仅允许字母数字与 _ , . -）` };
    }
  }
  const mode = args.mode || 'st-only';
  const flag = mode === 'full' ? [] : [`--${mode}`];
  const st = args.st ? [`--st=${args.st}`] : [];
  const only = args.only ? [`--only=${args.only}`] : [];
  // runner 可配置（默认 bash tools/ft）；配置为数组时按 argv 字面量执行——
  // 便于在无真实 caselib 的环境用桩 runner 做端到端验证（可移植性/可测性），不引入注入面。
  const runnerCfg = ctx.config?.ctrm?.runner;
  const runner = Array.isArray(runnerCfg) && runnerCfg.every(x => SAFE_ARG.test(String(x))) ? runnerCfg.map(String) : ['bash', 'tools/ft'];
  const argv = [...runner, 'tools/qa.mjs', 'run', ...flag, ...st, ...only];
  const r = await runArgv(argv, { cwd: caselib });
  return { ok: r.code === 0, code: r.code, cmd: argv.join(' '), stdout: r.stdout.slice(-4000), stderr: r.stderr.slice(-2000) };
}
