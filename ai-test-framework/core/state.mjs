// 状态机与三道人工评审闸门（领域无关）
// 依据：ISO/IEC/IEEE 29119-2 测试过程、29119-3 文档化、OWASP Agentic AI Top 10「过度代理」
// 硬约束：AI 只产出草稿；三道闸门必须由人署名，且确认后产物发生变更即闸门失效。
import fs from 'node:fs';
import path from 'node:path';
import { assertSelfReview } from './review.mjs';
import { issueToken, verifyToken } from './token.mjs';
import { hashTree, stepsTree } from './hash.mjs'; // S1：哈希真源统一在 hash.mjs；state 不再转发 sha256/hashFile（S7 清理）
import { writeTextAtomic, readJson } from './fsutil.mjs';

export const STAGES = [
  'WAIT_ANALYSIS_REVIEW', // 需求分析结果待人确认
  'WAIT_CASE_REVIEW',     // 测试用例待人确认
  'READY',                // 方案与用例已放行
  'EXECUTING',            // 受控执行中
  'WAIT_REPORT_REVIEW',   // 测试报告待人确认
  'ARCHIVED',             // 归档
  'REWORK',               // 退回重做
];

// 三道人工闸门：与用户要求一一对应
export const GATES = {
  analysis: { action: 'analysis:approve', from: 'WAIT_ANALYSIS_REVIEW', next: 'WAIT_CASE_REVIEW', artifact: '0-analysis', label: '需求分析结果评审' },
  cases:    { action: 'cases:approve',    from: 'WAIT_CASE_REVIEW',     next: 'READY',            artifact: '1-plan/cases', label: '测试用例评审' },
  report:   { action: 'report:approve',   from: 'WAIT_REPORT_REVIEW',   next: 'ARCHIVED',         artifact: '3-report', label: '测试报告评审' },
};

export const AI_SIGNATURE_BLOCKLIST = new Set(['ai', 'agent', 'auto', 'bot', 'system', 'assistant', 'workbuddy', 'claude', 'gpt']);

export function statePath(root) { return path.join(root, 'state.json'); }

export function loadState(root) {
  const p = statePath(root);
  if (!fs.existsSync(p)) throw new Error(`轮次不存在：${p}`);
  return readJson(p);
}

export function saveState(root, s) {
  // B8：原子写（临时文件 + rename），崩溃/并发下 state.json 不出现半写或截断
  writeTextAtomic(statePath(root), JSON.stringify(s, null, 2) + '\n');
  return s;
}

export function initCampaign(root, { id, title, ref = '', createdBy = 'AI', contractVersion = 1 } = {}) {
  if (!id) throw new Error('initCampaign 需要 id');
  fs.mkdirSync(root, { recursive: true });
  for (const d of ['0-analysis', '1-plan/cases', '2-execute', '3-report']) {
    fs.mkdirSync(path.join(root, d), { recursive: true });
  }
  const s = {
    id, title, ref, createdBy, contractVersion,
    stage: contractVersion === 2 ? 'WAIT_CASE_REVIEW' : 'WAIT_ANALYSIS_REVIEW',
    createdAt: new Date().toISOString(),
    signatures: {},
    transitions: [],
    note: contractVersion === 2
      ? '五岗位契约 v2：AI 自检（L0+L1）后仅两处人工裁决（范围 cases / 报告 report）；不保存测试对象文档，只记只读指纹。'
      : 'AI 只产出草稿；三道人工评审闸门（需求分析、测试用例、测试报告）未署名不得推进。',
  };
  saveState(root, s);
  return s;
}

export function transition(s, action, by, note = '', drop = [], attest = '') {
  s.transitions.push({ at: new Date().toISOString(), by, action, note, drop, ...(attest ? { attest } : {}) });
}

