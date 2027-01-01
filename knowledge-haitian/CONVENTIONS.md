# 质量资产库文件规范 v1.3

> 生效 2026-12-11 · 版本 v1.3（2026-12-24：对齐 `schemas/case.v3.schema.json`，正式纳入 `core`/`pending`/`pending_ref`/`module` 与 `REQ-xx-xx`/`RG-xx` 需求引用；`oracle.kind` 仅四枚举、`assertions[].kind` 仅六枚举为唯一口径）· 适用 `qa/knowledge-haitian/` 全部文件 · 修改本规范需升版本号并在 git commit 说明

> **先读 [GLOSSARY.md](GLOSSARY.md)**：术语与域归属的强约束（尤其"仓单/现货是合同属性、库存分仓单/现货两套"、"OA 只是渠道"）。本规范与 GLOSSARY 冲突时，以 GLOSSARY 的业务裁决为准。

## 0. 三条铁律（任何条目、任何人、任何 AI 都不得违反）

1. **唯一真源**：需求与用例只在本库。`qa/docs/` 是报告出口，`qa/caselib/cases/` 是待迁移老资产，不得反向成为新的真源。
2. **正文不写死数据**：提交号、脚本名、接口路径、源码文件名、行号只出现在 `source` / `routes` / 技术附录；用例的 title、steps、expect 一律业务语言。
3. **不静默降级**：证据拿不到 → `BLOCKED` 或 `FAIL`，不许改写成“按场景核对”这类描述性结论；`oracle.kind: exploratory` 的断言**不计入通过率**。

## 1. 命名规则

| 对象 | 格式 | 示例 |
|---|---|---|
| 需求条目 | `R-<域码>-<3位序号>.yaml` | `R-CT-001.yaml` |
| 用例文件 | `<用例id>.yaml`，id 沿用 v1 schema pattern | `BIZ-CT-01.yaml`、`API-CT-001.yaml` |
| 用例 id · 需求层 | `BIZ-<模块>-<2~3位>` | `BIZ-CT-01` |
| 用例 id · 接口层 | `API-<域码>-<3位>` | `API-CT-001` |
| 用例 id · 单测层 | `UT-<域码>-<3位>` | `UT-CT-001` |
| 用例 id · 界面层 | `UI-<域码>-<3位>` | `UI-CT-001` |
| 原始物料 | `EV-<来源类型>-<YYYYMMDD>-<3位>` | `EV-IMG-20261211-001` |
| 迭代任务 | `RQ-<YYYYMMDD>-<3位>` | `RQ-20261211-001` |
| 报告 | `<类型>-<YYYYMMDD>-<NNNN>.<ext>` | `drift-20261211-001.md` |

域码见 `domains.yaml`。**id 全局唯一且永不复用**；条目删除后 id 作废，不回收。

## 2. Schema 与继承关系

- 用例 schema：**`schemas/case.v3.schema.json`（现行）**；`schemas/case.v2.schema.json` 保留作历史（v3 继承 v2，v2 继承 `qa/caselib/schema.json` v1，只新增可选字段）。
  v1 的 120 条业务用例与 621 条接口用例不做任何改动即符合 v2 —— **禁止为了新字段去改老用例**。
- 需求 schema：`schemas/requirement.v1.schema.json`。
- v2 相对 v1 新增字段（全部可选）：`layer`、`req`、`source`、`oracle`、`maturity`、`updated`、`no_req_reason`。
- v2.1 新增（可选）：`criticality`（重要度 A/B/C，与 `priority` 正交；定义见第 4 节）。改字段前先改 schema 并升规范版本。

| 新字段 | 取值 | 含义 |
|---|---|---|
| `layer` | `requirement` / `unit` / `api` / `ui` | 用例来源层，四层同库不同层 |
| `req` | `R-XX-NNN[]` | 关联的需求条目；`unit`/`api` 无关联时必须写 `no_req_reason` |
| `source` | `{file, locator, confidence}` | 原始物料出处，定位到页/行/单元格 |
| `oracle` | `{kind, ref, note?}`（可出现在 assertion 内） | 期望值来源，见第 6 节 |
| `maturity` | 见第 5 节 | 用例成熟度，与 v1 `status` 并存 |
| `criticality` | `A` / `B` / `C` | v2.1 新增：重要度/严格度，与 `priority` 正交，见第 4 节 |
| `updated` | `YYYY-MM-DD` | 最近一次实质修改日期 |

## 3. 必填字段速查

