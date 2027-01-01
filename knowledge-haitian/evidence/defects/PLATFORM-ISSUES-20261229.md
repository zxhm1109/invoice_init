# 测试平台不足与迭代方案清单（2026-12-29 按模块 UI 专项）

> 记录本专项执行过程中发现的平台不足。每条含：现象、影响、根因、建议方案、优先级、状态。
> 迭代原则：一次只改一个执行层变量并用定向轮验证（RQ-20261229-001 的 UI 等待削减回归教训）。

## P1 建议下个迭代修复

### 1. 绑定缺口导致整模块 UI 从未执行（本次已临时修复）
- 现象：`bindings-haitian-full.json` 缺 114 条非 CT 模块 UI 绑定（BL/CU/DH/FP/IN/MD/RG/ST/SY/WL + GEN-UI），这些用例在历轮全程 UNBOUND，从未真实执行。
- 根因：绑定文件为人工/脚本合并产物（GENERATED-BINDINGS + formal 绑定），无「未绑定即告警入库」机制。
- 方案：`import-cases` 遇到未绑定用例时自动补通用绑定（HT-UI/suite+result / HT-API/generated / HT-UT/case）并写 `bindings-auto.json` 留痕，而不是标 UNBOUND；或至少输出 `--report-unbound` 强提示阻断下一轮。
- 状态：✅ 本次已补齐 119 条绑定（`.tmp_out/add_ui_bindings.mjs`），根因机制待迭代。

### 2. UI 证据 JSON 体积失控，推高 token 消耗
- 现象：`UI-*.json` / `*-steps.json` 保存全量 requests（单用例数百条），单文件数百 KB；AI 复盘与报告生成读取耗 token。
- 已做：`ui_result.mjs` 证据 requests 裁剪至末尾 60 条、netErrors 30 条。
- 方案：steps.json 同口径裁剪；报告 base64 截图改为按需引用本地路径 + 打包时内嵌（报告 9.9MB→<3MB）；提供 `aitf evidence --case=X --brief` 摘要读取命令。
- 优先级：P1。

### 3. UI 历史报告目录无清理策略
- 现象：`qa/caselib/reports/ui/` 已堆积 70 个套件目录（每目录含数十张 PNG）。
- 方案：增加保留策略（最近 N 轮 + 归档轮次），`aitf.mjs gc --keep=10`。
- 优先级：P2。

### 4. UI 套件「首轮用例承担整个套件耗时」的证据归属
- 现象：HT-UI/suite 在第一条 UI 用例内运行整个浏览器批次，外层证据 `steps` 与截图墙归属集中在首条用例；计时已用 `uiSuiteMeasured` 修正，但证据归属未拆分。
- 方案：套件执行器把逐用例真实耗时写 `manifest.duration_ms`；pipeline 直接采用（已实现 vars.uiDurationMs，可改为读 manifest 字段更稳）；证据 steps 按套件内实际执行者归属。
- 状态：计时✅，证据归属待迭代。优先级 P2。

### 5. 固定 sleep 的时序脆弱性
- 现象：`selectFirst` 300ms / 商品异步回填 400ms 等固定等待对下拉异步加载敏感；RQ-20261229-001 削减至 220/300 引发 38 条「请选择贸易方式」回归。
- 方案：统一改为事件等待（`.el-select-dropdown:visible .el-select-dropdown__item` 可见 / `stockHouse/getById` 响应到达），保留超时兜底；改动须走定向轮（TC-CT-008/007/020）验证。
- 优先级：P1（稳定性）。

### 6. HT_UI_ONLY_MODULE 仅支持单模块
- 现象：UI 套件过滤为 `^TC-<M>-` 单模块正则，多模块组合需多轮。
- 已做：支持 `GENUI`。方案：`HT_UI_ONLY_MODULES=BL,CU` 逗号多模块；import `--module` 已支持逗号列表。
- 优先级：P2。

## P2 观察项

### 7. 通用执行器与专属执行器判定口径不一致
- 现象：CT 用 `contract_ui.mjs`（表单级真执行+落库核对），其余模块用 `kb_all_cases.mjs`（导航+步骤尝试+断言确证，控件缺失转 BLOCKED）。同一「新增」类用例在两口径下 PASS 语义不同。
- 方案：给通用执行器增加「弹窗表单探测 + 保存动作 + 落库核对」通用能力（复用 contract_ui 的 saveDraft/goodsControls 思路），逐步向表单级收敛；先从 DH 提货单、ST 库存两大高频模块试点。
- 优先级：P2。

