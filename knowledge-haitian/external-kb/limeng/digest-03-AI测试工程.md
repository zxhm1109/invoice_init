# AI 测试工程（平台架构与 Agent 工程实践）

> 提炼自「零檬软件测试+AI知识库全栈版」核心页面：`AITS系统详细设计方案`（QFXUw2Pl1i7ydzkYLnNcDVWmnyf）、`AITS 操作手册`（Dpjyw1ax4iXoC7kVNxVcgd69nrg）、`AI 测试工作台设计/TestPilot`（T2PpwGrXKijWKFkRWLAc35itnpd）、`mobile-app-autotest Skill 详细设计`（LIINwhrKci02sokUvHIcPQYMnnf）、MCP/Skills/Agent 系列。用途：AITF 平台演进参考。

## 1. AI 测试平台架构基线（AITS v2 设计）

- **覆盖域**：API 接口、Web UI、移动端 App、性能压测四大测试域。
- **编排**：从单一 Chain 升级为 **LangGraph 多智能体编排**，7 个独立 Agent 各司其职（用例生成/脚本生成/执行调度/缺陷定位/报告/性能诊断/数据管理）。
- **协议**：原生支持 **MCP**（Model Context Protocol），外部工具能力以 Server 挂接（如 Postman MCP 接口测试、Playwright MCP UI 自动化、数据库 MCP 数据校验）。
- **可观测性**：Prometheus + Grafana 指标监控、AI 性能诊断、定时告警闭环。
- **通知中心**：多渠道（钉钉/企微/飞书/邮件）+ 项目级接收人。
- 对应本平台：AITF 轮次状态机 + 三层执行（UT/API/UI）+ 企微通知已具备；可借鉴方向为 Agent 化拆分与 MCP 化工具挂接、监控告警。

## 2. AI 测试工作台（TestPilot）模式

- 本地工作台：浏览器 UI + Node.js 服务 + 本机 SQLite 存储，零云依赖、数据本地留存。
- 适合团队快速落地「用例生成 → 执行 → 报告」闭环；与本平台 `aitf.mjs serve` 审核页同构。
- 借鉴点：**角色化阅读路径**（新人/TL/PM 各自的入口与功能子集）、账号开通→全局熟悉→按业务线深入。

## 3. Skill 工程范式（mobile-app-autotest 八步交付闭环）

- 标准目录：`SKILL.md`（八步交付工作流 + 触发词 + 质量门禁 + 完成定义）+ `scripts/`（环境体检、清单草稿）+ `references/`（分平台/排障/CI/质量 Rubric，按需加载）+ `assets/templates/`（能力模板 JSON）。
- 关键设计：**定位金字塔**、**运行面决策**、**质量门禁与完成定义（DoD）**写进 SKILL.md，Agent 按需加载 references 而非全量注入。
- 对应本平台：步骤实现（steps/impls）+ SHA256 指纹即 Skill 资产化；后续补 references/ 质量门禁文档与 templates。

## 4. AI 测试与传统测试的边界（面试题参考答案归纳）

- **AI 适合承担**：用例草案生成、脚本生成、日志/缺陷聚类、数据构造、报告初稿、重复回归。
- **必须人工完成**：业务口径裁决、验收标准制定、发布门禁、AI 产物评审签字。
- **AI 产物质量评估**：评测集（Golden Set）+ 评分 Rubric + 覆盖率统计 + 人工抽检；生成用例执行失败需三分归因（用例/环境/产品）。
- **非确定性系统测试**（大模型产品）：工程层（接口/权限/超时降级）+ 效果层（检索命中率/答案准确性/引用一致性）+ 稳定性（重复采样、同义改写）+ 安全（提示注入/越权/隐私）+ 性能（首字延迟/P95/并发/Token 成本）。

## 5. 工具栈速查（本平台可复用的能力）

| 能力 | 工具 | 用法要点 |
| --- | --- | --- |
| 浏览器自动化（AI 视觉驱动） | Midscene.js / Browser Use | 视觉定位适合无稳定选择器的页面；本平台 Playwright 语义定位为主、视觉兜底 |
| AI 生成脚本验证 | CodeceptJS | 用 BDD 风格运行并验证 AI 生成脚本，人工门禁在运行前 |
| 接口测试 MCP | Postman MCP | Codex/Claude 经 MCP 调 Postman 做接口实测 |
| UI 自动化 MCP | Playwright MCP / playwright-cli | 语义定位 + 截图证据，与本平台 UI 契约一致 |
| 数据校验 MCP | 数据库 MCP | 查询类只读校验；写库必须走被测系统接口 |
| 智能体编排 | Dify / Coze / LangChain / AutoGen / CrewAI | 轻量用 Dify/Coze；复杂编排 LangGraph |

## 6. 对本平台演进的优先级建议

1. 缺陷定位 Agent：失败用例自动归因（用例/环境/产品）并给出证据链（已有雏形：errorEvidence 分类）。
2. 通知闭环：轮次完成/失败自动企微推送摘要（KPI + 缺陷分账）。
3. 评测集机制：把历史失败/修复用例固化为 Golden Set，回归时自动重放。
4. MCP 化：把 DB 只读校验、API 调用封装为 MCP Server，供外部 AI 复用。
