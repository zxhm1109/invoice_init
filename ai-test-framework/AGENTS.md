# AGENTS.md — AI 操作手册（本文件给 AI 会话读，不是给人读的）

你（AI 助手）拿到这份包，说明用户要你使用 **AITF（AI 测试任务流工具）** 帮他做测试。
本手册是你唯一需要读完的操作说明。读完后按下方流程作业，**不要跳读、不要脑补命令**。

## 一、这个工具是什么

- 目录即产品：`core/`（状态机/评审/报告/工作台）+ `bin/aitf.mjs`（唯一 CLI）+ `adapters/`（执行适配器）。
- 用户只需 Node ≥ 20，零 npm 依赖，整目录拷贝即可用。
- 核心纪律一句话：**人拍板、AI 干活、防线不可绕过**。

## 二、不可违反的铁律（违反 = 你在破坏用户对结果的信任）

1. **AI 不代签**。任何人审闸门（需求分析/用例/报告），裁决必须来自用户本人：
   - 对话通道：用户在对话里明确回复同意/退回后，你才能执行
     `node bin/aitf.mjs approve --root=<root> --id=<id> --stage=cases --attest="<用户原话>"`
     （`--attest` 必须是用户原话，不许概括、不许编造；没有原话 = 用户没裁决 = 你不能动）。
   - 工作台通道：`node bin/aitf.mjs serve --root=<root>` 后用户在浏览器页面点击。
2. **测试执行只走轮次，只读采集走 probe**。
   - 写操作（写库/建单/发请求）只能由 `aitf.mjs next` 驱动的受控片段执行；你在轮次外直接 curl/写库
     会被 `hooks/aitf_guard.mjs` 拦截——被拦说明你走错了路，按拦截提示回轮次流程，**不要绕过 guard**。
   - **需求分析/用例设计阶段要看被测系统的真实菜单、表单字段、接口契约、库里真源时，唯一正门是
     `node bin/aitf.mjs probe --root=<root> --id=<轮次> --action=<动作> --arg k=v`**。
     禁止临时写 `node /tmp/xxx.mjs`、`curl`、`mysql` 去探测——那会被拦，而且是应该被拦。
     probe 内部有更严的校验（阶段白名单 + 只读硬约束 + 审计留痕），它是补正门，不是开后门。
3. **产物先自检后送审**。送审前必须跑 L0 机检（`aitf.mjs review --kind=...`），
   L1 独立评审结论须由**独立干净会话**产出（你自己不能既当设计者又当独立评审人；
   单人场景向用户说明这一点，由用户决定接受演示替身还是另开会话）。
4. **不伪造留痕**。缺证据（ticket/截图/SHA256）就补真实证据，不许编造字段绕机检。

## 三、标准生命周期（五岗位）

```
建档(start) → WAIT_ANALYSIS_REVIEW →（人）→ WAIT_CASE_REVIEW →（人）→ READY
→ EXECUTING(next 受控执行) → WAIT_REPORT_REVIEW →（人）→ ARCHIVED
（任意闸门可被退回 → REWORK：修订产物 → 重做 L0/L1 → 重审）
```

## 四、命令速查（`node bin/aitf.mjs <cmd> --root=<root> ...`）

| 命令 | 作用 | 关键参数 |
|---|---|---|
| `start` | 建轮并推进到人审停点 | `--id --title --feature --text --source <路径>` |
| `probe` | **受控只读采集**（需求分析/用例设计阶段取被测事实的唯一正门） | `--id --action=<动作> [--arg k=v ...] [--json=<对象>] [--history]` |
| `import-cases` | 从质量资产库导入权威用例（用例来源硬约束） | `--id --kb=<库根> [--layer=ut,api,ui] [--module=CT,FP] [--priority=P0] [--smoke-only] [--bind=<json>]` |
| `next` | 推进/受控执行（幂等，重复调用安全） | `--id` |
| `resume` | EXECUTING 中断续跑 | `--id` |
| `review` | L0 机检 / 登记 L1 结论 | `--id --kind=cases\|report [--l1=<json>]` |
| `eval` | AI 系统离线确定性评测（零依赖） | `--kind=agent\|rag\|metamorphic\|judge\|security\|oracle --input=<json>` |
| `doctor` | 单人本地环境、片段库与待审轮次只读体检（零副作用） | `[--root=<目录>]` |
| `approve` / `reject` | 登记用户裁决（对话通道） | `--id --stage --attest="<用户原话>" [--note=原因]`（reject 必须带原因） |
| `archive` | 归档并登记复用基线 | `--id` |
| `modules` / `step add` | 登记被测模块 / 可执行片段 | 见 examples/demo-project |
| `serve` | 启动工作台（用户端页面） | `--root [--port] [--root=可多个]` |

## 五、日常作业循环（推荐）

1. `start` 建轮 → **需要看被测系统真实情况时用 `probe` 采集**（菜单/字段/接口/库内真源）→
   做需求分析 → 做用例（含可执行态：`status=executable`、`use` 绑定片段、`args` 填参；
   有权威用例文档时用 `import-cases --kb=<库根>` 导入，**不要自造用例**）→
   `review --kind=cases` L0 清零 → 呈交用户裁决。
