# 诊断报告 · RQ-20261230-SMOKE-006

- 评审员: blind-d1d2 · 时间: 2026-12-31T05:41:36.052Z
- 诊断 17/17 条

## 动作队列：executor-todo（11 条）
- **TC-BL-004** [FORM_GAP conf=0.55] 
- **TC-BL-008** [FORM_GAP conf=0.6] 
- **TC-BL-012** [FORM_GAP conf=0.5] 
- **TC-DH-004** [FORM_GAP conf=0.75] 
- **TC-DH-005** [FORM_GAP conf=0.6] 
- **TC-DH-006** [FORM_GAP conf=0.7] 
- **TC-MD-001** [FORM_GAP conf=0.85] 
- **TC-ST-012** [FORM_GAP conf=0.8] 截图证伪台账：库存变更单表单存在
- **TC-ST-019** [FORM_GAP conf=0.9] 截图见完整变更表单+保存草稿/提交审核
- **TC-WL-002** [FORM_GAP conf=0.85] 
- **TC-WL-006** [FORM_GAP conf=0.9] 

## 动作队列：update-truth（5 条）
- **TC-CU-003** [NAV conf=0.85] 
- **TC-IN-007** [NAV conf=0.6] 销项用例落在采购发票页
- **TC-RG-001** [CASE_DEF conf=0.75] 计划 reverse 路由与实际合同创建动作错配
- **TC-ST-005** [CASE_DEF conf=0.7] 
- **TC-SY-002** [CASE_DEF conf=0.8] 

## 动作队列：defect-draft（1 条）
- **TC-IN-002** [PRODUCT conf=0.7] 发票匹配弹「请求的接口不存在」，manualMatchAsync 疑缺失

> 纪律：本报告全部为诊断意见；裁决唯一来源仍是脚本执行链。update-truth 类修复须人审后手工应用；defect-draft 须人审后用 defect_register.mjs add 登记。
