# 零檬软件测试+AI知识库全栈版（外部知识库）

- 来源：<https://kxfgae3nvd.feishu.cn/wiki/CoTxwgPU0ib5z7klbAjcC0Mkned>（互联网公开）
- 抓取方式：Playwright 渲染 + 飞书公开目录树接口 `wiki/v2/tree/get_node_child`，全树 161 节点逐页提取正文
- 抓取脚本：`qa/knowledge-haitian/tools/crawl_limeng_kb.mjs`（可重复执行，增量跳过已抓取页）
- 目录树快照：`.tmp_out/wiki_full_tree.json`
- 页面正文：`pages/<wiki_token>__<标题>.md`

## 定位与使用规则（测试平台硬规则）

1. **本知识库是「方法论/规范/工程实践」来源，不是海天项目业务用例来源。**
   - 海天项目测试用例的唯一业务真源仍是 `qa/knowledge-haitian/cases/**`（海天项目知识库）。
   - 本知识库提供：测试规范、用例设计方法、用例评审标准、AI 测试平台架构、Prompt/Skill 工程实践。
   - 用例生成（casegen）与用例评审（cases-review）在方法论层面引用本库；业务字段、业务流程、业务数据一律以海天真源为准。
2. 三份方法论精华（评审与生成时优先引用）：
   - `digest-01-测试规范.md` — 团队级测试规范与规则固化（AGENTS.md / Skill / 记忆分工）
   - `digest-02-生成测试用例.md` — 用例生成工程：上下文、模板、覆盖、评审、质量度量
   - `digest-03-AI测试工程.md` — AI 测试平台架构与 Agent 工程实践
3. 权威页面速查（token 前缀即可在 `pages/` 定位）：

| 主题 | 页面（token 前缀） |
| --- | --- |
| 需求/用例文档交给 AI 辅助测试设计 | O8vOwtdimixoalkbUATcP3lanqb |
| 对话驱动测试设计与用例评审 | QqhuwW2qViKo3QkP4LocnI5enTd |
| 手写测试专用 Codex Skill（api-test-case-generator） | Ei4KwX3iAi3IrWkPoYccmLjJnVr |
| 开发测试流程自定义 Skill | WtqFwz6qgiV3OvkVeFDcHtXmnuf |
| 用 agents.md 固化测试团队规则 | EZOHwR3S0ieivRkrmSycJbkinJb |
| AITS 系统详细设计方案（7 Agent/LangGraph/MCP） | QFXUw2Pl1i7ydzkYLnNcDVWmnyf |
| AITS 操作手册（角色化阅读路径） | Dpjyw1ax4iXoC7kVNxVcgd69nrg |
| AI 测试工作台设计（TestPilot，本地工作台） | T2PpwGrXKijWKFkRWLAc35itnpd / ZiJTwl2xviGaCtkuDikcdyfInKI |
| 125 道 AI 软件测试面试题 + 参考答案（用例工程/平台/评测方法论） | BLLLwaKXKiho2wk7MPKcOBF0nxb / LVuKw8QPSigNNBkoQ12chvKbn9g |
| mobile-app-autotest Skill 八步交付闭环 | LIINwhrKci02sokUvHIcPQYMnnf |
| Claude Code：Hooks / 规范驱动 / Skills / Subagent / MCP | HheHw4GBWi5XnTk93Iccd0WEn7f / JrxLwQf79iVB37kxyCwcrB5Ung6 / RqOdwiL8dicmSNkIXg0cOqtFnqb / Me5QwGWvTil3zFkCTnicKg3XnXg / Tzr6wOKTVia6Vuk9BUvcgay4nhb |
| Midscene.js / Browser Use / CodeceptJS | SIHewqiSain1j5k613qckQ36nHd / WpDcwMdipiLanrkbDFTcMSHUn7d / YlqNwhgVZi2Kk1koNKWcr768nVg |

## 全树结构（161 节点，顶层）

- 00｜AI 学习入口【从这里开始】
- 01｜AI 赋能测试｜工具提效与工作流升级
- 02｜AI 原生测试开发｜Codex、Claude Code 与智能编程（33 讲 Codex + Claude Code 系列）
- 03｜AI Agent 工程｜Harness、MCP、Skills 与智能体开发
- 04｜AI 测试工程实战｜自动化、平台与项目落地（AITS 平台、模板/手册、自动化板块）
- 05｜大模型质量工程｜AI 产品测评与质量保障（AIES 测评平台、大模型测评项目）
- 06｜软件测试知识与学习路径（功能/接口/性能/安全/Linux/数据库）
- 07｜项目实战、模板与面试
- 08｜资料下载-免费自取
