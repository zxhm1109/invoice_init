# 五环节专业化规范：需求分析 → 方案设计 → 用例设计 → 执行 → 报告

> 定位：与 `AI-TESTING-OPTIMIZATION-v2.md`（AI 生成质量治理）配套，本文件负责**测试专业度**。
> 适用：任何按 `qa-gated-workflow` + `ai-test-framework` 搭建的项目。
> 状态：**已落地为 v2 五岗位契约 + 审批收口 + 全流程演练通过**（2026-12-24）。见 `core/stage_contract.json`、`core/review.mjs`（IEEE 1028 / NASA IT1·IT2 检查单）、`core/budget.mjs`、`core/serve.mjs`（签名唯一入口=审核页按钮）；13/13 单测通过；验收演练 RQ-20261224-001 全流程从 init 走到 ARCHIVED，期间修复 v2 报告结论判定 bug。

---

## 0. 总体判断

现有流程的**闸门纪律、证据门禁、业务语言、前置自动化、覆盖优先**已相当扎实，符合 29119-2 与 CT-GenAI 的治理要求。专业短板集中在三处结构性缺失：

1. **缺中间层**：29119-2:2021 的「测试模型 → 覆盖项 → 测试用例 → 测试规程」四步法，我们直接从「需求条目」跳到「用例 YAML」，少了测试模型、覆盖项、测试设计规范与规程四层；
2. **缺分层**：29119-3 的组织级/管理级/动态级文档、ISTQB 的「测试策略 vs 测试计划」「测试级别 vs 测试类型」、报告的「状态报告 vs 完成报告」都未拆分；
3. **缺机检闭环**：准入/准出准则、覆盖项覆盖率、事件（incident）分类与严重度/优先级分离、AI 产出度量目前停留在文字要求，没有字段与校验器。

---

## 1. 需求文档分析（对应 `prompts/01-analysis.md`、`assets/analysis.md.tpl`、`assets/requirement.yaml.tpl`）

**权威依据**：ISTQB *Test Basis*（测试依据及冻结依据）、CTFL v4 §3.1 静态测试（需求缺陷：歧义/遗漏/矛盾/不一致/重复）、29119-2 §8.2 分析测试依据、verification（对照规格）vs validation（对照用户需要）。

**现有优点**：只读调查不改产品、来源定位 + 置信度、歧义清单、状态流/业务流拆分、历史结论只作线索需重新取证、无期望值不自定验收标准。

| 专业缺口 | 实证 | 升级口径 |
|---|---|---|
| **测试依据未冻结/版本化** | `requirement.yaml.tpl` 只有 `source.file/locator`，需求改版后无法判定用例是否失效 | 增 `basis_lock: {file, sha256, version, frozen: bool}`；冻结依据变动即触发用例 `stale`，闸门要求重新取证 |
| **缺可测性量化评审** | 现扫描 6 类问题，但未按「完整性/一致性/无歧义/可量化/可测性/可追溯性」逐条判定，需求缺陷未登记为静态事件 | 增 `requirements/可测性评审.md` 检查表 + `REQ-ISSUE` 编号，与 `ISSUE-XXX` 合并进缺陷台账（区分「需求缺陷」与「产品缺陷」） |
| **缺测试模型与覆盖项** | 29119-2:2021 以「测试模型」取代「测试条件」，现只产出需求条目 | `0-analysis/` 增 `测试模型.md`（状态图/决策表/等价类分区图）+ `覆盖项.json`（`{id, requirement_id, model, item, risk}`），作为方案与用例的共同输入 |
| **未区分验证与确认主体** | 海天等「需求预设计阶段」需明确「需求写了什么」与「业务真正要什么」 | 需求条目增 `kind: functional\|nonfunctional\|constraint\|interface` 与 `validation_owner`（业务口径拍板人），验证依据与确认依据分列 |

---

## 2. 测试方案设计（对应 `prompts/02-plan.md`、`assets/plan.md.tpl`）

**权威依据**：ISTQB *Test Plan* vs *Test Strategy*、CT-TM v3 §1.1.2 监控与控制、§1.3 风险驱动测试、§1.4.3 S.M.A.R.T. 目标与退出准则、29119-2 §7 测试管理过程（策略与计划 / 监控与控制 / 完成）。

**现有优点**：范围与排除项显式化、覆盖维度表、定级与门禁阈值「只给建议不自行修改」、审核清单可勾选。

