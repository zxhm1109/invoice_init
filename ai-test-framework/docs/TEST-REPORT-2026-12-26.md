# AITF × 海天项目全量试跑测试报告

- **报告日期**：2026-12-26
- **测试对象**：AITF（`core/` / `adapters/` / `bin/` / `tests/`）+ 单人本地平台（`platform/`）+ 海天真实工程资产（`repos/ctrm-backend`、`repos/ctrm-frontend`、`qa/knowledge-haitian`、`qa/caselib`）
- **运行环境**：Node.js v22.23.4、Python 3.13.14（`C:/Users/admin1/.workbuddy/binaries/python/envs/default`）、Windows (win32) / Git Bash、SQLite 本地库 `platform/data/aitf_local.db`
- **总体结论**：**全部测试完成，全量通过（0 失败、0 跳过、0 阻断）**

---

## 一、总体结论

| 维度 | 结果 |
|---|---|
| Node 全量单元与集成测试 | **61 / 61 通过**（`node --test`，EXIT=0） |
| c8 覆盖率门禁（行 ≥80% / 分支 ≥80%） | **行 97.74% / 分支 80.29% / 函数 96.75%**（EXIT=0） |
| B7 契约一致性机检 | **51 / 51 通过**（EXIT=0） |
| 本地 CI 脚本 `scripts/ci.sh` | **EXIT=0，CI 全绿** |
| AITF 两轮受控演练 `tests/walkthrough.sh` | **EXIT=0**（NEW → REUSE 两轮闭环，四闸门全部走审核页） |
| Python 平台全量测试 | **72 / 72 通过**（1 条第三方库弃用告警，无失败） |
| 本地平台体检 `start_local.py --check-only` | **`ok: true`，`blocking_issues: []`** |
| 海天 AITF `doctor` 只读体检 | **`ok: true`**，7 项检查全通，1 条配置 warning |
| 海天原目录洁净度 | **未污染**，试跑生成物已清理 |

---

## 二、全量测试矩阵（最终复核）

| # | 测试项 | 执行命令 | 结果 | 备注 |
|---|---|---|---|---|
| 1 | Node 全量测试 | `node --test` | 61 pass / 0 fail | 含 2 组文件、61 项子测试，EXIT=0 |
| 2 | 官方覆盖率门禁 | `npm run coverage` | 97.74% 行 / 80.29% 分支 | c8 10.x，`--check-coverage --branches 80 --lines 80` |
| 3 | 契约一致性机检 | `npm run contract:check` | 51 pass / 0 fail | 外部状态、审批通道与 `state.mjs` 实现互相钉死 |
| 4 | 本地 CI 门禁 | `bash scripts/ci.sh` | EXIT=0 | 含 `npm install` + 覆盖率 + 契约两道门禁 |
| 5 | 两轮受控演练 | `bash tests/walkthrough.sh` | EXIT=0 | NEW → REUSE、签名全部走审核页、零新造复用资产核验通过 |
| 6 | Python 全量测试 | `PYTHONPATH=platform <python> -m pytest -q platform` | 72 passed, 1 warning | 含海天集成、单人本地、AI 评测、门禁、状态机、API、真实闭环 |
| 7 | 本地平台体检 | `<python> platform/start_local.py --check-only` | `ok: true` | 依赖齐备（playwright 可选未装），SQLite 落盘完整 |
| 8 | 海天 AITF 体检 | `node bin/aitf.mjs doctor --root=<海天>/qa/knowledge-haitian` | `ok: true` | 3 个源码目录可读、20 片段缺失 0、3 轮次待关注 |
| 9 | 海天模块注册表 | `node bin/aitf.mjs modules --root=<海天>/qa/knowledge-haitian` | 223 / 574 / 131 / 129 | 223 modules、574 apis、131 tables、129 关联 API；输出已清理 |
| 10 | 海天真实需求文档分析 | `analyzeRequirementStructured` 对 2 份真实文档 | 34 事实/5 待确认/1 阻塞；83 事实/2 待确认/0 阻塞 | 无 C14 短词误报、无残余 Markdown 标记 |

