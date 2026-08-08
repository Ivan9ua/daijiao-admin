/**
 * PM2 生态系统配置 — 带教管理系统 v3.3.4
 * 用法: pm2 start ecosystem.config.js
 * 开机自启: pm2 startup && pm2 save
 */
module.exports = {
  apps: [{
    name: 'daijiao-admin',
    script: 'server.js',
    instances: 1,           // 单实例（共享内存 DB 状态）
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',    // 500+用户需要更大内存

    // 生产环境变量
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
    // 日志轮转：需安装 pm2-logrotate 模块
    // 安装方法: npm install -g pm2@latest && pm2 install pm2-logrotate
    // pm2 set pm2-logrotate:max_size 10M
    // pm2 set pm2-logrotate:retain 7
    // pm2 set pm2-logrotate:enabled true

    // 优雅关闭
    kill_timeout: 5000,
    listen_timeout: 10000,

    // 重启策略：指数退避
    min_uptime: '10s',
    max_restarts: 20,           // 最大重启次数（从10提高到20）
    restart_delay: 5000,        // 初始重启延迟5秒
    exp_backoff_restart_delay: 100,  // 指数退避：100ms → 200ms → 400ms → ...

    // 健康检查（PM2+ 模块）
    // 注: PM2+ 需要额外安装，此处使用自定义健康检查脚本
  }],
};
