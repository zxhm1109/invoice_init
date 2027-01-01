# 海天一期测试资产库（knowledge-haitian）

> 建立于 2026-12-17 · 库根 `qa/knowledge-haitian/` · 独立 git 仓库
> 本库是**海天恒创 CTRM 一期**测试资产的唯一真源，与通用版资产库（`qa/knowledge/`）物理隔离。
> **先读 [INDEX.md](INDEX.md)**：一页看清现行 / 过程 / 归档（历史、作废、搁置、旧格式）各有哪些文件，以及冲突时信谁。

## 边界（务必分清）

| 目录 | 角色 | 与本库关系 |
|---|---|---|
| `qa/knowledge-haitian/` | **海天一期唯一真源**：需求 + 用例 + 证据 + 规则 + 报告 | 本库 |
| `qa/knowledge/` | 通用版资产库（MD 主数据 / SY 系统管理） | 平级，**互不混放**；海天资产已于 2026-12-17 从该库迁出 |
| `qa/caselib/` | 跨项目标准测试工具链 + schema v1 | **通用工具，零改动**；本库 schema 仅文字声明继承其 v1，无物理依赖 |
| `qa/evidence|incremental|pr2case|testdata|docs|output/` | 原始采集物 / 工具 / 报告出口 | 引用它，不改它 |

被测源码真源见 [SOURCE-OF-TRUTH.md](SOURCE-OF-TRUTH.md)：`ctrm-base.git @ haitian-ctrm`。
海天一期需求基准见 `SOURCE-OF-TRUTH.md` 与 `requirements/source/`（需求池 xlsx + 12-15 说明书等 10 份原始真源；84 项需求 / 40 GAP / 28 公式 / 18 类单据状态机）。
**现行最终方案**见 `reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md`（文件名沿用，正文为 **V2.3 · 2026-12-31 按 07 发票管理 V1.1 与 09 银行流水过滤专项 CR-010 更新**）；**现行最终用例（机器真源）**为 `cases/formal/`（有效 362 条，核心 324 + E2E 8 + 非功能 30；另 `status: retired` 147 条保留追溯）、`cases/unit/`（47）、`cases/contract/`（38）、`cases/generated/`（2522，退役 1），全库有效 2968 条、schema v3 与语义一致性门禁 0 ERR；人读版见 `reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md`（362 条有效用例与 YAML 1:1，147 条退役列附录）。

## 目录地图

