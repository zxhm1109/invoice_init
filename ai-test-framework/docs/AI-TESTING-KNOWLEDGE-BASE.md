# AI 测试知识体系与工程落地地图（2026）

本文档系统沉淀两大知识来源，并建立每条方法论到本框架（**AITF `core/` + `bin/aitf.mjs`** 与 **AI 自主测试平台 `platform/`**）具体代码模块的可验证映射关系：

1. **飞书《软件测试圈子知识库》**（免登录精读 21 篇 AI 测试核心文档）
2. **2025–2026 全球权威标准与工程前沿自主研学**（ISTQB CT-AI v2.0 / CT-GenAI v1.1、ISO/IEC TS 42119 系列、OWASP Agentic 双体系、LLM-as-a-Judge 偏差治理、变异测试与弱预言机治理、Agentic 轨迹评测、Playwright 防假绿与 L1–L5 定位金字塔）

---

## 一、知识 → 框架代码落点映射矩阵

| 知识模块 | 核心方法论要点 | 框架落点文件 | 能力形态 |
|---|---|---|---|
| **事实与待确认分离（Lemon Checkpoints）** | 把已证实事实（`F-XXX`）与未确认规则/歧义（`O-XXX`）分离，禁止 AI 凭经验替产品拍板 | `core/analysis.mjs`、`core/pipeline.mjs`、`platform/app/ai_eval.py`、`platform/app/gates/ai.py` | 代码 + L0/门禁强校验 |
| **隐性需求四维 Checklist + 14 维覆盖地图** | 需求分析强制核查幂等性/一致性/兼容性/可观测性；14 维覆盖地图（C01–C14）查漏不凑数；A冒烟/B重点/C扩展分批 | `core/analysis.mjs`、`core/pipeline.mjs`、`core/review.mjs` | 结构化分析 + 需求文档 + L0 告警/阻断 |
| **弱预言机与变异测试治理（Meta ACH / TestForge）** | 行覆盖率与通过率属弱代理；弱断言导致高比例 LLM 测试无检出力；采用 AST 子树变异 + 存活变异体最小语义 diff + 可证伪性校验 | `platform/app/adapters/ut.py`、`platform/app/gates/ai.py`、`core/analysis.mjs` | AST 变异引擎 + `ai_oracle_falsifiability` 门禁 + L0 弱断言机检 |
| **Agentic AI 三层轨迹评测（DeepEval / τ-bench）** | 从 End-to-End / Trajectory / Component 三层断言：`required_tools`、`forbidden_tools`、`ordered_match`、`argument_fidelity`、`max_steps`、`groundedness` | `platform/app/ai_eval.py`、`platform/app/gates/ai.py`、`platform/app/adapters/ai.py`、`core/ai_eval.mjs`、`bin/aitf.mjs eval` | Python + 零依赖 JS 双实现 + CLI/API 调用 |
| **RAG 确定性评测 + 蜕变测试（Metamorphic Testing）** | 确定性计算 Context Precision、Faithfulness Grounding、指令遵循（字数/禁词/格式）；无绝对真源时用蜕变关系（同义不变、大小写不变、噪声鲁棒、单调性）检验 | `platform/app/ai_eval.py`、`core/ai_eval.mjs`、`bin/aitf.mjs eval` | 纯确定性评测器（无裁判幻觉） |
| **LLM-as-a-Judge 标定与四大偏差治理** | 原始一致率高估 33–41pp；强制在标注集算扣随机一致性的 Cohen's kappa / Kendall's tau；检测位置、冗长、自我增强、宽松四大偏差；确定性在前、Judge 只做初筛 | `platform/app/ai_eval.py`、`platform/app/gates/ai.py`、`core/ai_eval.mjs`、`bin/aitf.mjs eval` | 裁判标定器 + 偏差检测器 + `ai_judge_calibration` 门禁 |
| **OWASP Agentic 安全双体系（2026）** | `ASI01–ASI10`（目标劫持、工具滥用、权限越界、供应链、RCE、记忆/上下文投毒、Agent 间通信、级联失败、信任利用、失控 Agent）+ `AST01–AST10`（Skill 注入、越权、危险命令、未审外发等） | `platform/app/ai_eval.py`、`platform/app/gates/ai.py`、`core/ai_eval.mjs`、`bin/aitf.mjs eval` | 静态/策略安全审计器 + 风险评级 + `aitf eval --kind=security` |
| **UI L1–L5 定位金字塔与防 Green-Pipeline Lie** | L1 `data-testid`/`data-qa`/role 优先，L5 XPath/绝对路径兜底；健康度评分 `<65` 提示补 `data-qa`；严禁 AI 自愈静默跳步/删断言/吞异常制造假绿 | `platform/app/adapters/ui.py`、`platform/app/gates/ui.py`、`platform/app/explore.py`、`platform/app/workbench_ui.py` | `locator_health_audit` + `ui_locator_health_pyramid` + `ui_no_silent_skip` |
| **Token 成本劣化卡点 + AI 产出有效性漏斗 + 代码接地 Rubric** | Token 成本环比劣化 `>15%` 触发告警/卡点；AI 漏斗统计生成→过门禁→首轮执行通过→存活变异杀死→最终采纳；以代码/契约真源接地核验（Repo-Grounded Rubric） | `platform/app/governance.py`、`core/metrics.mjs`、`core/report.mjs`、`platform/app/main.py` | 治理接口 `/governance/cost-regression`、`/governance/funnel`、报告内置漏斗 |
| **结构化工作台与人工终审刹车** | `workbench.yaml` 角色分工 + `review_policy`（根因/发布/回滚/P0 风险强制人审；AI 禁无证断言根因或独自放行发布）+ 零依赖内置 Web 工作台 | `core/review.mjs`、`core/serve.mjs`、`platform/app/workbench_ui.py`、`platform/app/main.py` | 独立评审包 + 浏览器可视化任务/门禁/AI 评测工作台 |
| **真实模型网关与强契约提示词** | 支持 OpenAI-compatible 真实模型接入、未配置安全回退 Mock、版本化 `v2` 提示词约束事实/待确认分离与存活变异反馈 | `platform/app/llm.py`、`platform/app/prompts.py`、`platform/app/config.py` | `OpenAICompatibleModel` + `build_default_model()` |

