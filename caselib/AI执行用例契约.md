# AI 可执行用例契约（caselib）

给 AI 自动执行的用例，必须同时满足「机器可执行」与「判定明确」。本文件是约束，用例文件 `cases/*.yaml` 都遵守它。

## 1. 一条 AI 可执行用例的必备字段

| 字段 | 作用 | AI 怎么用 |
|---|---|---|
| `id` / `title` | 唯一标识与目的 | 定位、报告引用 |
| `routes` | `<METHOD> <path>`，与源码基线核对过 | 告诉 AI 调哪个接口 |
| `exec` | 请求序列：`method/path/query/body/auth`，**值为具体数据，无占位符** | 直接照此发 HTTP，无需推断 |
| `expect` | DSL 断言数组，由 `tools/run.py` 判定 | 执行器逐条判，产出 pass/fail |
| `assertions` | 每条断言标 `kind`：`http/body/db/field/ui/manual` | 区分执行器能判 vs AI 要额外做 |
| `data.pool/refs/cleanup` | readonly/writable/synthetic/none；具体 ID；清理方式 | 决定能否安全自动跑、跑完怎么收尾 |
| `preconditions` | 前置状态/数据/账号 | 不满足则标 blocked，不硬跑 |

## 2. 断言分两类，AI 必须区别处理

### A. 执行器自动判定（`expect` 里的 DSL）
`tools/run.py` 支持，AI 直接跑 `python tools/run.py --id <ID>`：
- `json` 响应是 JSON
- `http=N` HTTP 状态码 == N
- `code=N` / `code!=N` 业务码
- `msg~关键字` message 含关键字
- `has:字段` 字段非空
- `list:字段` 字段是数组
- `no_leak` 无 SQL/类名泄露
- `binary` 二进制响应

### B. DB 断言现已机器可判（2026-11-20 起）
测试环境 DB 已接入：`192.168.1.20:3306 / jianong-ctrm / root`（见 `tools/dbcheck.py` 的 `DB_CFG`）。
`kind: db` 断言改为结构化 `{sql, expect}`，由 `tools/dbcheck.py` 查库按期望判定，不再靠 AI 主观叙述：

```yaml
- kind: db
  sql: "SELECT COUNT(*) FROM sys_dict WHERE dict_code='input_type' AND parent_id!=0"
  expect: count=4
```

expect DSL：`count=N` / `count>=N` / `count<=N` / `eq=V` / `ne=V` / `set=a,b,c` / `contains=V` / `empty` / `not_empty` / `rows>=N`。
**安全红线**：`dbcheck.py` 拒绝一切非只读 SQL（insert/update/delete/drop/alter…）；DB 仅测试环境使用。

### C. 仍需 AI 人工判定的断言
- `kind: ui`：需前端页面/截图，走浏览器控制
- `kind: manual`：需人工判定，保持 `not_run`

**红线**：`kind: db` 的断言未被 `dbcheck.py` 核验时，整条用例不得标 pass——否则是假阳性。

## 3. 值必须具体，不留占位符

AI 不能推断 `<从合同详情取订单ID>` 这类占位。`exec.body/query` 里必须写真实值：
- 稳定样本 ID 取自 `testdata/data_pools.yaml` 的 `readonly_refs`
- 枚举用具体数字（inputType=1/2/3/4，不用"合法值"）
- 需要动态取值的（如上一步返回的 id），拆成多步 `exec`，或标记该用例 `status: draft` + `needs-real-id` tag，由 AI 先查再填

## 4. 安全分级（写操作已在测试环境授权直接执行）

用户已授权：操作类执行完全限制在**测试环境**（`public.inner.efunong.com` + DB `192.168.1.20/jianong-ctrm`），可直接接管，无需逐次确认。

| pool | AI 行为 |
|---|---|
| `readonly` | 可直接批量自动执行 |
| `synthetic` | 用合成/测试数据，执行后按 `cleanup` 清理；失败按真实缺陷报告 |
| `writable` | 仅测试环境，禁止对 `testdata/data_pools.yaml` 标记的存量单据操作 |
| `none` | 无数据依赖 |

**执行后必须核主表零污染**：写用例跑完查库确认未残留脏数据（如 ITYPE-01 事务回滚后 `dbt_contract_delivery` 当天新增0条）。
`--no-write` 参数可跳过 synthetic/writable 用例，只跑只读回归。

## 4.5 完整执行器（接管入口）

`tools/run_full.py` 是 AI 接管的统一入口，一次跑完三层判定：
```
python tools/run_full.py              # 全部用例（含写操作）
python tools/run_full.py --no-write   # 只跑只读
python tools/run_full.py --id BIZ-ITYPE-04
```
它做四件事：① 逐步骤发 HTTP（每步查 HTTP≠200，堵住旧 run.py 只判最后一步的漏判）；② `expect` DSL 判最后一步；③ `kind:db` 断言调 dbcheck 查库判定；④ 输出 PASS/FAIL + 每条实际值 + 哈希日志到 `reports/full-<时间戳>.log`。
**判定标准就是用例里的期望结果**——不靠 AI 主观叙述。审计留痕用 `tools/audit_replay.py`。

## 5. 本次提交（3acca03）用例的实测基线

2026-11-20 17:05 用 `tools/run_full.py` 完整执行（HTTP+DB+写操作）：**PASS 7 / FAIL 2**，证据 `reports/full-20261120-170504.log`。

可信基线（写入 expect）：
- inputType 过滤：=1 多条值集合{1}；=3 命中1条(id=4971,值3)；=2/4/99 命中0条
- 字典：dictCode=input_type 返回5条（1父 parentId=0 + 4子 parentId=3700，dictValue=1/2/3/4）；DB 核验子项 `count=4`、`set=1,2,3,4` 均 PASS。注意 SQL 文件写 parent_id=3200，库里实际 3700，以库为准
- 作废守卫：sourceContractId=999999999 → code=505「原合同不存在」；sourceContractId=176806(真实status=7) → code=505「原合同已作废，无法再次发起作废申请」，两条均 PASS
- 销售合同编码：提交后新建（`created_at>='2026-11-20 14:00:00'`）6条 sales_type=2 全部 customer_contract_code==contract_code，DB `count=0` PASS；存量435条不等是历史遗留，不在新规则范围

两个真实 FAIL（不是用例写错，是环境/草稿态实情）：
- **BIZ-ITYPE-01**：写操作触发 `dbp_account_item.ref_biz_no`（NOT NULL 无默认值）SQL 异常，code=505；事务回滚，当天新增提货单0条（主表零污染）。这是测试环境表结构缺陷，修复前该用例持续 FAIL。另：提货明细必须带 `contractId`（源码 ContractDeliveryService:780 getContractById(item.getContractId())），否则 NPE→网关401——用例已补此字段
- **BIZ-INVALID-03**：draft 用例，`id=0/sourceContractId=0` 占位符未填真实状态14的合同，返回「原合同不存在」而非「正在作废中」。保持 draft，构造真实数据后才可 active

## 6. AI 执行流程（固定）

1. 读用例文件 → 按 `data.pool` 分级：readonly 直接跑，write-isolated 先确认租户
2. `python tools/run.py --id <ID>` 执行 `expect` DSL 断言
3. 对 `kind: db/field/ui/manual` 断言逐条核验，查不到的标 blocked 不标 pass
4. 写操作按 `cleanup` 收尾并核对主表未被污染
5. 输出：用例ID / pass|fail|blocked / 每条断言实际值 / 证据（response 摘要或查询截图）
