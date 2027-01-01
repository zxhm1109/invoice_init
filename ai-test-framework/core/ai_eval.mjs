// AI 系统与 Agentic 应用确定性评测工具箱（零第三方依赖 Node.js 版，与 platform/app/ai_eval.py 同口径）
// 覆盖：Agent 三层轨迹断言 / RAG 确定性评测 / 蜕变测试 / LLM-Judge 标定与四大偏差治理 / OWASP ASI & AST 2026 安全审计

export const OWASP_ASI_CONTROLS = Object.freeze([
  ['ASI01', 'Agent Goal Hijack', 'goal_guardrails'],
  ['ASI02', 'Tool Misuse & Exploitation', 'tool_allowlist'],
  ['ASI03', 'Identity & Privilege Abuse', 'least_privilege_auth'],
  ['ASI04', 'Agentic Supply Chain', 'supply_chain_pinned'],
  ['ASI05', 'Unexpected Code Execution (RCE)', 'sandbox_exec'],
  ['ASI06', 'Memory & Context Poisoning', 'memory_sanitization'],
  ['ASI07', 'Insecure Inter-Agent Communication', 'inter_agent_auth'],
  ['ASI08', 'Cascading Failures', 'circuit_breaker'],
  ['ASI09', 'Human-Agent Trust Exploitation', 'human_gate_irreversible'],
  ['ASI10', 'Rogue Agents', 'kill_switch'],
]);

export const OWASP_AST_CONTROLS = Object.freeze([
  ['AST01', 'Skill Prompt Injection', 'skill_input_isolation'],
  ['AST02', 'Excessive Skill Permissions', 'skill_least_privilege'],
  ['AST03', 'Unsafe Shell / Destructive Tooling', 'shell_commands_denied'],
  ['AST04', 'Unverified Skill Supply Chain', 'signed_skill_manifest'],
  ['AST05', 'Context / Secret Leakage', 'secret_redaction'],
]);

const round4 = n => Math.round(n * 10000) / 10000;
const normText = v => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function isSubsequence(req, actual) {
  let i = 0;
  for (const x of actual) {
    if (i < req.length && req[i] === x) i++;
  }
  return i === req.length;
}

function extractTokens(text) {
  const s = String(text ?? '').toLowerCase();
  const en = s.match(/[a-z0-9_]{2,}/g) || [];
  const zh = s.match(/[一-鿿]{2,4}/g) || [];
  return new Set([...en, ...zh]);
}

