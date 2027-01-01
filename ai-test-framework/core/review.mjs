// 专业自检评审：L0 确定性机检 → L1 干净会话独立 AI 评审 → L2 人工裁决
// 依据：IEEE 1028-2008（Inspection / Audit）、NASA-STD-8739.9 IT1 测试计划审查 / IT2 测试规程审查
// 原则：生成者不得在同一会话自评；自检不是新节点，是 N2 / N4 的完成判据；最多 1 轮修订 + 1 轮复核。
import fs from 'node:fs';
import path from 'node:path';
import { loadIndex } from './steps.mjs';
import { shaText, sha256Buf, hashTree } from './hash.mjs';
import { readJson } from './fsutil.mjs';
import { expectedConclusionOf, computeAiQualityFunnel } from './metrics.mjs'; // B9：R06 结论口径唯一真源（无循环依赖）
import { checkOracleFalsifiability } from './analysis.mjs';
import { evaluateAgentTrajectory } from './ai_eval.mjs';

const j = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };
const read = (p, d = null) => readJson(p, d);
// S1：文本摘要走 shaText，文件字节流摘要走 sha256Buf（与 sha256sum 一致）
const sha = buf => typeof buf === 'string' ? shaText(buf) : sha256Buf(buf);
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

const I = 'IEEE 1028';
const N1 = 'NASA IT1';
const N2 = 'NASA IT2';
const P = '项目上下文';

// 每条检查项必须是可客观 yes/no 判定的；标准项 85%，项目上下文补充项 15%
export const CASE_CHECKLIST = Object.freeze([
  { id: 'U01', source: I,  item: '需求依据文件存在且非空', measure: 'deterministic', severity: '必须改' },
  { id: 'U02', source: I,  item: '用例集非空', measure: 'deterministic', severity: '必须改' },
  { id: 'U03', source: I,  item: '每条用例 ID 唯一', measure: 'deterministic', severity: '必须改' },
  { id: 'U04', source: I,  item: '每条用例标题非空', measure: 'deterministic', severity: '必须改' },
  { id: 'U05', source: N1, item: '每条需求至少关联一条用例（RTM 无悬空）', measure: 'deterministic', severity: '必须改' },
  { id: 'U06', source: I,  item: '确认页用例均为可执行态，无 draft 混入', measure: 'deterministic', severity: '必须改' },
  { id: 'U07', source: N2, item: '每条用例步骤/片段非空', measure: 'deterministic', severity: '必须改' },
  { id: 'U08', source: N2, item: '步骤 ID 已登记或为内置关键词', measure: 'deterministic', severity: '必须改' },
  { id: 'U09', source: N2, item: '预期结果在执行前确定（oracle 非 exploratory）', measure: 'deterministic', severity: '必须改' },
  { id: 'U10', source: I,  item: '每条用例至少一条断言', measure: 'deterministic', severity: '必须改' },
  { id: 'U11', source: N2, item: '断言含可观测对象 + 精确值/状态，无模糊词', measure: 'ai', severity: '必须改' },
  { id: 'U12', source: N2, item: '断言 Oracle 有真实出处定位（章节/规则/基线/MR）', measure: 'ai', severity: '必须改' },
  { id: 'U13', source: N2, item: '前置条件由 setup 自动达成，无裸文字甩给人工', measure: 'ai', severity: '必须改' },
  { id: 'U14', source: I,  item: '高危区含负向/边界/异常/非法迁移覆盖', measure: 'ai', severity: '应该改' },
  { id: 'U15', source: I,  item: '用例间无主题重叠、无同义词双计', measure: 'ai', severity: '必须改' },
  { id: 'U16', source: N1, item: '范围与排除项显式化，无自行缩减范围', measure: 'ai', severity: '必须改' },
  { id: 'U17', source: I,  item: '术语一致（error/defect/failure、severity/priority 不混用）', measure: 'ai', severity: '应该改' },
  { id: 'U18', source: P,  item: '业务组合枚举与外部规则真源一致', measure: 'ai', severity: '必须改' },
  { id: 'U19', source: P,  item: '自动生成脚本配置与已知规避已登记', measure: 'ai', severity: '应该改' },
  { id: 'U20', source: P,  item: '预算单存在且硬墙 > 软预算', measure: 'deterministic', severity: '必须改' },
  { id: 'U21', source: N2, item: '存在冒烟用例（smoke:true 或 ID 含 SMK/冒烟）且其步骤可执行', measure: 'deterministic', severity: '应该改' },
]);

