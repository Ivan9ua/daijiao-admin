#!/bin/bash
# 运维版本打包脚本 v3.0.5
# 用法: ./dist/package-for-ops.sh

set -e

PROJECT_ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$PROJECT_ROOT"

VERSION="3.0.4"
PACKAGE_NAME="daijiao-admin-v${VERSION}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
OUTPUT_DIR="/tmp/${PACKAGE_NAME}_${TIMESTAMP}"

echo "📦 开始打包 ${PACKAGE_NAME}..."

# 创建输出目录
mkdir -p "$OUTPUT_DIR"

# 复制核心文件
echo "  复制核心文件..."
cp index.html "$OUTPUT_DIR/"
cp server.js "$OUTPUT_DIR/"
cp package.json "$OUTPUT_DIR/"
cp package-lock.json "$OUTPUT_DIR/" 2>/dev/null || true
cp ecosystem.config.js "$OUTPUT_DIR/"

# 复制schema和用户数据
echo "  复制数据库文件..."
cp schema.sql "$OUTPUT_DIR/"
cp seed-users.sql "$OUTPUT_DIR/"
cp fix-double-hash.js "$OUTPUT_DIR/" 2>/dev/null || true

# 复制运维脚本
echo "  复制运维脚本..."
cp manage.sh "$OUTPUT_DIR/"
cp backup-db.sh "$OUTPUT_DIR/"
cp restore-db.sh "$OUTPUT_DIR/"
chmod +x "$OUTPUT_DIR/manage.sh" 2>/dev/null || true
chmod +x "$OUTPUT_DIR/backup-db.sh" 2>/dev/null || true
chmod +x "$OUTPUT_DIR/restore-db.sh" 2>/dev/null || true

# 复制文档
echo "  复制文档..."
mkdir -p "$OUTPUT_DIR/docs"
cp dist/运维交付文档.md "$OUTPUT_DIR/docs/"
cp dist/运维部署文档.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/交付文档.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp docs/全面审计报告_v3.0.2_20260701.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp docs/修复回归报告_v3.0.2_20260702.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp docs/MoA部署前Bug审计报告_v3.0.2_20260702.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp "docs/第一性原理对抗式审查报告_v3.0.2_20260702.md" "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp docs/Bug修复报告_v3.0.0_20260630.md "$OUTPUT_DIR/docs/" 2>/dev/null || true

# 复制环境变量模板
echo "  复制.env模板..."
cp .env.example "$OUTPUT_DIR/"

# 创建启动脚本
echo "  创建启动脚本..."
cat > "$OUTPUT_DIR/start.sh" << 'STARTEOF'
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
source .env
mysql -u "${DB_USER:-root}" -p"${DB_PASSWORD}" -e "USE ${DB_DATABASE:-daijiao_admin}" 2>/dev/null || {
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
STARTEOF
chmod +x "$OUTPUT_DIR/start.sh"

# 创建健康检查脚本
echo "  创建健康检查脚本..."
cat > "$OUTPUT_DIR/healthcheck.sh" << 'HCEOF'
#!/bin/bash
echo "🔍 健康检查..."
RESPONSE=$(curl -s http://localhost:3000/api/health 2>/dev/null)
if echo "$RESPONSE" | grep -q '"status":"ok"'; then
    echo "✅ 服务运行正常"
    echo "   $RESPONSE"
    exit 0
else
    echo "❌ 服务异常或未启动"
    echo "   $RESPONSE"
    exit 1
fi
HCEOF
chmod +x "$OUTPUT_DIR/healthcheck.sh"

# 创建README
echo "  创建README..."
cat > "$OUTPUT_DIR/README.md" << 'READMEEOF'
# 传发金融·标准带教管理系统 v3.0.5

## 快速部署（4步）

```bash
# 1. 配置环境变量
cp .env.example .env && vim .env

# 2. 初始化数据库
mysql -u root -p < schema.sql
mysql -u root -p daijiao_admin -e "ALTER TABLE users ADD COLUMN IF NOT EXISTS pwd_changed BOOLEAN DEFAULT FALSE AFTER level"
mysql -u root -p daijiao_admin < seed-users.sql

# 3. 启动
./start.sh

# 4. 验证
./healthcheck.sh
```

## 访问地址

| 城市 | 地址 |
|------|------|
| 上海、南昌 | http://172.29.128.124:3000（内网） |
| 其他城市 | http://59.49.19.43:38443 |

## 默认账号

- 管理员: `chuanfa` / `123456`

## 常用命令

```bash
pm2 status          # 查看状态
pm2 logs            # 查看日志
pm2 restart all     # 重启服务
./backup-db.sh      # 手动备份
```

## 详细文档

- [运维交付文档](docs/运维交付文档.md) — 完整部署、运维、故障排查指南
- [审计报告](docs/全面审计报告_v3.0.2_20260701.md) — 系统安全和功能审计
- [修复回归报告](docs/修复回归报告_v3.0.2_20260702.md) — F12/candidate权限修复与92/92回归结果
- [MoA部署前Bug审计报告](docs/MoA部署前Bug审计报告_v3.0.2_20260702.md) — 工作流深度审计、同步一致性、真实浏览器最终验证
READMEEOF

# 创建tar.gz包
echo "📦 创建压缩包..."
cd /tmp
tar -czf "${PACKAGE_NAME}_${TIMESTAMP}.tar.gz" "${PACKAGE_NAME}_${TIMESTAMP}"
cp "/tmp/${PACKAGE_NAME}_${TIMESTAMP}.tar.gz" "$PROJECT_ROOT/dist/"

# 计算包大小
SIZE=$(du -h "/tmp/${PACKAGE_NAME}_${TIMESTAMP}.tar.gz" | cut -f1)

echo ""
echo "✅ 打包完成！"
echo "   版本: v${VERSION}"
echo "   文件: /tmp/${PACKAGE_NAME}_${TIMESTAMP}.tar.gz"
echo "   大小: ${SIZE}"
echo ""
echo "📋 包含文件:"
ls -la "$OUTPUT_DIR" | grep -v "^total"
echo ""
echo "⚠️  部署前务必阅读: docs/运维交付文档.md"
