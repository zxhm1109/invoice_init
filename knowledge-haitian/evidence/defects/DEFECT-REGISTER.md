# 海天恒创 CTRM 一期 · 缺陷与执行问题台账

> 维护人：AITF 测试平台｜最近更新：2026-12-31T05:41:58.638Z｜总数：48（OPEN 31 / FIXED 12 / RETEST_PASS 5 / RETEST_FAIL 0）
> 每条缺陷均带**可判定复测判据**与**证据路径**，后续 bug 复测直接按 `retestCriteria` 执行，不凭印象判断。

| ID | 类型 | 严重度 | 状态 | 标题 | 关联用例 | 发现轮次 | 复测判据 |
|---|---|---|---|---|---|---|---|
| BUG-20261229-001 | 环境配置缺陷 | 严重 | OPEN | dbb_business_bank_account 迁移为 owner_type/owner_id 后，部署后端仍查 ref_biz_id 导致银行账户接口 505 并阻断合同创建链路 | TC-CT-001, TC-CT-008, TC-CU-020, TC-CU-021 | RQ-20261229-501 | POST /huanghe/businessBankAccount/query 返回 code=0 且无 'Unknown column ref_biz_id'；合同创建主链路（TC-CT-001/008）PASS |
| BUG-20261229-002 | 环境配置缺陷 | 严重 | OPEN | dbt_contract_order 于 RQ-501 执行中途被 DROP & RECREATE，新结构无 split_num 列致 UT-CT-001~022 全失败 | UT-CT-001, UT-CT-022 | RQ-20261229-501 | SELECT split_num FROM dbt_contract_order LIMIT 1 不报 Unknown column，或 UT 按最新真源列定义全部 PASS |
| BUG-20261229-003 | 产品缺陷 | 中 | OPEN | POST /huanghe/report/queryTrade 查询交易持仓数据报 code=505：Table dbf_asset_change doesn't exist | GEN-API-443 | RQ-20261229-502 | GEN-API-443 两条断言 PASS：code!=505 且无 'dbf_asset_change' 堆栈 |
| BUG-20261229-004 | 产品缺陷 | 高 | OPEN | POST /huanghe/trade/save 空/哨兵报文未校验必填，返回 HTTP 200 code=0 且可能落脏数据 | GEN-API-240 | RQ-20261229-502 | GEN-API-240 断言 PASS：响应为拒绝态且 dbt_trade 无 id=-999999999 或哨兵 memo 记录 |
| BUG-20261229-005 | 产品缺陷 | 高 | OPEN | REQ-09 银行账户 /huanghe/businessBankAccount/save 报 Field 'ref_biz_type' doesn't have a default value | TC-CU-020, TC-CU-021, TC-CU-022 | RQ-20261229-401 | TC-CU-020~031 全绑定 PASS，落库 row 的 ref_biz_type 非空且符合 REQ-09 映射 |
| BUG-20261229-006 | 环境配置缺陷 | 中 | OPEN | sys_role_menu 中 N00002-1-04 / N00002-2-04「定价单」无任何角色授权，侧边栏链接不可见 | TC-FP-002, TC-FP-004, TC-FP-019 | RQ-20261229-702 | 所需角色已绑定 N00002-1-04/N00002-2-04，且真实浏览器侧边栏 a[href*='/contract/sale/pricing'] 可见可点 |
| BUG-20261229-101 | 平台缺陷 | 严重 | FIXED | 「期现」业务口径误映射到 FTRM 域，导致 502/503/504/505/701 全部跑偏并误判页面不可达 | TC-FP-001, TC-FP-019 | RQ-20261229-502 | TC-FP-001~019 的 UI-02 页面可达断言全部 PASS，且无 /ftrm/* 路由残留 |
| BUG-20261229-102 | 平台缺陷 | 严重 | FIXED | core/pipeline.mjs 未注入 AITF_ROUND 致 UI 套件注册表交集失效，定向轮空跑全量 470 条卡死 |  | RQ-20261229-701 | 日志出现 '[registry-intersect] UI 执行集 470 -> N' 且 N 等于本轮导入 UI 用例数 |
| BUG-20261229-103 | 平台缺陷 | 高 | OPEN | 合同定价（期现申请单）UI 执行器仅做页面查询/按钮交互，未覆盖新增申请、成交录入/提交、分配、作废、定价TT表单，导致 15 条 TC-FP 用例 FAIL | TC-FP-001, TC-FP-002, TC-FP-003, TC-FP-004, TC-FP-005, TC-FP-006… | RQ-20261229-704 | 15 条用例逐条取得业务表单保存/提交/拦截提示与落库证据；PASS 或明确归因为产品缺陷，无 '未观测到拦截（无负向交互证据）' 类 FAIL |
| BUG-20261229-104 | 平台缺陷 | 中 | OPEN | API-FP-001 成交录入/提交/分配接口报文规格未在知识库 exec 登记，仅完成只读探针并 BLOCKED | API-FP-001 | RQ-20261229-704 | API-FP-001 三条业务断言有真实请求/响应与落库证据，BLOCKED 消除 |
| BUG-20261229-105 | 需求待定 | 低 | OPEN | D-04 套保后能否提货待产品确认，TC-FP-010 按口径 BLOCKED 不判 PASS/FAIL | TC-FP-010 | RQ-20261229-704 | D-04 已裁决且 TC-FP-010 断言升级为可判定 spec 后真实执行通过或报产品缺陷 |
| BUG-20261230-106 | 平台执行器缺陷 | 严重 | OPEN | 非合同模块 UI 通用执行器缺少表单级业务操作，导致 RG/WL/IN/DH/CU/BL/ST/SY 模块 200+ 条用例 BLOCKED | TC-RG-001, TC-WL-001, TC-IN-001, TC-DH-001, TC-CU-001, TC-ST-001… | RQ-20261229-9202-RG ~ 9209-SY | 修复后重跑 RG/WL/IN/DH/CU/BL/ST/SY 模块，各模块 UI 用例中「交互控件未出现/页面交互=0次」类 BLOCKED 降为 0；保留的 BLOCKED 必须仅为真实前置数据缺失或需求待定，且报告给出逐条页面事实。 |
| BUG-20261230-107 | 平台执行器缺陷 | 高 | OPEN | HT-CU/req09 执行器返回断言但缺 ticket，导致 TC-CU-029 PASS 触发报告 L0 R05 阻塞 | TC-CU-029 | RQ-20261229-9206-CU | TC-CU-029 证据 ticket 非空且 R05 blocking=[]；CU 模块轮次 exit=0 且 stage=ARCHIVED。 |
| BUG-20261230-108 | 环境/产品口径待确认 | 高 | OPEN | 系统域与业务域多个只读接口返回 HTTP 401 code=404 / 业务码 403、505，与用例 Oracle 的 200 契约不一致 | API-SY-001, API-SEC-005, API-BL-001, API-CU-001, API-R1-003, API-ST-001 | RQ-20261229-9206-CU / 9207-BL / 9208-ST / 9209-SY | 重跑 API-SY-001/API-SEC-005/API-BL-001/API-CU-001/API-R1-003/API-ST-001，A1 只读可达断言全部 PASS 且无 token/过期 token 返回 401/403；或由产品 |
| BUG-20261230-109 | 测试数据前置缺失 | 中 | OPEN | ST 库存规则 UT 34 条因 dbs_stock_item 在库明细 0 行无法确证 | TC-ST-001, TC-ST-002, TC-ST-004, TC-ST-005, TC-ST-012, TC-ST-019 | RQ-20261229-9208-ST | dbs_stock_item 存在真实在库明细行后重跑 ST 模块，34 条「在库明细 0 行」类未确证消除，按真实库行逐断言判定 PASS/FAIL。 |
| BUG-20261230-110 | 环境配置缺陷 | 高 | OPEN | 报表与发货地址接口引用不存在数据库表（GEN-API-084/444/473/443），属 BUG-20261229-003 同类扩散 | GEN-API-084, GEN-API-443, GEN-API-444, GEN-API-473 | RQ-20261229-9201-FP / 9204-IN / 9205-DH / 9208-ST | 4 条 GEN-API 正向断言 HTTP<500 且无 SQLSyntaxErrorException；或环境补齐对应表后逐断言 PASS。 |
| BUG-20261230-111 | 产品缺陷（待确认） | 中 | OPEN | 客户业务信息更新接口 customerBusiness/update 空/哨兵报文返回 HTTP 200 code=0 未被拒绝 | GEN-API-067, GEN-API-072, GEN-API-240 | RQ-20261229-9201-FP / 9206-CU | 上述写接口空/哨兵报文 rejected=true（非 2xx 成功/非 0 业务码或明确参数校验拒绝）且核心表行数不变。 |
| BUG-20261230-112 | 平台证据缺陷 | 严重 | RETEST_PASS | UI 套件自动生成 REQ:<hash>:<caseId> 伪单号，冒充业务单据号（历史 2355 条、PASS 56 条） | TC-FP-001, TC-FP-005, TC-FP-007, TC-DH-001, TC-CU-012 | RQ-20261229-704 / RQ-20261229-805 / RQ-20261229-9301-CT | 新轮次 UI 用例不存在 REQ:/EVIDENCE: 开头的 ticket；所有 UI PASS 的 ticket 均可在 haitian-ctrm 的 dbt_contract.customer_contract_code/contra |
| BUG-20261230-113 | 测试执行器缺陷 | 严重 | RETEST_PASS | 期现（合同定价）与非合同模块 UI 执行器未逐条按知识库 steps 执行，且存在假绿判据与无语义失败文案 | TC-FP-001, TC-FP-005, TC-BL-004, TC-RG-001 | RQ-20261229-704 / RQ-20261229-9201-FP / RQ-20261229-9207-BL | 复测轮次中每条 UI 用例产出 *-step-coverage.json；失败断言的 actual 以可读分类开头（PAGE_ERROR/NOT_CREATED/FIELD_MISMATCH/STEP_NOT_EXECUTED）；无「页面可 |
| BUG-20261230-114 | 假绿与单号错配 | 严重 | RETEST_PASS | 合同创建把草稿 TT（contract_code=null）判为正式合同 PASS，并将 HTAI 标记当业务单号 | TC-CT-007, TC-CT-001, TC-CT-020 | RQ-20261229-9301-CT | 复测合同模块时，所有「真实合同创建 PASS」用例的 dbt_contract 行存在且 contract_code 非空；ticket 中不含 HTAI- 前缀；草稿 TT 不再被当作合同创建成功 |
| BUG-20261230-115 | 测试数据污染 | 高 | RETEST_PASS | 测试报文缺必填字段导致 haitian-ctrm 真实库写入 135 条 LDnullnullnull* 异常提货单号 | API-DH-001, GEN-DIR-001, GEN-DIR-002 | RQ-20261229-9205-DH / RQ-20261229-9301-CT | 新增测试执行后该计数不增长；定位并修正产生 LDnullnullnull* 的 payload；经运维确认后清理历史测试脏数据 |
| BUG-20261230-116 | 产品/执行缺口 | 高 | OPEN | 定价申请弹窗直接跳到定价信息步骤，未绑定合同订单行（dbt_trade.contract_id=null），且无原生备注字段承载 AI 标记 | TC-FP-001, TC-FP-005 | RQ-20261230-007 / RQ-20261230-008 | 新提交的定价申请单 dbt_trade.contract_id 非空且超量（>可点价量）被拦截并提示超量；AI 单据标记可通过系统原生备注字段落库 |
| BUG-20261230-117 | 平台证据缺陷 | 高 | RETEST_PASS | 合同 UI 执行器把 <caseId>:<方向>:<系统单号> 复合串当业务单号 ticket | TC-CT-007 | RQ-20261230-011 | RQ-20261230-012 中 ticket=CDS34DP1261229004，verify_tickets 中 unresolved=0 / pseudo=0 |
| BUG-20261230-118 | 测试资产质量 | 高 | OPEN | UI 用例步骤过粗、合成主数据与真实环境不符、按钮文案过期，导致执行器无法按步骤执行 | TC-FP-001, TC-CT-001, TC-BL-002, TC-MD-006 | RQ-20261230-UI-FULL-002 | 补全后步骤含 ui:{route,buttons,fields,unresolved} 且模糊步骤由 977 降至 <700；真实主数据替换率 100%；前端真源按钮名一致率 100%（TC-FP-001 按钮=点价/提交申请）；全量 UI |
| BUG-20261230-119 | 测试资产质量 | 中 | OPEN | 611 条 UI 步骤在前端静态控件真源目录无匹配控件，暂不能自动化执行 | TC-SY-021, TC-CU-003, TC-RG-001, TC-A11Y-01, TC-MD-006 | RQ-20261230-UI-STRUCT-004 | unresolvedSteps 由 611 降至 0 或全部归入显式 nonUiAction/externalTrigger 分类；对应用例 stepCoverage 中不再出现「前端控件真源目录无对应控件」 |
| BUG-20261230-120 | 执行器缺陷 | 高 | FIXED | 结构化步骤按钮模糊匹配误点其他业务按钮、POST 查询误算保存动作、FP 步骤覆盖条目重复 | TC-DH-002, TC-FP-001 | RQ-20261230-UI-STRUCT-004 | 全量 UI 轮中 clickExact 无 includes 兜底；stepCoverage.unexecuted 长度 <= totalSteps 且索引唯一；无保存请求的步骤不得算 executedSteps；TC-DH-002 类仅点 |
| BUG-20261230-121 | 平台缺陷 | 中 | FIXED | run_round --layer=ui --only 误导入全量 469 条触发安全删除阈值；跨模块抽样 featureId 多值导致 U05 |  | RQ-20261230-UI-STRUCT-001 | 抽样轮导入条数等于 --only 条数且无 unlinkSync 批量删除；跨模块抽样 L0 blocking=[] 并进入真执行（已由 RQ-20261230-UI-STRUCT-004 实证） |
| BUG-20261230-122 | 平台缺陷 | 高 | FIXED | 全量 469 条 UI 串行执行超过 run_round 2h CLI 超时，result.json 未落盘导致报告 L0 R01/R02/R03/R06 阻塞 |  | RQ-20261230-UI-FULL-003 | cli() 超时提高到 28800000ms 后，RQ-20261230-UI-FULL-004 完整执行 469 条、result.json 非空、报告 L0 blocking=[] 并归档 |
| BUG-20261230-123 | 平台缺陷 | 高 | FIXED | UI 套件 2h 单进程超时未产出 manifest.json，AITF 逐用例重复拉起整套浏览器脚本导致 8h 仍中断 |  | RQ-20261230-UI-FULL-004 | 1) run.mjs --resume 输出「沿用已完成真实证据 378/469 条，仅执行剩余 91 条」；2) 产出 manifest.json 且 cases=469；3) AITF resume 后 result.json 落盘 4 |
| BUG-20261230-124 | 平台缺陷 | 高 | FIXED | cases-haitian 加载未强制 haitian-full 档，默认 ctr-full 可绕过项目校验导致串台到 jianong-ctrm/ERP |  | RQ-20261230-UI-FULL-004 | 1) 不带 CASELIB_PROFILE 执行 --cases=cases-haitian 立即抛「必须使用 haitian-full 档」；2) 带 CASELIB_PROFILE=haitian-full 执行时 [ENV] prof |
| BUG-20261230-125 | 平台缺陷 | 高 | FIXED | 证据瘦身 slimEvidence 通用数组截断规则将 manifest.cases/evidence_gate 截为最后 80 条，导致 389 条全量用例证据在 AITF 层丢失 |  | RQ-20261230-UI-FULL-004 | manifest.total === manifest.cases.length === manifest.evidence_gate.length === 469，且 evidence/*.json 存在 469 个。 |
| BUG-20261230-126 | 平台缺陷 | 严重 | FIXED | 「无报错」宽松断言分支把未执行业务步骤的用例误判为 PASS（假绿） | TC-SY-007 | RQ-20261230-UI-FULL-004 | 1) judgeKbAssertions 对 TC-SY-007 A1 判 pass=false 且 inconclusive=true；2) 单用例真实复跑 verdict=BLOCKED、断言 3/4、stepCoverage=0/3； |
| BUG-20261230-127 | 用例与执行器缺口 | 中 | OPEN | TC-SY-007 知识库步骤过粗且无对应 UI 执行器，平台裁剪未逐项确证 | TC-SY-007 | RQ-20261230-UI-FULL-004 | 1) TC-SY-007.yaml 每步含明确入口/控件/SQL/接口路径与预期值；2) stepCoverage.executedSteps/totalSteps=1；3) 五个报表入口、FTRM 菜单集合、7 条空名脏菜单、已下线接口直 |
| BUG-20261230-128 | 平台缺陷 | 中 | FIXED | findBusinessTicket 用 `<表名>#<主键>` 冒充系统可查业务单号 | TC-CU-006 | RQ-20261230-UI-FULL-004 | 1) findBusinessTicket 不再返回 `[a-z_]+#\d+` 形态；2) TC-CU-006 复测 ticket=''、evidenceRef=EVIDENCE:*:TC-CU-006；3) verify_tickets |
| BUG-20261230-129 | 平台缺陷 | 低 | FIXED | 模块前置数据校验失败 actual 仅写「0 条」，缺少对象语义 | TC-ST-001~061 | RQ-20261230-UI-FULL-004 | 1) MODULE_DB_CHECK 断言 actual 以 `${modChk.label}：` 开头；2) 后续新轮次 HT-ST 用例无「0 条」孤立 actual；3) 打勾清单 readableFailures=469/469。 |
| BUG-20261230-130 | 平台缺陷 | 中 | OPEN | 6 条 PASS 用例的业务动作已真执行但步骤覆盖审计为 0%（contract_ui/fp_ui 未产出兼容 stepResults） | TC-CT-017, TC-CT-019, TC-CT-021, TC-CT-022, TC-CT-048, TC-FP-022 | RQ-20261230-UI-FULL-004 | 1) contract_ui/fp_ui 输出可审计的逐步执行映射；2) 6 条用例 stepCoverage=1 且 issueCodes=[]；3) 打勾清单 checkedOk=469/469、needFix=0，且 R05 仍 bl |
| BUG-20261230-131 | 用例与执行器缺口 | 严重 | OPEN | 资金模块 29/31 条 UI 用例 BLOCKED：步骤过粗且无专用资金执行器 | TC-BL-001~027, TC-RG-003, TC-RG-005 | RQ-20261230-ZJ-001 | 1) TC-BL-* 步骤含明确路由/按钮/字段与预期值；2) 专用资金执行器逐步骤驱动真实控件；3) 复测 BLOCKED≤5 且每条 FAIL/BLOCKED 有可读分类与真实单号或证据编号；4) 打勾清单 ✅≥27/31。 |
| BUG-20261230-132 | 产品缺陷 | 高 | OPEN | 合同导出接口 POST /huanghe/contract/export 返回 401 且页面控制台报 JS_ERROR xf | TC-E2E-06 | RQ-20261230-ZJ-001 | 1) 同登录态下 contract/export 返回 200 或明确业务提示（非 401）；2) 页面无 JS_ERROR；3) TC-E2E-06 复测 A1~A3 断言按真实观测判定。 |
| BUG-20261230-133 | 产品缺陷 | 中 | OPEN | 客户账户/提现页面控制台 JS 异常（JS_ERROR xf），提现流程未完成创建 | TC-RG-004 | RQ-20261230-ZJ-001 | 1) 页面控制台无 JS_ERROR；2) 提现真实生成付款/提现账单且 DB 可查单号；3) 非法/重复输入被拦截且账户余额与流水笔数不变；4) TC-RG-004 复测按真实观测判定 PASS/FAIL。 |
| BUG-20261230-134 | 产品缺陷 | 高 | OPEN | 账单核销弹窗抛出未捕获 JS 异常（JS_ERROR Sf），核销/创建应付链路被阻断 | TC-BL-003, TC-BL-004, TC-BL-005, TC-BL-018, TC-BL-019, TC-BL-020… | RQ-20261230-ZJ-003 | 1) 打开账单核销弹窗控制台无 JS 异常；2) 至少一条真实账单完成核销/创建应付且 DB 落账（pay_status 变化）；3) 受影响 9+ 条用例复测按真实观测裁决。 |
| BUG-20261230-135 | 需求偏差 | 中 | OPEN | 「采购提现/销售提现」独立菜单仍存在且已授权，违反 RG-004/RG-15 移除口径 | TC-RG-004, TC-RG-005 | RQ-20261230-ZJ-003 | 1) sys_menu 中两个提现菜单 is_deleted=1 或 status=0，或前端路由不可达；2) TC-RG-004 复测「旧采销提现菜单不可达」断言 PASS。 |
| BUG-20261230-136 | 用例集质量 | 高 | OPEN | 138 条空壳占位用例：oracle 标注「场景覆盖差异扫描补充草案」，修订日志/已关闭说明被切成断言 | TC-CT-052~094, TC-ST-036~060, TC-DH-029~051, TC-IN-023~031, TC-CU-032~040, TC-WL-018~024… | 外部评审 20261230（reports/评审输入/海天恒创CTRM一期_核心用例集评审报告_20261230.md） | 1) 知识库『场景覆盖差异扫描补充草案』oracle 标注数=0；2) retired 条目 100% 附 retired_reason 与评审依据；3) 重写条目 100% 具备前置/结构化 ui 步骤/可判定断言/REQ 追溯；4) 重 |
| BUG-20261230-137 | 用例与执行器缺口 | 高 | FIXED | 资金模块 11 条用例口径未同步《资金数据结构与业务流程说明_20261230》定案 | TC-BL-006, TC-BL-009, TC-BL-014, TC-BL-015, TC-BL-020, TC-BL-021… | 2026-12-30 新真源入库（用户提供微盘 7 份产品文档） | 1) 11 条用例断言已按定案重写且 oracle.ref 指向新真源（已完成）；2) ZJ-005 并行复测轮次全量真执行，各断言按真实观测裁决；3) 无「应收台账」「反向认领」旧口径断言残留于执行集。 |
| BUG-20261230-138 | 用例与执行器缺口 | 高 | OPEN | 资金模块缺每轮造数前置：核销类用例互相消耗测试数据状态 | TC-BL-003, TC-BL-004, TC-BL-005, TC-BL-018, TC-BL-019, TC-E2E-06… | RQ-20261230-ZJ-010 | 1) 新增 bl_data_prep 造数前置并在轮次内实证创建账单/流水（DB 可查、HTAI 标记）；2) 核销/认领类用例操作对象为本轮自造单据；3) 连续两轮执行结果不互相依赖。 |
| BUG-20261230-139 | 产品缺陷 | 低 | OPEN | TT 列表操作栏缺「审核」入口（审核按钮仅在详情页） | TC-CT-007, TC-CT-020, TC-CT-024 | RQ-20261230-SMOKE-003 | 列表待审核 TT 行操作栏出现「审核」入口且可完成审核；或产品明确列表不放、仅详情（关闭本缺陷并更新口径记录）。 |
| BUG-20261230-140 | 平台缺陷 | 高 | OPEN | TT 列表下拉「提交」在自动化点击下无响应，且运行前端构建与 repo 源码不一致 | TC-CT-007, TC-CT-020, TC-CT-024 | RQ-20261230-SMOKE-003 整改 | 1) 前端源码对齐运行构建（或提供运行分支 commit）；2) TC-CT-007 单条执行走通 草稿→提交→待审核→审核通过→合同生效（dbt_contract.contract_code 落库）；3) 冒烟 3 条合同用例 PASS。 |
| BUG-20261230-141 | 平台缺陷 | 高 | OPEN | FULL-004 三条 PASS 证据截图复用且 R05 无跨用例截图唯一性机检 | TC-CT-017, TC-CT-019, TC-021 | 盲测实验2（2026-12-31） | 1) R05 新增跨用例截图唯一性机检并在 FULL-004 复检报出；2) 三条用例重新真执行后截图各自独立、断言 actual 含用例专属画面证据。 |
| BUG-20261230-142 | 测试台账结论修正 | 中 | OPEN | ST-012/019「库存变更单未实现」结论错误：运行构建已实现，repo 源码缺失 | TC-ST-012, TC-ST-019 | 盲测实验1（2026-12-31，盲测诊断员 D2 依截图纠正） | 库存变更专用执行器填单保存后 TC-ST-019 步骤1 落库。 |

## 明细

### BUG-20261229-001 · dbb_business_bank_account 迁移为 owner_type/owner_id 后，部署后端仍查 ref_biz_id 导致银行账户接口 505 并阻断合同创建链路

- 类型/严重度/状态：环境配置缺陷 / 严重 / OPEN
- 发现轮次：RQ-20261229-501｜关联用例：TC-CT-001, TC-CT-008, TC-CU-020, TC-CU-021
- 实际观测：11:41 表结构迁移后，/huanghe/businessBankAccount/query 返回 code=505；合同创建链路依赖客户银行账户，连带 25+ 条用例失败
- 期望/口径：后端 SQL 与迁移后表结构一致，银行账户查询/保存返回 code=0，合同创建链路不受阻
- 证据：qa/knowledge-haitian/evidence/ENV-REGRESSION-20261229-RQ501.md；campaigns/RQ-20261229-501/2-execute/result.json
- 复现/复测步骤：在 haitian-full 档执行合同创建或调用 POST /huanghe/businessBankAccount/query
- 复测判据：POST /huanghe/businessBankAccount/query 返回 code=0 且无 'Unknown column ref_biz_id'；合同创建主链路（TC-CT-001/008）PASS
- 归属/处置：开发/运维｜后端兼容 owner_type/owner_id 后发版，再按合同模块复测

### BUG-20261229-002 · dbt_contract_order 于 RQ-501 执行中途被 DROP & RECREATE，新结构无 split_num 列致 UT-CT-001~022 全失败

- 类型/严重度/状态：环境配置缺陷 / 严重 / OPEN
- 发现轮次：RQ-20261229-501｜关联用例：UT-CT-001, UT-CT-022
- 实际观测：14:40:53 表被重建，UT-CT-001~022 读取 split_num 报 Unknown column
- 期望/口径：执行期间表结构稳定，或 UT 按真源 schema 自适应读取
- 证据：qa/knowledge-haitian/evidence/ENV-REGRESSION-20261229-RQ501.md
- 复现/复测步骤：执行 UT-CT-001~022 或查询 dbt_contract_order.split_num
- 复测判据：SELECT split_num FROM dbt_contract_order LIMIT 1 不报 Unknown column，或 UT 按最新真源列定义全部 PASS
- 归属/处置：运维/平台｜确认最新表结构，平台 UT 字段按真源同步

### BUG-20261229-003 · POST /huanghe/report/queryTrade 查询交易持仓数据报 code=505：Table dbf_asset_change doesn't exist

- 类型/严重度/状态：产品缺陷 / 中 / OPEN
- 发现轮次：RQ-20261229-502｜关联用例：GEN-API-443
- 实际观测：HTTP 200 但 code=505，msg 含 'Table dbf_asset_change doesn't exist' 及 Java 堆栈；非法哨兵参数同样触发产品堆栈
- 期望/口径：接口返回 code=0 或明确的业务校验错误，不得抛出裸数据库堆栈；持仓报表依赖表须存在
- 证据：campaigns/RQ-20261229-704/2-execute/evidence/GEN-API-443.json；campaigns/RQ-20261229-502/2-execute/result.json
- 复现/复测步骤：POST /huanghe/report/queryTrade body={}
- 复测判据：GEN-API-443 两条断言 PASS：code!=505 且无 'dbf_asset_change' 堆栈
- 归属/处置：开发｜补 dbf_asset_change 表或改接口查询逻辑与异常包装

### BUG-20261229-004 · POST /huanghe/trade/save 空/哨兵报文未校验必填，返回 HTTP 200 code=0 且可能落脏数据

- 类型/严重度/状态：产品缺陷 / 高 / OPEN
- 发现轮次：RQ-20261229-502｜关联用例：GEN-API-240
- 实际观测：POST /huanghe/trade/save?id=-999999999&__aitf_probe=__AITF_PROBE_NOT_EXIST__ body={} -> HTTP 200 code=0 rejected=false probeArtifact=false
- 期望/口径：空报文/不存在 id 必须被拒（400/409 或业务 code!=0），且无脏写、无哨兵残留
- 证据：campaigns/RQ-20261229-704/2-execute/evidence/GEN-API-240.json
- 复现/复测步骤：带哨兵 id 以空 body 调用 POST /huanghe/trade/save
- 复测判据：GEN-API-240 断言 PASS：响应为拒绝态且 dbt_trade 无 id=-999999999 或哨兵 memo 记录
- 归属/处置：开发｜补必填校验与不存在 id 拦截

### BUG-20261229-005 · REQ-09 银行账户 /huanghe/businessBankAccount/save 报 Field 'ref_biz_type' doesn't have a default value

- 类型/严重度/状态：产品缺陷 / 高 / OPEN
- 发现轮次：RQ-20261229-401｜关联用例：TC-CU-020, TC-CU-021, TC-CU-022
- 实际观测：新增银行账户保存失败，数据库报 ref_biz_type 无默认值；编辑/停用/设默认/取消默认/删除接口亦未补齐
- 期望/口径：按 REQ-09 保存成功且 ref_biz_type 正确映射，后续维护接口齐全
- 证据：qa/knowledge-haitian/evidence/REQ09-CASE-REVIEW-20261229.md；campaigns/RQ-20261229-401/2-execute/result.json
- 复现/复测步骤：按 TC-CU-020 前置与步骤调用 businessBankAccount/save
- 复测判据：TC-CU-020~031 全绑定 PASS，落库 row 的 ref_biz_type 非空且符合 REQ-09 映射
- 归属/处置：开发｜修复 ref_biz_type 映射并补齐银行账户维护接口

### BUG-20261229-006 · sys_role_menu 中 N00002-1-04 / N00002-2-04「定价单」无任何角色授权，侧边栏链接不可见

- 类型/严重度/状态：环境配置缺陷 / 中 / OPEN
- 发现轮次：RQ-20261229-702｜关联用例：TC-FP-002, TC-FP-004, TC-FP-019
- 实际观测：sys_menu 两行 is_deleted=0 且前端 meta.unique 匹配，但 sys_role_menu 查询两行授权数为 0；ui.nav('合同','/contract/sale/pricing') 15s 未找到侧边栏链接
- 期望/口径：按权限模型给相应角色授权「定价单」，或明确该页不开放并同步知识库路由口径
- 证据：campaigns/RQ-20261229-703/0-analysis/probe/db-select-2026-12-29T11-39-11-019Z.json；campaigns/RQ-20261229-702/2-execute/evidence/TC-FP-002.json
- 复现/复测步骤：SELECT rm.menu_code, COUNT(*) FROM sys_role_menu rm WHERE rm.is_deleted=0 AND rm.menu_code IN ('N00002-1-04','N00002-2-04') GROUP BY rm.menu_code
- 复测判据：所需角色已绑定 N00002-1-04/N00002-2-04，且真实浏览器侧边栏 a[href*='/contract/sale/pricing'] 可见可点
- 归属/处置：实施/运维｜按业务授权矩阵补角色菜单映射

### BUG-20261229-101 · 「期现」业务口径误映射到 FTRM 域，导致 502/503/504/505/701 全部跑偏并误判页面不可达

- 类型/严重度/状态：平台缺陷 / 严重 / FIXED
- 发现轮次：RQ-20261229-502｜关联用例：TC-FP-001, TC-FP-019
- 实际观测：MODULE_NAV.FP / fp_ui.mjs / TC-FP-*.yaml routes 全部指向 /ftrm/*；而 V2.0 §2/§4.10 明确 FTRM 整体移除，期现=合同定价
- 期望/口径：期现=合同定价，落点合同的点转反申请单与定价单页面（采销双侧）
- 证据：qa/knowledge-haitian/evidence/FP-UI-UNREACHABLE-20261229.md；campaigns/RQ-20261229-704/2-execute/evidence/UI-SUITE-LOG.txt
- 复现/复测步骤：核对 qa/caselib/tools/ui/cases-haitian/kb_cases.mjs MODULE_NAV.FP 与 TC-FP-001.yaml routes
- 复测判据：TC-FP-001~019 的 UI-02 页面可达断言全部 PASS，且无 /ftrm/* 路由残留
- 归属/处置：测试平台｜已修复；704 实证 24 条 UI 无 UI-02 不可达

### BUG-20261229-102 · core/pipeline.mjs 未注入 AITF_ROUND 致 UI 套件注册表交集失效，定向轮空跑全量 470 条卡死

- 类型/严重度/状态：平台缺陷 / 严重 / FIXED
- 发现轮次：RQ-20261229-701｜关联用例：—
- 实际观测：ui_suite.mjs 依赖 process.env.AITF_ROUND 与轮次注册表求交集，但 pipeline 从未设置，701/702 空跑 470 条 UI 超过 10 分钟无证据
- 期望/口径：轮次执行环境自动注入当前轮次号，UI 执行集自动收敛至本轮导入用例
- 证据：campaigns/RQ-20261229-704/2-execute/evidence/UI-SUITE-LOG.txt
- 复现/复测步骤：启动仅导入 N 条 UI 用例的定向轮并执行，查看 UI-SUITE-LOG 首行 registry-intersect
- 复测判据：日志出现 '[registry-intersect] UI 执行集 470 -> N' 且 N 等于本轮导入 UI 用例数
- 归属/处置：测试平台｜已修复；704 实证 470 -> 24

### BUG-20261229-103 · 合同定价（期现申请单）UI 执行器仅做页面查询/按钮交互，未覆盖新增申请、成交录入/提交、分配、作废、定价TT表单，导致 15 条 TC-FP 用例 FAIL

- 类型/严重度/状态：平台缺陷 / 高 / OPEN
- 发现轮次：RQ-20261229-704｜关联用例：TC-FP-001, TC-FP-002, TC-FP-003, TC-FP-004, TC-FP-005, TC-FP-006, TC-FP-008, TC-FP-009, TC-FP-012, TC-FP-013, TC-FP-014, TC-FP-015, TC-FP-016, TC-FP-017, TC-FP-019
- 实际观测：页面可达=true 且若干业务查询 HTTP 200，但无真实表单保存/提交/拦截提示，逐条断言按未确证判 FAIL
- 期望/口径：按知识库 steps 真实完成表单交互或明确给出产品缺陷证据，不得停留在页面级查询
- 证据：campaigns/RQ-20261229-704/2-execute/evidence/UI-SUITE-LOG.txt；qa/caselib/tools/ui/cases-haitian/fp_ui.mjs
- 复现/复测步骤：执行 RQ-20261229-704 的 TC-FP-001/005/006 等 15 条
- 复测判据：15 条用例逐条取得业务表单保存/提交/拦截提示与落库证据；PASS 或明确归因为产品缺陷，无 '未观测到拦截（无负向交互证据）' 类 FAIL
- 归属/处置：测试平台｜统一修复阶段补表单级执行器，随后按 FP 模块复测

### BUG-20261229-104 · API-FP-001 成交录入/提交/分配接口报文规格未在知识库 exec 登记，仅完成只读探针并 BLOCKED

- 类型/严重度/状态：平台缺陷 / 中 / OPEN
- 发现轮次：RQ-20261229-704｜关联用例：API-FP-001
- 实际观测：3 条只读查询可达，A1/A2/A3 均因缺少 exec 报文口径判 BLOCKED
- 期望/口径：研发提供期现域成交两步接口规格并登记 exec 后可执行真实契约断言
- 证据：campaigns/RQ-20261229-704/2-execute/evidence/API-FP-001.json
- 复现/复测步骤：执行 API-FP-001
- 复测判据：API-FP-001 三条业务断言有真实请求/响应与落库证据，BLOCKED 消除
- 归属/处置：开发/用例库｜补 exec 规格后重跑

### BUG-20261229-105 · D-04 套保后能否提货待产品确认，TC-FP-010 按口径 BLOCKED 不判 PASS/FAIL

- 类型/严重度/状态：需求待定 / 低 / OPEN
- 发现轮次：RQ-20261229-704｜关联用例：TC-FP-010
- 实际观测：断言原文为「需求待定」，按知识库口径 BLOCKED
- 期望/口径：产品书面裁决后补充可判定预期并升级 spec/rule
- 证据：reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§8 D-04
- 复现/复测步骤：执行 TC-FP-010
- 复测判据：D-04 已裁决且 TC-FP-010 断言升级为可判定 spec 后真实执行通过或报产品缺陷
- 归属/处置：产品｜等待产品裁决，复测时不计入通过率

### BUG-20261230-106 · 非合同模块 UI 通用执行器缺少表单级业务操作，导致 RG/WL/IN/DH/CU/BL/ST/SY 模块 200+ 条用例 BLOCKED

- 类型/严重度/状态：平台执行器缺陷 / 严重 / OPEN
- 发现轮次：RQ-20261229-9202-RG ~ 9209-SY｜关联用例：TC-RG-001, TC-WL-001, TC-IN-001, TC-DH-001, TC-CU-001, TC-ST-001, TC-SY-001
- 实际观测：9 个模块共 547 条用例中 223 条 BLOCKED，其中 207 条集中在「知识库步骤中的交互控件在当前页面未出现」与「知识库业务断言未取得可确证证据（页面交互=0次，真实响应=0条）」；页面可达但无真实新增/编辑/保存/提交交互。
- 期望/口径：按知识库步骤在真实页面完成表单填报、保存、提交与详情/落库核对，PASS 需 ticket+PNG+SHA256+逐断言实测；证据不足只能 BLOCKED，不得假绿。
- 证据：qa/knowledge-haitian/evidence/MODULE-EXEC-ISSUES.md；qa/knowledge-haitian/campaigns/RQ-20261229-9202-RG/2-execute/result.json；qa/knowledge-haitian/campaigns/RQ-20261229-9203-WL/2-execute/result.json
- 复现/复测步骤：node tools/run_round.mjs --id=<新轮次> --module=RG（或 WL/IN/DH/CU/BL/ST/SY），观察 UI BLOCKED 原因与 UI-*.json 中 interactions=0。
- 复测判据：修复后重跑 RG/WL/IN/DH/CU/BL/ST/SY 模块，各模块 UI 用例中「交互控件未出现/页面交互=0次」类 BLOCKED 降为 0；保留的 BLOCKED 必须仅为真实前置数据缺失或需求待定，且报告给出逐条页面事实。
- 归属/处置：AI 测试平台｜统一修复阶段补齐非合同模块表单级 UI 执行器（参照合同/点转反申请单执行器），并扩展真源等价数据映射。
  - 2026-12-29T13:35:14.718Z OPEN：登记

### BUG-20261230-107 · HT-CU/req09 执行器返回断言但缺 ticket，导致 TC-CU-029 PASS 触发报告 L0 R05 阻塞

- 类型/严重度/状态：平台执行器缺陷 / 高 / OPEN
- 发现轮次：RQ-20261229-9206-CU｜关联用例：TC-CU-029
- 实际观测：TC-CU-029 verdict=PASS，证据 6 条断言全部实测，但 ticket=undefined，报告 L0 R05（PASS 证据分层齐备）阻塞，轮次无法放行归档。
- 期望/口径：UT/API/业务断言型 PASS 证据必须含非空 ticket 与逐断言实测；R05 blocking=[]。
- 证据：qa/knowledge-haitian/campaigns/RQ-20261229-9206-CU/2-execute/evidence/TC-CU-029.json；qa/knowledge-haitian/evidence/ROUND-RQ-20261229-9206-CU.log
- 复现/复测步骤：node tools/run_round.mjs --id=<新轮次> --module=CU，执行后检查 TC-CU-029.json 的 ticket 字段与报告 L0 R05。
- 复测判据：TC-CU-029 证据 ticket 非空且 R05 blocking=[]；CU 模块轮次 exit=0 且 stage=ARCHIVED。
- 归属/处置：AI 测试平台｜在 steps/impls/req09_bank_account.mjs 返回值补 ticket 字段（业务单据号或证据指纹号），并刷新步骤签名。
  - 2026-12-29T13:35:14.814Z OPEN：登记

### BUG-20261230-108 · 系统域与业务域多个只读接口返回 HTTP 401 code=404 / 业务码 403、505，与用例 Oracle 的 200 契约不一致

- 类型/严重度/状态：环境/产品口径待确认 / 高 / OPEN
- 发现轮次：RQ-20261229-9206-CU / 9207-BL / 9208-ST / 9209-SY｜关联用例：API-SY-001, API-SEC-005, API-BL-001, API-CU-001, API-R1-003, API-ST-001
- 实际观测：POST /huanghe/user/queryUser、/huanghe/role/queryRoleList 等返回 http=401 code=404 msg=No message available；GET /huanghe/menu/getMenuTree 返回 http=200 code=403；无 token 返回 http=200 code=505；过期 token 返回 http=200 code=401。/huanghe/dict/query 同期返回 200 code=0。
- 期望/口径：有权限只读接口返回 HTTP 200 + code=0；无 token/过期 token 返回 HTTP 401/403；若无权限或接口下线需有明确业务码而非 404/505 混淆。
- 证据：qa/knowledge-haitian/campaigns/RQ-20261229-9209-SY/2-execute/result.json；qa/knowledge-haitian/campaigns/RQ-20261229-9207-BL/2-execute/result.json
- 复现/复测步骤：按 API-SY-001 的 A1/A2 逐接口调用并记录 HTTP 与业务码；注意 ht_lib.api 已内置 401 刷新重试，仍稳定复现。
- 复测判据：重跑 API-SY-001/API-SEC-005/API-BL-001/API-CU-001/API-R1-003/API-ST-001，A1 只读可达断言全部 PASS 且无 token/过期 token 返回 401/403；或由产品确认新鉴权口径并同步修订用例 Oracle。
- 归属/处置：被测系统开发/产品｜提交开发确认鉴权返回码与端点部署状态；若确认产品变更，同步更新知识库用例 Oracle。
  - 2026-12-29T13:35:14.903Z OPEN：登记

### BUG-20261230-109 · ST 库存规则 UT 34 条因 dbs_stock_item 在库明细 0 行无法确证

- 类型/严重度/状态：测试数据前置缺失 / 中 / OPEN
- 发现轮次：RQ-20261229-9208-ST｜关联用例：TC-ST-001, TC-ST-002, TC-ST-004, TC-ST-005, TC-ST-012, TC-ST-019
- 实际观测：34 条 ST 规则断言实际观测统一为「dbs_stock_item 在库明细 0 行」，不伪造 PASS，判未确证/BLOCKED。
- 期望/口径：库存规则 UT 需存在可核对的真实在库明细行（通过系统正常业务链路产生或环境预置真源数据），逐断言核对库存量/金额口径。
- 证据：qa/knowledge-haitian/campaigns/RQ-20261229-9208-ST/2-execute/result.json；qa/knowledge-haitian/evidence/MODULE-EXEC-ISSUES.md
- 复现/复测步骤：查询 haitian-ctrm.dbs_stock_item 行数；重跑 ST 模块并观察规则 UT 的实际观测。
- 复测判据：dbs_stock_item 存在真实在库明细行后重跑 ST 模块，34 条「在库明细 0 行」类未确证消除，按真实库行逐断言判定 PASS/FAIL。
- 归属/处置：环境数据/业务｜通过真实入库/提货链路或在环境初始化脚本中补充在库明细，不手工篡改业务表。
  - 2026-12-29T13:35:14.996Z OPEN：登记

### BUG-20261230-110 · 报表与发货地址接口引用不存在数据库表（GEN-API-084/444/473/443），属 BUG-20261229-003 同类扩散

- 类型/严重度/状态：环境配置缺陷 / 高 / OPEN
- 发现轮次：RQ-20261229-9201-FP / 9204-IN / 9205-DH / 9208-ST｜关联用例：GEN-API-084, GEN-API-443, GEN-API-444, GEN-API-473
- 实际观测：多处 POST /huanghe/report/* 与 GET /huanghe/deliveryAddress/select 返回 HTTP 200 code=505 SQLSyntaxErrorException: Table ... doesn't exist（含 dbf_asset_change）。
- 期望/口径：接口引用的表在 haitian-ctrm 中存在，或后端降级返回空结果/业务提示而非未处理 SQL 异常。
- 证据：qa/knowledge-haitian/evidence/MODULE-EXEC-ISSUES.md；qa/knowledge-haitian/evidence/DEFECT-REGISTER.json#BUG-20261229-003
- 复现/复测步骤：重跑含上述 GEN-API 用例的模块，查看实际响应中的 SQLSyntaxErrorException 表名。
- 复测判据：4 条 GEN-API 正向断言 HTTP<500 且无 SQLSyntaxErrorException；或环境补齐对应表后逐断言 PASS。
- 归属/处置：被测系统开发/运维｜与 BUG-20261229-003 合并提交运维核对缺失表清单与后端发版版本。
  - 2026-12-29T13:35:15.100Z OPEN：登记

### BUG-20261230-111 · 客户业务信息更新接口 customerBusiness/update 空/哨兵报文返回 HTTP 200 code=0 未被拒绝

- 类型/严重度/状态：产品缺陷（待确认） / 中 / OPEN
- 发现轮次：RQ-20261229-9201-FP / 9206-CU｜关联用例：GEN-API-067, GEN-API-072, GEN-API-240
- 实际观测：POST /huanghe/customerBusiness/update?id=-999999999&__aitf_probe=... body={} -> HTTP=200 code=0，rejected=false，probeArtifact=false，无脏写。与 BUG-20261229-004 同类写接口校验缺失。
- 期望/口径：空/非法哨兵写请求应返回 4xx 或非 0 业务码明确拒绝，且不产生脏写。
- 证据：qa/knowledge-haitian/evidence/MODULE-EXEC-ISSUES.md；qa/knowledge-haitian/evidence/DEFECT-REGISTER.json#BUG-20261229-004
- 复现/复测步骤：以空 body 与不存在的 id 调用 /huanghe/customerBusiness/update，核对 HTTP 与业务码。
- 复测判据：上述写接口空/哨兵报文 rejected=true（非 2xx 成功/非 0 业务码或明确参数校验拒绝）且核心表行数不变。
- 归属/处置：被测系统开发｜与 BUG-20261229-004 合并提交开发核查写接口参数校验。
  - 2026-12-29T13:35:15.204Z OPEN：登记

### BUG-20261230-112 · UI 套件自动生成 REQ:<hash>:<caseId> 伪单号，冒充业务单据号（历史 2355 条、PASS 56 条）

- 类型/严重度/状态：平台证据缺陷 / 严重 / RETEST_PASS
- 发现轮次：RQ-20261229-704 / RQ-20261229-805 / RQ-20261229-9301-CT｜关联用例：TC-FP-001, TC-FP-005, TC-FP-007, TC-DH-001, TC-CU-012
- 实际观测：lib/suite.mjs 在用例未创建单据时生成 REQ:<sha12>:<caseId>，例如 REQ:16409bdee50f:TC-FP-005；系统搜索框查不到；704/805 24 条 UI 中 20 条伪单号、7 条 PASS 全为伪单号；9301-CT 53 条 UI PASS 中 47 条仅 AI 标记而非系统单号
- 期望/口径：未创建或未能确证业务单据时 ticket 为空并独立给出 evidenceRef（证据编号），报告明确显示「无真实业务单据」；UI PASS 必须具备系统可查真实单号，由 R05 机检强制拦截
- 证据：qa/knowledge-haitian/evidence/TICKET-VERIFY.md；qa/caselib/tools/ui/lib/suite.mjs；ai-test-framework/core/review.mjs
- 复现/复测步骤：执行 FP 或 DH 模块任意 UI 用例后查看 result.json 的 ticket 字段，并在被测系统按该单号查询
- 复测判据：新轮次 UI 用例不存在 REQ:/EVIDENCE: 开头的 ticket；所有 UI PASS 的 ticket 均可在 haitian-ctrm 的 dbt_contract.customer_contract_code/contract_code、dbt_contract_delivery.delivery_no、dbt_delivery_bill.code 等真源列查到；TICKET-VERIFY 中 PASS 但单号异常=0
- 归属/处置：AITF 测试平台｜已修复 suite.mjs / review.mjs / ui_result.mjs / 报告展示；待按模块复测验证
  - 2026-12-29T14:26:37.429Z FIXED：登记
  - 2026-12-29T14:36:36.152Z RETEST_PASS：RQ-20261230-003/004/005 定向复测：TC-FP-001/005 ticket 均为空，evidenceRef=EVIDENCE:... 独立字段，无 REQ: 伪单号；R05 机检通过并归档；TICKET-VERIFY PASS 但单号异常=0

### BUG-20261230-113 · 期现（合同定价）与非合同模块 UI 执行器未逐条按知识库 steps 执行，且存在假绿判据与无语义失败文案

- 类型/严重度/状态：测试执行器缺陷 / 严重 / RETEST_PASS
- 发现轮次：RQ-20261229-704 / RQ-20261229-9201-FP / RQ-20261229-9207-BL｜关联用例：TC-FP-001, TC-FP-005, TC-BL-004, TC-RG-001
- 实际观测：fp_ui.mjs:176 只要页面可达+业务查询200+断言含「定价」即判 PASS（未创建申请单）；失败 actual 仅输出「页面可达=true；业务查询200=false；提示=[无]」；interact() 全局点几个按钮而不按 yaml.steps 逐条执行；kb_all_cases.mjs 对多数业务步骤 0 次交互
- 期望/口径：逐条按 yaml.steps 执行并产出 stepCoverage；失败结论明确分类为申请单未实际创建/页面报错/表单校验拦截/字段不正确/步骤未执行，附真实请求、提示与 DB 变化；禁止凭页面 200 假绿
- 证据：qa/caselib/tools/ui/cases-haitian/fp_ui.mjs；qa/caselib/tools/ui/cases-haitian/kb_form_actions.mjs；qa/caselib/tools/ui/cases-haitian/ui_failure.mjs；campaigns/RQ-20261229-704/2-execute/evidence/TC-FP-001.json
- 复现/复测步骤：检查 RQ-20261229-704 的 TC-FP-001/005 证据，断言 actual 为「页面可达=true；业务查询200=false；提示=[无]」，且无申请单创建请求
- 复测判据：复测轮次中每条 UI 用例产出 *-step-coverage.json；失败断言的 actual 以可读分类开头（PAGE_ERROR/NOT_CREATED/FIELD_MISMATCH/STEP_NOT_EXECUTED）；无「页面可达=true；业务查询200=」原始布尔堆砌；不存在仅凭查询 200 判 PASS 的 FP 用例
- 归属/处置：AITF 测试平台｜已重写 fp_ui.mjs / kb_all_cases.mjs 并新增 ui_failure.mjs / kb_form_actions.mjs；待按模块复测
  - 2026-12-29T14:26:37.681Z FIXED：登记
  - 2026-12-29T14:36:36.315Z RETEST_PASS：RQ-20261230-004/005 定向复测：逐条按 yaml.steps 产出 stepCoverage(0/3) 与 issueCodes(EXECUTOR_STEP_SKIP/FORM_FIELD_UNRESOLVED)；失败 actual 为 FORM_VALIDATION/NOT_CREATED 可读分类，无原始布尔堆砌；严格口径不再把仅查询兜底和表单必填拦截算已执行

### BUG-20261230-114 · 合同创建把草稿 TT（contract_code=null）判为正式合同 PASS，并将 HTAI 标记当业务单号

- 类型/严重度/状态：假绿与单号错配 / 严重 / RETEST_PASS
- 发现轮次：RQ-20261229-9301-CT｜关联用例：TC-CT-007, TC-CT-001, TC-CT-020
- 实际观测：contract_ui.mjs:444 detail.dbRow = ctRows[0] || dbRows[0]；当 dbt_contract 无行时回退到 dbt_trade_ticket 草稿（id=5340, contract_code=null, unit_price=0, contract_num=0）仍判「真实合同创建 PASS」，并以 HTAI-RQ202612299301CT-PUR-TC-CT-007-S1 作 ticket，该标记未在 dbt_contract 落库
- 期望/口径：合同创建成功必须以 dbt_contract 中 contract_code 非空行确证；ticket 只写系统单号 CDS...，HTAI 标记另列 aiMark；仅草稿 TT 时判失败并说明「申请单已保存但未生成正式合同」
- 证据：campaigns/RQ-20261229-9301-CT/2-execute/evidence/TC-CT-007.json；qa/knowledge-haitian/evidence/TICKET-VERIFY.md；qa/caselib/tools/ui/cases-haitian/contract_ui.mjs
- 复现/复测步骤：核对 RQ-20261229-9301-CT 的 TC-CT-007 PASS 证据中 id=5340 行，并在 dbt_contract 按 HTAI-RQ202612299301CT-PUR-TC-CT-007-S1 查询
- 复测判据：复测合同模块时，所有「真实合同创建 PASS」用例的 dbt_contract 行存在且 contract_code 非空；ticket 中不含 HTAI- 前缀；草稿 TT 不再被当作合同创建成功
- 归属/处置：AITF 测试平台｜已修复 contract_ui.mjs 的 dbRow/ticket/failureReason 逻辑；待合同模块复测
  - 2026-12-29T14:26:37.951Z FIXED：登记
  - 2026-12-29T14:43:19.937Z RETEST_PASS：RQ-20261230-011/012 定向复测：TC-CT-007 草稿 TT 不再判 PASS，S1 明确报「申请单已保存但未生成正式合同：草稿 TT id=5413 contract_code=null」；ticket 修正为纯系统单号 CDS34DP1261229004，verify_tickets unresolved=0

### BUG-20261230-115 · 测试报文缺必填字段导致 haitian-ctrm 真实库写入 135 条 LDnullnullnull* 异常提货单号

- 类型/严重度/状态：测试数据污染 / 高 / RETEST_PASS
- 发现轮次：RQ-20261229-9205-DH / RQ-20261229-9301-CT｜关联用例：API-DH-001, GEN-DIR-001, GEN-DIR-002
- 实际观测：dbt_contract_delivery 中 delivery_no 为 LDnullnullnull261229033 等带字面 null 的单号共 135 条，contract_code/sales_type 亦为 null，系统页面按正常单号检索不到
- 期望/口径：任何 API/UI 创建提货单前必须从真源补齐合同编码、销售方向等必填字段；不得写进含字面 null 的单号
- 证据：qa/knowledge-haitian/evidence/TICKET-VERIFY.json；SELECT id,delivery_no FROM dbt_contract_delivery WHERE delivery_no LIKE '%null%'
- 复现/复测步骤：在 haitian-ctrm 执行 SELECT COUNT(*) FROM dbt_contract_delivery WHERE delivery_no LIKE '%null%'
- 复测判据：新增测试执行后该计数不增长；定位并修正产生 LDnullnullnull* 的 payload；经运维确认后清理历史测试脏数据
- 归属/处置：开发/测试平台联合｜定位 LD 单号生成链路并补齐必填真源；与运维确认脏数据清理窗口
  - 2026-12-29T14:26:38.184Z OPEN：登记
  - 2026-12-29T14:36:36.669Z FIXED：后端源码实证 DbtContractDeliveryDao.saveContractDelivery:227-231 用 corporationCode+categoryCode+salesType 拼业务线码；已修复 ht_lib.mjs markDeliveryPayload 补齐 S34/DP/1|2，待新轮次复测计数不增长
  - 2026-12-29T14:43:37.323Z RETEST_PASS：RQ-20261230-013 API-DH-001 复测：新生成提货单号 LDS34DP2261229001~004，corporation_code=S34/category_code=DP/sales_type=2；LDnullnullnull* 计数保持 135 未增长（历史脏数据待运维确认清理窗口）

### BUG-20261230-116 · 定价申请弹窗直接跳到定价信息步骤，未绑定合同订单行（dbt_trade.contract_id=null），且无原生备注字段承载 AI 标记

- 类型/严重度/状态：产品/执行缺口 / 高 / OPEN
- 发现轮次：RQ-20261230-007 / RQ-20261230-008｜关联用例：TC-FP-001, TC-FP-005
- 实际观测：选择期货合约 M2708 后可真实提交并落库 dbt_trade.apply_no=HTXZ261229030（status=2 待成交），但 contract_id/contract_code/corporation_code/category_code 均为 null；前端 PricingApplyDialog.vue handleSubmit 的 params 无 memo 字段，无法按系统原生功能写入 HTAI- 标记；超量 47.5 吨未被拦截并生成单据，无法验证合同可点价量锁定
- 期望/口径：定价申请应强制从合同订单列表选择行并带入 contract_id/contract_code，按可点价量做超量拦截；应提供原生备注字段以区分 AI 与人工单据
- 证据：repos/ctrm-frontend/src/views/contract/components/PricingApplyDialog.vue:677-765；campaigns/RQ-20261230-008/2-execute/evidence/TC-FP-001.json；SELECT id,apply_no,contract_id,corporation_code FROM dbt_trade ORDER BY id DESC LIMIT 3
- 复现/复测步骤：进入合同-采购-点转反申请单点击「点价」，选期货合约 M2708 并填申请数量 47.5 后提交，查看新落库 dbt_trade 行
- 复测判据：新提交的定价申请单 dbt_trade.contract_id 非空且超量（>可点价量）被拦截并提示超量；AI 单据标记可通过系统原生备注字段落库
- 归属/处置：产品开发 / 测试平台｜产品确认两步向导入口与必填备注字段；执行器补齐合同订单行勾选与操作量填写
  - 2026-12-29T14:40:18.555Z OPEN：登记

### BUG-20261230-117 · 合同 UI 执行器把 <caseId>:<方向>:<系统单号> 复合串当业务单号 ticket

- 类型/严重度/状态：平台证据缺陷 / 高 / RETEST_PASS
- 发现轮次：RQ-20261230-011｜关联用例：TC-CT-007
- 实际观测：contract_ui.mjs:535/558/587 使用 setTicket(`${caseId}:${direction}:${res.ticketCode}`, ...) 写入 ticket，例如 TC-CT-007:采购:CDS34DP1261229004，被测系统搜索框按该串查询不到
- 期望/口径：ticket 只能写系统真实可查业务单号（CDS...），用例号/方向只放 label 说明
- 证据：qa/caselib/tools/ui/cases-haitian/contract_ui.mjs:535,558,587；campaigns/RQ-20261230-011/2-execute/result.json
- 复现/复测步骤：查看 RQ-20261230-011 的 TC-CT-007 ticket 字段并在系统按该串检索
- 复测判据：RQ-20261230-012 中 ticket=CDS34DP1261229004，verify_tickets 中 unresolved=0 / pseudo=0
- 归属/处置：AITF 测试平台｜已修复 3 处 setTicket 赋值并复测通过
  - 2026-12-29T14:43:19.793Z RETEST_PASS：登记

### BUG-20261230-118 · UI 用例步骤过粗、合成主数据与真实环境不符、按钮文案过期，导致执行器无法按步骤执行

- 类型/严重度/状态：测试资产质量 / 高 / OPEN
- 发现轮次：RQ-20261230-UI-FULL-002｜关联用例：TC-FP-001, TC-CT-001, TC-BL-002, TC-MD-006
- 实际观测：469 条 UI 用例共 1414 步，977 步缺少控件名/具体字段/数值；用例中写多晶硅、华东测试客户、海天物理仓、期现管理-期现申请/新增/保存，而真实环境为豆粕/棕榈粕、益海（泰州）粮油工业有限公司1、一号仓，点转反申请单真实按钮为「点价」「提交申请」。修复前 TC-BL-001 步骤覆盖 0/3。
- 期望/口径：步骤应包含入口路由、真实控件标签、真实按钮与真实主数据值；执行器严格按步骤逐条交互并留痕
- 证据：evidence/UI-STEP-CLARITY.json；evidence/UI-CONTROL-CATALOG.json；evidence/UI-STEPS-ENRICHMENT.json；evidence/UI-STEPS-BACKUP/；qa/caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-002/TC-BL-001-step-coverage.json
- 复现/复测步骤：node tools/analyze_ui_step_clarity.mjs；对照 evidence/UI-STEPS-BACKUP/TC-FP-001.yaml 与补全后 cases/formal/TC-FP-001.yaml
- 复测判据：补全后步骤含 ui:{route,buttons,fields,unresolved} 且模糊步骤由 977 降至 <700；真实主数据替换率 100%；前端真源按钮名一致率 100%（TC-FP-001 按钮=点价/提交申请）；全量 UI 轮 stepCoverage 可逐条核查
- 归属/处置：AITF 测试平台｜RQ-20261230-UI-FULL-003 全量真执行验证
  - 2026-12-29T15:11:10.001Z OPEN：登记

### BUG-20261230-119 · 611 条 UI 步骤在前端静态控件真源目录无匹配控件，暂不能自动化执行

- 类型/严重度/状态：测试资产质量 / 中 / OPEN
- 发现轮次：RQ-20261230-UI-STRUCT-004｜关联用例：TC-SY-021, TC-CU-003, TC-RG-001, TC-A11Y-01, TC-MD-006
- 实际观测：按 repos/ctrm-frontend/src/router/modules/*.js × sys_menu × sys_role_menu × Vue 静态标签构建控件目录（49 条授权路由），补全 1157 步中 546 步匹配真实按钮/控件，611 步未匹配。未匹配包含：A11Y/归档/评审等非 UI 动作、OA 回调/CBS 同步等外部触发、动态弹窗字段（如品类期货代码/期现系数/税率）。执行器如实输出 STEP_DETAIL_INSUFFICIENT，未伪造点击。
- 期望/口径：每条可执行 UI 步骤均可在前端真源定位控件并落地真实交互；非 UI/外部依赖步骤应显式分流至专用校验或标注不可自动化
- 证据：evidence/UI-STEP-CLARITY.json；evidence/UI-STEPS-ENRICHMENT.json；evidence/UI-CONTROL-CATALOG.md；campaigns/RQ-20261230-UI-STRUCT-004/3-report/测试报告.md
- 复现/复测步骤：node tools/enrich_ui_steps.mjs；查看 evidence/UI-STEPS-ENRICHMENT.json unresolvedSteps；执行抽样轮 RQ-20261230-UI-STRUCT-004
- 复测判据：unresolvedSteps 由 611 降至 0 或全部归入显式 nonUiAction/externalTrigger 分类；对应用例 stepCoverage 中不再出现「前端控件真源目录无对应控件」
- 归属/处置：AITF 测试平台 + 业务测试负责人｜按模块结合动态 DOM 采集补齐剩余控件；对 A11Y/外部回调动作拆分为专项校验
  - 2026-12-29T15:11:18.210Z OPEN：登记
  - 2026-12-29T17:13:14.944Z OPEN：严格解析口径后 unresolvedSteps 由 611 调整为 794（仅按钮可见或字段有显式输入值才算已解析），避免虚报已补全

### BUG-20261230-120 · 结构化步骤按钮模糊匹配误点其他业务按钮、POST 查询误算保存动作、FP 步骤覆盖条目重复

- 类型/严重度/状态：执行器缺陷 / 高 / FIXED
- 发现轮次：RQ-20261230-UI-STRUCT-004｜关联用例：TC-DH-002, TC-FP-001
- 实际观测：TC-DH-002 步骤按钮「添加」「保存」通过 includes 兜底误匹配「添加合同商品」「保存草稿」，且 auditStepCoverage 将 POST 查询 200 计为保存动作，导致 4/4 步骤被算已执行但实际 dbDiff=[]；TC-FP-001 step-coverage.json 出现 3 步 4 条 unexecuted 重复条目与过期步骤文案。
- 期望/口径：结构化按钮必须精确文本匹配；仅保存/提交类请求或 DB 变化算 mutation；步骤覆盖条目数与知识库步骤数严格 1:1
- 证据：qa/caselib/reports/ui/aitf-haitian-RQ-20261230-UI-STRUCT-004/TC-DH-002-steps.json；qa/caselib/reports/ui/aitf-haitian-RQ-20261230-UI-STRUCT-004/TC-DH-002-step-coverage.json；qa/caselib/reports/ui/aitf-haitian-RQ-20261230-UI-STRUCT-004/TC-FP-001-step-coverage.json；qa/caselib/tools/ui/cases-haitian/kb_form_actions.mjs；qa/caselib/tools/ui/cases-haitian/ui_failure.mjs；qa/caselib/tools/ui/cases-haitian/fp_ui.mjs
- 复现/复测步骤：在 RQ-20261230-UI-STRUCT-004 证据中比对 TC-DH-002 clickedList 与 dbDiff；检查 TC-FP-001 unexecuted 长度与 totalSteps
- 复测判据：全量 UI 轮中 clickExact 无 includes 兜底；stepCoverage.unexecuted 长度 <= totalSteps 且索引唯一；无保存请求的步骤不得算 executedSteps；TC-DH-002 类仅点击查询/打开弹窗的步骤 coverage 如实 <100%
- 归属/处置：AITF 测试平台｜已在 kb_form_actions.mjs / ui_failure.mjs / fp_ui.mjs 修复，RQ-20261230-UI-FULL-003 复测
  - 2026-12-29T15:11:26.037Z FIXED：登记

### BUG-20261230-121 · run_round --layer=ui --only 误导入全量 469 条触发安全删除阈值；跨模块抽样 featureId 多值导致 U05

- 类型/严重度/状态：平台缺陷 / 中 / FIXED
- 发现轮次：RQ-20261230-UI-STRUCT-001｜关联用例：—
- 实际观测：--only 仅在 --cases-from 分支生效，--layer=ui 仍导入 469 条后批量删除 461 条触发 SAFE_DELETE_BULK_CONFIRM_REQUIRED；改用 --cases-from 抽样时 8 条用例 featureId 各异（FEAT-KB-UI-FULL-CT/BL/...），而 start 仅注册单一 featureId，L0 报 U05。
- 期望/口径：定向抽样应先按 --only 过滤再导入，且显式 --feature-id 时对齐复制用例的 featureId，不产生批量删除或 U05
- 证据：evidence/ROUND-RQ-20261230-UI-STRUCT-002.log；evidence/ROUND-RQ-20261230-UI-STRUCT-003.log；tools/run_round.mjs
- 复现/复测步骤：node tools/run_round.mjs --id=... --layer=ui --only=TC-FP-001；或 --cases-from=RQ-20261230-UI-FULL-002 --feature-id=FEAT-KB-UI-STRUCT --only=TC-FP-001,TC-CT-001
- 复测判据：抽样轮导入条数等于 --only 条数且无 unlinkSync 批量删除；跨模块抽样 L0 blocking=[] 并进入真执行（已由 RQ-20261230-UI-STRUCT-004 实证）
- 归属/处置：AITF 测试平台｜已在 tools/run_round.mjs 修复并实证，标记 RETEST_PASS
  - 2026-12-29T15:11:32.524Z RETEST_PASS：登记
  - 2026-12-30T01:12:55.559Z FIXED：run_round.mjs --layer/--module 与 --only 组合改为 import-cases --case=<ids> 导入前预过滤，不再导入全量后批量删除；已通过 node --check，待下一轮定向抽样实证

### BUG-20261230-122 · 全量 469 条 UI 串行执行超过 run_round 2h CLI 超时，result.json 未落盘导致报告 L0 R01/R02/R03/R06 阻塞

- 类型/严重度/状态：平台缺陷 / 高 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-003｜关联用例：—
- 实际观测：469 条 UI 约 19.4s/条，串行需约 2h30m；run_round.mjs cli() 固定 timeout=7200000ms，执行到 371 条时被 kill（exit=null），3-report/result.json 为 null，报告草稿报 Cannot read properties of null (reading 'cases')，报告 L0 blocking=[R01,R02,R03,R06]。
- 期望/口径：全量 UI 轮次应完整执行到结束并产出 result.json 与报告；超过单命令默认超时不静默截断
- 证据：evidence/ROUND-RQ-20261230-UI-FULL-003.log；campaigns/RQ-20261230-UI-FULL-003/3-report/review-packet.json；qa/caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-003/
- 复现/复测步骤：node tools/run_round.mjs --id=... --layer=ui --feature-id=FEAT-KB-UI-FULL --no-reuse（469 条串行）
- 复测判据：cli() 超时提高到 28800000ms 后，RQ-20261230-UI-FULL-004 完整执行 469 条、result.json 非空、报告 L0 blocking=[] 并归档
- 归属/处置：AITF 测试平台｜已在 tools/run_round.mjs 修复，RQ-20261230-UI-FULL-004 正在复测
  - 2026-12-29T17:13:14.766Z FIXED：登记

### BUG-20261230-123 · UI 套件 2h 单进程超时未产出 manifest.json，AITF 逐用例重复拉起整套浏览器脚本导致 8h 仍中断

- 类型/严重度/状态：平台缺陷 / 高 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：—
- 实际观测：RQ-20261230-UI-FULL-004 真实执行 378/469 条后 tools/ui/run.mjs 命中 spawnSync 7200000ms 超时被 kill；manifest.json 与 suite-campaign.json 均未落盘。AITF 对每条用例依次执行 HT-UI/suite，因 tag 缺失反复重拉整套 469 条脚本，累计耗尽 run_round 8h CLI 超时，result.json 为空，报告 L0 阻塞 R01/R02/R03/R06。
- 期望/口径：长跑中断不得丢弃已真实执行的证据，也不得从头重跑；应能从已落盘 evidence/<caseId>.json 断点续跑并产出完整 manifest.json，AITF 幂等重放后落盘 result.json。
- 证据：campaigns/RQ-20261230-UI-FULL-004/2-execute/evidence/UI-SUITE-LOG.txt；caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/*.json（378 条真实证据）；evidence/logs/ROUND-RQ-20261230-UI-FULL-004.log
- 复现/复测步骤：1) 串行执行 469 条 UI 超过 2h；2) run.mjs 被 kill 且未调用 finish()；3) 检查 outDir 无 manifest.json；4) 观察 AITF 对后续用例反复 spawn 全套 run.mjs。
- 复测判据：1) run.mjs --resume 输出「沿用已完成真实证据 378/469 条，仅执行剩余 91 条」；2) 产出 manifest.json 且 cases=469；3) AITF resume 后 result.json 落盘 469 条、报告 L0 blocking=[]。
- 归属/处置：AI｜004 断点续跑完成后按 retestCriteria 实证；后续轮次通过 ui_suite.mjs 透传 --resume 并延长套件超时
  - 2026-12-30T01:49:34.666Z FIXED：登记

### BUG-20261230-124 · cases-haitian 加载未强制 haitian-full 档，默认 ctr-full 可绕过项目校验导致串台到 jianong-ctrm/ERP

- 类型/严重度/状态：平台缺陷 / 高 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：—
- 实际观测：手动以 node tools/ui/run.mjs --cases=cases-haitian --out=... 断点续跑且未设置 CASELIB_PROFILE 时，config.mjs 回落 activeProfile=ctrm-full，conf.project='ctrm'，原 run.mjs 的 if (conf.project === 'haitian') 校验被跳过，91 条用例落到 jianong-ctrm / efunong / erp=true，manifest.environment 记录错档。已剔除全部错档证据并按 haitian-full 重跑。
- 期望/口径：只要 --cases 指向 cases-haitian，无论默认 activeProfile 为何，必须强制 CASELIB_PROFILE=haitian-full 且 project=haitian、db=haitian-ctrm、erp=false、域名 ai-xinke.com，否则硬拒绝启动。
- 证据：caselib/tools/ui/run.mjs:19-35；caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/manifest.json（错档记录已剔除重建）
- 复现/复测步骤：不带 CASELIB_PROFILE 执行 node tools/ui/run.mjs --cases=cases-haitian --list，观察 [ENV] profile=ctrm-full project=ctrm db=jianong-ctrm erp=true。
- 复测判据：1) 不带 CASELIB_PROFILE 执行 --cases=cases-haitian 立即抛「必须使用 haitian-full 档」；2) 带 CASELIB_PROFILE=haitian-full 执行时 [ENV] profile=haitian-full project=haitian db=haitian-ctrm erp=false；3) manifest.environment 与 haitian-full 一致。
- 归属/处置：AI｜004 续跑完成后核对 manifest.environment
  - 2026-12-30T01:49:34.838Z FIXED：登记

### BUG-20261230-125 · 证据瘦身 slimEvidence 通用数组截断规则将 manifest.cases/evidence_gate 截为最后 80 条，导致 389 条全量用例证据在 AITF 层丢失

- 类型/严重度/状态：平台缺陷 / 高 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：—
- 实际观测：RQ-20261230-UI-FULL-004 真实执行 469 条并落盘 469 个 evidence/<caseId>.json，但 Suite.finish() 写 manifest.json 时 saveJson 的 slimEvidence 对所有长度>80 的数组执行 slice(-80)，manifest.cases 与 evidence_gate 仅剩最后 80 条（manifest.total 仍为 469），AITF HT-UI/result 将其余 389 条判为 UI_CASE_NOT_EXECUTED。
- 期望/口径：证据瘦身只针对 requests/netErrors/logs 等网络留痕数组，不得截断 manifest.cases、evidence_gate、assertions 等证据主数组；manifest.cases 数量必须等于 manifest.total。
- 证据：caselib/tools/ui/lib/suite.mjs:20-45；caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/manifest.json（重建后 469/469）
- 复现/复测步骤：执行 >80 条 UI 用例后检查 manifest.json：total=469 但 cases.length=80、evidence_gate.length=80。
- 复测判据：manifest.total === manifest.cases.length === manifest.evidence_gate.length === 469，且 evidence/*.json 存在 469 个。
- 归属/处置：AI｜004 收尾按 retestCriteria 实证
  - 2026-12-30T02:04:04.293Z FIXED：登记

### BUG-20261230-126 · 「无报错」宽松断言分支把未执行业务步骤的用例误判为 PASS（假绿）

- 类型/严重度/状态：平台缺陷 / 严重 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：TC-SY-007
- 实际观测：TC-SY-007 的 3 条知识库步骤均未执行（stepCoverage=0/3，issueCodes=STEP_DETAIL_INSUFFICIENT），无真实业务单号，A1 断言「5 张报表下线无报错入口、FTRM 菜单隐藏仅留期现申请单与期货成交记录、7 条脏菜单已清理」却因命中 /无报错|不报错|无异常/ 且 clauses<=2 快捷分支，仅凭「真实请求=6条 失败=0 后端5xx=0」判 pass=true，最终 verdict=PASS、ticket=''，触发 AITF 报告 L0 R05 阻塞。
- 期望/口径：仅当断言纯粹判定「无报错/无异常」且不涉及必须逐项确证的业务对象（下线/隐藏/清理/仅留/拦截/被拦/副作用/菜单/报表/接口直调等）时，才可使用零错误快捷判据；否则必须走逐句证据锚定，未确证一律 inconclusive/BLOCKED，绝不判 PASS；UI PASS 必须有真实系统可查业务单号。
- 证据：evidence/audits/ui/TC-SY-007.false-green.bak.json (SHA256 fc5876ec86e46b3483ac64bd1b62af60b5f1aa85a21eb87e6c36cf6f32feec67)；evidence/defects/DEFECT-REGISTER.json；caselib/tools/ui/cases-haitian/kb_form_actions.mjs:369
- 复现/复测步骤：以修复前 kb_form_actions.mjs 执行 TC-SY-007；观察 A1 actual='真实请求=6条 失败=0 后端5xx=0 JS错误=0 页面异常=0' 且 pass=true、verdict=PASS、ticket=''。
- 复测判据：1) judgeKbAssertions 对 TC-SY-007 A1 判 pass=false 且 inconclusive=true；2) 单用例真实复跑 verdict=BLOCKED、断言 3/4、stepCoverage=0/3；3) AITF 报告 L0 R05 blocking=[]，且 PASS 数由 7 降为 6，无空单号 PASS。
- 归属/处置：AITF 测试平台｜已修复纯无报错快捷判据白名单；TC-SY-007 步骤细化与执行器覆盖另见 BUG-20261230-127。
  - 2026-12-30T02:15:59.923Z FIXED：登记

### BUG-20261230-127 · TC-SY-007 知识库步骤过粗且无对应 UI 执行器，平台裁剪未逐项确证

- 类型/严重度/状态：用例与执行器缺口 / 中 / OPEN
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：TC-SY-007
- 实际观测：cases/formal/TC-SY-007.yaml 仅写「逐一访问 5 张已下线润乾报表入口与 FTRM 菜单」「检查 7 条空名脏菜单」「直调已下线接口」3 句，未给出 5 张报表入口清单、7 条脏菜单判定 SQL、已下线接口路径与预期响应；通用执行器只导航到 /system/role 点击查询，stepCoverage=0/3，block_reason 为「知识库业务断言未取得可确证证据（1 条；真实交互=3步，DB变化=0；STEP_NOT_EXECUTED…）」。
- 期望/口径：按 V2.0 §4.10 / REQ-11-08 补齐 5 张润乾报表入口、FTRM 菜单隐藏仅留「期现申请单＋期货成交记录」、7 条空名脏菜单清理、已下线接口直调被拦且无写库副作用的可执行步骤与预期，并在执行器中逐项真实验证后按真实结果判 PASS/FAIL。
- 证据：evidence/audits/ui/UI-STEP-CLARITY.json；caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/evidence/TC-SY-007.json；cases/formal/TC-SY-007.yaml:31-47
- 复现/复测步骤：CASELIB_PROFILE=haitian-full node caselib/tools/ui/run.mjs --cases=cases-haitian --only=TC-SY-007；查看 TC-SY-007-step-coverage.json 与 evidence/TC-SY-007.json。
- 复测判据：1) TC-SY-007.yaml 每步含明确入口/控件/SQL/接口路径与预期值；2) stepCoverage.executedSteps/totalSteps=1；3) 五个报表入口、FTRM 菜单集合、7 条空名脏菜单、已下线接口直调均有逐项真实观测断言；4) 复测 verdict 由真实观测决定，不再出现 STEP_DETAIL_INSUFFICIENT。
- 归属/处置：用例与执行器修复｜从测试方案 V2.0 §4.10、sys_menu 真源与前端/后端路由源码补齐具体清单后专项复测。
  - 2026-12-30T02:16:00.100Z OPEN：登记

### BUG-20261230-128 · findBusinessTicket 用 `<表名>#<主键>` 冒充系统可查业务单号

- 类型/严重度/状态：平台缺陷 / 中 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：TC-CU-006
- 实际观测：TC-CU-006 在 dbb_group 表存在新增/变更时，findBusinessTicket 因业务编码列为空而回退到 `${t}#${row.id}`，产生 ticket='dbb_group#8'；该字符串不是系统可查业务单号，真源核对判「系统真源查不到该单号」。
- 期望/口径：仅当取到真实业务编码列（contract_code/delivery_no/code/apply_no/customer_code 等）时才写 ticket；无业务编码时必须置空 ticket 并由套件给出独立 evidenceRef，不得造 `<表名>#<id>`。
- 证据：evidence/audits/ui/TC-CU-006.pseudo-ticket.bak.json；caselib/tools/ui/cases-haitian/kb_form_actions.mjs:419
- 复现/复测步骤：修复前执行 TC-CU-006，检查 evidence/TC-CU-006.json 的 ticket 字段与 verify_tickets.mjs 输出。
- 复测判据：1) findBusinessTicket 不再返回 `[a-z_]+#\d+` 形态；2) TC-CU-006 复测 ticket=''、evidenceRef=EVIDENCE:*:TC-CU-006；3) verify_tickets 与 audit_full_ui 的 ticketOk=469/469。
- 归属/处置：AITF 测试平台｜已删除主键回退分支；TC-CU-006 已按真实浏览器复测并同步证据。
  - 2026-12-30T02:19:15.102Z FIXED：登记

### BUG-20261230-129 · 模块前置数据校验失败 actual 仅写「0 条」，缺少对象语义

- 类型/严重度/状态：平台缺陷 / 低 / FIXED
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：TC-ST-001~061
- 实际观测：HT-ST 模块 60 条 BLOCKED 用例的 `-DATA 在库库存明细非空` 前置断言 actual='0 条'，单独看 actual 无业务对象说明；全量 UI 打勾清单将这 60 条判为「失败原因不可读或残留原始布尔堆砌」。
- 期望/口径：前置数据校验断言 actual 必须带模块数据标签，如「在库库存明细非空：0 条」，使失败原因在报告与打勾清单中可独立阅读。
- 证据：evidence/audits/ui/UI-FULL-CHECKLIST.json；caselib/tools/ui/cases-haitian/kb_all_cases.mjs:145
- 复现/复测步骤：执行任一 HT-ST 用例，检查 2-execute/result.json 中 `*-DATA` 断言 actual。
- 复测判据：1) MODULE_DB_CHECK 断言 actual 以 `${modChk.label}：` 开头；2) 后续新轮次 HT-ST 用例无「0 条」孤立 actual；3) 打勾清单 readableFailures=469/469。
- 归属/处置：AITF 测试平台｜已修复执行器 actual 模板；004 历史证据的同类断言名含「在库库存明细非空」且 expected='>0'，打勾审计按「断言名+expected+actual」整体判可读性。
  - 2026-12-30T02:19:15.250Z FIXED：登记

### BUG-20261230-130 · 6 条 PASS 用例的业务动作已真执行但步骤覆盖审计为 0%（contract_ui/fp_ui 未产出兼容 stepResults）

- 类型/严重度/状态：平台缺陷 / 中 / OPEN
- 发现轮次：RQ-20261230-UI-FULL-004｜关联用例：TC-CT-017, TC-CT-019, TC-CT-021, TC-CT-022, TC-CT-048, TC-FP-022
- 实际观测：这 6 条用例均由 contract_ui.mjs / fp_ui.mjs 真实创建业务单据并有 3~11 条实测断言、真实系统单号与截图（AITF R05 全通过），但 auditStepCoverage 只消费 runKbFormStep 产出的 stepResults，无法识别专用执行器的真实交互，导致 stepCoverage=0~33%、issueCodes=STEP_DETAIL_INSUFFICIENT，全量打勾清单对这 6 条标 ⚠️（passStrict=false）。
- 期望/口径：专用执行器（contract_ui/fp_ui）应产出与知识库步骤一一对应的 stepResults 或等价执行映射，使步骤覆盖审计基于真实业务动作而非空白输入；在补齐前，这 6 条不得静默打 ✅。
- 证据：evidence/audits/ui/UI-FULL-CHECKLIST.json；caselib/tools/ui/cases-haitian/ui_failure.mjs:10；caselib/tools/ui/cases-haitian/kb_all_cases.mjs:164
- 复现/复测步骤：检查 6 条用例的 *-step-coverage.json 与 evidence/<id>.json，对比断言与真实 DB 单号。
- 复测判据：1) contract_ui/fp_ui 输出可审计的逐步执行映射；2) 6 条用例 stepCoverage=1 且 issueCodes=[]；3) 打勾清单 checkedOk=469/469、needFix=0，且 R05 仍 blocking=[]。
- 归属/处置：AITF 测试平台｜待补专用执行器步骤映射后新轮次复测；本轮如实保留 6 条 ⚠️，不放水打勾。
  - 2026-12-30T02:19:37.336Z OPEN：登记

### BUG-20261230-131 · 资金模块 29/31 条 UI 用例 BLOCKED：步骤过粗且无专用资金执行器

- 类型/严重度/状态：用例与执行器缺口 / 严重 / OPEN
- 发现轮次：RQ-20261230-ZJ-001｜关联用例：TC-BL-001~027, TC-RG-003, TC-RG-005
- 实际观测：资金模块轮次 31 条用例 0 PASS / 2 FAIL / 29 BLOCKED；BLOCKED 原因聚类为「知识库 N 步均未在页面定位到可操作控件（步骤过粗=N，DB变化=0）」与「BL 业务单据未实际创建：未触发保存/提交请求」。控件真源目录已有真实可用控件：销售/采购账单「确认支付」、应付「新增/合并支付」、客户账户等，但 TC-BL-* 步骤无结构化 ui:{route,buttons,fields}，通用执行器只在账单页点「查询」，未驱动核销/认领/提现/合并支付等真实业务动作。
- 期望/口径：按 V2.0 §4.6（REQ-06-01~05 + REQ-07-01~08）与 reports/模块方案/海天资金财务_模块测试方案与场景_20261218.md，把 TC-BL-* 步骤补成结构化 ui 步骤，并实现专用资金执行器（bill_ui.mjs：手工账单/核销/收款认领/保证金/作废红冲/抵扣/付款申请/OA 回调降级），逐条真实执行后按真实观测判定。
- 证据：campaigns/RQ-20261230-ZJ-001/2-execute/result.json；evidence/audits/ui/UI-CONTROL-CATALOG.json；reports/模块方案/海天资金财务_模块测试方案与场景_20261218.md
- 复现/复测步骤：CASELIB_PROFILE=haitian-full node caselib/tools/ui/run.mjs --cases=cases-haitian --only=TC-BL-001，查看 *-step-coverage.json（步骤过粗=N）与 *-page-facts.json（页面仅查询交互）。
- 复测判据：1) TC-BL-* 步骤含明确路由/按钮/字段与预期值；2) 专用资金执行器逐步骤驱动真实控件；3) 复测 BLOCKED≤5 且每条 FAIL/BLOCKED 有可读分类与真实单号或证据编号；4) 打勾清单 ✅≥27/31。
- 归属/处置：用例与执行器修复｜以 UI-CONTROL-CATALOG 为真源补全 BL 步骤并实现资金执行器后新轮次复测。
  - 2026-12-30T03:12:31.045Z OPEN：登记
  - 2026-12-30T04:10:11.072Z OPEN：步骤真源重写+执行器修复后 ZJ-003 复测：BLOCKED 29→7，全步执行 4 条、部分执行 11 条；剩余 BLOCKED 主要为客户账户行级按钮（查看明细/余额提现/账户划转）按钮权限未对测试账号可见及合并支付勾选前置
  - 2026-12-30T11:04:54.511Z OPEN：冒烟阻塞集整改完成（SMOKE-006 实证）：ST 菜单真源修正（/warehouse/allot 从 sys_menu 移除→改 查询/入库/盘点/库存变更）、STEP_MENU 扩至 30+ 真实路由、14 条用例 ui 真源按控件目录重写、SY-002 观测步骤修正后 PASS。剩余 BLOCKED 收敛为三类真实缺口：①库存变更单功能未在前端实现（repo 无 change_scene，warrant 实为仓单注册）；②提货/运单/主数据创建表单需专用执行器填单（新增已可点击，表单必填未填）；③发票 OA 回调/红冲依赖提测

### BUG-20261230-132 · 合同导出接口 POST /huanghe/contract/export 返回 401 且页面控制台报 JS_ERROR xf

- 类型/严重度/状态：产品缺陷 / 高 / OPEN
- 发现轮次：RQ-20261230-ZJ-001｜关联用例：TC-E2E-06
- 实际观测：真实浏览器登录态内（同会话其他业务请求均 200）触发 POST http://public.inner.ai-xinke.com/trial-ctrm-api/huanghe/contract/export，body={"condition":{"salesType":2}}，响应 401；同时该页面控制台出现 JS_ERROR xf。导致 TC-E2E-06（复杂资金核销+伴生还款+提现）的 3 条业务断言全部未能确证，FAIL。
- 期望/口径：已登录用户在合同销售列表导出应返回 200 并下载文件（或明确权限提示），不应 401；页面不应出现未捕获 JS 异常。
- 证据：caselib/reports/ui/aitf-haitian-RQ-20261230-ZJ-001/evidence/TC-E2E-06.json；campaigns/RQ-20261230-ZJ-001/3-report/测试报告.md
- 复现/复测步骤：登录 trial-ctrm → 合同-销售列表 → 触发导出；抓 POST /huanghe/contract/export 观察状态码与响应体；查看浏览器控制台。
- 复测判据：1) 同登录态下 contract/export 返回 200 或明确业务提示（非 401）；2) 页面无 JS_ERROR；3) TC-E2E-06 复测 A1~A3 断言按真实观测判定。
- 归属/处置：开发/后端合同导出接口｜请开发核实导出接口鉴权（是否独立下载令牌/权限码）与前端 xf 报错来源；修复后新轮次复测。
  - 2026-12-30T03:12:31.203Z OPEN：登记

### BUG-20261230-133 · 客户账户/提现页面控制台 JS 异常（JS_ERROR xf），提现流程未完成创建

- 类型/严重度/状态：产品缺陷 / 中 / OPEN
- 发现轮次：RQ-20261230-ZJ-001｜关联用例：TC-RG-004
- 实际观测：真实浏览器访问客户账户/提现相关页面（/finance/account/customer 链路）触发控制台 JS_ERROR xf；TC-RG-004 两条断言（提现生成付款/提现账单并走核销、非法输入拦截且余额与流水不变）均因页面报错未能确证，FAIL，无业务单号。
- 期望/口径：客户账户页面无未捕获 JS 异常；提现按 RG-14 口径：客户账户内发起提现直接生成付款/提现账单、走核销仅认领流水、收支方向正确；非法/重复输入被拦截且余额与流水笔数不变。
- 证据：caselib/reports/ui/aitf-haitian-RQ-20261230-ZJ-001/evidence/TC-RG-004.json；campaigns/RQ-20261230-ZJ-001/2-execute/result.json
- 复现/复测步骤：登录 trial-ctrm → 财务-客户账户 → 打开提现入口；观察控制台 xf 报错与网络请求；按 RG-14 场景执行提现与非法输入。
- 复测判据：1) 页面控制台无 JS_ERROR；2) 提现真实生成付款/提现账单且 DB 可查单号；3) 非法/重复输入被拦截且账户余额与流水笔数不变；4) TC-RG-004 复测按真实观测判定 PASS/FAIL。
- 归属/处置：开发/前端客户账户页面｜前端定位 xf 报错（疑似未定义变量/脚本加载失败）；修复后新轮次复测。
  - 2026-12-30T03:12:31.357Z OPEN：登记

### BUG-20261230-134 · 账单核销弹窗抛出未捕获 JS 异常（JS_ERROR Sf），核销/创建应付链路被阻断

- 类型/严重度/状态：产品缺陷 / 高 / OPEN
- 发现轮次：RQ-20261230-ZJ-003｜关联用例：TC-BL-003, TC-BL-004, TC-BL-005, TC-BL-018, TC-BL-019, TC-BL-020, TC-BL-022, TC-E2E-06, TC-RG-003
- 实际观测：采购/销售账单页行级「操作→核销」点击后「账单核销」弹窗（PayCommonDialog）打开即抛出未捕获 JS 异常 JS_ERROR Sf（后端无 5xx，全部请求 200），弹窗内「确认支付」「创建应付」无法提交（submit=null），核销链路整体被阻断；步骤真源复测中 24 条 FAIL 的主要根因均为此异常。
- 期望/口径：账单核销弹窗无未捕获 JS 异常；按核销来源矩阵（货款←保证金/授信/余额/现金；保证金/其他款项←授信/余额/现金；授信还款←仅现金）可完成核销/创建应付。
- 证据：caselib/reports/ui/aitf-haitian-RQ-20261230-ZJ-003/TC-BL-004-page-facts.json；caselib/reports/ui/aitf-haitian-RQ-20261230-ZJ-003/evidence/TC-BL-004.json；campaigns/RQ-20261230-ZJ-003/2-execute/result.json
- 复现/复测步骤：登录 trial-ctrm → 账单-采购账单 → 任一待核销账单「操作→核销」→ 打开弹窗观察控制台 Sf 异常与提交按钮可用性。
- 复测判据：1) 打开账单核销弹窗控制台无 JS 异常；2) 至少一条真实账单完成核销/创建应付且 DB 落账（pay_status 变化）；3) 受影响 9+ 条用例复测按真实观测裁决。
- 归属/处置：开发/前端账单核销弹窗｜前端定位 PayCommonDialog Sf 异常（疑似字典 pay_order_item_pay_way 渲染失败）；修复后新轮次复测资金模块。
  - 2026-12-30T04:10:10.770Z OPEN：登记
  - 2026-12-30T07:01:30.415Z OPEN：用户旁观指正后根因修正：Sf 假象源自执行器操作不完整（核销弹窗未填金额、输入未失焦触发 change 重算、差额≠0 导致确认按钮无效），非产品缺陷。修复：submitBillVerifyDialog 通用填额(仅填带可用标注的核销来源)+change/blur 触发+确认核销按钮匹配+提交后强验证。单条实证 TC-BL-003：billSettlement/settle 200 +「核销成功」，操作对象 POS34DP1261230012 留痕；Sf 未复现
  - 2026-12-30T08:00:06.246Z OPEN：有头旁观复测（ZJ-007~010）确认：核销链路修复后 Sf 未再复现；ZJ-010 剩余 BLOCKED 根因转为数据状态依赖（见 BUG-138 造数前置），维持 OPEN 待数据前置落地后关闭

### BUG-20261230-135 · 「采购提现/销售提现」独立菜单仍存在且已授权，违反 RG-004/RG-15 移除口径

- 类型/严重度/状态：需求偏差 / 中 / OPEN
- 发现轮次：RQ-20261230-ZJ-003｜关联用例：TC-RG-004, TC-RG-005
- 实际观测：haitian-ctrm 真库 sys_menu 仍存在 N00005-1-02「采购提现」（url=withdraw）、N00005-1-03「销售提现」（url=withdraw-sales），status=1、is_deleted=0，且 sys_role_menu 中多角色已授权这两个菜单；V2.0 §4.11 口径为「旧采销提现菜单不可达/已移除」「手动还款菜单已移除」（RG-004/RG-005 验收点）。
- 期望/口径：按 RG-004/RG-15 口径：独立采购/销售提现菜单应移除或不可达，提现仅由客户账户内发起；手动上/下家还款菜单不再提供，还款账单由系统伴生生成。
- 证据：haitian-ctrm.sys_menu N00005-1-02/03；haitian-ctrm.sys_role_menu 授权记录；reports/海天恒创CTRM一期_测试方案_V2.0_20261224.md#§4.11
- 复现/复测步骤：SELECT code,name,url,status,is_deleted FROM sys_menu WHERE code IN ('N00005-1-02','N00005-1-03')；再查 sys_role_menu 对应授权与前端实际路由可达性。
- 复测判据：1) sys_menu 中两个提现菜单 is_deleted=1 或 status=0，或前端路由不可达；2) TC-RG-004 复测「旧采销提现菜单不可达」断言 PASS。
- 归属/处置：产品确认 + 开发菜单下线｜请产品确认提现菜单下线范围后由开发处理；处理前 TC-RG-004/RG-005 相关断言保持 FAIL 如实呈现。
  - 2026-12-30T04:10:10.921Z OPEN：登记

### BUG-20261230-136 · 138 条空壳占位用例：oracle 标注「场景覆盖差异扫描补充草案」，修订日志/已关闭说明被切成断言

- 类型/严重度/状态：用例集质量 / 高 / OPEN
- 发现轮次：外部评审 20261230（reports/评审输入/海天恒创CTRM一期_核心用例集评审报告_20261230.md）｜关联用例：TC-CT-052~094, TC-ST-036~060, TC-DH-029~051, TC-IN-023~031, TC-CU-032~040, TC-WL-018~024, TC-RG-017~023, TC-FP-020~025, TC-SY-021~025, TC-MD-021~024
- 实际观测：knowledge-haitian/cases/formal/ 中 grep『场景覆盖差异扫描补充草案』命中 138 条 YAML（与评审 427 条人读版的 32.3% 占位一致）；抽查 TC-ST-058 断言为『§2/§3.1 已改』『2026-12-23 明确库存去掉库位的品类开关』、TC-DH-047 断言为『此前…表述作废』、TC-CT-093 为已关闭的电子合同字段级用例——均为无 REQ 追溯、无具体步骤的模板占位。全量 UI 469 条中这 138 条大多 BLOCKED（STEP_DETAIL_INSUFFICIENT），是步骤覆盖低的重要构成。
- 期望/口径：按评审整改清单：①已关闭/纯修订日志类条目标注 status: retired 并附评审依据；②有效增量场景按 V2.0+requirements/source 重写为具备前置数据、具体操作路径、可判定断言与准确 REQ 追溯的可执行用例；③人读版同步 V1.2。
- 证据：reports/评审输入/海天恒创CTRM一期_核心用例集评审报告_20261230.md；reports/评审输入/核心用例集评审意见核对与处置_20261230.md；cases/formal/TC-ST-058.yaml；cases/formal/TC-DH-047.yaml；cases/formal/TC-CT-093.yaml
- 复现/复测步骤：grep -l '场景覆盖差异扫描补充草案' cases/formal/*.yaml | wc -l  → 138；抽查上述三条 YAML 的 assertions.expr。
- 复测判据：1) 知识库『场景覆盖差异扫描补充草案』oracle 标注数=0；2) retired 条目 100% 附 retired_reason 与评审依据；3) 重写条目 100% 具备前置/结构化 ui 步骤/可判定断言/REQ 追溯；4) 重写条目经真实 UI 轮次执行后按真实观测裁决。
- 归属/处置：用例整改｜待用户确认处置顺序与 3 项口径拍板后执行；不依赖拍板的 retired 清理可先行。
  - 2026-12-30T04:41:16.598Z OPEN：登记
  - 2026-12-30T05:33:22.018Z OPEN：第一步清理完成：138 条占位中 14 条（已关闭/纯修订日志/元信息类）标 status=retired 并附评审依据，执行器与 AITF 导入均已跳过 retired；124 条有效增量场景保留待重写（待新真源 CR-001~008 与 3 项拍板后按 V1.2 重写）

### BUG-20261230-137 · 资金模块 11 条用例口径未同步《资金数据结构与业务流程说明_20261230》定案

- 类型/严重度/状态：用例与执行器缺口 / 高 / FIXED
- 发现轮次：2026-12-30 新真源入库（用户提供微盘 7 份产品文档）｜关联用例：TC-BL-006, TC-BL-009, TC-BL-014, TC-BL-015, TC-BL-020, TC-BL-021, TC-BL-026, TC-BL-027, TC-RG-003, TC-RG-004, TC-E2E-06
- 实际观测：新真源《海天CTRM一期_资金数据结构与业务流程说明_20261230.md》定案与现行用例存在实质差异：①合并付款校验为「同主体+同币种、放开同客户限制」，现行 TC-BL-009 断言「同主体同客户同币种」；②取消独立应收台账，收款流水在银行流水页直接 N:N 拆分认领，TC-BL-014/027、TC-RG-003 仍断言「应收台账勾稽」；③逆流程按账单状态统一裁决（20 核销中禁止；30 已核销 4 步：作废+明细红冲+账户冲回+流水认领直接更新关联量不加红冲记录），取代 2026-12-22「恢复反向认领」裁决，TC-BL-006/020/026、TC-RG-003 仍断言反向认领；④删除预付款账户/预付款账单、现金账户取消冻结列（提现发起即扣余额），TC-BL-021/TC-RG-004 未覆盖；⑤CBS 判重键 transactionSerialNumber、PayApplyRemark2 仅覆盖补全严禁二次核销，TC-BL-015 未覆盖。
- 期望/口径：受影响 11 条用例断言按 2026-12-30 定案重写，oracle 指向新真源；其余资金用例（TC-BL-003/017/018 等）与定案一致无需改动。
- 证据：requirements/source/海天CTRM一期_资金数据结构与业务流程说明_20261230.md；evidence/audits/ui/UI-ASSERTIONS-BACKUP/FUNDS-20261230/；SOURCE-OF-TRUTH.md（2026-12-30 真源更新段）
- 复现/复测步骤：对照新真源 §3.2 分类型核销规则、§3.3 合并付款、§3.4 流水直认账单、§3.5 逆流程铁律 与 TC-BL-*/TC-RG-*/TC-E2E-06 断言原文。
- 复测判据：1) 11 条用例断言已按定案重写且 oracle.ref 指向新真源（已完成）；2) ZJ-005 并行复测轮次全量真执行，各断言按真实观测裁决；3) 无「应收台账」「反向认领」旧口径断言残留于执行集。
- 归属/处置：用例整改｜已重写完成；启动 ZJ-005 并行复测轮实证。
  - 2026-12-30T05:42:47.116Z FIXED：登记

