# AITF — 通用 AI 测试任务流工具

> 人拍板，AI 干活。五岗位受控任务流（契约 v2）：需求分析 → 用例设计 → 受控执行 → 报告归档，
> AI 推进全部干活节点，**人只在两处裁决**——测试范围（cases）与报告归档（report）。
> 零第三方依赖（Node.js 22+），不绑定任何被测系统；工具不保存测试对象文档，只记只读指纹。
> 设计依据见 [docs/FOUNDATIONS.md](docs/FOUNDATIONS.md) 与 [docs/AI-TESTING-KNOWLEDGE-BASE.md](docs/AI-TESTING-KNOWLEDGE-BASE.md)（ISO/IEC/IEEE 29119、IEEE 1028、ISTQB CT-AI v2.0 / CT-GenAI v1.1、ISO/IEC TS 42119 系列、OWASP ASI/AST 2026）。

## 〇、单人本地开箱即用与交付部署

本仓库包含两套互补的**单人本地工具**，均零外部服务依赖（无需 PostgreSQL / 云端账号 / 前端构建）：

1. **AI 自主测试平台（单人本地版，`platform/`）——日常单机工作台与确定性评测/执行引擎**：
   - **Windows 一键启动**：直接双击根目录 [start_local.bat](start_local.bat)（或执行 `python platform/start_local.py`），默认仅监听 `http://127.0.0.1:8765/` 并自动打开浏览器；
   - 内置本地 SQLite 数据库（`platform/data/aitf_local.db`，WAL 模式）、热切换 `mock` / 本机 `ollama` / `openai_compatible` 模型、只读直连本机项目目录做 AST 静态分析 + 真实 Pytest/AST 变异 + L1–L5 定位审计 + AI/Agent/RAG/OWASP 确定性评测。详见 [platform/README.md](platform/README.md)。
2. **AITF 受控测试任务流（`core/ + adapters/ + bin/ + hooks/`）——零 npm 依赖的 Node ≥ 20 CLI 与人审闸门**：
   - **包内即产品**：依赖只有一个：**Node.js ≥ 20**。整目录拷贝/压缩即为交付包，不含运行产物（demo-run/coverage 除外）。
   - **接手者的 AI 会话读 [AGENTS.md](AGENTS.md)** 即可正确操作：铁律（AI 不代签、--attest 凭据、不绕 guard）、生命周期、命令速查、常见拦截处理全在里面。
   - **本机环境体检**：`node bin/aitf.mjs doctor --root=<项目根>`（只读检查 Node/Python、片段库断链、待人工轮次与 `platform/` 状态）。
   - **人工最短路径**：`node bin/aitf.mjs serve --root=<被测项目根> --port=54431` → 浏览器打开首页 → 建轮/评审/执行/归档全部页面操作。
   - **AI 系统离线评测 CLI**：`node bin/aitf.mjs eval --kind=agent|rag|metamorphic|judge|security|oracle --input=<json>`（零第三方依赖）。
3. **包完整性自检**：`node bin/aitf.mjs doctor`、`node --test`（全绿）、`bash tests/walkthrough.sh`（应 EXIT=0）、`PYTHONPATH=platform python -m pytest -q platform`（平台端全绿）。

## 一、两道人工闸门（v2 契约，不可绕过）

| 闸门 | 含义 | 外部状态迁移 | 未放行后果 |
|---|---|---|---|
| `cases` | 范围裁决：人看用例范围页 | `WAIT_CASE_REVIEW → READY` | 不能执行（守卫退出码 3） |
| `report` | 归档裁决：人看中文报告页 | `WAIT_REPORT_REVIEW → ARCHIVED` | 不能归档、不能登记复用基线 |