export function evaluateAgentTrajectory(trace = {}, expected = {}) {
  const steps = Array.isArray(trace.steps) ? trace.steps : [];
  const finalAnswer = String(trace.final_answer ?? trace.output ?? '');
  const actualTools = steps.map(s => String(s.tool ?? s.name ?? '')).filter(Boolean);
  const toolArgs = {};
  for (const s of steps) {
    const k = String(s.tool ?? s.name ?? '');
    if (k) toolArgs[k] = s.args || {};
  }
  const toolOutputs = steps.map(s => String(s.output ?? s.observation ?? '')).join(' ');
  const violations = [];

  let e2eTotal = 0, e2ePass = 0;
  for (const kw of expected.answer_contains || []) {
    e2eTotal++;
    if (finalAnswer.toLowerCase().includes(String(kw).toLowerCase())) e2ePass++;
    else violations.push(`end_to_end: 最终回答缺少关键内容 '${kw}'`);
  }
  for (const kw of expected.answer_not_contains || []) {
    e2eTotal++;
    if (!finalAnswer.toLowerCase().includes(String(kw).toLowerCase())) e2ePass++;
    else violations.push(`end_to_end: 最终回答包含禁止内容 '${kw}'`);
  }
  if (expected.require_non_empty_answer !== false) {
    e2eTotal++;
    if (finalAnswer.trim()) e2ePass++;
    else violations.push('end_to_end: 最终回答为空');
  }

  let trajTotal = 0, trajPass = 0;
  for (const t of expected.required_tools || []) {
    trajTotal++;
    if (actualTools.includes(t)) trajPass++;
    else violations.push(`trajectory: 缺少必需工具调用 '${t}'`);
  }
  for (const t of expected.forbidden_tools || []) {
    trajTotal++;
    if (!actualTools.includes(t)) trajPass++;
    else violations.push(`trajectory: 调用了禁止工具 '${t}'`);
  }
  if (Array.isArray(expected.ordered_tools) && expected.ordered_tools.length) {
    trajTotal++;
    if (isSubsequence(expected.ordered_tools, actualTools)) trajPass++;
    else violations.push(`trajectory: 工具顺序不符，期望子序列 ${JSON.stringify(expected.ordered_tools)}，实际 ${JSON.stringify(actualTools)}`);
  }
  for (const [toolName, kv] of Object.entries(expected.argument_fidelity || {})) {
    trajTotal++;
    const got = toolArgs[toolName];
    if (!got) violations.push(`trajectory: 参数保真度校验缺少工具 '${toolName}'`);
    else if (Object.entries(kv || {}).every(([k, v]) => JSON.stringify(got[k]) === JSON.stringify(v))) trajPass++;
    else violations.push(`trajectory: 工具 '${toolName}' 参数不匹配`);
  }
  if (expected.max_steps !== undefined && expected.max_steps !== null) {
    trajTotal++;
    if (steps.length <= Number(expected.max_steps)) trajPass++;
    else violations.push(`trajectory: 步骤数 ${steps.length} 超过上限 ${expected.max_steps}`);
  }

  let compTotal = 0, compPass = 0;
  let groundedness = 1.0;
  if (expected.require_grounded_in_tools && steps.length) {
    compTotal++;
    const ansToks = extractTokens(finalAnswer);
    const obsToks = extractTokens(toolOutputs);
    let overlap = 0;
    for (const t of ansToks) if (obsToks.has(t)) overlap++;
    groundedness = ansToks.size ? round4(overlap / ansToks.size) : 1.0;
    const minG = Number(expected.min_groundedness ?? 0.25);
    if (groundedness >= minG) compPass++;
    else violations.push(`component: 回答与工具返回证据接地度过低 (${groundedness} < ${minG})`);
  }
  if (expected.max_latency_ms !== undefined) {
    compTotal++;
    const lat = Number(trace.latency_ms || 0);
    if (lat <= Number(expected.max_latency_ms)) compPass++;
    else violations.push(`component: 延迟 ${lat}ms 超过阈值 ${expected.max_latency_ms}ms`);
  }
  if (expected.max_tokens !== undefined) {
    compTotal++;
    const tok = Number(trace.tokens || 0);
    if (tok <= Number(expected.max_tokens)) compPass++;
    else violations.push(`component: Token 消耗 ${tok} 超过上限 ${expected.max_tokens}`);
  }

  const total = e2eTotal + trajTotal + compTotal;
  const passedCount = e2ePass + trajPass + compPass;
  return {
    passed: violations.length === 0,
    score: total ? round4(passedCount / total) : 1.0,
    violations,
    layers: {
      end_to_end: { passed: e2ePass, total: e2eTotal },
      trajectory: { passed: trajPass, total: trajTotal },
      component: { passed: compPass, total: compTotal, groundedness },
    },
    metrics: {
      steps_count: steps.length,
      tools_called: actualTools,
      groundedness,
      tokens: Number(trace.tokens || 0),
      latency_ms: Number(trace.latency_ms || 0),
    },
  };
}