**需求条目**（完整定义见 schema）：
`id` · `statement` · `domain` · `acceptance[]` · `source` · `status`

一条需求 = **一个可独立验收的业务行为**（“当…时，系统应…”）。粒度参考：一个叶子页面 3~6 条。
不粗到“合同管理”，不细到“一个字段一条”。

**用例**：沿用 v1 的 `id/title/domain/type/priority/status/basis/routes/assertions`，另需 `layer` 与 `maturity`。
`steps` 至少 2 步且每步是可执行动作；`assertions` 至少 1 条且 `expr` 为可判定表达式或明确 DSL。

## 4. 优先级与重要度（两个正交维度，分别定级，不得合成一个数）

这是整套体系的定盘星。**优先级决定「先测谁、谁失败卡发版」；重要度决定「判到什么程度算通过」。**
二者独立赋级：高优先级 ≠ 高重要度，反之亦然（例：低频的对外报送接口可以是 `P2+C`）。
任何一条用例缺其中一维，不得进入 `executable`。

### 4.1 优先级 `priority`（P0–P3）—— 用例性质与门禁维度（2026-12-28 用户重定）

**按「用例主测目标」分档**（一条用例正/负断言并存时以标题主句的业务意图归一级，不按断言条数拆档）：

| 级 | 名称 | 判定（主测目标） | 执行策略 | 失败后果 |
|---|---|---|---|---|
| P0 | 冒烟 | 每模块主链最小闭环，失败即整体不可推进（冻结冒烟清单，23 条） | 每次回归首跑、串行 | 阻塞发版（冒烟失败即停） |
| P1 | 正向功能 | 业务主操作的正向流转、生成、核销、计算、匹配、关联 | 每迭代必跑 | 评估后带病发版 |
| P2 | 反向 | 必填/校验/拦截/禁/停用/超额上限/作废/驳回/终态不可逆 | 每迭代必跑（回归） | 评估后带病发版 |
| P3 | 其他场景 | 附件/台账查询导出/数据隔离/降级容灾/并发幂等/平台裁剪 BI/明确不做项/归档留档 | 抽跑或按需 | 记录进遗留 |

**风险护栏（与重要度正交，防止反向/其他场景被降级漏测）**：`criticality: C` 的用例（资金/金额/权限关键点），**无论 priority 为哪一档，一律进入回归必跑清单**；即 P2/P3 中的 C 档用例不因分档低而被跳过回归。分档调整不得自动改变 `criticality`，反之亦然。

### 4.2 重要度 `criticality`（A/B/C）—— 判定与断言维度

重要度 = 判定档位（又称严格度）：**A 能用 / B 正确 / C 健壮**。以「错了会怎样」定级：

| 档 | 名称 | 通过标准 | 断言最低要求 | 适用 |
|---|---|---|---|---|
| A | 能用 | 主路径通、返回成功、数据落库 | ≥1 条正向断言，`oracle≠exploratory` | P3、报表配置 |
| B | 正确 | 边界/异常/状态迁移/数据一致性都对 | A + 负向/边界/状态断言 | P0 冒烟、P1 正向、P2 反向 |
| C | 健壮 | 越权/超量/破坏性输入/并发都正确拒绝 | B + 拒绝类断言 + 数据零污染 | 资金/金额/权限关键点（任何 P 级） |

默认基线：**P0/P1/P2→B，资金与权限关键点→C，P3→A**。基线只是起点，最终以人确认为准。

### 4.3 正交矩阵（定级速查）

|  | A 能用 | B 正确 | C 健壮 |
|---|---|---|---|
| P0 冒烟 | 仅只读展示页 | 主链默认 | 资金、权限、审批 |
| P1 正向功能 | 低频配置入口 | 正向功能默认 | 涉及金额的常用点 |
| P2 反向 | 默认 | 校验/拦截/边界默认 | 资金/权限拦截点（**进回归必跑**） |
| P3 其他场景 | 默认 | 数字准确性要求高的报表 | 降级/隔离关键点（**进回归必跑**） |

### 4.4 定级责任与防呆

- **AI 只给建议**：在 campaign 中给每条需求/用例填建议 `priority` 与 `criticality`，均标 `verify: pending`；未确认不得作为门禁依据。
- **人来定级**：优先级由测试负责人确认，重要度中「对错口径」由业务/产品确认；**P0 清单与 C 档清单必须点名确认**。
- **升级要留痕**：任何定级调整写进 `state.json.transitions` 并附理由；禁止为让结果变绿而下调重要度。
- **不得自动联动**：改 `priority` 不得自动改 `criticality`，反之亦然（正交）。
- **覆盖率按二维统计**：见 4.5，禁止把「覆盖了」和「测到位了」合成一个数。

