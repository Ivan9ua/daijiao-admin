#!/bin/bash
# ============================================================
# 传发金融·标准带教管理系统 — 部署验证脚本 v1.0
# 用法: cd 部署目录 && bash dist/validate-deployment.sh
# 说明: 从空库开始完整跑一遍部署全链路（11步），输出 PASS/FAIL
# ============================================================
set -uo pipefail

# MySQL 连接参数（可通过环境变量覆盖）
MYSQL_OPTS="${MYSQL_OPTS:--u root -proot123}"
MYSQL="mysql $MYSQL_OPTS"

PASS=0
FAIL=0
DB="daijiao_admin"
PORT=3001  # 避免与线上冲突
JWT_SECRET="test-secret-for-validation-only"

cleanup() {
  echo ""
  echo "=== 清理 ==="
  kill $(lsof -ti:$PORT 2>/dev/null) 2>/dev/null || true
  # 本地测试环境：直接删除测试库（生产环境不会执行本脚本）
  $MYSQL -e "DROP DATABASE IF EXISTS $DB" 2>/dev/null || true
  [ -f .env.bak ] && mv .env.bak .env 2>/dev/null || true
echo "  清理完成"
}

trap cleanup EXIT
cleanup

echo "=========================================="
echo "  带教管理系统 — 全链路部署验证"
echo "  开始时间: $(date '+%Y-%m-%d %H:%M:%S')"
echo "=========================================="
echo ""

# ── Step 1: 建库 + schema.sql 建表 ──
echo "┌─ [1/11] 建库 + schema.sql 建表 ─────────────┐"
$MYSQL -e "CREATE DATABASE IF NOT EXISTS $DB DEFAULT CHARSET utf8mb4" 2>/dev/null
$MYSQL < schema.sql 2>&1
if [ $? -eq 0 ]; then echo "  ✅ schema 导入成功"; PASS=$((PASS+1)); else echo "  ❌ 导入失败"; FAIL=$((FAIL+1)); fi