---

## 二、飞书《软件测试圈子知识库》精华提炼

1. **结构化工作台与刹车策略（`lemon-TestPilot`）**
   - 通过配置文件（`workbench.yaml`）固定任务入口、表单模板、提示词与 JSON Schema，最关键的是**机器可读的人工评审刹车策略**：`always_human_review` 覆盖最终根因判定、发布决策、回滚建议、P0 风险裁决；`ai_must_not` 明确禁止无证下结论或独自批准发布。
2. **用例设计检查点（`Lemon Checkpoints`）**
   - 核心铁律：**把已看到的事实和尚未确认的规则分开，避免经验替产品做决定**。
   - 产物必须分离 `F-XXX`（带明确依据的事实/规则）与 `O-XXX`（待确认清单），严禁把猜测写成断言；按 A 冒烟 / B 重点 / C 扩展三批次排布，用覆盖维度矩阵查漏但不为凑数造冗余用例。
3. **需求分析与自动化工程**
   - 需求分析必查四个隐性维度：**幂等性**（重复提交/重试）、**一致性**（并发/状态迁移/跨系统对账）、**兼容性**（历史数据/版本/多端）、**可观测性**（错误码/日志/审计）。
   - Playwright 与移动端自动化均采用 **L1–L5 定位金字塔**（L1 语义化/测试专用属性 → L2 角色+可访问名 → L3 稳定文本/标签 → L4 结构组合 → L5 XPath/位置兜底）；页面组件定位健康度得分 `< 65` 时主动提示前端补充 `data-qa`。
