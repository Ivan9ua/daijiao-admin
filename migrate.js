/**
 * 数据库自动迁移模块
 * 从 server.js initDB() 提取，独立可测试
 */
'use strict';

async function runMigrations(pool) {
  // ── users 表迁移 ──
  try {
    const [userCols] = await pool.execute(
      "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'"
    );
    if (userCols.length === 0) throw new Error('users 表不存在，请先执行 schema.sql');
    const userColsSet = new Set(userCols.map((r) => r.COLUMN_NAME));
    if (!userColsSet.has('pwd_changed')) {
      await pool.execute(
        "ALTER TABLE users ADD COLUMN pwd_changed BOOLEAN DEFAULT FALSE COMMENT '是否已修改过密码' AFTER level"
      );
      console.log('  ✅ 已自动添加 users.pwd_changed 字段');
    }
  } catch (e) {
    console.error('  ❌ users 自动迁移失败，停止启动:', e.message);
    throw e;
  }

  // ── records 表迁移 ──
  try {
    const [recCols] = await pool.execute(
      "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'records'"
    );
    if (recCols.length === 0) throw new Error('records 表不存在，请先执行 schema.sql');
    const recColsSet = new Set(recCols.map((r) => r.COLUMN_NAME));
    const EXPECTED_COLS = {
      wf_step: 'VARCHAR(20) DEFAULT ""',
      wf_reject_step: 'VARCHAR(20) DEFAULT ""',
      reviewer: 'VARCHAR(50) DEFAULT ""',
      review_time: 'DATETIME DEFAULT NULL',
      review_comment: 'TEXT DEFAULT NULL',
      review_logs: 'JSON DEFAULT NULL',
      submit_time: 'DATETIME DEFAULT CURRENT_TIMESTAMP',
      score: 'DECIMAL(5,1) DEFAULT NULL',
      grade: 'VARCHAR(20) DEFAULT NULL',
      mentor_name: 'VARCHAR(50) DEFAULT NULL',
      form_date: 'DATE DEFAULT NULL',
    };
    // P0修复：trainee_id 列宽不足
    if (recColsSet.has('trainee_id')) {
      await pool.execute("ALTER TABLE records MODIFY COLUMN trainee_id VARCHAR(64) NOT NULL DEFAULT ''");
    }
    // 与 DOCID_REGEX/导入接口的上限保持一致，避免旧库截断合法 ID。
    if (recColsSet.has('id')) {
      await pool.execute('ALTER TABLE records MODIFY COLUMN id VARCHAR(128) NOT NULL');
    }
    if (recColsSet.has('session_id')) {
      await pool.execute("ALTER TABLE records MODIFY COLUMN session_id VARCHAR(128) NOT NULL DEFAULT ''");
    }
    let migratedCount = 0;
    for (const [colName, colDef] of Object.entries(EXPECTED_COLS)) {
      if (!recColsSet.has(colName)) {
        await pool.execute(`ALTER TABLE records ADD COLUMN \`${colName}\` ${colDef}`);
        migratedCount++;
      }
    }
    if (migratedCount > 0) {
      console.log(`  ✅ 已自动添加 records 表 ${migratedCount} 个缺失字段`);
      const INDEXES_TO_ADD = {
        idx_wf_step: 'wf_step',
        idx_reviewer: 'reviewer',
        idx_submit_time: 'submit_time',
        idx_score: 'score',
        idx_mentor_name: 'mentor_name',
        idx_form_date: 'form_date',
      };
      for (const [idxName, idxCol] of Object.entries(INDEXES_TO_ADD)) {
        try {
          await pool.execute(`ALTER TABLE records ADD INDEX ${idxName} (${idxCol})`);
        } catch { /* noop */ }
      }
    }
  } catch (e) {
    console.error('  ❌ records 自动迁移失败，停止启动:', e.message);
    throw e;
  }

  // sessions.id 与前端/导入接口共用文档 ID 规则。
  try {
    await pool.execute('ALTER TABLE sessions MODIFY COLUMN id VARCHAR(128) NOT NULL');
  } catch (e) {
    console.error('  ❌ sessions ID 列迁移失败，停止启动:', e.message);
    throw e;
  }

  // ── audit_log 复合索引 ──
  try {
    await pool.execute("ALTER TABLE audit_log MODIFY COLUMN target_id VARCHAR(128) DEFAULT ''");
    await pool.execute('ALTER TABLE audit_log ADD INDEX idx_user_time (user_name, created_at)');
    console.log('  ✅ 已添加 audit_log 复合索引 idx_user_time');
  } catch (e) {
    if (!e.message.includes('Duplicate')) console.warn('  ⚠️ audit_log 索引迁移失败:', e.message);
  }
}

module.exports = { runMigrations };
