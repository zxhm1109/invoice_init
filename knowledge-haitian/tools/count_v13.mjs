import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../../../ai-test-framework/core/yamlite.mjs';
const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = fs.readdirSync(path.join(KB, 'cases/formal')).filter(f => /^TC-.+\.yaml$/.test(f)).sort();
const active = [], retired = [];
for (const f of files) {
  const y = parseYaml(fs.readFileSync(path.join(KB, 'cases/formal', f), 'utf8'));
  if (!y) continue;
  (y.status === 'retired' ? retired : active).push(y);
}
const group = y => /^TC-E2E-/.test(y.id) ? 'E2E' : /^TC-(A11Y|CP|PERF|REL)-/.test(y.id) ? 'NF' : 'CORE';
const c = { CORE: 0, E2E: 0, NF: 0 };
const byMod = {}, byPrio = {}, byLayer = {};
let pending = 0, exploratory = 0;
for (const y of active) {
  c[group(y)] += 1;
  byMod[y.module] = (byMod[y.module] || 0) + 1;
  byPrio[y.priority] = (byPrio[y.priority] || 0) + 1;
  byLayer[y.layer] = (byLayer[y.layer] || 0) + 1;
  if (y.pending === true) pending += 1;
  if ((y.assertions || []).some(a => a.oracle?.kind === 'exploratory')) exploratory += 1;
}
const all = ['cases/formal', 'cases/unit', 'cases/contract', 'cases/generated'];
let allActive = 0, allRetired = 0;
for (const d of all) {
  for (const f of fs.readdirSync(path.join(KB, d)).filter(x => x.endsWith('.yaml'))) {
    const y = parseYaml(fs.readFileSync(path.join(KB, d, f), 'utf8'));
    if (y?.status === 'retired') allRetired += 1; else allActive += 1;
  }
}
console.log(JSON.stringify({ totalFormal: files.length, active: active.length, retired: retired.length, groups: c, byMod, byPrio, byLayer, pending, exploratory, allActive, allRetired }, null, 2));
const coreByMod = {}, retCoreByMod = {}, pendCoreByMod = {};
for (const y of active) {
  if (group(y) !== 'CORE') continue;
  coreByMod[y.module] = (coreByMod[y.module] || 0) + 1;
  if (y.pending === true) pendCoreByMod[y.module] = (pendCoreByMod[y.module] || 0) + 1;
}
for (const y of retired) if (group(y) === 'CORE') retCoreByMod[y.module] = (retCoreByMod[y.module] || 0) + 1;
console.log('CORE_BY_MOD', JSON.stringify(coreByMod));
console.log('PEND_CORE_BY_MOD', JSON.stringify(pendCoreByMod));
console.log('RET_CORE_BY_MOD', JSON.stringify(retCoreByMod));