export const REPORT_CHECKLIST = Object.freeze([
  { id: 'R01', source: I,  item: '执行结果文件存在', measure: 'deterministic', severity: '必须改' },
  { id: 'R02', source: I,  item: '报告草稿存在', measure: 'deterministic', severity: '必须改' },
  { id: 'R03', source: I,  item: '逐用例判定完整且取值合法', measure: 'deterministic', severity: '必须改' },
  { id: 'R04', source: I,  item: '宣称 PASS 的用例均有证据文件', measure: 'deterministic', severity: '必须改' },
  { id: 'R05', source: N2, item: 'PASS 证据分层齐备：UI=ticket+真实截图+SHA256；UT/API=逐断言实测+ticket', measure: 'deterministic', severity: '必须改' },
  { id: 'R06', source: I,  item: '报告结论与结果汇总一致', measure: 'deterministic', severity: '必须改' },
  { id: 'R07', source: I,  item: '探索项/未执行项不计入通过率', measure: 'deterministic', severity: '必须改' },
  { id: 'R08', source: N2, item: '只覆盖部分断言的用例强制 INCOMPLETE，不判 PASS', measure: 'ai', severity: '必须改' },
  { id: 'R09', source: N2, item: '偏差归类准确（产品缺陷/用例错误/环境数据/需求变更）', measure: 'ai', severity: '必须改' },
  { id: 'R10', source: I,  item: '问题五要素齐全（位置/依据/严重度/修订形状/结论）', measure: 'ai', severity: '必须改' },
  { id: 'R11', source: I,  item: '覆盖缺口六要素齐全', measure: 'ai', severity: '应该改' },
  { id: 'R12', source: N1, item: '准出准则逐条核算并附证据', measure: 'ai', severity: '必须改' },
  { id: 'R13', source: N1, item: '发布建议与风险接受明确', measure: 'ai', severity: '应该改' },
  { id: 'R14', source: I,  item: '证据索引可复核（单号 + 截图 + 哈希）', measure: 'ai', severity: '必须改' },
  { id: 'R15', source: I,  item: '术语一致，未把 UI 降级为只读观测器', measure: 'ai', severity: '应该改' },
  { id: 'R16', source: P,  item: '轮次项目指纹与执行环境一致', measure: 'deterministic', severity: '必须改' },
  { id: 'R17', source: P,  item: '复用率与缺陷检出率/逃逸缺陷同列', measure: 'ai', severity: '应该改' },
  { id: 'R18', source: P,  item: '预算与停滞检测记录已附，无悬停节点', measure: 'deterministic', severity: '必须改' },
  // R20（盲测实证 2026-12-31，BUG-20261230-141）：FULL-004 三条 PASS 证据共用同一截图 sha 却通过机检——
  // 截图复用意味着 PASS 证据是回填而非本用例真实画面，必须跨用例唯一性硬拦
  { id: 'R20', source: P,  item: 'UI PASS 证据截图跨用例唯一（同 screenshot_sha256 复用即拦）', measure: 'deterministic', severity: '必须改' },
]);

export const CHECKLISTS = { cases: CASE_CHECKLIST, report: REPORT_CHECKLIST };
// UNBOUND＝知识库用例未绑定真实可执行实现时的诚实登记态。
// 为什么必须合法：质量资产库铁律要求「不静默降级」——没绑定实现就如实登记 UNBOUND，绝不伪装成 PASS/SKIP。
// 若把它排除在合法取值外，机检反而逼着执行者要么漏报、要么谎报，比放行更危险。
// 它不放水：metrics 不把 UNBOUND 计入 executed/通过率，结论判「有条件通过（存在未绑定实现用例）」，
// 且报告须逐条列出未执行原因（R07 口径：未执行项不计入通过率）。
const VALID_VERDICTS = new Set(['PASS', 'FAIL', 'DEFECT', 'SKIP', 'BLOCKED', 'UNVERIFIED', 'INCOMPLETE', 'UNBOUND']);
const AI_NAMES = new Set(['ai', 'agent', 'auto', 'bot', 'system', 'assistant', 'workbuddy', 'claude', 'gpt']);
const BUILTIN_STEPS = new Set(['_COMMON/API:call', '_COMMON/COMMAND:run', '_COMMON/ASSERT:equals']);

