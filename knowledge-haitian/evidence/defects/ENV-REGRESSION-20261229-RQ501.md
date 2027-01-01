# 环境变更实证：RQ-20261229-501 执行期间外部迁移（2026-12-29）

## 结论

RQ-20261229-501（合同模块全量轮）执行期间，**测试环境被外部变更**：`dbt_contract_order` 于 **14:40:53（北京时间）被 DROP & RECREATE**（本轮 14:29 开跑，14:40 正处于 UI/UT 执行窗口），`dbb_business_bank_account` 于 **11:41** 迁移为 CR-008 新结构。部署后端仍为旧代码（实体引用 `refBizId`/旧列），导致**代码与库表版本错位**，合同创建链路整体不可用。

本轮 FAIL 53 条全部可归因，无平台误报：

| 根因 | 条数 | 证据 |
| --- | --- | --- |
| ① 后端旧代码查 `ref_biz_id`，库表已是 `owner_type/owner_id` 新结构 → 银行账户查询 505，合同/TT 创建链路阻断 | 25+ | `### Error querying database... Unknown column 'ref_biz_id' in 'field list'`（DbbBusinessBankAccountMapper）；TC-CT-030~051、TC-E2E-01/02/05、API-SEC-004、API-R1-001、GEN-DIR-001/002 |
| ② `dbt_contract_order` 14:40 重建后无 `split_num` 列 → UT 真实链路 SQL 全部失败 | 22 | `Unknown column 'o.split_num' in 'field list'`（UT-CT-001~022，assertions=0，error 即此） |
| ③ 既有产品缺陷（与上轮一致，非新回归） | 6 | GEN-API-168（`contractDelivery/save` 空报文 HTTP 200 且落库 id=5338）、GEN-API-313、TC-CT-049（export 401+JS_ERROR）、超量未拦截等 |

## 时间线（information_schema 实证）

| 时间（北京） | 事件 |
| --- | --- |
| 11:41 | `dbb_business_bank_account` 表迁移（新结构：owner_type/owner_id，无 ref_biz_type/ref_biz_id） |
| 14:29 | 本轮 RQ-20261229-501 开始执行（686 条全绑定） |
| 14:40:53 | `dbt_contract_order` 被 DROP & RECREATE（CREATE_TIME 实证），新结构无 split_num/reduced_num 等列 |
| 14:50 左右 | UT 链路 22 条开始批量失败（列缺失）；UI 建单步骤因银行账户 505 失败 |

## 与上轮（RQ-20261229-002，今晨）对比

- 002：PASS 671 / FAIL 14（14 条均为已裁决真实产品发现）
- 501：PASS 633 / FAIL 53 —— 新增 39 条 FAIL **全部**由上述外部环境变更引起；上轮 14 条产品发现中有 6 条本轮仍 FAIL（其余因前置链路被阻断未执行到），**0 条修复、0 条平台误报回归**。

## 建议（给开发/运维）

1. 部署与库表版本对齐：后端需发版兼容新库表（DbbBusinessBankAccountEntity 从 refBizId → ownerType/ownerId），或回滚库表迁移。
2. `contractDelivery/save` 空报文 200 且落库的校验回归需在上轮裁决清单中保留（GEN-API-168）。
3. 环境变更期间避免跑全量回归；本平台的执行期快照/表结构探测（information_schema 实证）可作为变更监控手段。
