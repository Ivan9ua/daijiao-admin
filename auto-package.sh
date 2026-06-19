#!/bin/bash
# ─────────────────────────────────────────────
# 自动打包脚本 — 监控文件变更，自动更新部署包
# 用法: ./auto-package.sh [间隔秒数, 默认30]
# ─────────────────────────────────────────────

set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
INTERVAL="${1:-30}"
HASH_FILE="$APP_DIR/.last-package-hash"

cd "$APP_DIR"

# 监控的文件列表
WATCH_FILES="index.html server.js schema.sql package.json manage.sh ecosystem.config.js .env.example Dockerfile docker-compose.yml migrate.js init-admin.js api-adapter.js"

get_hash() {
  md5 -q $WATCH_FILES 2>/dev/null | md5 -q
}

echo "🔄 自动打包已启动 (间隔: ${INTERVAL}秒)"
echo "   监控: $WATCH_FILES"
echo "   按 Ctrl+C 停止"
echo ""

LAST_HASH=""
if [ -f "$HASH_FILE" ]; then
  LAST_HASH=$(cat "$HASH_FILE")
fi

while true; do
  CURRENT_HASH=$(get_hash)
  
  if [ "$CURRENT_HASH" != "$LAST_HASH" ]; then
    echo "────────────────────────────────────"
    echo "[$(date '+%H:%M:%S')] 📝 检测到文件变更"
    
    # 语法检查
    echo "  [1/3] 语法检查..."
    if ! node -e "
      const fs=require('fs');
      const h=fs.readFileSync('index.html','utf-8');
      const s=h.match(/<script[^>]*>[\\s\\S]*?<\\/script>/g);
      let c='';for(const b of s){const i=b.replace(/^<script[^>]*>/,'').replace(/<\\/script>\$/,'');if(i.length>c.length)c=i;}
      new Function(c);
    " 2>/dev/null; then
      echo "  ❌ JS 语法错误，跳过打包"
      sleep "$INTERVAL"
      continue
    fi
    node -c server.js 2>/dev/null || { echo "  ❌ server.js 语法错误"; sleep "$INTERVAL"; continue; }
    echo "  ✅ 语法通过"
    
    # 运行测试
    echo "  [2/3] 运行测试..."
    TEST_RESULT=$(node dev/workflow-test.js 2>&1 | grep "通过率" || echo "测试异常")
    if echo "$TEST_RESULT" | grep -q "100.0%"; then
      echo "  ✅ 测试通过"
    else
      echo "  ⚠️  $TEST_RESULT"
    fi
    
    # 打包
    echo "  [3/3] 打包..."
    VERSION=$(node -e "console.log(require('./package.json').version)" 2>/dev/null || echo "2.0.0")
    rm -f dist/*.tar.gz
    bash package.sh "$VERSION" 2>&1 | tail -1
    
    echo "$CURRENT_HASH" > "$HASH_FILE"
    LAST_HASH="$CURRENT_HASH"
    echo ""
    echo "  ✅ 部署包已更新: dist/daijiao-admin-v${VERSION}.tar.gz"
    echo ""
  fi
  
  sleep "$INTERVAL"
done