### 8. 非法报文负向探测对写接口拦截语义偏严/偏松需分端处理
- 已修：DELETE 幂等放行；save 类空报文静默接受仍记 FAIL（宽松校验发现）。
- 方案：按后端 Controller 注解（@PostMapping save/update vs @DeleteMapping）自动区分判定策略，写入判据元数据。

### 9. 预算与停滞检测对慢模块轮次的影响待观察
- 现象：MD 模块含 1587 条生成用例，单轮执行长；`hard_wall_seconds=4200` 若触发会系统性 BLOCKED。
- 方案：模块轮次预算按导入规模自动放大（base × cases 系数已有，需验证 MD 轮实际值）；必要时 GEN-UTB 按 Controller 分批。

### 10. 模块轮次的需求映射（featureId）人工对齐
- 现象：`start` 生成 requirements 的 featureId 与导入 `--feature-id` 不一致，需脚本改写（历轮惯例）。
- 方案：`start` 接受 `--feature-id` 直接写入 requirements，消灭对齐脚本。

## 本轮新增能力（背景记录）
- 绑定补齐：119 条（114 模块 UI + 5 GEN-UI）。
- GEN-UI 纳入套件：`loadKbCaseYaml` 支持 `cases/generated` 回退；`ALL_UI_IDS` 纳入 GEN-UI-*；`HT_UI_ONLY_MODULE=GENUI`。
- 按模块驱动器：`.tmp_out/run_module_ui_rounds.mjs`（start→import→L0/L1→approve→执行→摘要 JSON）。

## 2026-12-29 按模块 UI 专项新增问题（P1/P2）

### 11. 复合中断无优雅恢复路径（本次连续三批轮次作废）
- 现象：轮次中断后进入「令牌已消费（EXEC_TOKEN_CONSUMED）+ 闸门签名失效」复合态：`next` NOOP、`resume` 被签名校验拒绝、重 approve 报阶段不符，只能废弃重建（101-111/201-211 两批 22 个轮次作废）。
- 方案：`resume` 支持「令牌已消费+签名失效」复合态——按当前 1-plan/cases 内容重算签名并留痕后重签令牌；或提供 `aitf abandon --id` 优雅废弃并归档原因。
- 优先级：P1。

### 12. Windows 下 execSync 环境变量前缀语法不可用
- 现象：驱动器用 `VAR=x node ...` 前缀传 AITF_ROUND 在 Windows cmd.exe 报「不是内部或外部命令」，导致一整批轮次未带轮次号执行。
- 方案：一律用 `execSync(cmd, { env: {...process.env, ...} })`；驱动器已修。文档记录。
- 优先级：P2（已规避）。

### 13. 通用执行器 BLOCKED 率过高，且前置校验依赖合成数据
- 现象：11 模块 UI 231 条 BLOCKED（控件不同步 131 / 断言未确证 58 / 前置缺失 38 / 菜单不可达 5）；前置校验要求「多晶硅」「海天物理仓」等知识库合成数据，库中为 0。
- 方案：见 `MODULE-UI-GAP-20261229.md` 三节（真源映射 / 语义容错控件定位 / 表单级执行器推广 + 用例步骤校准）。
- 优先级：P1（下个迭代主线）。

### 14. GEN-UT 规则用例独立轮次批量 FAIL
- 现象：GEN 模块轮（RQ-20261229-411）中 44/49 条规则 UT FAIL（如 BuCodeEnum.WT、tradeModeBuCode.required），而合同模块轮次中同类规则用例 PASS——疑似依赖同轮上下文或执行顺序。
- 方案：规则 UT 执行器自包含化（每条规则自带真源 DB/API 取证，不依赖前置用例变量）；先抽样 3 条定位根因。
- 优先级：P1。

### 15. featureId 派生规则与需求映射需人工对齐（补充 #10）
- 实测：`import-cases --feature-id=FEAT-KB-BL` 会给用例 featureId 追加 `-<module>` 后缀（实际 `FEAT-KB-BL-BL`），requirements 必须对齐该后缀，否则 U05 必拦。
- 方案：import 时把「最终 featureId 列表」写回 requirements 或输出提示，消灭脚本对齐。

## 迭代修复结果（2026-12-29，定向验证轮 RQ-20261229-601~604）