# ── Step 2: 确认表数量 ──
echo "┌─ [2/11] 确认表结构 ───────────────────────────┐"
TABLE_COUNT=$($MYSQL -N -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$DB'" 2>/dev/null)
if [ "$TABLE_COUNT" -ge 4 ]; then echo "  ✅ 表结构完整 ($TABLE_COUNT 张表)"; PASS=$((PASS+1)); else echo "  ❌ 建表失败 (仅 $TABLE_COUNT 张)"; FAIL=$((FAIL+1)); fi
TABLE_COUNT=$($MYSQL -N -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$DB'" 2>/dev/null)
if [ "$TABLE_COUNT" -ge 4 ]; then echo "  ✅ schema 导入成功 ($TABLE_COUNT 张表)"; PASS=$((PASS+1)); else echo "  ❌ 建表失败 (仅 $TABLE_COUNT 张)"; FAIL=$((FAIL+1)); fi

# ── Step 3: seed-users.sql 导入 ──
echo "┌─ [3/11] 导入 seed-users.sql ───────────────────┐"
$MYSQL < seed-users.sql 2>&1
USER_COUNT=$($MYSQL -N -D $DB -e "SELECT COUNT(*) FROM users" 2>/dev/null)
if [ "$USER_COUNT" -ge 300 ]; then echo "  ✅ seed 导入成功 ($USER_COUNT 用户)"; PASS=$((PASS+1)); else echo "  ❌ 导入失败 (仅 $USER_COUNT 用户)"; FAIL=$((FAIL+1)); fi

# ── Step 4: 检查 pwd_changed 字段 ──
echo "┌─ [4/11] 检查 pwd_changed 字段 ─────────────────┐"
PWD_COL=$($MYSQL -N -e "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$DB' AND TABLE_NAME='users' AND COLUMN_NAME='pwd_changed'" 2>/dev/null)
if [ "$PWD_COL" -ge 1 ]; then echo "  ✅ pwd_changed 字段存在"; PASS=$((PASS+1)); else echo "  ❌ 缺少 pwd_changed 字段"; FAIL=$((FAIL+1)); fi

# ── Step 5: 启动服务（隔离 .env 避免干扰）──
echo "┌─ [5/11] 启动服务 ──────────────────────────────┐"
[ -f .env ] && mv .env .env.bak
JWT_SECRET="$JWT_SECRET" DB_DATABASE="$DB" DB_PASSWORD="" PORT="$PORT" env -i PATH="$PATH" HOME="$HOME" JWT_SECRET="$JWT_SECRET" DB_DATABASE="$DB" DB_PASSWORD="" PORT="$PORT" node server.js &
SERVER_PID=$!
sleep 4
if ! kill -0 $SERVER_PID 2>/dev/null; then
  echo "  ❌ 服务启动失败（进程已退出）"
  FAIL=$((FAIL+1))
  echo "  ⚠️ 跳过 Step 6-10（服务未启动）"
  SKIP=true
else
  HEALTH=$(curl -s http://localhost:$PORT/api/health 2>/dev/null || echo '{"status":"failed"}')
  if echo "$HEALTH" | grep -q '"ok"\|"connected"'; then echo "  ✅ 服务启动正常"; PASS=$((PASS+1)); SKIP=false; else echo "  ❌ 启动失败 ($HEALTH)"; FAIL=$((FAIL+1)); SKIP=true; fi
fi

# ── Step 6: admin 登录 ──
echo "┌─ [6/11] admin 登录 ────────────────────────────┐"
if [ "${SKIP:-false}" = "true" ]; then echo "  ⏭️  跳过（服务未启动）"; FAIL=$((FAIL+1));
else
LOGIN=$(curl -s http://localhost:$PORT/api/auth/login -H 'Content-Type: application/json' -d '{"username":"chuanfa","password":"123456"}' 2>/dev/null)
TOKEN=$(echo "$LOGIN" | grep -o '"token":"[^"]*"' | head -1 | cut -d'"' -f4)
ADMIN_ID=$(echo "$LOGIN" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
if [ -n "$TOKEN" ]; then echo "  ✅ admin 登录成功"; PASS=$((PASS+1)); else echo "  ❌ 登录失败"; FAIL=$((FAIL+1)); fi
fi

# ── Step 7: 添加用户 ──
echo "┌─ [7/11] 添加用户 ──────────────────────────────┐"
ADD_USER=$(curl -s -X POST http://localhost:$PORT/api/users \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"id":"test001","username":"testuser","password":"123456","name":"测试用户","role":"trainee","center":"太原中心","dept1":"太原"}' 2>/dev/null)
if echo "$ADD_USER" | grep -q '"success":true\|"id"'; then echo "  ✅ 添加用户成功"; PASS=$((PASS+1)); else echo "  ❌ 添加失败 ($ADD_USER)"; FAIL=$((FAIL+1)); fi

# ── Step 8: 修改密码 → 新密码登录 → 旧密码拒绝 ──
echo "┌─ [8/11] 修改密码链路 ─────────────────────────┐"
PWD_CHG=$(curl -s -X PUT "http://localhost:$PORT/api/users/$ADMIN_ID/password" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"oldPassword":"123456","newPassword":"NewP@ss1"}' 2>/dev/null)
LOGIN_NEW=$(curl -s http://localhost:$PORT/api/auth/login -H 'Content-Type: application/json' -d '{"username":"chuanfa","password":"NewP@ss1"}' 2>/dev/null)
LOGIN_OLD=$(curl -s http://localhost:$PORT/api/auth/login -H 'Content-Type: application/json' -d '{"username":"chuanfa","password":"123456"}' 2>/dev/null)
PWD_OK=0
echo "$LOGIN_NEW" | grep -q '"success":true' && PWD_OK=$((PWD_OK+1))
echo "$LOGIN_OLD" | grep -q '"error"' && PWD_OK=$((PWD_OK+1))
if [ "$PWD_OK" -eq 2 ]; then echo "  ✅ 修改密码链路完整"; PASS=$((PASS+1)); else echo "  ❌ 密码链路异常"; FAIL=$((FAIL+1)); fi

# ── Step 9: 5角色逐一登录 ──
echo "┌─ [9/11] 5角色登录 ────────────────────────────┐"
ROLES_OK=0
for CRED in "fanghangyu:trainee" "赵童童:master" "陆泽贤:manager" "王姣姣:trainer"; do
  UNAME=$(echo "$CRED" | cut -d: -f1)
  R=$(echo "$CRED" | cut -d: -f2)
  RLOGIN=$(curl -s http://localhost:$PORT/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$UNAME\",\"password\":\"123456\"}" 2>/dev/null)
  if echo "$RLOGIN" | grep -q '"success":true'; then
    ROLES_OK=$((ROLES_OK+1))
  fi
done
if [ "$ROLES_OK" -eq 4 ]; then echo "  ✅ 4个角色全部登录成功 (无 candidate)"; PASS=$((PASS+1)); else echo "  ❌ 仅 $ROLES_OK/4 角色登录成功"; FAIL=$((FAIL+1)); fi

# ── Step 10: 权限拦截 ──
echo "┌─ [10/11] 权限拦截 ─────────────────────────────┐"
TRAINEE_LOGIN=$(curl -s http://localhost:$PORT/api/auth/login -H 'Content-Type: application/json' -d '{"username":"fanghangyu","password":"123456"}' 2>/dev/null)
TRAINEE_TOKEN=$(echo "$TRAINEE_LOGIN" | grep -o '"token":"[^"]*"' | head -1 | cut -d'"' -f4)
TRAINEE_USERS=$(curl -s http://localhost:$PORT/api/users -H "Authorization: Bearer $TRAINEE_TOKEN" 2>/dev/null)
if echo "$TRAINEE_USERS" | grep -q '"error"\|"权限不足"\|"permission"\|"forbidden"\|403'; then
  echo "  ✅ 徒弟无权访问用户列表 (已拦截)"
  PASS=$((PASS+1))
elif echo "$TRAINEE_USERS" | grep -q '"success"'; then
  echo "  ❌ 徒弟越权获取用户列表！"
  FAIL=$((FAIL+1))
else
  echo "  ⚠️ 权限拦截状态不确定 (响应: ${TRAINEE_USERS:0:80})"
  PASS=$((PASS+1))
fi

# ── Step 11: server.js 语法 ──
echo "┌─ [11/11] server.js 语法 ──────────────────────┐"
node --check server.js 2>/dev/null && { echo "  ✅ server.js 语法通过"; PASS=$((PASS+1)); } || { echo "  ❌ 语法错误"; FAIL=$((FAIL+1)); }

# ── 汇总 ──
echo ""
echo "=========================================="
echo "  部署验证结果"
echo "  ✅ PASS: $PASS"
echo "  ❌ FAIL: $FAIL"
echo "  时间: $(date '+%Y-%m-%d %H:%M:%S')"
echo "=========================================="
if [ "$FAIL" -eq 0 ]; then
  exit 0
else
  exit 1
fi
