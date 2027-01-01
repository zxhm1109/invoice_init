# 诊断报告 · ADAPT-FORMCREATE-FINAL3

- 评审员: agent-独立会话-20261231 · 时间: 2026-12-31T06:34:05.852Z
- 诊断 25/25 条

## 动作队列：update-truth（12 条）
- **TC-MD-004** [CASE_DEF conf=0.6] 表单链路五步全 ok 且真实建单 HTAI-TCMD004 已确证；失败断言是 5 组字典扩展的全局生效、付款方式追加保留等负向/跨模块联动，而步骤 ui 全部 unresolved（无按钮无字段），断言范围超出本轮建单链路可确证范围，属用例断言/步骤真源问题。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…HTAI-TCMD004 已确证; stepsPlanned[0].ui.unresolv
- **TC-MD-011** [CASE_DEF conf=0.55] 步骤1为负向场景「不填期货代码与关联品牌直接保存」，预期被必填校验拦截、库内无新增行；执行器填报/确定均 ok 但「保存后库内未查到新增行」恰与拦截预期一致，却被 FORM 断言按「必有新增行」判失败。用例正负场景混排、未按场景拆分断言，属用例定义与执行链路不匹配。｜证据: stepsPlanned[0].action=新增品类时不填期货代码与关联品牌直接保存; failedAssertions[0].actual=保存后库内未查到新增行
- **TC-MD-014** [CASE_DEF conf=0.65] 填报失败留痕「请输入｜未填字段：型号规格(label 不存在)、备注(label 不存在)」，即步骤真源写的字段「型号规格/规格」在型号规格弹窗中实际不存在对应 label，步骤控件与页面实际不符导致必填未填被拦截，属用例控件真源问题。｜证据: failedAssertions[0].actual=表单提示：请输入…未填字段：型号规格(label 不存在)、备注(label 不存在); stepsPlanned[0].ui
- **TC-MD-018** [CASE_DEF conf=0.6] 真实建单 HTAI-TCMD018 已确证、五步链路全 ok；两条失败断言均为「字典扩展全局表单生效」「付款方式追加且原值保留/LC 归类」这类跨模块联动核对，步骤 ui 全部 unresolved（route /setting/basic/unit 无按钮字段），断言未拆分为可｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…; failedAssertions[1].actual=STEP_NOT_EXECUTE
- **TC-DH-001** [CASE_DEF conf=0.65] 真实建单 LDS34DP1261231028 已确证（保存草稿 ok、落库核对 ok）；失败断言是「审核通过后=待提货、按 payment_rate 生成货款账单金额公式」，计划步骤含提交审核/完成审核/查账单，而执行器仅走到保存草稿，断言未拆分到可执行粒度，业务断言未逐项确证。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP1261231028 已确证; stepResults[3].action=
- **TC-DH-002** [CASE_DEF conf=0.65] 真实建单 LDS34DP1261231029 已确证；三条失败断言（一口价/已定价基差/移库子合同的货款账单金额）均要求四类合同各建单、提交审核并完成审核后查账单，执行器仅建 1 单保存草稿；且计划路由 /delivery/sale/apply 与实际导航 /delivery/p｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP1261231029; stepsPlanned[0].ui.route=/
- **TC-DH-003** [CASE_DEF conf=0.65] 真实建单 LDS34DP1261231030 已确证；失败断言要求四类货物类型（完税现货/标准仓单/保税货/海运提单）各建单并核对出入库/仓单过户/背靠背分流及提货方式只读带出，需 4 张单据加详情与出入库入口核对，执行器仅建 1 单保存草稿，断言范围远超建单链路。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP1261231030; failedAssertions[1].actual
- **TC-DH-006** [CASE_DEF conf=0.65] 真实落库 LDS34DP2261231003 成功（保存草稿 ok、落库 ok，符合背景事实真单号）；三条失败断言均为背靠背匹配状态、上游采购合同未提量追踪、不经仓无出入库入口等业务联动核对，需完成审核并跨单据/跨模块核对，本轮仅建单，业务断言未逐项确证，属断言真源超范围。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP2261231003 已确证; failedAssertions[1].ac
- **TC-DH-014** [CASE_DEF conf=0.65] 真实落库 LDS34DP2261231004 成功；唯一失败断言是负向场景「提货模式未选时提交被拦截并提示必选」，而本轮执行器走正向建单（填报+保存草稿成功），负向拦截行为未被触发也未确证；用例正负场景混排未拆分，业务断言未逐项确证。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP2261231004 已确证; stepResults[3].action=
- **TC-DH-021** [CASE_DEF conf=0.65] 真实落库 LDS34DP2261231005 成功；失败断言为分批出入库方向、库存实时增减、超额出库拦截等库存联动核对，需在提货单上执行出入库操作并核对在库量与出入库记录，执行器仅建单保存草稿，业务断言未逐项确证，属断言/步骤真源未拆分到执行粒度。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP2261231005; failedAssertions[1].actual
- **TC-DH-023** [CASE_DEF conf=0.65] 真实落库 LDS34DP2261231006 成功；失败断言为背靠背同规格匹配联动追踪采购合同未提量、规格不一致/超量匹配被拦截等跨单据业务规则核对，需匹配操作、负向尝试与出入库核对，执行器仅建单保存草稿，业务断言未逐项确证。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…LDS34DP2261231006; failedAssertions[1].actual
- **TC-CU-009** [CASE_DEF conf=0.6] 真实建单 HTAI-TCCU009 已确证（导航/新增集团/填报/提交/落库核对全 ok）；失败断言是「客户归属集团并支撑集团级授信」的跨模块联动核对，需在客户档案侧操作并核对授信，执行器仅完成集团建单链路，断言未拆分、超出本轮可确证范围。｜证据: failedAssertions[0].actual=STEP_NOT_EXECUTED…HTAI-TCCU009 已确证; stepsPlanned[2].action=将客户归

