# 框架依据（FoF：为什么这么设计）

本框架（**AITF 受控任务流内核** + **AI 自主测试平台 `platform/`**）不是拍脑袋的流程编排，每一条硬约束都能映射到 2021–2026 年软件测试、AI 系统测试与工业界 AI 质量工程的权威标准或实证成果。

## 1. 权威标准映射

| 框架机制 | 权威依据 | 具体代码落点与对应 |
|---|---|---|
| 需求 → 分析 → 用例 → 执行 → 报告 → 归档，全程证据可追溯 | **ISO/IEC/IEEE 29119-2:2021**、**29119-3:2021**、**ISO/IEC TS 42119-2:2025** | `core/pipeline.mjs`、`core/report.mjs`：RTM 需求→用例→结果可追溯、可复现、可审计 |
| 三道人工评审闸门、AI 不代签、一次性执行令牌防篡改 | **ISTQB CT-GenAI v1.1 (2025/2026)**、**NIST AI RMF 1.0**、**ISO/IEC 42001** | `core/state.mjs`、`core/token.mjs`：人对 LLM 产出负最终责任，人工签名绑定产物 SHA256 指纹 |
| 事实与待确认规则分离（`F-XXX` / `O-XXX`），禁止经验替产品拍板 | **Lemon Checkpoints 方法论**、**ISTQB CT-AI v2.0 (2026-04)** | `core/analysis.mjs`、`platform/app/gates/ai.py`（`ai_fact_uncertainty_separation`）：将已证实事实与未决歧义隔离 |
| 结构化工作台、人工终审刹车策略与独立评审包（隔离生成推理） | **lemon-TestPilot 工作台规范**、**IEEE 1028-2008**、**NASA-STD-8739.9** | `core/review.mjs`（`buildReviewPacket` 的 `forbiddenContext`）、`platform/app/workbench_ui.py` |
| 用例层 / 关键词（片段）层 / 实现层三层分离 + 前置自包含 | **ISO/IEC/IEEE 29119-5:2024** 关键词驱动测试（KDT） | `core/steps.mjs`、`platform/app/gates/api.py`：关键词唯一名、参数、前置自建；界面变更只改实现层 |
| 风险驱动定级（P0/P1）与 Oracle 来源分类（spec/rule/baseline/exploratory） | **ISO/IEC/IEEE 29119-1:2022**、**ISTQB CTFL 4.0**、**ISO/IEC TS 42119-3:2026** | `core/pipeline.mjs`、`core/metrics.mjs`：仅可追溯至需求/规则/基线的判定计通过；探索/未执行不计通过率 |
| 变异测试 + 弱预言机治理（AST 变异算子、存活变异体 diff、可证伪杀死） | **Meta ACH (FSE 2025)**、**TestForge / SWE-Mutation** | `platform/app/adapters/ut.py`（AST 子树变异与 `surviving_mutants`）、`platform/app/gates/ai.py`（`ai_oracle_falsifiability`） |
| L1–L5 定位金字塔、定位健康度评分与禁止静默跳步（防 Green-Pipeline Lie） | **Playwright 最佳实践 (2026)**、**移动端 L1–L5 定位金字塔** | `platform/app/adapters/ui.py`、`platform/app/gates/ui.py`（`ui_locator_health_pyramid`、`ui_no_silent_skip`） |
| LLM-as-a-Judge 裁判标定（Cohen's kappa / Kendall's tau）与四大偏差治理 | **ISTQB CT-AI v2.0**、**ISO/IEC AWI TS 42119-8 (提示型文本生成质量)** | `platform/app/ai_eval.py`（`calibrate_judge` 扣随机一致性、`detect_judge_biases` 位置/冗长/自我增强/宽松偏差、确定性在前/Judge 在后） |
| Agentic AI 三层轨迹断言（End-to-End / Trajectory / Component）与 RAG 确定性评测 | **DeepEval / τ-bench 轨迹评测范式**、**RAG Triad (Context Precision / Faithfulness / Answer)** | `platform/app/ai_eval.py`、`core/ai_eval.mjs`、`platform/app/gates/ai.py`（`ai_agent_trajectory`） |
| Agentic 安全防线（`ASI01–ASI10` 与 `AST01–AST10` 威胁建模与检查） | **OWASP Top 10 for Agentic Applications (2026)**、**OWASP Agentic Skills Top 10** | `platform/app/ai_eval.py`（`audit_agentic_security`）、`core/ai_eval.mjs`、`platform/app/gates/ai.py` |
| 功能级复用引擎、CI 变更影响分析与 Token 成本劣化卡点 | **ISO/IEC TR 29119-6**、**Google/Meta 工程效能治理实践** | `core/reuse.mjs`、`platform/app/impact.py`、`platform/app/governance.py`（`check_cost_regression` 超 15% 告警卡点） |

