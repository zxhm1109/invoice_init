# 知识库文件分类索引（先看这一页）

> 更新：2026-12-30 · 用途：一页回答「**哪个是最终方案和用例、哪些文件现行可信、哪些只是过程记录或历史归档**」。
> **最终方案** = `reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md`（文件名沿用，**正文 V2.3 · 2026-12-31 按 07 发票管理 V1.1 与 09 银行流水过滤专项 CR-010 更新**）。
> **最终用例（机器真源，执行以此为准）** = `cases/formal/TC-*.yaml`（有效 362 条，核心 324 + E2E 8 + 非功能 30；另 `status: retired` 147 条仅留追溯）+ `cases/unit/UT-*.yaml`（47）+ `cases/contract/API-*.yaml`（38）+ `cases/generated/GEN-*.yaml`（2522，退役 1），全库有效 2968 条、schema v3 与语义一致性门禁 0 ERR；**人读版** = `reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md`（362 条有效用例与 YAML 1:1 + 147 条退役附录）。
> **一句话**：现行有效 = `reports/` 顶层（V2.3 方案 + 两份对照矩阵 + 全量人读版 V1.5）+ `reports/模块方案/`（11 份场景权威正文）；需求真源 = `requirements/source/` 01～08 定稿（02/06 V1.1 同步 `CR-009`、07 V1.1 电税局直导与 3 级匹配）+ 09 银行流水过滤专项 `CR-010` + `SOURCE-OF-TRUTH.md`（含 2026-12-30 18:15 `dbp_bank_flow` 去掉 `exchange_code`、保留文档中心 `REQ-11-07` 两项用户裁决）；执行资产 = `cases/formal/` + `cases/unit/` + `cases/contract/` + `cases/generated/` + `rules/RULES.yaml`；**`archive/` 与 `reports/执行报告/` 一律只作历史留痕/执行产物，不作现行依据**。
> **一句话**：现行有效 = `reports/` 顶层（V2.2 方案 + 两份对照矩阵 + 全量人读版 V1.3）+ `reports/模块方案/`（11 份场景权威正文）；需求真源 = `requirements/source/` 01～08 定稿（02/06 V1.1 同步 `CR-009`）+ `SOURCE-OF-TRUTH.md`（含 2026-12-30 18:15 `dbp_bank_flow` 去掉 `exchange_code`、保留文档中心 `REQ-11-07` 两项用户裁决）；执行资产 = `cases/formal/` + `cases/unit/` + `cases/contract/` + `cases/generated/` + `rules/RULES.yaml`；**`archive/` 与 `reports/执行报告/` 一律只作历史留痕/执行产物，不作现行依据**。

## 1. 冲突时信谁（权威优先级，从上到下）

