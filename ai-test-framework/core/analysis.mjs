// 结构化需求分析引擎（Lemon Checkpoints + 隐性需求四维 + 14 维覆盖地图 + 弱预言机可证伪性审计）
// 核心原则：把已看到的事实（F-XXX）和尚未确认的规则/歧义（O-XXX）分开，避免经验替产品做决定。
// 零第三方依赖、纯函数，同样输入必得同样输出。

export const IMPLICIT_REQUIREMENT_DIMS = Object.freeze([
  Object.freeze({ key: 'idempotency', label: '幂等性', keywords: ['幂等', '重复提交', '重复点击', '重试', 'idempotent', '去重'] }),
  Object.freeze({ key: 'consistency', label: '一致性', keywords: ['一致性', '并发', '对账', '事务', '状态迁移', '回滚', 'consistent'] }),
  Object.freeze({ key: 'compatibility', label: '兼容性', keywords: ['兼容', '历史', '旧版', '降级', '多端', '浏览器', 'backward'] }),
  Object.freeze({ key: 'observability', label: '可观测性', keywords: ['日志', '错误码', '审计', '监控', '告警', 'trace', '可观测'] }),
]);

export const COVERAGE_DIMENSIONS = Object.freeze([
  { id: 'C01', name: '正常主流程（Happy Path）', batch: 'A_smoke', keywords: [] },
  { id: 'C02', name: '必填与格式校验（空值/非法字符）', batch: 'B_core', keywords: ['必填', '格式', '校验', '参数'] },
  { id: 'C03', name: '边界值（最小/最大/零值/超长）', batch: 'B_core', keywords: ['金额', '数量', '上限', '下限', '长度', '最大', '最小', '边界'] },
  { id: 'C04', name: '异常流与错误码提示', batch: 'B_core', keywords: ['失败', '错误', '异常', '拦截', '拒绝'] },
  { id: 'C05', name: '权限控制与越权访问', batch: 'B_core', keywords: ['权限', '角色', '登录', '越权', '授权', '管理员'] },
  { id: 'C06', name: '幂等性与重复提交/重试', batch: 'B_core', keywords: ['幂等', '重复', '提交', '创建', '下单', '支付'] },
  { id: 'C07', name: '状态机迁移与非法迁移拦截', batch: 'B_core', keywords: ['状态', '审批', '确认', '作废', '撤销', '生效', '关闭'] },
  { id: 'C08', name: '并发竞争与跨表/跨系统一致性', batch: 'C_extended', keywords: ['并发', '库存', '余额', '合同', '结算', '对账', '扣款'] },
  { id: 'C09', name: '数据持久化与审计/可观测性', batch: 'B_core', keywords: ['日志', '审计', '留痕', '记录', '流水'] },
  { id: 'C10', name: '历史数据与版本兼容性', batch: 'C_extended', keywords: ['兼容', '旧版', '历史', '迁移'] },
  { id: 'C11', name: '网络超时、依赖失败与重试恢复', batch: 'C_extended', keywords: ['接口', '外部', '调用', '同步', '超时'] },
  { id: 'C12', name: '回滚、撤销与补偿机制', batch: 'C_extended', keywords: ['回滚', '撤销', '冲销', '退款'] },
  { id: 'C13', name: '安全防护（注入/敏感数据脱敏/越权）', batch: 'B_core', keywords: ['查询', '搜索', '导出', '上传', '文本'] },
  { id: 'C14', name: 'AI 质量与对抗（蜕变/轨迹/幻觉/安全）', batch: 'C_extended', keywords: ['ai', 'llm', 'agent', '模型', '智能', '问答', 'rag', '提示词'] },
]);

const AMBIGUITY_MARKERS = ['待定', '待确认', '待产品', '可能', '大概', '视情况', '暂定', 'TBD', 'tbd', '不明确', '模糊'];
const VAGUE_ASSERT_WORDS = ['正常', '正确', '合理', '成功即可', '无报错', '没问题'];

