# AITF 改造清单（按需求锚点重组）

> 依据：2026-12-24 八域专家审查报告（B1–B9 阻断、S1–S7 严重/一般），按产品目标重新归位。
> 原则：每批做完全量回归 + 演练轮次重跑，防止修 A 破 B；未实测维度（压测/变异/真机矩阵/WCAG 全量）分期做，不阻塞主线。

## 需求锚点 → 问题映射

| 你的需求 | 现状差距 | 对应问题 |
|---|---|---|
| 1. 防线不可绕过（人拍板、AI 不代签、产物防篡改） | 审批后执行代码可被替换；自检/令牌/哈希存在假绿与口径错误；命令注入面 | B4、B5、S1、B3 |
| 2. 唯一人工入口必须永远可用（交钥匙） | 审核页可被单请求打崩；路径穿越越权；REWORK 退回后死单 | B1、B2 |
| 3. 不卡死（停滞检测、可恢复） | REWORK 永久死锁；崩溃后 EXECUTING 死锁；state.json 非原子无锁；停机码被遮蔽；资源无上限 | B2、B8、S6、S4（收敛版） |
| 4. 节点专业专注（用例/报告给人前自检、决策依据充分） | 契约状态名漂移无机检；审核页决策信息不足；报告缺发布建议/检出率；指标无口径 | B7、S2、B9（收敛版） |
| 5. 交钥匙：别人开箱就用 | README 教的命令直接报错；walkthrough 失效；指纹含绝对路径换根即失效；领域词硬编码；死代码与不可移植测试 | B6、S5、S7 |
| 6. 工具不保存测试对象文档（架构原则） | 基本满足，无需改动；仅做可移植性加固（S5），不属于缺口 | — |

## 批次计划

### 批次 1：防线正确性（先让已有防线变成真的）✅ 已完成（2026-12-24，18/18 单测全绿）
| # | 动作 | 验收标准 | 状态 |
|---|---|---|---|
| 1.1 | B2：`reject()` 写 `rework_from`；approve 支持 REWORK 重审；**重审必须重做 L0/L1 自检并重签令牌**（reject 同时删除自检记录与未消费令牌，机械强制）；serve/next 给恢复指引 | cases/report 两条退回→修订→重审→归档 E2E 全绿 | ✅ 测试 14/15 |
| 1.2 | B5：拆分令牌消费与漂移断言（禁 OR 正则）；零可执行步骤判 `INCOMPLETE`；`recordL1` 按检查项 ID 与 findings 双向一一映射（no 项必须有发现、幽灵发现拒绝、basis 非法拒绝）；补 L1 负向单测 | 令牌 4 类拒绝精确错误码；映射 4 场景全红 | ✅ 测试 10/16/17 |
| 1.3 | S1：抽 `core/hash.mjs` 统一字节流 SHA256（PNG 与 sha256sum 一致）；`verifyToken` 重算 + timingSafeEqual（新增 `EXEC_TOKEN_TAMPERED`）；design() v2 空守卫补实；summarize 补 UNVERIFIED/INCOMPLETE | PNG 口径测试；篡改 token 被拒 | ✅ 测试 18 |

