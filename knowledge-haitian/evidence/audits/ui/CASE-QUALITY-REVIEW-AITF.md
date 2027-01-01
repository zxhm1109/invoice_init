# 知识库用例内容质量评审

- 时间：2026-12-29T05:37:29.511Z
- 用例总数：2906｜分层：{"ui":331,"api":575,"unit":2000}
- 问题标记频次：{"PENDING_OR_EXPLORATORY_ORACLE":44,"UNRESOLVED_DECISION":43,"SINGLE_ASSERTION":1326,"ROUTES_EMPTY":114,"ORACLE_RULE_DRAFT":27,"EXEC_EMPTY":11,"STATUS_DRAFT":11}
- 待裁决/探索性 oracle：44｜exec 为空：11｜routes 为空：114
- 后端接口 547 个，API 契约用例 575 条，未覆盖接口 0 个
- 前端路由 189 条，路由覆盖缺口 0 条
- 场景四类矩阵：{"ui":{"正向":98,"异常反向":193,"边界":86,"鉴权安全":28},"api":{"异常反向":560,"边界":10,"正向":12,"鉴权安全":11},"unit":{"异常反向":18,"正向":1975,"边界":9,"鉴权安全":3}}｜场景缺口：[]
- 历史失败反推候选：81 条（近 12 轮 FAIL 用例，评审时逐条裁决是否补用例/修执行器/记产品缺陷）

## 场景四类覆盖缺口（layer × 缺失场景）


## 历史失败反推候选（缺陷 → 补充用例/执行器修复/产品缺陷归档）