4. **大模型产品测评与工程成本治理**
   - 区分**判别型**（Accuracy / Precision / Recall / F1）、**生成型**（3H 原则 Helpful / Honest / Harmless、指令遵循率、RAG 三元组、TTFT / TPOT / 性价比）与**推理型**（Pass@k、EM、CoT/PRM、自一致性、反事实推理）三类评测指标体系。
   - 持续监控 Token 消耗趋势（较基线劣化超过 15% 触发 CI 预警），并追踪 AI 生成用例的漏斗转化率与有效缺陷发现率，而不是只看“生成了多少条用例”。

---

## 三、2025–2026 全球 AI 测试标准与前沿研学要点

1. **标准拆分已成定局**：ISTQB 2026-04 发布 **CT-AI v2.0**（专注“测试 AI 系统”：红队、对抗、蜕变、漂移、ISO/IEC 25059）并独立维护 **CT-GenAI v1.1**（专注“使用 GenAI 测试”：提示工程、人类负最终责任）；ISO/IEC 发布 **TS 42119-2:2025**、**TS 42119-3:2026** 与在研 **AWI TS 42119-8**。
2. **变异测试是破解弱预言机的核心防线**：Meta ACH（FSE 2025）与 TestForge 实证表明，仅看覆盖率和通过率的 AI 测试存在严重弱断言隐患。将 AST 变异算子的**存活变异体最小语义 diff** 反馈给修复环，并要求 `falsifiable_kills > 0`，才能把测试从“走过场”升级为“真能抓错”。
3. **防止 “Green-Pipeline Lie”**：2026 年行业暴露的 AI 测试助手假绿问题，根源在于允许自动修复在无人审情况下删除断言、增加无条件跳过或捕获吞掉异常。防线必须确定性拦截 `skip`/`xfail`/空 `except: pass`/删断言，并对高置信自愈和 P0 路径强制分级管控。
4. **LLM-as-a-Judge 必须先做标定再上岗**：直接调用单个大模型打分存在显著位置偏差、冗长偏差、自我增强偏差与宽松偏差。工业级做法是**三层 Rubric 栈**：① 确定性代码/规则断言 → ② 经人工金标集标定且 `Cohen's kappa ≥ 0.6` 的多判官陪审团 → ③ 高风险/争议样本人工终审。
5. **Agentic AI 评测与安全的工程化**：传统输入→输出文本断言无法覆盖工具调用型智能体。必须落地**三层轨迹断言**（End-to-End 结果、Trajectory 工具序列与参数保真度、Component 单次调用边界）以及 **OWASP ASI01–ASI10 / AST01–AST10** 安全基线检查。

---

## 四、如何调用新增能力速查

### 1. AITF CLI（零依赖 Node.js ≥ 20）
```bash
# 结构化需求分析（自动落盘 0-analysis/analysis-structured.json + 增强版 需求分析.md）
node bin/aitf.mjs analyze --root=<root> --id=<id>

# AI 系统 / Agent / RAG / 蜕变 / 裁判标定 / OWASP 安全 离线确定性评测
node bin/aitf.mjs eval --kind=agent --input=agent-trace.json
node bin/aitf.mjs eval --kind=rag --input=rag-sample.json
node bin/aitf.mjs eval --kind=metamorphic --input=meta-cases.json
node bin/aitf.mjs eval --kind=judge --input=judge-calib.json
node bin/aitf.mjs eval --kind=security --input=agent-spec.json
```

### 2. AI 自主测试平台 `platform/`（Python FastAPI + LangGraph）
- 启动含内置 Web 工作台的完整平台：`uvicorn app.main:app --app-dir platform --port 8000`，浏览器打开 `http://127.0.0.1:8000/`；
- 可选接入真实 OpenAI 兼容大模型：设置 `AITF_LLM_BASE_URL`、`AITF_LLM_API_KEY`、`AITF_LLM_MODEL`（未配置时自动安全回退确定性 `MockModel`，零破坏性）；
- 新增评测与治理 API：`POST /ai-eval/agent`、`POST /ai-eval/rag`、`POST /ai-eval/metamorphic`、`POST /ai-eval/judge`、`POST /ai-eval/security`、`GET /governance/cost-regression`、`GET /governance/funnel`、`POST /governance/rubric-check`。
