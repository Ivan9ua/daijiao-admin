#!/bin/bash
# ─────────────────────────────────────────────
# 带教管理系统 — 打包部署包
# 用法: ./package.sh [version]
# 输出: dist/daijiao-admin-v{version}.tar.gz
# ─────────────────────────────────────────────

set -e
VERSION="${1:-2.0.0}"
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
DIST_DIR="$APP_DIR/dist"
PKG_NAME="daijiao-admin-v${VERSION}"

cd "$APP_DIR"

echo "📦 打包 $PKG_NAME ..."

# 清理
rm -rf "$DIST_DIR/$PKG_NAME"
mkdir -p "$DIST_DIR/$PKG_NAME"

# 复制必要文件
echo "  [1/4] 复制文件..."
cp index.html "$DIST_DIR/$PKG_NAME/"
cp server.js "$DIST_DIR/$PKG_NAME/"
cp schema.sql "$DIST_DIR/$PKG_NAME/"
cp migrate.js "$DIST_DIR/$PKG_NAME/"
cp init-admin.js "$DIST_DIR/$PKG_NAME/"
cp manage.sh "$DIST_DIR/$PKG_NAME/"
cp ecosystem.config.js "$DIST_DIR/$PKG_NAME/"
cp package.json "$DIST_DIR/$PKG_NAME/"
cp package-lock.json "$DIST_DIR/$PKG_NAME/" 2>/dev/null || true
cp .env.example "$DIST_DIR/$PKG_NAME/"
cp -r docs/ "$DIST_DIR/$PKG_NAME/docs/" 2>/dev/null || true
cp -r dev/ "$DIST_DIR/$PKG_NAME/dev/" 2>/dev/null || true

# 创建必要目录
mkdir -p "$DIST_DIR/$PKG_NAME/logs"

# 创建 .gitignore
cat > "$DIST_DIR/$PKG_NAME/.gitignore" << 'EOF'
node_modules/
.env
logs/
*.log
.DS_Store
EOF

# 创建 README
cat > "$DIST_DIR/$PKG_NAME/README.md" << EOF
# 传发金融·标准带教管理系统 v${VERSION}

## 快速部署

\`\`\`bash
# 1. 安装 Node.js >= 18 和 MySQL/MariaDB
# 2. 复制环境配置
cp .env.example .env
# 编辑 .env 填写数据库密码等

# 3. 一键部署
chmod +x manage.sh
./manage.sh deploy
\`\`\`

## 管理命令

\`\`\`bash
./manage.sh start    # 启动
./manage.sh stop     # 停止
./manage.sh restart  # 重启
./manage.sh status   # 状态
./manage.sh logs     # 日志
./manage.sh deploy   # 一键部署
\`\`\`

## 访问

http://<服务器IP>:3000

默认管理员: admin / 123456 (首次登录后请修改)
EOF

# 打包
echo "  [2/4] 安装依赖..."
cd "$DIST_DIR/$PKG_NAME"
npm ci --production 2>/dev/null || npm install --production

echo "  [3/4] 压缩..."
cd "$DIST_DIR"
tar -czf "${PKG_NAME}.tar.gz" "$PKG_NAME/"

echo "  [4/4] 清理临时目录..."
rm -rf "$DIST_DIR/$PKG_NAME"

SIZE=$(du -h "$DIST_DIR/${PKG_NAME}.tar.gz" | cut -f1)
echo ""
echo "✅ 部署包已生成: dist/${PKG_NAME}.tar.gz ($SIZE)"
echo ""
echo "部署步骤:"
echo "  1. 传输到服务器: scp dist/${PKG_NAME}.tar.gz user@server:/opt/"
echo "  2. 解压: tar -xzf ${PKG_NAME}.tar.gz"
echo "  3. 配置: cd ${PKG_NAME} && cp .env.example .env && vi .env"
echo "  4. 部署: ./manage.sh deploy"