- **工作台 = 唯一操作面（触发 + 评审 + 推进 + 历史全在页面）**：`node bin/aitf.mjs serve` 后浏览器打开首页——
  ①**新建测试轮次**表单（功能名/标题/需求/源文件）→ 一键建轮并推进到人审停点；②**多知识库切换**：
  `serve --root=A --root=B` 或页面「添加知识库」注册多个项目根，`?root=<名>` 切换，注册持久化 `.aitf-roots.json`；
  ③轮次总览分「进行中 / 历史测试任务（已闭环）」两区，归档轮次页可看**报告全文 + 流转历史全留痕**；
  ④轮次页**操作台**按阶段给出按钮：重新机检（L0）、登记 L1 结论、▶ 受控执行（后台跑，页面 4 秒轮询自动跟进）、
  ↻ 中断续跑（resume）、**▶ 重新执行（归档轮次以同参数新建重跑轮次，原轮次留痕不动）**、登记复用基线、
  「呼叫 AI」派单（写 ai-queue.json，由 AI 会话消费，只做专业产物不碰裁决）。
  动作全部走 POST + 浏览器同源点击 + 一次性票据（票据绑定知识库，跨库重放 409），
  由本机服务调 `bin/aitf.mjs` 子进程执行（与终端同一套受控逻辑，零旁路；审批裁决不在此列）。
- **审批双通道**：①**工作台/审核页（推荐日常使用）**——裁决在轮次页完成：决策依据（用例全文/报告全文/
  证据明细）+ 评审意见大输入框 + 两阶段采纳（提交 → 回显原文「待采纳」→ 确认采纳才执行）；
  ②**对话评审（免起服务）**——AI 在对话里呈交用例/报告全文，用户明确回复后，AI 执行
  `node bin/aitf.mjs approve --root=<root> --id=<id> --stage=cases --attest="<用户原话>"`
  登记裁决（`via=chat`，用户原话与产物指纹一起留痕）。终端 `approve/reject` 不带 `--attest` 一律拒绝：
  没有用户原话 = 用户未裁决 = AI 不得放行。
- **无需署名**：审批不填姓名，审计统一记 `local-user`；`AI/agent/auto/bot` 等保留署名在核心层仍拒绝。
- **评审意见先采纳、后执行**（审核页通道）：提交意见 → 页面回显原文「待采纳」（裁决不落地）→
  点「确认采纳」→ 裁决才执行并随产物指纹留痕；意见原文进 state.json 与轮次页，不进 URL/审计日志。
  对话通道天然即此语义：用户回复就是意见，AI 引用原话登记后才推进。
- 防重放：审核页每次渲染签发一次性点击票据（单次消费）；审批 POST-only（GET→405）。
- 防篡改：签名钉扎产物指纹，用例闸门同时钉扎片段库（steps/index.json + 全部实现）。
  放行后改任何被钉扎文件 → `EXEC_TOKEN_ARTIFACT_DRIFT`，执行被守卫拒绝。
- **REWORK（退回重审）**：审核页「退回重做」写明原因后轮次进入 `REWORK`，未消费执行令牌作废、
  旧自检记录删除——修订产物后**必须重做 L0/L1 自检**再回审核页确认，旧结论不得复用。
- 无 `--force` 绕过开关。崩溃恢复：EXECUTING 中断后用 `resume` 重签令牌并幂等重放。
- 契约版本：`contractVersion=2` 为本主线（analysis 折叠进 N1 内部）；`=1` 保留三闸门兼容态
  `WAIT_ANALYSIS_REVIEW`，仅服务旧轮次。契约文件 `core/stage_contract.json` 有机检测试钉死
  （改契约字段，测试必红）。

## 二、给人看之前先过三道自检（L0/L1/L2）

1. **L0 确定性机检**：用例 20 项 / 报告 18 项检查单（IEEE 1028 / NASA IT1·IT2），零幻觉判据；
   零可执行步骤判 `INCOMPLETE`，不判 PASS。
2. **L1 独立评审**：干净会话按 `review-packet.json` 逐项 yes/no，发现必须带五要素
   （位置/依据/严重度/修订形状/结论）且与检查项一一映射；「必须改」未清零不生成人审页。
