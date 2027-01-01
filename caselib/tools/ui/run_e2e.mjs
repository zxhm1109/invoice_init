// E2E 场景执行入口：bash tools/ft tools/ui/run_e2e.mjs [--only=E2E-01] [--out=<dir>]
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openUi } from '../regression/ui_layer.mjs';
import { dbOptions, apiBase, token } from '../lib/config.mjs';
import { runE2EScenario } from './cases-haitian/e2e_runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };
const only = arg('--only', 'E2E-01').split(',').map(s => s.trim()).filter(Boolean);
const out = path.resolve(arg('--out', path.join(HERE, '../../reports/ui/aitf-haitian-E2E-' + new Date().toISOString().slice(0, 10))));
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.join(out, 'ui'), { recursive: true });
fs.mkdirSync(path.join(out, 'evidence'), { recursive: true });

const db = await mysql.createConnection(dbOptions());
const q = async (sql, params) => (await db.query(sql, params))[0];
const ui = await openUi();
const call = async (method, p, body) => {
  const r = await fetch(apiBase() + p, { method, headers: { token: token(), 'Content-Type': 'application/json;charset=utf-8' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { http: r.status, json: j };
};
const requests = [], netErrors = [];
const ctx = {
  ui, q, post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b), get: (p) => call('GET', p),
  suite: { out, uiDir: path.join(out, 'ui') },
  code: 'QA-E2E-' + Date.now(), today: new Date().toISOString().slice(0, 10),
  assert: (name, cond, expected, actual) => assertions.push({ name, pass: !!cond, expected: String(expected ?? ''), actual: String(actual ?? '') }),
  ticket: (code, kind, id, label) => { if (code) { rec.ticket = { code: String(code), kind: kind || '', system: 'CTRM', id: id ?? null, label: label || String(code) }; ctx._ticketCode = String(code); } },
  block: (reason) => { rec.blocked = true; rec.block_reason = String(reason); },
  save: (name, obj) => fs.writeFileSync(path.join(out, name), JSON.stringify(obj, null, 2), 'utf8'),
  shot: (name) => ui.shot(name.endsWith('.png') ? name : name + '.png', out),
};
let rec = { blocked: false, block_reason: '', ticket: null };
let assertions = [];

const report = { run_id: 'E2E-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14), at: new Date().toISOString(), environment: { db: dbOptions().database, web: 'trial-ctrm' }, scenarios: [] };
for (const id of only) {
  rec = { blocked: false, block_reason: '', ticket: null };
  assertions = [];
  const t0 = Date.now();
  const r = await runE2EScenario(ctx, id);
  const shotName = `${id}.png`;
  await ctx.shot(shotName).catch(() => {});
  const shotAbs = path.join(out, shotName);
  const scenario = {
    id, title: r.title || id, ok: r.ok, blocked: r.blocked || rec.blocked, ms: Date.now() - t0,
    chain: r.chain || [], steps: r.steps || [], assertions,
    blockedByDefect: r.blocked, block_reason: rec.block_reason,
    ticket: rec.ticket?.code || '',
    screenshot: fs.existsSync(shotAbs) ? shotName : '',
  };
  fs.writeFileSync(path.join(out, 'evidence', `${id}.json`), JSON.stringify(scenario, null, 2), 'utf8');
  report.scenarios.push(scenario);
  console.log(`${scenario.ok ? 'PASS' : (scenario.blockedByDefect ? 'BLOCKED(缺陷阻断)' : 'FAIL')} ${id} ${scenario.title} | 步骤 ${scenario.steps.filter(s => s.ok).length}/${scenario.steps.length} | 单据链：${scenario.chain.map(c => c.code).join(' → ') || '无'}`);
}
report.total = report.scenarios.length;
report.pass = report.scenarios.filter(s => s.ok).length;
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`\n[E2E 汇总] ${report.pass}/${report.total} 场景通过 · 证据目录: ${out}`);
process.exit(0);
