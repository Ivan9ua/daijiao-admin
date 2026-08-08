/**
 * Isolated regression-test instance. Never expose this port through nginx.
 * Usage: sudo env DB_DATABASE=daijiao_admin_test pm2 start ecosystem.test.config.js
 */
module.exports = {
  apps: [
    {
      name: 'daijiao-admin-test',
      script: 'server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      env: {
        NODE_ENV: 'test',
        PORT: 3001,
        DB_DATABASE: 'daijiao_admin_test',
      },
      log_file: './logs/test-combined.log',
      out_file: './logs/test-out.log',
      error_file: './logs/test-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      kill_timeout: 5000,
      listen_timeout: 10000,
    },
  ],
};
