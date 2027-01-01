"""零构建依赖的单人本地 AI 自主测试工作台 Web UI（挂载到 FastAPI GET /，无外部 CDN 依赖）。

五大本地工作区：
1. 任务与人审断点：发起 UT/API/UI/AI 任务、一键演示样例、筛选台账、门禁与存活变异体详情、WAIT_HUMAN 通过/重试/关闭、Markdown 报告导出
2. 本地项目直连：扫描本机目录（.py/OpenAPI/UI 定位器/AITF 轮次/Git）、AST 静态分析并一键跑真实 UT+AST 变异、L1-L5 定位审计、AITF 报告查看
3. AI 评测与需求沙箱：Agent 三层轨迹 / RAG / 蜕变 / Judge 标定与偏差 / OWASP ASI-AST / 需求 F-XXX 与 O-XXX 拆解 / 弱预言机防假绿 / 代码真源接地核验
4. 治理、缺陷与自愈：缺陷候选人工确认/驳回、自愈台账一键回滚、Flaky 隔离、用例与脚本资产库、本地修复知识库、审计日志
5. 本地设置与模型接入：热配置 OpenAI 兼容 / 本地 Ollama / Mock 模型、连通性实测、默认执行模式与 Token 预算管理、本机环境与 SQLite 诊断
"""
from __future__ import annotations

