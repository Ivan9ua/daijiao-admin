/**
 * 修复双重哈希账号脚本
 * 运行: node fix-double-hash.js
 * 
 * 问题：通过管理界面新建的账号，密码被前端SHA-256 + 后端bcrypt双重哈希
 * 修复：将这些账号的密码重置为默认密码 123456（bcrypt哈希）
 */
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');

const SALT_ROUNDS = 10;
const DEFAULT_PWD = '123456';

async function fixDoubleHash() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'root123',
    database: process.env.DB_DATABASE || 'daijiao_admin',
  });

  try {
    // 查找所有密码以$2b$开头的用户（bcrypt哈希）
    const [rows] = await conn.execute(
      "SELECT id, username, name, role, password FROM users WHERE password LIKE '$2b$%'"
    );
    
    console.log(`找到 ${rows.length} 个bcrypt哈希账号`);
    
    // 对于每个账号，检查是否是双重哈希
    // 双重哈希的特征：bcrypt hash of "sha256:xxxx" 而不是 bcrypt hash of "plaintext"
    // 我们无法直接检测，所以提供选项：
    // 1. 重置所有非seed账号的密码
    // 2. 只重置特定账号
    
    // 简单策略：seed-users.sql中的账号ID格式为 m100, t100 等
    // 通过管理界面创建的账号ID格式为 u_开头
    const needFix = rows.filter(r => r.id.startsWith('u_') || r.id.startsWith('u'));
    const seedUsers = rows.filter(r => !r.id.startsWith('u_') && !r.id.startsWith('u'));
    
    console.log(`  - Seed账号（不需修复）: ${seedUsers.length} 个`);
    console.log(`  - 管理界面创建的账号（需修复）: ${needFix.length} 个`);
    
    if (needFix.length === 0) {
      console.log('\n✅ 无需修复的账号');
      return;
    }
    
    // 重置这些账号的密码
    const newHash = await bcrypt.hash(DEFAULT_PWD, SALT_ROUNDS);
    for (const user of needFix) {
      await conn.execute('UPDATE users SET password=? WHERE id=?', [newHash, user.id]);
      console.log(`  ✅ 已重置: ${user.username} (${user.name}) → 密码: ${DEFAULT_PWD}`);
    }
    
    console.log(`\n✅ 共重置 ${needFix.length} 个账号密码为 ${DEFAULT_PWD}`);
    console.log('   请通知相关用户登录后修改密码');
    
  } finally {
    await conn.end();
  }
}

fixDoubleHash().catch(e => {
  console.error('❌ 修复失败:', e.message);
  process.exit(1);
});