| 专业缺口 | 实证 | 升级口径 |
|---|---|---|
| **策略与计划未分层** | `plan.md.tpl` 把组织级方法与项目执行契约混写，跨项目无法沉淀统一默认策略 | 框架侧增 `组织级测试策略.md`（分层类型、自动化边界、严重度等级表、默认准出模板）；知识库写 `1-plan/测试计划.md`（范围、风险、资源、环境、准出、选集） |
| **准入/准出准则不可机检** | 仅「门禁阈值建议」占位，未与 `guard` 绑定 | 增 `entry_criteria[]` / `exit_criteria[]`，每条含 `{metric, operator, threshold, measure_source, on_fail}`；报告阶段逐条核算，未达标不得判「通过」 |
| **测试级别与类型混用** | `case.yaml.tpl` 的 `layer: api\|ui\|unit\|requirement` 把被测对象层级与测试手段混成一维 | 拆成 `level: component\|integration\|system\|acceptance` 与 `type: functional\|nonfunctional\|structural`；正交标注，避免把「接口测试」误当「集成测试级别」 |
| **选集无依据、可自行缩范围** | 「范围锁定在改动影响面」是文字约束；此前 AI 自行挑出「7 条核心用例」越过范围确认 | 增 `1-plan/selection.json`：`代码 diff → 模块注册表 → 覆盖项 → 用例` 的选集路径、排除理由、人确认署名；AI 不得自行缩减范围 |
| **风险无登记与缓解措施** | `plan.md.tpl §5` 仅列风险文字，无概率×影响、缓解与触发条件 | 增 `risk_register[]`：`{id, likelihood, impact, level, mitigation, trigger, owner}`，驱动测试强度分档 |

---

## 3. 测试用例设计（对应 `prompts/02-plan.md` 后半、`case.yaml.tpl`、`references/case-quality.md`）

**权威依据**：29119-2:2021 四步法（建测试模型 → 识别覆盖项 → 推导用例 → 创建规程）、29119-4 测试技术、CTFL v4 §4.2–4.4（等价类、2值/3值边界值、决策表、状态转换、用例测试、语句/分支覆盖、错误猜测、探索式、检查表）、ISTQB TDS / TCS / TPS 三层文档区分。

**现有优点**：业务语言 `[场景] 验证 [目标]`、预期可观测可量化禁模糊词、`setup` 全部自动达成（`probe/select/seed/auth/config` + `on_fail: BLOCKED/SKIP`）、Oracle 四类来源、覆盖优先「宁多勿漏、完全同构才合并」。

| 专业缺口 | 实证 | 升级口径 |
|---|---|---|
| **缺测试设计规范（TDS）层** | 从需求直接跳到用例 YAML，没有「覆盖项 → 设计技术 → 用例」映射，导致主题重叠、全 P0、设计不可审计 | 增 `1-plan/design-specs/*.yaml`：`{coverage_items[], technique[], case_refs[], coverage_formula}`；用例按 TDS 推导而非凭场景列举 |
| **设计技术未字段化** | 无 `technique` / `coverage_item` 字段；金额/数量未见 2 值 BVA 口径，状态机未见非法迁移覆盖 | 用例增 `technique`（EP/BVA/决策表/状态转换/错误猜测/检查表/MR）与 `coverage_item[]`；高危区强制「等价类 + 边界 + 异常 + 非法迁移」，观察区仅冒烟 |
| **用例与测试规程未分离** | 业务步骤、setup、exec 混在一份 YAML，串行顺序与数据池占用规则散落执行器 | 用例保持业务可读；增 `1-plan/procedures/*.yaml` 承载执行序列、串行红线、数据池依赖、重跑规则（对应 29119-2 第四步与 29119-5 关键词层） |
| **Oracle 缺变形关系与可证伪门禁** | 仅 `spec/rule/baseline/exploratory`；21 条断言缺具体字段/数值/状态，部分覆盖却判整条 PASS | 增 `metamorphic`；断言须含「可观测对象 + 精确值/状态 + 来源定位」，并配 `case_lint` + `oracle_check` 拦截（见 v2 方案 1.1/1.2） |
| **缺失配归类提示** | 预期不符即写「问题」，未区分产品缺陷 / 用例错误 / 环境数据 / 需求变更 | 断言增 `on_mismatch` 分类提示，供执行阶段形成 `incident` 并正确归类（ISTQB：不是所有差异都是缺陷） |

---

## 4. 测试执行（对应 `prompts/04-execute.md`）

**权威依据**：29119-2 §8.2 测试环境与数据管理、§8.3 测试执行过程、§8.4 测试事件报告过程；ISTQB CTFL v4 §5.5 事件管理（incident → defect / false positive / change request）、severity（影响）与 priority（业务紧急度）分离、retesting vs regression。

**现有优点**：`guard` 前置强制放行、setup 自动达成并记录、逐断言 expected/actual/证据、失败可追溯到用例与对象、exploratory 不计通过率、不伪造 PASS。