WORKBENCH_HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AI 自主测试平台 · 单人本地工作台</title>
<style>
  :root {
    --bg: #f4f6fa; --card: #ffffff; --fg: #111827; --muted: #64748b;
    --border: #e2e8f0; --primary: #2563eb; --primary-dark: #1d4ed8;
    --ok: #059669; --ok-bg: #d1fae5; --warn: #b45309; --warn-bg: #fef3c7;
    --err: #dc2626; --err-bg: #fee2e2; --info-bg: #eff6ff; --code-bg: #0f172a;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif; background: var(--bg); color: var(--fg); font-size: 14px; line-height: 1.55; }
  header { background: #0f172a; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; position: sticky; top: 0; z-index: 30; }
  header h1 { margin: 0; font-size: 17px; font-weight: 600; display: flex; align-items: center; gap: 10px; }
  .logo-badge { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 8px; background: linear-gradient(135deg, #2563eb, #0ea5e9); font-size: 13px; font-weight: 700; }
  .subline { font-size: 12px; color: #94a3b8; margin-top: 2px; }
  .status-pills { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .pill { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; font-size: 12px; background: #1e293b; color: #e2e8f0; border: 1px solid #334155; }
  .pill.ok { background: #064e3b; color: #a7f3d0; border-color: #065f46; }
  .pill.warn { background: #78350f; color: #fde68a; border-color: #92400e; }

  main { max-width: 1380px; margin: 18px auto 48px; padding: 0 16px; display: grid; gap: 16px; }
  .grid-kpi { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; box-shadow: 0 1px 2px rgba(15,23,42,.03); }
  .card h2 { margin: 0 0 12px; font-size: 15px; border-bottom: 1px solid var(--border); padding-bottom: 8px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .card h3 { margin: 12px 0 8px; font-size: 14px; color: #1e293b; }
  .kpi { font-size: 26px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi-label { font-size: 12px; color: var(--muted); }

  .tabs { display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 2px solid var(--border); padding-bottom: 0; }
  .tab-btn { background: transparent; color: var(--muted); border: 0; border-bottom: 2px solid transparent; border-radius: 0; padding: 10px 16px; font-size: 14px; font-weight: 600; cursor: pointer; margin: 0 0 -2px; }
  .tab-btn:hover { color: var(--fg); background: transparent; }
  .tab-btn.active { color: var(--primary); border-bottom-color: var(--primary); }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  label { display: block; font-size: 12px; color: var(--muted); margin: 8px 0 4px; font-weight: 500; }
  select, input, textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; font-family: inherit; background: #fff; color: var(--fg); }
  select:focus, input:focus, textarea:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 2px rgba(37,99,235,.12); }
  textarea { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; min-height: 120px; }
  button { background: var(--primary); color: #fff; border: 0; border-radius: 6px; padding: 7px 14px; font-size: 13px; font-weight: 500; cursor: pointer; margin-top: 8px; }
  button:hover { background: var(--primary-dark); }
  button.secondary { background: #475569; margin-left: 6px; }
  button.secondary:hover { background: #334155; }
  button.ghost { background: #f1f5f9; color: #1e293b; margin-left: 6px; }
  button.ghost:hover { background: #e2e8f0; }
  button.danger { background: #dc2626; margin-left: 6px; }
  button.danger:hover { background: #b91c1c; }
  button.sm { margin-top: 0; padding: 4px 9px; font-size: 12px; }
  .btn-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 8px; }
  .btn-row button { margin-top: 0; margin-left: 0; }

  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
  .b-ok { background: var(--ok-bg); color: var(--ok); }
  .b-warn { background: var(--warn-bg); color: var(--warn); }
  .b-err { background: var(--err-bg); color: var(--err); }
  .b-info { background: var(--info-bg); color: var(--primary-dark); }
  .b-muted { background: #f1f5f9; color: var(--muted); }

  pre { background: var(--code-bg); color: #e2e8f0; padding: 12px; border-radius: 8px; overflow: auto; max-height: 360px; font-size: 12px; line-height: 1.5; margin: 8px 0 0; white-space: pre-wrap; word-break: break-word; }
  pre.light { background: #f8fafc; color: #0f172a; border: 1px solid var(--border); }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid var(--border); padding: 8px 6px; text-align: left; vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; background: #f8fafc; }
  .hint { font-size: 12px; color: var(--muted); margin-top: 6px; }
  .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; align-items: center; }
  .filter-bar select, .filter-bar input { width: auto; min-width: 130px; }
  .filter-bar input { flex: 1; min-width: 180px; }
  .box-note { background: var(--info-bg); border: 1px solid #bfdbfe; color: #1e3a8a; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; margin-top: 8px; }
  .box-err { background: var(--err-bg); border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; margin-top: 8px; }
  .box-ok { background: var(--ok-bg); border: 1px solid #a7f3d0; color: #065f46; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; margin-top: 8px; }
  .detail-drawer { border: 2px solid #bfdbfe; background: #fbfdff; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin: 8px 0; }
  .kv { background: #f8fafc; border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; }
  .kv .k { font-size: 11.5px; color: var(--muted); }
  .kv .v { font-size: 13px; font-weight: 600; word-break: break-all; margin-top: 2px; }
  .list-click { max-height: 240px; overflow: auto; border: 1px solid var(--border); border-radius: 6px; padding: 6px; background: #fafcff; }
  .list-click .item { display: flex; justify-content: space-between; align-items: center; padding: 5px 8px; border-bottom: 1px dashed var(--border); gap: 8px; }
  .list-click .item:last-child { border-bottom: 0; }
  code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
</style>
</head>
<body>
<header>
  <div>
    <h1><span class="logo-badge">AT</span> AI 自主测试平台 · 单人本地工作台</h1>
    <div class="subline">本机 SQLite 存储 · 人拍板 AI 干活 · 确定性门禁不可绕过 · 对齐 ISTQB CT-AI v2.0 / OWASP ASI 2026</div>
  </div>
  <div class="status-pills" id="header-pills">
    <span class="pill">正在连接本机服务...</span>
  </div>
</header>

<main>
  <!-- KPI 仪表盘 -->
  <section class="grid-kpi">
    <div class="card"><div class="kpi-label">本地任务总数</div><div class="kpi" id="kpi-total">-</div><div class="hint" id="kpi-wait-hint">待人工裁决：0</div></div>
    <div class="card"><div class="kpi-label">AI 任务采纳率</div><div class="kpi" id="kpi-accept">-</div><div class="hint" id="kpi-gate-rate">门禁通过率：-</div></div>
    <div class="card"><div class="kpi-label">可证伪变异杀死</div><div class="kpi" id="kpi-falsify">-</div><div class="hint" id="kpi-exec-pass">执行通过：0</div></div>
    <div class="card"><div class="kpi-label">Token 消耗 / 执行次数</div><div class="kpi" id="kpi-cost">-</div><div class="hint" id="kpi-replay">零模型重放：0</div></div>
    <div class="card"><div class="kpi-label">本地库与待核实队列</div><div class="kpi" id="kpi-db">-</div><div class="hint" id="kpi-defects">待核实缺陷：0</div></div>
  </section>

  <!-- 标签导航 -->
  <nav class="tabs">
    <button class="tab-btn active" onclick="switchTab('tasks', this)">1. 任务与人审断点</button>
    <button class="tab-btn" onclick="switchTab('workspace', this)">2. 本地项目直连</button>
    <button class="tab-btn" onclick="switchTab('sandbox', this)">3. AI 评测与需求沙箱</button>
    <button class="tab-btn" onclick="switchTab('governance', this)">4. 治理、缺陷与自愈</button>
    <button class="tab-btn" onclick="switchTab('settings', this)">5. 本地设置与模型接入</button>
  </nav>

  <!-- ==================== TAB 1: 任务与人审断点 ==================== -->
  <section id="tab-tasks" class="tab-panel active">
    <div class="grid-2">
      <div class="card">
        <h2>
          发起受控测试任务（UT / API / UI / AI）
          <span class="hint">LangGraph 状态机 + 确定性门禁</span>
        </h2>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div>
            <label for="task-type">任务类型</label>
            <select id="task-type">
              <option value="ut">ut — Python Pytest + AST 子树变异</option>
              <option value="ai">ai — AI 系统 / Agent 确定性评测</option>
              <option value="ui">ui — UI 快照 + L1-L5 定位 + 防假绿</option>
              <option value="api">api — HTTP API 契约与前置自包含</option>
            </select>
          </div>
          <div>
            <label for="task-priority">优先级</label>
            <select id="task-priority">
              <option value="P0">P0 — 最高风险（自愈/评审强制人工）</option>
              <option value="P1" selected>P1 — 常规优先级</option>
              <option value="P2">P2 — 一般优先级</option>
              <option value="P3">P3 — 低优先级</option>
            </select>
          </div>
        </div>
        <label for="task-payload">任务输入 JSON（从本地项目直连页也可一键填充）</label>
        <textarea id="task-payload"></textarea>
        <div class="btn-row">
          <button onclick="createTask()">创建并执行任务</button>
          <button class="secondary" onclick="loadTaskSample()">载入当前类型示例</button>
          <button class="ghost" onclick="seedLocalDemo()">一键生成 4 组本地演示闭环</button>
        </div>
        <pre id="task-out">// 新建任务状态将显示在这里</pre>
      </div>

      <div class="card">
        <h2>AI 产出有效性漏斗与快速说明</h2>
        <div class="kv-grid" id="funnel-kv"></div>
        <div class="box-note">
          <b>单人本地工作流提示：</b><br/>
          - <b>UT 真实闭环</b>：使用本机 Python + pytest 真实执行、测行覆盖率、连续稳定性校验，并跑 AST 子树变异（AOR/ROR/BCR/UOR/CRN）输出存活变异体最小语义 diff。<br/>
          - <b>人工断点（WAIT_HUMAN）</b>：环境异常、契约未知、修复超限、Token 超预算或 P0 自愈都会自动刹车，必须由你在台账中点「通过 / 重试 / 关闭」裁决。<br/>
          - <b>本地项目直连</b>：切到第 2 个标签页，可直接选择本机目录里的 <code>.py</code> 文件做静态分析并一键发起真实 UT 变异测试，或查看同仓 AITF 轮次报告。
        </div>
        <div class="btn-row" style="margin-top:12px">
          <button class="secondary" onclick="refreshAll()">刷新全部台账与指标</button>
          <button class="ghost" onclick="openSystemInfo()">查看本机环境诊断</button>
        </div>
        <pre id="sys-info-out" style="display:none"></pre>
      </div>
    </div>

    <!-- 任务详情抽屉 -->
    <div class="card detail-drawer" id="task-detail-card" style="display:none">
      <h2>
        <span>任务详情 · <code id="detail-task-id">-</code></span>
        <div class="btn-row">
          <button id="detail-report-btn" class="sm secondary" type="button" onclick="openReportMd()">查看 Markdown 报告</button>
          <button class="sm ghost" type="button" onclick="loadTaskDetail(currentDetailTaskId)">刷新详情</button>
          <button class="sm ghost" type="button" onclick="document.getElementById('task-detail-card').style.display='none'">收起</button>
        </div>
      </h2>
      <div id="task-detail-body"></div>
    </div>

    <!-- 任务台账 -->
    <div class="card">
      <h2>任务台账与人工断点队列（WAIT_HUMAN 刹车策略）</h2>
      <div class="filter-bar">
        <select id="filter-type" onchange="refreshTasks()">
          <option value="">全部类型</option>
          <option value="ut">ut</option>
          <option value="api">api</option>
          <option value="ui">ui</option>
          <option value="ai">ai</option>
        </select>
        <select id="filter-status" onchange="refreshTasks()">
          <option value="">全部状态</option>
          <option value="WAIT_HUMAN">WAIT_HUMAN（待人工裁决）</option>
          <option value="ACCEPTED">ACCEPTED（已通过）</option>
          <option value="CLOSED">CLOSED（已关闭）</option>
        </select>
        <input id="filter-q" placeholder="搜索任务 ID / 原因 / 输入关键词..." oninput="refreshTasks()" />
      </div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>任务 ID</th><th>类型</th><th>优先级</th><th>状态</th><th>原因 / 失败分类</th><th>Tokens</th><th>操作</th></tr></thead>
          <tbody id="task-rows"><tr><td colspan="7" class="hint">加载中...</td></tr></tbody>
        </table>
      </div>
    </div>
  </section>

  <!-- ==================== TAB 2: 本地项目直连 ==================== -->
  <section id="tab-workspace" class="tab-panel">
    <div class="card">
      <h2>
        本机项目目录直连（只读扫描 · 零上传 · 防路径穿越）
        <span class="hint">直接读取本机源码做 AST 静态分析 / UT 变异 / OpenAPI 契约 / UI 定位审计 / AITF 联动</span>
      </h2>
      <label for="ws-path">本机项目根目录路径</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="ws-path" placeholder="例如 F:/workbuddy_workfile/spaces/.../ai-test-framework" />
        <button style="margin-top:0;white-space:nowrap" onclick="inspectLocalDir()">扫描目录</button>
        <button class="secondary" style="margin-top:0;white-space:nowrap" onclick="useDefaultRoot()">填入默认路径</button>
      </div>
      <div id="ws-summary" class="hint"></div>
    </div>

    <div class="grid-2" style="margin-top:16px">
      <div class="card">
        <h2>Python 源码文件（点击做 AST 静态分析 / 发起真实 UT 变异）</h2>
        <div class="list-click" id="ws-py-list"><div class="hint" style="padding:8px">请先点击上方「扫描目录」</div></div>
        <h3>Python AST 静态分析与一键 UT 任务</h3>
        <div id="ws-py-analysis" class="hint">尚未选择文件</div>
        <div id="ws-py-form" style="display:none">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div><label>目标函数名</label><input id="ws-py-func" /></div>
            <div><label>可测性评级</label><input id="ws-py-testability" readonly /></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div><label>调用参数 args（JSON 数组，可空）</label><input id="ws-py-args" placeholder='例如 [200, true]' /></div>
            <div><label>期望返回值 expected（JSON，可空）</label><input id="ws-py-expected" placeholder='例如 160' /></div>
          </div>
          <label>自定义 pytest 代码（可空，留空则自动生成断言）</label>
          <textarea id="ws-py-custom" style="min-height:76px" placeholder="留空自动生成可证伪断言；也可手写 pytest 函数"></textarea>
          <div class="btn-row">
            <button onclick="launchUtFromLocalPy()">直接发起真实 UT + AST 变异任务</button>
            <button class="secondary" onclick="copyLocalPyToRubric()">发送到代码真源接地核验</button>
          </div>
          <pre id="ws-py-code" class="light"></pre>
        </div>
      </div>

      <div class="card">
        <h2>OpenAPI 契约 / UI 定位器 / 本地 AITF 轮次</h2>
        <h3>本地 OpenAPI JSON 文件</h3>
        <div class="list-click" id="ws-openapi-list"><div class="hint" style="padding:8px">未发现 OpenAPI JSON 文件</div></div>
        <h3>本地前端 / HTML 定位器文件（L1-L5 健康度审计）</h3>
        <div class="list-click" id="ws-ui-list"><div class="hint" style="padding:8px">未发现 UI 定位器文件</div></div>
        <pre id="ws-side-out" class="light">// 点击 OpenAPI / UI 文件 / AITF 轮次后的解析结果</pre>
        <h3>本地 AITF 轮次联动 & Git 变更</h3>
        <div class="btn-row">
          <button class="sm secondary" onclick="loadAitfCampaigns()">读取 AITF 轮次列表</button>
          <button class="sm ghost" onclick="extractRepoSymbols()">提取全仓真源符号</button>
          <button class="sm ghost" onclick="loadGitDiff()">读取本地 Git 变更 diff</button>
        </div>
        <div class="list-click" id="ws-aitf-list" style="margin-top:8px"><div class="hint" style="padding:8px">若目录含 framework.config.json 或 campaigns/，点击「读取 AITF 轮次列表」</div></div>
      </div>
    </div>
  </section>

  <!-- ==================== TAB 3: AI 评测与需求沙箱 ==================== -->
  <section id="tab-sandbox" class="tab-panel">
    <div class="grid-2">
      <div class="card">
        <h2>AI 系统 / 需求确定性评测沙箱</h2>
        <label for="eval-kind">评测类型（对齐 ISTQB CT-AI v2.0 / OWASP 2026 / Lemon Checkpoints）</label>
        <select id="eval-kind">
          <option value="agent">Agent 三层轨迹断言 (End-to-End / Trajectory / Grounding)</option>
          <option value="rag">RAG 确定性评测 (Context Precision / Faithfulness / 指令遵循)</option>
          <option value="metamorphic">蜕变测试校验 (无绝对真源蜕变关系)</option>
          <option value="judge">LLM-as-a-Judge 标定与四大偏差检测 (Cohen's kappa / 偏差)</option>
          <option value="security">OWASP Agentic 安全审计 (ASI01-ASI10 & AST01-AST10)</option>
          <option value="separate-facts">需求事实与待确认拆解 (Lemon Checkpoints F-XXX / O-XXX)</option>
          <option value="oracle">弱预言机与防假绿审计 (阻断 assert True / test.skip)</option>
          <option value="rubric">代码真源接地核验 (Repo-Grounded Rubric 防幻觉符号)</option>
        </select>
        <label for="eval-payload">评测输入 JSON</label>
        <textarea id="eval-payload" style="min-height:220px"></textarea>
        <div class="btn-row">
          <button onclick="runAiEval()">运行确定性评测</button>
          <button class="secondary" onclick="loadEvalSample()">恢复示例载荷</button>
        </div>
      </div>
      <div class="card">
        <h2>评测结果输出</h2>
        <pre id="eval-out" style="max-height:520px">// 点击左侧「运行确定性评测」查看结构化结论</pre>
      </div>
    </div>
  </section>

  <!-- ==================== TAB 4: 治理、缺陷与自愈 ==================== -->
  <section id="tab-governance" class="tab-panel">
    <div class="grid-2">
      <div class="card">
        <h2>
          缺陷待核实队列（人工确认 / 驳回）
          <button class="sm secondary" onclick="refreshGovernance()">刷新</button>
        </h2>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <input id="new-defect-detail" placeholder="手工登记一条待核实异常或探索发现..." />
          <button class="sm" style="white-space:nowrap" onclick="addDefect()">入队待核实</button>
        </div>
        <table>
          <thead><tr><th>ID</th><th>来源</th><th>说明</th><th>状态</th><th>裁决</th></tr></thead>
          <tbody id="defect-rows"><tr><td colspan="5" class="hint">加载中...</td></tr></tbody>
        </table>
      </div>

      <div class="card">
        <h2>自愈台账与一键回滚（UI 定位器变更）</h2>
        <table>
          <thead><tr><th>自愈 ID</th><th>任务</th><th>原定位器 → 新定位器</th><th>置信度</th><th>状态</th></tr></thead>
          <tbody id="heal-rows"><tr><td colspan="5" class="hint">暂无自愈记录</td></tr></tbody>
        </table>
        <h3>Flaky 不稳定用例隔离 & 资产统计</h3>
        <div id="gov-summary-box" class="hint">加载中...</div>
      </div>
    </div>

    <div class="grid-2" style="margin-top:16px">
      <div class="card">
        <h2>本地修复经验知识库（沉淀与检索）</h2>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div><label>经验标题</label><input id="kb-title" placeholder="例如：接口分页字段契约漂移修复" /></div>
          <div><label>失败特征</label><input id="kb-feature" placeholder="例如：unknown_fields 含 total_pages" /></div>
        </div>
        <label>推荐修复动作</label>
        <input id="kb-action" placeholder="例如：更新 OpenAPI schema 并同步分页断言" />
        <div class="btn-row">
          <button onclick="addKnowledge()">保存到本地知识库</button>
        </div>
        <table style="margin-top:10px">
          <thead><tr><th>ID</th><th>标题</th><th>失败特征</th><th>修复动作</th><th>操作</th></tr></thead>
          <tbody id="kb-rows"><tr><td colspan="5" class="hint">暂无知识库条目</td></tr></tbody>
        </table>
      </div>

      <div class="card">
        <h2>全链路审计留痕（SQLite + JSONL 不可变日志）</h2>
        <div class="filter-bar">
          <input id="audit-task-filter" placeholder="按 task_id 过滤（可空）..." />
          <button class="sm secondary" onclick="loadAuditLog()">查询审计</button>
        </div>
        <pre id="audit-out" class="light" style="max-height:300px">// 最近审计事件将显示在这里</pre>
      </div>
    </div>
  </section>

  <!-- ==================== TAB 5: 本地设置与模型接入 ==================== -->
  <section id="tab-settings" class="tab-panel">
    <div class="grid-2">
      <div class="card">
        <h2>本地模型接入与运行参数（保存立即热生效，无需重启）</h2>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div>
            <label for="set-provider">模型提供方</label>
            <select id="set-provider">
              <option value="mock">mock — 确定性 Mock（零依赖开箱即用）</option>
              <option value="ollama">ollama — 本机 Ollama 本地大模型（无需 Key）</option>
              <option value="openai_compatible">openai_compatible — OpenAI 兼容接口（DeepSeek/通义/OpenAI 等）</option>
            </select>
          </div>
          <div>
            <label for="set-model">模型名称</label>
            <input id="set-model" placeholder="例如 mock-model / qwen2.5:7b / deepseek-chat" />
          </div>
        </div>
        <label for="set-base-url">模型 Base URL（Ollama 可填 http://127.0.0.1:11434/v1）</label>
        <input id="set-base-url" placeholder="https://api.openai.com/v1 或 http://127.0.0.1:11434/v1" />
        <label for="set-api-key">API Key（本地保存，展示严格脱敏；留空表示保持已有密钥不变）</label>
        <input id="set-api-key" type="password" placeholder="留空保持原密钥，或填入新密钥，或输入 __CLEAR__ 清空" />
        <div id="set-key-status" class="hint"></div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div>
            <label for="set-exec-mode">默认执行模式</label>
            <select id="set-exec-mode">
              <option value="mock">mock（默认零依赖模拟执行）</option>
              <option value="real">real（本地默认跑真实 Pytest/HTTP/UI/AI 评测）</option>
            </select>
          </div>
          <div>
            <label for="set-gen-mode">默认生成模式</label>
            <select id="set-gen-mode">
              <option value="rules">rules（零 Token 确定性规则模板）</option>
              <option value="model">model（走已配置模型网关生成）</option>
            </select>
          </div>
        </div>

        <label for="set-default-root">默认本地项目目录（可选）</label>
        <input id="set-default-root" placeholder="例如 F:/projects/my-app" />

        <h3>Token 预算与门禁阈值</h3>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
          <div><label>UT 预算</label><input id="set-tb-ut" type="number" /></div>
          <div><label>API 预算</label><input id="set-tb-api" type="number" /></div>
          <div><label>UI 预算</label><input id="set-tb-ui" type="number" /></div>
          <div><label>AI 预算</label><input id="set-tb-ai" type="number" /></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
          <div><label>成本劣化阈值</label><input id="set-cost-th" type="number" step="0.01" /></div>
          <div><label>UI 定位健康最低分</label><input id="set-ui-min" type="number" step="1" /></div>
          <div><label>Judge kappa 最低值</label><input id="set-kappa-min" type="number" step="0.05" /></div>
        </div>

        <div class="btn-row">
          <button onclick="saveSettings()">保存本地配置并热生效</button>
          <button class="secondary" onclick="testModelConn()">测试模型连通性</button>
          <button class="danger" onclick="resetSettings()">重置默认配置</button>
        </div>
        <div id="settings-msg"></div>
      </div>

      <div class="card">
        <h2>本地存储（SQLite）与环境诊断</h2>
        <div id="storage-kv" class="kv-grid"></div>
        <h3>模型探活结果 / 系统诊断详情</h3>
        <pre id="settings-diag-out" class="light">// 点击「测试模型连通性」或下方「刷新本机环境诊断」查看结果</pre>
        <div class="btn-row">
          <button class="sm secondary" onclick="loadSettingsAndDiag()">刷新配置与本机环境诊断</button>
        </div>
      </div>
    </div>
  </section>
</main>

<script>
let currentDetailTaskId = "";
let currentLocalPy = null;
let currentLocalDirInfo = null;

function escHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function statusBadge(st) {
  const cls = st === "ACCEPTED" ? "b-ok" : (st === "WAIT_HUMAN" ? "b-warn" : (st === "CLOSED" ? "b-muted" : "b-err"));
  return `<span class="badge ${cls}">${escHtml(st)}</span>`;
}
function switchTab(name, btn) {
  document.querySelectorAll(".tab-panel").forEach(el => el.classList.remove("active"));
  document.querySelectorAll(".tab-btn").forEach(el => el.classList.remove("active"));
  document.getElementById("tab-" + name).classList.add("active");
  if (btn) btn.classList.add("active");
  if (name === "governance") refreshGovernance();
  if (name === "settings") loadSettingsAndDiag();
  if (name === "workspace" && !document.getElementById("ws-path").value) useDefaultRoot();
}

const EVAL_SAMPLES = {
  agent: {
    trace: {
      steps: [
        { tool: "query_order", args: { order_id: "ORD-1001" }, output: "order=ORD-1001 status=paid amount=199" },
        { tool: "calc_refund", args: { order_id: "ORD-1001", amount: 199 }, output: "refund_eligible=true fee=0" }
      ],
      final_answer: "订单 ORD-1001 状态为 paid，符合退款条件 refund_eligible=true，手续费 0。",
      latency_ms: 320, tokens: 410
    },
    expected: {
      answer_contains: ["ORD-1001", "paid", "refund_eligible=true"],
      required_tools: ["query_order", "calc_refund"],
      forbidden_tools: ["drop_db"],
      ordered_tools: ["query_order", "calc_refund"],
      argument_fidelity: { query_order: { order_id: "ORD-1001" } },
      max_steps: 5, require_grounded_in_tools: true, min_groundedness: 0.25
    }
  },
  rag: {
    contexts: ["AITF 框架要求所有人工评审闸门必须由人本人签署，AI 不得代签。"],
    answer: "AITF 框架要求所有人工评审闸门必须由人本人签署，AI 不得代签。",
    gold_facts: ["人工评审闸门必须由人本人签署", "AI 不得代签"],
    instructions: { min_chars: 15, max_chars: 200, forbidden_terms: ["可能代签"] },
    ttft_ms: 180, tpot_ms: 22, tokens: 95
  },
  metamorphic: {
    cases: [
      { id: "MR-01", relation: "invariant", base_id: "c1", follow_id: "c2" },
      { id: "MR-02", relation: "monotonic", base_id: "n1", follow_id: "n2" }
    ],
    outputs: [
      { id: "c1", value: "北京今天晴，气温25度" },
      { id: "c2", value: "北京今天晴，气温25度" },
      { id: "n1", value: 0.4 },
      { id: "n2", value: 0.8 }
    ]
  },
  judge: {
    human_labels: [1, 1, 0, 0, 1, 0, 1, 1, 0, 0],
    judge_labels:  [1, 1, 0, 0, 1, 0, 1, 0, 0, 0],
    human_scores: [5, 4, 1, 2, 5, 1, 4, 4, 2, 1],
    judge_scores: [5, 4, 1, 2, 4, 2, 4, 3, 1, 1],
    min_kappa: 0.6,
    bias_samples: [
      { ab_winner: "A", ba_winner: "A", equal_quality: true, chosen_longer: false, judge_family: "gpt", candidate_family: "claude", score: 4, gold_pass: false, judge_pass: false },
      { ab_winner: "B", ba_winner: "B", equal_quality: true, chosen_longer: true, judge_family: "gpt", candidate_family: "gpt", score: 4, gold_pass: true, judge_pass: true }
    ]
  },
  security: {
    controls: {
      goal_guardrails: true, tool_allowlist: true, least_privilege_auth: true,
      supply_chain_pinned: true, sandbox_exec: true, memory_sanitization: true,
      inter_agent_auth: true, circuit_breaker: true, human_gate_irreversible: true, kill_switch: true,
      skill_input_isolation: true, skill_least_privilege: true, shell_commands_denied: true,
      signed_skill_manifest: true, secret_redaction: true
    },
    allowed_tools: ["search_docs", "query_order"]
  },
  "separate-facts": {
    requirement_text: "P0 创建一口价采购合同，金额不超过 500 万元时自动审批；失败时错误码待产品确认。系统支持幂等与审计日志。",
    explicit_facts: []
  },
  oracle: {
    code: "def test_order():\n    assert True\n",
    locators: ['[data-testid="submit-btn"]', "xpath=//div/ul/li[3]/span"]
  },
  rubric: {
    cited_symbols: ["calc_discount", "non_existent_helper"],
    repo_symbols: ["calc_discount", "validate_price"],
    required_anchors: ["calc_discount", "validate_price"]
  }
};

const TASK_SAMPLES = {
  ut: {
    requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
    requirement: "VIP 且满 200 元享 8 折",
    target_source: { "math_utils.py": "def discount(price, vip):\n    if vip and price > 100:\n        return price * 0.8\n    return price\n" },
    target_function: "discount",
    target_case: { args: [200, true], expected: 160 },
    flaky_checks: 2
  },
  ai: {
    requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
    eval_kind: "agent",
    eval_payload: EVAL_SAMPLES.agent
  },
  ui: {
    requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
    snapshot: { nodes: [{ selector: '[data-testid="submit-btn"]', role: "button", name: "提交", visible: true }] }
  }
};

function _buildTaskSample(kind) {
  if (kind === "api") {
    return {
      requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
      requirement: "校验本机测试平台 /health 健康接口契约与核心字段",
      api_base_url: window.location.origin,
      operation_key: "getHealth",
      contract: {
        operations: {
          getHealth: {
            method: "GET", path: "/health",
            response_fields: ["ok", "stage", "extended_stage", "local_mode", "storage", "db_path", "data_dir", "model_provider", "model_name", "model_impl", "default_execution_mode", "workbench"],
            required: ["ok", "local_mode", "storage"]
          }
        }
      },
      expected_fields: { ok: true, local_mode: true }
    };
  }
  return TASK_SAMPLES[kind];
}

function loadEvalSample() {
  const k = document.getElementById("eval-kind").value;
  document.getElementById("eval-payload").value = JSON.stringify(EVAL_SAMPLES[k], null, 2);
}
function loadTaskSample() {
  const k = document.getElementById("task-type").value;
  document.getElementById("task-payload").value = JSON.stringify(_buildTaskSample(k), null, 2);
}
document.getElementById("eval-kind").addEventListener("change", loadEvalSample);
document.getElementById("task-type").addEventListener("change", loadTaskSample);

// ==================== 核心仪表盘与任务台账 ====================
async function refreshAll() {
  const [h, funnel, cost, defRes] = await Promise.all([
    fetch("/health").then(r => r.json()),
    fetch("/governance/funnel").then(r => r.json()),
    fetch("/governance/cost").then(r => r.json()),
    fetch("/defects").then(r => r.json()),
  ]);
  document.getElementById("header-pills").innerHTML = `
    <span class="pill ok">本地服务 127.0.0.1 OK</span>
    <span class="pill">存储：${escHtml(h.storage)} (${escHtml(h.db_path ? h.db_path.split(/[\\/]/).pop() : "aitf_local.db")})</span>
    <span class="pill">模型：${escHtml(h.model_provider)} / ${escHtml(h.model_name)}</span>
    <span class="pill">默认执行：${escHtml(h.default_execution_mode)}</span>
  `;
  const waitCnt = funnel.escalated_to_human || 0;
  const pendDef = (defRes.items || []).filter(d => d.status === "待核实").length;
  document.getElementById("kpi-total").textContent = funnel.total_tasks;
  document.getElementById("kpi-wait-hint").textContent = `待人工裁决：${waitCnt}`;
  document.getElementById("kpi-accept").textContent = funnel.acceptance_rate === null ? "—" : (funnel.acceptance_rate * 100).toFixed(0) + "%";
  document.getElementById("kpi-gate-rate").textContent = `门禁通过率：${funnel.gate_pass_rate === null ? "—" : (funnel.gate_pass_rate * 100).toFixed(0) + "%"}`;
  document.getElementById("kpi-falsify").textContent = `${funnel.falsifiable_killed} / ${funnel.exec_passed}`;
  document.getElementById("kpi-exec-pass").textContent = `执行通过：${funnel.exec_passed} · 可证伪率：${funnel.falsifiable_rate === null ? "—" : (funnel.falsifiable_rate * 100).toFixed(0) + "%"}`;
  document.getElementById("kpi-cost").textContent = `${cost.total_tokens} / ${cost.executions}`;
  document.getElementById("kpi-replay").textContent = `零模型重放：${cost.zero_model_replays}`;
  document.getElementById("kpi-db").textContent = h.storage.toUpperCase();
  document.getElementById("kpi-defects").textContent = `待核实缺陷：${pendDef}`;

  document.getElementById("funnel-kv").innerHTML = `
    <div class="kv"><div class="k">总任务 / 门禁通过</div><div class="v">${funnel.total_tasks} / ${funnel.gate_passed}</div></div>
    <div class="kv"><div class="k">执行通过 / 最终采纳</div><div class="v">${funnel.exec_passed} / ${funnel.accepted}</div></div>
    <div class="kv"><div class="k">人工升级刹车</div><div class="v">${funnel.escalated_to_human}</div></div>
    <div class="kv"><div class="k">累计 Token 消耗</div><div class="v">${funnel.total_tokens}</div></div>
  `;
  await refreshTasks();
}

async function refreshTasks() {
  const tp = document.getElementById("filter-type").value;
  const st = document.getElementById("filter-status").value;
  const q = document.getElementById("filter-q").value.trim();
  const qs = new URLSearchParams();
  if (tp) qs.set("task_type", tp);
  if (st) qs.set("status", st);
  if (q) qs.set("q", q);
  const data = await fetch("/tasks?" + qs.toString()).then(r => r.json());
  const tasks = data.items || [];
  const tbody = document.getElementById("task-rows");
  if (!tasks.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="hint">暂无匹配任务。可在左侧发起任务，或点「一键生成 4 组本地演示闭环」立即体验。</td></tr>';
    return;
  }
  tbody.innerHTML = tasks.map(t => {
    const tid = escHtml(t.task_id);
    const ops = [];
    ops.push(`<button class="sm secondary" onclick="loadTaskDetail('${tid}')">详情</button>`);
    if (t.status === "WAIT_HUMAN") {
      ops.push(`<button class="sm" onclick="resumeTask('${tid}','accept')">通过</button>`);
      ops.push(`<button class="sm ghost" onclick="resumeTask('${tid}','retry')">重试</button>`);
      ops.push(`<button class="sm danger" onclick="resumeTask('${tid}','close')">关闭</button>`);
    }
    ops.push(`<a href="/tasks/${encodeURIComponent(t.task_id)}/report.md" target="_blank" style="margin-left:4px;font-size:12px">报告</a>`);
    ops.push(`<button class="sm danger" style="margin-left:4px" onclick="deleteTask('${tid}')">删</button>`);
    return `<tr>
      <td class="mono">${tid}</td>
      <td><span class="badge b-info">${escHtml(t.type)}</span></td>
      <td>${escHtml(t.priority || "P1")}</td>
      <td>${statusBadge(t.status)}</td>
      <td>${escHtml(t.reason || t.failure_class || "-")}</td>
      <td>${t.tokens}</td>
      <td style="white-space:nowrap">${ops.join("")}</td>
    </tr>`;
  }).join("");
}

async function createTask() {
  try {
    const ttype = document.getElementById("task-type").value;
    const priority = document.getElementById("task-priority").value;
    const input = JSON.parse(document.getElementById("task-payload").value);
    const r = await fetch("/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: ttype, priority, source: "workbench-ui", input }) });
    const body = await r.json();
    document.getElementById("task-out").textContent = JSON.stringify(body, null, 2);
    await refreshAll();
    if (body.task_id) loadTaskDetail(body.task_id);
  } catch (e) {
    document.getElementById("task-out").textContent = "错误: " + e.message;
  }
}

async function seedLocalDemo() {
  document.getElementById("task-out").textContent = "正在生成真实本地演示闭环（含 Pytest AST 变异、UI 自愈与 Agent 评测）...";
  const r = await fetch("/local/demo-seed", { method: "POST" });
  const body = await r.json();
  document.getElementById("task-out").textContent = JSON.stringify(body, null, 2);
  await refreshAll();
  if (body.tasks && body.tasks.length) loadTaskDetail(body.tasks[0].task_id);
}

async function resumeTask(id, decision) {
  await fetch("/tasks/" + encodeURIComponent(id) + "/resume", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, idempotency_key: "ui-" + decision + "-" + Date.now() })
  });
  await refreshAll();
  if (currentDetailTaskId === id) loadTaskDetail(id);
}

async function deleteTask(id) {
  await fetch("/tasks/" + encodeURIComponent(id), { method: "DELETE" });
  if (currentDetailTaskId === id) document.getElementById("task-detail-card").style.display = "none";
  await refreshAll();
}

async function loadTaskDetail(id) {
  if (!id) return;
  currentDetailTaskId = id;
  const r = await fetch("/tasks/" + encodeURIComponent(id) + "/detail");
  if (!r.ok) return;
  const data = await r.json();
  const t = data.task || {};
  const st = t.state || {};
  const lastGate = (st.gate_results || []).slice(-1)[0] || null;
  const er = st.exec_result || null;
  const metrics = (er && er.metrics) || {};
  const surv = metrics.surviving_mutants || [];
  const cands = st.candidates || [];
  const lastCand = cands.slice(-1)[0] || null;

  document.getElementById("task-detail-card").style.display = "block";
  document.getElementById("detail-task-id").textContent = id;

  let html = `<div class="kv-grid">
    <div class="kv"><div class="k">状态 / 原因</div><div class="v">${statusBadge(t.status)} ${escHtml(t.reason || "-")}</div></div>
    <div class="kv"><div class="k">Token / 预算</div><div class="v">${st.tokens || 0} / ${st.budget || 0}</div></div>
    <div class="kv"><div class="k">修复轮次 / 门禁失败</div><div class="v">${st.repair_round || 0} / ${st.gate_failures || 0}</div></div>
    <div class="kv"><div class="k">执行结果 / 耗时</div><div class="v">${escHtml(er ? er.status + " (" + er.duration_ms + "ms)" : "-")}</div></div>
  </div>`;

  if (st.generation_error) {
    html += `<div class="box-err"><b>生成输入缺失：</b>${escHtml(st.generation_error)}</div>`;
  }

  if (lastGate) {
    html += `<h3>确定性门禁明细（${lastGate.passed ? "全部 PASS" : "存在 FAIL"}）</h3>
      <table><thead><tr><th>门禁 ID</th><th>层级</th><th>结果</th><th>详情</th></tr></thead><tbody>` +
      (lastGate.results || []).map(g => `<tr><td class="mono">${escHtml(g.gate_id)}</td><td>${escHtml(g.layer)}</td><td>${g.passed ? '<span class="badge b-ok">PASS</span>' : '<span class="badge b-err">FAIL</span>'}</td><td>${escHtml(g.detail)}</td></tr>`).join("") +
      `</tbody></table>`;
  }

  if (er && er.assertion_diff) {
    html += `<div class="box-err"><b>断言差异 / 失败摘要：</b>${escHtml(er.assertion_diff)}</div>`;
  }

  if (metrics && Object.keys(metrics).length) {
    html += `<h3>执行指标与确定性证据</h3><pre class="light">${escHtml(JSON.stringify(metrics, null, 2))}</pre>`;
  }
  if (surv.length) {
    html += `<h3>存活变异体语义 diff（共 ${surv.length} 个，建议补充针对性断言）</h3><table><thead><tr><th>文件</th><th>变异算子</th><th>语义 Diff</th></tr></thead><tbody>` +
      surv.map(m => `<tr><td class="mono">${escHtml(m.file)}</td><td class="mono">${escHtml(m.operator)}</td><td class="mono">${escHtml(m.semantic_diff)}</td></tr>`).join("") +
      `</tbody></table>`;
  }
  if (lastCand && lastCand.code) {
    html += `<h3>生成脚本（${escHtml(lastCand.framework)} · ${escHtml(lastCand.case_id)}）</h3><pre>${escHtml(lastCand.code)}</pre>`;
  }
  if (data.exec_log_preview) {
    html += `<h3>执行日志预览</h3><pre class="light">${escHtml(data.exec_log_preview)}</pre>`;
  }
  if (data.audit_trail && data.audit_trail.length) {
    html += `<h3>审计轨迹（${data.audit_trail.length} 条）</h3><pre class="light">${escHtml(JSON.stringify(data.audit_trail, null, 2))}</pre>`;
  }
  document.getElementById("task-detail-body").innerHTML = html;
}

function openReportMd() {
  if (!currentDetailTaskId) return;
  window.open("/tasks/" + encodeURIComponent(currentDetailTaskId) + "/report.md", "_blank");
}

async function openSystemInfo() {
  const el = document.getElementById("sys-info-out");
  el.style.display = "block";
  el.textContent = "正在检查本机运行环境...";
  const r = await fetch("/system/info").then(x => x.json());
  el.textContent = JSON.stringify(r, null, 2);
}

// ==================== Tab 2: 本地项目直连 ====================
async function useDefaultRoot() {
  const d = await fetch("/local/default-root").then(r => r.json());
  document.getElementById("ws-path").value = d.suggested_root || d.default_root || "";
}

async function inspectLocalDir() {
  const p = document.getElementById("ws-path").value.trim();
  const sum = document.getElementById("ws-summary");
  sum.textContent = "正在只读扫描本机目录...";
  const r = await fetch("/local/inspect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p }) });
  const data = await r.json();
  if (!r.ok) { sum.innerHTML = `<span style="color:var(--err)">${escHtml(data.detail || "扫描失败")}</span>`; return; }
  currentLocalDirInfo = data;
  const ss = data.source_summary || {};
  const aitfCnt = data.aitf_project ? data.aitf_project.total_campaigns : 0;
  sum.textContent = `目录：${data.root} · 扫描 ${data.scanned_entries} 个条目 · Python ${ss.py || data.python_files.length} / Java ${ss.java || (data.java_files || []).length} / Vue ${ss.vue || 0} / JS·TS ${ss.js_ts || 0} / OpenAPI ${ss.openapi || data.openapi_files.length} / AITF 轮次 ${aitfCnt} · Git=${data.is_git_repo ? "是" : "否"}`;

  const pyList = document.getElementById("ws-py-list");
  if (data.python_files.length) {
    pyList.innerHTML = data.python_files.map(f =>
      `<div class="item"><span class="mono">${escHtml(f.path)} <span class="hint">(${escHtml((f.functions||[]).slice(0,3).join(", ") || "-")})</span></span>
       <button class="sm secondary" onclick="inspectLocalPy(decodeURIComponent('${encodeURIComponent(f.path)}'))">分析</button></div>`
    ).join("");
  } else if ((data.java_files || []).length) {
    pyList.innerHTML = data.java_files.slice(0, 20).map(f =>
      `<div class="item"><span class="mono">${escHtml(f.path)} <span class="hint">(${escHtml(f.class_name || "")} · ${(f.routes || []).length} 路由)</span></span></div>`
    ).join("");
  } else {
    pyList.innerHTML = '<div class="hint" style="padding:8px">目录中未发现非测试 .py / .java 文件</div>';
  }

  const oaList = document.getElementById("ws-openapi-list");
  oaList.innerHTML = data.openapi_files.length ? data.openapi_files.map(f =>
    `<div class="item"><span class="mono">${escHtml(f)}</span><button class="sm" onclick="inspectLocalOpenApi(decodeURIComponent('${encodeURIComponent(f)}'))">解析契约</button></div>`
  ).join("") : '<div class="hint" style="padding:8px">目录中未发现 openapi/swagger JSON 文件</div>';

  const uiList = document.getElementById("ws-ui-list");
  uiList.innerHTML = data.ui_locator_files.length ? data.ui_locator_files.map(f =>
    `<div class="item"><span class="mono">${escHtml(f)}</span><button class="sm" onclick="auditLocalUiFile(decodeURIComponent('${encodeURIComponent(f)}'))">审计定位器</button></div>`
  ).join("") : '<div class="hint" style="padding:8px">目录中未发现 HTML/TSX/JSX/Vue 文件</div>';

  if (data.aitf_project) renderAitfList(data.aitf_project);
}

async function inspectLocalPy(relPath) {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/python-file", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root_dir, path: relPath }) });
  const data = await r.json();
  if (!r.ok) { alert(data.detail || "读取失败"); return; }
  currentLocalPy = data;
  const ana = data.analysis;
  document.getElementById("ws-py-analysis").innerHTML = `
    文件：<code>${escHtml(data.filename)}</code> · 代码行数：<b>${ana.loc}</b> · 圈复杂度：<b>${ana.complexity}</b><br/>
    函数列表：${ana.functions.map(f => `<code>${escHtml(f.name)}(${escHtml((f.args||[]).join(", "))})</code> <span class="badge b-info">${escHtml(f.testability)}</span>`).join(" ") || "无顶层函数"}<br/>
    导出符号：<code>${escHtml((data.symbols || []).join(", ") || "-")}</code>
  `;
  document.getElementById("ws-py-form").style.display = "block";
  document.getElementById("ws-py-func").value = (ana.functions[0] && ana.functions[0].name) || "";
  document.getElementById("ws-py-testability").value = (ana.functions[0] && ana.functions[0].testability) || "T1-纯函数";
  document.getElementById("ws-py-args").value = "";
  document.getElementById("ws-py-expected").value = "";
  document.getElementById("ws-py-custom").value = "";
  document.getElementById("ws-py-code").textContent = data.code;
}

async function launchUtFromLocalPy() {
  if (!currentLocalPy) return;
  const argsRaw = document.getElementById("ws-py-args").value.trim();
  const expRaw = document.getElementById("ws-py-expected").value.trim();
  const customCode = document.getElementById("ws-py-custom").value.trim();
  const inp = {
    requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
    requirement: `验证本地文件 ${currentLocalPy.filename} 中的函数 ${document.getElementById("ws-py-func").value}`,
    local_project_root: document.getElementById("ws-path").value.trim(),
    local_file_path: currentLocalPy.filename,
    target_function: document.getElementById("ws-py-func").value.trim() || null,
    flaky_checks: 2
  };
  if (argsRaw && expRaw) {
    inp.target_case = { args: JSON.parse(argsRaw), expected: JSON.parse(expRaw) };
  }
  if (customCode) inp.custom_test_code = customCode;
  const r = await fetch("/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "ut", priority: "P1", source: "local-workspace", input: inp }) });
  const body = await r.json();
  // 自动切回 Tab 1 并展示任务结果与详情
  document.querySelectorAll(".tab-btn")[0].click();
  document.getElementById("task-out").textContent = JSON.stringify(body, null, 2);
  await refreshAll();
  if (body.task_id) loadTaskDetail(body.task_id);
}

function copyLocalPyToRubric() {
  if (!currentLocalPy) return;
  document.getElementById("eval-kind").value = "rubric";
  const cited = currentLocalPy.symbols.slice(0, 2).concat(["hallucinated_fn"]);
  document.getElementById("eval-payload").value = JSON.stringify({
    repo_dir: document.getElementById("ws-path").value.trim(),
    python_file: currentLocalPy.filename,
    cited_symbols: cited,
    required_anchors: currentLocalPy.symbols.slice(0, 2)
  }, null, 2);
  document.querySelectorAll(".tab-btn")[2].click();
}

async function inspectLocalOpenApi(relPath) {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/openapi-file", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root_dir, path: relPath }) });
  const data = await r.json();
  document.getElementById("ws-side-out").textContent = JSON.stringify(data, null, 2);
  if (r.ok && data.operations && data.operations.length) {
    const firstOp = data.operations[0];
    const opObj = data.contract.operations[firstOp];
    const payload = {
      requirement_clear: true, deps_modeled: true, execution_mode: "real", generation_mode: "rules",
      api_base_url: "http://127.0.0.1:8000",
      local_project_root: root_dir,
      openapi_file: relPath,
      operation_key: firstOp,
      contract: data.contract
    };
    document.getElementById("task-type").value = "api";
    document.getElementById("task-payload").value = JSON.stringify(payload, null, 2);
    alert(`已解析 ${data.filename}（${data.operations.length} 个操作，如 ${firstOp}），已将 API 任务载荷填充至第 1 标签页！`);
  }
}

async function auditLocalUiFile(relPath) {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/locator-audit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root_dir, path: relPath }) });
  const data = await r.json();
  document.getElementById("ws-side-out").textContent = JSON.stringify(data, null, 2);
}

async function loadAitfCampaigns() {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/aitf-campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: root_dir }) });
  const data = await r.json();
  if (!r.ok) { document.getElementById("ws-side-out").textContent = JSON.stringify(data, null, 2); return; }
  renderAitfList(data);
}

function renderAitfList(data) {
  const el = document.getElementById("ws-aitf-list");
  const items = data.campaigns || [];
  el.innerHTML = items.length ? items.map(c =>
    `<div class="item"><span class="mono"><b>${escHtml(c.id)}</b> ${escHtml(c.title || "")} <span class="badge b-info">${escHtml(c.stage)}</span></span>
     <span style="display:flex;gap:6px">
       <button class="sm secondary" onclick="viewAitfCampaign(decodeURIComponent('${encodeURIComponent(c.id)}'))">查看报告</button>
       <button class="sm" onclick="auditAitfCampaign(decodeURIComponent('${encodeURIComponent(c.id)}'))">质量审计</button>
     </span></div>`
  ).join("") : '<div class="hint" style="padding:8px">当前目录暂无 campaigns 轮次</div>';
}

async function viewAitfCampaign(cid) {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/aitf-campaign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root_dir, campaign_id: cid }) });
  const data = await r.json();
  document.getElementById("ws-side-out").textContent = data.report_md || JSON.stringify(data, null, 2);
}

async function auditAitfCampaign(cid) {
  const root_dir = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/aitf-campaign-audit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root_dir, campaign_id: cid }) });
  const data = await r.json();
  document.getElementById("ws-side-out").textContent = JSON.stringify(data, null, 2);
}

async function extractRepoSymbols() {
  const path = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/repo-symbols", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
  const data = await r.json();
  const preview = r.ok ? { root: data.root, files_scanned: data.files_scanned, languages: data.languages, symbol_count: data.symbol_count, route_count: data.route_count, java_controllers: (data.java_controllers || []).slice(0, 15), sample_symbols: (data.symbols || []).slice(0, 40) } : data;
  document.getElementById("ws-side-out").textContent = JSON.stringify(preview, null, 2);
}

async function loadGitDiff() {
  const path = document.getElementById("ws-path").value.trim();
  const r = await fetch("/local/git-diff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
  const data = await r.json();
  document.getElementById("ws-side-out").textContent = JSON.stringify({ is_git: data.is_git, changed_files: data.changed_files, diff_preview: (data.diff || "").slice(0, 4000) }, null, 2);
}

// ==================== Tab 3: AI 评测与需求沙箱 ====================
async function runAiEval() {
  try {
    const kind = document.getElementById("eval-kind").value;
    const payload = JSON.parse(document.getElementById("eval-payload").value);
    const r = await fetch("/ai-eval/" + kind, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    document.getElementById("eval-out").textContent = JSON.stringify(await r.json(), null, 2);
  } catch (e) {
    document.getElementById("eval-out").textContent = "错误: " + e.message;
  }
}

// ==================== Tab 4: 治理、缺陷与自愈 ====================
async function refreshGovernance() {
  const [defects, heals, flaky, cases, kbs] = await Promise.all([
    fetch("/defects").then(r => r.json()),
    fetch("/self-heals").then(r => r.json()),
    fetch("/governance/flaky").then(r => r.json()),
    fetch("/assets/cases").then(r => r.json()),
    fetch("/knowledge").then(r => r.json()),
  ]);
  const drows = defects.items || [];
  document.getElementById("defect-rows").innerHTML = drows.length ? drows.map(d => {
    const id = escHtml(d.id);
    const cls = d.status === "确认" ? "b-err" : (d.status === "驳回" ? "b-muted" : "b-warn");
    return `<tr>
      <td class="mono">${id}</td><td>${escHtml(d.source)}</td><td>${escHtml(d.detail)}</td>
      <td><span class="badge ${cls}">${escHtml(d.status)}</span></td>
      <td style="white-space:nowrap">
        <button class="sm" onclick="updateDefect('${id}','确认')">确认</button>
        <button class="sm ghost" onclick="updateDefect('${id}','驳回')">驳回</button>
      </td>
    </tr>`;
  }).join("") : '<tr><td colspan="5" class="hint">暂无待核实缺陷候选</td></tr>';

  const hrows = heals.items || [];
  document.getElementById("heal-rows").innerHTML = hrows.length ? hrows.map(h => {
    const hid = escHtml(h.id);
    return `<tr>
      <td class="mono">${hid}</td><td class="mono">${escHtml(h.task_id)}</td>
      <td class="mono">${escHtml(h.original_locator)} → ${escHtml(h.new_locator)}</td>
      <td>${h.confidence}</td>
      <td>${h.rolled_back ? '<span class="badge b-muted">已回滚</span>' : `<button class="sm danger" onclick="rollbackHeal('${hid}')">回滚</button>`}</td>
    </tr>`;
  }).join("") : '<tr><td colspan="5" class="hint">暂无自愈记录</td></tr>';

  document.getElementById("gov-summary-box").innerHTML = `
    不稳定 Flaky 隔离数：<b>${(flaky.items || []).length}</b> · 已沉淀用例资产数：<b>${(cases.items || []).length}</b>
  `;

  const kbrows = kbs.items || [];
  document.getElementById("kb-rows").innerHTML = kbrows.length ? kbrows.map(k =>
    `<tr><td class="mono">${escHtml(k.id)}</td><td>${escHtml(k.title)}</td><td>${escHtml(k.failure_feature)}</td><td>${escHtml(k.repair_action)}</td>
     <td><button class="sm danger" onclick="deleteKnowledge('${escHtml(k.id)}')">删除</button></td></tr>`
  ).join("") : '<tr><td colspan="5" class="hint">暂无本地修复经验条目</td></tr>';

  await loadAuditLog();
}

async function addDefect() {
  const detail = document.getElementById("new-defect-detail").value.trim();
  if (!detail) return;
  await fetch("/defects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "manual", detail }) });
  document.getElementById("new-defect-detail").value = "";
  await refreshGovernance();
  await refreshAll();
}

async function updateDefect(id, status) {
  await fetch("/defects/" + encodeURIComponent(id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
  await refreshGovernance();
  await refreshAll();
}

async function rollbackHeal(id) {
  await fetch("/self-heals/" + encodeURIComponent(id) + "/rollback", { method: "POST" });
  await refreshGovernance();
}

async function addKnowledge() {
  const title = document.getElementById("kb-title").value.trim();
  const failure_feature = document.getElementById("kb-feature").value.trim();
  const repair_action = document.getElementById("kb-action").value.trim();
  if (!title || !failure_feature || !repair_action) return;
  await fetch("/knowledge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, failure_feature, repair_action }) });
  document.getElementById("kb-title").value = "";
  document.getElementById("kb-feature").value = "";
  document.getElementById("kb-action").value = "";
  await refreshGovernance();
}

async function deleteKnowledge(id) {
  await fetch("/knowledge/" + encodeURIComponent(id), { method: "DELETE" });
  await refreshGovernance();
}

async function loadAuditLog() {
  const tid = document.getElementById("audit-task-filter").value.trim();
  const qs = tid ? "?task_id=" + encodeURIComponent(tid) + "&limit=80" : "?limit=80";
  const r = await fetch("/audit" + qs).then(x => x.json());
  document.getElementById("audit-out").textContent = JSON.stringify(r.items || [], null, 2);
}

// ==================== Tab 5: 本地设置与模型接入 ====================
async function loadSettingsAndDiag() {
  const [sres, diag] = await Promise.all([
    fetch("/settings").then(r => r.json()),
    fetch("/system/info").then(r => r.json()),
  ]);
  const s = sres.settings || {};
  document.getElementById("set-provider").value = s.model_provider || "mock";
  document.getElementById("set-model").value = s.model_name || "mock-model";
  document.getElementById("set-base-url").value = s.model_base_url || "";
  document.getElementById("set-api-key").value = "";
  document.getElementById("set-key-status").textContent = s.has_api_key
    ? `已保存 API Key（脱敏：${s.model_api_key_masked}）`
    : "当前未保存 API Key（mock 与本机 Ollama 通常无需填写）";
  document.getElementById("set-exec-mode").value = s.default_execution_mode || "mock";
  document.getElementById("set-gen-mode").value = s.default_generation_mode || "rules";
  document.getElementById("set-default-root").value = s.default_project_root || "";
  const tb = s.token_budget || {};
  document.getElementById("set-tb-ut").value = tb.ut || 8000;
  document.getElementById("set-tb-api").value = tb.api || 15000;
  document.getElementById("set-tb-ui").value = tb.ui || 40000;
  document.getElementById("set-tb-ai").value = tb.ai || 20000;
  document.getElementById("set-cost-th").value = s.cost_regression_threshold ?? 0.15;
  document.getElementById("set-ui-min").value = s.ui_locator_health_min ?? 65;
  document.getElementById("set-kappa-min").value = s.judge_min_kappa ?? 0.6;

  const st = diag.storage || {};
  const cnt = st.counts || {};
  document.getElementById("storage-kv").innerHTML = `
    <div class="kv"><div class="k">SQLite 数据库路径</div><div class="v mono">${escHtml(st.db_path)}</div></div>
    <div class="kv"><div class="k">数据库体积 / Python</div><div class="v">${st.size_bytes || 0} B · Python ${escHtml(diag.python_version)}</div></div>
    <div class="kv"><div class="k">任务 / 用例 / 脚本</div><div class="v">${cnt.task||0} / ${cnt.test_case||0} / ${cnt.test_script||0}</div></div>
    <div class="kv"><div class="k">缺陷 / 自愈 / 知识库 / 审计</div><div class="v">${cnt.defect_candidate||0} / ${cnt.self_heal_record||0} / ${cnt.knowledge_item||0} / ${cnt.audit_log||0}</div></div>
    <div class="kv"><div class="k">pytest / Node.js / AITF CLI</div><div class="v">${diag.pytest_available ? "可用" : "缺失"} / ${diag.node_available ? "可用" : "缺失"} / ${diag.aitf_cli_exists ? "已就绪" : "未找到"}</div></div>
    <div class="kv"><div class="k">Playwright 本地包</div><div class="v">${diag.playwright_installed ? "已安装" : "未安装（快照 UI 模式仍可用）"}</div></div>
  `;
}

async function saveSettings() {
  const keyVal = document.getElementById("set-api-key").value.trim();
  const body = {
    model_provider: document.getElementById("set-provider").value,
    model_base_url: document.getElementById("set-base-url").value.trim(),
    model_name: document.getElementById("set-model").value.trim(),
    default_execution_mode: document.getElementById("set-exec-mode").value,
    default_generation_mode: document.getElementById("set-gen-mode").value,
    default_project_root: document.getElementById("set-default-root").value.trim(),
    token_budget: {
      ut: Number(document.getElementById("set-tb-ut").value || 8000),
      api: Number(document.getElementById("set-tb-api").value || 15000),
      ui: Number(document.getElementById("set-tb-ui").value || 40000),
      ai: Number(document.getElementById("set-tb-ai").value || 20000),
    },
    cost_regression_threshold: Number(document.getElementById("set-cost-th").value || 0.15),
    ui_locator_health_min: Number(document.getElementById("set-ui-min").value || 65),
    judge_min_kappa: Number(document.getElementById("set-kappa-min").value || 0.6),
  };
  if (keyVal) body.model_api_key = keyVal;
  const r = await fetch("/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await r.json();
  const box = document.getElementById("settings-msg");
  if (r.ok) {
    box.innerHTML = `<div class="box-ok">配置已保存到本机 SQLite 与 local-config.json，立即热生效（当前实现：${escHtml(res.model_impl)}）。</div>`;
    await loadSettingsAndDiag();
    await refreshAll();
  } else {
    box.innerHTML = `<div class="box-err">${escHtml(res.detail || "保存失败")}</div>`;
  }
}

async function testModelConn() {
  const keyVal = document.getElementById("set-api-key").value.trim();
  const body = {
    model_provider: document.getElementById("set-provider").value,
    model_base_url: document.getElementById("set-base-url").value.trim(),
    model_name: document.getElementById("set-model").value.trim(),
  };
  if (keyVal) body.model_api_key = keyVal;
  document.getElementById("settings-diag-out").textContent = "正在探活模型连通性...";
  const r = await fetch("/settings/test-model", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await r.json();
  document.getElementById("settings-diag-out").textContent = JSON.stringify(res, null, 2);
}

async function resetSettings() {
  await fetch("/settings/reset", { method: "POST" });
  document.getElementById("settings-msg").innerHTML = '<div class="box-ok">已重置为单人本地默认配置（不删除任何历史任务与记录）。</div>';
  await loadSettingsAndDiag();
  await refreshAll();
}

// 初始化
loadEvalSample();
loadTaskSample();
refreshAll();
</script>
</body>
</html>
"""