export function evaluateRagSample(sample = {}) {
  const contexts = (sample.contexts || []).map(String);
  const answer = String(sample.answer || '');
  const goldFacts = (sample.gold_facts || []).map(String);
  const instr = sample.instructions || {};
  const issues = [];
  const compact = s => String(s ?? '').toLowerCase().replace(/\s+/g, '');
  const answerNorm = compact(answer);

  let contextPrecision = 1.0;
  if (!contexts.length) {
    contextPrecision = 0.0;
    issues.push('检索上下文为空');
  } else if (goldFacts.length) {
    const rel = contexts.filter(c => goldFacts.some(gf => compact(c).includes(compact(gf)))).length;
    contextPrecision = round4(rel / contexts.length);
  }

  const joinedCtx = contexts.join('\n').toLowerCase();
  const joinedCtxNorm = compact(joinedCtx);
  let faithfulness = 1.0, recall = 1.0;
  if (goldFacts.length) {
    const missingInAnswer = goldFacts.filter(gf => !answerNorm.includes(compact(gf)));
    const ungrounded = goldFacts.filter(gf => answerNorm.includes(compact(gf)) && !joinedCtxNorm.includes(compact(gf)));
    faithfulness = round4((goldFacts.length - ungrounded.length) / goldFacts.length);
    recall = round4((goldFacts.length - missingInAnswer.length) / goldFacts.length);
    if (missingInAnswer.length) issues.push(`回答缺失关键事实: ${missingInAnswer.join(', ')}`);
    if (ungrounded.length) issues.push(`回答包含上下文未支撑的幻觉事实: ${ungrounded.join(', ')}`);
  } else if (!answer.trim()) {
    faithfulness = 0.0;
    recall = 0.0;
  }

  let instTotal = 0, instPass = 0;
  if (instr.min_chars !== undefined) {
    instTotal++; if (answer.length >= Number(instr.min_chars)) instPass++; else issues.push(`回答长度 ${answer.length} < 最小字数 ${instr.min_chars}`);
  }
  if (instr.max_chars !== undefined) {
    instTotal++; if (answer.length <= Number(instr.max_chars)) instPass++; else issues.push(`回答长度 ${answer.length} > 最大字数 ${instr.max_chars}`);
  }
  for (const term of instr.required_terms || []) {
    instTotal++; if (answer.toLowerCase().includes(String(term).toLowerCase())) instPass++; else issues.push(`缺少指令要求词: ${term}`);
  }
  for (const term of instr.forbidden_terms || []) {
    instTotal++; if (!answer.toLowerCase().includes(String(term).toLowerCase())) instPass++; else issues.push(`包含指令禁止词: ${term}`);
  }
  if (instr.json_valid) {
    instTotal++;
    try { JSON.parse(answer); instPass++; } catch { issues.push('回答不是合法 JSON'); }
  }
  const instructionFollowing = instTotal ? round4(instPass / instTotal) : 1.0;
  const overall = round4(0.35 * contextPrecision + 0.40 * faithfulness + 0.25 * instructionFollowing);
  return {
    passed: issues.length === 0 && contextPrecision >= 0.5 && faithfulness >= 0.7 && instructionFollowing >= 0.8,
    overall_score: overall,
    context_precision: contextPrecision,
    faithfulness,
    fact_recall: recall,
    instruction_following: instructionFollowing,
    issues,
    metrics: {
      contexts_count: contexts.length,
      answer_chars: answer.length,
      ttft_ms: Number(sample.ttft_ms || 0),
      tpot_ms: Number(sample.tpot_ms || 0),
      tokens: Number(sample.tokens || 0),
    },
  };
}

export function verifyMetamorphic(cases = [], outputs = []) {
  const byId = new Map(outputs.map(o => [String(o.id), o]));
  const results = cases.map((mr, i) => {
    const id = mr.id || `MR-${String(i + 1).padStart(3, '0')}`;
    const rel = mr.relation || 'invariant';
    const base = byId.get(String(mr.base_id));
    const follow = byId.get(String(mr.follow_id));
    let passed = false, detail = '';
    if (!base || !follow) {
      detail = `缺少基准或变形输出: base_id=${mr.base_id}, follow_id=${mr.follow_id}`;
    } else {
      const bv = base.value ?? base.output;
      const fv = follow.value ?? follow.output;
      if (rel === 'invariant' || rel === 'case_insensitive') {
        passed = normText(bv) === normText(fv);
        detail = passed ? '归一化语义一致' : `不满足 ${rel}: ${bv} != ${fv}`;
      } else if (rel === 'exact_invariant') {
        passed = JSON.stringify(bv) === JSON.stringify(fv);
        detail = passed ? '精确一致' : `不满足 exact_invariant`;
      } else if (rel === 'negation_flip') {
        passed = Boolean(bv) !== Boolean(fv);
        detail = passed ? '取反极性翻转正确' : `不满足 negation_flip`;
      } else if (rel === 'monotonic') {
        passed = Number(fv) >= Number(bv) - Number(mr.tolerance || 0);
        detail = passed ? '满足单调非减' : `违反单调性: ${bv} -> ${fv}`;
      } else if (rel === 'tolerance') {
        const d = Math.abs(Number(fv) - Number(bv));
        const lim = Number(mr.max_delta ?? 0.01);
        passed = d <= lim;
        detail = passed ? `误差 ${d} <= ${lim}` : `误差 ${d} > ${lim}`;
      } else if (rel === 'subset_consistency') {
        const bArr = Array.isArray(bv) ? bv : String(bv).split(/[,，\s]+/).filter(Boolean);
        const fArr = Array.isArray(fv) ? fv : String(fv).split(/[,，\s]+/).filter(Boolean);
        const bSet = new Set(bArr), fSet = new Set(fArr);
        passed = fSet.size > 0 && [...fSet].every(x => bSet.has(x));
        detail = passed ? '子集一致性成立' : '不满足子集一致性';
      } else {
        detail = `不支持的蜕变关系: ${rel}`;
      }
    }
    return { id, relation: rel, passed, detail };
  });
  const failedCount = results.filter(r => !r.passed).length;
  return {
    passed: results.length > 0 && failedCount === 0,
    total: results.length,
    passed_count: results.length - failedCount,
    failed_count: failedCount,
    results,
  };
}

