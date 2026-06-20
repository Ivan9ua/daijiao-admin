#!/bin/bash
# 运维版本打包脚本
# 用法: ./package-for-ops.sh

set -e

VERSION="2.0.0"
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
cp ecosystem.config.js "$OUTPUT_DIR/" 2>/dev/null || echo "  ⚠️ ecosystem.config.js 不存在，跳过"

# 复制schema
echo "  复制数据库schema..."
cp schema.sql "$OUTPUT_DIR/" 2>/dev/null || echo "  ⚠️ schema.sql 不存在，跳过"

# 复制文档
echo "  复制文档..."
mkdir -p "$OUTPUT_DIR/docs"
cp docs/运维部署文档.md "$OUTPUT_DIR/docs/"
cp docs/交付文档.md "$OUTPUT_DIR/docs/"

# 创建.env模板
echo "  创建.env模板..."
cat > "$OUTPUT_DIR/.env.example" << 'EOF'
# 数据库配置
DB_HOST=localhost
DB_PORT=3306
DB_USER=your_db_user
DB_PASSWORD=your_d...n
# JWT配置
JWT_SECRET=your_j...n

# CORS配置（生产环境填服务器IP）
CORS_ORIGINS=http://localhost:3000,http://your-server-ip

# 环境
NODE_ENV=production
EOF

# 创建启动脚本
echo "  创建启动脚本..."
cat > "$OUTPUT_DIR/start.sh" << 'EOF'
#!/bin/bash
# 启动脚本

# 检查.env
if [ ! -f .env ]; then
    echo "❌ .env 文件不存在，请先配置"
    echo "   cp .env.example .env"
    echo "   vim .env"
    exit 1
fi

# 安装依赖
echo "📦 安装依赖..."
npm install --production

# 检查数据库
echo "🗄️ 检查数据库..."
if command -v mysql &> /dev/null; then
    echo "  MySQL客户端已安装"
else
    echo "  ⚠️ 未找到MySQL客户端，请确保数据库已配置"
fi

# 启动服务
echo "🚀 启动服务..."
if command -v pm2 &> /dev/null; then
    npx pm2 start ecosystem.config.js
    npx pm2 status
else
    echo "  使用node直接启动..."
    NODE_ENV=production node server.js
fi
EOF
chmod +x "$OUTPUT_DIR/start.sh"

# 创建健康检查脚本
echo "  创建健康检查脚本..."
cat > "$OUTPUT_DIR/healthcheck.sh" << 'EOF'
#!/bin/bash
# 健康检查脚本

echo "🔍 健康检查..."

# 检查服务状态
RESPONSE=$(curl -s http://localhost:3000/api/health 2>/dev/null)
if echo "$RESPONSE" | grep -q '"status":"ok"'; then
    echo "✅ 服务运行正常"
    echo "   $RESPONSE"
else
    echo "❌ 服务异常"
    echo "   $RESPONSE"
    exit 1
fi
EOF
chmod +x "$OUTPUT_DIR/healthcheck.sh"

# 创建README
echo "  创建README..."
cat > "$OUTPUT_DIR/README.md" << 'EOF'
# 传发金融·标准带教管理系统

## 快速开始

1. 配置环境变量
   ```bash
   cp .env.example .env
   vim .env
   ```

2. 初始化数据库
   ```bash
   mysql -u root -p < schema.sql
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

- 管理员: admin / admin123
- 徒弟: fanghangyu / 123456
- 师傅: lijianguo / 123456

## 详细文档

- [运维部署文档](docs/运维部署文档.md)
- [交付文档](docs/交付文档.md)
EOF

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
