// 用例级证据复用缓存 CLI：查看指纹、登记已验证轮次、预演复用计划
// 用法：
//   node tools/evidence_cache.mjs status
//   node tools/evidence_cache.mjs adopt --round=RQ-20261229-704 --trust-env
//   node tools/evidence_cache.mjs plan --round=RQ-20261229-704
// 说明：--trust-env 表示人工确认该轮次执行时的真实 DB schema 与当前一致，
//       才允许按当前 envDigest 登记；否则只能用 backfillRound（LEGACY_UNVERIFIED，永不命中复用）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeEnvFingerprint, planReuse, recordRound, backfillRound, loadCache, CACHE_FILE } from '../../../ai-test-framework/core/evidence_cache.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const cmd = argv[0] || 'status';
const arg = (k, d = '') => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : d; };
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'framework.config.json'), 'utf8'));
const stepsIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'steps/index.json'), 'utf8'));
const env = await computeEnvFingerprint({ root: ROOT, cfg });

if (cmd === 'status') {
  const cache = loadCache(ROOT);
  const ids = Object.keys(cache.byCase || {});
  const rounds = {};
  for (const id of ids) for (const e of cache.byCase[id]) rounds[e.round] = (rounds[e.round] || 0) + 1;
  console.log(JSON.stringify({
    env: { ok: env.ok, digest: env.digest, tables: env.tables, database: env.database, dbError: env.dbError },
    cacheFile: CACHE_FILE, cases: ids.length, rounds, updatedAt: cache.updatedAt || '',
    adoptions: (cache.adoptions || []).slice(-5),
  }, null, 2));
} else if (cmd === 'adopt') {
  const id = arg('--round');
  if (!id) throw new Error('adopt 需要 --round=<轮次>');
  if (!env.ok) throw new Error('环境指纹不可用，禁止登记：' + env.dbError);
  if (!argv.includes('--trust-env')) {
    const r = backfillRound({ root: ROOT, id, cfg, stepsIndex });
    console.log(JSON.stringify({ mode: 'LEGACY_UNVERIFIED', envDigest: env.digest, ...r }, null, 2));
  } else {
    const r = recordRound({ root: ROOT, id, cfg, stepsIndex, env, plan: null });
    const cache = loadCache(ROOT);
    cache.adoptions = [...(cache.adoptions || []), {
      round: id, envDigest: env.digest, recorded: r.recorded, at: new Date().toISOString(),
      reason: '人工确认该轮次执行期 DB schema 与当前快照一致，登记为可复用真证据',
    }];
    fs.writeFileSync(path.join(ROOT, CACHE_FILE), JSON.stringify(cache, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ mode: 'TRUST_ENV', envDigest: env.digest, ...r }, null, 2));
  }
} else if (cmd === 'plan') {
  const id = arg('--round');
  if (!id) throw new Error('plan 需要 --round=<轮次>');
  const dir = path.join(ROOT, 'campaigns', id);
  const ids = fs.readdirSync(path.join(dir, '1-plan/cases')).filter(x => x.endsWith('.case.json')).map(x => x.slice(0, -10));
  const plan = planReuse({ root: ROOT, id, caseFiles: ids, cfg, stepsIndex, env, enabled: true });
  console.log(JSON.stringify({ round: id, envDigest: env.digest, stats: plan.stats,
    hits: [...plan.byCase.entries()].filter(([, v]) => v.hit).map(([k, v]) => ({ id: k, from: v.hit.round })),
    misses: [...plan.byCase.entries()].filter(([, v]) => !v.hit).map(([k, v]) => ({ id: k, reason: v.reason })),
  }, null, 2));
} else die(`未知命令：${cmd}（status | adopt | plan）`);

function die(m) { console.error(m); process.exit(2); }
