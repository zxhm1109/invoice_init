// 指标口径唯一真源（B9）：报告、审核页、L0 机检引用同一实现，两次复算误差必须为 0。
// 口径原则（R07）：探索项/未执行/不完整项不计入通过率——分母只含真实裁决过的用例。
// 本模块为纯函数：无时钟、无随机、无外部状态，同样输入必得同样输出（可复算性由单测钉死）。
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJsonAtomic } from './fsutil.mjs';

export const METRIC_FORMULAS = Object.freeze({
  total: 'total = len(cases)',
  executed: 'executed = PASS + FAIL + DEFECT + BLOCKED（不含 SKIP / INCOMPLETE / UNVERIFIED / UNBOUND）',
  passRate: 'passRate = PASS / executed（executed = 0 时为 null，不算 100%）',
  defectRate: 'defectRate = DEFECT / executed（executed = 0 时为 null）',
  reuseRate: 'reuseRate = len(reused cases) / total（total = 0 时为 null）',
  defectClosureRate: 'defectClosureRate = closed / (open + closed)（无缺陷时为 null）',
  aiVerifiedRate: 'aiVerifiedRate = (PASS + DEFECT) / executed（executed = 0 时为 null）',
  aiFalsifiableRate: 'aiFalsifiableRate = falsifiableCount / total（total = 0 时为 null）',
  kbCoverage: 'kbCoverage = executed / total（知识库用例被真实执行的比例；未绑定实现的用例记 UNBOUND，不计入通过率）',
});

// B9（R06 单一口径）：三态结论判定的唯一实现——仅由结果汇总推导，不含闸门信息。
// review.mjs 的 R06 机检、report.mjs 的 conclusionOf 均引用本函数，杜绝两处口径漂移。
// 放在 metrics.mjs（无 state/report 依赖）以避免循环导入。
export function expectedConclusionOf(sum = {}) {
  if (sum.FAIL > 0 || sum.BLOCKED > 0) return '不通过';
  if (sum.DEFECT > 0) return '有条件通过（已知缺陷）';
  if (sum.PASS === 0) return '未执行';
  // 知识库铁律「不静默降级」：存在未绑定可执行实现的用例时不得宣布干净通过
  if (sum.UNBOUND > 0) return '有条件通过（存在未绑定实现用例）';
  return '通过';
}

// 从执行结果计算全部指标；入参只认结构化数据，不读文件（读文件留给调用方，便于分别复算）
export function computeMetrics({ cases = [], reuse = null, defectLog = null } = {}) {
  const list = Array.isArray(cases) ? cases : [];
  const c = { PASS: 0, FAIL: 0, DEFECT: 0, SKIP: 0, BLOCKED: 0, UNVERIFIED: 0, INCOMPLETE: 0, UNBOUND: 0 };
  for (const x of list) if (c[x.verdict] !== undefined) c[x.verdict]++;
  const executed = c.PASS + c.FAIL + c.DEFECT + c.BLOCKED;
  const reused = list.filter(x => x.reused).length;
  const open = Array.isArray(defectLog?.defects) ? defectLog.defects.filter(d => d.status === 'open').length : 0;
  const closed = Array.isArray(defectLog?.defects) ? defectLog.defects.filter(d => d.status === 'closed').length : 0;
  return {
    formulas: METRIC_FORMULAS,
    summary: c,
    total: list.length,
    executed,
    unbound: c.UNBOUND,
    kbCoverage: list.length ? Number((executed / list.length).toFixed(4)) : null,
    passRate: executed ? Number((c.PASS / executed).toFixed(4)) : null,
    defectRate: executed ? Number((c.DEFECT / executed).toFixed(4)) : null,
    reuseRate: list.length ? Number((reused / list.length).toFixed(4)) : null,
    defects: { open, closed },
    defectClosureRate: (open + closed) ? Number((closed / (open + closed)).toFixed(4)) : null,
    reuseDecision: reuse?.decision || null,
    aiFunnel: computeAiQualityFunnel(list),
  };
}