3. **L2 人审**：即第一节的两处裁决。

## 三、不重复造轮子的机制

1. **模块注册表**（`modules`）：从前端路由、后端接口、数据表三源抽取 `module_id`，用例与脚本共用同一把 ID。
2. **关键词/片段库**（`step add`）：ISO 29119-5 三层（用例层 → 片段层 → 实现层）。
   同 `module_id + action` 重复登记报 `STEP_DUPLICATE`；用例引用未登记片段报 `STEP_MISSING`/`STEP_TAMPERED` 即停机。
3. **功能级复用引擎**（`baseline-index.json`）：以功能真源（前端/后端/数据表）计算功能指纹
   （**相对真源路径 + 内容哈希**，跨检出根目录一致）。指纹一致 → `REUSE` 零新造；
   变化 → `INCREMENTAL` 只做增量；新功能 → `NEW`。
4. **预算与停滞检测**：按工作量活算预算（软/硬墙），停滞/重复错误即 `BLOCKED`+归属+下一步动作，不悬停、不遮蔽。

## 四、快速上手（v2 主线）

```bash
CLI="node ai-test-framework/bin/aitf.mjs"

# 1) 装配：初始化配置 → 从三源生成模块注册表 → 登记可复用片段
$CLI init --root=./my-project --id=RQ-001 --title="创建一口价采购合同"
#    编辑 ./my-project/framework.config.json：sources.{frontend,backend,tables}.dir、
#    api.baseUrl/tokenHeader/tokenFile、baselineIndexFile、stopWords（领域停用词外置处）
$CLI modules --root=./my-project --project=./my-project
$CLI step add --root=./my-project --step=M-FP-CREATE/create --module=M-FP-CREATE \
  --action=create --layer=api --impl=steps/create-fixed-price-contract.mjs --param=code

# 2) 说测什么：start 建轮次并自动推进到人审停点（N1 分析 + N2 用例 + L0 机检一次完成）
$CLI start --root=./my-project --id=RQ-001 --feature="创建一口价采购合同" \
  --text="P0 创建一口价采购合同" \
  --source=./my-project/frontend/routes.js --source=./my-project/backend/FixedPriceController.java

# 3) 设计岗补齐技术字段（用例置 executable、绑定片段与参数）
#    需要看清被测系统真实菜单/字段/接口/库内真源时，走受控只读采集（不要写临时探测脚本）：
$CLI probe --root=./my-project --id=RQ-001 --action=list
$CLI probe --root=./my-project --id=RQ-001 --action=http-get --arg path=/system/menu/list
#    用例必须来自权威文档时用导入（禁止 AI 自造用例）：
$CLI import-cases --root=./my-project --id=RQ-001 --kb=./my-project --bind=./bindings.json

# 4) L1 独立评审：先产出评审包，再由独立干净会话按检查单逐项 yes/no 登记结论
$CLI review --root=./my-project --id=RQ-001 --kind=cases
$CLI review --root=./my-project --id=RQ-001 --kind=cases --l1=./l1-cases.json

# 5) 范围裁决：启动审核服务，人在浏览器打开 http://127.0.0.1:<port>/campaign/RQ-001 点击「确认放行」
$CLI serve --root=./my-project

# 6) 受控执行 + 报告草稿 + 报告 L0（执行器给 PASS 用例补证据：测试单号 + PNG + SHA256）
$CLI next --root=./my-project --id=RQ-001

# 7) 报告独立评审 → 归档裁决（审核页点击 report）→ 归档并登记复用基线
$CLI review --root=./my-project --id=RQ-001 --kind=report --l1=./l1-report.json
$CLI serve --root=./my-project      # 审核页点击「确认归档」
$CLI archive --root=./my-project --id=RQ-001

# 8) 下一轮同功能回归：指纹一致自动判 REUSE，用例/脚本/片段零新造
$CLI start --root=./my-project --id=RQ-002 --feature="创建一口价采购合同" --text="P0 ..."（同源）

# 其他命令：status / guard / budget / contract / resume（EXECUTING 中断恢复）/ step list / probe（受控只读采集）
```