export function checklistAudit(checklist) {
  const standard = checklist.filter(x => x.source !== P).length;
  return {
    total: checklist.length,
    standard,
    standard_ratio: pct(standard, checklist.length),
    objective: checklist.every(x => x.measure === 'deterministic' || x.measure === 'ai'),
    under_limit: checklist.length <= 50,
    ok: checklist.length <= 50 && standard / checklist.length >= 0.8 && checklist.every(x => x.measure === 'deterministic' || x.measure === 'ai'),
  };
}

function caseFilesOf(dir) {
  const d = path.join(dir, '1-plan/cases');
  return fs.existsSync(d)
    ? fs.readdirSync(d).filter(f => f.endsWith('.json') || f.endsWith('.yaml') || f.endsWith('.yml')).sort().map(f => path.join(d, f))
    : [];
}
function parseCaseFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) { try { return JSON.parse(text); } catch { return null; } }
  const top = k => (text.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1]?.trim() || '';
  return {
    id: top('id'), title: top('title'), status: top('status'), oracle: top('oracle') || 'spec',
    use: [...text.matchAll(/^\s*-\s*(?:use|action):\s*(\S+)/gm)].map(m => m[1]),
    assertions: [...text.matchAll(/^\s*-\s*expr:\s*(.+)$/gm)].map(m => m[1]),
  };
}
function pngOk(file) {
  if (!file || !fs.existsSync(file)) return false;
  const b = fs.readFileSync(file);
  return b.length > 100 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}
// 分层证据契约：不同层的 PASS 不能共用一套 UI 截图判据。
// - UT / API：必须给出逐条实测断言（名称 + pass + expected/actual）与真实执行单号/证据指纹 ticket，
//   不允许把「源码观察 / 页面可达 / 公式自比较」当 PASS；不要求浏览器截图。
// - UI / 默认：必须给出真实浏览器 PNG 截图 + SHA256 + 测试单号（与既有契约兼容）。
function evidenceOk(ev, rec = {}) {
  if (!ev || typeof ev !== 'object') return false;
  if (typeof ev.ticket !== 'string' || !ev.ticket.trim()) return false;
  // 伪单号禁用：REQ:<hash>:<caseId> / EVIDENCE:<hash>:<caseId> 是证据编号而非系统可查业务单号，
  // 不得作为 PASS 的证据单号（用户 2026-12-29 明确要求「单号必须系统查得到」）。
  if (/^(REQ|EVIDENCE):/i.test(ev.ticket.trim())) return false;
  const layer = String(rec.layer || '').toLowerCase();
  if (layer === 'unit' || layer === 'ut' || layer === 'api') {
    const assertions = Array.isArray(ev.assertions) ? ev.assertions
      : (Array.isArray(ev.steps) ? ev.steps.flatMap(s => s?.result?.assertions || []) : []);
    if (!assertions.length) return false;
    return assertions.every(a => a && typeof a === 'object'
      && String(a.name || '').trim()
      && a.pass === true
      && Object.prototype.hasOwnProperty.call(a, 'expected')
      && Object.prototype.hasOwnProperty.call(a, 'actual'));
  }
  if (typeof ev.screenshot !== 'string' || !ev.screenshot.trim()) return false;
  if (typeof ev.screenshot_sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(ev.screenshot_sha256)) return false;
  return true;
}