const TAUTOLOGY_RE = /\bassert\s+True\b|\bassert\s*\(\s*true\s*\)|\bassert\s*\(\s*1\s*===\s*1\s*\)|expect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\)|except\s*(Exception)?\s*:\s*\n\s*pass\b|\b(test|it|describe)\.skip\s*\(|\bpytest\.skip\s*\(/i;
const VAGUE_EXPR_RE = /^(?:.*(?:正常|正确|合理|成功即可|无报错|没问题).*)$/;

function matchKeyword(textLower, kw) {
  const k = String(kw || '').toLowerCase().trim();
  if (!k) return false;
  // 纯 ASCII 词按词边界匹配，防止 "ai" 误命中 detail/main/email 等英文业务标识符
  if (/^[a-z0-9_-]+$/.test(k)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9_])${esc}([^a-z0-9_]|$)`, 'i').test(textLower);
  }
  return textLower.includes(k);
}

function cleanMarkdownChunk(raw) {
  return String(raw || '')
    .replace(/^[\s\-*•#>`]+/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 从需求文本与需求条目提取结构化分析（事实/待确认分离 + 隐性四维 + 14维覆盖地图查漏不凑数）
export function analyzeRequirementStructured({ title = '', text = '', ref = '', reqs = [], reuse = {} } = {}) {
  const fullText = [title, text, ...reqs.map(r => `${r.title || ''} ${r.feature || ''} ${r.text || ''}`)].filter(Boolean).join('\n');
  const facts = [];
  const openQuestions = [];
  let fIdx = 1;
  let qIdx = 1;

  for (const r of reqs) {
    const stmt = String(r.text || r.title || r.feature || '').trim();
    if (!stmt) continue;
    facts.push({
      id: `F-${String(fIdx++).padStart(3, '0')}`,
      statement: stmt,
      source: r.id ? `requirements.json#${r.id}` : (ref || '用户输入'),
      verified: true,
    });
  }

  const chunks = String(text || '')
    .split(/[\n。！？!?;；]+/)
    .map(cleanMarkdownChunk)
    .filter(s => Boolean(s) && !/^[-|:\s]+$/.test(s));

  for (const chunk of chunks) {
    if (facts.some(f => f.statement === chunk)) continue;
    if (AMBIGUITY_MARKERS.some(m => chunk.includes(m))) {
      openQuestions.push({
        id: `O-${String(qIdx++).padStart(3, '0')}`,
        question: `需求表述存在歧义，需产品/人工裁决：${chunk}`,
        severity: 'blocking',
        status: 'open',
        owner: 'product_owner',
      });
    } else {
      facts.push({
        id: `F-${String(fIdx++).padStart(3, '0')}`,
        statement: chunk,
        source: ref || 'requirement_text',
        verified: true,
      });
    }
  }

  if (!facts.length && title) {
    facts.push({ id: 'F-001', statement: String(title).trim(), source: ref || 'campaign_title', verified: true });
  }

  const lower = fullText.toLowerCase();
  const implicitChecklist = IMPLICIT_REQUIREMENT_DIMS.map(dim => {
    const addressed = dim.keywords.some(kw => matchKeyword(lower, kw));
    if (!addressed && fullText.trim()) {
      openQuestions.push({
        id: `O-${String(qIdx++).padStart(3, '0')}`,
        question: `隐性需求未明示：未说明「${dim.label}」规则，请确认适用边界（禁止 AI 凭经验补全）`,
        severity: 'warning',
        status: 'open',
        owner: 'qa_and_product',
      });
    }
    return {
      dimension: dim.key,
      label: dim.label,
      addressed,
      note: addressed ? '需求已提及相关约束' : `待确认「${dim.label}」是否适用`,
    };
  });

  // 14 维覆盖地图：根据需求关键词推荐相关维度，不盲目凑数
  const coverageMap14 = COVERAGE_DIMENSIONS.map(dim => {
    const matched = dim.id === 'C01' || dim.keywords.some(kw => matchKeyword(lower, kw));
    return {
      id: dim.id,
      name: dim.name,
      batch: dim.batch,
      relevant: matched,
      recommendation: matched
        ? (dim.batch === 'A_smoke' ? '必做（冒烟基线）' : '建议覆盖（按风险选取）')
        : '本轮未命中触发词（不强制凑数，若业务涉及请人工勾选）',
    };
  });

  const batches = {
    A_smoke: coverageMap14.filter(d => d.relevant && d.batch === 'A_smoke').map(d => `${d.id} ${d.name}`),
    B_core: coverageMap14.filter(d => d.relevant && d.batch === 'B_core').map(d => `${d.id} ${d.name}`),
    C_extended: coverageMap14.filter(d => d.relevant && d.batch === 'C_extended').map(d => `${d.id} ${d.name}`),
  };

  const blockingUnresolved = openQuestions.filter(q => q.severity === 'blocking' && q.status === 'open');

  return {
    schemaVersion: 1,
    title,
    ref,
    reuseDecision: reuse?.decision || 'NEW',
    facts,
    openQuestions,
    blockingUnresolved,
    implicitChecklist,
    coverageMap14,
    batches,
    cleanSeparation: facts.every(f => f.id.startsWith('F-')) && openQuestions.every(q => q.id.startsWith('O-')),
  };
}

// 渲染增强版需求分析文档（0-analysis/需求分析.md）
export function renderStructuredAnalysisMarkdown(structured, { id = '', title = '', ref = '', reqs = [], reuse = {} } = {}) {
  const lines = [
    `# 需求分析 · ${title || structured.title}`,
    '',
    `- 轮次：${id}｜需求基准：${ref || structured.ref || '用户输入'}`,
    `- 功能：${reqs.map(r => r.feature).join('、') || title || structured.title}`,
    `- 复用判定：**${reuse.decision || structured.reuseDecision || 'NEW'}** — ${reuse.reason || ''}`,
    `- 原则（Lemon Checkpoints）：**已证实事实（F-XXX）与待确认规则（O-XXX）严格分离，禁止 AI 凭经验替产品拍板。**`,
    '',
    '## 1. 已证实事实与需求条款（F-XXX）',
    '',
    '| 事实 ID | 陈述 | 依据来源 | Oracle 来源 | 计通过 |',
    '|---|---|---|---|---|',
    ...structured.facts.map((f, i) => `| ${f.id} | ${f.statement} | ${f.source} | spec | 是 |`),
    '',
    '## 2. 待确认与歧义清单（O-XXX，AI 禁止自行补全）',
    '',
    '| 问题 ID | 待确认事项 | 严重度 | 责任人 | 状态 |',
    '|---|---|---|---|---|',
    ...(structured.openQuestions.length
      ? structured.openQuestions.map(q => `| ${q.id} | ${q.question} | ${q.severity === 'blocking' ? '阻塞（必须裁决）' : '建议（待确认）'} | ${q.owner} | ${q.status} |`)
      : ['| - | 未发现阻塞性需求歧义 | - | - | 已清零 |']),
    '',
    '## 3. 隐性需求四维核查清单',
    '',
    '| 维度 | 是否已明示 | 核查说明 |',
    '|---|---|---|',
    ...structured.implicitChecklist.map(d => `| ${d.label} (${d.dimension}) | ${d.addressed ? '已提及' : '待确认'} | ${d.note} |`),
    '',
    '## 4. 14 维覆盖地图与分批建议（A 冒烟 / B 重点 / C 扩展，查漏不凑数）',
    '',
    '| 维度 | 名称 | 建议批次 | 是否相关 | 策略建议 |',
    '|---|---|---|---|---|',
    ...structured.coverageMap14.map(d => `| ${d.id} | ${d.name} | ${d.batch} | ${d.relevant ? '是' : '否'} | ${d.recommendation} |`),
    '',
    '### 分批规划建议',
    `- **批次 A（冒烟基线）**：${structured.batches.A_smoke.join('；') || '核心主链路冒烟'}`,
    `- **批次 B（核心重点）**：${structured.batches.B_core.join('；') || '按已确认规则选取核心正反向'}`,
    `- **批次 C（扩展查漏）**：${structured.batches.C_extended.join('；') || '按风险与变更影响按需启用'}`,
    '',
    '## 5. Oracle 判定口径与风险复用影响',
    '',
    '- Oracle 仅认 `spec`（需求条款）、`rule`（可计算规则）、`baseline`（人确认基线）；`exploratory` 记 SKIP，不计入通过率。',
    `- 功能指纹：${reuse.fingerprint || '-'}`,
    `- 复用资产：${JSON.stringify(reuse.reused || {})}`,
    `- 变更真源：${(reuse.changedSources || []).join(', ') || '无'}`,
    '',
    '> 本文件及 `0-analysis/analysis-structured.json` 为 AI 草稿，须经人工确认（cases 闸门）后方可执行；存在阻塞待确认项（O-XXX）时须在 `0-analysis/analysis-decisions.json` 登记人工裁决结论。',
  ];
  return lines.join('\n') + '\n';
}

// 弱预言机与可证伪性审计（TestForge / Meta ACH / 防 Green-Pipeline Lie）
// 严格区分「明显假绿/恒真/跳过/吞异常/模糊断言」与正常业务断言。
export function checkOracleFalsifiability(testCase = {}, { strictTautology = false } = {}) {
  const issues = [];
  const weakPatterns = [];
  const assertions = Array.isArray(testCase.assertions) ? testCase.assertions : [];
  const code = String(testCase.code || '');

  if (!assertions.length && !testCase.expect && !/\bassert\b|expect\s*\(/.test(code)) {
    issues.push('用例缺少可执行断言（无检出力）');
  }
  if (testCase.falsifiable === false) {
    issues.push('用例显式声明不可证伪（falsifiable=false）');
  }
  if (code && TAUTOLOGY_RE.test(code)) {
    issues.push('脚本含恒真断言、静默跳过或吞异常（Green-Pipeline Lie 风险）');
    weakPatterns.push('code_tautology_or_skip');
  }
  for (const a of assertions) {
    const expr = typeof a === 'string' ? a : String(a?.expr ?? a?.expected ?? '');
    const low = expr.trim().toLowerCase();
    if (!low) {
      issues.push('存在空断言表达式');
      continue;
    }
    if (VAGUE_ASSERT_WORDS.some(w => low.includes(w)) && !/[=!<>]|\bin\b|status|code/.test(low)) {
      issues.push(`断言含模糊自然语言（不可证伪）：${expr}`);
      weakPatterns.push(`vague_assertion:${expr}`);
    }
    if (TAUTOLOGY_RE.test(expr)) {
      issues.push(`断言包含恒真/跳过模式：${expr}`);
      weakPatterns.push(`tautology_expr:${expr}`);
    }
    if (strictTautology && (/^(true|1\s*==\s*1|assert\s+true|assert\s*\(\s*true\s*\))$/i.test(low) || VAGUE_EXPR_RE.test(low))) {
      issues.push(`严格模式下拒绝恒真/模糊断言：${expr}`);
      weakPatterns.push(`strict_weak_expr:${expr}`);
    }
  }

  const score = Math.max(0, Math.min(1, Number((1 - issues.length * 0.45 - weakPatterns.length * 0.1).toFixed(4))));
  return {
    ok: issues.length === 0,
    falsifiable: issues.length === 0,
    score,
    issues,
    weakPatterns,
  };
}