| 顺序 | 口径 | 文件/目录 | 说明 |
|---|---|---|---|
| 1 | 对外现行正式方案 | `reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md` | **正文 V2.3（2026-12-31 按 07 发票管理 V1.1 与 09 银行流水过滤专项 CR-010 更新，文件名沿用保 400+ YAML 引用稳定）**：§9.1 用例规范、§9.2 实测计数、§9.3 REQ→用例双向映射、§8 待定清单、§3.7 非功能设计、§4 各模块测试设计 |
| 2 | 现行场景权威正文 | `reports/模块方案/*.md`（11 份） | 各模块「功能场景 + 关注点」的唯一权威正文（2026-12-30 全部追加定稿覆盖声明）；裁决在此落地 |
| 3 | 内部全局索引 + 裁决登记 | `reports/海天一期测试方案_V4_20261217.md` | §0 裁决登记（第 1~89 条）、§4 组合量、§5 状态机、§7 待确认、附录 A/E；**文件名里的 V4/20261217 是历史命名，内容持续更新，仍为现行** |
| 4 | 机器格式用例资产（有效 2968 条、退役 148 条） | `cases/formal/TC-*.yaml`（509 个，有效 362 / 退役 147）、`cases/unit/UT-*.yaml`（47）、`cases/contract/API-*.yaml`（38）、`cases/generated/GEN-*.yaml`（2522，退役 1） | **执行以 YAML 为准**；schema v3 与语义一致性门禁 0 ERR（`evidence/audits/CASE-VALIDATION-20261230.json`）；2026-12-30 按 01～08 定稿与 genmini 评审报告从 YAML 源头整改：清零 430 处控件占位、1113 处错注路由、12 处「生效后后」、活跃质检单/电子合同模板生成/旧仓型字段，退役 146 条空壳占位与旧口径用例，新增覆盖真空与 SIT 高危缺陷回归用例；当前核心有效用例全部 `status: draft`、未执行、接口路径/参数待提测补 |
| 5 | 需求真源 | `requirements/source/`（01～08 八份 2026-12-30 定稿，02/06 为 V1.1 同步 `CR-009`）+ 原始真源 + `SOURCE-OF-TRUTH.md` | 需求基准与真源核对结论；冲突优先级：01～08 定稿 > 历史口头裁决 > 旧模块方案表述；`SOURCE-OF-TRUTH.md` 登记源码真源仓库/分支与只读实测证据 |
| 6 | 规范 / 规则 / 术语 | `CONVENTIONS.md`（v1.3，对齐 schema v3）、`PROCESS-SOP.md`、`GLOSSARY.md`、`rules/RULES.yaml` | 用例规范、维护 SOP、术语约束、规则 Oracle 落点；`rules/RULES.yaml` 中 `status: draft` 的规则需产品确认（见其 `note`） |
| 7 | 只读实测证据 | `evidence/probes/`（已入库 5 份：DB 表清单 / 表结构 / 权限 / swagger / 库存改造测试矩阵） | 2026-12-17 授权只读实测快照；`evidence/audits/ui/CASE-QUALITY-REVIEW.json` 是评审方工具产物（未入库），不是交付证据 |

> 口径冲突时：**用户最新裁决（V4 §0 / 模块方案）> 正式方案 > 模块方案旧版描述**；**机器 YAML > 人读版**；`archive/` 中的任何说法都不作为依据。
> 若 V4 §0 提到「完整方案 §x」，指已归档的 `archive/reports/海天一期完整方案_CTRM_20261222.md`，仅用于历史溯源，已不再维护。

## 2. 现行正式 / 支撑资产（可引用、可交付）