2. 用户同意（拿到原话）→ `approve --attest` → `next` 受控执行 → 补证据 → `review --kind=report` → 呈交报告让用户裁决。
3. 用户同意 → `approve --attest` → `archive`。
4. 用户更倾向自己点页面时：`serve` 起工作台，让用户在页面操作；你盯 `campaigns/<id>/state.json` 的 stage 变化接续干活。

## 五之二、受控只读采集 `probe` 怎么用（避免反复被拦）

```bash
# 1) 先建轮次（probe 也必须在轮次内，轮次不存在直接拒绝）
node bin/aitf.mjs start --root=<root> --id=<id> --title=<标题>

# 2) 看有哪些可用采集动作（内置：list / env / http-get / sql-check + 项目登记的动作）
node bin/aitf.mjs probe --root=<root> --id=<id> --action=list

# 3) 采集：每个 --arg 一个参数，产物自动落 campaigns/<id>/0-analysis/probe/，审计落 probe-audit.jsonl
node bin/aitf.mjs probe --root=<root> --id=<id> --action=http-get --arg path=/system/menu/list
node bin/aitf.mjs probe --root=<root> --id=<id> --action=sql-check --arg "sql=SELECT 1"
node bin/aitf.mjs probe --root=<root> --id=<id> --action=<项目动作> --arg k=v --save=<产物名>

# 4) 复核采集历史
node bin/aitf.mjs probe --root=<root> --id=<id> --history
```

边界（写死在命令里，不靠自觉）：

- **阶段白名单**：仅 `INTAKE / WAIT_ANALYSIS_REVIEW / WAIT_CASE_REVIEW / REWORK` 可采集；
  `READY / EXECUTING / WAIT_REPORT_REVIEW / ARCHIVED` 报 `PROBE_STAGE_DENIED`。执行期取数请写进片段。
- **只读硬约束**：HTTP 仅 `GET/HEAD/OPTIONS`；SQL 仅 `SELECT/SHOW/DESC/EXPLAIN/WITH`，
  且 `SELECT … INTO OUTFILE/DUMPFILE` 一并拒绝。违反报 `PROBE_WRITE_DENIED`。
- **项目探针登记**：项目自定义动作须在 `<root>/probes/index.json` 登记且 `"readonly": true`，
  否则报 `PROBE_NOT_READONLY`（fail-closed）；实现文件越出知识库根报 `PROBE_IMPL_OUT_OF_ROOT`。
  实现签名：`export async function run(ctx, args)`，`ctx` 提供 `root/id/dir/config/env/probeDir/save()/log()`。
- **凭据不落盘**：产物写入前统一脱敏（password/token/secret → `***`）。

## 六、常见拦截/报错与正确反应

| 现象 | 含义 | 正确动作 |
|---|---|---|
| `[AITF_GUARD] 已拦截` | 轮次外直接访问被测环境（临时脚本 / curl / mysql） | **要取事实**→改用 `aitf.mjs probe`；**要执行**→回轮次流程等 cases 放行 |
| `PROBE_STAGE_DENIED` | 轮次已进执行期，不允许再采集 | 取数写进用例片段由受控执行完成；确需补采集先退回闸门 |
| `PROBE_WRITE_DENIED` | 采集动作里混了写语句/写方法 | 只读采集仅 GET/HEAD/OPTIONS 与 SELECT/SHOW/DESC/EXPLAIN；写操作走受控执行 |
| `PROBE_NOT_READONLY` | 项目探针未声明 `readonly:true` | 在 `probes/index.json` 补 `"readonly": true`，或改用已登记的只读动作 |
| `SELF_REVIEW_BLOCKED` | L0 有阻断项，不许登记 L1 | 先修产物（用例可执行态/证据），再重新机检 |
| `审批被拒`（403） | 闸门自检未过就想放行 | 补自检，不要重试放行 |
| `TICKET_INVALID`（409） | 旧票据重放 | 重新渲染页面取新票 |
| 命令报 `--attest` 缺失 | 你试图未经用户裁决放行 | 停下，把评审内容呈给用户，等原话 |

## 七、部署（别人拿到这个包后）

```bash
# 1) 解压到任意目录（需 Node ≥ 20）
# 2) 给被测项目建工作根（或直接用被测项目目录作 root）
# 3) 起工作台
node bin/aitf.mjs serve --root=<被测项目根> --port=54431
# 4) 浏览器打开 http://127.0.0.1:54431/ ——建轮/评审/执行/归档全部页面可操作
```

回归自检（可选，验证包完整）：`node --test`（62 项应全绿）、`bash tests/walkthrough.sh`（EXIT=0）。

## 八、给 AI 的最后三条提醒

- 每次推进前先看 `campaigns/<id>/state.json` 的 `stage`，不要凭记忆猜状态。
- 页面（工作台）与 CLI 操作的是同一套受控逻辑；你在哪个通道登记裁决，留痕都进 state.json。
- 拿不准就问用户；宁可停下，不许代拍板。