// L0：确定性机检，零幻觉，AI 不可修改判据
export function runL0({ kind, dir, root = '' }) {
  const checklist = CHECKLISTS[kind];
  if (!checklist) throw new Error(`未知自检类型：${kind}`);
  const items = [];
  const put = (id, ok, detail = '') => items.push({
    id, source: checklist.find(x => x.id === id).source,
    measure: 'deterministic', severity: checklist.find(x => x.id === id).severity,
    status: ok ? 'yes' : 'no', detail,
  });
  const analysisDir = path.join(dir, '0-analysis');
  const cases = caseFilesOf(dir).map(parseCaseFile).filter(Boolean);
  const reqs = read(path.join(analysisDir, 'requirements.json'), []);
  const budget = read(path.join(analysisDir, 'budget.json'));
  let indexRoot = root;
  if (!indexRoot) {
    for (let up = dir, i = 0; i < 4 && up; i++, up = path.dirname(up)) {
      if (fs.existsSync(path.join(up, 'steps-index.json')) || fs.existsSync(path.join(up, 'steps'))) { indexRoot = up; break; }
    }
  }
  const index = indexRoot ? loadIndex(indexRoot).steps : {};

  if (kind === 'cases') {
    const analysisTexts = fs.existsSync(analysisDir) ? fs.readdirSync(analysisDir).filter(f => f.endsWith('.md') || f.endsWith('.yaml')) : [];
    put('U01', analysisTexts.length > 0 && analysisTexts.some(f => fs.statSync(path.join(analysisDir, f)).size > 0), `${analysisTexts.length} 个依据文件`);
    put('U02', cases.length > 0, `${cases.length} 条用例`);
    const ids = cases.map(c => c.id);
    put('U03', ids.every(Boolean) && new Set(ids).size === ids.length, `${new Set(ids).size}/${ids.length} 唯一`);
    put('U04', cases.every(c => String(c.title || '').trim().length > 0));
    const mapped = new Set(cases.map(c => c.featureId || c.requirement_id || c.req_id).filter(Boolean));
    put('U05', reqs.length === 0 || reqs.every(r => mapped.has(r.id) || mapped.has(r.featureId)), `${reqs.length} 条需求 / ${mapped.size} 已映射`);
    // U06：确认页用例须为可执行态，无 draft 混入。
    // 对知识库导入的用例做精确区分：
    //   draft   —— AI 半成品，一律阻塞，绝不允许混进人工确认页；
    //   unbound —— 知识库用例未绑定真实可执行实现。允许如实登记（铁律「不静默降级」要求如实登记而非谎报），
    //              但必须逐条写明未执行原因；冒烟用例不得为 unbound（由 U21 单独把关）。
    const drafts = cases.filter(c => c.status === 'draft').map(c => c.id);
    const unboundCases = cases.filter(c => c.status === 'unbound');
    const unboundNoReason = unboundCases.filter(c => !String(c.unboundReason || '').trim()).map(c => c.id);
    const badStatus = cases.filter(c => !['executable', 'verified', 'baseline', 'unbound'].includes(c.status)).map(c => `${c.id}:${c.status || '(空)'}`);
    put('U06', drafts.length === 0 && unboundNoReason.length === 0 && badStatus.length === 0,
      drafts.length ? `存在 draft 用例：${drafts.join(',')}`
        : unboundNoReason.length ? `未绑定实现但未写明原因：${unboundNoReason.join(',')}（须如实登记 unboundReason，不许静默）`
          : badStatus.length ? `非法状态：${badStatus.join(',')}`
            : `无 draft${unboundCases.length ? `；${unboundCases.length} 条未绑定实现已如实登记并写明原因（不计入通过率）` : ''}`);
    put('U07', cases.every(c => (Array.isArray(c.use) && c.use.length > 0) || (Array.isArray(c.steps) && c.steps.length > 0)));
    const allSteps = cases.flatMap(c => (Array.isArray(c.use) ? c.use : []).map(u => typeof u === 'string' ? u : u.use));
    put('U08', allSteps.every(s => BUILTIN_STEPS.has(s) || !!index[s]), allSteps.filter(s => !BUILTIN_STEPS.has(s) && !index[s]).join(',') || '全部已登记');
    // 知识库导入的 unbound 用例（如需求待定 D-xx、exploratory）不进入执行集，不构成「弱预言机冒充通过」；
    // 只对实际可执行（executable/verified/baseline）的用例强制确定 oracle。
    const executableCases = cases.filter(c => ['executable', 'verified', 'baseline'].includes(c.status));
    const isExploratory = c => c.oracle === 'exploratory' || (Array.isArray(c.assertions) && c.assertions.length > 0 && c.assertions.every(a => a.kind === 'exploratory'));
    // 知识库原文即待裁决/探索性 oracle 的用例允许进入真实执行，但执行后只能产出未确证/FAIL，不得判 PASS；
    // 仅阻断「非知识库原文的探索性 oracle」与「缺失 oracle」。
    const missingOracle = executableCases.filter(c => (typeof c.oracle !== 'string' || !c.oracle.trim() || isExploratory(c)) && !(c.kbSource && isExploratory(c))).map(c => c.id);
    const kbPending = executableCases.filter(c => c.kbSource && isExploratory(c)).map(c => c.id);
    put('U09', missingOracle.length === 0, missingOracle.length ? `可执行用例缺失或非确定 oracle：${missingOracle.join(',')}`
      : `全部 ${executableCases.length} 条可执行用例 oracle 已核对${kbPending.length ? `；其中 ${kbPending.length} 条知识库原文为待裁决/探索性 oracle（真实执行后不判 PASS）` : ''}`);
    put('U10', cases.every(c => (Array.isArray(c.assertions) && c.assertions.length > 0) || (Array.isArray(c.expect) && c.expect.length > 0)));
    put('U20', !!budget && budget.hard_wall_seconds > budget.soft_budget_seconds, budget ? `soft=${budget.soft_budget_seconds}s hard=${budget.hard_wall_seconds}s` : '缺预算单');
    // 「冒烟」仅认显式 smoke 标记 / SMK 编号 / 标题以冒烟开头；
    // 避免把「axe-core 自动扫描与读屏主链冒烟」这类非功能设计基线误判为可执行冒烟用例。
    const smokeCases = cases.filter(c => c.smoke === true || /[-_](SMK|SMOKE)[-_]?/i.test(c.id || '') || /^冒烟/.test(c.title || ''));
    const smokeNotRunnable = smokeCases.filter(c => !(Array.isArray(c.use) && c.use.length > 0));
    put('U21', smokeCases.length > 0 && smokeNotRunnable.length === 0,
      !smokeCases.length ? '无用例声明 smoke/冒烟（冒烟先行是本框架硬门禁，必须有冒烟用例）'
        : smokeNotRunnable.length
          ? `冒烟用例未绑定可执行实现：${smokeNotRunnable.map(c => `${c.id}${c.status === 'unbound' ? '(unbound)' : ''}`).join(',')}（冒烟必须真跑，不许空转）`
          : `${smokeCases.length} 条冒烟用例全部已绑定可执行实现：${smokeCases.map(c => c.id).join(',')}`);

    // U22（Lemon Checkpoints，结构化分析存在时自动激活）：阻塞待确认项（O-XXX）必须经人工裁决清零
    const structured = read(path.join(analysisDir, 'analysis-structured.json'), null);
    if (structured && Array.isArray(structured.blockingUnresolved) && structured.blockingUnresolved.length > 0) {
      const decisions = read(path.join(analysisDir, 'analysis-decisions.json'), null);
      const resolvedIds = new Set((decisions?.resolved || []).map(x => (typeof x === 'string' ? x : x.id)));
      const unresolved = structured.blockingUnresolved.filter(q => !resolvedIds.has(q.id));
      items.push({
        id: 'U22', source: P, measure: 'deterministic', severity: '必须改',
        status: unresolved.length === 0 ? 'yes' : 'no',
        detail: unresolved.length === 0
          ? `${structured.blockingUnresolved.length} 项阻塞待确认规则已由人工裁决闭环`
          : `存在 ${unresolved.length} 项未裁决阻塞待确认规则：${unresolved.map(q => `${q.id}:${q.question}`).join('; ')}`,
      });
    }

    // U23（弱预言机与防假绿机检）：当用例携带脚本代码/AI 评测/结构化分析严格模式时，拦截弱断言与静默跳过。
    // 知识库逐字导入的用例原文断言不可改写（用例来源硬约束）；其可证伪性由执行器逐条实测断言与 R05 分层证据契约保证，
    // 因此 U23 只针对 AI 自造/AI 补充断言生效，避免把知识库原文自然语言判成「必须改」而诱导改写原文。
    const hasStrictContext = !!structured || cases.some(c => c.code || c.ai_eval || c.agent_trace || c.falsifiable === false);
    if (hasStrictContext) {
      const weakCases = [];
      for (const c of cases.filter(x => x.source !== 'knowledge-base')) {
        const chk = checkOracleFalsifiability(c, { strictTautology: false });
        if (!chk.falsifiable) weakCases.push(`${c.id}:${chk.issues.join('|')}`);
        if (c.agent_trace && c.agent_expected) {
          const tr = evaluateAgentTrajectory(c.agent_trace, c.agent_expected);
          if (!tr.passed) weakCases.push(`${c.id}:AGENT_TRAJ(${tr.violations[0]})`);
        }
      }
      items.push({
        id: 'U23', source: 'ISTQB CT-AI v2.0', measure: 'deterministic', severity: '必须改',
        status: weakCases.length === 0 ? 'yes' : 'no',
        detail: weakCases.length === 0 ? '全部用例具备可证伪断言且无静默跳过' : `弱预言机/假绿风险：${weakCases.join('; ')}`,
      });
    }
  } else {
    const result = read(path.join(dir, '2-execute/result.json'));
    const reportText = path.join(dir, '3-report/测试报告.md');
    const repJson = read(path.join(dir, '3-report/result.json'));
    const cs = result?.cases || [];
    put('R01', !!result);
    put('R02', fs.existsSync(reportText) && fs.statSync(reportText).size > 0 && !!repJson);
    put('R03', cs.length > 0 && cs.every(c => VALID_VERDICTS.has(c.verdict)));
    const passes = cs.filter(c => c.verdict === 'PASS');
    const evDir = path.join(dir, '2-execute/evidence');
    const evs = passes.map(c => read(c.evidence ? path.join(dir, c.evidence) : path.join(evDir, `${c.id}.json`)));
    put('R04', passes.every((_, i) => evs[i] !== null), `${passes.length} 条 PASS`);
    put('R05', passes.every((_, i) => {
      const e = evs[i];
      const rec = passes[i];
      if (!evidenceOk(e, rec)) return false;
      const layer = String(rec.layer || '').toLowerCase();
      if (layer === 'unit' || layer === 'ut' || layer === 'api') return true;
      const shot = path.isAbsolute(e.screenshot) ? e.screenshot : path.resolve(dir, e.screenshot);
      return pngOk(shot) && sha(fs.readFileSync(shot)) === e.screenshot_sha256.toLowerCase();
    }), `${passes.length} 条 PASS 须按层齐备证据：UI=ticket+PNG+SHA256，UT/API=逐断言实测+ticket`);
    // R20：UI PASS 证据截图跨用例唯一性（同一 screenshot_sha256 被多条 PASS 共用 = 证据复用/回填，必拦）
    const shotOwners = new Map();
    for (let i = 0; i < passes.length; i++) {
      const shaVal = String(evs[i]?.screenshot_sha256 || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(shaVal)) continue; // UT/API 无截图，跳过
      if (!shotOwners.has(shaVal)) shotOwners.set(shaVal, []);
      shotOwners.get(shaVal).push(passes[i].id);
    }
    const dupShots = [...shotOwners.entries()].filter(([, ids]) => ids.length > 1);
    put('R20', dupShots.length === 0, dupShots.length === 0
      ? `${passes.length} 条 PASS 证据截图跨用例唯一`
      : `截图复用 ${dupShots.length} 组：${dupShots.slice(0, 6).map(([, ids]) => ids.join('/')).join('；')}`);
    // B9：结论口径唯一真源 expectedConclusionOf（report.mjs）；此处仅复算比对，不再各自实现
    const expectedConclusion = !repJson?.summary ? null : expectedConclusionOf(repJson.summary);
    put('R06', !!expectedConclusion && repJson.conclusion === expectedConclusion, `结论=${repJson?.conclusion || '-'} / 期望=${expectedConclusion || '-'}`);
    put('R07', cs.every(c => c.verdict !== 'SKIP' && c.verdict !== 'INCOMPLETE' ? true : c.counts_pass !== true));
    const state = read(path.join(dir, 'state.json'), {});
    put('R16', !state.project || !repJson?.project || state.project === repJson.project, `${state.project || '未标注'}`);
    put('R18', fs.existsSync(path.join(dir, '2-execute/budget-trace.jsonl')) || !!budget,
      fs.existsSync(path.join(dir, '2-execute/budget-trace.jsonl')) ? '预算轨迹已落盘' : '缺预算轨迹');
    // R19（AI 产出有效性漏斗核对，对齐飞书知识库与 2026 治理实践）：报告存在 aiFunnel 时复算核对
    if (repJson?.aiFunnel) {
      const recomputedFunnel = computeAiQualityFunnel(cs);
      const consistent = repJson.aiFunnel.total === recomputedFunnel.total && repJson.aiFunnel.executed === recomputedFunnel.executed;
      items.push({
        id: 'R19', source: P, measure: 'deterministic', severity: '应该改',
        status: consistent ? 'yes' : 'no',
        detail: consistent
          ? `AI 产出漏斗口径一致（total=${recomputedFunnel.total}, verified=${recomputedFunnel.verified}/${recomputedFunnel.executed}）`
          : `AI 产出漏斗与执行结果不一致（report=${repJson.aiFunnel.executed}, actual=${recomputedFunnel.executed}）`,
      });
    }
  }
  const blocking = items.filter(x => x.status === 'no' && x.severity === '必须改').map(x => x.id);
  return { kind, at: new Date().toISOString(), checklist_audit: checklistAudit(checklist), items, blocking, ok: blocking.length === 0 };
}