| 路径 | 类型 | 状态 |
|---|---|---|
| `reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md` | 对外正式测试方案 | **现行**（正文 V2.3 · 2026-12-31 按 07 V1.1 与 CR-010 更新，文件名沿用保引用稳定；含 8 条 E2E 黄金链路、QC-01~08、非功能设计基线、schema v3 口径） |
| `reports/海天恒创CTRM一期_通用版改造对照矩阵_20261225.md` | 通用版→海天版改造对照矩阵 | **现行**（以 `haitian-ctrm-v1` + `evidence/` 为基线，菜单树/权限码/表逐项标保留/改造/移除/缺口并挂用例，自证需求落地与存量不受影响） |
| `reports/海天恒创CTRM一期_整合改动回归对照_20261225.md` | 整合改动回归对照（v2.0 通俗版） | **现行**（正文用业务语言讲「改了什么/影响哪些业务/靠哪些用例拦/还差什么」，附录保留 `doc/sql/` 34 脚本明细供追溯；拦整合期连带破坏） |
| `reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md` | 全量核心用例人读版（有效 362 条 + 退役 147 条附录） | **现行唯一人读版**（由 `tools/gen_human_readable_cases.mjs` 从 `cases/formal/` 全量生成，与 362 条有效用例 1:1；V1.0～V1.4 留作历史） |
| `cases/formal/TC-*.yaml` | 核心 UI/E2E/回归/非功能设计用例（509 个 YAML：有效 362 = 核心 324 + E2E 8 + 非功能基线 30；`status: retired` 147） | **现行执行资产**（核心有效全部 draft、未执行；非功能 30 条标注未实测） |
| `cases/unit/UT-*.yaml` | L1 规则/单元用例（36 条：28 公式 + 精度 + 编号 + 磅差边界 + 含税手数/三轴分支/40 无需认领/CR-009 资金对象） | **现行执行资产**（draft；oracle 指向第三章公式或 01～08 定稿，待 RULES.yaml 登记后升级 rule） |
| `cases/contract/API-*.yaml` | L2 接口契约用例（29 条：9 模块契约 + 7 项历史 Bug/DTO + 鉴权越权幂等并发分页 + 系统域 Swagger 实证 + OA 双节点回调/交易所出入金/库存变更单/期现成交契约） | **现行执行资产**（draft；routes/exec 待补采 8 域规格后填入） |
| `cases/generated/GEN-*.yaml` | 自动生成规则用例（2522 条，退役 1） | **现行覆盖资产**（GEN-UT-016 按 05 定稿 D-40 关闭退役） |
| `reports/模块方案/*.md`（11 份） | 模块测试方案/场景正文 | **现行**（合同/期现/提货/物流/库存/资金财务/发票/客商账户/主数据/组织权限OA/存量回归） |
| `reports/海天一期测试方案_V4_20261217.md` | 内部全局索引 + 裁决登记 | **现行**（内部使用，对外以正式方案为准） |
| `requirements/source/`（01～08 八份定稿 + 原始真源共 21 份） | 需求真源原始文档副本 | **现行原始真源**（01 基础主数据 / 02 合同 V1.1 / 03 期现 / 04 提货单 / 05 仓储与物流 / 06 资金 V1.1 / 07 发票 / 08 市场价格，均 2026-12-28~30 定稿；其余为历史真源留档） |
| `SOURCE-OF-TRUTH.md` | 真源登记（源码/环境/证据/核对结论） | **现行** |
| `rules/RULES.yaml` | 规则注册表（oracle `rule:` 落点） | **现行**（含 draft 规则，如 `ContractOrder.domainCode.sameInOneContract` 待产品确认） |
| `CONVENTIONS.md` / `PROCESS-SOP.md` / `GLOSSARY.md` | 规范 / 维护 SOP / 术语表 | **现行** |
| `evidence/probes/DB-HAITIAN-TABLES-20261217.json`、`DB-HAITIAN-SCHEMA-20261217.json`、`EV-HAITIAN-PERMISSIONS-20261217.json`、`EV-HAITIAN-SWAGGER-20261217.json`、`EV-HAITIAN-INV-20261214.json` | 授权只读实测证据 | **现行证据快照**（2026-12-17/12-14） |
| `schemas/`、`templates/`、`domains.yaml` | schema / 模板 / 域码表 | 支撑资产；**现行用例 schema = `schemas/case.v3.schema.json`**（2968 条有效 + 148 条退役全量校验 0 ERR；支持 `status: retired` / `retired_reason` / `retired_ref`），v2 保留作历史 |

## 3. 过程记录 / 评审产物（可见，但**不是**正式依据）

