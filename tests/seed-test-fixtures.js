// 仅为独立测试数据库准备固定角色与带教关系；绝不在未显式授权时写库。
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const enabled = process.env.TEST_ALLOW_MUTATION === '1';
const SEED_ADMIN_PASSWORD = process.env.TEST_SEED_ADMIN_PASSWORD || '';
const FIXTURE_PASSWORD = process.env.TEST_ACCOUNT_PASSWORD || '';

if (!enabled) {
  console.error('Refusing to seed: set TEST_ALLOW_MUTATION=1 and point TEST_BASE_URL at an isolated test deployment.');
  process.exit(2);
}
if (!SEED_ADMIN_PASSWORD || !FIXTURE_PASSWORD || Buffer.byteLength(FIXTURE_PASSWORD, 'utf8') < 12) {
  console.error('Refusing to seed: set TEST_SEED_ADMIN_PASSWORD and TEST_ACCOUNT_PASSWORD (fixture password >= 12 bytes).');
  process.exit(2);
}

const users = [
  { id: 'admin1', username: 'admin', role: 'admin', name: '系统管理员' },
  { id: 'trainee1', username: 'trainee_demo', role: 'trainee', name: '张三' },
  { id: 'mentor1', username: '王师傅', role: 'master', name: '王师傅' },
  { id: 'm100', username: '刘主管', role: 'manager', name: '刘主管' },
  { id: 'm108', username: '王姣姣', role: 'trainer', name: '王姣姣' },
  { id: 'candidate_test_1', username: 'test_candidate', role: 'candidate', name: '测试候选人' },
];

async function request(path, options = {}) {
  const response = await fetch(BASE_URL + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${options.method || 'GET'} ${path}: ${response.status} ${body.error || ''}`);
  return body;
}

async function main() {
  const login = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: users[0].username, password: SEED_ADMIN_PASSWORD }),
  });
  const auth = { Authorization: `Bearer ${login.token}` };
  const existing = await request('/api/users', { headers: auth });
  const byUsername = new Map(existing.map((user) => [user.username, user]));

  for (const user of users) {
    const found = byUsername.get(user.username);
    if (found) {
      if (found.id !== user.id || found.role !== user.role || found.name !== user.name) {
        throw new Error(`Fixture account conflict for ${user.username}; use an isolated test database.`);
      }
      continue;
    }
    await request('/api/users', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ ...user, password: FIXTURE_PASSWORD }),
    });
  }
  // 测试账号使用固定密码，但必须显式完成首次改密状态，否则新密码策略会阻止后续 API 测试。
  for (const user of users) {
    await request('/api/users/' + user.id + '/password', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ newPassword: FIXTURE_PASSWORD }),
    });
  }

  const trainees = await request('/api/trainees', { headers: auth });
  const fixtureTrainee = trainees.find((trainee) => trainee.id === 'trainee1');
  const sameNameTrainee = trainees.find((trainee) => trainee.name === '张三');
  const expectedTrainee = {
    id: 'trainee1', name: '张三', mentor: '王师傅', supervisor: '刘主管',
    status: '在训', week: 1, center: '测试中心', dept1: '测试城市', dept2: '测试部门', f01_signed: true,
  };
  if (sameNameTrainee && sameNameTrainee.id !== expectedTrainee.id) {
    console.log(`Note: found same-name trainee ${sameNameTrainee.id} (expected ${expectedTrainee.id}), will fix f01_signed via PUT...`);
  }
  if (!fixtureTrainee) {
    await request('/api/trainees', { method: 'POST', headers: auth, body: JSON.stringify(expectedTrainee) });
  } else if (!fixtureTrainee.f01Signed && !fixtureTrainee.f01_signed) {
    await request('/api/trainees/' + fixtureTrainee.id, { method: 'PUT', headers: auth, body: JSON.stringify({ f01_signed: true }) });
    console.log(`Fixed f01_signed for ${fixtureTrainee.id}`);
  }
  // 同名非 fixture trainee 也需要 f01_signed=1，否则前端 find() 取到它会阻塞后续表单
  if (sameNameTrainee && sameNameTrainee.id !== expectedTrainee.id && !sameNameTrainee.f01Signed && !sameNameTrainee.f01_signed) {
    await request('/api/trainees/' + sameNameTrainee.id, { method: 'PUT', headers: auth, body: JSON.stringify({ f01_signed: true }) });
    console.log(`Fixed f01_signed for same-name trainee ${sameNameTrainee.id}`);
  }
  console.log(`Seeded test fixtures against ${BASE_URL}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
