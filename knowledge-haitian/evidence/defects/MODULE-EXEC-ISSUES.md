# 逐模块执行问题核对清单

- 生成时间：2026-12-29T13:34:18.653Z｜轮次数：9
- 合计：用例 547｜PASS 272｜FAIL 52｜BLOCKED 223｜证据复用 0

## 模块执行汇总

| 模块 | 轮次 | 用例 | PASS | FAIL | BLOCKED | 复用率 | 耗时 | 结论 |
|---|---|---:|---:|---:|---:|---:|---:|---|
| FP | RQ-20261229-9201-FP | 47 | 28 | 17 | 2 | 0% | 238.7s | 闸门闭环 |
| RG | RQ-20261229-9202-RG | 12 | 0 | 0 | 12 | 0% | 189.9s | 闸门闭环 |
| WL | RQ-20261229-9203-WL | 24 | 6 | 0 | 18 | 0% | 280.2s | 闸门闭环 |
| IN | RQ-20261229-9204-IN | 44 | 19 | 2 | 23 | 0% | 613.4s | 闸门闭环 |
| DH | RQ-20261229-9205-DH | 60 | 20 | 11 | 29 | 0% | 501.5s | 闸门闭环 |
| CU | RQ-20261229-9206-CU | 77 | 54 | 4 | 19 | 0% | 451.9s | 需核对 |
| BL | RQ-20261229-9207-BL | 84 | 50 | 5 | 29 | 0% | 689.9s | 闸门闭环 |
| ST | RQ-20261229-9208-ST | 73 | 35 | 2 | 36 | 0% | 1243.2s | 闸门闭环 |
| SY | RQ-20261229-9209-SY | 126 | 60 | 11 | 55 | 0% | 573.6s | 闸门闭环 |

## 问题聚类（按模块与根因）