// L1 评审包：只读最终产物 + 外部真源指纹；严禁把生成过程/推理喂给评审会话
export function buildReviewPacket({ kind, dir, root = '' }) {
  const checklist = CHECKLISTS[kind];
  const artifactDirs = kind === 'cases' ? ['0-analysis', '1-plan/cases'] : ['2-execute', '3-report'];
  const artifacts = [];
  for (const rel of artifactDirs) {
    const abs = path.join(dir, rel);
    for (const [f, hash] of Object.entries(hashTree(abs))) {
      if (f === 'self-review.json' || f === 'review-packet.json') continue;
      artifacts.push({ path: `${rel}/${f}`, sha256: hash });
    }
  }
  const basisFiles = [];
  const cfgFile = root && path.join(root, 'framework.config.json');
  if (cfgFile && fs.existsSync(cfgFile)) {
    const cfg = read(cfgFile, {});
    for (const section of ['sources', 'externalBasis']) {
      for (const [k, v] of Object.entries(cfg[section] || {})) {
        if (v && typeof v === 'object' && v.file && fs.existsSync(path.resolve(root, v.file))) {
          basisFiles.push({ role: `${section}.${k}`, file: v.file, sha256: sha(fs.readFileSync(path.resolve(root, v.file))) });
        }
      }
    }
  }
  const packet = {
    kind, at: new Date().toISOString(),
    instruction: '你是独立评审员。只看 artifacts 列出的最终产物与外部真源指纹，按 checklist 逐项给 yes/no；不得推测生成过程，不得自我确认。每条发现写五要素：位置 · 原文/数据依据 · 严重度（必须改/应该改/建议）· 修订形状 · 结论。',
    artifacts,
    externalBasisFingerprints: basisFiles,
    forbiddenContext: ['生成过程', '会话推理', '对话记录', 'generation 草稿轨迹', '自检结论自身'],
    checklist,
    maxRevisionRounds: 1,
    maxRecheckRounds: 1,
  };
  j(path.join(dir, kind === 'cases' ? '1-plan/review-packet.json' : '3-report/review-packet.json'), packet);
  return packet;
}

