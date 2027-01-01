# 海天恒创 CTRM 一期 UT / API / UI 全量真实执行测试报告（勘误重测版）

- 最终轮次：`RQ-20261226-010`（`WAIT_REPORT_REVIEW`）
- 执行时间：2026-12-26 16:49–16:53（GMT+8）
- 被测环境：`haitian-full`｜web `http://public.inner.ai-xinke.com/trial-ctrm`｜api `http://public.inner.ai-xinke.com/trial-ctrm-api`｜DB `haitian-ctrm@192.168.1.20:3306`｜**ERP 关闭**
- 真源：`qa/knowledge-haitian`（知识库）+ `qa/caselib`（执行器）+ `repos/ctrm-backend` / `repos/ctrm-frontend`（源码）
- 证据：
  - AITF 78 份用例证据：`qa/knowledge-haitian/campaigns/RQ-20261226-010/2-execute/evidence/`
  - UI 套件清单与逐用例证据：`F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib/reports/ui/aitf-haitian-RQ-20261226-010/`（`manifest.json`、`evidence/*.json`、`ui/*.png`）
  - 报告内嵌过程截图副本：`docs/evidence/ui/`（13 张，SHA256 与原始证据一致）

---

## 〇、勘误：此前 UI 层测错对象，已作废并重测

**用户指出的问题成立。** 上一版报告（`RQ-20261226-002`）中的 UI 结果并非海天项目，而是甲农（CTRM 通用版）环境：

| 核对项 | 旧版 `RQ-20261226-002` UI（错误） | 本版 `RQ-20261226-010` UI（正确） |
|---|---|---|
| profile | `ctrm-full`（甲农） | `haitian-full`（海天） |
| 前端 | `http://public.inner.efunong.com/ctrm-base-01` | `http://public.inner.ai-xinke.com/trial-ctrm` |
| 数据库 | `jianong-ctrm@192.168.1.20:3306` | `haitian-ctrm@192.168.1.20:3306` |
| 用例目录 | `cases/`（含 `delivery_flow.mjs`） | `cases-haitian/`（海天自建流程） |
| ERP | `layers.erp=true`，`qa.mjs seed` 调 `http://192.168.1.34:11006/erp` 生成提货单 | **`layers.erp=false` / `systems.ERP.enabled=false`，不调用任何 ERP 接口** |
| 提货单口径 | `source=1` ERP 下游推送单 `4824` | 海天 CTRM 自建提货单入口（知识库 `TC-DH-001`） |
| 浏览器登录态 | `raw/uistate/logged.json`（domain `public.inner.efunong.com`） | `raw/uistate/haitian_logged.json`（domain `public.inner.ai-xinke.com`） |

**结论**：旧报告中的 `UI-DL-ERP-SYNC`（ERP 创建提货单并同步 CTRM，单号 `4824`）及 `UI-CT-*` 6 条均为甲农环境产物，与海天无关，已全部作废，不得作为海天结论引用。旧证据 `UI-DL-ERP-SYNC-seed.json` 中明确记录 `ERP: http://192.168.1.34:11006/erp`、`CTRM DB: jianong-ctrm@192.168.1.20:3306`，是本次勘误的直接依据。

### 防串台硬改造（代码级）

1. `qa/caselib/tools/ui/run.mjs`：海天档强制校验 `profile=haitian-full`、`db=haitian-ctrm`、`web/api=ai-xinke.com`、`layers.erp=false`、`systems.ERP.enabled=false`、`--cases=cases-haitian`；任一不符直接抛错。环境身份写入 `manifest.json.environment`。
2. `qa/knowledge-haitian/steps/impls/ui_suite.mjs`：子进程显式注入 `CASELIB_PROFILE=haitian-full`，同步 `raw/haitian_auth.json` 到独立 `haitian_logged.json`（海天域名），产出后复核 `manifest.environment`，证据目录按轮次隔离 `aitf-haitian-<campaignId>`。
3. `qa/caselib/config/caselib.config.json`：`haitian-full` 开启 `layers.ui=true`、保持 `layers.erp=false`，`web` 修正为 `http://public.inner.ai-xinke.com/trial-ctrm`，`uiStateFile` 独立为 `raw/uistate/haitian_logged.json`。
4. 甲农/ERP 用例（`tools/ui/cases/delivery_flow.mjs` 等）在海天档下不可加载，`qa.mjs seed` 不再被海天 UI 套件调用。

---

## 一、完成结论

**全量测试已真实执行完成，零停机、零跳过、零未完成。** AITF 受控执行 78 条用例（全部 `executed`，`halted: null`），真实驱动 UT / API / UI 三层：32 条 UT 公式 61 个断言 + 6 个方法级 node:test + 44 条 API 用例 + 4 条海天真实浏览器 UI 用例。

