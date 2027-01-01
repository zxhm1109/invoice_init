# AI 测试框架优化方案 v2：受控生成 + 确定性核验 + 人工拍板

> 定位：本方案是 `FOUNDATIONS.md` 的增量升级，不推翻现有三闸门、证据门禁、项目隔离与复用引擎。
> 适用：任何按本框架搭建的 AI 测试工具（项目资产仍由各知识库持有）。
> 状态：**已落地 + 全流程验收演练通过**（2026-12-24）。核心实现见 `core/budget.mjs`、`core/review.mjs`、`core/token.mjs`、`core/serve.mjs`、`core/stage_contract.json` 与 `bin/aitf.mjs`；13/13 单测通过。

## 2026-12-24 第二批落地（审批收口 + 使用者外壳 + 全流程演练）

1. **审批身份收口**：终端 `approve`/`reject` 子命令停用；签名唯一入口 = 本地审核服务（`aitf serve` + `core/serve.mjs`）审核页按钮。机制：一次性点击票据（重放 409）、浏览器点击校验（终端请求 403 NOT_BROWSER_CLICK）、`audit-serve.log` 全量留痕、签名记录 `via=review-page`。残余边界：AI 拥有完整终端权限时刻意伪造浏览器头仍可能绕过，密码学级隔离依赖平台侧沙箱。
2. **使用者外壳**：`aitf start --root=<知识库根> --title=测什么 [--feature] [--ref]` 一条命令建轮次并自动推进到人审停点；`next` 单一入口自动执行+报告+自检；人只在用例页与报告页各点一次头。
3. **全流程验收演练（RQ-20261224-001，qa/validation-v2）**：start → L0 拦截 draft/无依据 → 补齐 3 条定金口径用例 → L1 独立评审 → 审核页点击放行（→READY）→ 受控执行 3/3 PASS（令牌消费）→ 证据补齐（单号+PNG+SHA256）→ 报告 L0 → L1 报告评审（2 条应该改非阻断发现）→ 审核页点击归档（ARCHIVED）→ 基线沉淀。演练抓出并修复实战 bug：`conclusionOf` 按 v1 双闸门判「闸门未放行」，v2 折叠 analysis 后误判——已按契约版本区分。
4. 旧轮次兼容：CTRM v1 轮次状态与 guard 拒绝行为不变；`qa-gated-workflow` 脚本保留 v1 approve 仅用于遗留轮次。

---

## 1. 这一轮补了哪些 AI 测试专门知识

先澄清一个常被混用的边界：**ISTQB CT-AI v2.0（2026 重构）聚焦"测试 AI 系统本身"，并已删除"使用 AI 进行测试"章节；"用生成式 AI 帮助测试"由 CT-GenAI v1.1 单独承载**。本框架属于后者 + ISO/IEC/IEEE 29119，不是测模型准确率。

| 来源 | 关键结论 | 对本框架的直接含义 |
|---|---|---|
| **ISTQB CT-GenAI v1.1** §2.3.1 / §3.1 / §3.1.4 | 要求度量 GenAI 测试产出；幻觉/推理错误/偏差需识别与缓解；非确定性需专门治理 | 不能只统计 PASS 与复用率，须有 AI 产出漏斗与幻觉拦截指标 |
| **LLM 单元测试生成 SLR（115 篇，arXiv 2511.21382）** | 生命周期应分「生成阶段」与「质量保证阶段」；89% 靠提示工程；迭代验证修复成标配；**>85% 的生成测试失败源于不正确断言**，LLM 存在确认偏误（验证既有错误而非证伪）；趋势是 LLM + 确定性 SE 工具混合 | 把「生成」与「核验」硬性分离，核验器必须是确定性代码且 AI 不可修改 |
| **LLM4Testing 路线图（130 篇）** | 七大类任务中 Oracle 生成占 26 篇，58% 为 assert-like、19% 为变形关系；评价指标为缺陷检出率、变异分数、覆盖率、通过/构建率 | 断言（Oracle）是质量主战场；需引入蜕变关系缓解 Oracle 问题 |
| **Meta TestGen-LLM（FSE 2024）** | 「Assured LLMSE」：候选须过 Build → Passes → Flakiness → Coverage 四级过滤器才送人审；实测 75% 构建 / 57% 稳定通过 / 25% 提升覆盖，过滤后 **73% 被工程师采纳**。**决定正确性的是过滤器，不是模型** | 复用/生成不能"指纹一致就放行"，须建验收式过滤漏斗；采纳率须与缺陷检出率同报 |
| **Meta ACH（FSE 2025）与变异引导测试** | 以注入缺陷/存活变异体反馈驱动测试增强，针对弱预言机 | 高危链路补负向、边界与故障注入断言，避免"只测正常流" |
| **蜕变测试（Metamorphic Testing）** | 不直接给出单次的精确预期，而验证多次执行间的结构关系（守恒、单调、对称），专治 Oracle 问题 | 对资金守恒、定金净额、合同拆分量、状态机不变量建可机检 MR |
| **Self-healing 治理实践（2025-2026）** | 自愈必须受置信阈值、语义意图与审计规则约束；关键流程 healed 后需人工复核，否则"按钮消失但 AI 选了另一个"会把故障报成 PASS | 本框架坚持 **No Silent Healing**：任何定位/参数/断言自修复必须留痕入证据哈希 |

