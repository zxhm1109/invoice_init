// 功能级复用引擎：功能未更新 → 直接复用现有用例/UI脚本/API脚本/片段，不生成新轮子
// 依据：ISO/IEC TR 29119-6（自动化资产维护成本）、29119-5（关键词/用例与实现分离）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256Buf as sha256 } from './hash.mjs';
import { readJson } from './fsutil.mjs';

export function normalizeFeatureKey(name) {
  return String(name || '').trim()
    .replace(/[\s_\-/\\]+/g, ' ')
    .replace(/[（）()【】\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// S5：真源路径一律归一化为「相对项目根的 POSIX 路径」，指纹只由 相对路径+内容哈希 构成，
// 与检出位置/绝对路径无关——同一项目拷到任何根目录，digest 一致才能判 REUSE。
function normalizeSourcePath(raw, root) {
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root || process.cwd(), raw);
  if (root) {
    const base = path.resolve(root);
    const rel = path.relative(base, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/');
  }
  return abs.replace(/\\/g, '/');
}

// 从真源列表计算功能指纹：文件按内容 hash，文本按字符串 hash；顺序无关
// root：项目根（用于把真源路径归一化为相对路径，并把相对路径解析到根下）；缺省时相对路径按 cwd 解析（向后兼容旧调用）
export function computeFingerprint(sources = [], { root = '' } = {}) {
  const parts = [];
  const resolveTo = p => path.isAbsolute(p) ? path.resolve(p) : path.resolve(root || process.cwd(), p);
  for (const s of sources) {
    if (typeof s === 'string') {
      // 字符串既可能是真源路径，也可能是需求文本；路径存在则按内容 hash，保证两种传法口径一致
      const abs = resolveTo(s);
      const isFile = s.length < 260 && fs.existsSync(abs) && fs.statSync(abs).isFile();
      const source = isFile ? normalizeSourcePath(abs, root) : s;
      parts.push({ source, hash: isFile ? sha256(fs.readFileSync(abs)) : sha256(s) });
    } else if (s && s.path) {
      const abs = resolveTo(s.path);
      const isFile = fs.existsSync(abs) && fs.statSync(abs).isFile();
      parts.push({ source: normalizeSourcePath(abs, root), hash: isFile ? sha256(fs.readFileSync(abs)) : 'MISSING' });
    }
  }
  parts.sort((a, b) => a.source.localeCompare(b.source));
  const digest = crypto.createHash('sha256')
    .update(parts.map(p => `${p.source}:${p.hash}`).join('\n'))
    .digest('hex');
  return { digest, parts };
}

export function featureIdOf(featureName) {
  const key = normalizeFeatureKey(featureName);
  return `FEAT-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10).toUpperCase()}`;
}

// baselineIndex.json 结构：{ features: { [featureId]: { name, fingerprint, assets: {cases:[], ui:[], api:[], steps:[]}, status } } }
export function loadBaseline(indexFile) {
  if (!fs.existsSync(indexFile)) return { features: {} };
  return readJson(indexFile, { features: {} });
}

export function saveBaseline(indexFile, idx) {
  fs.mkdirSync(path.dirname(indexFile), { recursive: true });
  fs.writeFileSync(indexFile, JSON.stringify(idx, null, 2) + '\n', 'utf8');
  return idx;
}

// 复用判定：
//   REUSE      功能指纹完全一致且基线 verified/baseline → 全部复用，AI 不生成任何新脚本/用例
//   INCREMENTAL 功能已存在但真源变化 → 复用未变资产，仅对变化部分产出增量草案
//   NEW         新功能 / 跨项目基线 → 走正常设计流程，禁止跨项目复用业务用例与脚本
// 项目边界：基线带 project 时，非同项目一律 NEW（PROJECT_MISMATCH）；strictProject 下未标项目的旧基线也拒绝复用
export function decideReuse({ featureName, sources, baselineIndex, project = '', strictProject = false, root = '', now = new Date().toISOString() }) {
  const id = featureIdOf(featureName);
  const fp = computeFingerprint(sources, { root });
  const existing = baselineIndex.features?.[id];
  const decision = {
    at: now,
    featureId: id,
    featureName,
    project: project || baselineIndex.project || '',
    fingerprint: fp.digest,
    sources: fp.parts.map(p => p.source),
    decision: 'NEW',
    reused: { cases: [], ui: [], api: [], steps: [] },
    changedSources: [],
    reason: '',
  };
  const baseProjects = [baselineIndex.project, existing?.project].filter(Boolean);
  if (project && baseProjects.length && baseProjects.some(p => p !== project)) {
    decision.reason = `PROJECT_MISMATCH：当前项目 ${project}，基线属于 ${[...new Set(baseProjects)].join('/')}，禁止跨项目复用`;
    return decision;
  }
  if (project && strictProject && !baseProjects.length) {
    decision.reason = `BASELINE_PROJECT_UNKNOWN：基线未登记 project，项目 ${project} 下拒绝复用`;
    return decision;
  }
  if (!existing || !['verified', 'baseline'].includes(existing.status)) {
    decision.reason = existing ? `基线状态 ${existing.status} 不可复用` : '无基线，按新功能设计';
    return decision;
  }
  if (existing.fingerprint === fp.digest) {
    decision.decision = 'REUSE';
    decision.reused = existing.assets || decision.reused;
    decision.reason = `功能指纹一致（${fp.digest.slice(0, 12)}），复用已有用例/脚本/片段，不生成新轮子`;
    return decision;
  }
  const oldMap = new Map((existing.sourceParts || []).map(p => [p.source, p.hash]));
  decision.decision = 'INCREMENTAL';
  decision.changedSources = fp.parts
    .filter(p => oldMap.get(p.source) !== p.hash)
    .map(p => p.source);
  decision.reused = existing.assets || decision.reused;
  decision.reason = `功能真源有变更（${decision.changedSources.length} 项），复用既有资产并仅对变更点做增量`;
  return decision;
}

// 基线登记：人工确认报告归档后，把该功能的用例/脚本/片段与指纹一起登记为可复用基线
export function registerBaseline({ indexFile, featureName, sources, assets, project = '', status = 'baseline', root = '' }) {
  const idx = loadBaseline(indexFile);
  const id = featureIdOf(featureName);
  const fp = computeFingerprint(sources, { root });
  if (project) {
    if (idx.project && idx.project !== project) {
      throw new Error(`基线归属冲突：${indexFile} 属于项目 ${idx.project}，不能登记 ${project} 的基线；请一项目一份 baseline-index.json`);
    }
    idx.project = project;
  }
  idx.features[id] = {
    name: featureName,
    ...(project ? { project } : {}),
    status,
    fingerprint: fp.digest,
    sourceParts: fp.parts,
    assets: {
      cases: assets.cases || [],
      ui: assets.ui || [],
      api: assets.api || [],
      steps: assets.steps || [],
    },
    updatedAt: new Date().toISOString(),
  };
  saveBaseline(indexFile, idx);
  return idx.features[id];
}
