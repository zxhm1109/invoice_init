// 动态预算与停滞检测（领域无关、零第三方依赖）
// 核心口径：预算按任务大小活算；停机靠「不再前进」，不靠死等秒数。
// 超限/停滞一律 BLOCKED + 归属 + 下一步动作，不判 FAIL，也不悬着。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson } from './fsutil.mjs';

export const DEFAULT_BUDGET_PARAMS = Object.freeze({
  base: 60,             // 秒：前置探齐与上下文装配
  per_case: 45,         // 秒/用例
  per_step: 12,         // 秒/步骤
  env_extra: 30,        // 秒：UI / DB / ERP 等环境依赖附加
  hard_multiplier: 2.0, // 硬墙 = 软预算 × k
  retry_limit: 2,       // 同一动作最大重试次数
  stall_limit: 3,       // 连续无新状态/无新证据次数
  same_error_limit: 2,  // 同一错误重复次数（达到即停机）
});

const j = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };
const read = (p, d = null) => readJson(p, d);
const digest = o => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);

// 按任务量活算预算，不使用固定秒数
export function computeBudget({ cases = 1, steps = 0, envExtra = 0, config = {}, overrides = {} } = {}) {
  const params = { ...DEFAULT_BUDGET_PARAMS, ...(config.budget || {}), ...overrides };
  const nCases = Math.max(1, Number(cases) || 1);
  const nSteps = Math.max(0, Number(steps) || 0);
  const nEnv = Math.max(0, Number(envExtra) || 0);
  const soft = params.base + nCases * params.per_case + nSteps * params.per_step + nEnv * params.env_extra;
  const hard = Math.ceil(soft * params.hard_multiplier);
  return {
    formula: 'soft = base + cases*per_case + steps*per_step + env_extra; hard = soft * hard_multiplier',
    inputs: { cases: nCases, steps: nSteps, envExtra: nEnv },
    params,
    soft_budget_seconds: soft,
    hard_wall_seconds: hard,
    createdAt: new Date().toISOString(),
  };
}

// 从轮次实际产物推导工作量（用例数 / 步骤数 / 环境依赖标记）
export function estimateWorkload(dir) {
  const casesDir = path.join(dir, '1-plan/cases');
  const caseFiles = fs.existsSync(casesDir)
    ? fs.readdirSync(casesDir).filter(f => f.endsWith('.json') || f.endsWith('.yaml') || f.endsWith('.yml'))
    : [];
  let steps = 0;
  let envExtra = 0;
  for (const f of caseFiles) {
    const text = fs.readFileSync(path.join(casesDir, f), 'utf8');
    if (f.endsWith('.json')) {
      try {
        const c = JSON.parse(text);
        steps += Array.isArray(c.use) ? c.use.length : 0;
        steps += Array.isArray(c.steps) ? c.steps.length : 0;
      } catch { /* 文本用例按行粗估 */ }
    } else {
      steps += (text.match(/^\s*-\s+(?:action|use):/gm) || []).length;
    }
    if (/\b(ui|browser|playwright|erp|dbassert|database)\b/i.test(text)) envExtra += 1;
  }
  return { cases: Math.max(1, caseFiles.length), steps, envExtra };
}

export function budgetPath(dir) { return path.join(dir, '0-analysis/budget.json'); }

export function ensureBudget(dir, { config = {}, overrides = {}, recompute = false } = {}) {
  const existing = recompute ? null : read(budgetPath(dir));
  if (existing) return existing;
  const workload = estimateWorkload(dir);
  const budget = computeBudget({ ...workload, config, overrides });
  j(budgetPath(dir), budget);
  return budget;
}

// 快速失败带出口：原因 + 归属 + 下一步动作
// S4：STEP_TIMEOUT 归环境——被测系统/依赖不响应属于环境问题，恢复后重跑，不改判产品结论。
export function classifyBlock(reason, code, errorKey = '') {
  const signal = `${code}|${errorKey}`;
  const owner = /^(ENV_|AUTH_|TOKEN_|NETWORK_)|(?:^|\|)(?:ENV_|AUTH_|TOKEN_|NETWORK_)/.test(signal)
    || signal.includes('STEP_TIMEOUT')
    ? '环境'
    : /^(STEP_MISSING|MODULE_MISSING|FRAMEWORK_MISSING|REVIEW_)|(?:^|\|)(?:STEP_MISSING|MODULE_MISSING|FRAMEWORK_MISSING|REVIEW_)/.test(signal)
      ? '工具' : '被测对象';
  const nextAction = owner === '环境'
    ? '恢复环境/凭据后重跑本轮次，勿改判产品结论'
    : owner === '工具'
      ? '补齐缺失片段/模块或修复自检问题后重跑，禁止跳过节点'
      : '登记事件（incident）并交人工裁决，不得改写为 PASS';
  return { reason, code, owner, nextAction };
}

