#!/bin/bash
set -euo pipefail  # BUG-33修复
echo "🔍 健康检查..."
RESPONSE=$(curl -s "http://localhost:${PORT:-3000}/api/health" 2>/dev/null)
if echo "$RESPONSE" | grep -q '"status":"ok"'; then
    echo "✅ 服务运行正常"
    echo "   $RESPONSE"
    exit 0
else
    echo "❌ 服务异常或未启动"
    echo "   $RESPONSE"
    exit 1
fi