| 问题 | 状态 | 代码落点 | 定向实证 |
|---|---|---|---|
| #1 未绑定告警/阻断 | ✅ | `core/kbcases.mjs` 返回 `unboundAlert`；`bin/aitf.mjs import-cases --fail-on-unbound` | 601/602/603/604 `unbound=0`；未绑定单列 `1-plan/未绑定实现的知识库用例.json` |
| #2 证据瘦身 | ✅ | `qa/caselib/tools/ui/lib/suite.mjs` 写盘层 `slimEvidence`（requests/reqs≤60、netErrors/logs≤30、长文本≤1500）；`bin/aitf.mjs evidence --brief` | 已用 `evidence --brief` 摘要读取 505 证据，不再拉数百 KB 原文 |
| #5 固定 sleep 事件等待 | ❌ 已回退 | `contract_ui.mjs` 曾以 `opt.waitFor(300)` 替代 `ui.sleep(300)` | **603 反证**：TC-CT-008 三步骤全部「请选择贸易方式」回归；回退后 **604 TC-CT-008 PASS**。结论：300ms 等待不可削减、不可简单替换为 visible 事件等待，需另立方案（如显式等待 tradeMode 字段值回读） |
| #6 多模块 UI 过滤 | ✅ | `ui_suite.mjs` 支持 `HT_UI_ONLY_MODULES=DH,ST` 并跳过主流程 4 条 | 601 日志 `[registry-intersect] UI 执行集 111 -> 2`，仅执行导入的 DH/ST 用例 |
| #10/#15 featureId 自动对齐 | ✅ | `start --feature-id` 透传 `intake`；`importKbCases` 自动将最终 featureId 写回 `requirements.json` 并留痕 `featureIdAlign` | 601 从 `FEAT-KB-TEST` 自动对齐为 `FEAT-KB-TEST-DH`，L0 U05 全绿（无需人工改写脚本） |
| #11 复合中断恢复 | ✅ | `core/pipeline.mjs resume --resign-cases --reason` 仅对 cases 闸门产物变更重算签名并留痕；新增 `aitf.mjs abandon --reason` 优雅废弃 | 沙箱轮 `RQ-VERIFY-001` 复现「令牌已消费+产物变更」：无选项报签名失效、带 `--resign-cases` 通过守卫并留痕 `resume:resign-cases`；`abandon` 标记 `abandoned=true` 并清除令牌 |
| #13 通用执行器真源等价前置 | ✅（部分） | `kb_all_cases.mjs REAL_DATA_EQUIVALENTS` + `clickButton` 语义容错（`.el-button`/`el-link`、跳过禁用） | 602 `TC-DH-006` 合成商品「多晶硅」0 条 → 真源等价替换 `id=282 张家港,喜盈盈,45%,片65kg`，不再因合成前置 BLOCKED；结构性前置（在库库存 0 行）仍如实 BLOCKED |
| #14 规则 UT 自包含化 | ✅ | `generated_ut.mjs` 支持 `#a.b.c` 嵌套 JSON 锚点、字段标识符严格匹配、文档/裁决出处解析与 `RULE_SOURCE_DOC_ONLY` BLOCKED 分类 | 602 `GEN-UT-003/006` PASS（真实 `EV-HAITIAN-INV-20261214.json` 锚点确证）、`GEN-UT-009` BLOCKED（doc-only，非产品 FAIL）；原 411 轮 44 条误报产品 FAIL 消除 |
| #16 UI 套件注册表交集 | ✅（上轮） | `ui_suite.mjs` 与 `1-plan/cases` 求交集 | 601/602 日志留痕 |

**遗留**：#3 历史 UI 报告目录 GC、#4 证据归属逐用例拆分、#7 通用执行器表单级收敛（仍为 602 `TC-DH-006` 业务断言未确证 BLOCKED 的主因）、#9 预算验证、#12 Windows env 已规避、#5 事件等待需另立方案。

## 追加修复（2026-12-29 19:47，RQ-20261229-701~704）

| 问题 | 状态 | 代码落点 | 实证 |
|---|---|---|---|
| #16 注册表交集失效（补充） | ✅ | `core/pipeline.mjs execute()` 注入 `process.env.AITF_ROUND=id`（`finally` 恢复），修复此前仅靠调用方手工设环境变量导致交集代码空转 | 701/702 曾空跑全量 470 条 UI 卡死；704 日志 `[registry-intersect] UI 执行集 470 -> 24`，定向 24 条 7m36s 完成 |
| #17 「期现」业务口径误映射到 FTRM | ✅ | `kb_cases.mjs MODULE_NAV.FP`、`kb_all_cases.mjs pickNavs`、`fp_ui.mjs` 重写为「合同定价」；`cases/formal/TC-FP-*.yaml` routes 由 `/ftrm/*` 纠正为 `/contract/{sale,purchase}/{reverse,pricing}`；`evidence/FP-UI-UNREACHABLE-20261229.md` 加纠正声明 | 502/503/504/505/701 的「期现 UI 不可达」结论仅适用于已移除的 FTRM 域；704 按合同定价 24 条 UI 全部真实导航成功（无 UI-02 不可达），7 条 PASS；另实证 `sys_role_menu` 中 N00002-1-04/N00002-2-04「定价单」无任何角色授权，实际操作入口为已授权的 N00002-1-05/N00002-2-05「点转反申请单」 |