// 人工署名：校验身份、阶段、重复确认；把被确认产物目录的指纹一起签入。
// 双通道：via='chat'（对话评审，attest=用户明确同意的原话）或 via='review-page'（审核页签名）。
export function approve(root, { stage, by, note = '', via = '', attest = '' }) {
  const s0 = loadState(root);
  if (s0.contractVersion === 2 && stage === 'analysis') {
    return { ok: false, code: 2, error: '契约 v2 下需求分析已折叠进 N1 内部，不设独立人工停顿；仅 cases / report 两处裁决' };
  }
  const gate = GATES[stage];
  if (!gate) throw new Error(`未知闸门：${stage}（可用：${Object.keys(GATES).join('|')}）`);
  // 无署名设计：个人使用不填姓名，审计统一记 local-user（AI 保留名仍拒绝）。
  const name = String(by || 'local-user').trim();
  if (AI_SIGNATURE_BLOCKLIST.has(name.toLowerCase())) {
    return { ok: false, code: 2, error: `拒绝保留署名「${name}」：闸门必须由人确认` };
  }
  if (via === 'chat' && !String(attest).trim()) {
    return { ok: false, code: 2, error: '对话评审（via=chat）必须携带 attest=用户明确同意的原话，AI 不得编造' };
  }
  const s = loadState(root);
  // B2：REWORK 退回后允许对该闸门重新署名；退回后产物已变，
  // cases/report 的旧 L0/L1 自检指纹必然失配（assertSelfReview 会拒绝），
  // 即重审语义 = 必须重做自检，旧自检结论不得复用。
  const rework = s.stage === 'REWORK' && s.rework_from === stage;
  if (s.stage !== gate.from && !rework) {
    return { ok: false, code: 2, error: `当前阶段 ${s.stage}，${gate.label} 要求阶段 ${gate.from}` };
  }
  if (s.signatures?.[stage]) {
    return { ok: false, code: 2, error: `${gate.label} 已确认，不可重复署名` };
  }
  const files = hashTree(path.join(root, gate.artifact));
  if (Object.keys(files).length === 0) {
    return { ok: false, code: 2, error: `闸门产物目录为空：${gate.artifact}，拒绝确认空草稿` };
  }
  // B4：用例闸门一并钉扎片段库（steps/index.json + 全部 impl），防「放行后替换执行代码」。
  // steps/index.json 不存在时 stepsTree 为空，签名行为与旧版一致（向后兼容）。
  let stepsPinned = false;
  if (stage === 'cases') {
    const st = stepsTree(path.resolve(root, '../..'));
    if (Object.keys(st).length) { Object.assign(files, st); stepsPinned = true; }
  }
  // 自检前置：用例与报告给人之前必须通过 L0 机检 + L1 独立评审，且自检后产物未变
  let sr = null;
  if (stage === 'cases' || stage === 'report') {
    sr = assertSelfReview(root, stage);
    if (!sr.ok) return { ok: false, code: sr.code, error: sr.reasons.join('；') };
  }
  s.signatures[stage] = { by: name, at: new Date().toISOString(), note, files,
    ...(stage === 'cases' && stepsPinned ? { stepsPinned: true } : {}),
    ...(via ? { via } : {}),
    ...(attest ? { attest } : {}),
    ...(sr ? { selfReview: { round: sr.round, conclusion: sr.conclusion } } : {}) };
  transition(s, gate.action, name, note, Object.keys(files), attest);
  s.stage = gate.next;
  delete s.rework_from; // 重审通过即脱离退回态（B2）
  saveState(root, s);
  // 用例放行即签发一次性执行令牌，下游执行节点必须凭令牌进入
  if (stage === 'cases') {
    const budgetFile = path.join(root, '0-analysis/budget.json');
    const budget = readJson(budgetFile, null);
    issueToken(root, { stage: 'cases', by: name, budget });
  }
  return { ok: true, code: 0, stage, by: name, next: gate.next, files: Object.keys(files).length,
    ...(sr ? { selfReview: sr.round } : {}) };
}

