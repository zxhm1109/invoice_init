#!/usr/bin/env bash
# E2E 闭环执行器（headless）：UI 操作 -> 页面接口 -> UI 回显，全程可审计
set -u
SESSION="${AGENT_BROWSER_SESSION:-ctrmqa}"
LIB="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$(cd "$LIB" && node --input-type=module -e "import { uiStatePath } from './tools/lib/config.mjs'; process.stdout.write(uiStatePath());")"
BASE="$(cd "$LIB" && node --input-type=module -e "import { webBase } from './tools/lib/config.mjs'; process.stdout.write(webBase());")"
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$LIB/reports/e2e-$TS"
mkdir -p "$OUT"
AB="agent-browser"; LOG="$OUT/e2e-exec.log"
say(){ echo "$@" | tee -a "$LOG"; }
cleanup(){ $AB --session "$SESSION" close >/dev/null 2>&1; say "浏览器会话已 close（无残留）"; }
assert(){ if [ "$2" = "1" ]; then say "  [$1] PASS | $3"; PASS=$((PASS+1)); else say "  [$1] FAIL | $3"; FAIL=$((FAIL+1)); fi; }

say "# ===== E2E 闭环真实执行（headless）====="
say "# 时间: $(date '+%Y-%m-%d %H:%M:%S')"
say "# 用例: E2E-PURCHASE-QUERY-01"
say "# 登录态: $STATE (token 不进命令行)"
$AB --session "$SESSION" close >/dev/null 2>&1
PASS=0; FAIL=0
TARGET="HT2026112015110401"

# 安装瞬时弹窗/接口响应捕获
inject_cap(){
$AB --session "$SESSION" eval "window.__cap=[];window.__resp=[];new MutationObserver(ms=>ms.forEach(m=>m.addedNodes.forEach(n=>{if(n.nodeType===1&&/el-message|el-notification|el-message-box/.test(n.className||''))window.__cap.push((n.innerText||n.textContent||'').trim())}))).observe(document.body,{childList:true,subtree:true});if(!window.__wrappedFetch){window.__wrappedFetch=1;var f=window.fetch;window.fetch=function(){var a=arguments;return f.apply(this,a).then(function(r){try{window.__resp.push(r.status)}catch(e){}return r})}};'ok'" >/dev/null 2>&1
}

# STEP1 进入列表
$AB --session "$SESSION" --state "$STATE" open "$BASE/index" >/dev/null 2>&1
sleep 2
$AB --session "$SESSION" snapshot -i > "$OUT/01-home.txt" 2>&1
TAB=$(grep 'tab "合同"' "$OUT/01-home.txt" | grep -oE 'e[0-9]+' | head -1)
$AB --session "$SESSION" click "@$TAB" >/dev/null 2>&1
sleep 3
URL="$($AB --session "$SESSION" get url 2>/dev/null | tail -1)"
echo "$URL" | grep -q "/contract/purchase/list" && R=1 || R=0
assert "进入采购合同列表" "$R" "url=$URL"
inject_cap

# STEP2 查询前基线数量
$AB --session "$SESSION" snapshot > "$OUT/02-before.txt" 2>&1
BEFORE=$(grep -oE 'HT2026[0-9]+' "$OUT/02-before.txt" | sort -u | wc -l)
say "  查询前可见合同编号数=$BEFORE"

# STEP3 填合同编号 + 查询
$AB --session "$SESSION" snapshot -i > "$OUT/03-interactive.txt" 2>&1
TB=$(grep 'textbox "请输入"' "$OUT/03-interactive.txt" | head -1 | grep -oE 'e[0-9]+' | head -1)
QBTN=$(grep 'button "查询"' "$OUT/03-interactive.txt" | grep -oE 'e[0-9]+' | head -1)
say "  合同编号框 ref=$TB  查询按钮 ref=$QBTN"
$AB --session "$SESSION" fill "@$TB" "$TARGET" >/dev/null 2>&1
$AB --session "$SESSION" click "@$QBTN" >/dev/null 2>&1
sleep 3
$AB --session "$SESSION" snapshot > "$OUT/04-after.txt" 2>&1

# STEP4 结果收敛断言
HIT=$(grep -c "$TARGET" "$OUT/04-after.txt")
grep -q "$TARGET" "$OUT/04-after.txt" && R=1 || R=0
assert "结果含目标合同 $TARGET" "$R" "命中文本行数=$HIT"
OTHERS=$(grep -oE 'HT2026[0-9]+' "$OUT/04-after.txt" | sort -u | grep -v "$TARGET" | wc -l)
[ "$OTHERS" -eq 0 ] && R2=1 || R2=0
assert "结果无其他合同(收敛)" "$R2" "其他合同编号数=$OTHERS"

# STEP5 捕获的弹窗/接口响应(审计留痕)
CAP="$($AB --session "$SESSION" eval "JSON.stringify({toast:window.__cap,resp:window.__resp.slice(-8)})" 2>/dev/null | tail -1)"
say "  捕获到的瞬时提示/响应: $CAP"

# STEP6 清空恢复
$AB --session "$SESSION" snapshot -i > "$OUT/05-restore.txt" 2>&1
TB2=$(grep 'textbox "请输入"' "$OUT/05-restore.txt" | head -1 | grep -oE 'e[0-9]+' | head -1)
QBTN2=$(grep 'button "查询"' "$OUT/05-restore.txt" | grep -oE 'e[0-9]+' | head -1)
$AB --session "$SESSION" fill "@$TB2" "" >/dev/null 2>&1
$AB --session "$SESSION" click "@$QBTN2" >/dev/null 2>&1
sleep 2
$AB --session "$SESSION" snapshot > "$OUT/06-restored.txt" 2>&1
RESTORED=$(grep -oE 'HT2026[0-9]+' "$OUT/06-restored.txt" | sort -u | wc -l)
[ "$RESTORED" -ge "$BEFORE" ] && R3=1 || R3=0
assert "清空后恢复全量" "$R3" "恢复后合同编号数=$RESTORED (基线$BEFORE)"

say ""
say "===== 汇总: PASS $PASS / FAIL $FAIL ====="
cleanup
echo "$OUT"
[ "$FAIL" -eq 0 ] && [ "$PASS" -gt 0 ]
