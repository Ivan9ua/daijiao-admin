#!/bin/bash
# 快速启动脚本

set -e

if [ ! -f .env ]; then
    echo "❌ .env 文件不存在，请先配置"
    echo "   cp .env.example .env && vim .env"
    exit 1
fi

echo "📦 安装依赖..."
npm install --production

echo "🔍 检查数据库..."
# BUG-31修复：安全解析 .env，避免 source 注入风险
set -a
while IFS='=' read -r key value; do
  # 跳过注释和空行
  [[ "$key" =~ ^#.*$ || -z "$key" ]] && continue
  # 去除值两端的引号
  value="${value%\"}"
  value="${value#\"}"
  export "$key=$value"
done < .env
set +a

MYSQL_PWD="${DB_PASSWORD:-}" mysql -u "${DB_USER:-root}" -e "USE ${DB_DATABASE:-daijiao_admin}" 2>/dev/null || {
    echo "❌ 数据库连接失败，请检查 .env 配置"
    exit 1
}

echo "🚀 启动服务..."
if command -v pm2 &> /dev/null; then
    npx pm2 start ecosystem.config.js
    npx pm2 save
    echo ""
    npx pm2 status
else
    echo "⚠️  未安装PM2，使用前台模式启动（Ctrl+C停止）"
    NODE_ENV=production node server.js
fi