### 测试文件分布

- `tests/framework.test.mjs`：51 项（状态机、签名与令牌、退回恢复、B1–B9 防线、海天集成防回归等）
- `tests/ai_eval_and_analysis.test.mjs`：8 项（结构化需求分析、弱预言机、Agent 轨迹、RAG、裁判标定、OWASP、CLI eval、海天文档防回归）
- `tests/cli_and_eval_matrix.test.mjs`：2 项（本轮新增：CLI 全子命令矩阵 + AI 评测与需求分析边界矩阵）
- `tests/walkthrough.sh`：两轮受控全流程演练（NEW + REUSE）
- `platform/tests/`：8 个测试文件、72 项（含 `test_haitian_integration.py` 全栈海天集成）

---

## 三、覆盖率门禁明细（c8，最终值）

| 目录 / 文件 | 语句 % | 分支 % | 函数 % | 行 % |
|---|---:|---:|---:|---:|
| **All files** | **97.74** | **80.29** | **96.75** | **97.74** |
| adapters/ | 89.51 | 82.85 | 85.71 | 89.51 |
| adapters/command.mjs | 97.89 | 77.77 | 100 | 97.89 |
| adapters/ctrm.mjs | 100 | 91.66 | 100 | 100 |
| adapters/http.mjs | 27.77 | 100 | 0 | 27.77 |
| bin/ | 99.55 | 70.11 | 100 | 99.55 |
| bin/aitf.mjs | 99.55 | 70.11 | 100 | 99.55 |
| core/ | 97.84 | 81.13 | 97.02 | 97.84 |
| core/ai_eval.mjs | 100 | 92.85 | 100 | 100 |
| core/analysis.mjs | 100 | 86.48 | 100 | 100 |
| core/budget.mjs | 100 | 87.17 | 85.71 | 100 |
| core/fsutil.mjs | 100 | 93.75 | 100 | 100 |
| core/hash.mjs | 100 | 85.18 | 100 | 100 |
| core/metrics.mjs | 100 | 93.54 | 100 | 100 |
| core/pipeline.mjs | 99.51 | 76.96 | 94.73 | 99.51 |
| core/registry.mjs | 100 | 84.93 | 100 | 100 |
| core/report.mjs | 100 | 84.61 | 100 | 100 |
| core/reuse.mjs | 100 | 82.53 | 100 | 100 |
| core/review.mjs | 98.87 | 87.25 | 94.44 | 98.87 |
| core/serve.mjs | 94 | 65.26 | 96.96 | 94 |
| core/state.mjs | 95.95 | 86.27 | 100 | 95.95 |
| core/steps.mjs | 100 | 95.34 | 100 | 100 |
| core/token.mjs | 100 | 85.29 | 100 | 100 |

> 门禁初始实测为 76.13% 分支（未达 80% 门槛）；通过新增 `tests/cli_and_eval_matrix.test.mjs` 补齐 CLI 子命令、AI 评测边界与需求分析边界分支后，提升至 **80.29%**，门禁通过。

---

## 四、海天项目试跑明细

### 1. 本地平台全栈真实资产闭环（已落盘 `platform/data/aitf_local.db`）