## 追加修复（2026-12-30 12:40，RQ-20261230-ZJ-004）

| 问题 | 状态 | 代码落点 | 实证 |
|---|---|---|---|
| #18 UI 用例串行执行慢 | ✅ | `qa/caselib/tools/ui/run.mjs --parallel=N`（默认读 `AITF_UI_PARALLEL`，`run_round.mjs` 默认 3）：按模块分片派生 N 个独立 worker 进程（各自浏览器+DB 连接+独立输出目录），同模块写类用例固定同 worker 串行（避免共享表快照对比/最新单号提取被并发写污染）；读类用例（结构化步骤全部无按钮=纯查询观测）可跨 worker 并行；父进程合并 evidence/ui/审计文件并按主定义顺序重建 manifest；`--resume` 断点续跑兼容（父目录已落盘证据预置到 worker 目录） | 小样本 `par-test-1`：2 worker 并发启动（started_at 同秒）、4 条证据+截图合并完整；`--resume` 复跑 `沿用 4/4 待执行 0`；ZJ-004 资金模块 3 worker 端到端 ARCHIVED（wall 1145s vs 串行 1286s——资金为单模块写密集场景收益有限；多模块全量轮次预期接近 worker 数倍加速） |

## 追加修复（2026-12-30 19:10，RQ-20261230-SMOKE-006）

| 问题 | 状态 | 代码落点 | 实证 |
|---|---|---|---|
| #19 库存模块菜单真源错误（/warehouse/allot 不存在于 sys_menu） | ✅ | `kb_cases.mjs MODULE_NAV.ST`：改 查询/入库/盘点/库存变更（DB 实测）；`kb_form_actions.mjs STEP_MENU` 扩至 30+ 真实路由（库存/提货/物流/发票/设置/系统/用户管理） | SMOKE-006：17 条原 BLOCKED 全部完成菜单导航，页面级交互（新增/发票匹配/合同创建/查看明细）真实发生 |
| #20 客户域路由真源错误（/setting/client_manage/* 不存在） | ✅ | `MODULE_NAV.CU` 改 /setting/customer、/setting/group、/setting/whitelist（前端 setting.js 实测） | 路由与前端 router 对齐 |
| #21 非合同/资金模块用例缺 ui 真源（评审 P0-1 backlog） | 进行中 | `tools/rewrite_smoke_steps.mjs`：冒烟 17 条中 14 条 ui:{route,buttons,fields} 按控件真源重写（备份 SMOKE2-20261230）；SY-002 观测步骤修正后 PASS | TC-SY-002 PASS；其余收敛为表单级缺口（创建表单需专用执行器） |
| #22 库存变更单功能未在运行前端实现 | ✅如实 | repo 无 change_scene/「库存变更」源码；warrant 页实为仓单注册/注销（DB 菜单名与前端功能不符） | TC-ST-012/019 点击「新增」后无变更表单控件，诚实 FORM_FIELD_UNRESOLVED——需开发提测 |

## 追加落地（2026-12-31 13:45，盲测实证后）

| 问题 | 状态 | 代码落点 | 实证 |
|---|---|---|---|
| #23 R05 无跨用例截图唯一性机检（BUG-141） | ✅ | `ai-test-framework/core/review.mjs` 新增 **R20**（REPORT_CHECKLIST + 实现）：同轮次内两条以上 PASS 证据 `screenshot_sha256` 相同即 blocking | FULL-004 复检 blocking=[R20]（正确拦截三条截图复用的合同 PASS）；SMOKE-006 通过 |
| #24 失败根因靠人工逐条排查（诊断员管线缺失） | ✅ | `tools/diagnosis_pipeline.mjs`：prepare（失败用例→诊断数据包+待诊断清单）/ apply（诊断 JSON→按分类路由动作队列，PRODUCT/FEATURE_MISSING 自动生成缺陷草稿不自动入台账）/ status；纪律硬编码：不自动改 cases/formal、裁决唯一来源=脚本执行链 | SMOKE-006 17 条端到端跑通：executor-todo 11 / update-truth 5 / defect-draft 1（TC-IN-002「请求的接口不存在」疑 manualMatchAsync 缺失，待人审登记） |
