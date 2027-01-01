# AI 自主测试平台 · 单人本地版（`platform/`）

面向**单人本机使用**打造的 AI 自主测试执行与评测平台：零外部数据库（内置标准库 `sqlite3` WAL 持久化）、零前端构建与外部 CDN、默认仅绑定 `127.0.0.1`、开箱即用。

## 单人本地一键启动

```bash
# 方式 1（推荐）：一条命令启动并自动打开本机浏览器（默认 http://127.0.0.1:8765/）
python platform/start_local.py

# 方式 2（Windows 双击）：直接双击项目根目录或 platform/ 下的 start_local.bat

# 常用选项
python platform/start_local.py --port 8766          # 指定端口
python platform/start_local.py --no-browser         # 不自动打开浏览器
python platform/start_local.py --data-dir ./mydata  # 指定独立本地数据目录
python platform/start_local.py --check-only         # 仅输出本机环境与 SQLite 诊断 JSON
```

最小运行依赖：`pip install fastapi uvicorn langgraph httpx pytest`（Playwright 为可选项，未安装时快照 UI 与 L1–L5 定位审计仍完整可用）。

## 单人本地五大核心能力

1. **本地 SQLite 统一持久化（`db/schema.sqlite.sql` + `app/db.py`）**：
   - 自动在 `<data_dir>/aitf_local.db` 建库（WAL 模式 + 线程锁），持久化任务、用例、脚本、门禁、执行记录、缺陷队列、自愈台账、修复知识库、审计日志与本地设置；
   - 同时保留 JSON/JSONL 落盘镜像，删除任务与缺陷人工状态流转均双端同步。
2. **本地配置热切换与模型接入（`app/settings.py` + `app/llm.py`）**：
   - 在 Web 工作台第 5 标签页随时热切换 `mock`（零依赖）/ `ollama`（默认 `http://127.0.0.1:11434/v1`）/ `openai_compatible`，支持内置「测试模型连通性」探活；
   - API Key 严格脱敏回显（`sk-***1234`），绝不写入审计日志；环境变量 `AITF_LLM_*` / `PLATFORM_MODEL_*` 保持最高优先级覆盖。
3. **只读本地项目目录直连（`app/local_workspace.py`）**：
   - 安全扫描本机目录（阻断系统敏感目录与 `..` 路径穿越）：发现 `.py` 源码、OpenAPI/Swagger JSON、HTML/TSX/JSX/Vue 定位器、Git 仓库与同仓 AITF `campaigns/` 轮次；
   - 直接对本地 `.py` 做 AST 静态分析并一键发起真实 Pytest + AST 子树变异测试，或执行 L1–L5 定位健康度审计与 AITF 报告只读查看。
4. **LangGraph 受控状态机与 23 项确定性门禁**：
   - 覆盖 `ut`、`api`、`ui`、`ai` 四类任务；P0 自愈强制人工裁决、环境/契约异常与预算超限自动刹停至 `WAIT_HUMAN`（支持通过/重试/关闭）；
   - UT 真实执行内置 UTF-8 子进程防乱码、连续稳定性校验、trace 行覆盖、AST 子树变异（AOR/ROR/BCR/UOR/CRN）与存活变异体最小语义 diff；
   - UI 内置 Playwright L1–L5 定位金字塔评分（`<65` 建议补 `data-qa`）与防 Green-Pipeline Lie 门禁；
   - AI 内置 Agent 三层轨迹、RAG 确定性评测、蜕变测试、Judge Cohen's kappa 标定与四大偏差检测、OWASP `ASI01–ASI10` & `AST01–AST10` 安全审计、Lemon Checkpoints `F-XXX`/`O-XXX` 拆解、弱预言机防假绿审计。
5. **零构建单人本地 Web 工作台（`GET /`）**：
   - 5 大本地工作区（任务与人审断点 / 本地项目直连 / AI 评测与需求沙箱 / 治理·缺陷·自愈·知识库 / 本地设置与模型接入），支持一键生成 4 组真实本地演示闭环、任务详情与存活变异体表格展示、Markdown 报告导出（`GET /tasks/{id}/report.md`）。

## 运行全量单元测试

```bash
PYTHONPATH=platform python -m pytest -q platform
```