### BUG-20261230-138 · 资金模块缺每轮造数前置：核销类用例互相消耗测试数据状态

- 类型/严重度/状态：用例与执行器缺口 / 高 / OPEN
- 发现轮次：RQ-20261230-ZJ-010｜关联用例：TC-BL-003, TC-BL-004, TC-BL-005, TC-BL-018, TC-BL-019, TC-E2E-06, TC-RG-003
- 实际观测：debug-verify-8 单条验证真实核销了账单 POS34DP1261230012（billSettlement/settle 200 + 核销成功）；后续轮次打开的「核销账单」弹窗变为「采购退款/提现·流水认领」形态（账单金额 111 元，需先选择待认领流水），现有填额策略对该形态无效 → 差额未清 → 确认核销无效 → STEP_VERIFY_FAIL，30 条 BLOCKED。
- 期望/口径：每轮执行前按用例前置经真实 API 造数：创建待核销保证金/货款/其他款项账单与待认领收款流水（带 HTAI 标记），轮次内核销消费的是本轮自造数据；流水认领型弹窗需支持「选择待认领流水→填认领金额→确认」交互。
- 证据：caselib/reports/ui/debug-verify-8/TC-BL-003-steps.json；caselib/reports/ui/aitf-haitian-RQ-20261230-ZJ-010/TC-BL-003-steps.json
- 复现/复测步骤：连续两轮执行 TC-BL-003，对比两轮打开的核销弹窗形态与账单金额。
- 复测判据：1) 新增 bl_data_prep 造数前置并在轮次内实证创建账单/流水（DB 可查、HTAI 标记）；2) 核销/认领类用例操作对象为本轮自造单据；3) 连续两轮执行结果不互相依赖。
- 归属/处置：执行器与造数｜实现 bl_data_prep.mjs（真实 API 造数）+ 流水认领弹窗交互支持，再复测。
  - 2026-12-30T08:00:06.069Z OPEN：登记
  - 2026-12-30T10:50:20.811Z OPEN：库存造数前置已落地：tools/smoke_data_prep.mjs（幂等，一号仓+豆粕100吨在库）；剩余 BLOCKED 均为步骤草案未结构化（评审 P0-1 backlog），造数不再是阻塞项

