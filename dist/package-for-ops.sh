#!/bin/bash
# 运维版本打包脚本
# 用法: ./package-for-ops.sh

set -e

VERSION="3.0.0"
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
cp ecosystem.config.js "$OUTPUT_DIR/" 2>/dev/null || true
cp init-admin.js "$OUTPUT_DIR/" 2>/dev/null || true

# 复制schema和用户数据
echo "  复制数据库schema..."
cp schema.sql "$OUTPUT_DIR/" 2>/dev/null || true
cp seed-users.sql "$OUTPUT_DIR/" 2>/dev/null || true
cp fix-double-hash.js "$OUTPUT_DIR/" 2>/dev/null || true
cp manage.sh "$OUTPUT_DIR/" 2>/dev/null || true
cp backup-db.sh "$OUTPUT_DIR/" 2>/dev/null || true
cp restore-db.sh "$OUTPUT_DIR/" 2>/dev/null || true
chmod +x "$OUTPUT_DIR/backup-db.sh" 2>/dev/null || true
chmod +x "$OUTPUT_DIR/restore-db.sh" 2>/dev/null || true
chmod +x "$OUTPUT_DIR/manage.sh" 2>/dev/null || true

# 复制API测试脚本
echo "  复制API测试脚本..."
mkdir -p "$OUTPUT_DIR/dev"
cp dev/api-test-v2.py "$OUTPUT_DIR/dev/"
cp dev/full-e2e-test-v6.py "$OUTPUT_DIR/dev/" 2>/dev/null || true

# 复制文档
echo "  复制文档..."
mkdir -p "$OUTPUT_DIR/docs"
cp dist/运维交付文档.md "$OUTPUT_DIR/docs/"
cp dist/交付文档.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/Bug修复报告_v3.0.0_20260630.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/全面审计报告_v3.0.0_20260630.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/运维部署文档.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/更新日志_v3.0.0_20260701.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/系统优化完成报告_v3.0.0_20260701.md "$OUTPUT_DIR/docs/" 2>/dev/null || true
cp dist/优化任务完成审计报告_v3.0.0_20260701.md "$OUTPUT_DIR/docs/" 2>/dev/null || true

# 复制环境变量模板
echo "  复制.env模板..."
cp .env.example "$OUTPUT_DIR/" 2>/dev/null || true

# 创建启动脚本
echo "  创建启动脚本..."
cat > "$OUTPUT_DIR/start.sh" << 'STARTEOF'
#!/bin/bash
# 启动脚本

if [ ! -f .env ]; then
    echo "❌ .env 文件不存在，请先配置"
    echo "   cp .env.example .env"
    echo "   vim .env"
    exit 1
fi

echo "📦 安装依赖..."
npm install --production

echo "🚀 启动服务..."
if command -v pm2 &> /dev/null; then
    npx pm2 start ecosystem.config.js
    npx pm2 status
else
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
else
    echo "❌ 服务异常"
    echo "   $RESPONSE"
    exit 1
fi
HCEOF
chmod +x "$OUTPUT_DIR/healthcheck.sh"

# 创建README
echo "  创建README..."
cat > "$OUTPUT_DIR/README.md" << 'READMEEOF'
# 传发金融·标准带教管理系统 v3.0.0

## 快速开始

1. 配置环境变量
   ```bash
   cp .env.example .env
   vim .env
   ```

2. 初始化数据库
   ```bash
   # 创建表结构
   mysql -u root -p < schema.sql
   # 导入317个用户数据（必须！）
   mysql -u root -p daijiao_admin < seed-users.sql
   ```

3. 启动服务
   ```bash
   ./start.sh
   ```

4. 验证部署
   ```bash
   ./healthcheck.sh
   ```

## 访问地址

- 本地: http://localhost:3000
- 局域网: http://your-server-ip:3000

## 默认账号

- 管理员: chuanfa / 123456

## 数据库备份

```bash
# 手动备份
./manage.sh backup

# 配置每日自动备份（凌晨2点，保留30天）
./manage.sh setup-cron

# 恢复数据库
./manage.sh restore backups/daijiao_admin_20260701_020000.sql.gz
```

## 部署后验证

```bash
# API层测试（96项，无需浏览器）
cd dev ## 详细文档## 详细文档 python3 api-test-v2.py
```

## 详细文档

- [运维交付文档](docs/运维交付文档.md)
READMEEOF

# 创建tar.gz包
echo "📦 创建压缩包..."
cd /tmp
tar -czf "${PACKAGE_NAME}_${TIMESTAMP}.tar.gz" "${PACKAGE_NAME}_${TIMESTAMP}"

echo ""
echo "✅ 打包完成！"
echo "   输出目录: $OUTPUT_DIR"
echo "   压缩包: /tmp/${PACKAGE_NAME}_${TIMESTAMP}.tar.gz"
echo ""
echo "📋 包含文件:"
ls -la "$OUTPUT_DIR"
