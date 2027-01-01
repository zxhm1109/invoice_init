// 通用命令执行器（B3 加固）：禁止 shell 解释，参数按字面量传递
// 依据：原实现 spawn(cmd, {shell:true}) + 模板替换无转义，外部步骤返回值可污染 vars
// 形成直接/二阶命令注入。现改为：
//   1. spawn(argv[0], argv.slice(1), {shell:false})——永不经过 shell；
//   2. 字符串命令先做保守分词，出现任何 shell 元字符直接拒绝（宁可拒绝，不可解释）；
//   3. renderTemplate 对模板值做白名单校验（字母数字与 _ . / : @ + = , -），
//      含元字符的值在进入命令行之前即被拒绝。
import { spawn } from 'node:child_process';

// shell 元字符黑名单：命中即拒绝执行
const SHELL_META = /[;&|<>`$(){}[\]*?~'"\\\n\r]/;
// 模板值白名单：允许进入命令行/模板的字符
const SAFE_VALUE = /^[A-Za-z0-9_./:@+=,-]*$/;

// 保守分词：按空白切分，不做任何 shell 解释；含元字符抛错
export function tokenizeCommand(cmd) {
  const s = String(cmd || '');
  const hit = s.match(SHELL_META);
  if (hit) {
    throw new Error(`COMMAND_REJECTED：命令含 shell 元字符「${hit[0]}」，执行器不做 shell 解释；请改用参数数组或白名单字符`);
  }
  const argv = s.trim().split(/\s+/).filter(Boolean);
  if (!argv.length) throw new Error('COMMAND_REJECTED：空命令');
  return argv;
}

// 安全原语：argv 数组 + shell:false。命令不存在/失败以 code=-1 返回，不抛异常。
// S4：输出上限（单流默认 512KB，超出截断并标注）与超时（timeoutMs，超时 kill 后返回 124）。
export function runArgv(argv, { cwd = process.cwd(), env = {}, timeoutMs = 0, maxOutputBytes = 512 * 1024 } = {}) {
  if (!Array.isArray(argv) || !argv.length || !argv[0]) {
    return Promise.resolve({ code: -1, stdout: '', stderr: 'COMMAND_REJECTED：空命令', cmd: '' });
  }
  return new Promise(resolve => {
    let stdout = '', stderr = '';
    let stdoutBytes = 0, stderrBytes = 0;
    let stdoutTruncated = false, stderrTruncated = false;
    let timedOut = false;
    let timer = null;
    let settled = false;
    const finish = r => { if (!settled) { settled = true; if (timer) clearTimeout(timer); resolve(r); } };
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { shell: false, cwd, env: { ...process.env, ...env } });
    } catch (e) {
      return finish({ code: -1, stdout: '', stderr: String(e.message || e), cmd: argv.join(' ') });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      }, timeoutMs);
    }
    child.stdout?.on('data', d => {
      stdoutBytes += d.length;
      if (stdoutBytes > maxOutputBytes) { if (!stdoutTruncated) { stdoutTruncated = true; stdout += `\n[OUTPUT_TRUNCATED：stdout 超过 ${maxOutputBytes} 字节上限，已截断]`; } return; }
      stdout += d;
    });
    child.stderr?.on('data', d => {
      stderrBytes += d.length;
      if (stderrBytes > maxOutputBytes) { if (!stderrTruncated) { stderrTruncated = true; stderr += `\n[OUTPUT_TRUNCATED：stderr 超过 ${maxOutputBytes} 字节上限，已截断]`; } return; }
      stderr += d;
    });
    child.on('error', e => finish({ code: -1, stdout, stderr: String(e.message || e), cmd: argv.join(' ') }));
    child.on('close', code => finish({
      code: timedOut ? 124 : code,
      stdout, stderr,
      ...(timedOut ? { stderr: stderr + `\n[STEP_TIMEOUT：超过 ${timeoutMs}ms 被 kill]` } : {}),
      ...(stdoutTruncated || stderrTruncated ? { outputTruncated: true } : {}),
      cmd: argv.join(' '),
    }));
  });
}

// 兼容旧接口：字符串命令 → 字面量分词 → shell:false 执行；含元字符不执行直接失败
export function runCommand(cmd, opts) {
  let argv;
  try {
    argv = tokenizeCommand(cmd);
  } catch (e) {
    return Promise.resolve({ code: -1, stdout: '', stderr: String(e.message || e), cmd: String(cmd || '') });
  }
  return runArgv(argv, opts);
}

// 模板渲染：{{var}} 替换；值必须命中白名单，含 shell 元字符的值直接拒绝（B3）
export function renderTemplate(tpl, vars = {}) {
  return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, k) => {
    const v = k.split('.').reduce((o, key) => (o == null ? '' : o[key]), vars);
    const s = v === undefined || v === null ? '' : String(v);
    if (s && !SAFE_VALUE.test(s)) {
      throw new Error(`TEMPLATE_VALUE_REJECTED：模板变量 ${k} 的值含白名单外字符，拒绝进入命令行（允许：字母数字 _ . / : @ + = , -）`);
    }
    return s;
  });
}
