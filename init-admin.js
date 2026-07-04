#!/usr/bin/env node
/**
 * 初始化管理员密码
 * 用法: node init-admin.js [password]
 * 默认密码: 123456
 */

const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
require('dotenv').config();

const SALT_ROUNDS = 10;

async function main() {
  const password = process.argv[2] || '123456';
  const hash = await bcrypt.hash(password, SALT_ROUNDS);

  console.log(`管理员账号已设置（密码已加密，不回显明文）`);
  console.log(`bcrypt hash: ${hash}`);

  // 更新 schema.sql 中的占位符
  const fs = require('fs');
  const schemaPath = require('path').join(__dirname, 'schema.sql');
  if (fs.existsSync(schemaPath)) {
    let schema = fs.readFileSync(schemaPath, 'utf-8');
    schema = schema.replace(/\$2b\$10\$placeholder_hash_to_be_replaced/, hash);
    fs.writeFileSync(schemaPath, schema);
    console.log('✅ schema.sql 已更新');
  }

  // 如果有 MySQL 连接，直接更新数据库
  if (process.env.DB_HOST) {
    try {
      const pool = mysql.createPool({
        host: process.env.DB_HOST,
        port: parseInt(process.env.DB_PORT) || 3306,
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_DATABASE || 'daijiao_admin',
      });
      await pool.execute('UPDATE users SET password=? WHERE username="admin"', [hash]);
      console.log('✅ 数据库 admin 密码已更新');
      await pool.end();
    } catch (e) {
      console.log('⚠️ 数据库未连接，仅更新了 schema.sql');
    }
  }
}

main();