| 层级 | AITF 用例数 | 裁决 |
|---|---:|---|
| UT（公式 32 + 方法级 1） | 33 | 33 PASS / 0 DEFECT / 0 FAIL / 0 BLOCKED |
| API（真实接口 + DB 断言） | 44 | 23 PASS / 16 DEFECT / 3 FAIL / 2 BLOCKED |
| UI（真实 Chrome 套件入口，海天自建） | 1 | 1 PASS（套件内 4 条逐条结果见下：2 PASS / 2 FAIL，均为真实产品/配置缺陷） |
| **合计** | **78** | **57 PASS / 16 DEFECT / 3 FAIL / 2 BLOCKED** |

> 口径说明：PASS/DEFECT/FAIL/BLOCKED 为**被测系统真实裁决**，非测试执行状态；非 PASS 不改写为 PASS。UI 套件入口用例按证据契约判定「完整执行并落盘」，套件内 2 条 FAIL 如实披露。

### 1.1 UI 真实浏览器逐条结果与测试单据（4 条）

| 用例 | 名称 | 裁决 | 断言 | 测试单据号 | 单据类型 / DB 真源 | 截图 |
|---|---|---|---|---|---|---|
| `HT-UI-HOME` | 海天 CTRM 首页登录态与项目边界（无 ERP 入口） | PASS | 3/3 | `CDS34DP2261226455` | 合同 · `dbt_contract.id=239472` | `evidence/ui/HT-UI-HOME.png` |
| `HT-UI-CT-PUR-LIST` | 海天采购合同列表查询与 DB 真源一致性 | PASS | 3/3 | `CDS34DP1261226018` | 采购合同 · `dbt_contract.id=239462`（数量 100，状态 5） | `evidence/ui/HT-UI-CT-PUR-LIST.png` |
| `HT-UI-DL-PUR-ENTRY` | 海天采购提货单自建入口（无 ERP 来源，TC-DH-001） | **FAIL** | 4/5 | `LDS34DP2261225004` | 提货单 · `dbt_contract_delivery.id=5178`（库内既有单据，用于真源核验；非本轮创建） | `evidence/ui/HT-UI-DL-PUR-ENTRY.png` |
| `HT-UI-CT-PUR-CREATE` | 海天采购一口价合同 UI 真实提交 | **FAIL** | 2/6 | `REQ:4aa32d3504fa:HT-UI-CT-PUR-CREATE` | 未产出业务单据（证据指纹单号）；前端校验/「仓库不存在」阻拦提交，`tradeTicket/save` 请求数 0 | `evidence/ui/HT-UI-CT-PUR-CREATE.png` |

**逐用例证据指纹（最终截图 SHA256）**

| 用例 | 截图 SHA256 | 逐用例证据 JSON |
|---|---|---|
| `HT-UI-HOME` | `52dd16f8d33e324513d437d7c5baadb835909d9dc32c01420c8c5780e289d8c5` | `evidence/HT-UI-HOME.json` |
| `HT-UI-CT-PUR-LIST` | `f95a965d9981e616bf37f1d0406bf1a87493749fa38972983062e2fa0c109150` | `evidence/HT-UI-CT-PUR-LIST.json` |
| `HT-UI-DL-PUR-ENTRY` | `3c33d7a71687df28416269abe64bb7fc7f66939dd2f47e3052ccca4441d80f1a` | `evidence/HT-UI-DL-PUR-ENTRY.json` |
| `HT-UI-CT-PUR-CREATE` | `55dd72f430ebb60f6e29ea2f23b48c18914dfe556f7047b3d70be6738c46045e` | `evidence/HT-UI-CT-PUR-CREATE.json` |

> 上表 JSON 路径相对于 `F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib/reports/ui/aitf-haitian-RQ-20261226-010/`。每条记录含 `ticket`、`assertions`、`requests`（真实网络请求）、`netErrors`、`screenshot`、`shot_sha256`。

---

## 二、UI 过程截图（13 张，全部真实浏览器截取）

### 2.1 `HT-UI-HOME` · 登录态与项目边界

![HT-UI-HOME 海天首页](evidence/ui/HT-UI-HOME-entry.png)

![HT-UI-HOME 用例终态截图（对应 SHA256）](evidence/ui/HT-UI-HOME.png)

### 2.2 `HT-UI-CT-PUR-LIST` · 采购合同列表查询（查询前 / 查询结果）

![HT-UI-CT-PUR-LIST 列表加载](evidence/ui/HT-UI-CT-PUR-LIST-form.png)

![HT-UI-CT-PUR-LIST 按真源合同号查询命中](evidence/ui/HT-UI-CT-PUR-LIST-result.png)

![HT-UI-CT-PUR-LIST 用例终态截图（对应 SHA256）](evidence/ui/HT-UI-CT-PUR-LIST.png)

### 2.3 `HT-UI-DL-PUR-ENTRY` · 海天自建提货单入口（真实缺陷截图）

![HT-UI-DL-PUR-ENTRY 采购提货单列表](evidence/ui/HT-UI-DL-PUR-ENTRY-list.png)

![HT-UI-DL-PUR-ENTRY 自建提货单创建页（页面顶部 SQL 异常）](evidence/ui/HT-UI-DL-PUR-ENTRY-create.png)

