#!/bin/bash
# ─────────────────────────────────────────────
# 数据库恢复脚本
# 用法: ./restore-db.sh [备份文件路径]
# 示例: ./restore-db.sh backups/daijiao_admin_20260701_020000.sql.gz
# ─────────────────────────────────────────────

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="${SCRIPT_DIR}/backups"

# 从环境变量或 .env 读取；禁止在未配置时静默使用 root。
DB_HOST="${DB_HOST:-localhost}"
DB_USER="${DB_USER:-}"
DB_PASSWORD="${DB_PASSWORD:-}"
DB_DATABASE="${DB_DATABASE:-daijiao_admin}"
if [ -f "$SCRIPT_DIR/.env" ]; then
  _value=$(grep -E '^DB_HOST=' "$SCRIPT_DIR/.env" | head -1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)
  [ -n "$_value" ] && DB_HOST="$_value"
  _value=$(grep -E '^DB_USER=' "$SCRIPT_DIR/.env" | head -1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)
  [ -n "$_value" ] && DB_USER="$_value"
  _value=$(grep -E '^DB_PASSWORD=' "$SCRIPT_DIR/.env" | head -1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)
  [ -n "$_value" ] && DB_PASSWORD="$_value"
  _value=$(grep -E '^DB_DATABASE=' "$SCRIPT_DIR/.env" | head -1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)
  [ -n "$_value" ] && DB_DATABASE="$_value"
fi
if [ -z "$DB_USER" ]; then
  echo "❌ 未配置 DB_USER；请设置环境变量或在 .env 中填写数据库账号" >&2
  exit 1
fi

# 确定恢复文件
if [ -n "${1:-}" ]; then
  BACKUP_FILE="$1"
else
  echo "可用备份:"
  ls -lht "$BACKUP_DIR"/${DB_DATABASE}_*.sql.gz 2>/dev/null | head -10
  echo ""
  read -p "输入备份文件路径: " BACKUP_FILE
fi

if [ ! -f "$BACKUP_FILE" ]; then
  echo "❌ 文件不存在: $BACKUP_FILE"
  exit 1
fi

echo "⚠️  即将恢复数据库 ${DB_DATABASE}，当前数据将被覆盖！"
read -p "确认继续? (y/N): " confirm
if [ "$confirm" != "y" ]; then
  echo "已取消"
  exit 0
fi

echo "🔄 正在恢复..."
export MYSQL_PWD="${DB_PASSWORD}"
gunzip -c "$BACKUP_FILE" | mysql -h "$DB_HOST" -u "$DB_USER" "$DB_DATABASE"
unset MYSQL_PWD
echo "✅ 恢复完成"

# 验证
export MYSQL_PWD="${DB_PASSWORD}"
COUNT=$(mysql -h "$DB_HOST" -u "$DB_USER" -N -e "SELECT COUNT(*) FROM ${DB_DATABASE}.users" 2>/dev/null)
unset MYSQL_PWD
echo "📊 当前用户数: ${COUNT}"