| 路径 | 性质 | 使用说明 |
|---|---|---|
| `CONTINUE.md` | 会话接续日志（按时间倒序） | 接续上下文用；历史条目中的旧路径现已迁入 `archive/`（映射见 `archive/README.md`），**不是口径真源** |
| `reports/执行核查/`（3 份） | 评审方用例就绪度核查与 API 实测输出（2026-12-23/24） | 过程核查产物，不作交付依据 |
| `reports/执行报告/`（12 份 HTML，未跟踪） | AITF/UI 真执行、复测、质量修复、平台优化等离线报告（2026-12-28/30） | 执行产物，按工具输出归类，未纳入版本库、不作方案/用例依据 |
| `reports/审计清单/` | 可视化缺陷清单、UI 步骤清晰度审计、全量 UI 逐条打勾清单 | 审计产物，供复核 |
| `evidence/logs/`、`evidence/defects/`、`evidence/audits/ui/`、`evidence/bindings/` | 轮次日志、缺陷台账、UI 步骤审计、绑定索引 | 过程与复测依据，详见 `reports/归档规范.md` 与 `reports/归档索引.md` |
| `tools/review_case_quality.mjs`、`tools/audit_contract_forward.mjs`（未跟踪） | 评审方检查工具 | 未纳入版本库；`review_case_quality.mjs` 针对 `cases/formal/`，`audit_contract_forward.mjs` 输出到 `reports/执行核查/` |
| `flow.config.json`、`framework.config.json`（未跟踪） | 工具配置 | 未纳入版本库 |
| `campaigns/` | AITF 轮次状态机资产（证据链原路径） | 禁止迁移、重命名，避免破坏闸门签名 |

> 已入库的 `tools/selfcheck_haitian.py` 与 `tools/export_haitian_cases.py` 是**早期资产工具**，现在只检查/导出 `archive/` 内的早期 9 条需求与 22 条旧格式用例；它们**不覆盖**现行 `cases/formal/`（509 个 YAML / 有效 362 条）。现行用例全量校验以 `tools/validate_cases_20261230.mjs`（输出 `evidence/audits/CASE-VALIDATION-20261230.json`，schema 0 ERR + 语义一致性门禁 0 ERR）为准，人读版由 `tools/gen_human_readable_cases.mjs` 生成，genmini 评审报告逐项复核由 `tools/audit_gemini_report.mjs` 执行。其中 `export_haitian_cases.py` 依赖 openpyxl。

## 4. 归档资产（`archive/`，只读留痕，不作依据）

| 归档位置 | 内容 | 状态 |
|---|---|---|
| `archive/reports/`（17 份） | V1/V2/定稿/V3 旧方案、12-22 完整方案、V4 审计/附录D、12-14/12-16 早期分析、台账导出专题分析、深化样张评审、系统问题清单 v1/v2、旧基线 JSON、**正式测试方案 V1.0、合同模块人读版 51 条（2026-12-29 归档）** | 已被取代 / 作废 / 搁置 / 过程评审 / 待定分析（详见 `archive/README.md`） |
| `archive/cases/api/HT/`、`archive/cases/ui/HT/`（各 11 条） | 2026-12-14 早期 API/UI 用例草稿（旧格式/旧口径） | 非现行；现行见 `cases/formal/` |
| `archive/requirements/HT/`（9 条） | 2026-12-14 早期结构化需求 R-HT-001~009（提货库存改造） | 非现行真源；现行真源见 `requirements/source/` + `SOURCE-OF-TRUTH.md` |

## 5. 维护约定（防止再混）

1. **现行文件被取代时**：先在文件顶部写「已被 X 取代（日期）」，再 `git mv` 到 `archive/reports/`；**不删除**，保留 git 历史与旧路径映射（`archive/README.md` 登记一行）。
2. **归档文件只读**：不再更新内容；现行文件引用归档件必须写 `archive/...` 实际路径。
3. **需求真源只认 `requirements/source/`** 与 `SOURCE-OF-TRUTH.md`；早期 `R-HT-*` 不再新增，正式用例不引用。
4. **分层落位**：核心 UI/E2E/回归/非功能用例进 `cases/formal/`；L1 规则单元进 `cases/unit/`（`UT-*`）；L2 接口契约进 `cases/contract/`（`API-*`）；旧 `API-HT-*`/`UI-HT-*` 命名与格式不再新增。
5. **评审方未跟踪产物不入库**；若需转为正式资产，先评审确认再落盘并更新本索引。
6. 每次调整文件分类或现行文件增减，同步更新本 `INDEX.md`、`README.md`、`archive/README.md` 与 `CONTINUE.md` 最新条目。
