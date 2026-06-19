/**
 * PM2 生态系统配置 — 带教管理系统
 * 用法: pm2 start ecosystem.config.js
 */
module.exports = {
  apps: [{
    name: 'daijiao-admin',
    script: 'server.js',
    instances: 1,           // 单实例（共享内存 DB 状态）
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    max_memory_restart: '512M',
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
    },
    env_development: {
      NODE_ENV: 'development',
      PORT: 3000,
    },
    // 日志
    log_file: './logs/combined.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    merge_logs: true,
    // 优雅关闭
    kill_timeout: 5000,
    listen_timeout: 10000,
    // 重启策略
    min_uptime: '10s',
    max_restarts: 10,
    restart_delay: 5000,
  }],
};