### 批次 2：安全与崩溃恢复 ✅ 已完成（2026-12-24，23/23 单测 + 页面级演练 + SIGKILL 演练通过）
| # | 动作 | 验收标准 | 状态 |
|---|---|---|---|
| 2.1 | B1：decodeURIComponent 异常边界返回 400；id 白名单 `^[A-Za-z0-9._-]+$` 禁 `..`；path.resolve 包含性校验（`core/fsutil.mjs` campaignDir，CLI 与 serve 双入口）；审批改 POST-only（GET→405，请求体 16KB 上限→413）；no-store 头；全局异常边界 | 穿越/非法编码变体全 400/404，服务不崩（单测 + 真实 serve 探测验证） | ✅ |
| 2.2 | B3：`runArgv`（shell:false）为安全原语，`runCommand` 保守分词+元字符拒绝；`renderTemplate` 值白名单（TEMPLATE_VALUE_REJECTED）；ctrm.mjs 改 argv 数组 + mode 枚举 + st/only 白名单 | 注入载荷（`;`/反引号/`$()`）全部 COMMAND_REJECTED，无额外命令执行 | ✅ |
| 2.3 | B4：execute 统一走 `resolveSteps`（含 impl 越界 STEP_IMPL_OUT_OF_ROOT）；steps/index.json 与全部 impl 经 `hash.mjs stepsTree` 纳入用例签名（stepsPinned 标记）与令牌 artifactHash——旧轮次无标记行为不变（向后兼容） | 放行后改 impl/index → EXEC_TOKEN_ARTIFACT_DRIFT + 守卫拒绝；resolveSteps 报 STEP_TAMPERED | ✅ |
| 2.4 | B8：`writeTextAtomic`（临时文件+rename）统一落盘（state.mjs/token.mjs）；令牌消费与 EXECUTING 迁移合并单次原子写（consumeToken transitionTo）；新增 `resume` 命令（EXECUTING 中断→重签令牌→幂等重放，留痕 transitions） | 真实 SIGKILL 中途杀进程 → resume exit 0 → PASS → WAIT_REPORT_REVIEW；state.json 始终可解析 | ✅ |
| 2.5 | S3（收敛）：tokenFile/baseUrl 根包含校验；证据落盘统一 redact()；审计写失败显式告警 | 越界凭据路径被拒；敏感串掩码 | ⏳ 移入批次 4 |
| 2.6 | （演练新增）readBody 溢出不销毁连接（否则客户端收不到 413）——批次内自查抓出并修复 | 超限 POST → 413 响应可达，服务存活 | ✅ |

### 批次 3：对账与可移植（文档=可执行判据）✅ 已完成（2026-12-24，单测 26 通过 / 1 显式 skip + NEW→REUSE 两轮演练通过，连跑 3 次全绿）
| # | 动作 | 验收标准 | 状态 |
|---|---|---|---|
| 3.1 | B6：README/walkthrough 按 v2 重写（start/next/serve/审核页点击主线 + REWORK/resume 说明）；演练脚本改临时 root、全部签名走审核页 POST+same-origin | 临时目录逐条执行退出码全 0，走完 NEW→REUSE 两轮 ✅（连带修复两个真缺陷：start/intake 漏产出 需求分析.md 致 U01 阻塞；walkthrough 全程不污染仓库） | ✅ |
| 3.2 | B7：契约 N1/N2 改 WAIT_CASE_REVIEW（WAIT_ANALYSIS_REVIEW 单列为 v1 兼容态）；N3/N5 补 approval_channel=review-page；新增契约一致性机检（契约↔state.mjs GATES↔initCampaign 三方互钉） | 变异契约字段（实测改回 WAIT_PLAN_REVIEW）必须测试失败——已实测抓到 ✅ | ✅ |
| 3.3 | S5：指纹改相对真源路径+内容哈希（computeFingerprint 带 root，相对真源按项目根解析）；停用词外置 config.stopWords（BASE_STOPWORDS 去领域词 huanghe） | 同项目跨根目录 digest 一致且判 REUSE ✅；顺带修掉「相对真源按 CWD 解析→MISSING 假指纹」真缺陷 | ✅ |
| 3.4 | S7：core/bin 全部裸 JSON.parse 统一 readJson（报文件路径+解析原因）；哈希引用收敛 hash.mjs（state.mjs 停止转发 sha256/hashFile）；ctrm 正向用例改 t.skip（AITF_CASELIB 配置后才跑） | 干净连跑 3 次全绿 ✅，TAP 显式 skip ✅ | ✅ |