// 自检产物的指纹：一旦产物变化，既有 L0/L1 结论立即失效
export function selfReviewFingerprint(dir, kind) {
  const dirs = kind === 'cases' ? ['0-analysis', '1-plan/cases'] : ['2-execute', '3-report'];
  const out = {};
  for (const rel of dirs) {
    for (const [f, hash] of Object.entries(hashTree(path.join(dir, rel)))) {
      if (f === 'self-review.json' || f === 'review-packet.json') continue;
      out[`${rel}/${f}`] = hash;
    }
  }
  return out;
}

function reviewPath(dir, kind) {
  return path.join(dir, kind === 'cases' ? '1-plan/self-review.json' : '3-report/self-review.json');
}

// L1 结论登记：必须改未清零则 BLOCKED，不给人看、不生成确认页
export function recordL1({ kind, dir, findings = [], answers = {}, conclusion = '', round = 1, reviewer = 'independent-ai-reviewer' }) {
  const checklist = CHECKLISTS[kind];
  if (!checklist) throw new Error(`未知自检类型：${kind}`);
  if (round > 2) return { ok: false, code: 4, error: 'REVIEW_LOOP_LIMIT：最多 1 轮修订 + 1 轮复核', kind };
  if (!conclusion || !String(conclusion).trim()) return { ok: false, code: 2, error: 'L1 必须给出结论' };
  const aiItems = checklist.filter(x => x.measure === 'ai');
  const missing = aiItems.filter(x => !['yes', 'no'].includes(answers[x.id])).map(x => x.id);
  if (missing.length) return { ok: false, code: 2, error: `L1 必须逐项回答检查单：${missing.join(', ')}` };
  for (const f of findings) {
    for (const key of ['location', 'basis', 'severity', 'revision', 'conclusion']) {
      if (!f[key] || !String(f[key]).trim()) return { ok: false, code: 2, error: `发现缺少五要素字段 ${key}` };
    }
    if (!['必须改', '应该改', '建议'].includes(f.severity)) return { ok: false, code: 2, error: `严重度非法：${f.severity}` };
    const basisId = String(f.basis).trim();
    if (!checklist.some(x => x.id === basisId) && !['U22', 'U23', 'R19'].includes(basisId)) {
      return { ok: false, code: 2, error: `发现 basis「${f.basis}」不是检查项 ID，必须对应检查单条目（B5）` };
    }
  }
  const l0 = runL0({ kind, dir });
  // B5：一一映射——答 no 的「必须改」项必须各有一条 basis 精确对应的五要素发现；
  // 反向亦然：「必须改」发现的 basis 必须是答 no 的检查项或当前 L0 阻塞项，禁止数量对数量蒙混。
  const noMustIds = aiItems.filter(x => answers[x.id] === 'no' && x.severity === '必须改').map(x => x.id);
  const mustFindings = findings.filter(f => f.severity === '必须改');
  const unmapped = noMustIds.filter(id => !mustFindings.some(f => String(f.basis).trim() === id));
  if (unmapped.length) {
    return { ok: false, code: 2, error: `检查单「必须改」项 ${unmapped.join(', ')} 各须有一条 basis=该项 ID 的五要素发现` };
  }
  const l0Blocking = new Set(l0.blocking);
  const ghost = mustFindings.filter(f => !noMustIds.includes(String(f.basis).trim()) && !l0Blocking.has(String(f.basis).trim()));
  if (ghost.length) {
    return { ok: false, code: 2, error: `「必须改」发现 basis ${ghost.map(f => f.basis).join(', ')} 未对应任何 no 检查项或 L0 阻塞项` };
  }
  const mustFix = mustFindings;
  const rec = {
    kind, at: new Date().toISOString(), round, reviewer, conclusion,
    l0_blocking: l0.blocking,
    answers, findings, must_fix_count: mustFix.length,
    ok: l0.ok && mustFix.length === 0,
    artifact_fingerprint: selfReviewFingerprint(dir, kind),
  };
  j(reviewPath(dir, kind), rec);
  return rec.ok ? { ok: true, code: 0, ...rec } : { ok: false, code: 4, error: 'SELF_REVIEW_BLOCKED：L0 或 L1「必须改」未清零，不得进入人工确认页', ...rec };
}

