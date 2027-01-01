#!/usr/bin/env bash
# 一键复现（B6）：v2 主线两轮演练——首轮 NEW，次轮同功能 REUSE（零新造）。
# 全程在临时目录进行，不污染仓库；签名一律走审核页（唯一审批入口，终端 approve 已停用）。
# 演练中的"人工点击"用 curl 模拟浏览器同源导航（POST + Sec-Fetch-Site: same-origin），
# 这正是工具声明的残余边界：脚本刻意伪造浏览器头可以代签，防线目标是防误签/防无意代签/强制留痕。
# 用法：bash tests/walkthrough.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1

CLI="$(pwd -W 2>/dev/null || pwd)/bin/aitf.mjs"
TMP_RAW="$(mktemp -d)"
TMP="$(cd "$TMP_RAW" && pwd -W 2>/dev/null || pwd)"
SERVE_PID=""
trap 'kill "$SERVE_PID" 2>/dev/null || true; rm -rf "$TMP_RAW" 2>/dev/null || true' EXIT

ROOT="$TMP/demo"
# 临时项目从零装配：只拷贝源码/片段实现/配置等真源资产，不复制示例自带的旧索引与旧演练产物
mkdir -p "$ROOT/steps"
cp -r examples/demo-project/frontend examples/demo-project/backend examples/demo-project/db "$ROOT"
cp examples/demo-project/steps/create-fixed-price-contract.mjs "$ROOT/steps/"
cp examples/demo-project/framework.config.json "$ROOT/"
SRC1="$ROOT/frontend/routes.js"; SRC2="$ROOT/backend/FixedPriceController.java"; SRC3="$ROOT/db/schema.sql"
SERVE=""

# 产出 L1 独立评审结论文件（逐项 yes、无必须改）。
# 注意：真实使用中 L1 必须由独立干净会话按 review-packet 完成，这里只是演练的确定性替身。
l1_file() { # $1=kind(cases|report) $2=outfile
  node --input-type=module -e '
    const [frame, kind, outfile] = process.argv.slice(1);
    const { CHECKLISTS } = await import("file:///" + frame.replace(/\\/g, "/") + "/core/review.mjs");
    const fs = await import("node:fs");
    const answers = Object.fromEntries(CHECKLISTS[kind].filter(x => x.measure === "ai").map(x => [x.id, "yes"]));
    fs.writeFileSync(outfile, JSON.stringify({ answers, conclusion: "独立评审：逐项 yes/no，无必须改" }));
  ' "$(pwd -W 2>/dev/null || pwd)" "$1" "$2"
}

# 给 PASS 用例补合规证据（测试单号 + PNG 截图 + SHA256）——证据门禁要求执行器交真证据，
# 演练里用占位 PNG 代替真实截图（工具只验格式与哈希，不代替执行器取证）。
attach_evidence() { # $1=campaign dir
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto");
    const dir = process.argv[1];
    const res = JSON.parse(fs.readFileSync(path.join(dir, "2-execute/result.json"), "utf8"));
    const png = Buffer.from("89504e470d0a1a0a" + "00".repeat(120), "hex");
    for (const c of res.cases) {
      if (c.verdict !== "PASS") continue;
      const evPath = path.join(dir, c.evidence || `2-execute/evidence/${c.id}.json`);
      const ev = JSON.parse(fs.readFileSync(evPath, "utf8"));
      const shotRel = `2-execute/evidence/${c.id}.png`;
      fs.writeFileSync(path.join(dir, shotRel), png);
      ev.ticket = "QA-" + c.id;
      ev.screenshot = shotRel;
      ev.screenshot_sha256 = crypto.createHash("sha256").update(png).digest("hex");
      fs.writeFileSync(evPath, JSON.stringify(ev, null, 2) + "\n");
    }
  ' "$1"
}

# 审核页人工操作（两阶段）：打开轮次页取票据 → POST 提交评审意见（回显待采纳）→ POST 采纳 → 裁决执行
page_approve() { # $1=id $2=stage $3=note
  local page t1 t2
  page=$(curl -sf "$SERVE/campaign/$1")
  t1=$(printf '%s' "$page" | grep -o 'name="ticket" value="[a-f0-9]\{32\}"' | head -1 | sed 's/.*value="//;s/"$//')
  [ -n "$t1" ] || { echo "✗ 未取到审核页票据"; exit 1; }
  t2=$(curl -sf -X POST \
    -H "Sec-Fetch-Site: same-origin" -H "Sec-Fetch-Dest: document" \
    -A "Mozilla/5.0 (walkthrough)" \
    --data-urlencode "ticket=$t1" --data-urlencode "stage=$2" \
    --data-urlencode "note=$3" \
    "$SERVE/campaign/$1/approve" | grep -o 'name="ticket" value="[a-f0-9]\{32\}"' | head -1 | sed 's/.*value="//;s/"$//')
  [ -n "$t2" ] || { echo "✗ 未进入评审意见采纳页：$1 / $2"; exit 1; }
  curl -sf -X POST \
    -H "Sec-Fetch-Site: same-origin" -H "Sec-Fetch-Dest: document" \
    -A "Mozilla/5.0 (walkthrough)" \
    --data-urlencode "ticket=$t2" --data-urlencode "stage=$2" \
    "$SERVE/campaign/$1/adopt" | grep -q "✓" || { echo "✗ 评审意见采纳失败：$1 / $2"; exit 1; }
  echo "  评审意见已采纳并裁决：$2 闸门"
}

