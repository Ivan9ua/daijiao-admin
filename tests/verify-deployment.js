const http = require('http');
const crypto = require('crypto');

const BASE = 'http://localhost:3000';
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || '';
if (!ADMIN_PASSWORD) throw new Error('请设置 TEST_ADMIN_PASSWORD 或 ADMIN_PASSWORD 后运行部署验证');
const FIRST_LOGIN_PASSWORD = process.env.TEST_FIRST_LOGIN_PASSWORD || crypto.randomBytes(18).toString('base64url');
const FINAL_PASSWORD = process.env.TEST_FINAL_PASSWORD || crypto.randomBytes(18).toString('base64url');
const TEST_USER = {
  id: 'u_test_' + Date.now(),
  username: 'testuser_' + Date.now(),
  name: '测试用户',
  role: 'trainee',
  password: crypto.randomBytes(18).toString('base64url'),
  center: '太原中心',
  dept1: '太原',
  dept2: '资产保全管理'
};

function request(method, path, data, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const body = data ? JSON.stringify(data) : null;
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { 'Content-Type': 'application/json' }
    };
    if (token) options.headers['Authorization'] = 'Bearer ' + token;
    if (body) options.headers['Content-Length'] = Buffer.byteLength(body);

    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function runTest() {
  console.log('=== 新用户部署环境操作验证 ===\n');
  let passed = 0, failed = 0;

  // 1. 管理员登录
  console.log('1. 管理员登录...');
  const adminLogin = await request('POST', '/api/auth/login', {
    username: 'admin',
    password: ADMIN_PASSWORD
  });
  const ok1 = adminLogin.status === 200 && adminLogin.data.success;
  console.log(`   状态: ${adminLogin.status} ${ok1 ? '✅' : '❌'}`);
  if (ok1) passed++; else failed++;
  const adminToken = adminLogin.data.token;

  // 2. 创建新用户
  console.log('\n2. 创建新用户...');
  const createUser = await request('POST', '/api/users', TEST_USER, adminToken);
  const ok2 = createUser.status === 200 && createUser.data.success;
  console.log(`   状态: ${createUser.status} ${ok2 ? '✅' : '❌ 失败: ' + createUser.data.error}`);
  if (ok2) passed++; else failed++;

  // 3. 新用户登录
  console.log('\n3. 新用户登录...');
  const userLogin = await request('POST', '/api/auth/login', {
    username: TEST_USER.username,
    password: TEST_USER.password
  });
  const ok3 = userLogin.status === 200 && userLogin.data.success;
  console.log(`   状态: ${userLogin.status} ${ok3 ? '✅' : '❌ 失败: ' + userLogin.data.error}`);
  if (ok3) passed++; else failed++;
  const userToken = userLogin.data.token;

  // 新账号首次登录必须完成改密，之后才开放业务 API。
  console.log('\n4. 首次登录修改密码...');
  const firstPassword = await request('PUT', '/api/users/' + TEST_USER.id + '/password', {
    newPassword: FIRST_LOGIN_PASSWORD
  }, userToken);
  const okFirstPassword = firstPassword.status === 200 && firstPassword.data.success;
  console.log('   状态: ' + firstPassword.status + (okFirstPassword ? ' ✅' : ' ❌ 失败: ' + firstPassword.data.error));
  if (okFirstPassword) passed++; else failed++;

  // 5. 验证JWT (返回user对象表示成功)
  console.log('\n5. 验证JWT Token...');
  const verify = await request('GET', '/api/auth/verify', null, userToken);
  const ok4 = verify.status === 200 && verify.data.user;
  console.log(`   状态: ${verify.status} ${ok4 ? '✅' : '❌'}`);
  if (ok4) passed++; else failed++;

  // 6. 创建表单记录
  console.log('\n6. 创建F01表单记录...');
  const createRecord = await request('POST', '/api/records', {
    id: 'r_test_' + Date.now(),
    code: 'F01',
    name: '带教协议书',
    trainee_name: TEST_USER.name,
    submitter_name: TEST_USER.name,
    data: { trainee: TEST_USER.name, master: '李师傅', startDate: '2026-07-09' }
  }, userToken);
  const ok5 = createRecord.status === 200 && createRecord.data.success;
  console.log(`   状态: ${createRecord.status} ${ok5 ? '✅' : '❌ 失败: ' + createRecord.data.error}`);
  if (ok5) passed++; else failed++;

  // 7. 获取记录列表
  console.log('\n7. 获取记录列表...');
  const records = await request('GET', '/api/records', null, userToken);
  const ok6 = records.status === 200 && Array.isArray(records.data);
  console.log(`   状态: ${records.status} ${ok6 ? '✅' : '❌'}`);
  if (ok6) passed++; else failed++;

  // 8. 修改密码
  console.log('\n8. 修改密码...');
  const changePwd = await request('PUT', `/api/users/${TEST_USER.id}/password`, {
    oldPassword: FIRST_LOGIN_PASSWORD,
    newPassword: FINAL_PASSWORD
  }, userToken);
  const ok7 = changePwd.status === 200 && changePwd.data.success;
  console.log(`   状态: ${changePwd.status} ${ok7 ? '✅' : '❌ 失败: ' + changePwd.data.error}`);
  if (ok7) passed++; else failed++;

  // 9. 用新密码登录
  console.log('\n9. 用新密码登录...');
  const newPwdLogin = await request('POST', '/api/auth/login', {
    username: TEST_USER.username,
    password: FINAL_PASSWORD
  });
  const ok8 = newPwdLogin.status === 200 && newPwdLogin.data.success;
  console.log(`   状态: ${newPwdLogin.status} ${ok8 ? '✅' : '❌ 失败: ' + newPwdLogin.data.error}`);
  if (ok8) passed++; else failed++;

  // 9. 检查HSTS头
  console.log('\n9. 检查HSTS头...');
  const hstsCheck = await new Promise((resolve) => {
    http.get(BASE + '/api/health', res => {
      resolve({
        hsts: res.headers['strict-transport-security'] || '无',
        upgrade: res.headers['content-security-policy']?.includes('upgrade-insecure') || false
      });
    });
  });
  const ok9 = hstsCheck.hsts === '无' && !hstsCheck.upgrade;
  console.log(`    HSTS头: ${hstsCheck.hsts}`);
  console.log(`    upgrade-insecure-requests: ${hstsCheck.upgrade}`);
  console.log(`    结果: ${ok9 ? '✅ 已禁用' : '❌ 仍启用'}`);
  if (ok9) passed++; else failed++;

  // 10. 检查CORS
  console.log('\n10. 检查CORS配置...');
  const corsCheck = await new Promise((resolve) => {
    const options = {
      hostname: 'localhost',
      port: 3000,
      path: '/api/health',
      method: 'GET',
      headers: { 'Origin': 'http://your-server-ip:3000' }
    };
    const req = http.request(options, res => {
      resolve({
        cors: res.headers['access-control-allow-origin'] || '无',
        status: res.statusCode
      });
    });
    req.end();
  });
  const ok10 = corsCheck.cors === '*' || corsCheck.cors === 'http://your-server-ip:3000';
  console.log(`    CORS头: ${corsCheck.cors}`);
  console.log(`    结果: ${ok10 ? '✅ 允许跨域' : '❌ 拒绝跨域'}`);
  if (ok10) passed++; else failed++;

  // 清理测试数据
  console.log('\n=== 清理测试数据 ===');
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD || '',
    database: 'daijiao_admin'
  });
  await pool.execute('DELETE FROM users WHERE id = ?', [TEST_USER.id]);
  await pool.execute('DELETE FROM records WHERE id LIKE ?', ['r_test_%']);
  await pool.end();
  console.log('✅ 测试数据已清理');

  console.log('\n=== 验证结果 ===');
  console.log(`总计: ${passed + failed} | ✅ 通过: ${passed} | ❌ 失败: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

runTest().catch(e => {
  console.error('测试失败:', e);
  process.exit(1);
});
