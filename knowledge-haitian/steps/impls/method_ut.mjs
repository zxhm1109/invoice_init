// 海天 UT 层方法级单元测试片段：真实 HTTP facade + DB 断言（caselib/tools/ut/method_ut.mjs）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASELIB = path.resolve(HERE, '../../../caselib');

export default async function run(ctx = {}) {
  const r = spawnSync(process.execPath, ['--test', 'tools/ut/method_ut.mjs'], {
    cwd: CASELIB, encoding: 'utf8', timeout: 240000,
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const tapCount = (k) => { const m = out.match(new RegExp(`^# ${k} (\\d+)`, 'm')); return m ? Number(m[1]) : 0; };
  const result = {
    exit: r.status,
    tests: tapCount('tests'),
    pass: tapCount('pass'),
    fail: tapCount('fail'),
    output: out.slice(-3000),
  };
  if (ctx?.evidenceDir) {
    fs.mkdirSync(ctx.evidenceDir, { recursive: true });
    fs.writeFileSync(path.join(ctx.evidenceDir, 'UT-METHOD.json'), JSON.stringify(result, null, 2), 'utf8');
  }
  return { ok: r.status === 0 && result.fail === 0 && result.pass > 0, result };
}