### BUG-20261230-139 · TT 列表操作栏缺「审核」入口（审核按钮仅在详情页）

- 类型/严重度/状态：产品缺陷 / 低 / OPEN
- 发现轮次：RQ-20261230-SMOKE-003｜关联用例：TC-CT-007, TC-CT-020, TC-CT-024
- 实际观测：TT 审核入口当前仅存在于详情页（contract/purchase/apply/detail/index.vue currentStatus==2 显示「审核」按钮）；列表行「操作」下拉仅有 提交/编辑/删除，无审核项。
- 期望/口径：按用户 2026-12-30 口径：所有单据操作理论上都应支持在列表操作栏；TT「审核」预期在列表操作栏也有（状态=待审核时），详情页保留兜底。
- 证据：repos/ctrm-frontend/src/views/contract/purchase/apply/index.vue:47-56；repos/ctrm-frontend/src/views/contract/purchase/apply/detail/index.vue:29-44
- 复现/复测步骤：创建草稿 TT 并提交 → 列表行「操作」下拉：无审核项；进入详情顶部有「审核」按钮。
- 复测判据：列表待审核 TT 行操作栏出现「审核」入口且可完成审核；或产品明确列表不放、仅详情（关闭本缺陷并更新口径记录）。
- 归属/处置：产品确认+开发｜请产品确认列表操作栏审核入口范围；修复后复测。
  - 2026-12-30T08:56:49.108Z OPEN：登记

