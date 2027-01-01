// 海天 UI 层逐条结果判定片段：读取 ui_suite 全量真实浏览器执行产出的 manifest.json
// 严格按套件真实裁决转换：PASS 才 ok:true；BLOCKED 原样保留 BLOCKED，不降级为 FAIL 或 PASS。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASELIB = path.resolve(HERE, '../../../caselib');

export default async function run(ctx = {}, args = {}) {
  const uiId = args.uiId;
  if (!uiId) return { ok: false, blocked: true, blockReason: '缺少 args.uiId', result: { reason: '缺少 args.uiId' } };
  const campaignId = ctx?.campaign?.id || 'manual';
  const outDir = ctx?.vars?.__uiOutDir || path.join(CASELIB, `reports/ui/aitf-haitian-${campaignId}`);
  const mf = path.join(outDir, 'manifest.json');
  if (!fs.existsSync(mf)) {
    return {
      ok: false, blocked: true, blockReason: 'UI_SUITE_MANIFEST_MISSING',
      result: { reason: 'UI 套件未产出 manifest.json', outDir },
      vars: { __uiOutDir: outDir },
    };
  }
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  const rec = (manifest.cases || []).find(c => c.case_id === uiId);
  const result = rec || {
    case_id: uiId, verdict: 'BLOCKED', blocked: true, block_reason: 'UI_CASE_NOT_EXECUTED',
    assertions: [], ticket: null, screenshot: '', shot_sha256: '',
    suite: { total: manifest.total, pass: manifest.pass, fail: manifest.fail, blocked: manifest.blocked },
  };
  const assertions = Array.isArray(result.assertions) ? result.assertions : [];
  const ticket = typeof result.ticket === 'object' ? (result.ticket?.code || '') : String(result.ticket || '');
  const shotRel = result.screenshot ? path.join(outDir, result.screenshot) : '';
  const sha = result.shot_sha256 || result.screenshot_sha256 || '';
  // 步骤覆盖审计与 AI 单据标记来自 UI 套件逐用例落盘的 *-step-coverage.json
  // 不把完整 steps 明细塞进 manifest，仅提升汇总与问题码，供报告展示与复测依据
  let stepCoverage = null;
  let aiMark = '';
  const covFile = path.join(outDir, `${uiId}-step-coverage.json`);
  if (fs.existsSync(covFile)) {
    try {
      const cov = JSON.parse(fs.readFileSync(covFile, 'utf8'));
      stepCoverage = {
        totalSteps: cov.totalSteps,
        executedSteps: cov.executedSteps,
        coverage: cov.coverage,
        issueCodes: cov.issueCodes || [],
        formUnresolved: cov.formUnresolved || [],
        detailedButSkipped: (cov.detailedButSkipped || []).map(x => ({ index: x.index, reason: x.reason })),
        insufficientDetail: cov.insufficientDetail || [],
      };
      aiMark = cov.aiMark || '';
    } catch { /* 覆盖文件损坏不阻断执行 */ }
  }
  const enriched = {
    ...result,
    ticket,
    screenshot: shotRel,
    screenshot_sha256: sha,
    shot_sha256: sha,
    assertions,
    evidenceRef: result.evidenceRef || '',
    // 控制证据体积（token 消耗）：逐条请求已在 *-steps.json 留全量，此处仅保留末尾 60 条摘要
    requests: Array.isArray(result.requests) ? result.requests.slice(-60) : result.requests,
    netErrors: Array.isArray(result.netErrors) ? result.netErrors.slice(-30) : result.netErrors,
    evidenceKind: ticket ? (result.evidenceKind || 'business-document') : (result.evidenceKind || 'no-business-document'),
    stepCoverage,
    aiMark,
  };
  if (ctx?.evidenceDir) {
    fs.mkdirSync(ctx.evidenceDir, { recursive: true });
    fs.writeFileSync(path.join(ctx.evidenceDir, `UI-${uiId}.json`), JSON.stringify(enriched, null, 2), 'utf8');
  }
  // 顶层字段供 AITF promoteEvidence 提升到用例记录并进入 R05 证据机检与报告截图内嵌
  // UI 每用例真实耗时：套件逐用例 started_at/finished_at 差值，供 pipeline 修正外层串行计时
  const startedMs = Date.parse(result.started_at || '');
  const finishedMs = Date.parse(result.finished_at || '');
  const uiDurationMs = Number.isFinite(startedMs) && Number.isFinite(finishedMs) && finishedMs >= startedMs
    ? finishedMs - startedMs : null;
  const base = { ...enriched, result: enriched, vars: { __uiOutDir: outDir, ...(uiDurationMs ? { uiDurationMs } : {}) } };
  if (result.blocked || result.verdict === 'BLOCKED') {
    return { ...base, ok: false, blocked: true, blockReason: result.block_reason || 'UI_CASE_BLOCKED', nextAction: '补齐 UI 前置条件后重跑' };
  }
  const ok = result.verdict === 'PASS' && assertions.length > 0 && assertions.every(a => a.pass);
  return { ...base, ok };
}