| 专业缺口 | 实证 | 升级口径 |
|---|---|---|
| **缺事件（Incident）管理与误报分类** | 海天 4 条 DEVIATION 把「脚本参数待对齐」与「产品行为差异」混记，无 severity/priority 分离与复现率 | 增 `2-execute/incidents/*.yaml`：`{id, category: defect\|script\|env_data\|change_request, severity, priority, reproducibility, steps, expected, actual, evidence}`，脚本/环境问题不判产品缺陷 |
| **缺执行类型与抗抖动规程** | 首次执行、确认测试、回归、复跑混在一起 | 增 `run_kind: initial\|retest\|regression\|flaky_recheck`；高危断言复跑 2 次一致才判 PASS，抖动转 incident 而非直接 FAIL |
| **缺环境与数据池快照** | setup 只判就绪，失败后无法还原是否环境/样本导致 | 每次运行落 `env-snapshot.json`（DB 表数/行数/关键数据池/profile/前后端 sha），绑入证据哈希 |
| **缺执行监控与偏差控制** | 只输出逐用例结果，无「计划 vs 实际 vs 阻塞」进度偏差记录 | 增 `execution-control.json`：用例总数/已执行/阻塞/偏差原因/新风险；范围调整须人确认留痕（CT-TM §1.1.2） |

---

## 5. 测试报告设计（对应 `prompts/05-report-archive.md`、`assets/report.md.tpl`、`ai-test-framework/core/report.mjs`）

**权威依据**：29119-3:2021 文档分层（组织级 / 管理级：测试计划、状态报告、**测试完成报告** / 动态级：测试规范、执行报告、**测试事件报告**）、CT-TM §1.1.3 测试完成（评估目标达成、归档资产、清理环境、总结经验教训）、S.M.A.R.T. 退出准则评估。

**现有优点**：三态结论明确、逐用例结果、问题五要素、覆盖缺口六要素、证据索引、署名归档闸门、AI 不代签。

| 专业缺口 | 实证 | 升级口径 |
|---|---|---|
| **动态级与管理级文档未分层** | 一份 `测试报告.md` 揉进逐断言明细、事件、状态、完成评估 | 拆 `2-execute/测试执行报告.md`（动态级，逐断言+证据+事件）+ `3-report/测试完成报告.md`（管理级，目标达成评估、覆盖率、未关闭缺陷、发布建议、经验教训）；`core/report.mjs` 同步 |
| **缺准出准则逐条核算** | 方案写 P0 覆盖 100% / P1 ≥90%，报告无实际值与达标判定 | 增 `exit_criteria_assessment[]`：`{criterion, actual, threshold, met, evidence}`；任一强制项未达标不得判「通过」 |
| **缺发布建议与风险接受** | 三态结论只判测试本身，不回答「能否上线、哪些缺陷可带」 | 增 `release_recommendation`（建议上线 / 有条件上线 / 不建议）与 `accepted_risks[]`（风险、接受人署名、有效期） |
| **缺事件台账与缺陷分布** | 问题五要素表无事件 ID、严重度/优先级、状态、关联需求与用例 | 附「未关闭 P0/P1 清单、按严重度/优先级分布、确认测试与回归结果、RTM 反向链」（与 v2 方案 2.1/3.2 合并实现） |
| **缺度量与经验教训回流** | 报告止于结果汇总，无过程改进项 | 增「度量与经验教训」：缺陷检出率、逃逸缺陷、断言有效性、AI 幻觉拦截率、复用率、规则/基线改进项，并回流 `case_lint` |

---

## 6. 落地顺序与验收

| 阶段 | 内容 | 验收方式 |
|---|---|---|
| **先补中间层（建议第一批）** | §1 测试模型/覆盖项 + `basis_lock`；§3 TDS/规程/技术字段；§2 选集与 S.M.A.R.T. 准出 | 以海天合同+期现 48 条为样本：能从 `覆盖项.json` 反推每条用例的 `coverage_item` 与设计技术，选集有 diff 依据与人署名 |
| **再补执行与事件（第二批）** | §4 incident 分类、severity/priority、执行类型、环境快照、偏差控制；§5 缺口清单与准出核算 | 用已知 4 条 DEVIATION 复跑，正确拆成「脚本问题」与「产品差异」两类事件，并附 env-snapshot 与复现率 |
| **最后补报告分层与闭环（第三批）** | §5 动态级/管理级报告拆分、发布建议、缺陷台账、度量与经验教训回流 | 一份完成报告能逐条核算方案准出条款，列出未关闭 P0/P1，并给出可署名的发布建议 |

与 v2 方案的关系：**v2 管「AI 生成的东西可不可信」**，本规范管「每个测试环节专不专业」；两者共用 `case_lint`、`oracle_check`、`rtm`、`generation.json`、`env-snapshot.json` 与缺陷台账，不造两套体系。

## 7. 术语一致性红线（不得混用）

- `error`（人的失误）→ `defect`（工作产品缺陷）→ `failure`（运行失效）；测试观察到的是 failure，提交的是 incident，修复的是 defect。
- `verification`（对照规格建对了吗）≠ `validation`（是否满足用户真正需要）。
- `severity`（业务/技术影响，测试提议）≠ `priority`（修复紧急度，评审会定），二者独立字段。
- 测试级别（组件/集成/系统/验收）⊥ 测试类型（功能/非功能/结构），两个维度正交。
- 回归测试（验证未改部分未受损）≠ 确认测试 retest（验证缺陷已修复）。
- `test basis`（冻结的测试依据）≠ `test model`（从依据推导的行为模型）≠ `coverage item`（模型中可度量的覆盖项）。
