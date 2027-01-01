import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { isValidPng, ticketOf, isUiCase, runGate } from './evidence_gate.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evgate-'));
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 7)]);

test('isValidPng 校验 PNG 头与最小体积', () => {
  const d = tmp();
  const good = path.join(d, 'a.png'); fs.writeFileSync(good, png());
  const bad = path.join(d, 'b.png'); fs.writeFileSync(bad, Buffer.alloc(2048, 65));
  const small = path.join(d, 'c.png'); fs.writeFileSync(small, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  assert.equal(isValidPng(good), true);
  assert.equal(isValidPng(bad), false);
  assert.equal(isValidPng(small), false);
  assert.equal(isValidPng(path.join(d, 'none.png')), false);
});

test('ticketOf 只认 DB 回填主单据，isUiCase 区分 UI 层', () => {
  assert.equal(ticketOf({}), null);
  assert.equal(ticketOf({ refs: [] }), null);
  assert.equal(ticketOf({ ticket: { code: 'HT20261222001' }, refs: [{ code: 'X' }] }).code, 'HT20261222001');
  assert.equal(ticketOf({ refs: [{ code: 'POS34DP1261222003' }] }).code, 'POS34DP1261222003');
  assert.equal(isUiCase({ case_id: 'UI-DL-002' }, 'st'), true);
  assert.equal(isUiCase({ case_id: 'A6' }, 'regression'), true);
  assert.equal(isUiCase({ case_id: 'API-DL-004' }, 'st'), false);
});

test('runGate 缺单号/缺截图判 UNVERIFIED，未执行判 NOT_EXECUTED，齐全判 VERIFIED', async () => {
  const d = tmp();
  const st = path.join(d, 'st'); fs.mkdirSync(st, { recursive: true });
  const manifest = path.join(st, 'manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({
    run_id: 'RQ-TEST', cases: [
      { case_id: 'API-1', name: '有单号用例', verdict: 'PASS', ticket: { code: 'HT20261222001', kind: '合同', system: 'CTRM', id: 1, label: '合同 HT20261222001' }, assertions: [{ name: 'a1', pass: true, expected: 'ok', actual: 'ok' }] },
      { case_id: 'API-2', name: '无单号用例', verdict: 'PASS', assertions: [{ name: 'a2', pass: true, expected: 'ok', actual: 'ok' }] },
      { case_id: 'API-3', name: '未执行用例', verdict: 'BLOCKED', assertions: [] },
    ],
  }));
  fs.writeFileSync(path.join(d, 'version-summary.json'), JSON.stringify({ run_id: 'RQ-TEST' }));

  let r = await runGate({ runDir: d, seal: false, check: true });
  assert.equal(r.total, 3);
  assert.equal(r.verdict, 'UNVERIFIED');
  assert.equal(r.unverified, 2);
  assert.equal(r.not_executed, 1);
  assert.equal(r.results.find(x => x.case_id === 'API-2').reasons.join(','), 'MISSING_TICKET,MISSING_SHOT');
  assert.equal(r.results.find(x => x.case_id === 'API-3').verdict, 'NOT_EXECUTED');

  // 补齐 API-1 的证据后应单独 VERIFIED；API-2 仍缺单号
  const evDir = path.join(d, 'evidence');
  const shot = path.join(d, 'evidence/API-1.png');
  fs.writeFileSync(shot, png());
  const assertionsSha = crypto.createHash('sha256').update(JSON.stringify([{ name: 'a1', pass: true, expected: 'ok', actual: 'ok' }])).digest('hex');
  fs.writeFileSync(path.join(evDir, 'API-1.json'), JSON.stringify({
    case_id: 'API-1', layer: 'st', ticket: { code: 'HT20261222001', kind: '合同', system: 'CTRM', id: 1, label: '合同 HT20261222001' },
    screenshot: 'evidence/API-1.png', shot_sha256: crypto.createHash('sha256').update(fs.readFileSync(shot)).digest('hex'),
    shot_kind: 'rendered', assertions_sha256: assertionsSha, captured_at: new Date().toISOString(),
  }));
  r = await runGate({ runDir: d, seal: false, check: true });
  assert.equal(r.results.find(x => x.case_id === 'API-1').verdict, 'VERIFIED');
  assert.equal(r.results.find(x => x.case_id === 'API-2').verdict, 'UNVERIFIED');

  // 篡改截图必须被识破
  fs.writeFileSync(shot, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 9)]));
  r = await runGate({ runDir: d, seal: false, check: true });
  assert.equal(r.results.find(x => x.case_id === 'API-1').verdict, 'UNVERIFIED');
  assert.ok(r.results.find(x => x.case_id === 'API-1').reasons.includes('SHOT_TAMPERED'));

  // 写回 manifest 的证据字段可离线核验
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.equal(m.cases[0].evidence_verdict, 'UNVERIFIED');
  assert.equal(m.cases[2].evidence_verdict, 'NOT_EXECUTED');
});