// S6 语义决策（两类停机信号解耦，阈值互不挤占）：
//   STALL_REPEAT_ERROR —— 停滞信号：同一错误**连续**出现超过 same_error_limit 次
//     （中间有新状态/新证据即清零重计）。检测「卡死在同一个错上不动」。
//   RETRY_LIMIT —— 资源信号：同一**动作**（label，如 用例/步骤）在整个执行过程中的
//     累计重试次数超过 retry_limit 次（首次尝试不计入）。检测「反复重试消耗预算」，
//     即使每次失败之间有进展也算。两个信号独立触发，互不覆盖：
//     连续同错先撞 STALL_REPEAT_ERROR；间歇性同错（每次都有一点进展）绕过停滞检测、
//     最终撞 RETRY_LIMIT。阈值边界（retry_limit=2 时）：
//       第 1 次失败=初始尝试（不计）→ 第 2、3 次=重试（允许）→ 第 4 次失败=RETRY_LIMIT 停机。
//       连续同错第 3 次（streak > same_error_limit=2）=STALL_REPEAT_ERROR 停机。
export class BudgetTracker {
  constructor({ dir, budget, now = () => Date.now(), traceFile }) {
    this.dir = dir;
    this.budget = budget || ensureBudget(dir);
    this.now = now;
    this.startedAt = now();
    this.traceFile = traceFile || path.join(dir, '2-execute/budget-trace.jsonl');
    this.lastSignature = null;
    this.noProgressStreak = 0;
    this.errorStreak = {};
    this.retryCount = {};
    this.progressCount = 0;
  }

  elapsedSeconds() { return Math.max(0, (this.now() - this.startedAt) / 1000); }

  // 每次节点推进/证据落盘后调用；返回是否允许继续
  tick({ stateHash = '', evidenceCount = 0, errorKey = '', label = '' } = {}) {
    const signature = `${stateHash}|${evidenceCount}`;
    const progressed = signature !== this.lastSignature;
    if (progressed) {
      this.lastSignature = signature;
      this.noProgressStreak = 0;
      this.progressCount++;
    } else {
      this.noProgressStreak++;
    }
    const errors = { ...this.errorStreak };
    for (const k of Object.keys(errors)) if (k !== errorKey) delete errors[k];
    if (errorKey) errors[errorKey] = (this.errorStreak[errorKey] || 0) + 1;
    this.errorStreak = errors;
    // S6：累计重试按「动作」（label）计数，与错误内容无关——同一动作换了错误文案
    // 依然在消耗重试预算；label 缺省时退回 errorKey。
    const actionKey = label || errorKey;
    if (errorKey && actionKey) this.retryCount[actionKey] = (this.retryCount[actionKey] || 0) + 1;

    const elapsed = this.elapsedSeconds();
    const p = this.budget.params;
    let block = null;
    if (elapsed > this.budget.hard_wall_seconds) {
      block = classifyBlock(`硬墙超限：${elapsed.toFixed(1)}s > ${this.budget.hard_wall_seconds}s（软预算 ${this.budget.soft_budget_seconds}s）`, 'BUDGET_HARD_WALL');
    } else if (errorKey && (this.errorStreak[errorKey] || 0) > p.same_error_limit) {
      block = classifyBlock(`同一错误连续 ${this.errorStreak[errorKey]} 次：${errorKey}`, 'STALL_REPEAT_ERROR', errorKey);
    } else if (this.noProgressStreak >= p.stall_limit) {
      block = classifyBlock(`连续 ${this.noProgressStreak} 次无新状态/无新证据`, 'STALL_NO_PROGRESS');
    } else if (errorKey && actionKey && (this.retryCount[actionKey] || 0) > p.retry_limit + 1) {
      // S6：累计口径——首次尝试 + retry_limit 次重试用尽后仍失败即停机
      block = classifyBlock(`动作「${actionKey}」累计失败 ${(this.retryCount[actionKey] || 0)} 次，超过重试上限 ${p.retry_limit}（S6：与停滞检测解耦，按动作累计而非连续）`, 'RETRY_LIMIT', errorKey);
    }

    const entry = {
      at: new Date().toISOString(), label, elapsed_seconds: Number(elapsed.toFixed(2)),
      signature, progressed, no_progress_streak: this.noProgressStreak,
      errorKey, error_streak: this.errorStreak[errorKey] || 0,
      action_retries: actionKey ? (this.retryCount[actionKey] || 0) : 0,
      progress_count: this.progressCount, block,
    };
    // S4：trace 日志轮转——超过 2MB 归档为 .1（保留一代），长跑不无限增长
    fs.mkdirSync(path.dirname(this.traceFile), { recursive: true });
    try {
      if (fs.existsSync(this.traceFile) && fs.statSync(this.traceFile).size > 2 * 1024 * 1024) {
        fs.renameSync(this.traceFile, `${this.traceFile}.1`);
      }
    } catch { /* 轮转失败不阻断执行 */ }
    fs.appendFileSync(this.traceFile, JSON.stringify(entry) + '\n', 'utf8');
    return { ok: !block, block, ...entry };
  }

  // 根据预算与当前进度给出单一入口的可读摘要
  status() {
    return {
      soft_budget_seconds: this.budget.soft_budget_seconds,
      hard_wall_seconds: this.budget.hard_wall_seconds,
      elapsed_seconds: Number(this.elapsedSeconds().toFixed(2)),
      progress_count: this.progressCount,
      no_progress_streak: this.noProgressStreak,
      error_streak: this.errorStreak,
      inputs: this.budget.inputs,
    };
  }
}

export function budgetDigest(budget) { return digest(budget); }