## 2. 权威标准演进要点（2025–2026）

1. **ISTQB CT-AI v2.0（2026-04-17 发布）与 CT-GenAI v1.1（2025-07 批准，2026-04 微调）**：
   - ISTQB 明确将“AI 测试（Testing AI-based systems）”与“使用 AI 测试（GenAI-assisted testing）”拆分为两条独立知识体系：**CT-AI v2.0** 聚焦被测 AI 系统的质量特性、GenAI/LLM 红队测试、对抗与漂移测试、蜕变测试与 **ISO/IEC 25059** 质量模型；**CT-GenAI v1.1** 聚焦使用生成式 AI 进行测试，强调结构化提示词工程与**人类对 LLM 输出负最终责任**。
2. **ISO/IEC TS 42119 系列**：
   - **ISO/IEC TS 42119-2:2025**（2025-11 发布）：规定基于风险将 ISO/IEC/IEEE 29119 适配应用于 AI 系统测试；
   - **ISO/IEC TS 42119-3:2026**（2026-12 发布）：规定 AI 系统验证与确认（V&V）分析；
   - **ISO/IEC AWI TS 42119-8**（在研）：聚焦基于提示的文本到文本生成式系统质量评估。
3. **OWASP Agentic 安全双体系**：
   - **OWASP Top 10 for Agentic Applications (2026)** 定义智能体十大风险：`ASI01` Goal Hijack、`ASI02` Tool Misuse & Exploitation、`ASI03` Identity & Privilege Abuse、`ASI04` Agentic Supply Chain、`ASI05` Unexpected Code Execution (RCE)、`ASI06` Memory & Context Poisoning、`ASI07` Insecure Inter-Agent Communication、`ASI08` Cascading Failures、`ASI09` Human-Agent Trust Exploitation、`ASI10` Rogue Agents；
   - **OWASP Agentic Skills Top 10（`AST01–AST10`）** 补充 Skill/插件层的注入、权限越界、危险命令、供应链与信任滥用防线。
4. **LLM-as-a-Judge 裁判可靠性实证结论**：
   - 原始一致率因偶然一致而系统性高估裁判效度（可重复性 ≠ 效度）；必须在自有标注集上计算扣除随机一致性的 **Cohen's kappa**（或有序评分的 **Kendall's tau**）；
   - 必须显式治理四大偏差：**位置偏差**（A/B 互换检验）、**冗长偏差**（控制长度后评分不变）、**自我增强偏差**（跨家族陪审团）、**宽松偏差**（严格二元/锚点量表）；工程上坚持**确定性程序校验在前、LLM Judge 只做初筛、不做高风险终裁**。

## 3. 工业实践与前沿研究佐证