## 动作队列：data-prep（5 条）
- **TC-MD-005** [DATA conf=0.9] API 造数返回 http=200 但 success=false、code=506「该报价日期、品类、期货合约、取价口径已存在市场价格记录」，即 dbb_market_price 唯一键冲突：库内已存在同键历史数据未清理，前置数据不具备，非 UI 或产品问题。｜证据: failedAssertions[0].actual=API 造数失败…code=506 唯一键冲突提示
- **TC-MD-019** [DATA conf=0.9] API 造数 code=506「该报价日期、品类、期货合约、取价口径已存在市场价格记录」，唯一键冲突致前置价格记录未建成；本轮市场价格 5 条已改走 API 造数，凡报此错即为唯一键冲突（历史同键数据未清理），前置数据问题。｜证据: failedAssertions[0].actual=API 造数失败…code=506
- **TC-MD-020** [DATA conf=0.9] API 造数 code=506 唯一键冲突（同报价日期+品类+期货合约+取价口径已存在），前置价格记录未落库，附件上传等后续断言无从执行；与背景事实一致：本轮市场价格 API 造数失败即唯一键冲突，属前置数据未清理。｜证据: failedAssertions[0].actual=API 造数失败…code=506
- **TC-MD-026** [DATA conf=0.9] API 造数 code=506「该报价日期、品类、期货合约、取价口径已存在市场价格记录」，唯一键冲突；本用例本意即验证唯一键与取价校验，但前置造数被库内残留同键数据挡住，重复录入/边界校验场景未执行，属前置数据不具备。｜证据: failedAssertions[0].actual=API 造数失败…code=506
- **TC-MD-027** [DATA conf=0.85] API 造数 code=506 唯一键冲突致前置市场价格记录未落库，导出/下载 .xlsx 与选品类带出交易所编码等断言在无数据基础上未能确证；失败根因是同键历史数据未清理，非导出功能本身问题。｜证据: failedAssertions[0].actual=API 造数失败…code=506

