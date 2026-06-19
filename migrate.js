#!/usr/bin/env node
/**
 * 数据迁移脚本: localStorage JSON → MySQL
 * 用法: node migrate.js [json_file]
 *
 * 如果不指定 json_file，从浏览器导出的 localStorage 数据读取
 * 导出方式: 浏览器控制台 → JSON.stringify(localStorage.getItem('zf_data'))
 */

const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
require('dotenv').config();

const SALT_ROUNDS = 10;

async function main() {
  const jsonFile = process.argv[2] || './data.json';

  let data;
  try {
    data = JSON.parse(require('fs').readFileSync(jsonFile, 'utf-8'));
    console.log(`📁 读取数据: ${jsonFile}`);
  } catch (e) {
    console.error(`❌ 无法读取 ${jsonFile}:`, e.message);
    console.log('\n用法: node migrate.js [json_file]');
    console.log('导出 localStorage: 在浏览器控制台运行:');
    console.log('  copy(JSON.stringify(JSON.parse(localStorage.getItem("zf_data")), null, 2))');
    process.exit(1);
  }

  const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || 'daijiao_admin',
    charset: 'utf8mb4',
  });

  const conn = await pool.getConnection();
  console.log('✅ MySQL 已连接');

  try {
    // ── 迁移用户 ──
    if (Array.isArray(data.users)) {
      console.log(`\n👥 迁移用户: ${data.users.length} 条`);
      for (const u of data.users) {
        // 密码处理: 如果是明文或 SHA-256，重新用 bcrypt 哈希
        let hash;
        if (u.password && u.password.startsWith('$2b$')) {
          hash = u.password; // 已经是 bcrypt
        } else {
          hash = await bcrypt.hash(u.password || '123456', SALT_ROUNDS);
        }
        await conn.execute(
          'INSERT INTO users (id,username,password,name,role,team,status,center,dept1,dept2,position,level,master_id,manager_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE password=VALUES(password),name=VALUES(name),role=VALUES(role),team=VALUES(team),status=VALUES(status),center=VALUES(center),dept1=VALUES(dept1),dept2=VALUES(dept2),position=VALUES(position),level=VALUES(level)',
          [u.id, u.username, hash, u.name, u.role, u.team||'', u.status||'active',
           u.center||'', u.dept1||'', u.dept2||'', u.position||'', u.level||'',
           u.masterId||'', u.managerId||'']
        );
        process.stdout.write('.');
      }
      console.log(` ✅ ${data.users.length} 用户已迁移`);
    }

    // ── 迁移学员 ──
    if (Array.isArray(data.trainees)) {
      console.log(`\n🎓 迁移学员: ${data.trainees.length} 条`);
      for (const t of data.trainees) {
        await conn.execute(
          'INSERT INTO trainees (id,name,team,mentor,supervisor,join_date,score,status,week,center,dept1,dept2,position,level,f01_signed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),score=VALUES(score),status=VALUES(status),week=VALUES(week)',
          [t.id, t.name, t.team||'', t.mentor||'', t.supervisor||'',
           t.joinDate||null, t.score||0, t.status||'在训', t.week||1,
           t.center||'', t.dept1||'', t.dept2||'', t.position||'', t.level||'',
           t.f01Signed||false]
        );
        process.stdout.write('.');
      }
      console.log(` ✅ ${data.trainees.length} 学员已迁移`);
    }

    // ── 迁移记录 ──
    if (Array.isArray(data.records)) {
      console.log(`\n📝 迁移记录: ${data.records.length} 条`);
      for (const r of data.records) {
        await conn.execute(
          'INSERT INTO records (id,code,name,trainee_id,trainee_name,submitter_name,submitter_center,submitter_dept1,submitter_dept2,submitter_position,submitter_level,session_id,status,data,wf_step,wf_reject_step,reviewer,review_time,review_comment,review_logs,submit_time) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),data=VALUES(data),wf_step=VALUES(wf_step),reviewer=VALUES(reviewer),review_logs=VALUES(review_logs)',
          [r.id, r.code, r.name||'', r.traineeId||'', r.traineeName||'', r.submitterName||'',
           r.submitterCenter||'', r.submitterDept1||'', r.submitterDept2||'', r.submitterPosition||'', r.submitterLevel||'',
           r.sessionId||'', r.status||'待审核', JSON.stringify(r.data||{}),
           r.wfStep||'', r.wfRejectStep||'', r.reviewer||'', r.reviewTime||null, r.reviewComment||'',
           JSON.stringify(r.reviewLogs||[]), r.submitTime||new Date().toISOString()]
        );
        process.stdout.write('.');
      }
      console.log(` ✅ ${data.records.length} 记录已迁移`);
    }

    // ── 迁移会话 ──
    if (Array.isArray(data.sessions)) {
      console.log(`\n📋 迁移会话: ${data.sessions.length} 条`);
      for (const s of data.sessions) {
        await conn.execute(
          'INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),unlocked=VALUES(unlocked),cycle_counts=VALUES(cycle_counts)',
          [s.id, s.traineeName, s.masterName||'', s.startDate||null, s.status||'active',
           JSON.stringify(s.unlocked||[]), JSON.stringify(s.cycleCounts||{})]
        );
        process.stdout.write('.');
      }
      console.log(` ✅ ${data.sessions.length} 会话已迁移`);
    }

    console.log('\n✅ 数据迁移完成！');
  } catch (e) {
    console.error('\n❌ 迁移失败:', e.message);
  } finally {
    conn.release();
    await pool.end();
  }
}

main();