### BUG-20261230-140 · TT 列表下拉「提交」在自动化点击下无响应，且运行前端构建与 repo 源码不一致

- 类型/严重度/状态：平台缺陷 / 高 / OPEN
- 发现轮次：RQ-20261230-SMOKE-003 整改｜关联用例：TC-CT-007, TC-CT-020, TC-CT-024
- 实际观测：合同执行器已打通：草稿 TT 创建→申请单列表导航（/contract/purchase/apply）→「全部/草稿」页签→按申请单号定位行→展开「操作」菜单（枚举菜单项=编辑/提交/删除，防误点保护）→点击「提交」；但真实 click 与 DOM dispatchEvent 均无 confirm 弹出、无 tradeTicket 请求、DB status 不变（debug-ct-15~19 五轮实证）；一次异常后 TT status 变 0（疑似误触危险项，已加菜单项枚举保护）。另：运行环境前端含「核销账单·采购退款/提现」等源码中不存在的组件，repo dev_haitian_ctrm_v1.0 与运行构建不同步；detail/index.vue 的 handleCommit/handleTakeEffect 为未绑定死代码。
- 期望/口径：1) 提供运行版前端源码（固定 commit）供执行器适配与控件真源扫描；2) 核实 TT 列表「提交」在前端是否有 preventReClick/权限拦截；3) 修复前允许执行器以受控 API（applyCommitById 等价接口）完成提交动作，UI 层仍验证页面状态与 DB 落库。
- 证据：caselib/reports/ui/debug-ct-11/TC-CT-007-apply-list-diag.json；caselib/reports/ui/debug-ct-15~19/TC-CT-007-steps.json；repos/ctrm-frontend/src/views/contract/purchase/apply/detail/index.vue:227-247
- 复现/复测步骤：AITF_UI_HEADFUL=1 node caselib/tools/ui/run.mjs --cases=cases-haitian --only=TC-CT-007；观察草稿行「操作→提交」点击后无确认框。
- 复测判据：1) 前端源码对齐运行构建（或提供运行分支 commit）；2) TC-CT-007 单条执行走通 草稿→提交→待审核→审核通过→合同生效（dbt_contract.contract_code 落库）；3) 冒烟 3 条合同用例 PASS。
- 归属/处置：前端/测试平台｜等运行版前端源码；期间合同生效链路用例以「TT 草稿已创建」真实证据 + 生效阻断缺陷呈现，不放水。
  - 2026-12-30T09:25:47.058Z OPEN：登记
  - 2026-12-30T10:50:20.619Z OPEN：已解决：提交确认弹窗实为 el-dialog「提交审核-推送OA附件选择」（OA关闭→本地审核即生效），已适配；冒烟合同 3 条全部 PASS（生效合同 CDS34FP1261230004/CDS34DP2261230003/CDS34DP1261230012）