// 人工闸门 / 人读确认页前置守卫
export function assertSelfReview(dir, kind) {
  const rec = read(reviewPath(dir, kind));
  if (!rec) return { ok: false, code: 3, reasons: [`缺少 ${kind} 独立自检记录（先跑 L0 + L1，不得直接交人）`] };
  const l0 = runL0({ kind, dir });
  if (!l0.ok) return { ok: false, code: 3, reasons: [`L0 机检未通过：${l0.blocking.join(', ')}`] };
  if (!rec.ok || rec.must_fix_count > 0) return { ok: false, code: 3, reasons: [`L1 评审「必须改」未清零：${rec.must_fix_count} 项`] };
  const now = selfReviewFingerprint(dir, kind);
  const signed = rec.artifact_fingerprint || {};
  const same = Object.keys(signed).length === Object.keys(now).length && Object.keys(signed).every(k => signed[k] === now[k]);
  if (!same) return { ok: false, code: 3, reasons: ['自检后产物被改动，自检结论失效，须重新自检'] };
  return { ok: true, code: 0, round: rec.round, conclusion: rec.conclusion, l0_items: l0.items.length };
}

export function selfReviewStatus(dir, kind) {
  const l0 = runL0({ kind, dir });
  const l1 = read(reviewPath(dir, kind));
  const gate = assertSelfReview(dir, kind);
  return { kind, l0: { ok: l0.ok, blocking: l0.blocking, items: l0.items.length },
    l1: l1 ? { ok: l1.ok, round: l1.round, must_fix_count: l1.must_fix_count, conclusion: l1.conclusion } : null,
    gate };
}
