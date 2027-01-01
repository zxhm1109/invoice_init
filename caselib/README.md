# 用例库（caselib）

**唯一真源。** 增量选择、PR 生成、覆盖率统计都读 `index.json`，不再从 Markdown 里正则抓用例。

## 为什么重建

旧做法把 docs/*.md 的用例表反向映射到接口，一条用例会被挂到整个模块的路由上：

| 用例 | 旧映射 | 实际 | 后果 |
|---|---|---|---|
| A-02 错误密码 | 13 条 `/huanghe/user/*` | 1 条 `/user/userLogin` | 覆盖率虚高，裁剪不准 |
| C-01 分页第 1 页 | 33 条 `settlePeriod` 路由 | 1 条 `/settlePeriod/query` | 改任意结算期接口都会触发它 |

新库一条用例精确到 1~3 个接口，覆盖数字因此从 24% 掉到 **5%**——那不是退步，是把水分挤掉了。

## 当前规模（2026-11-20 全量补实后）

| 指标 | 数量 |
|---|---|
| 用例总数 | 727 |
| active（可执行、断言可判定） | 685 |
| 其中带 `exec` 可自动执行 | **580** |
| draft（探测受限，原因已注明） | 41 |
| deprecated | 1 |
| 路由总数 | 621 |
| active 覆盖 | **580（93%）** |
| 完全空白 | 0 |

按域：base 131/132、contract 129/143、pay 94/105、forward 54/56、stock 35/35、
user 33/33、power 29/31、system 22/30、agent 29/31、approve 9/10、report 8/8、msg 5/6。

上一轮的数字是 active 105 / 覆盖 33（5%）。提升不是靠人写，是 `extract_params.py`（源码抽入参）+
`probe_routes.py`（安全探测）+ `gen_regression.py`（基线转断言）三步自动生成的。
详见 `reports/回归验证报告-20261120.md`。

## 目录

```
caselib/
  schema.json            单条用例的 JSON Schema
  cases/
    00-auth.yaml         认证 + 鉴权（A/B）
    01-api-contract.yaml 契约 + 数据一致性（C/D）
    02-security.yaml     安全专项（E）
    03-perf-availability.yaml 性能/可用性（F/G）
    biz-*.yaml           业务用例（BIZ-*）
    _auto/*.yaml         自动生成（621 条），含 exec/expect，按域一个文件
    _auto/_reg-core.yaml 33 个核心接口的可执行版（与手工 BIZ 用例互补）
  tools/
    clib.py              加载/校验/索引/覆盖率
    scaffold.py          从 621 条路由生成骨架
    extract_params.py    源码 → 入参契约（DTO/参数/前置校验）
    probe_routes.py      安全分级探测 → raw/probe.json
    gen_regression.py    探测基线 → active 用例（覆盖骨架，保留原 ID）
    run.py               执行 + 断言 + 失败归类报告
  index.json             编译产物（不要手改）
  raw/                   params.json、probe.json、token.txt、数据基线
  reports/               coverage.md、run-latest.md、run-*.json、回归验证报告
```

## 一条用例长什么样

```yaml
- id: BIZ-SP-14
  title: 已确认记录删除
  domain: settle            # 业务域，见 schema.json
  module: settlePeriod      # Controller/模块名
  type: 状态机              # 功能/契约/数据一致性/状态机/权限/安全/性能/可用性/兼容
  priority: P0
  status: active            # active / draft / deprecated
  basis: 缺陷回归            # 源码/探索测试/缺陷回归/PR变更/需求/线上问题
  routes: [POST /huanghe/settlePeriod/delete]   # 精确到方法
  preconditions: [存在已确认的结算期]
  data:
    needs: [已确认结算期]
    pool: readonly          # readonly / writable / synthetic / none
    refs: ["settlePeriod:confirmed"]
    cleanup: 不可恢复，禁止在存量数据上复现
  steps:
    - {action: 删除 status=2 的记录}
  assertions:
    - {kind: body, expr: "code != 0（与 confirm/update/invalid 一致）"}
    - {kind: db, expr: "记录仍可被 getById 查到"}
  result: {status: fail, at: "2026-11-18", note: "code=0，记录被物理删除"}
  defects: [B-04]
  tags: [biz, state, p0, destructive]
```

字段含义全部在 `schema.json`，机器校验也在那儿。

## 编号规则

| 段 | 格式 | 用法 |
|---|---|---|
| 横切 | `A-01`…`G-04` | A 认证 / B 鉴权 / C 契约 / D 数据 / E 安全 / F 性能 / G 可用性（沿用历史编号，不重排） |
| 业务 | `BIZ-<模块缩写>-NN` | SP 结算期、DC 提货确认单、CD 提货单、TT 交易单、CT 合同、DT 字典 |
| 接口骨架 | `API-<域大写>-NNN` | 由 `scaffold.py` 生成，一接口一条 |
| PR 草稿 | `PR-<yymmdd>-NN` | 由 `pr2case.py` 生成，默认不入库 |

ID 一旦分配不复用。废弃用例保留并标 `deprecated`，不删除——历史报告里还引用着。

## 状态机

```
draft ──评审──> active ──失效──> deprecated
  │                │
  └──补参数/断言────┘
```

- **draft**：断言是通用模板（能通、参数校验在、不吐内部信息），**不算覆盖**。
- **active**：参数具体、断言可机械判定、数据引用落到清单里的 ID。
- **deprecated**：环境/业务已不适用，保留追溯。

## 用例怎么来、怎么更新

| 场景 | 命令 | 产出 |
|---|---|---|
| 接口清单变了（新增/删除 Controller） | `python tools/extract_params.py` → `scaffold.py` | 补骨架，不改已有用例 |
| 环境基线变了（数据补齐、缺陷修复） | `python tools/probe_routes.py` → `gen_regression.py` | 重算 621 条期望值 |
| 只想跑回归 | `python tools/run.py --all` | `reports/run-latest.md` |
| 手工业务用例 | 直接编辑 `cases/biz-*.yaml` | 不动自动文件 |

**注意**：`gen_regression.py` 会整体覆盖 `cases/_auto/*.yaml`。手工调整请写到 `cases/biz-*.yaml`
或 `cases/_auto/_reg-core.yaml` 之外的文件，否则下次重算会丢。

探测的期望值有两类，含义完全不同：

- **绿线**（`code=0`）：当前正常 → 断言"保持正常"
- **红线**（`code!=0` / `http=200`）：当前不合规 → 断言"应该合规"，**红了才是对的**，代表缺陷未修

所以看 `run-latest.md` 时，先看失败归类，不要直接当"用例写错了"。

## 命令

```bash
python tools/clib.py stats          # 按类型/优先级/结果统计
python tools/clib.py validate       # 结构 + 路由存在性 + 方法匹配 + 状态一致性
python tools/clib.py validate-file ../pr2case/out/xxx.yaml   # 校验 PR 草稿
python tools/clib.py index          # 重建索引（改完 YAML 必跑）
python tools/clib.py coverage       # 覆盖率与缺口 → reports/coverage.md
python tools/clib.py show BIZ-SP-14
python tools/clib.py routes /huanghe/contractDelivery/settle
python tools/scaffold.py --dry      # 还有多少路由没有 active 用例
python tools/scaffold.py --domain base   # 只补某个域（会覆盖该域 _auto 文件）
python tools/extract_params.py      # 源码 → raw/params.json（621 路由入参契约）
python tools/probe_routes.py --workers 4        # 全量安全探测，约 26s
python tools/probe_routes.py --only pay,stock   # 只探某个域
python tools/gen_regression.py      # 基线 → active 用例
python tools/run.py --all --workers 5          # 执行 580 条，约 35s
python tools/run.py --domain report --priority P0
python tools/run.py --id API-PAY-001,REG-CONTRACT-003
```

## 校验规则（error 会挡住 CI）

1. 必填字段齐全，ID 符合命名规则且全局唯一
2. 路由必须存在于源码基线（`routes_code.json`），且 HTTP 方法匹配
3. `active` 必须有 assertions；`功能` 类必须有 steps
4. `result.status=fail` 要关联缺陷或写 note
5. `data.pool=writable` 必须写 cleanup
6. `draft` 不能同时被标 `approved`
7. 同模块内标题不重复（warn）

## 与其他部件的关系

```
源码 routes_code.json ──┐
                        ├─→ mapping.json（文件/域/路由）
cases/**/*.yaml ────────┴─→ index.json ─→ select_tests.py（增量选择）
                                      ├─→ pr2case.py（PR 命中已有用例）
                                      └─→ coverage.md（缺口）
```

数据引用（`data.refs`）对应 `qa/testdata/测试数据清单.md` 的实体与 ID，写用例时直接抄清单里的值，不要临时捞。