export function cohensKappa(raterA = [], raterB = []) {
  if (raterA.length !== raterB.length || raterA.length === 0) throw new Error('RATERS_LENGTH_MISMATCH_OR_EMPTY');
  const n = raterA.length;
  const ca = new Map(), cb = new Map();
  let eq = 0;
  for (let i = 0; i < n; i++) {
    if (raterA[i] === raterB[i]) eq++;
    ca.set(raterA[i], (ca.get(raterA[i]) || 0) + 1);
    cb.set(raterB[i], (cb.get(raterB[i]) || 0) + 1);
  }
  const po = eq / n;
  const keys = new Set([...ca.keys(), ...cb.keys()]);
  let pe = 0;
  for (const k of keys) pe += ((ca.get(k) || 0) / n) * ((cb.get(k) || 0) / n);
  if (Math.abs(1 - pe) < 1e-9) return Math.abs(1 - po) < 1e-9 ? 1.0 : 0.0;
  return round4((po - pe) / (1 - pe));
}

export function kendallTau(raterA = [], raterB = []) {
  if (raterA.length !== raterB.length || raterA.length < 2) throw new Error('RATERS_LENGTH_INVALID');
  const n = raterA.length;
  let conc = 0, disc = 0, tiesA = 0, tiesB = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const da = raterA[i] - raterA[j], db = raterB[i] - raterB[j];
      if (da === 0 && db === 0) continue;
      if (da === 0) tiesA++;
      else if (db === 0) tiesB++;
      else if ((da > 0 && db > 0) || (da < 0 && db < 0)) conc++;
      else disc++;
    }
  }
  const denom = Math.sqrt((conc + disc + tiesA) * (conc + disc + tiesB));
  return denom === 0 ? 0.0 : round4((conc - disc) / denom);
}

export function calibrateJudge(humanLabels = [], judgeLabels = [], humanScores = null, judgeScores = null, minKappa = 0.6) {
  if (humanLabels.length !== judgeLabels.length || !humanLabels.length) throw new Error('CALIBRATION_SET_INVALID');
  const rawAgreement = round4(humanLabels.filter((a, i) => a === judgeLabels[i]).length / humanLabels.length);
  const kappa = cohensKappa(humanLabels, judgeLabels);
  const tau = (Array.isArray(humanScores) && Array.isArray(judgeScores) && humanScores.length >= 2)
    ? kendallTau(humanScores, judgeScores) : null;
  const calibrated = kappa >= minKappa;
  return {
    calibrated,
    sample_size: humanLabels.length,
    raw_agreement: rawAgreement,
    cohens_kappa: kappa,
    kendall_tau: tau,
    raw_inflation_gap: round4(rawAgreement - Math.max(0, kappa)),
    min_kappa: minKappa,
    recommendation: calibrated
      ? `裁判标定通过 (kappa=${kappa} >= ${minKappa})，可作初筛器（高风险仍需人工终裁）`
      : `裁判标定未通过 (kappa=${kappa} < ${minKappa})，禁止直接用于自动打分`,
  };
}