| 任务 ID | 覆盖内容 | 结果 |
|---|---|---|
| 目录直连 | 只读扫描 `repos/ctrm-backend`、`repos/ctrm-frontend`、`qa/knowledge-haitian`、`qa/caselib`；路径穿越与系统目录拦截返回 400 | 通过 |
| `HT-UT-CFG` | 直读海天 `qa/caselib/tools/lib/config.py` 执行真实 pytest + 稳定性校验 + 行覆盖 + AST 变异，`falsifiable_kills > 0` | ACCEPTED |
| `HT-API-LOCAL-CONTRACT` | 解析 `haitian_swagger_full.json` 154 个操作与多域 `$ref`；本机受控契约校验（不调用远端 `trial-ctrm-api`） | ACCEPTED |
| `HT-UI-PRICING-HEAL` / `HT-UI-CONTRACT-P0` | 审计 4 个真实 Vue 组件 L1–L5 定位器；P1 自愈升级至 L1；P0 触发 `WAIT_HUMAN` 断点，人工恢复且同幂等键重放返回 `idempotent: true` | ACCEPTED |
| AITF 轮次直连 | 只读审计 3 个既有轮次与 `RQ-20261224-002` 全部 44 条用例的前后端符号接地（准确标出 `FakeContractServiceImpl`、`NonExistentVueComponent` 未接地） | 通过 |
| `HT-AI-RAG-CONTRACT-NO` / `HT-AI-AGENT-CTRM` / `HT-AI-SEC-GUARD` | 基于海天合同编号需求的 RAG、Agent 轨迹、OWASP ASI/AST 安全审计 | ACCEPTED |
| 缺陷与治理 | 缺陷核实（海天 `PUT /huanghe/tradeTicket/update` 404）、修复知识库 2 条海天条目、Markdown 报告导出与治理漏斗一致 | 通过 |

**SQLite 落盘统计**：`task 7`、`test_case 7`、`test_script 7`、`gate_record 110`、`exec_record 8`、`defect_candidate 1`、`self_heal_record 1`、`knowledge_item 2`、`audit_log 78`、`local_setting 1`；数据库 376,832 bytes，`blocking_issues: []`。

### 2. AITF CLI 与核心模块对海天真实工程只读复验

- `doctor`：7 项检查全通；`sources_status` 检出 `frontend`/`backend`/`tables` 3 个目录全部可读；20 个片段缺失实现 0；3 个轮次处于 `WAIT_CASE_REVIEW`(1) / `REWORK`(2)；给出 `api.baseUrl` 为空的准确 warning。
- `modules`：`223 modules / 574 apis / 131 tables / 129 with_api`，类级 `@RequestMapping` 与方法级映射路径正确拼接。
- 真实需求文档：《恒创合同编号自动生成逻辑_20261224.md》34 事实 / 5 待确认 / 1 阻塞；《CTRM一期需求说明书_调拨单_20261223.md》83 事实 / 2 待确认 / 0 阻塞；两份均无残余 Markdown 标记与 `C14` 误报。
- 洁净度：试跑期间 `modules` 命令在海天根目录生成 `module-registry.json`，已即时清理；最终对海天目录确认无本轮新增或修改文件。

---

## 五、本轮缺陷修复与防回归补测

| # | 缺陷 | 修复文件 | 防回归测试 |
|---|---|---|---|
| 1 | 需求分析 C14 误报（`detail`/`main`/`email` 含 `ai` 子串）与 Markdown 残缺 | `core/analysis.mjs` | `tests/ai_eval_and_analysis.test.mjs` 海天真实文档防回归 |
| 2 | L0 `U09` 与执行引擎 `oracle` 口径漂移 | `core/review.mjs` | 同上 |
| 3 | 模块注册表扫出 0、路由碎片、构建目录污染 | `core/registry.mjs`、`bin/aitf.mjs` | `tests/framework.test.mjs` 模块注册表 + 海天集成防回归 |
| 4 | 报告重生成覆盖人工缺陷闭环、停机阻塞 oracle 误标 `exploratory` | `core/metrics.mjs`、`core/pipeline.mjs` | `tests/framework.test.mjs` 海天集成防回归 |
| 5 | Windows 含空格路径动态导入失败 | `core/steps.mjs`（`pathToFileURL`） | `tests/framework.test.mjs` 含空格路径 `resolveSteps` |
| 6 | `doctor` 未校验 `baselineIndexFile`/源码目录/`api.baseUrl`；`serve` 比率未格式化、`.serve.json` 残留 | `bin/aitf.mjs`、`core/serve.mjs` | `tests/framework.test.mjs` doctor/serve 防回归 + CLI 矩阵 |
| 7 | 同 ID 任务删除重建后 JSONL 残留旧执行流水 | `platform/app/runner.py`、`platform/app/store.py` | `platform/tests/test_local_single_user.py` |
| 8 | 运行期 UT 工作目录污染 pytest 收集 | `platform/pytest.ini` | `pytest -q platform` 全量 |
| 9 | c8 分支覆盖率门禁未达 80%（初始 76.13%） | 新增 `tests/cli_and_eval_matrix.test.mjs`（不改生产代码） | `npm run coverage` 80.29%、`bash scripts/ci.sh` EXIT=0 |

