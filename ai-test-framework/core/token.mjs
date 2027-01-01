// 单一入口执行令牌：由人工放行签名派生，一次性消费，防跳过节点与防重放
// 令牌同时绑定已签名的产物指纹与轮次预算指纹；任一变化即失效。
// 零依赖：直接读写 state.json，避免与 state.mjs 形成循环引用。
// S1 修复：哈希统一走 core/hash.mjs 字节流口径；verifyToken 按签发公式重算
// token 并用 timingSafeEqual 恒定时间比对，杜绝只查字段不重算的空守卫。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { shaText, hashTree, stepsTree } from './hash.mjs';
import { writeTextAtomic, readJson } from './fsutil.mjs';

const sha = s => shaText(s);
const stateFile = dir => path.join(dir, 'state.json');
const load = dir => readJson(stateFile(dir));
// B8：原子写，避免崩溃/并发下 state.json 半写
const save = (dir, s) => writeTextAtomic(stateFile(dir), JSON.stringify(s, null, 2) + '\n');

function budgetDigest(budget) {
  return budget ? sha(JSON.stringify(budget)).slice(0, 16) : 'none';
}

// B4：令牌绑定产物指纹 = 用例目录 + （若签名时钉扎了）片段库指纹树
function artifactDigest(dir, stage) {
  const s = load(dir);
  const pinned = !!s.signatures?.[stage]?.stepsPinned;
  const payload = { cases: hashTree(path.join(dir, '1-plan/cases')) };
  if (pinned) payload.steps = stepsTree(path.resolve(dir, '../..'));
  return sha(JSON.stringify(payload)).slice(0, 32);
}

// 令牌派生公式（签发与验证共用同一真源，verifyToken 必须重算比对）
export function deriveToken({ id, stage, by, sigAt, artifactHash, budgetHash, nonce }) {
  return sha([id, stage, by, sigAt, artifactHash, budgetHash, nonce].join('|')).slice(0, 32);
}

export function issueToken(dir, { stage = 'cases', by = '', budget = null } = {}) {
  const s = load(dir);
  const sig = s.signatures?.[stage];
  if (!sig?.by) return { ok: false, code: 3, error: `缺少闸门 ${stage} 署名，不能签发执行令牌` };
  const artifactHash = artifactDigest(dir, stage);
  const budgetHash = budgetDigest(budget);
  const nonce = crypto.randomBytes(12).toString('hex');
  const token = deriveToken({ id: s.id, stage, by: sig.by, sigAt: sig.at, artifactHash, budgetHash, nonce });
  s.executionToken = {
    token, stage, by: sig.by, sigAt: sig.at, artifactHash, budgetHash, nonce,
    issuedAt: new Date().toISOString(), consumedAt: null,
  };
  save(dir, s);
  return { ok: true, code: 0, ...s.executionToken };
}

export function verifyToken(dir, { stage = 'cases', budget = null } = {}) {
  const s = load(dir);
  const t = s.executionToken;
  if (!t?.token) return { ok: false, code: 3, error: 'EXEC_TOKEN_MISSING：缺少执行令牌，禁止进入执行节点' };
  if (t.consumedAt) return { ok: false, code: 3, error: 'EXEC_TOKEN_CONSUMED：令牌已使用，禁止重复执行' };
  if (t.stage !== stage) return { ok: false, code: 3, error: `EXEC_TOKEN_STAGE_MISMATCH：${t.stage} != ${stage}` };
  // 防篡改：按签发公式重算并恒定时间比对（字段被手改 state.json 即失效）
  const recomputed = deriveToken({ id: s.id, stage: t.stage, by: t.by, sigAt: t.sigAt, artifactHash: t.artifactHash, budgetHash: t.budgetHash, nonce: t.nonce });
  const a = Buffer.from(recomputed, 'utf8');
  const b = Buffer.from(String(t.token), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: 3, error: 'EXEC_TOKEN_TAMPERED：令牌指纹校验失败（token 字段与签发公式不一致）' };
  }
  const artifactHash = artifactDigest(dir, stage);
  if (artifactHash !== t.artifactHash) return { ok: false, code: 3, error: 'EXEC_TOKEN_ARTIFACT_DRIFT：放行后产物（用例/片段库）变化，令牌失效' };
  if (budget && budgetDigest(budget) !== t.budgetHash) return { ok: false, code: 3, error: 'EXEC_TOKEN_BUDGET_DRIFT：预算变化，令牌失效' };
  return { ok: true, code: 0, token: t.token, by: t.by };
}

export function consumeToken(dir, { stage = 'cases', budget = null, transitionTo = null } = {}) {
  const v = verifyToken(dir, { stage, budget });
  if (!v.ok) return v;
  const s = load(dir);
  s.executionToken.consumedAt = new Date().toISOString();
  // B8：transitionTo 与令牌消费在同一次原子落盘内完成，消除「令牌已消费但状态未推进」的崩溃死锁窗口
  if (transitionTo) s.stage = transitionTo;
  save(dir, s);
  return { ok: true, code: 0, ...v };
}