**一句话结论**：现有框架的「三道人工闸门 + 证据门禁 + 项目指纹」已经站在正确路线上；缺口集中在**人工闸门之前缺少确定性核验器**、**Oracle 可证伪性无强制检查**、**AI 产出没有可度量漏斗**。

---

## 2. v1 → v2 范式升级

v1（上一版，29119 / ISTQB 视角）提出 6 点：case_lint 前置、RTM 覆盖率、设计技术显式化、风险分档、缺陷闭环、环境快照与探索式。v2 保留全部方向，但按 AI 测试专门知识重排为**两引擎、五核验器、两人工闸门、一反馈环**：

```text
需求/真源 ──[受控上下文装配 + 生成批次留痕]──> 生成器（AI）
                                                  │ 候选：用例 / 脚本 / Oracle
                                                  ▼
                              确定性核验器（纯代码，AI 不可改）
        ┌──────────────────────────────────────────────────────────────┐
        │ C1 真源与引用核验    case_lint       ref/字段/表/组合枚举      │
        │ C2 Oracle 可证伪核验 oracle_check   可观测值/负向/覆盖率       │
        │ C3 项目指纹与边界    project_guard  分支/sha/DB/ID 前缀       │
        │ C4 验收式复用过滤    reuse_filter   同项目/基线/缺陷/抗抖动    │
        │ C5 复现与抗抖动      reproducibility 重跑 2 次一致            │
        └──────────────────────────────────────────────────────────────┘
                                                  │ 仅幸存候选 + 核验报告
                                                  ▼
                  人工闸门 plan：审 diff + 核验报告 + 范围 → 署名
                                                  ▼
                     执行器 + 逐用例证据门禁（ticket + screenshot + SHA256）
                                                  ▼
                  人工闸门 report：审证据 + RTM + 缺陷台账 → 署名归档
                                                  ▼
          反馈闭环：采纳率 / 幻觉拦截率 / flaky 拒绝率 / 逃逸缺陷 → 更新基线与 lint 规则
```

**最核心的一条原则**：核验器是判据，模型不是判据。任何 AI 输出若未通过 C1~C5，不得进入人工闸门；任何人工闸门不得由 AI 代签；核验器代码与闸门状态不得进入 AI 的可写上下文。

---

## 3. 优化项清单（按批次与优先级）

### 批 1 · 防住已经发生过的真实事故（最高性价比）

