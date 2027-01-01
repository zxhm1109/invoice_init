// 质量资产库（知识库）用例导入与来源追溯
//
// 解决的问题：AI 自建用例会与项目既有需求/测试方案/用例文档脱节，测了一堆「不是这个项目的用例」。
// 本模块把知识库里的权威用例作为**唯一用例来源**导入轮次，并强制携带来源追溯：
//   用例 → 知识库 YAML 文件 → 原始文档出处（source.file / source.locator）→ REQ 编号 → 测试方案章节
//
// 三条硬口径：
//   1. 不自造用例：轮次内用例 id 必须能在知识库中找到同名文件，否则拒绝导入（KB_CASE_NOT_FOUND）。
//   2. 不静默降级：未绑定真实可执行实现的用例登记为 unbound，报告单列，绝不改写成 PASS/SKIP 蒙混。
//   3. 不改写 Oracle：断言文本与 oracle 原样搬运知识库用例，禁止 AI 替换成更容易过的表述。
import fs from 'node:fs';
import path from 'node:path';
import { parseYaml } from './yamlite.mjs';

export const KB_CASE_DIRS = ['cases/formal', 'cases/unit', 'cases/contract'];

const readText = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');

/** 读取知识库全部用例（formal 核心用例 / unit 单元用例 / contract 接口契约用例） */
export function loadKbCases(kbDir, { dirs = KB_CASE_DIRS } = {}) {
  const out = [];
  const errors = [];
  for (const d of dirs) {
    const abs = path.join(kbDir, d);
    if (!fs.existsSync(abs)) { errors.push(`目录不存在：${d}`); continue; }
    for (const f of fs.readdirSync(abs).filter(x => x.endsWith('.yaml')).sort()) {
      const rel = `${d}/${f}`;
      try {
        const y = parseYaml(readText(path.join(abs, f)));
        if (!y || !y.id) { errors.push(`${rel}：缺少 id`); continue; }
        out.push(normalizeKbCase(y, rel));
      } catch (e) {
        errors.push(`${rel}：解析失败 ${e.message}`);
      }
    }
  }
  return { cases: out, errors };
}

/** 统一用例结构（保留知识库原文字段，不做语义改写） */
export function normalizeKbCase(y, kbFile) {
  const src = y.source || {};
  return {
    id: String(y.id),
    title: String(y.title || ''),
    layer: String(y.layer || ''),
    domain: String(y.domain || ''),
    module: String(y.module || ''),
    type: String(y.type || ''),
    priority: String(y.priority || ''),
    criticality: String(y.criticality || ''),
    core: y.core === true,
    pending: y.pending === true,
    pending_ref: String(y.pending_ref || ''),
    kbStatus: String(y.status || ''),
    kbMaturity: String(y.maturity || ''),
    req: toArr(y.req),
    routes: toArr(y.routes),
    preconditions: toArr(y.preconditions),
    steps: toArr(y.steps).map(s => (typeof s === 'string' ? { action: s } : { action: String(s?.action || '') })),
    assertions: toArr(y.assertions).map(a => ({
      kind: String(a?.kind || ''),
      expr: String(a?.expr || ''),
      oracle: a?.oracle && typeof a.oracle === 'object'
        ? { kind: String(a.oracle.kind || ''), ref: String(a.oracle.ref || ''), note: String(a.oracle.note || '') }
        : { kind: '', ref: '', note: '' },
    })),
    exec: toArr(y.exec),
    exec_note: String(y.exec_note || ''),
    tags: toArr(y.tags),
    // —— 来源追溯（报告必须展示，禁止丢失）——
    kbFile: kbFile.replace(/\\/g, '/'),
    sourceDoc: String(src.file || ''),
    sourceLocator: String(src.locator || ''),
    sourceConfidence: String(src.confidence || ''),
  };
}

const toArr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]).filter(x => x !== null && x !== undefined);

/**
 * 从测试方案原文提取冒烟用例名单（不硬编码，名单真源＝测试方案文档）。
 *
 * 真源优先级（新版方案的冻结清单高于旧版建议段）：
 *   1. 现行方案 §9.2「冒烟套件（冻结清单 `suites/smoke.yaml`）」表格 —— 按 §3.2 R1 零 OA 依赖
 *      与「各模块主链路最小闭环」原则重圈，且明确**移出**需求待定与 C 档复杂组合用例；
 *   2. 旧版方案「冒烟用例建议」段落（兜底，仅当现行方案不存在时使用）。
 *
 * 为什么必须这个顺序：旧版 V1.0 的「冒烟用例建议」含 `TC-CT-031`（pending: true / D-03 需求待定），
 * 而 pending 用例 oracle=exploratory、按知识库铁律不计通过率也不执行。若按旧名单导入，
 * 冒烟门禁（U21 要求冒烟用例步骤可执行、冒烟未 PASS 即停机）会被一条「本就不该执行」的用例卡死。
 * V2.0 已把它移出，故现行冻结清单才是唯一正确真源。
 *
 * @returns {{ids: string[], source: string, sentence: string, mode: string}}
 */