// AI 产出有效性漏斗（纯函数，可复算）：覆盖 计划总数 → 复用数 → 真实执行数 → 可证伪数 → 有效检出/验证数 → 缺陷检出数
export function computeAiQualityFunnel(cases = []) {
  const list = Array.isArray(cases) ? cases : [];
  const total = list.length;
  const reused = list.filter(x => x.reused).length;
  const aiGenerated = list.filter(x => !x.reused).length;
  const executed = list.filter(x => ['PASS', 'FAIL', 'DEFECT', 'BLOCKED'].includes(x.verdict)).length;
  const unbound = list.filter(x => x.verdict === 'UNBOUND').length;
  const verified = list.filter(x => x.verdict === 'PASS' || x.verdict === 'DEFECT').length;
  const defectsFound = list.filter(x => x.verdict === 'DEFECT').length;
  const failed = list.filter(x => x.verdict === 'FAIL').length;
  const blocked = list.filter(x => x.verdict === 'BLOCKED').length;
  const falsifiableCount = list.filter(x => x.falsifiable !== false && x.oracle !== 'exploratory').length;
  return {
    total,
    reused,
    aiGenerated,
    executed,
    unbound,
    verified,
    defectsFound,
    failed,
    blocked,
    falsifiableCount,
    aiVerifiedRate: executed ? Number((verified / executed).toFixed(4)) : null,
    aiDefectYield: executed ? Number((defectsFound / executed).toFixed(4)) : null,
    aiFalsifiableRate: total ? Number((falsifiableCount / total).toFixed(4)) : null,
  };
}

// 缺陷清单：DEFECT / FAIL 用例自动登记为 open 缺陷，闭环须人工裁决
export function collectDefects(cases = []) {
  return (Array.isArray(cases) ? cases : [])
    .filter(x => x.verdict === 'DEFECT' || x.verdict === 'FAIL')
    .map(x => ({
      id: `DEF-${x.id}`,
      caseId: x.id,
      title: x.title || '',
      verdict: x.verdict,
      location: x.evidence || `2-execute/evidence/${x.id}.json`,
      severity: x.severity || (x.verdict === 'DEFECT' ? '必须改' : '应该改'),
      status: 'open',
      openedAt: new Date().toISOString(),
    }));
}

export function defectLogPath(dir) { return path.join(dir, '3-report/defects.json'); }
export function defectClosurePath(dir) { return path.join(dir, '3-report/defect-closure.json'); }

// 闭环登记：逐条给出裁决（closed=接受为已知缺陷 / wontfix / fixed-verified），留痕署名。
// 时机约束：必须在报告 L1 自检登记之前完成——自检指纹钉扎 3-report/，闭环后再改文件会使自检失效。
export function closeDefects(dir, { decisions = {}, by, resolution = '' } = {}) {
  if (!by || !String(by).trim()) throw new Error('缺陷闭环必须署名（by），AI 不得代签');
  const p = defectLogPath(dir);
  const log = readJson(p, null);
  if (!log || !Array.isArray(log.defects)) throw new Error(`缺陷清单不存在或不可读：${p}`);
  const changed = [];
  for (const d of log.defects) {
    const dec = decisions[d.id] || decisions[d.caseId];
    if (!dec) continue;
    if (!['closed', 'wontfix', 'fixed-verified'].includes(dec.status)) {
      throw new Error(`缺陷 ${d.id} 裁决非法：${dec.status}（允许 closed / wontfix / fixed-verified）`);
    }
    d.status = dec.status === 'closed' ? 'closed' : dec.status;
    d.resolution = dec.resolution || resolution || '';
    d.closedBy = by;
    d.closedAt = new Date().toISOString();
    changed.push(d.id);
  }
  if (!changed.length) throw new Error('没有任何缺陷被裁决（decisions 为空或不匹配）');
  log.defects = log.defects; // 保持字段顺序稳定
  writeJsonAtomic(p, log);
  const closure = { at: new Date().toISOString(), by, resolution, closed: changed, log: log.defects };
  writeJsonAtomic(defectClosurePath(dir), closure);
  return { ok: true, closed: changed, by };
}

// 汇总报告所需的指标 + 缺陷清单（读文件入口；两次调用结果一致由纯函数保证）
// 重生成报告时保留既有 defects.json 中已经人工闭环的裁决留痕，防止覆盖重置为 open
export function metricsForReport(dir, { execResult, reuse = null } = {}) {
  const cases = execResult?.cases || [];
  const prevLog = readJson(defectLogPath(dir), null);
  const prevById = new Map((prevLog?.defects || []).map(d => [d.id, d]));
  const defects = collectDefects(cases).map(d => {
    const prev = prevById.get(d.id);
    if (!prev) return d;
    if (prev.status && prev.status !== 'open') {
      return {
        ...d,
        openedAt: prev.openedAt || d.openedAt,
        status: prev.status,
        resolution: prev.resolution || '',
        closedBy: prev.closedBy,
        closedAt: prev.closedAt,
      };
    }
    return { ...d, openedAt: prev.openedAt || d.openedAt };
  });
  const log = { at: new Date().toISOString(), defects };
  if (defects.length) writeJsonAtomic(defectLogPath(dir), log);
  return { metrics: computeMetrics({ cases, reuse, defectLog: readJson(defectLogPath(dir), log) }), defectLog: log };
}