- [RQ-20261229-411] GEN-UT-003（unit）规则 BuCodeEnum.WT（meaning）口径核查
- [RQ-20261229-411] GEN-UT-006（unit）规则 Contract.tradeModeBuCode.required（required）口径核查
- [RQ-20261229-411] GEN-UT-007（unit）规则 ContractOrder.baseDiff.requiredWhenBasePrice（required）口径核
- [RQ-20261229-411] GEN-UT-008（unit）规则 ContractOrder.domainCode.sameInOneContract（meaning）口径核查
- [RQ-20261229-411] GEN-UT-009（unit）规则 StockAllocate.crossStock.required（required）口径核查
- [RQ-20261229-411] GEN-UT-010（unit）规则 StockAllocate.buCode.limited（enum）口径核查
- [RQ-20261229-411] GEN-UT-011（unit）规则 StockAllocate.outNum.stockCap（required）口径核查
- [RQ-20261229-411] GEN-UT-012（unit）规则 StockAllocate.location.requiredWhenEnabled（required）口径核查
- [RQ-20261229-411] GEN-UT-013（unit）规则 StockAllocate.invalid.preOutboundOnly（meaning）口径核查
- [RQ-20261229-411] GEN-UT-014（unit）规则 StockAllocate.inTransit.transitOnlyWhileMoving（meaning）口径
- [RQ-20261229-411] GEN-UT-015（unit）规则 StockAllocate.complete.autoOnFullReceipt（meaning）口径核查
- [RQ-20261229-411] GEN-UT-016（unit）规则 StockAllocate.location.sameWarehouseChange（meaning）口径核查
- [RQ-20261229-411] GEN-UT-017（unit）规则 StockAllocate.quantity.change（meaning）口径核查
- [RQ-20261229-411] GEN-UT-018（unit）规则 Contract.tradeModeBuCode.orthogonal（meaning）口径核查
- [RQ-20261229-411] GEN-UT-019（unit）规则 Contract.tradeModeBuCode.comboBlock（meaning）口径核查
- [RQ-20261229-411] GEN-UT-020（unit）规则 Contract.contractNo.format（format）口径核查
- [RQ-20261229-411] GEN-UT-021（unit）规则 Contract.contractNo.autoWhenOurTemplate（meaning）口径核查
- [RQ-20261229-411] GEN-UT-022（unit）规则 Contract.contractNo.seqPerDayCompanyDirection（meaning）口径核
- [RQ-20261229-411] GEN-UT-023（unit）规则 Contract.paymentMethod.supplement（enum）口径核查
- [RQ-20261229-411] GEN-UT-024（unit）规则 StockOut.buCode.sameTypeOnly（meaning）口径核查
- [RQ-20261229-411] GEN-UT-025（unit）规则 StockTypeEnum.2（enum）口径核查
- [RQ-20261229-411] GEN-UT-026（unit）规则 EnableStatusEnum.1（enum）口径核查
- [RQ-20261229-411] GEN-UT-027（unit）规则 UserTypeEnum.2（enum）口径核查
- [RQ-20261229-411] GEN-UT-029（unit）规则 CustomerTypeEnum.2（enum）口径核查
- [RQ-20261229-411] GEN-UT-030（unit）规则 PriceStatusEnum.valid（enum）口径核查
- [RQ-20261229-411] GEN-UT-031（unit）规则 PriceStatusEnum.2（enum）口径核查
- [RQ-20261229-411] GEN-UT-032（unit）规则 IsBlackEnum.1（enum）口径核查
- [RQ-20261229-411] GEN-UT-033（unit）规则 IsBlackEnum.2（enum）口径核查
- [RQ-20261229-411] GEN-UT-034（unit）规则 BrandAddDTO.name.required（required）口径核查
- [RQ-20261229-411] GEN-UT-035（unit）规则 CategoryAddDTO.brandIdList.required（required）口径核查
- [RQ-20261229-411] GEN-UT-036（unit）规则 CategoryAddDTO.futureCode.required（required）口径核查
- [RQ-20261229-411] GEN-UT-037（unit）规则 CurrencyAddDTO.iosNo.required（required）口径核查
- [RQ-20261229-411] GEN-UT-038（unit）规则 CustomerAddDTO.customerName.required（required）口径核查
- [RQ-20261229-411] GEN-UT-039（unit）规则 CustomerAddDTO.maxLength=256（maxLength）口径核查
- [RQ-20261229-411] GEN-UT-040（unit）规则 DomainAddDTO.name.required（required）口径核查
- [RQ-20261229-411] GEN-UT-041（unit）规则 ExchangeRateAddDTO.exchangeRate.required（required）口径核查
- [RQ-20261229-411] GEN-UT-042（unit）规则 GoodsAddDTO.brandId.required（required）口径核查
- [RQ-20261229-411] GEN-UT-043（unit）规则 GoodsAddDTO.categoryId.required（required）口径核查
- [RQ-20261229-411] GEN-UT-044（unit）规则 GoodsAddDTO.modelSpecIdList.required（required）口径核查
- [RQ-20261229-411] GEN-UT-045（unit）规则 GoodsAddDTO.modelSpecValue.required（required）口径核查

## 待裁决/探索性 oracle 清单