start_serve() {
  node "$CLI" serve --root="$ROOT" --port=0 > /dev/null 2>&1 &
  SERVE_PID=$!
  for _ in $(seq 1 50); do [ -f "$ROOT/.serve.json" ] && break; sleep 0.1; done
  [ -f "$ROOT/.serve.json" ] || { echo "✗ 审核服务未就绪"; exit 1; }
  SERVE="http://127.0.0.1:$(sed -n 's/.*"port": \([0-9]*\).*/\1/p' "$ROOT/.serve.json" | head -1)"
  echo "  审核服务就绪：$SERVE"
}

stop_serve() {
  kill "$SERVE_PID" 2>/dev/null || true
  wait "$SERVE_PID" 2>/dev/null || true
  SERVE_PID=""
  node -e 'try { require("fs").rmSync(process.argv[1]); } catch {}' "$ROOT/.serve.json" 2>/dev/null || true
}

# N2 用例补齐技术字段（可执行态 + 绑定已登记片段）——这是设计岗的分内工作
patch_cases() { # $1=id
  node -e '
    const fs = require("fs"), path = require("path");
    const [root, id] = process.argv.slice(1);
    const p = path.join(root, "campaigns", id, "1-plan/cases");
    for (const f of fs.readdirSync(p)) {
      const c = JSON.parse(fs.readFileSync(path.join(p, f), "utf8"));
      c.status = "executable";
      if (!c.reused) { c.use = ["M-FP-CREATE/create"]; c.args = { code: "QA-FP-001" }; }
      fs.writeFileSync(path.join(p, f), JSON.stringify(c, null, 2) + "\n");
    }
  ' "$ROOT" "$1"
}

run_round() { # $1=id $2=round_label
  echo "=== $2 ==="
  patch_cases "$1"
  echo "-- L0 机检 + L1 独立评审（cases）"
  node "$CLI" review --root="$ROOT" --id="$1" --kind=cases | grep '"ok"'
  l1_file cases "$TMP/l1-cases-$1.json"
  node "$CLI" review --root="$ROOT" --id="$1" --kind=cases --l1="$TMP/l1-cases-$1.json" | grep '"ok": true'
  echo "-- 审核页：范围裁决（cases）——服务已常驻，两轮四闸门共用同一实例"
  page_approve "$1" cases "范围确认，同意执行"
  echo "-- 受控执行 + 报告草稿 + 报告自检"
  node "$CLI" next --root="$ROOT" --id="$1" | grep '"action"'
  attach_evidence "$ROOT/campaigns/$1"
  node "$CLI" review --root="$ROOT" --id="$1" --kind=report | grep '"ok"'
  l1_file report "$TMP/l1-report-$1.json"
  node "$CLI" review --root="$ROOT" --id="$1" --kind=report --l1="$TMP/l1-report-$1.json" | grep '"ok": true'
  echo "-- 审核页：归档裁决（report）"
  page_approve "$1" report "报告通过，同意归档"
  node "$CLI" archive --root="$ROOT" --id="$1" | grep '"ok"'
}

echo "=== 项目装配 ==="
node "$CLI" modules --root="$ROOT" --project="$ROOT" | grep '"modules"'
node "$CLI" step add --root="$ROOT" --step=M-FP-CREATE/create --module=M-FP-CREATE --action=create \
  --layer=api --impl=steps/create-fixed-price-contract.mjs --param=code | grep '"ok"'

# 单服务常驻：审核服务全程只起一次，跨两轮四闸门复用（读盘即见最新状态，无需重启）
start_serve

node "$CLI" start --root="$ROOT" --id=RQ-DEMO-001 --title="创建一口价采购合同" \
  --feature="创建一口价采购合同" --text="P0 创建一口价采购合同" \
  --source="$SRC1" --source="$SRC2" --source="$SRC3" | grep '"action"'
run_round RQ-DEMO-001 "第一轮：NEW"

echo "=== 第二轮：同功能复用 ==="
node "$CLI" intake --root="$ROOT" --id=RQ-DEMO-002 --contract=2 \
  --title="创建一口价采购合同（回归复查）" --feature="创建一口价采购合同" \
  --text="P0 创建一口价采购合同" --source="$SRC1" --source="$SRC2" --source="$SRC3" \
  | grep -E '"decision": "REUSE"'
node "$CLI" next --root="$ROOT" --id=RQ-DEMO-002 | grep '"action"'
# REUSE 的落地证据：本轮用例全部来自基线复制（reused=true），AI 零新造
node -e '
  const fs = require("fs"), path = require("path");
  const p = path.join(process.argv[1], "campaigns", process.argv[2], "1-plan/cases");
  const files = fs.readdirSync(p).filter(f => f.endsWith(".case.json"));
  if (!files.length) { console.error("✗ REUSE 轮无用例"); process.exit(1); }
  for (const f of files) {
    const c = JSON.parse(fs.readFileSync(path.join(p, f), "utf8"));
    if (c.reused !== true) { console.error(`✗ 用例 ${c.id} 非复用资产`); process.exit(1); }
  }
  console.log(`  REUSE 资产核验：${files.length} 条用例全部来自基线复制`);
' "$ROOT" RQ-DEMO-002
run_round RQ-DEMO-002 "第二轮收尾：REUSE 资产直接复用"

echo "=== 演练通过：NEW → REUSE 两轮闭环，全部签名走审核页 ==="
