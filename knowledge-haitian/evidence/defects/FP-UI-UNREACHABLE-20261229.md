# 期现模块 UI 页面不可达实证：菜单编码与前端路由错位（2026-12-29，RQ-20261229-503/504/505）

> **⚠️ 业务口径纠正（2026-12-29 19:10，用户明确）**：**「期现是指合同定价」，与 FTRM 域无关。**
> 本文档 503/504/505 三轮结论仅适用于 **FTRM 域页面**（V2.0 §2/§4.10 已明确 FTRM 整体移除、不作为回归对象），
> **不得据此判定「期现模块不可跑」**。正确映射：期现＝合同定价＝合同模块下「定价单」与「点转反申请单」
> （`/contract/{sale,purchase}/pricing`、`/contract/{sale,purchase}/reverse`，菜单 `N00002-1-04/05`、`N00002-2-04/05` 均 `is_deleted=0` 且与前端 `meta.unique` 一致）。
> 平台已同步修正：`MODULE_NAV.FP`、`fp_ui.mjs`、`kb_all_cases.mjs` 关键词及 `cases/formal/TC-FP-*.yaml` 的 `routes` 字段。
> 复核轮次见 `RQ-20261229-702`；错误映射轮次 `RQ-20261229-701` 已废弃。

## 结论（仅针对 FTRM 域，非期现/合同定价）

期现（FP）模块 19 条 UI 用例经专属执行器三轮真执行验证：**所有 FTRM 页面在部署环境均不可达**（侧边栏无链接、直连 404）。根因是**配置缺陷**而非执行器问题：

## 三轮实证

| 轮次 | 导航方式 | 结果 |
| --- | --- | --- |
| 503 | 直连 URL（无 history 回退兜底认知） | 全部 404 截图（`404错误！找不到网页`） |
| 504 | 直连 URL + 404 如实判定 | 19/19 无法到达 |
| 505 | 与合同套件同口径「顶部 tab + 侧边栏链接」（ui.nav） | 19/19 侧边栏链接不存在，兜底直连仍 404 |

## 源码级根因

前端动态路由按菜单编码过滤（`repos/ctrm-frontend/src/store/modules/permission.js` getAsyncRouter2：`routes.find(v => v.meta.unique == route.code)`），而 **`sys_menu` 中 FTRM 子树编码与前端路由 `meta.unique` 语义错位**：

| sys_menu（库） | 前端 ftrm.js unique（源码） |
| --- | --- |
| N00012-3 = 成交管理（url=futuresDeal） | N00012-3 = **定价管理**（pricingManger） |
| N00012-4 = 定价管理（url=pricingManger） | N00012-4 = **套保管理**（hedgingManger） |
| N00012-5 = 套保管理（url=hedgingManger） | N00012-5 = **成交管理**（deal/futuresDeal） |

菜单 code 命中的是错误的路由子树；且叶子菜单仅部分存在。实测结果：`/ftrm/strategy/plans`（期现申请）、`/ftrm/command/futures`（指令）、`/ftrm/deal/futuresDeal`（成交）、`/ftrm/pricingManger/pricingList`（定价）、`/ftrm/hedgingManger/hedgingList`（套保）**全部 404 或无侧边栏入口**。

## 影响

- 期现模块 19 条 UI 用例无法在页面层执行（真实导航+交互+落库取证全部被阻断）；API 层 27 条不受影响（25 PASS / 2 FAIL）。
- 该缺口同时解释了模块盘点轮（RQ-20261229-404）期现 UI 全 BLOCKED 的现象。

## 修复建议（给开发/运维）

1. 校正 `sys_menu` FTRM 子树编码与前端 `meta.unique` 一致（N00012-1 计划管理 / N00012-2 指令管理 / N00012-5 成交管理…），并补齐叶子菜单行（plans/futures/futuresDeal/pricingList/hedgingList/cashList）。
2. 菜单配置完成后，本平台 FP 专属执行器（`fp_ui.mjs`，含真源基差订单前置 68 条、AI 标记、逐断言证据判定）即可直接回归，无需改造。