export function extractSmokeList(kbDir, planRelPath) {
  const candidates = planRelPath ? [planRelPath] : [
    'reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md',
    'reports/海天恒创CTRM一期_正式测试方案_V1.0_20261223.md',
  ];

  // —— 优先：现行方案的「冒烟套件（冻结清单」表格 ——
  for (const rel of candidates) {
    const text = readText(path.join(kbDir, rel));
    const i = text.indexOf('冒烟套件（冻结清单');
    if (i < 0) continue;
    // 表格范围：从冻结清单标题起，到引用块/下一节为止（表格行以 | 开头）
    const rest = text.slice(i);
    const lines = rest.split('\n');
    const picked = [];
    let started = false;
    for (const ln of lines) {
      if (/^\s*\|/.test(ln)) { started = true; picked.push(ln); continue; }
      if (started) break; // 表格结束
      if (/^\s*>/.test(ln)) break; // 进入引用块即止（「上表 N 条已核验…」）
    }
    const tableText = picked.join('\n');
    const ids = [...new Set(tableText.match(/TC-[A-Z]{2,3}-\d{2,3}/g) || [])];
    if (ids.length) {
      const headline = (rest.split('\n')[0] || '').replace(/\*/g, '').trim();
      const movesOut = (rest.match(/移出[^：:]*[：:]([^\n]*)/) || [])[1] || '';
      return {
        ids, source: rel, mode: 'frozen-suite-table',
        sentence: `${headline}${movesOut ? '｜方案明确移出：' + movesOut.replace(/\*/g, '').trim() : ''}`,
      };
    }
  }

  // —— 兜底：旧版方案的「冒烟用例建议」段落 ——
  for (const rel of candidates) {
    const text = readText(path.join(kbDir, rel));
    const i = text.indexOf('冒烟用例建议');
    if (i < 0) continue;
    const seg = text.slice(i, i + 500);
    // 名单止于「进 P0 回归必跑」这类后续说明，避免把非冒烟 P0 误当冒烟
    const stop = seg.search(/进\s*P0\s*回归必跑/);
    const head = stop > 0 ? seg.slice(0, stop) : seg;
    const ids = [...new Set(head.match(/TC-[A-Z]{2,3}-\d{2,3}/g) || [])];
    if (ids.length) {
      const sentence = head.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
      return { ids, source: rel, sentence, mode: 'legacy-suggestion' };
    }
  }
  return { ids: [], source: '', sentence: '', mode: 'none' };
}

/** 需求真源清单：requirements/source 下的全部文档（报告追溯用） */
export function listRequirementSources(kbDir) {
  const dir = path.join(kbDir, 'requirements/source');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => !f.startsWith('.')).sort()
    .map(f => ({ file: `requirements/source/${f}`, bytes: fs.statSync(path.join(dir, f)).size }));
}

/** 测试方案与模块方案文档清单 */
export function listPlanDocs(kbDir) {
  const out = [];
  const rep = path.join(kbDir, 'reports');
  if (!fs.existsSync(rep)) return out;
  for (const f of fs.readdirSync(rep)) {
    const p = path.join(rep, f);
    if (fs.statSync(p).isFile() && /\.(md|json)$/i.test(f)) out.push(`reports/${f}`);
    else if (fs.statSync(p).isDirectory()) {
      for (const g of fs.readdirSync(p)) out.push(`reports/${f}/${g}`);
    }
  }
  return out.sort();
}

/**
 * 绑定可执行实现。
 * bindings 形如 { "TC-CT-007": { use: [{use:"HT-UI/kb-case", args:{...}}], note: "..." } }
 * 未绑定的用例 → status=unbound（报告单列未执行原因），绝不伪装成可执行。
 */
export function applyBindings(kbCases, bindings = {}) {
  return kbCases.map(c => {
    const b = bindings[c.id];
    const bound = !!(b && Array.isArray(b.use) && b.use.length);
    return {
      ...c,
      bound,
      bindNote: bound ? String(b.note || '') : '',
      use: bound ? b.use : [],
      unboundReason: bound ? '' : unboundReasonOf(c),
    };
  });
}

function unboundReasonOf(c) {
  if (c.pending) return `需求待定（${c.pending_ref || 'D-xx'}）：知识库用例断言标注「需求待定」且 oracle=exploratory，按知识库铁律不计入通过率、不执行`;
  if (c.exec_note) return `知识库登记为未绑定可执行实现（exec 为空）：${c.exec_note}`;
  return '知识库登记为未绑定可执行实现（exec 为空），本轮未补实现';
}