![HT-UI-DL-PUR-ENTRY 用例终态截图（对应 SHA256）](evidence/ui/HT-UI-DL-PUR-ENTRY.png)

> 缺陷原文（见上方截图）：`Error querying database. Cause: java.sql.SQLSyntaxErrorException: Unknown column 'back_to_back_json' in 'field list'`，发生在 `/delivery/purchase/delivery/create?type=create` 页面加载时（后端 SQL 与 `haitian-ctrm` 表结构不一致）。海天自建提货单入口存在，但页面加载即报后端 SQL 异常，故本条记 FAIL。

### 2.4 `HT-UI-CT-PUR-CREATE` · 采购一口价合同创建（表单 / 商品行 / 填写后 / 提交结果）

![HT-UI-CT-PUR-CREATE 打开合同创建弹窗](evidence/ui/HT-UI-CT-PUR-CREATE-form.png)

![HT-UI-CT-PUR-CREATE 滚动到合同商品区](evidence/ui/HT-UI-CT-PUR-CREATE-goods-dialog.png)

![HT-UI-CT-PUR-CREATE 已选商品并填写单价数量（顶部「仓库不存在」提示）](evidence/ui/HT-UI-CT-PUR-CREATE-filled.png)

![HT-UI-CT-PUR-CREATE 点击提交后结果](evidence/ui/HT-UI-CT-PUR-CREATE-result.png)

![HT-UI-CT-PUR-CREATE 用例终态截图](evidence/ui/HT-UI-CT-PUR-CREATE.png)

> 说明：已自动带出保证金比例 10%、选择海天真源商品 `张家港,喜盈盈,45%,片65kg`（`dbb_goods.id=282`）、单价 1000 × 数量 5 = 合同金额 5000；但选商品后页面提示「仓库不存在」，点击提交未发出 `tradeTicket/save` 请求（请求数 0），未生成业务单据。该问题按真实结果记 FAIL，保留完整截图与网络留痕供研发定位。

---

## 三、非 PASS 明细（21 条 API + 2 条 UI，均为被测环境真实缺陷）

| 用例 | 层级 | 裁决 | 关键证据摘要 |
|---|---|---|---|
| TC-CT-003 | API | DEFECT | 缺买卖双方等负向必填未拦截（leakedCount=2） |
| TC-CT-006 | API | DEFECT | 14 组非法业务组合全部未拦截且落库 |
| TC-CT-007 / 008 / 009 | API | DEFECT | 合同数量/价格/内贸 exchangeCode 等必填缺失未拦截 |
| TC-CT-016 | API | DEFECT | TT commit 后合同未正常生效（contractStatus=1） |
| TC-CT-017 / 019 | API | BLOCKED | 依赖 TC-CT-016（门禁 `DEPENDENCY_NOT_MET`） |
| TC-CT-021 | API | FAIL | 撤销后 TT 状态 2→6、合同状态 7 未变 |
| TC-CT-022 / 025 / 033 | API | DEFECT | commit 404 / examine 505，下游合同与订单未生成 |
| TC-CT-029 / 032 | API | FAIL | 换月 TT 保存失败（404） |
| TC-CT-031 | API | DEFECT | takeEffect 401/404，价格单数量未同步 |
| TC-CT-040 | API | DEFECT | commit 505，合同/订单/付款单均未生成 |
| TC-CT-050 | API | DEFECT | 并发重复提交均返回成功，存在重复合同风险 |
| TC-FP-003 / 005 / 006 / 009 | API | DEFECT | 定价申请 dealType 落库异常、定价处理 505/401、commitDistributeNew 未生成定价 TT |
| `HT-UI-DL-PUR-ENTRY` | UI | FAIL | 提货单创建页后端 SQL：`Unknown column 'back_to_back_json'` |
| `HT-UI-CT-PUR-CREATE` | UI | FAIL | 「仓库不存在」+ 前端校验阻断，`tradeTicket/save` 未发出 |

非 PASS 的完整请求/响应与 DB 快照见 `qa/knowledge-haitian/campaigns/RQ-20261226-010/2-execute/evidence/*.json`。

---

## 四、平台回归与复现命令

| 命令 | 结果 |
|---|---|
| `node --test` | 61 / 61 通过 |
| `bash tests/walkthrough.sh` | EXIT=0 |
| `PYTHONPATH=platform <python> -m pytest -q platform` | 72 passed |
| `python platform/start_local.py --check-only` | `ok: true` |
| `node bin/aitf.mjs doctor --root=.../qa/knowledge-haitian` | `ok: true` |

```bash
# 海天 UI 套件身份自检（只读，不触发业务写）
cd F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib
CASELIB_PROFILE=haitian-full node -e "const c=require('./config/caselib.config.json').profiles['haitian-full']; console.log({db:c.db.database,web:c.systems.CTRM.web,erp:c.layers.erp,enabled:c.systems.ERP.enabled})"

# AITF 轮次产物复核
cd F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/ai-test-framework
node bin/aitf.mjs doctor --root=F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/knowledge-haitian
```