### BUG-20261230-141 · FULL-004 三条 PASS 证据截图复用且 R05 无跨用例截图唯一性机检

- 类型/严重度/状态：平台缺陷 / 高 / OPEN
- 发现轮次：盲测实验2（2026-12-31）｜关联用例：TC-CT-017, TC-CT-019, TC-021
- 实际观测：RQ-20261230-UI-FULL-004 中 TC-CT-017/019/021 三条 PASS 证据的 screenshot_sha256 完全相同（e5f429f7…，均指向 TC-CT-019.png 同一画面），断言 actual 亦为通用导航文案回填；R05 仅机检截图存在+sha格式+单号非空，未发现复用。
- 期望/口径：每条 PASS 证据的截图应为本用例专属画面且跨用例唯一；R05 应增加「同轮次内 screenshot_sha256 唯一性」机检。
- 证据：caselib/reports/ui/aitf-haitian-RQ-20261230-UI-FULL-004/ui/*.png sha256；盲测报告 evidence/audits/blindtest-20261231/
- 复现/复测步骤：sha256sum 三条证据的 png 比对。
- 复测判据：1) R05 新增跨用例截图唯一性机检并在 FULL-004 复检报出；2) 三条用例重新真执行后截图各自独立、断言 actual 含用例专属画面证据。
- 归属/处置：测试平台｜R05 加唯一性机检；FULL-004 合同 PASS 三条复跑。
  - 2026-12-31T03:51:05.415Z OPEN：登记
  - 2026-12-31T05:41:58.637Z OPEN：R20 机检已实现并实证：core/review.mjs 新增 UI PASS 证据截图跨用例唯一性检查（同 screenshot_sha256 复用即拦，severity=必须改）；实测 FULL-004 被 R20 正确拦截（blocking=[R20]），SMOKE-006 正常通过。剩余动作：FULL-004 的 TC-CT-017/019/021 三条复跑产出独立截图后重新过闸

### BUG-20261230-142 · ST-012/019「库存变更单未实现」结论错误：运行构建已实现，repo 源码缺失

- 类型/严重度/状态：测试台账结论修正 / 中 / OPEN
- 发现轮次：盲测实验1（2026-12-31，盲测诊断员 D2 依截图纠正）｜关联用例：TC-ST-012, TC-ST-019
- 实际观测：运行环境截图（SMOKE-006/ui/TC-ST-019.png）显示「库存变更单新增/编辑」完整存在：公司主体/变更日期/品类/变更明细（调出仓/调出库位/调入仓/调入库位/调出数量/目标货物属性）/附件/保存草稿/提交审核；此前因 repo grep 无 change_scene 而误判 FEATURE_MISSING。
- 期望/口径：以运行环境实测为准；真根因为执行器未填变更表单（FORM_GAP），需按截图字段写专用库存变更执行器。
- 证据：caselib/reports/ui/aitf-haitian-RQ-20261230-SMOKE-006/ui/TC-ST-019.png
- 复现/复测步骤：查看该截图与 warrant 页面。
- 复测判据：库存变更专用执行器填单保存后 TC-ST-019 步骤1 落库。
- 归属/处置：测试平台｜修正台账口径；库存变更表单字段录入执行器。
  - 2026-12-31T03:51:05.670Z OPEN：登记