### 4.5 覆盖率达标口径（按二维重算，替代旧的单一「功能覆盖 80%」）

| 指标 | 定义 | 达标线 |
|---|---|---|
| 冒烟通过 | P0 冒烟清单（§4.1）全通过 | 100%（失败即停） |
| 需求覆盖 | 有 ≥1 条非 draft 用例的 P0/P1/P2 需求占比 | P0 100% / P1/P2 ≥90% |
| 重要度达标 | 每条 P0/P1/P2 用例实测达到其 `criticality` 档位 | ≥90% |
| 高风险 C 档护栏 | 资金/权限关键点达 C 档，且无论 P 级均进回归必跑 | 100% |
| 断言可信度 | 非 exploratory 断言占比 | ≥90% |
| 执行完成率 | executable 用例实跑比例（BLOCKED 单列、不算通过） | ≥95% |

以上为建议线，门禁阈值最终由人确认，AI 不得自行修改。

### 4.6 判定无基准时的出口（契约待确认）

内部系统常无需求，"严格来说有问题"必须先记为**契约待确认**，不得直接报缺陷：
进需求条目 `ambiguities[]` → 人裁决：`确认为缺陷`→保持 FAIL / `确认现状`→记 baseline 可接受行为 / `确认为规则`→补进 `acceptance` 并升级 oracle。
没有这一步，报出的问题都会被当成「测试太较真」打回。

## 5. 状态机

**需求条目 `status`**
```
draft ──人裁决歧义后确认──▶ confirmed ──有用例且通过──▶ active
  └──────── 驳回 ────────▶ rejected      代码/业务变更 ──▶ obsolete
```

**用例 `status`（v1 原字段）**：`draft` / `active` / `deprecated`，含义不变。

**用例 `maturity`（v2 新增）**
```
draft → reviewable → executable → verified → baseline
                         └── drift 检出 ──▶ stale（必修后复位）
```
- `draft`：AI 生成未确认，**不进覆盖率分母、不执行**
- `reviewable`：人已确认内容正确，但尚无实现
- `executable`：有实现、可执行
- `verified`：最近一次执行通过且证据在案
- `baseline`：人确认可作为回归基线
- `stale`：引用的接口/字段/枚举在代码中已变更

**迭代任务 `stage`**（存于 `campaigns/<id>/state.json`）
```
WAIT_PLAN_REVIEW → READY → EXECUTING → WAIT_REPORT_REVIEW → ARCHIVED
                                 ↘ REWORK（带原因，退回对应阶段）
```
人工确认写进 `state.json` 的 `transitions`：`{at, by, action, drop[], note}`。**没有记录 = 没确认 = 不许进下一拍。**

## 6. 引用与 Oracle（决定结论能不能信）

`source`（需求与 evidence 必填）：`{file, locator, confidence}`
- **v3 新增（2026-12-24 纳入 schema）**：`module`（CT/FP/DH/WL/ST/BL/IN/CU/MD/SY/RG）、`core`（bool）、`pending`（bool，需求待定用例标记）、`pending_ref`（`D-xx`，可逗号分隔多项）、`domain` 扩展枚举（contract/delivery/logistics/inventory/finance/invoice/customer/master/system/fp/forward/regression/stock/platform/other）、`req` 允许 `REQ-xx-xx` / `RG-xx` / `R-xx-NNN`、`assertions[].kind` 六枚举（`http`/`body`/`db`/`field`/`ui`/`manual`，`db` 挂 SQL 且带 `is_deleted = 0`）、`oracle.kind` 四枚举（`spec`/`rule`/`baseline`/`exploratory`，**禁止 `pending`**）、`updated` 必须为字符串日期。
- `confidence`: `high` / `medium` / `low`。图/表解析通常 `medium`，代码与 DB 结构为 `high`。
- 无出处的推断一律 `low` 并把对应断言的 `oracle.kind` 置为 `exploratory`。

`oracle.kind` 只有四种，可靠性递减：

| kind | 来源 | 计通过 |
|---|---|---|
| `spec` | 需求条目 `acceptance` 条款 | 是 |
| `rule` | 可计算规则（公式、DB 约束，可写 UT） | 是 |
| `baseline` | 人确认过的历史基线 | 是（需防漂移） |
| `exploratory` | AI 推断，无外部依据 | **否，只出观察结论** |