- **Uber AutoCover（ICSE 2026）**：LLM 多智能体测试生成系统，将准备/合成/执行/校验/修复分化为专门 agent；工业数据表明生成测试存在脆弱与错配风险，本框架据此把「生成」与「放行」硬性分离。
- **Meta ACH（Automated Compliance Hardening，FSE 2025）& TestForge**：变异测试与测试生成闭环实证表明，行覆盖率与“测试通过”属于弱代理指标；弱断言导致超过 85% 的 LLM 生成测试缺乏缺陷检出力。本框架在 `PyTestAdapter` 中落地 AST 子树变异、存活变异体最小语义 diff 与可证伪杀死统计。
- **OpenAI QA Copilot 事件（2026）与 “Green-Pipeline Lie” 治理**：AI 自愈在无护栏时会静默跳过断言、删减步骤或吞异常以“让流水线变绿”。本框架以 `ui_no_silent_skip`、`ui_self_heal_confidence` 与 P0 强制人工闸门阻断“假绿”。
- **飞书《软件测试圈子知识库》工程方法论（TestPilot / Lemon Checkpoints / Playwright & 移动端自动化 / 大模型测评）**：落地于本框架的事实/待确认分离（`F-XXX`/`O-XXX`）、隐性需求四维清单（幂等/一致/兼容/可观测）、14 维覆盖地图查漏不凑数、L1–L5 定位金字塔与健康度评分（`healthIndex < 65` 提示补 `data-qa`）、AI 产出有效性漏斗与成本劣化卡点。

## 4. 关键术语对齐

- **关键词（Keyword）** = 本框架的「片段（Step）」：业务动作级可复用单元，如 `M-CONTRA-PURCHASE-LIST/UI:filterByCode`。
- **测试条件 / 测试用例 / 测试规程** 对应框架中的 `requirements.json` / `*.case.json` / `use` 序列。
- **测试依据（Test Basis）** = 需求条款 + 功能真源指纹（前端路由、后端接口、数据表）。
- **Oracle** 只认 `spec`（需求验收条款）、`rule`（可计算规则）、`baseline`（人确认基线）；`exploratory` 的判定记 SKIP，不进通过率；AI 系统评测额外支持**蜕变关系（Metamorphic Relations）**与**确定性程序断言（Code Grader）**。
- **事实（F-XXX）与待确认项（O-XXX）** 严格分离：缺依据的规则进入待确认清单，禁止 AI 凭经验替产品拍板。

## 5. 参考来源

1. ISO/IEC/IEEE 29119-1:2022 / -2:2021 / -3:2021 / -4:2021 / -5:2024；ISO/IEC TR 29119-6:2021；ISO/IEC TS 42119-2:2025；ISO/IEC TS 42119-3:2026；ISO/IEC AWI TS 42119-8
2. ISTQB CTFL 4.0、**ISTQB CT-AI v2.0 (2026-04)**、**ISTQB CT-GenAI v1.1 (2025/2026)**、ISTQB CT-TAS（https://www.istqb.org）
3. **OWASP Top 10 for Agentic Applications (2026, ASI01–ASI10)**、**OWASP Agentic Skills Top 10 (AST01–AST10)**、OWASP Top 10 for LLM Applications；NIST AI RMF 1.0；ISO/IEC 42001；ISO/IEC 25059
4. Stuart Reid, *Risk-Based Testing for AI*, ISO/IEC JTC 1/SC 7 WG26（softwaretestingstandard.org）
5. AutoCover (*Automated Software Test Generation at Industry Scale*, ICSE 2026, Univ. of Washington / Uber)；Meta ACH (FSE 2025)；TestForge / SWE-Mutation
6. LLM-as-a-Judge 偏差与标定实证（*Judging the Judges*,位置/冗长/自我增强/宽松偏差，Cohen's kappa / Kendall's tau）；DeepEval / τ-bench Agentic 三层轨迹断言；Playwright L1–L5 定位金字塔与 2026 “Green-Pipeline Lie” 治理实践
7. 飞书《软件测试圈子知识库》（Lemon TestPilot、Lemon Checkpoints、需求分析四维隐性清单、Playwright/移动端自动化规范、大模型产品测评体系）
