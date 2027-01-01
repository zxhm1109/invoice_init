// 关键词/片段库（ISO/IEC/IEEE 29119-5 三层：用例层 → 关键词层 → 实现层）
// 防重复：同 module_id + action 已存在时拒绝重复登记（除非显式 --update）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hashFile } from './hash.mjs'; // S1/S7：哈希真源统一 hash.mjs，不再经 state.mjs 转发
import { readJson } from './fsutil.mjs';

export function validateStep(def) {
  const errs = [];
  if (!def?.id) errs.push('缺少 id');
  if (!def?.module_id) errs.push('缺少 module_id');
  if (!def?.action) errs.push('缺少 action');
  if (!['ui', 'api', 'command', 'mixed'].includes(def?.layer)) errs.push(`非法 layer: ${def?.layer}`);
  if (!def?.impl) errs.push('缺少实现绑定 impl');
  if (!Array.isArray(def?.params)) errs.push('params 必须是数组');
  return errs;
}

export function loadIndex(root) {
  const p = path.join(root, 'steps', 'index.json');
  if (!fs.existsSync(p)) return { version: 1, steps: {} };
  return readJson(p, { version: 1, steps: {} });
}

export function saveIndex(root, idx) {
  const p = path.join(root, 'steps', 'index.json');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(idx, null, 2) + '\n', 'utf8');
  return idx;
}

export function registerStep(root, def, { update = false } = {}) {
  const errs = validateStep(def);
  if (errs.length) return { ok: false, code: 2, error: errs.join('；') };
  const idx = loadIndex(root);
  const implPath = path.resolve(root, def.impl);
  if (!fs.existsSync(implPath)) return { ok: false, code: 2, error: `实现文件不存在：${implPath}` };
  if (idx.steps[def.id] && !update) {
    return { ok: false, code: 2, error: `STEP_DUPLICATE：片段 ${def.id} 已存在，禁止重复造轮子；如需变更请显式 --update` };
  }
  idx.steps[def.id] = {
    id: def.id,
    module_id: def.module_id,
    action: def.action,
    layer: def.layer,
    params: def.params || [],
    preconditions: def.preconditions || [],
    postconditions: def.postconditions || [],
    impl: def.impl.replace(/\\/g, '/'),
    sha256: hashFile(implPath),
    updatedAt: new Date().toISOString(),
  };
  saveIndex(root, idx);
  return { ok: true, code: 0, step: idx.steps[def.id] };
}

// 用例执行前的片段解析：未命中立即停止，不允许执行时临时生成
// B4：impl 必须位于知识库根内（越界即 STEP_IMPL_OUT_OF_ROOT），实现指纹必须与索引一致
export function resolveSteps(root, uses = []) {
  const idx = loadIndex(root);
  const missing = [];
  const resolved = [];
  const base = path.resolve(root);
  for (const u of uses) {
    const id = typeof u === 'string' ? u : u.use;
    const args = typeof u === 'string' ? {} : (u.args || {});
    const entry = idx.steps[id];
    if (!entry) { missing.push(id); continue; }
    const implPath = path.resolve(root, entry.impl);
    if (implPath !== base && !implPath.startsWith(base + path.sep)) {
      return { ok: false, code: 3, error: `STEP_IMPL_OUT_OF_ROOT：片段 ${id} 的实现越出知识库根：${entry.impl}`, missing: [] };
    }
    if (!fs.existsSync(implPath)) { missing.push(`${id} (实现文件缺失)`); continue; }
    if (hashFile(implPath) !== entry.sha256) {
      return { ok: false, code: 3, error: `STEP_TAMPERED：片段 ${id} 实现与索引指纹不一致`, missing: [] };
    }
    resolved.push({ ...entry, args, run: loadImpl(implPath) });
  }
  if (missing.length) {
    return { ok: false, code: 2, error: `STEP_MISSING：${missing.join(', ')}；请走脚手架补片段并人工 review 后入库`, missing };
  }
  return { ok: true, code: 0, resolved };
}

function loadImpl(p) {
  return (...args) => import(pathToFileURL(p).href).then(m => (m.default || m.run)(...args));
}
