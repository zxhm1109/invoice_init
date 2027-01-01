// 逐模块闭环执行编排：按模块依次走 AITF 完整轮次，落执行台账与问题核对输入
// 用法：node tools/run_modules.mjs --prefix=RQ-20261229-9 --modules=FP,RG,WL,IN,DH,CU,BL,ST,SY
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const arg = (k, d = '') => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };
const prefix = arg('--prefix', 'RQ-20261229-9');
const modules = arg('--modules').split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
if (!modules.length) throw new Error('需要 --modules=FP,CT,...');
const ledgerFile = path.join(ROOT, 'evidence/defects/MODULE-EXEC-LEDGER.json');
fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : { version: 1, rounds: [] };

for (let i = 0; i < modules.length; i++) {
  const mod = modules[i];
  const id = `${prefix}${String(i + 1).padStart(2, '0')}-${mod}`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['tools/run_round.mjs',
    `--id=${id}`, `--title=海天${mod}模块全量执行与问题核对`, `--module=${mod}`, '--feature-id=FEAT-KB-CT-FP'], {
    cwd: ROOT, encoding: 'utf8', timeout: 7200000, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, AITF_EVIDENCE_REUSE: '1' },
  });
  const resFile = path.join(ROOT, 'campaigns', id, '2-execute/result.json');
  const res = fs.existsSync(resFile) ? JSON.parse(fs.readFileSync(resFile, 'utf8')) : null;
  const entry = {
    module: mod, id, at: new Date().toISOString(), wall_s: Number(((Date.now() - t0) / 1000).toFixed(1)),
    exit: r.status, summary: res?.summary || null, reuse: res?.reuse || null, timings: res?.timings || null,
    resultFile: res ? `campaigns/${id}/2-execute/result.json` : null,
    error: r.status !== 0 ? String(r.stderr || '').slice(-600) : null,
  };
  const idx = ledger.rounds.findIndex(x => x.id === id);
  if (idx >= 0) ledger.rounds[idx] = entry; else ledger.rounds.push(entry);
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  console.log(`[${mod}] ${id} exit=${r.status} wall=${entry.wall_s}s ` +
    `PASS=${res?.summary?.PASS ?? '-'} FAIL=${res?.summary?.FAIL ?? '-'} BLOCKED=${res?.summary?.BLOCKED ?? '-'} ` +
    `REUSE=${res?.reuse?.rate ?? '-'}% cases=${res?.cases?.length ?? '-'}`);
  if (r.status !== 0) console.error(`[${mod}] stderr: ${entry.error}`);
}
