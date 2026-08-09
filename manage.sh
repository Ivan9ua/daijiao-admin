#!/bin/bash
# ─────────────────────────────────────────────
# 带教管理系统 — 服务管理脚本
# 用法: ./manage.sh [start|stop|restart|status|logs|deploy|setup]
# ─────────────────────────────────────────────

set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="daijiao-admin"

cd "$APP_DIR"

load_env_file() {
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    value="${value%\"}"
    value="${value#\"}"
    value="${value%\'}"
    value="${value#\'}"
    export "$key=$value"
  done < .env
}

case "${1:-help}" in
  setup)
    echo "🔧 初始化环境配置..."
    if [ -f .env ]; then
      echo "⚠️  .env 已存在，是否覆盖？(y/N)"
      read -r confirm
      [ "$confirm" != "y" ] && echo "已取消" && exit 0
    fi
    cp .env.example .env
    echo ""
    echo "请编辑 .env 填写以下必填项："
    echo "  1. DB_PASSWORD   — 数据库密码"
    echo "  2. JWT_SECRET    — JWT密钥 (openssl rand -hex 32)"
    echo "  3. CORS_ORIGINS  — 内网访问地址"
    echo ""
    echo "编辑命令: vi .env"
    echo "编辑完成后运行: ./manage.sh deploy"
    ;;

  start)
    echo "🚀 启动 $APP_NAME ..."
    # 检查 .env
    if [ ! -f .env ]; then
      echo "❌ .env 文件不存在，请先运行: ./manage.sh setup"
      exit 1
    fi
    load_env_file
    # 检查 MySQL
    if ! MYSQL_PWD="${DB_PASSWORD:-}" mysqladmin ping -u "${DB_USER:-root}" -h "${DB_HOST:-localhost}" --silent 2>/dev/null; then
      echo "⚠️  MySQL 未运行，尝试启动..."
      brew services start mariadb 2>/dev/null || systemctl start mariadb 2>/dev/null || true
      sleep 2
    fi
    # 创建日志目录
    mkdir -p logs
    # PM2 启动
    pm2 start ecosystem.config.js --env production 2>/dev/null || npx pm2 start ecosystem.config.js --env production
    pm2 save 2>/dev/null || npx pm2 save 2>/dev/null || true
    echo "✅ $APP_NAME 已启动"
    echo "   健康检查: curl http://localhost:${PORT:-3000}/api/health"
    ;;

  stop)
    echo "⏹️  停止 $APP_NAME ..."
    pm2 stop "$APP_NAME" 2>/dev/null || npx pm2 stop "$APP_NAME" 2>/dev/null || true
    echo "✅ 已停止"
    ;;

  restart)
    echo "🔄 重启 $APP_NAME ..."
    pm2 restart "$APP_NAME" 2>/dev/null || npx pm2 restart "$APP_NAME" 2>/dev/null || ./manage.sh start
    echo "✅ 已重启"
    ;;

  status)
    pm2 status "$APP_NAME" 2>/dev/null || npx pm2 status "$APP_NAME" 2>/dev/null || echo "PM2 未运行"
    echo ""
    echo "── 健康检查 ──"
    curl -s "http://localhost:${PORT:-3000}/api/health" 2>/dev/null | python3 -m json.tool 2>/dev/null || echo "服务未响应"
    ;;

  logs)
    pm2 logs "$APP_NAME" --lines "${2:-50}" 2>/dev/null || npx pm2 logs "$APP_NAME" --lines "${2:-50}" 2>/dev/null
    ;;

  deploy)
    echo "📦 部署 $APP_NAME ..."
    # 0. 检查 .env
    if [ ! -f .env ]; then
      echo "  [0/6] 创建 .env..."
      cp .env.example .env
      echo ""
      echo "⚠️  请编辑 .env 填写必填项后重新运行 deploy"
      echo "    vi .env"
      exit 1
    fi
    # 验证 .env 必填项
    # 安全读取 .env（避免 shell 注入）
    DB_PASSWORD=$(grep -E '^DB_PASSWORD=' .env 2>/dev/null | cut -d'=' -f2- | tr -d '"' | tr -d "'")
    JWT_SECRET=$(grep -E '^JWT_SECRET=' .env 2>/dev/null | cut -d'=' -f2- | tr -d '"' | tr -d "'")
    if [ -z "$JWT_SECRET" ] || [ "$JWT_SECRET" = "change-me-in-production" ]; then
      echo "❌ .env 中 JWT_SECRET 未设置或使用了默认值"
      echo "   生成方法: openssl rand -hex 32"
      exit 1
    fi
    if [ -z "$DB_PASSWORD" ] || echo "$DB_PASSWORD" | grep -q '<'; then
      echo "❌ .env 中 DB_PASSWORD 未设置"
      exit 1
    fi
    ADMIN_PASSWORD=$(grep -E '^ADMIN_PASSWORD=' .env 2>/dev/null | cut -d'=' -f2- | tr -d '"' | tr -d "'")
    if [ -z "$ADMIN_PASSWORD" ] || [ "$ADMIN_PASSWORD" = "123456" ] || [ $(printf '%s' "$ADMIN_PASSWORD" | wc -c) -lt 12 ]; then
      echo "❌ .env 中 ADMIN_PASSWORD 必须设置为至少12位的非默认密码"
      exit 1
    fi
    # 1. 安装依赖
    echo "  [1/6] 安装依赖..."
    npm ci --production 2>/dev/null || npm install --production
    # 2. 检查 MySQL
    echo "  [2/6] 检查数据库..."
    # P1修复：使用MYSQL_PWD环境变量而非-p参数，防止密码泄露到ps输出
    if MYSQL_PWD="${DB_PASSWORD}" mysql -u "${DB_USER:-root}" -h "${DB_HOST:-localhost}" -e "USE daijiao_admin" 2>/dev/null; then
      echo "    数据库已存在"
    else
      echo "    创建数据库..."
      MYSQL_PWD="${DB_PASSWORD}" mysql -u "${DB_USER:-root}" -h "${DB_HOST:-localhost}" < schema.sql 2>/dev/null || echo "    ⚠️ 建表失败，请手动执行: mysql -u root -p < schema.sql"
    fi
    # 3. 初始化管理员密码
    echo "  [3/6] 初始化管理员..."
    # 通过环境变量传递，避免管理员密码出现在进程命令行参数中。
    ADMIN_PASSWORD="$ADMIN_PASSWORD" node init-admin.js
    # 4. 启动服务
    echo "  [4/6] 启动服务..."
    mkdir -p logs
    pm2 start ecosystem.config.js --env production 2>/dev/null || npx pm2 start ecosystem.config.js --env production
    pm2 save 2>/dev/null || npx pm2 save 2>/dev/null || true
    # 5. 验证
    echo "  [5/6] 验证服务..."
    sleep 3
    if curl -s "http://localhost:${PORT:-3000}/api/health" | grep -q '"ok"'; then
      echo ""
      echo "✅ 部署成功！"
      echo "   访问: http://$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost'):${PORT:-3000}"
      echo "   管理员账号: admin（密码来自 .env，部署后请妥善保管）"
    else
      echo "❌ 服务启动失败，请检查日志: ./manage.sh logs"
    fi
    # 6. 安全提示
    echo ""
    echo "  [6/6] 安全提醒："
    echo "    ⚠️  请确认 admin 密码已妥善保管并定期轮换"
    echo "    ⚠️  确保 MySQL 不对外开放 (仅 localhost)"
    echo "    ⚠️  配置防火墙仅开放 ${PORT:-3000} 端口"
    ;;

  backup)
    echo "💾 执行数据库备份..."
    bash "$APP_DIR/backup-db.sh"
    ;;

  restore)
    bash "$APP_DIR/restore-db.sh" "${2:-}"
    ;;

  setup-cron)
    echo "⏰ 配置定时备份 (每天凌晨2点)..."
    CRON_CMD="0 2 * * * ${APP_DIR}/backup-db.sh >> ${APP_DIR}/backups/cron.log 2>&1"
    (crontab -l 2>/dev/null | grep -v 'backup-db.sh'; echo "$CRON_CMD") | crontab -
    echo "✅ 定时备份已配置"
    echo "   执行时间: 每天 02:00"
    echo "   备份目录: ${APP_DIR}/backups/"
    echo "   保留天数: 30天"
    crontab -l | grep backup-db
    ;;

  help|*)
    echo "用法: ./manage.sh [command]"
    echo ""
    echo "命令:"
    echo "  setup    初始化环境配置（首次使用）"
    echo "  start    启动服务"
    echo "  stop     停止服务"
    echo "  restart  重启服务"
    echo "  status   查看状态 + 健康检查"
    echo "  logs     查看日志 (可选: ./manage.sh logs 100)"
    echo "  deploy   一键部署（检查配置→安装→建库→启动→验证）
  backup   手动备份数据库
  restore  恢复数据库 (可选: ./restore-db.sh <文件路径>)
  setup-cron 配置每日自动备份（凌晨2点）"
    ;;
esac