### 批次 4：产品化收尾（面向"给别人用"）✅ 已完成（2026-12-24，单测 46/46 全绿 + c8 分支覆盖 80.48%/行 94.9% 过门槛 + NEW→REUSE 演练回归通过）
| # | 动作 | 验收标准 | 状态 |
|---|---|---|---|
| 4.1 | B9（收敛）：新增 `core/metrics.mjs`（指标唯一口径 + 纯函数可复算 + 缺陷登记/人工闭环 closeDefects）；`expect.verdict` 改断言比对（不匹配即 FAIL 留痕，禁止改判）；R06 结论口径单源化（expectedConclusionOf 下沉 metrics.mjs，review/report 同源）；design() 落 TEST-PLAN.md（含准出准则） | DEFECT 闭环 E2E 走通（登记→人工闭环→报告审签→归档）；指标两次复算逐字段一致（单测钉死） | ✅ |
| 4.2 | S2：审核页按闸门渲染决策视图（cases 全文步骤链/断言/参数 + L1 五要素发现表；report 结论/汇总/逐用例判定/证据索引/缺陷清单）；REWORK 页显示退回原因；无 L1 记录不伪造卡片；对比度修正（--mut #5f6672≥4.5:1）+ :focus-visible 键盘可达 | 仅凭审核页可完成决策（cases/report 两种闸门 + 降级路径单测全覆盖） | ✅ |
| 4.3 | S4（收敛）：审计日志/预算轨迹轮转（超限归档 .1）；步骤级硬超时（STEP_TIMEOUT→归属环境）+ 命令输出截断（512KB 标注）；**票据吊销**（同票重发作废旧票、审批成功吊销余票、重放必 409）；hashTree 限额 fail-closed（文件数/字节超限拒绝生成指纹） | 旧票重放 409（单测）；长跑日志有界；限额测试全绿 | ✅ |
| 4.4 | S6：同错重试与停滞阈值解耦——STALL_REPEAT_ERROR=连续同错（streak），RETRY_LIMIT=同一动作累计失败（按 label 计数，首次尝试不计）；阈值边界写入代码注释；三组单测（连续/间歇/阈值可调） | 两组停机码均按定义触发；retry_limit=5 时间歇 4 次不停机 | ✅ |
| 4.5 | CI 门禁：package.json（test/coverage/contract:check）+ scripts/ci.sh 本地等价 + .github/workflows/ci.yml；门禁=c8 分支≥80%+行≥80%（core/adapters/bin 全量 fail-closed）+ 契约一致性机检 | 实测 coverage 命令过门槛（80.48%）；CI 配置就绪 | ✅ |

## 明确降级/缓行（不阻塞复评主线）
- WCAG 全量扫描、真机浏览器矩阵、变异测试、性能压测基线、SAST/DAST/SCA 联网扫描 → 接 CI 后分期补，先落「测试设计」占位。
- `RQ-20261224-001 不在仓内`为范围工件（演练资产属工作区 `qa/validation-v2/`，工具不含项目数据是有意设计），不记缺陷。

## 语义决策（已定，执行时不再问）
- REWORK 重审语义：退回后产物已变，**必须重做 L0/L1 自检并重签令牌**，旧自检不得复用。
- 契约状态名以 v2 为准（WAIT_CASE_REVIEW），v1 的 WAIT_PLAN_REVIEW 作为兼容态单列。

## 本轮教训固化（来源：外部评审 vs 自评的落差复盘）
1. **交付三件套门禁**：每批完成时的汇报必须包含「完成结论 + 已知风险清单 + 未验证边界」三件，只报完成不算交付。
2. **对抗性自审**：每批收尾做一轮攻击者视角自审，固定四个方向——篡改产物/打崩进程/注入载荷/跳步越权；发现项如实进风险清单，不得修饰。
3. **根因认知**：作者自审违反 IEEE 1028（本工具自己写入的原则）；同源测试是循环论证（测试只会断言实现已做到的事）。批次 1 的 B5/S1 与此教训同病同源，修复时一并验证。