- TC-BL-001 系统自动生成账单与账单事件维度（cases/formal/TC-BL-001.yaml）
- TC-BL-009 多应付合并付款与付款申请单字段（cases/formal/TC-BL-009.yaml）
- TC-BL-014 收款流水同步导入/归集认领/应收台账一致性（cases/formal/TC-BL-014.yaml）
- TC-CT-004 TT 新增表单·选填与字典字段（付款方式/模板归属/定金释放方式/计量方法）（cases/formal/TC-CT-004.yaml）
- TC-CT-011 TT 新增·付款方式补齐（D/P、T/T、即期/远期信用证）（cases/formal/TC-CT-011.yaml）
- TC-CT-012 TT 新增·客户银行账户选择与全链路透传（待定 D-01）（cases/formal/TC-CT-012.yaml）
- TC-CT-015 草稿 TT·手动选模板生成未签署 PDF（待定 D-02）（cases/formal/TC-CT-015.yaml）
- TC-CT-031 定价·点价（不拆合同、回写定价量与加权均价）（待定 D-03）（cases/formal/TC-CT-031.yaml）
- TC-CT-035 点价追加保证金·部分点价只按已点价部分计算（待定 D-03）（cases/formal/TC-CT-035.yaml）
- TC-CT-041 基差多商品合同·期货合约一致性约束与基差必填（待定 D-37）（cases/formal/TC-CT-041.yaml）
- TC-CT-051 合同编号自动生成与手动修改（第 89 条·抬头/日期/品种/计数/方向五段）（cases/formal/TC-CT-051.yaml）
- TC-CU-001 客户档案手工导入与客户类型字段（cases/formal/TC-CU-001.yaml）
- TC-CU-002 交易所客商导入与字段集（cases/formal/TC-CU-002.yaml）
- TC-CU-006 授信账户导入/开立与关联客户主体多选（cases/formal/TC-CU-006.yaml）
- TC-CU-007 额度两级控制/授信核销与还款/并用额度拆分（cases/formal/TC-CU-007.yaml）
- TC-CU-008 预付额度导入维护与提货结算释放（cases/formal/TC-CU-008.yaml）
- TC-CU-020 客商主档新增（企业/个人）证件校验与开票默认规则（cases/formal/TC-CU-020.yaml）
- TC-CU-021 客商主档编辑·已有存量单据禁切换 customer_nature（企业↔个人）（cases/formal/TC-CU-021.yaml）
- TC-CU-028 客商联系人子表 dbb_contact 必填校验与提货指令手机号/地址复用（cases/formal/TC-CU-028.yaml）
- TC-CU-030 期初导入（客商 T02 / 银行账户 T01）正反向与唯一性校验（cases/formal/TC-CU-030.yaml）
- TC-CU-031 银行账户编辑·同归属账号唯一与外币账户（USD）及历史快照隔离（cases/formal/TC-CU-031.yaml）
- TC-DH-001 提货单新增（选择合同订单）·申请量锁定、提货方式带出与货款账单（待定 D-05）（cases/formal/TC-DH-001.yaml）
- TC-DH-008 结算两段流转/单价数量解耦/不支持再次结算（待定 D-07）（cases/formal/TC-DH-008.yaml）
- TC-DH-012 附件管理与提货单作废/作废级联拦截（待定 D-06）（cases/formal/TC-DH-012.yaml）
- TC-DH-013 回退逆流程与降级主链路（逐段回退、OA 关闭全链路）（待定 D-08）（cases/formal/TC-DH-013.yaml）
- TC-FP-010 套保流程与套保后能否提货（cases/formal/TC-FP-010.yaml）
- TC-IN-001 标准模板导入（蓝/红字）（cases/formal/TC-IN-001.yaml）
- TC-IN-003 进项发票自动匹配〔现有入口，待评审〕（cases/formal/TC-IN-003.yaml）
- TC-IN-004 蓝字开票申请新增（结多少开多少/分批）与封口时点（cases/formal/TC-IN-004.yaml）
- TC-IN-012 进项发票自动匹配入口与合入主分支口径〔待评审〕（cases/formal/TC-IN-012.yaml）
- TC-RG-008 RG-20 站内信/消息模板/标签（cases/formal/TC-RG-008.yaml）
- TC-ST-001 五维唯一键查询与逻辑垛位编码规则（cases/formal/TC-ST-001.yaml）
- TC-ST-002 在库口径勾稽与库存数 vs 仓库库存对账口径（cases/formal/TC-ST-002.yaml）
- TC-ST-006 统一库存变更单（场景 2~5）与保税完税税额校验（cases/formal/TC-ST-006.yaml）
- TC-ST-010 仓库停用拦截与归属（cases/formal/TC-ST-010.yaml）
- TC-ST-011 通用质检单（REQ-05-10）与批导模板（cases/formal/TC-ST-011.yaml）
- TC-ST-016 库存变更手动调拨入库一次全部入库（实入必填/库位/超额拦截 D-32）（cases/formal/TC-ST-016.yaml）
- TC-ST-021 盘点生效与并发出入库的账面数基准（盘点期间另有入库单生效，D-39）（cases/formal/TC-ST-021.yaml）
- TC-ST-022 库存变更同仓换库位与数量变更（场景编码与规则待定，D-40）（cases/formal/TC-ST-022.yaml）
- TC-SY-003 4 套 OA 流程与统一回调规律/降级路径为核心流程（cases/formal/TC-SY-003.yaml）
- TC-SY-004 SSO 免登跳转与验签字段（cases/formal/TC-SY-004.yaml）
- TC-SY-005 OA 对接路径（后置待联调）（cases/formal/TC-SY-005.yaml）
- TC-SY-006 OA 超时熔断/降级重试与转降级策略（待定观察项 D-29）（cases/formal/TC-SY-006.yaml）
- UT-DH-007 loss_num 磅差量与 2‰ 边界（分母待裁决）（cases/unit/UT-DH-007.yaml）