| 模块 | 根因聚类 | 数量 | 代表用例 | 实测证据摘录 |
|---|---|---:|---|---|
| BL | 规则出处仅文档/裁决，待业务确证 | 27 | TC-BL-004, TC-BL-008, TC-BL-012, TC-BL-001, TC-BL-002, TC-BL-003… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="部分核销→核销中、付满→已核销、余额/额度实时扣减归还、保证金与授信并用分别记录金额；定金＝保证金，货款账单不自动抵扣、核销时自动算好抵扣额带入且支持人工修改（可抵可不抵）、抵扣额"）；按不伪造 PASS 原则判未确证 |
| BL | 其他执行偏离 | 6 | API-R1-007, API-SEC-003, GEN-API-400, GEN-API-403, TC-E2E-04, TC-E2E-06 | http=200 code=0 msg=处理成功 |
| BL | UI 路由/菜单权限不可达 | 1 | API-BL-001 | http=401 code=404 msg=No message available |
| CU | 规则出处仅文档/裁决，待业务确证 | 19 | TC-CU-003, TC-CU-001, TC-CU-002, TC-CU-004, TC-CU-005, TC-CU-006… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="客户可归属集团支撑集团级授信；本地仅维护业务线保证金参数；停用后不可用于新合同/提货/资金/发票、存量不受影响；黑白名单生效、下游单据客商选择器范围受控"）；按不伪造 PASS 原则判未确证 |
| CU | UI 路由/菜单权限不可达 | 2 | API-CU-001, API-R1-003 | http=401 code=404 msg=No message available |
| CU | 其他执行偏离 | 2 | GEN-API-067, GEN-API-072 | 请求=POST /huanghe/customerBusiness/update?id=-999999999&__aitf_probe=__AITF_PROBE_NOT_EXIST__ body={} -> HTTP=200 code=0 rejected=false probeArtifact=false 无脏写=t |
| DH | 规则出处仅文档/裁决，待业务确证 | 28 | TC-DH-004, TC-DH-005, TC-DH-006, TC-DH-001, TC-DH-002, TC-DH-003… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="A 审核通过后=待提货，生成货款账单 237331.20 元（11866.56×20）；B 提交后合同订单可提量 42.5→12.5 吨（A20+B10 双锁定）"）；按不伪造 PASS 原则判未确证 |
| DH | 其他执行偏离 | 11 | API-DH-001, UT-DH-001, UT-DH-002, UT-DH-003, UT-DH-004, UT-DH-005… | http=200 code=0 msg=处理成功 |
| DH | 环境/DB schema 与部署版本错位 | 1 | GEN-API-084 | 请求=GET /huanghe/deliveryAddress/select body=null 入参=无显式入参 -> HTTP=200 code=505 msg=
### Error querying database.  Cause: java.sql.SQLSyntaxErrorException: Table |
| FP | 执行器/接口规格未覆盖 | 15 | TC-FP-001, TC-FP-005, TC-FP-006, API-FP-001, TC-FP-002, TC-FP-003… | 页面可达=true；业务查询200=false；提示=[无] |
| FP | 其他执行偏离 | 2 | GEN-API-240, TC-FP-019 | 请求=POST /huanghe/trade/save?id=-999999999&__aitf_probe=__AITF_PROBE_NOT_EXIST__ body={} -> HTTP=200 code=0 rejected=false probeArtifact=false 无脏写=true 响应片段={"su |
| FP | 环境/DB schema 与部署版本错位 | 1 | GEN-API-443 | 请求=POST /huanghe/report/queryTrade body={} 入参=ReportQryDTO queryDTO -> HTTP=200 code=505 msg=
### Error querying database.  Cause: java.sql.SQLSyntaxErrorExcept |
| FP | 产品需求待裁决 | 1 | TC-FP-010 | 断言为需求待定（D-04），产品未裁决前不判通过或失败 |
| IN | 规则出处仅文档/裁决，待业务确证 | 22 | TC-IN-002, TC-IN-007, TC-IN-001, TC-IN-003, TC-IN-004, TC-IN-005… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="两级链为发票→提货订单→合同订单（非发票直接关联合同）；蓝字已收票量额＋、红字负数发票 −、支持匹配数量为负；部分分配/已分配状态正确；取消匹配回退量额；仅待分配可作废、已匹配须先"）；按不伪造 PASS 原则判未确证 |
| IN | 其他执行偏离 | 2 | API-IN-001, TC-E2E-07 | 进项模板导入与两级匹配的业务报文口径未在知识库 exec 登记 |
| IN | 环境/DB schema 与部署版本错位 | 1 | GEN-API-444 | 请求=POST /huanghe/report/queryFinance body={} 入参=ReportQryDTO queryDTO -> HTTP=200 code=505 msg=
### Error querying database.  Cause: java.sql.SQLSyntaxErrorExce |
| RG | 规则出处仅文档/裁决，待业务确证 | 12 | TC-RG-001, TC-RG-002, TC-RG-003, TC-RG-004, TC-RG-005, TC-RG-006… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="申请单与合同关联正确、状态流转草稿→提交→生效→改撤；生效前可改单/撤单并释放合同对应量；申请量≤合同可操作量；生效后合同 priced_num/priced_avg_unit_p"）；按不伪造 PASS 原则判未确证 |
| ST | 规则出处仅文档/裁决，待业务确证 | 34 | TC-ST-005, TC-ST-012, TC-ST-019, TC-ST-001, TC-ST-002, TC-ST-004… | dbs_stock_item 在库明细 0 行 |
| ST | 其他执行偏离 | 2 | API-R1-004, TC-ST-003 | stockType1→200/50001 stockType2→200/50001 stockType3→200/50001 stockType4→200/50001 stockType5→200/50001 |
| ST | 环境/DB schema 与部署版本错位 | 2 | API-ST-001, GEN-API-473 | http=401 code=404 |
| SY | 规则出处仅文档/裁决，待业务确证 | 50 | TC-A11Y-01, TC-A11Y-02, TC-A11Y-03, TC-A11Y-04, TC-A11Y-05, TC-A11Y-06… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=0次，真实响应=0条，断言原文="Tab/Shift+Tab/Enter/Esc 完成内贸现货 TT 创建，焦点可见且顺序与视觉一致：满足 WCAG 2.1 AA 判据"）；按不伪造 PASS 原则判未确证 |
| SY | 其他执行偏离 | 14 | API-R1-005, API-SEC-002, API-SEC-006, API-SY-102, GEN-API-410, GEN-API-415… | http=200 code=undefined msg= |
| SY | UI 路由/菜单权限不可达 | 2 | API-SEC-005, API-SY-001 | http=401 code=404 total=- |
| WL | 规则出处仅文档/裁决，待业务确证 | 16 | TC-WL-002, TC-WL-006, TC-WL-001, TC-WL-003, TC-WL-004, TC-WL-005… | 未在真实执行中取得可确证该字段/数值断言的证据（页面交互=1次，真实响应=4条，断言原文="关联保存成功，运单关联业务类型=提货订单且指向正确提货订单，运单显示该提货订单号"）；按不伪造 PASS 原则判未确证 |
| WL | 其他执行偏离 | 2 | API-WL-001, TC-WL-014 | 缺少「已提交运单」前置单据 |