| # | 优化项 | 真实痛点（实证） | AI 测试依据 | 改法与验收标准 |
|---|---|---|---|---|
| **1.1** | **C1 用例静态核验器 `case_lint.mjs`** | 质量评审抓出 37 条 `oracle.ref:"spec"` 占位、7 条 `ref:"D-0x"` 编号代定位、2 条错指 `§3.1`、`TC-CT-004` 组合枚举与 `RULES.yaml#Contract.tradeModeBuCode.comboBlock` 冲突 | CT-GenAI §3.1.2 幻觉识别；SLR「生成→QA 两阶段」 | 校验 `ref` 指向真实章节/规则 key、断言字段与表名存在于三源、枚举与 RULES 一致、`exec/routes` 非空。挂 `plan` 闸门前置；**验收：上述 4 类问题 100% 机检拦截，误报为 0** |
| **1.2** | **C2 Oracle 可证伪性核验** | 48 条 115 断言中 21 条缺具体字段/数值/状态；`TC-FP-009` 只断言"待成交可作废"就判整条 PASS；`TC-CT-002` 缺 `futureRate` 未拦截却仅登记 DEVIATION | SLR「>85% 失败源于错断言、确认偏误」；路线图 Oracle 分类 | 断言须含「可观测对象 + 值/状态 + 来源定位」；高危句式强制负向/边界；**宣称 PASS 的用例，其断言覆盖率必须 100%，部分覆盖强制 `INCOMPLETE`** |
| **1.3** | **C4 验收式复用过滤** | 现有复用只看功能指纹，可能把"带病基线"或"环境抖动用例"放大复用；跨项目已加 `PROJECT_MISMATCH` 但同项目仍缺质量门 | Meta TestGen-LLM 四级过滤；29119-6 维护成本 | 复用须同时满足：同项目 + 指纹一致 + 基线 `verified` + 无未关闭 P0/P1 缺陷 + 复跑 2 次稳定；任一不满足降级 `INCREMENTAL`/`NEW`。**验收：带缺陷基线的复用请求 100% 被降级** |
| **1.4** | **生成批次留痕 + 非确定性治理** | 同一需求两次生成的用例集可能不同，人工评审看到的是"整篇新文档"，难以判断改了什么 | CT-GenAI §3.1.4 非确定性缓解；「约束 + 校验 + 人工复核」 | 输出 `generation.json`：输入指纹、知识库根、Prompt 模板版本、候选/过滤/采纳漏斗、与上版的 diff；人工闸门以 **diff + 核验报告** 为单位审阅。**验收：任一生成轮次可复现输入与采纳轨迹** |
| **1.5** | **AI 产出有效性度量板** | 目前只有 PASS 数与复用率，无法回答"AI 到底有没有提升质量" | CT-GenAI §2.3.1；TestGen-LLM 漏斗；「采纳率≠故障检出」 | 报告附：幻觉拦截率、lint 一次通过率、断言可判定率、候选采纳率、flaky 拒绝率、复用率、**缺陷检出率与逃逸缺陷数**（后两者必须同列，防止只看采纳率自嗨） |

### 批 2 · 提升设计强度与准出可信度

| # | 优化项 | 痛点 | 依据 | 改法与验收标准 |
|---|---|---|---|---|
| **2.1** | **RTM + 风险加权覆盖率** | 海天方案 §3.3 准出要求「P0 用例覆盖 100%、P1 ≥ 90%」，当前无脚本能算出该数 | 29119-2 四步法、29119-3 可追溯性 | `aitf rtm` 生成「需求 → 覆盖项 → 用例 → 执行结果 → 缺陷」矩阵，按风险权重算覆盖率，作为 `report` 闸门必附证据 |
| **2.2** | **设计技术显式化 + 变更影响选集** | 48 条靠人工列场景、无 `technique`/`coverageItem`；此前 AI 自行挑「7 条核心用例」越过范围确认 | 29119-4 / ISTQB BVA、等价类、决策表、状态转换、Pairwise；RBT | 用例 schema 增 `technique` / `coverageItem`；金额数量补 2 值 BVA、`trade_mode×bu_code` 用决策表、状态机补非法迁移；本轮选集由 `代码 diff → 模块注册表 → 覆盖项` 推导，**必须人确认，AI 不得自行缩减范围** |
| **2.3** | **Oracle 分层 + 蜕变关系库（MR）** | 复杂资金/库存规则常无单一精确预期，易写出"确认偏误"断言 | 路线图 19% 变形关系；蜕变测试缓解 Oracle 问题 | Oracle 扩为 `spec / rule / baseline / metamorphic / exploratory`；建立守恒/单调/对称 MR（如"合同总量=各子合同量之和""账户资金总余额守恒""拆分多退必伴随作废补回"）；`exploratory` 仍记 SKIP 不计通过率 |
| **2.4** | **风险四象限 + 验收强度矩阵** | 海天 48 条全部 `P0 / core: true`，风险无区分度，是"7 条核心"错觉的结构性诱因 | 29119-1、ISTQB RBT（概率 × 影响） | 增 `risk: {probability, impact, treatment}`；高危区（资金/库存扣减/状态机/生效）强制等价类+边界+异常+重复执行 2 次+每次回归；观察区仅冒烟 |

### 批 3 · 稳定性与长期治理

