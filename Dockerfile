FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --production 2>/dev/null || npm install --production
COPY . .
RUN mkdir -p logs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- "http://localhost:${PORT:-3000}/api/health" || exit 1
# 首次启动时创建管理员；后续重启不会覆盖已修改的管理员密码。
CMD ["sh", "-c", "node init-admin.js --if-needed && exec node server.js"]
