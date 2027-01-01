#!/usr/bin/env bash
# UI 层真实执行器（headless，不影响本机使用）
# 设计：Bash 编排 agent-browser（避免 Python 调 CMD 卡死）；单会话、失败即停、finally close。
# 用法: bash tools/ui_runner.sh <用例名>
set -u
SESSION="${AGENT_BROWSER_SESSION:-ctrmqa}"
LIB="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$(cd "$LIB" && node --input-type=module -e "import { uiStatePath } from './tools/lib/config.mjs'; process.stdout.write(uiStatePath());")"
BASE="$(cd "$LIB" && node --input-type=module -e "import { webBase } from './tools/lib/config.mjs'; process.stdout.write(webBase());")"
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$LIB/reports/ui-$TS"
mkdir -p "$OUT"
AB="agent-browser"
LOG="$OUT/ui-exec.log"

say(){ echo "$@" | tee -a "$LOG"; }
cleanup(){ $AB --session "$SESSION" close >/dev/null 2>&1; say "浏览器会话已 close（无残留）"; }

say "# ===== UI 层真实执行（headless，不影响本机）====="
say "# 时间: $(date '+%Y-%m-%d %H:%M:%S')"
say "# 用例: ${1:-UI-PURCHASE-LIST-01}"
say "# agent-browser: $(command -v agent-browser)"
say "# 登录态: $STATE (token 不进命令行)"

# 清理旧会话
$AB --session "$SESSION" close >/dev/null 2>&1

PASS=0; FAIL=0
assert(){ # assert <名称> <条件0/1> <实际值>
  if [ "$2" = "1" ]; then say "  [$1] PASS | $3"; PASS=$((PASS+1));
  else say "  [$1] FAIL | $3"; FAIL=$((FAIL+1)); fi
}

# ---- STEP1 首页登录态 ----
$AB --session "$SESSION" --state "$STATE" open "$BASE/index" >/dev/null 2>&1
sleep 2
$AB --session "$SESSION" snapshot > "$OUT/01-home.snapshot.txt" 2>&1
URL1="$($AB --session "$SESSION" get url 2>/dev/null | tail -1)"
say ""
say "[STEP1] 打开首页 URL=$URL1"
grep -q "欢迎，ttc" "$OUT/01-home.snapshot.txt"; H1=$?
[ "$H1" -eq 0 ] && R=1 || R=0
assert "首页登录态(欢迎，ttc)" "$R" "grep退出码=$H1"

# ---- STEP2 合同tab路由 ----
$AB --session "$SESSION" snapshot -i > "$OUT/02-home-interactive.txt" 2>&1
REF_TAB="$(grep 'tab "合同"' "$OUT/02-home-interactive.txt" | grep -oE 'e[0-9]+' | head -1)"
say "[STEP2] 合同tab ref=$REF_TAB"
if [ -n "$REF_TAB" ]; then
  $AB --session "$SESSION" click "@$REF_TAB" >/dev/null 2>&1
  sleep 3
  URL2="$($AB --session "$SESSION" get url 2>/dev/null | tail -1)"
  say "  点击后 URL=$URL2"
  echo "$URL2" | grep -q "/contract/purchase/list"; H2=$?
  [ "$H2" -eq 0 ] && R2=1 || R2=0
  assert "路由==/contract/purchase/list" "$R2" "url=$URL2"
else
  assert "找到合同tab" "0" "未找到 tab 合同"
fi

# ---- STEP3 列表表头+数据 ----
$AB --session "$SESSION" snapshot > "$OUT/03-list.snapshot.txt" 2>&1
say "[STEP3] 列表快照已存 03-list.snapshot.txt"
grep -q "合同编号" "$OUT/03-list.snapshot.txt"; A=$?
grep -q "可操作量" "$OUT/03-list.snapshot.txt"; B=$?
grep -q "操作" "$OUT/03-list.snapshot.txt"; C=$?
[ "$A" -eq 0 ] && [ "$B" -eq 0 ] && [ "$C" -eq 0 ] && R3=1 || R3=0
assert "表头(合同编号/可操作量/操作)" "$R3" "grep=$A,$B,$C"
CODES="$(grep -oE 'HT2026[0-9]+' "$OUT/03-list.snapshot.txt" | sort -u | head -5 | tr '\n' ' ')"
NCODE="$(grep -oE 'HT2026[0-9]+' "$OUT/03-list.snapshot.txt" | sort -u | wc -l)"
# 兜底：快照里 StaticText 也含完整合同号
[ "$NCODE" -lt 1 ] && NCODE="$(grep -oE 'HT2026[0-9]+' "$OUT/03-list.snapshot.txt" | wc -l)"
[ "$NCODE" -ge 1 ] && R4=1 || R4=0
assert "至少1条HT2026合同编号" "$R4" "找到 $NCODE 条: $CODES"

say ""
say "===== 汇总: PASS $PASS / FAIL $FAIL ====="
cleanup
echo "$OUT"
[ "$FAIL" -eq 0 ] && [ "$PASS" -gt 0 ]
