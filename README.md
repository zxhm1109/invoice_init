# ttc-ai-test

海天恒创 CTRM 一期 AI 测试资产仓库（知识库 + 执行器 + AITF 框架）。

## 目录结构

| 目录 | 说明 |
|---|---|
| `knowledge-haitian/` | 测试知识库：需求真源摘要、测试方案、用例（`cases/formal` 509 个 YAML：有效 362 + 退役 147；`cases/unit`、`cases/contract`、`cases/generated`）、规则、证据（`evidence/defects` 缺陷台账、`evidence/probes` 只读实测快照）、报告（`reports/执行报告` 全量执行报告、`reports/审计清单` 可视化缺陷清单）、工具（`tools/gen_full_report_20261231.mjs` 等） |
| `caselib/` | 测试执行器与工具：UI 自动化（`tools/ui/run.mjs`，含海天用例执行器 `tools/ui/cases-haitian/`）、主数据录入（`tools/haitian/md_entry.mjs`、`md_dataset.mjs`）、回归/接口/DB 断言库（`tools/regression`、`tools/lib`、`tools/ui/cases-haitian`） |
| `ai-test-framework/` | AITF（AI 测试任务流工具）：零依赖 Node ≥ 20 的受控测试任务流（状态机/人审闸门/证据链），入口 `bin/aitf.mjs`，操作手册见 `ai-test-framework/AGENTS.md` |

## 快速开始

1. 环境：Node.js ≥ 20、Python 3、Google Chrome（无头浏览器执行）、MySQL 客户端库（`caselib` 依赖 `mysql2`、`playwright-core`，首次使用先在 `caselib/` 下 `npm install`）。
2. 配置：`caselib/config/caselib.config.json` 中所有密码/令牌已脱敏为 `***已脱敏***`，使用前请按自己的测试环境填写账号、数据库连接与登录态文件（登录态文件不入库，放在本机 `caselib/raw/`）。
3. 运行全量 UI 用例：
   ```bash
   cd caselib
   CASELIB_PROFILE=haitian-full node tools/ui/run.mjs --cases=cases-haitian --parallel=6 --out=reports/ui/<轮次目录>
   ```
4. 生成人读报告与缺陷清单：
   ```bash
   cd knowledge-haitian
   node tools/gen_full_report_20261231.mjs --suite=<caselib/reports/ui/轮次目录> --tag=<标签>
   ```

## 说明

- 执行产物（`knowledge-haitian/campaigns`、`caselib/reports`）体积大且可重新生成，未纳入本仓库（见 `.gitignore`）。
- `caselib/raw/` 为登录态/凭据目录，已排除。
- 最新全量执行结论见 `knowledge-haitian/reports/执行报告/海天恒创CTRM一期_全量用例执行报告_20261231.md`，缺陷清单见 `knowledge-haitian/reports/审计清单/可视化缺陷清单_20261231.html` 与 `knowledge-haitian/evidence/defects/BUG-20261231-*.json`。