| # | 优化项 | 痛点 | 依据 | 改法与验收标准 |
|---|---|---|---|---|
| **3.1** | **No Silent Healing（受控自愈）** | 海天 `tradeTicket/update` 曾靠试探参数凑出 `code=0`；若 AI 自动"修"参数或换定位器，会把真实缺陷掩盖成 PASS | Self-healing 置信阈值/语义意图/审计规则 | 定位器、请求参数、断言的任何自动修正写入 `healing.json` 并计入证据哈希；资金、合同生效、状态机链路 healed 后**强制人工复核**，否则判 `UNVERIFIED` 停机 |
| **3.2** | **缺陷生命周期与确认/回归分流** | 只有 DEFECT 登记，无严重度、修复版本、复测结论；此前 D-01/D-02 误判撤销缺状态审计 | 29119-1 明确区分 retesting 与 regression；29119-2 测试事件报告 | `defects/*.yaml` + `DEFECT → RETEST → CLOSE/REOPEN` 状态机；修复后自动召回原用例做确认测试，再按变更影响跑回归；报告附未关闭 P0/P1 清单；**逃逸缺陷自动反哺 C1/C2 规则** |
| **3.3** | **环境/数据基线快照 + 探索式入口** | 报告只记 profile 与前后端 sha，不记 DB schema 版本与数据池状态；并发互斥等会话式发现无登记通道 | 29119-2 §8.3 环境与数据管理；29119-4 经验类技术 | `env` 体检落 `env-snapshot.json`（表数/行数/数据池）并绑入证据哈希；增设 `exploratory/` 会话记录（时间盒、发现、是否转正式用例），不计通过率 |

---

## 4. 不变的红线（v2 不松绑）

1. 三道人工闸门（`plan` / `report` 及分析确认），AI 不代签，签名绑定 SHA256，无 `--force` 旁路。
2. 逐用例「测试单号 + 真实截图 + SHA256」证据门禁，缺证据判 `UNVERIFIED`，未执行列 `NOT_EXECUTED`。
3. 一项目一知识库一配置档，`project_guard` fail-closed；业务用例/Oracle 限同项目复用，跨项目仅复用通用片段。
4. UI 是端到端系统测试，不得降级为只读观测器；API 与 UI 共用同一 `module-registry.json`。
5. `exploratory` 与无法确定 Oracle 的判定不计通过率；宁可 `INCOMPLETE` / `BLOCKED`，不伪造 PASS。
6. 核验器与闸门脚本为确定性代码，不进入 AI 可写上下文；AI 不得自我放宽规则。

---

## 5. 落地顺序与验收方式

| 批次 | 包含 | 独立验收方式 | 是否阻塞开测 |
|---|---|---|---|
| 批 1 | 1.1 ~ 1.5 | 用海天 48 条现存用例回归跑 `case_lint`，应 100% 抓出已知 4 类幻觉；`framework.test.mjs` 增跨界复用与可证伪性单测 | 不阻塞，但强烈建议先做 |
| 批 2 | 2.1 ~ 2.4 | 对海天 48 条算出 RTM 覆盖率与风险分布，导出 diff 供人评审 | 否 |
| 批 3 | 3.1 ~ 3.3 | 用一次 healed 场景验证 `UNVERIFIED` 停机；用一次缺陷修复验证 retest/regression 分流 | 否 |

**建议执行顺序**：先由人评审本方案并圈定批次 → 再逐批落地并跑单测 → 最后在目标项目做一轮端到端演练。每批产物均为通用框架代码，不携带任何项目业务口径；项目侧只需在自身知识库补 `technique` / `coverageItem` / `risk` 与 MR 规则。

---

## 6. 参考来源

1. ISTQB® CT-GenAI Syllabus v1.1（2026-04-27）；ISTQB® CT-AI Syllabus v2.0（2026，中文版 CSTQB 2026-12 发布）
2. ISO/IEC/IEEE 29119-1:2022 / -2:2021 / -3:2021 / -4:2021 / -5:2024；ISO/IEC TR 29119-6:2021
3. *Large Language Models for Unit Test Generation: Achievements, Challenges, and Opportunities*（115 篇 SLR，arXiv:2511.21382, 2025-11）
4. *Large Language Models for Software Testing: A Research Roadmap*（130 篇 SSLR，2025）
5. Alshahwan et al., *Automated Unit Test Improvement using Large Language Models at Meta*（TestGen-LLM, FSE 2024, arXiv:2402.09171）；Meta ACH（FSE 2025）
6. Chen et al., *Metamorphic Testing* / Zhou et al., *Metamorphic Relations for Enhancing System Understanding and Use*（IEEE TSE 2020）
7. 本项目实证：`qa/knowledge-haitian/evidence/CASE-QUALITY-REVIEW.json`、`qa/knowledge-haitian/tools/review_case_quality.mjs`、`ai-test-framework/docs/FOUNDATIONS.md`
