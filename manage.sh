#!/bin/bash
# ─────────────────────────────────────────────
# 带教管理系统 — 服务管理脚本
# 用法: ./manage.sh [start|stop|restart|status|logs|deploy]
# ─────────────────────────────────────────────

set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="daijiao-admin"

cd "$APP_DIR"

case "${1:-help}" in
  start)
    echo "🚀 启动 $APP_NAME ..."
    # 检查 MySQL
    if ! mysqladmin ping -h "${DB_HOST:-localhost}" --silent 2>/dev/null; then
      echo "⚠️  MySQL 未运行，尝试启动..."
      brew services start mariadb 2>/dev/null || systemctl start mariadb 2>/dev/null || true
      sleep 2
    fi
    # 检查 .env
    if [ ! -f .env ]; then
      echo "❌ .env 文件不存在，请先复制 .env.example 并配置"
      exit 1
    fi
    # 创建日志目录
    mkdir -p logs
    # PM2 启动
    pm2 start ecosystem.config.js --env production
    pm2 save
    echo "✅ $APP_NAME 已启动"
    echo "   健康检查: curl http://localhost:${PORT:-3000}/api/health"
    ;;

  stop)
    echo "⏹️  停止 $APP_NAME ..."
    pm2 stop "$APP_NAME" 2>/dev/null || true
    echo "✅ 已停止"
    ;;

  restart)
    echo "🔄 重启 $APP_NAME ..."
    pm2 restart "$APP_NAME" 2>/dev/null || pm2 start ecosystem.config.js --env production
    echo "✅ 已重启"
    ;;

  status)
    pm2 status "$APP_NAME"
    echo ""
    echo "── 健康检查 ──"
    curl -s "http://localhost:${PORT:-3000}/api/health" 2>/dev/null | python3 -m json.tool 2>/dev/null || echo "服务未响应"
    ;;

  logs)
    pm2 logs "$APP_NAME" --lines "${2:-50}"
    ;;

  deploy)
    echo "📦 部署 $APP_NAME ..."
    # 1. 安装依赖
    echo "  [1/5] 安装依赖..."
    npm ci --production 2>/dev/null || npm install --production
    # 2. 检查 MySQL
    echo "  [2/5] 检查数据库..."
    if mysql -u "${DB_USER:-root}" -p"${DB_PASSWORD:-}" -h "${DB_HOST:-localhost}" -e "USE daijiao_admin" 2>/dev/null; then
      echo "    数据库已存在"
    else
      echo "    创建数据库..."
      mysql -u "${DB_USER:-root}" -p"${DB_PASSWORD:-}" -h "${DB_HOST:-localhost}" < schema.sql
    fi
    # 3. 初始化管理员密码
    echo "  [3/5] 初始化管理员..."
    node init-admin.js "${ADMIN_PASSWORD:-123456}"
    # 4. 启动服务
    echo "  [4/5] 启动服务..."
    mkdir -p logs
    pm2 start ecosystem.config.js --env production
    pm2 save
    # 5. 验证
    echo "  [5/5] 验证服务..."
    sleep 3
    if curl -s "http://localhost:${PORT:-3000}/api/health" | grep -q '"ok"'; then
      echo "✅ 部署成功！"
      echo "   访问: http://$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost'):${PORT:-3000}"
    else
      echo "❌ 服务启动失败，请检查日志: pm2 logs $APP_NAME"
    fi
    ;;

  help|*)
    echo "用法: ./manage.sh [command]"
    echo ""
    echo "命令:"
    echo "  start    启动服务"
    echo "  stop     停止服务"
    echo "  restart  重启服务"
    echo "  status   查看状态"
    echo "  logs     查看日志 (可选: ./manage.sh logs 100)"
    echo "  deploy   一键部署 (安装依赖+建库+启动)"
    ;;
esac
