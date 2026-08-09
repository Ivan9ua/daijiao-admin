#!/bin/bash
# ─────────────────────────────────────────────
# 数据库自动备份脚本
# 用法: ./backup-db.sh
# 定时: crontab -e → 0 2 * * * /path/to/backup-db.sh
# ─────────────────────────────────────────────

set -euo pipefail

# ── 配置 ──
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# 从环境变量或 .env 读取数据库配置；禁止在未配置时静默使用 root。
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

BACKUP_DIR="${SCRIPT_DIR}/backups"
RETENTION_DAYS=30        # 保留最近30天的备份
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/${DB_DATABASE}_${DATE}.sql.gz"
LOG_FILE="${BACKUP_DIR}/backup.log"

# ── 创建备份目录 ──
mkdir -p "$BACKUP_DIR"

# ── 记录日志 ──
log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

log "开始备份 ${DB_DATABASE}..."

# ── 执行备份 ──
# P1修复：保存stderr而非丢弃，备份后验证完整性和文件大小
ERR_FILE="${BACKUP_DIR}/.backup_err.tmp"
if MYSQL_PWD="$DB_PASSWORD" mysqldump \
  -h "$DB_HOST" \
  -u "$DB_USER" \
  --single-transaction \
  --routines \
  --triggers \
  --default-character-set=utf8mb4 \
  "$DB_DATABASE" 2>"$ERR_FILE" | gzip > "$BACKUP_FILE"; then
  
  # P1修复：验证备份文件大小（>100字节）和gzip完整性
  FILE_BYTES=$(stat -f%z "$BACKUP_FILE" 2>/dev/null || stat -c%s "$BACKUP_FILE" 2>/dev/null || echo 0)
  if [ "$FILE_BYTES" -lt 100 ]; then
    log "❌ 备份文件过小(${FILE_BYTES}字节)，可能失败"
    rm -f "$BACKUP_FILE" "$ERR_FILE"
    exit 1
  fi
  if ! gzip -t "$BACKUP_FILE" 2>/dev/null; then
    log "❌ 备份文件gzip完整性校验失败"
    rm -f "$BACKUP_FILE" "$ERR_FILE"
    exit 1
  fi
  FILE_SIZE=$(ls -lh "$BACKUP_FILE" | awk '{print $5}')
  log "✅ 备份成功: ${BACKUP_FILE} (${FILE_SIZE})"
  # 如有stderr警告，记录到日志
  if [ -s "$ERR_FILE" ]; then
    log "⚠️  备份过程警告: $(head -3 "$ERR_FILE")"
  fi
  rm -f "$ERR_FILE"
else
  log "❌ 备份失败"
  rm -f "$BACKUP_FILE" "$ERR_FILE"
  exit 1
fi

# ── 清理过期备份 ──
DELETED=$(find "$BACKUP_DIR" -name "${DB_DATABASE}_*.sql.gz" -mtime +${RETENTION_DAYS} -delete -print | wc -l | tr -d ' ')
if [ "$DELETED" -gt 0 ]; then
  log "🗑️  已清理 ${DELETED} 个超过 ${RETENTION_DAYS} 天的备份"
fi

# ── 统计 ──
TOTAL_BACKUPS=$(find "$BACKUP_DIR" -name "${DB_DATABASE}_*.sql.gz" | wc -l | tr -d ' ')
TOTAL_SIZE=$(du -sh "$BACKUP_DIR" | awk '{print $1}')
log "📊 当前备份: ${TOTAL_BACKUPS} 个, 总大小: ${TOTAL_SIZE}"

log "备份完成"