## 动作队列：executor-todo（6 条）
- **TC-MD-007** [FORM_GAP conf=0.6] 导航与点击「新增主体」均 ok，但「填报表单」ok=false、点击「确定」ok=false、落库核对 ok=false，断言 actual=未点击保存/提交；弹窗字段填报失败导致保存从未执行。因无错误文案/截图留痕，具体是哪个字段定位失败需执行器侧补充，但可判定为执行器弹窗填报｜证据: stepResults[2].ok=false; stepResults[3].ok=false; failedAssertions[0].actual=未点击保存/提交
- **TC-MD-013** [FORM_GAP conf=0.7] 导航/点击「新增」/填报表单均 ok，但点击「确定」ok=false、落库核对 ok=false，断言 actual=未点击保存/提交；填报完成但保存按钮未成功点击（或点击时弹窗已因校验关闭），属执行器保存链路能力缺口。｜证据: stepResults[3].ok=false; stepResults[4].ok=false; failedAssertions[0].actual=未点击保存/提交
- **TC-ST-012** [FORM_GAP conf=0.85] 点击「保存草稿」被表单校验拦截：「变更明细不能为空」；已填字段仅公司主体/变更日期/品类/备注四个表头字段，明细行（商品/数量/调出仓/调入仓等）完全未填报，属执行器明细行填报能力缺口，与用例无关。｜证据: failedAssertions[0].actual=表单提示：变更明细不能为空｜字段值=[公司主体/变更日期/品类/备注]
- **TC-ST-019** [FORM_GAP conf=0.85] 与 TC-ST-012 同根因：保存草稿被「变更明细不能为空」拦截，字段值仅含表头四项（公司主体/变更日期/品类/备注），计划中的明细字段（调出仓/调入仓/商品/货物属性/数量/调出库位）均未落到明细行，执行器明细行填报能力缺口。｜证据: failedAssertions[0].actual=表单提示：变更明细不能为空｜字段值=[公司主体/变更日期/品类/备注]; stepsPlanned[0].ui.fields
- **TC-WL-001** [FORM_GAP conf=0.75] BLOCKED：建单被 el-select 控件阻塞，表单提示「请输入」，已填运单类型/关联业务/采销类型/收货公司/收货联系人等，仍有必填下拉未选择导致校验拦截；且计划动作是「保存草稿」而实际点击了「提交」，下拉必填字段未填属执行器弹窗字段填报缺口。｜证据: blockReason=表单级建单被 el-select 控件阻塞：表单提示：请输入｜字段值=[运单类型…]; stepResults[3].action=点击「^提交$」（计划为
- **TC-WL-002** [FORM_GAP conf=0.75] 与 TC-WL-001 同根因：运单新建表单被 el-select 必填校验阻塞（提示「请输入」，已填运单类型/关联业务/采销类型/收货公司等，仍有下拉未选），草稿运单未建成，手动关联提货订单无从执行；属执行器弹窗下拉字段填报能力缺口。｜证据: blockReason=表单级建单被 el-select 控件阻塞：表单提示：请输入｜字段值=[运单类型…]; stepResults[4].ok=false

## 动作队列：manual-review（2 条）
- **TC-MD-016** [OTHER conf=0.5] 导航(实际 /setting/basic/contract-month)/新增/填报/确定四步全部 ok=true，但断言「保存后库内未查到新增行」，且数据包无落库核对步骤、requestsTail 为空、无截图；既无接口响应也无查询条件留痕，无法区分保存接口静默失败、落库核对键｜证据: stepResults[3].ok=true; failedAssertions[0].actual=保存后库内未查到新增行; requestsTail=[]
- **TC-MD-025** [OTHER conf=0.5] 计划路由 /setting/common/warehouse，实际导航 /setting/common/location；UI 四步（导航/新增/填报/确定）全部 ok=true，但落库核对 ok=false 且断言「保存后库内未查到新增行」；无 requestsTail、无截图｜证据: stepsPlanned[0].ui.route=/setting/common/warehouse; stepResults[0].action=导航至 /setting/com

> 纪律：本报告全部为诊断意见；裁决唯一来源仍是脚本执行链。update-truth 类修复须人审后手工应用；defect-draft 须人审后用 defect_register.mjs add 登记。