**硬规则：每条断言必须能回答“期望值从哪来”。回答不出来 → `exploratory`。**

### 6.1 断言 Oracle 分工策略（v1.2 增补，人 2026-12-11 采纳默认口径）

不是所有断言都挂 SQL。按断言要证明的**性质**分工，避免把业务口径稀释成表字段、也避免该查库的结论靠肉眼判：

| 断言性质 | 挂法 | 理由 | 例 |
|---|---|---|---|
| 枚举/规则/单字段含义 | `rule`，必要时附 SQL 只做取数 | 表达的是业务含义，SQL 只是手段；写进断言会把口径稀释成列 | `user_type=2=租户`、`status=1=启用` |
| 需求明确写死的验收条款 | `spec` | 期望值直接来自 acceptance | 账号重复被拒 |
| 跨表一致性 / 金额数量勾稽 / 关联关系 | `db` SQL（直挂） | 肉眼看不到、必须查库多表核对，SQL 直挂最有价值且人可自复核 | `用户→角色→菜单`授权链、合同金额=各提货结算之和 |
| 无外部依据的 AI 推断 | `exploratory` | 只出观察结论，不计通过率 | 界面美观、易用性 |

**红线**：SQL 必须与真实表/字段对齐（写前查 `evidence/code/data-dictionary-tables.json` 或源码实体）；表结构一改，`db` 断言即 `stale`，必须复位重验。`exploratory` 永远不计 PASS。`API-SY-002` 是"枚举挂 SQL"的**反面演示件**（展示写法与报告呈现，说明此类更该挂 rule），不作正式断言范本。

## 7. 变更规则：AI 只提交 draft，人合并才入库

```
AI 产出 → campaigns/<id>/1-plan/cases/（draft）
        → 变更集 diff（新增 N / 修改 M / 删除 K）
        → 人 接受 / 修改 / 驳回
        → 合并进 cases/ 或 requirements/
        → git commit
```
- 未合并的 draft **不参与覆盖率、不参与执行**。
- 合并记录可回滚：每次合并对应一条 git commit。
- commit message 格式：`<类型>: <一句话> [RQ-<id>]`，类型取 `req` / `case` / `fix` / `spec` / `tool`。
  例：`case: 补合同冻结后提货守卫 [RQ-20261211-001]`

## 8. 与其他目录的边界

| 动作 | 在 knowledge 做 | 不在 knowledge 做 |
|---|---|---|
| 需求条目、用例 CRUD | ✅ | — |
| 原始图/表/老用例存放 | ✅ `evidence/` | 不改 `qa/evidence/` 原件 |
| 对外报告 | 只存 `reports/` 机器快照 | 交付版在 `qa/docs/`，由 knowledge 生成 |
| 执行环境/账号配置 | 只引用路径 | 不存口令、密钥 |
| 测试脚本 | 只存 `cases/<id>/exec` 描述 | 可执行文件仍放 `qa/caselib/tools/` |

## 9. 禁止事项

- ❌ 手工发明新字段、新前缀、新状态值 —— 一律先改 schema 并升规范版本。
- ❌ 在 title / steps / expect 里写提交号、脚本名、接口路径、表名。
- ❌ 把 `exploratory` 断言算进 PASS，或把 `not_run` / `blocked` 写成通过。
- ❌ 为了让结果变绿去改基线；基线变更必须走人工确认并留 commit。
- ❌ 在库内写账号、口令、令牌、身份证号等敏感信息。


## 用例覆盖与同步规范（2026-12-29 增补）

1. **模块方案场景 1:1 映射**：`reports/模块方案/*.md` §3 每个场景行必须映射至少 1 条 formal 用例；`tools/scenario_gap_check.mjs`（归一化匹配）输出未覆盖清单。
2. **场景正反向拆分**：场景行同时含正向动作与拦截/拒绝语义时拆分为 2 条（正向 P1 / 反向 P2）。
3. **补充草案流程**：`tools/gen_scenario_supplement.mjs` 生成 draft 草案（oracle 锚定模块方案）→ 评审转正（改 status executable）→ 绑定执行器；draft 一律不得进执行闸门（U06）。
4. **人读版 1:1 同步**：cases/formal 任何变更后必须重跑 `tools/gen_human_readable_cases.mjs`；交付前跑 `review_human_cases`（结构/规范/术语三类机检）。
5. **条数口径**：核心用例 = cases/formal 全量（含补充草案）；单元用例 = cases/unit；API 契约 = cases/contract + generated GEN-API。总条数 = 三者之和。