---

## 六、已知风险清单

1. **Playwright 未安装**：当前 Python 默认环境无 `playwright`，浏览器真机 UI 点击与 DOM 实测不可用；UI 快照模式与 Vue L1–L5 定位器静态审计完整可用（`--check-only` 以 warning 提示）。
2. **本地平台模型默认 `mock`**：`local_setting` 中 `model_provider: "mock"`；如需真实 LLM 生成/裁判评审，需在平台「本地设置」切换至本机 Ollama 或 OpenAI 兼容接口并配置 `base_url` / `api_key`。
3. **海天 `framework.config.json` 的 `api.baseUrl` 为空**：`doctor` 已给出 warning；执行 API 类片段前必须在受控环境补齐基地址与有效 token。
4. **`modules` 命令会写 `module-registry.json` 到被测根**：该命令默认输出路径为 `--root` 下，对只读被测目录会产生文件；本轮已清理，后续对海天复跑请显式传 `--out=<临时目录>`。
5. **`HT-UT-CFG` 工作目录依赖运行时环境变量**：海天 `caselib/tools/lib/config.py` 依赖 `CASELIB_CONFIG` 指向 `caselib.config.json`，仅在任务执行时注入子进程；手工裸跑 `pytest` 需自行传递该变量。
6. **覆盖率余量较窄**：分支覆盖 80.29%，仅高于 80% 门槛 0.29 个百分点；后续新增低分支覆盖代码可能导致门禁失败。
7. **第三方库弃用告警**：`starlette.testclient` 触发 `anyio.abc.BlockingPortal` DeprecationWarning，不影响测试结果。

---

## 七、未验证边界

1. **海天远端真实业务接口与数据库写操作**：严格遵守项目硬规则，未在 AITF 轮次外调用 `trial-ctrm` API 或查询/写入 `haitian-ctrm` MySQL；海天 3 个既有轮次仅做只读审计，未修改状态或代签放行。
2. **真实浏览器端 UI 端到端执行**：受限于未安装 Playwright 且未启动远端 `trial-ctrm` 前端页面，UI 验证覆盖真实 Vue 组件 L1–L5 定位审计、快照模拟定位自愈与 P0 人工断点恢复，未执行 Chrome/Playwright 真机页面点击。
3. **真实外部大模型联调**：本次在 `mock` + `rules` 模式下验证零外部服务闭环；外部大模型真实推理质量、延迟与 Judge 跨模型标定未针对具体模型服务实测。
4. **多人并发与外部数据库**：当前为单人本地 SQLite 模式，未测试多用户并发写锁竞争或 PostgreSQL/MySQL 外部存储适配。
5. **`adapters/http.mjs` 与 `serve.mjs` 部分异常分支**：`adapters/http.mjs` 行覆盖 27.77%（分支 100%）、`core/serve.mjs` 分支 65.26%，主要剩余为审核页低概率异常分支与未启用 HTTP 适配器，未逐一构造真实故障注入。

---

## 八、复现命令

```bash
# Node 全量 + 覆盖率 + 契约门禁（等价于本地 CI）
bash scripts/ci.sh

# 两轮受控演练
bash tests/walkthrough.sh

# 单人本地平台全量测试与体检
PYTHONPATH=platform <python> -m pytest -q platform
<python> platform/start_local.py --check-only

# 海天真实工程只读体检（modules 输出请重定向到临时目录）
node bin/aitf.mjs doctor --root=<海天>/qa/knowledge-haitian
node bin/aitf.mjs modules --root=<海天>/qa/knowledge-haitian --out=<临时目录>/module-registry.json
```