```
qa/knowledge-haitian/
├─ INDEX.md                    文件分类总表（先看：现行/过程/归档 + 权威优先级）
├─ README.md / CONVENTIONS.md / PROCESS-SOP.md / GLOSSARY.md / SOURCE-OF-TRUTH.md
├─ CONTINUE.md                 会话接续日志（过程记录，非口径真源）
├─ domains.yaml                域码表（规范机器可读副本）
├─ rules/RULES.yaml            Oracle: rule 的落点（含海天 trade_mode/bu_code 等）
├─ schemas/ templates/         v2 schema（继承 caselib v1）+ 标准模板
├─ tools/                      历史工具：selfcheck_haitian.py / export_haitian_cases.py（仅面向 archive 早期资产）
├─ requirements/
│  └─ source/                  需求真源副本（11 份原始文档：需求池/说明书/状态说明/多贸易形式/产品方案/质检专题/OA 字段清单/调拨单说明书/合同字段新增改造/合同编号生成逻辑/客商主档与银行账户说明）
├─ cases/
│  ├─ formal/                  核心 UI/E2E/回归/非功能用例 509 个 YAML（有效 362：核心 324 + E2E 8 + 非功能 30；退役 147）
│  ├─ unit/                    L1 规则/单元用例 36 条（UT-*.yaml，含含税手数/三轴分支/40 无需认领/CR-009）
│  ├─ contract/                L2 接口契约用例 29 条（API-*.yaml，含 OA 双节点回调/交易所出入金/库存变更单/期现成交）
│  └─ generated/               自动生成规则用例 2522 条（GEN-*.yaml，退役 1）
├─ evidence/                   只读实测证据与审计产物（2026-12-30 按类归档，见 reports/归档规范.md）
│  ├─ probes/                  5 份只读实测快照（库表/表结构/权限/swagger/库存改造矩阵）
│  ├─ bindings/                用例绑定与基线索引、AITF 绑定文件
│  ├─ defects/                 缺陷台账、单号核对、模块执行问题、平台问题
│  ├─ audits/ui/               UI 控件目录、步骤清晰度/补全、逐条打勾清单、原 YAML 备份
│  └─ logs/                    ROUND-<轮次>.log 轮次执行日志
├─ campaigns/                  AITF 轮次状态机资产（证据链原路径，禁止迁移）
├─ reports/
│  ├─ 海天恒创CTRM一期_测试方案_V2.0_20261224.md         **最终方案**（正文 V2.3 · 2026-12-31 按 07 V1.1 与 CR-010 更新，文件名沿用保引用稳定）
│  ├─ 海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md  **最终用例人读版**（362 条有效与 YAML 1:1 + 147 条退役附录；V1.0～V1.4 留作历史）
│  ├─ 海天恒创CTRM一期_通用版改造对照矩阵_20261225.md      通用版→海天版改造对照（现行配套）
│  ├─ 海天恒创CTRM一期_整合改动回归对照_20261225.md        整合改动回归对照（现行配套）
│  ├─ 海天一期测试方案_V4_20261217.md                    内部全局索引 + 裁决登记（现行，文件名 V4 为历史命名）
│  ├─ 归档规范.md / 归档索引.md / 归档索引.json           归档规则与迁移台账
│  ├─ 模块方案/                11 个模块测试方案 = 场景权威正文（合同/期现/提货/物流/库存/资金财务/发票/客商账户/主数据/组织权限OA/存量回归）
│  ├─ 执行核查/                评审方核查输出（过程产物，非正式交付）
│  ├─ 执行报告/                各轮次 AITF/UI 离线执行 HTML 报告（非方案/用例依据）
│  └─ 审计清单/                可视化缺陷清单、UI 步骤清晰度审计、全量 UI 逐条打勾清单
└─ archive/                    归档只读区（历史/作废/搁置/旧格式；详见 archive/README.md）
   ├─ README.md                归档清单、状态与旧路径映射
   ├─ reports/                 17 份历史方案/报告/评审材料/旧基线 JSON
   ├─ cases/                   早期 22 条 API/UI 用例草稿
   └─ requirements/HT/         早期 9 条结构化需求 R-HT-001~009
```

## 日常怎么用

- **先判状态**：查阅 `INDEX.md`；`archive/` 内文件只作历史留痕，不作现行业务口径或测试依据。
- **现行交付**：最终方案 `reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md`（正文 V2.3）；最终用例 `cases/formal/` + `cases/unit/` + `cases/contract/` + `cases/generated/`（执行以 YAML 为准），人读版 `reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md` 为查阅配套。
- **改口径 / 查裁决**：在对应 `reports/模块方案/` 落地场景正文，`reports/海天一期测试方案_V4_20261217.md` §0 同步裁决登记；需求真源同步 `SOURCE-OF-TRUTH.md`；规则同步 `rules/RULES.yaml`。
- **用例规范**：见 `CONVENTIONS.md` 与正式方案 §9.1（`layer: ui`、终态断言、oracle `spec`/`rule`/`exploratory`）；2026-12-30 定稿对齐与 V1.3 整改可用 `tools/align_cases_20261230.mjs`、`tools/align_unit_contract_20261230.mjs`、`tools/remediate_v13_*.mjs`、`tools/validate_cases_20261230.mjs`、`tools/audit_gemini_report.mjs`、`tools/gen_human_readable_cases.mjs`。
- **追溯**：每条用例有 `source`，每条断言有 `oracle`；无出处标 `exploratory`，不计通过率。
- **工具**：`tools/selfcheck_haitian.py`、`tools/export_haitian_cases.py` 仅检查/导出 `archive/` 早期资产（历史工具，既有 ERR 残留不代表现行用例质量）；现行用例校验由评审方工具（未跟踪，见 `INDEX.md` §3）执行。
- **归档**：现行文件被取代时先在顶部加「已被取代」声明，再 `git mv` 至 `archive/reports/` 并在 `archive/README.md` 登记，不删除、保留 git 历史。

## 维护责任

- 需求 `status: confirmed` 与用例 `maturity: baseline` 只能由测试负责人合并。
- 任何改动走 git commit；本库不存账号口令、密钥、个人敏感信息。