/**
 * 生成 AITF 用例 JSON。
 * 关键：保留 kbSource 追溯块；assertions 原样搬运知识库文本与 oracle；
 *      已绑定 → status=executable；未绑定 → status=unbound（执行引擎不计通过率）。
 */
export function toAitfCase(c, { featureId, smoke = false } = {}) {
  const oracle = pickOracle(c);
  const base = {
    id: c.id,
    featureId,
    title: c.title,
    module_id: c.module ? `HT-${c.module}` : '',
    layer: normalizeLayer(c.layer),
    priority: c.priority || 'P1',
    criticality: c.criticality || '',
    core: !!c.core,
    smoke: !!smoke,
    oracle,
    reused: true,
    source: 'knowledge-base',
    kbSource: {
      file: c.kbFile,
      doc: c.sourceDoc,
      locator: c.sourceLocator,
      confidence: c.sourceConfidence,
      req: c.req,
      routes: c.routes,
      pending: c.pending,
      pending_ref: c.pending_ref,
    },
    preconditions: c.preconditions,
    steps: c.steps,
    assertions: c.assertions.map(a => ({
      kind: a.oracle.kind || a.kind || 'spec',
      expr: a.expr,
      oracleRef: a.oracle.ref || c.sourceDoc,
      note: a.oracle.note || '',
    })),
    tags: c.tags,
  };
  if (c.bound) {
    return { ...base, status: 'executable', use: c.use, bindNote: c.bindNote };
  }
  return { ...base, status: 'unbound', use: [], unboundReason: c.unboundReason };
}

// 执行引擎的 layer 取值为 ui|api|command|mixed；知识库为 ui|unit|api|requirement
export function normalizeLayer(l) {
  if (l === 'unit') return 'unit';
  if (l === 'api') return 'api';
  if (l === 'ui') return 'ui';
  return l || 'ui';
}

// Oracle 只认 spec / rule / baseline / db；exploratory 不计通过率（知识库铁律 3）
export function pickOracle(c) {
  const kinds = c.assertions.map(a => a.oracle.kind).filter(Boolean);
  if (c.pending || kinds.includes('exploratory')) return 'exploratory';
  if (kinds.includes('rule')) return 'rule';
  if (kinds.includes('db')) return 'db';
  if (kinds.includes('spec')) return 'spec';
  return 'unassigned';
}

/** 覆盖率统计：知识库全量 vs 已绑定 vs 已执行（报告与准出核算用） */
export function coverage(kbCases, results = []) {
  const byId = new Map(results.map(r => [r.id, r]));
  const stat = { total: kbCases.length, bound: 0, unbound: 0, executed: 0, byLayer: {}, byModule: {}, byPriority: {} };
  for (const c of kbCases) {
    const bump = (bucket, key) => { const k = key || '-'; bucket[k] = bucket[k] || { total: 0, bound: 0, executed: 0 }; bucket[k].total++; };
    bump(stat.byLayer, normalizeLayer(c.layer));
    bump(stat.byModule, c.module);
    bump(stat.byPriority, c.priority);
    const L = stat.byLayer[normalizeLayer(c.layer)];
    const M = stat.byModule[c.module || '-'];
    const P = stat.byPriority[c.priority || '-'];
    if (c.bound) { stat.bound++; L.bound++; M.bound++; P.bound++; } else stat.unbound++;
    const r = byId.get(c.id);
    if (r && r.verdict && r.verdict !== 'SKIP' && r.verdict !== 'UNBOUND') { stat.executed++; L.executed++; M.executed++; P.executed++; }
  }
  return stat;
}

/** 来源追溯表（Markdown）—— 报告必备：每条用例来自哪份文档、对应哪条 REQ */
export function traceabilityMarkdown(kbCases, results = []) {
  const byId = new Map(results.map(r => [r.id, r]));
  const L = [
    '| 用例 ID | 层级 | 模块 | 优先级 | 重要度 | 需求 REQ | 知识库用例文件 | 原始文档出处 | 执行裁决 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of kbCases) {
    const r = byId.get(c.id);
    const verdict = r ? r.verdict : (c.bound ? '未执行' : '未绑定实现');
    L.push(`| ${c.id} | ${c.layer} | ${c.module} | ${c.priority || '-'} | ${c.criticality || '-'} | ${c.req.join('、') || '—'} | \`${c.kbFile}\` | ${c.sourceDoc}${c.sourceLocator ? ' · ' + c.sourceLocator : ''} | ${verdict} |`);
  }
  return L.join('\n');
}