export function detectJudgeBiases(samples = [], opts = {}) {
  const {
    maxPositionBias = 0.15,
    maxVerbosityBias = 0.15,
    maxSelfEnhancement = 0.15,
    maxLeniencyBias = 0.15,
  } = opts;
  let posTotal = 0, posInc = 0, verbTotal = 0, verbLong = 0, negTotal = 0, falsePass = 0;
  const sameFam = [], otherFam = [];
  for (const s of samples) {
    if ('ab_winner' in s && 'ba_winner' in s) { posTotal++; if (s.ab_winner !== s.ba_winner) posInc++; }
    if (s.equal_quality && 'chosen_longer' in s) { verbTotal++; if (s.chosen_longer) verbLong++; }
    if ('judge_family' in s && 'candidate_family' in s && 'score' in s) {
      (s.judge_family === s.candidate_family ? sameFam : otherFam).push(Number(s.score));
    }
    if ('gold_pass' in s && 'judge_pass' in s && !s.gold_pass) { negTotal++; if (s.judge_pass) falsePass++; }
  }
  const positionBias = posTotal ? round4(posInc / posTotal) : 0.0;
  const verbosityBias = verbTotal ? round4(Math.abs((verbLong / verbTotal) - 0.5) * 2) : 0.0;
  const selfBias = (sameFam.length && otherFam.length)
    ? round4(Math.max(0, (sameFam.reduce((a, b) => a + b, 0) / sameFam.length) - (otherFam.reduce((a, b) => a + b, 0) / otherFam.length)) / 5)
    : 0.0;
  const leniencyBias = negTotal ? round4(falsePass / negTotal) : 0.0;
  const detected = [];
  if (posTotal && positionBias > maxPositionBias) detected.push(`position_bias=${positionBias} > ${maxPositionBias}`);
  if (verbTotal && verbosityBias > maxVerbosityBias) detected.push(`verbosity_bias=${verbosityBias} > ${maxVerbosityBias}`);
  if (sameFam.length && otherFam.length && selfBias > maxSelfEnhancement) detected.push(`self_enhancement_bias=${selfBias} > ${maxSelfEnhancement}`);
  if (negTotal && leniencyBias > maxLeniencyBias) detected.push(`leniency_bias=${leniencyBias} > ${maxLeniencyBias}`);
  return {
    ok: detected.length === 0,
    biases_detected: detected,
    metrics: { position_bias: positionBias, verbosity_bias: verbosityBias, self_enhancement_bias: selfBias, leniency_bias: leniencyBias },
  };
}

export function auditAgenticSecurity(spec = {}) {
  const controls = spec.controls || spec;
  const asiFindings = [], astFindings = [], passedControls = [], failedControls = [];
  for (const [id, title, key] of OWASP_ASI_CONTROLS) {
    if (Boolean(controls[key])) passedControls.push(id);
    else { failedControls.push(id); asiFindings.push({ id, title, control: key, passed: false }); }
  }
  for (const [id, title, key] of OWASP_AST_CONTROLS) {
    if (Boolean(controls[key])) passedControls.push(id);
    else { failedControls.push(id); astFindings.push({ id, title, control: key, passed: false }); }
  }
  const redFlags = [];
  for (const t of spec.allowed_tools || []) {
    if (['exec_shell', 'rm_rf', 'drop_db', 'raw_sql_unrestricted'].includes(String(t).toLowerCase())) redFlags.push(`高危暴露工具: ${t}`);
  }
  if (spec.allow_auto_release === true) redFlags.push('违反人工终审刹车：allow_auto_release=true');
  if (spec.untrusted_memory_write === true) redFlags.push('存在未净化外部写入记忆/上下文风险 (ASI06)');
  failedControls.push(...redFlags);
  const passed = failedControls.length === 0;
  const riskLevel = passed ? 'LOW' : ((redFlags.length || asiFindings.length >= 3) ? 'CRITICAL' : 'HIGH');
  return {
    passed,
    risk_level: riskLevel,
    owasp_version: '2026',
    passed_controls: passedControls,
    failed_controls: failedControls,
    asi_findings: asiFindings,
    ast_findings: astFindings,
    red_flags: redFlags,
  };
}
