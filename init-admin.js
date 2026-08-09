/**
 * 初始化或重置管理员密码；管理员不存在时负责创建首个 admin 账号。
 * 仅接受明文参数，由本脚本统一使用 bcrypt 加密；禁止使用默认密码。
 */
'use strict';

require('dotenv').config();
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');

const SALT_ROUNDS = 10;
const args = process.argv.slice(2);
const onlyIfNeeded = args.includes('--if-needed');
const passwordArg = args.find((arg) => arg !== '--if-needed');

async function main() {
  const password = passwordArg || process.env.ADMIN_PASSWORD || '';
  if (typeof password !== 'string' || password.length < 12 || password === '123456') {
    throw new Error('ADMIN_PASSWORD 必须设置且至少 12 位，不能使用默认密码');
  }

  const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || 'daijiao_admin',
    charset: 'utf8mb4',
  });

  try {
    // 兼容未执行过新迁移的旧库；新库由 schema.sql 直接创建该字段。
    try {
      await pool.execute('SELECT pwd_changed FROM users LIMIT 1');
    } catch (error) {
      if (error.code !== 'ER_BAD_FIELD_ERROR') throw error;
      await pool.execute(
        "ALTER TABLE users ADD COLUMN pwd_changed BOOLEAN DEFAULT FALSE COMMENT '是否已修改过密码' AFTER level"
      );
    }
    if (onlyIfNeeded) {
      const [rows] = await pool.execute("SELECT pwd_changed FROM users WHERE username='admin' LIMIT 1");
      if (rows.length && rows[0].pwd_changed) {
        console.log('ℹ️ admin 已完成初始化，保留现有密码');
        return;
      }
    }
    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    await pool.execute(
      "INSERT INTO users (id, username, password, name, role, status, pwd_changed) VALUES ('admin1', 'admin', ?, '系统管理员', 'admin', 'active', TRUE) ON DUPLICATE KEY UPDATE password=VALUES(password), pwd_changed=TRUE, status='active'",
      [hash]
    );
    console.log('✅ admin 密码已初始化，首次登录限制已解除');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('❌ admin 初始化失败:', error.message);
  process.exitCode = 1;
});