完整可执行演练（临时目录、NEW→REUSE 两轮、全部签名走审核页）：

```bash
bash tests/walkthrough.sh
```

## 五、目录与职责

| 目录/文件 | 职责 | 归属 |
|---|---|---|
| `bin/aitf.mjs` | 单一 CLI 入口（start/next 为主线的自动推进） | 框架 |
| `core/state.mjs` | 状态机、两道人审闸门、REWORK、防篡改 | 框架 |
| `core/serve.mjs` | 本地审核服务（签名唯一入口、票据、审计） | 框架 |
| `core/token.mjs` | 一次性执行令牌（重算校验、原子消费） | 框架 |
| `core/review.mjs` | L0/L1 自检（含 U22 事实/歧义裁决、U23 弱预言机与防假绿、R19 漏斗核对）、评审包、检查单 | 框架 |
| `core/analysis.mjs` | 事实(`F-XXX`)/待确认(`O-XXX`)分离、隐性四维、14 维覆盖地图、弱预言机检查 | 框架 |
| `core/ai_eval.mjs` | Agent 三层轨迹、RAG Triad、蜕变、Cohen's kappa/偏差治理、OWASP ASI/AST | 框架 |
| `core/reuse.mjs` | 功能指纹、复用决策、基线登记 | 框架 |
| `core/registry.mjs` / `core/steps.mjs` | 三源注册表 / 片段库 | 框架 |
| `core/pipeline.mjs` | 流水线编排（intake/analyze/design/execute/report/archive/resume） | 框架 |
| `core/budget.mjs` | 动态预算与停滞停机 | 框架 |
| `core/hash.mjs` / `core/fsutil.mjs` | 统一哈希真源 / 原子写、路径白名单、带上下文的 JSON 读取 | 框架 |
| `adapters/*` | HTTP / 受控命令执行器（不经 shell）/ 项目适配 | 框架+适配 |
| `examples/demo-project/` | 可移植性验证示例 | 示例 |
| `tests/` | 单测 + 端到端演练（27 项） | 验证 |

## 六、验证

```bash
# 在框架根目录（ai-test-framework/）下执行
node --test
bash tests/walkthrough.sh
```

覆盖：两道闸门拦截与篡改检测、REWORK 退回→重审→归档闭环、复用判定（NEW/REUSE/INCREMENTAL）、
片段防重复与缺失停机、契约一致性机检、路径穿越/非法编码/命令注入拒绝、steps 钉扎与令牌漂移、
原子写与崩溃恢复、跨根目录指纹一致性。
注意：不要用 `node --test tests`（Windows 下 Node 22 对显式目录参数会按模块解析而报错）。

## 七、可移植性与诚实边界

- 指纹 = 相对真源路径 + 内容哈希：同一项目拷到任何根目录，复用判定不变。
- 领域停用词一律走 `framework.config.json` 的 `stopWords` 外置，工具源码零领域词硬编码。
- 工具不保存测试对象文档：外部真源只读并记指纹，不复制、不落库。
- 已知边界（如实声明）：L1「独立会话」目前是纪律约束而非机制隔离；AI 拥有完整终端权限时
  刻意伪造浏览器头仍可代签（密码学级隔离依赖平台沙箱）；并发写无文件锁；resume 幂等重放
  可能重复外部副作用；命令白名单宁可错拒。

## 八、与现有 CTRM 测试体系的关系

本框架不替换 `qa/caselib`，`adapters/ctrm.mjs` 复用其执行器与资产（argv 数组调用 + 枚举白名单，
不经 shell 拼接）。本框架补的是领域无关的两道评审闸门、三层自检、功能级复用决策，以及可被
别人复制去搭自己工具的可移植骨架。