## 规则引用仍为 draft 的用例

- TC-CT-003：rule:Contract.tradeModeBuCode.required, rule:Contract.tradeModeBuCode.comboBlock, rule:Contract.tradeModeBuCode.comboBlock
- TC-CT-004：rule:Contract.paymentMethod.supplement, rule:Contract.paymentMethod.supplement
- TC-CT-005：rule:Contract.tradeModeBuCode.comboBlock, rule:Contract.tradeModeBuCode.required
- TC-CT-006：rule:Contract.tradeModeBuCode.comboBlock, rule:Contract.tradeModeBuCode.comboBlock
- TC-CT-008：rule:ContractOrder.baseDiff.requiredWhenBasePrice
- TC-CT-009：rule:BuCodeEnum.WT, rule:BuCodeEnum.WT
- TC-CT-010：rule:DeliveryMethodEnum.valid, rule:DeliveryMethodEnum.valid
- TC-CT-011：rule:Contract.paymentMethod.supplement, rule:Contract.paymentMethod.supplement
- TC-CT-041：rule:ContractOrder.baseDiff.requiredWhenBasePrice
- TC-CT-051：rule:Contract.contractNo.format, rule:Contract.contractNo.seqPerDayCompanyDirection, rule:Contract.contractNo.seqPerDayCompanyDirection, rule:Contract.contractNo.autoWhenOurTemplate
- TC-CU-009：rule:GroupAddDTO.groupName.required
- TC-CU-010：rule:CustomerAddDTO.customerName.required, rule:CustomerTypeEnum.valid
- TC-CU-012：rule:IsBlackEnum.1
- TC-MD-009：rule:StockTypeEnum.valid
- TC-MD-011：rule:CategoryAddDTO.futureCode.required
- TC-MD-013：rule:GoodsAddDTO.categoryId.required
- TC-MD-017：rule:ExchangeRateAddDTO.exchangeRate.required
- TC-MD-018：rule:BuCodeEnum.valid, rule:Contract.paymentMethod.supplement
- TC-ST-012：rule:StockAllocate.complete.autoOnFullReceipt
- TC-ST-013：rule:StockAllocate.invalid.preOutboundOnly
- TC-ST-015：rule:StockAllocate.inTransit.transitOnlyWhileMoving
- TC-ST-016：rule:StockAllocate.complete.autoOnFullReceipt
- TC-ST-017：rule:StockAllocate.complete.autoOnFullReceipt, rule:StockAllocate.inTransit.transitOnlyWhileMoving
- TC-ST-018：rule:StockAllocate.invalid.preOutboundOnly
- TC-ST-019：rule:StockAllocate.crossStock.required, rule:StockAllocate.buCode.limited, rule:StockAllocate.outNum.stockCap, rule:StockAllocate.location.requiredWhenEnabled
- TC-ST-020：rule:StockAllocate.inTransit.transitOnlyWhileMoving, rule:StockAllocate.complete.autoOnFullReceipt, rule:StockAllocate.invalid.preOutboundOnly
- TC-WL-009：rule:LogisticsAddDTO.companyName.required

## 覆盖缺口（前端路由）


## 覆盖缺口（后端接口）
