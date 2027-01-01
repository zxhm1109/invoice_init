#!/usr/bin/env bash
# 本地 CI 等价脚本：与 .github/workflows/ci.yml 完全一致，合入前先本地跑一遍
# 门禁：分支覆盖 ≥80% + 行覆盖 ≥80%（core/adapters/bin 全量，fail-closed）
#       + 契约一致性机检 + 全部安全用例（均在 framework.test.mjs 内，全量跑即覆盖）
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
npm install --no-fund --no-audit
echo "== 门禁 1/2：全量测试 + 覆盖率门槛 =="
npm run coverage
echo "== 门禁 2/2：契约一致性机检（B7，变异必须被抓）=="
npm run contract:check
echo "✓ CI 全绿，可合入"