export function reject(root, { stage, by, note = '', attest = '' }) {
  const gate = GATES[stage];
  if (!gate) return { ok: false, code: 2, error: `未知闸门：${stage}` };
  const name = String(by || 'local-user').trim();
  if (AI_SIGNATURE_BLOCKLIST.has(name.toLowerCase())) {
    return { ok: false, code: 2, error: '退回必须由人发起（AI 保留署名拒绝）' };
  }
  const s = loadState(root);
  if (s.stage !== gate.from) return { ok: false, code: 2, error: `当前阶段 ${s.stage}，非 ${gate.from}` };
  if (!note) return { ok: false, code: 2, error: '退回必须写明原因 --note=<原因>' };
  delete s.signatures[stage];
  // B2：记录退回来源闸门供恢复；同时作废未消费的执行令牌（产物即将变更，旧令牌不得残留）；
  // 并清除该闸门的自检记录——机械强制「重审必须重做 L0/L1 自检」，不依赖产物指纹失配。
  s.rework_from = stage;
  delete s.executionToken;
  const srFile = stage === 'cases' ? '1-plan/self-review.json' : stage === 'report' ? '3-report/self-review.json' : '';
  if (srFile && fs.existsSync(path.join(root, srFile))) fs.rmSync(path.join(root, srFile));
  transition(s, `${stage}:reject`, name, note, [], attest);
  s.stage = 'REWORK';
  saveState(root, s);
  return { ok: true, code: 0, stage: 'REWORK' };
}

// 守卫：检查指定节点所需的前序人工闸门 + 产物防篡改；失败退出码 3
export function guard(root, need = 'execute') {
  const s = loadState(root);
  const v2 = s.contractVersion === 2;
  const required = v2
    ? (need === 'execute' || need === 'report-draft' ? ['cases']
      : need === 'archive' ? ['cases', 'report'] : [])
    : (need === 'execute' || need === 'report-draft' ? ['analysis', 'cases']
      : need === 'archive' ? ['analysis', 'cases', 'report'] : [need]);
  const reasons = [];
  for (const g of required) {
    const gate = GATES[g];
    const sig = s.signatures?.[g];
    if (!sig?.by) { reasons.push(`缺少人工闸门 ${gate.label}（${gate.action}）`); continue; }
    if (AI_SIGNATURE_BLOCKLIST.has(String(sig.by).toLowerCase())) {
      reasons.push(`闸门 ${gate.label} 署名非法：${sig.by}`);
      continue;
    }
    // B4：若签名时钉扎了片段库，守卫时对同一集合重算比对
    const now = { ...hashTree(path.join(root, gate.artifact)), ...(sig.stepsPinned ? stepsTree(path.resolve(root, '../..')) : {}) };
    const signed = sig.files || {};
    const same = Object.keys(signed).length === Object.keys(now).length
      && Object.keys(signed).every(k => signed[k] === now[k]);
    if (!same) reasons.push(`闸门 ${gate.label} 后产物被改动，签名失效（${gate.artifact}）`);
  }
  if (need === 'execute' && !['READY', 'EXECUTING'].includes(s.stage)) {
    reasons.push(`当前阶段 ${s.stage} 不允许执行，需 READY`);
  }
  if (need === 'execute' && !s.executionToken?.consumedAt) {
    const t = verifyToken(root, { stage: 'cases' });
    if (!t.ok) reasons.push(t.error);
  }
  return reasons.length ? { ok: false, code: 3, reasons } : { ok: true, code: 0, stage: s.stage, signedBy: Object.fromEntries(required.map(g => [g, s.signatures[g].by])) };
}

export function assertGuard(root, need = 'execute') {
  const r = guard(root, need);
  if (!r.ok) {
    const err = new Error(`闸门拒绝：\n  - ${r.reasons.join('\n  - ')}`);
    err.exitCode = r.code;
    throw err;
  }
  return r;
}
