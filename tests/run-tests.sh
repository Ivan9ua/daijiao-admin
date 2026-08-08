#!/bin/bash
# tests/run-tests.sh — 带教管理系统测试运行器
# 用法: ./tests/run-tests.sh [layer]
# layer: smoke | api | e2e | security | all (默认 all)
# 所有测试通过 JWT token 注入，不消耗 login rate limit

set -e
cd "$(dirname "$0")/.."

LAYER="${1:-all}"
BASE_URL="${TEST_BASE_URL:-http://localhost:3000}"

echo "================================================================"
echo "  带教管理系统 — 生产交付验收测试"
echo "  目标: $BASE_URL"
echo "  时间: $(date '+%Y-%m-%d %H:%M:%S')"
echo "================================================================"
echo ""

# 检查服务是否运行
if ! curl -s "$BASE_URL/api/health" > /dev/null 2>&1; then
  echo "❌ 服务未运行: $BASE_URL"
  echo "   请先启动: cd /opt/daijiao-admin && node server.js"
  exit 1
fi
echo "✅ 服务运行正常"
echo ""

FAIL=0

run_test() {
  local file="$1"
  local name="$2"
  echo "────────────────────────────────────────"
  echo "  运行: $name"
  echo "────────────────────────────────────────"
  if npx playwright test "$file" --config tests/playwright.config.js 2>&1; then
    echo "✅ $name — 全部通过"
  else
    echo "❌ $name — 存在失败"
    FAIL=$((FAIL + 1))
  fi
  echo ""
}

case "$LAYER" in
  smoke)    run_test "tests/smoke.test.js" "Layer 1: Smoke Test" ;;
  api)      run_test "tests/api-matrix.test.js" "Layer 2: API 矩阵测试" ;;
  e2e)      run_test "tests/e2e/all-roles.spec.js" "Layer 3: E2E 浏览器测试" ;;
  security) run_test "tests/security.test.js" "Layer 4: 安全测试" ;;
  all)
    run_test "tests/smoke.test.js" "Layer 1: Smoke Test"
    run_test "tests/api-matrix.test.js" "Layer 2: API 矩阵测试"
    run_test "tests/e2e/all-roles.spec.js" "Layer 3: E2E 浏览器测试"
    run_test "tests/security.test.js" "Layer 4: 安全测试"
    ;;
  *) echo "用法: $0 [smoke|api|e2e|security|all]"; exit 1 ;;
esac

echo "================================================================"
if [ "$FAIL" -eq 0 ]; then
  echo "  🎉 全部通过！系统可以交付。"
else
  echo "  ⚠️  $FAIL 层测试失败，请检查输出。"
fi
echo "================================================================"
exit "$FAIL"
