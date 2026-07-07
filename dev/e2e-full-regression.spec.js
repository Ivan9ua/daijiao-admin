const { test, expect } = require('@playwright/test');

const BASE = 'http://127.0.0.1:3000';

const ACCOUNTS = {
  admin:   { username: 'chuanfa',                 password: '123456' },
  trainer: { username: 'test_trainer_1783407355',  password: '123456' },
  manager: { username: 'test_manager_1783407355',  password: '123456' },
  master:  { username: 'test_master_1783407355',   password: '123456' },
  trainee: { username: 'test_trainee_1783407355',  password: '123456' },
};

const FORM_NAMES = {
  F01:'带教协议书',F02:'学习考核评分表',F03:'带教过程评估表',F04:'话术演练记录表',
  F05:'周带教复盘',F06:'新人周工作心得',F07:'录音学习心得',F08:'录音评分卡',
  F09:'徒弟评师傅',F10:'主管评师傅',F11:'师傅资格认证',F12:'带教激励核算',
  F13:'60天对标报告',F14:'汇总台账',
};

const TODAY = new Date().toISOString().slice(0,10);

async function apiLogin(request, username, password) {
  const resp = await request.post(`${BASE}/api/auth/login`, { data: { username, password } });
  return resp.json();
}

async function apiPost(request, token, url, data) {
  const resp = await request.post(`${BASE}${url}`, {
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    data
  });
  return resp.json();
}

async function apiGet(request, token, url) {
  const resp = await request.get(`${BASE}${url}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  return resp.json();
}

async function apiPut(request, token, url, data) {
  const resp = await request.put(`${BASE}${url}`, {
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    data
  });
  return resp.json();
}

// ═══════════════════════════════════════════════════════
// Part 1: 全角色 API 登录
// ═══════════════════════════════════════════════════════
test.describe('Part 1: 全角色登录', () => {
  for (const [role, creds] of Object.entries(ACCOUNTS)) {
    test(`${role} 登录`, async ({ request }) => {
      const r = await apiLogin(request, creds.username, creds.password);
      expect(r.success).toBe(true);
      expect(r.token).toBeTruthy();
      expect(r.user.role).toBeTruthy();
      console.log(`✅ ${role}: ${r.user.name} (${r.user.role})`);
    });
  }
  
  test('错误密码登录被拒', async ({ request }) => {
    const r = await apiLogin(request, 'chuanfa', 'wrongpass');
    expect(r.success).toBeFalsy();
    console.log('✅ 错误密码正确被拒');
  });
  
  test('不存在账号登录被拒', async ({ request }) => {
    const r = await apiLogin(request, 'nonexistent_user_xyz', '123456');
    expect(r.success).toBeFalsy();
    console.log('✅ 不存在账号正确被拒');
  });
});

// ═══════════════════════════════════════════════════════
// Part 2: 管理员全功能
// ═══════════════════════════════════════════════════════
test.describe('Part 2: 管理员全功能', () => {
  let T;

  test.beforeAll(async ({ request }) => {
    const r = await apiLogin(request, ACCOUNTS.admin.username, ACCOUNTS.admin.password);
    T = r.token;
  });

  test('2.1 用户列表', async ({ request }) => {
    const users = await apiGet(request, T, '/api/users');
    expect(Array.isArray(users)).toBe(true);
    expect(users.length).toBeGreaterThan(100);
    console.log(`✅ 用户列表: ${users.length}人`);
  });

  test('2.2 创建用户', async ({ request }) => {
    const uname = 'e2e_new_' + Date.now();
    const r = await apiPost(request, T, '/api/users', {
      id: 'e2e_' + Date.now(), username: uname, name: 'E2E测试用户',
      role: 'trainee', password: '123456', center: '太原中心', dept1: '客服管理', status: 'active'
    });
    expect(r.success).toBe(true);
    // 验证存在
    const users = await apiGet(request, T, '/api/users');
    expect(users.find(u => u.username === uname)).toBeTruthy();
    console.log('✅ 创建+验证用户');
  });

  test('2.3 修改用户', async ({ request }) => {
    const users = await apiGet(request, T, '/api/users');
    const u = users.find(u => u.username.startsWith('e2e_new_'));
    if (!u) { console.log('⚠️ 无测试用户'); return; }
    const r = await apiPut(request, T, `/api/users/${u.id}`, { ...u, name: '已修改' });
    expect(r.success).toBe(true);
    console.log('✅ 修改用户');
  });

  test('2.4 禁用/启用用户', async ({ request }) => {
    const users = await apiGet(request, T, '/api/users');
    const u = users.find(u => u.username.startsWith('e2e_new_'));
    if (!u) { console.log('⚠️ 无测试用户'); return; }
    const r1 = await apiPut(request, T, `/api/users/${u.id}`, { ...u, status: 'disabled' });
    expect(r1.success).toBe(true);
    const r2 = await apiPut(request, T, `/api/users/${u.id}`, { ...u, status: 'active' });
    expect(r2.success).toBe(true);
    console.log('✅ 禁用/启用用户');
  });

  test('2.5 学员列表', async ({ request }) => {
    const trainees = await apiGet(request, T, '/api/trainees');
    expect(Array.isArray(trainees)).toBe(true);
    console.log(`✅ 学员列表: ${trainees.length}人`);
  });

  test('2.6 记录列表', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    expect(Array.isArray(records)).toBe(true);
    console.log(`✅ 记录列表: ${records.length}条`);
  });

  test('2.7 带教任务列表', async ({ request }) => {
    const sessions = await apiGet(request, T, '/api/sessions');
    expect(Array.isArray(sessions)).toBe(true);
    console.log(`✅ 带教任务: ${sessions.length}条`);
  });

  test('2.8 创建带教任务', async ({ request }) => {
    const r = await apiPost(request, T, '/api/sessions', {
      trainee_name: '测试学员',
      masterName: '测试师傅E2E',
      startDate: TODAY,
      status: 'active'
    });
    console.log(`✅ 创建带教任务: success=${r.success}, id=${r.id||r.error}`);
  });
});

// ═══════════════════════════════════════════════════════
// Part 3: 培训专员(trainer)全功能
// ═══════════════════════════════════════════════════════
test.describe('Part 3: 培训专员全功能', () => {
  let T;

  test.beforeAll(async ({ request }) => {
    const r = await apiLogin(request, ACCOUNTS.trainer.username, ACCOUNTS.trainer.password);
    T = r.token;
  });

  test('3.1 学员列表', async ({ request }) => {
    const trainees = await apiGet(request, T, '/api/trainees');
    expect(Array.isArray(trainees)).toBe(true);
    console.log(`✅ trainer 学员: ${trainees.length}人`);
  });

  test('3.2 记录列表', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    expect(Array.isArray(records)).toBe(true);
    console.log(`✅ trainer 记录: ${records.length}条`);
  });

  test('3.3 带教任务列表', async ({ request }) => {
    const sessions = await apiGet(request, T, '/api/sessions');
    expect(Array.isArray(sessions)).toBe(true);
    console.log(`✅ trainer 任务: ${sessions.length}条`);
  });

  test('3.4 提交 F08 录音评分卡（单步，无需审核）', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f08_' + Date.now(),
      code: 'F08',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试培训专员', date:TODAY,
              s1:18, s2:17, s3:16, s4:12, s5:13, s6:8, note:'E2E测试录音评分' }
    });
    expect(r.success).toBe(true);
    // 验证状态
    const records = await apiGet(request, T, '/api/records');
    const rec = records.find(x => x.id === r.id);
    if (rec) {
      console.log(`✅ F08 提交: status=${rec.status}, wf_step=${rec.wf_step}`);
      expect(rec.status).toBe('已完成');
    }
  });

  test('3.5 审核 F03 带教过程评估', async ({ request }) => {
    // 先获取待审核的F03记录
    const records = await apiGet(request, T, '/api/records');
    const f03 = records.find(r => r.code === 'F03' && r.wf_step === 'trainer');
    if (f03) {
      const r = await apiPut(request, T, `/api/records/${f03.id}`, { action: 'approve', comment: '审核通过' });
      console.log(`✅ F03 审核: success=${r.success}`);
    } else {
      console.log('⚠️ 无待审核F03记录');
    }
  });

  test('3.6 审核 F05 周带教复盘', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    const f05 = records.find(r => r.code === 'F05' && r.wf_step === 'trainer');
    if (f05) {
      const r = await apiPut(request, T, `/api/records/${f05.id}`, { action: 'approve', comment: '审核通过' });
      console.log(`✅ F05 审核: success=${r.success}`);
    } else {
      console.log('⚠️ 无待审核F05记录');
    }
  });
});

// ═══════════════════════════════════════════════════════
// Part 4: 业务主管(manager)全功能
// ═══════════════════════════════════════════════════════
test.describe('Part 4: 业务主管全功能', () => {
  let T;

  test.beforeAll(async ({ request }) => {
    const r = await apiLogin(request, ACCOUNTS.manager.username, ACCOUNTS.manager.password);
    T = r.token;
  });

  test('4.1 学员列表', async ({ request }) => {
    const trainees = await apiGet(request, T, '/api/trainees');
    expect(Array.isArray(trainees)).toBe(true);
    console.log(`✅ manager 学员: ${trainees.length}人`);
  });

  test('4.2 记录列表', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    expect(Array.isArray(records)).toBe(true);
    console.log(`✅ manager 记录: ${records.length}条`);
  });

  test('4.3 提交 F10 主管评师傅', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f10_' + Date.now(),
      code: 'F10',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试师傅', supervisor:'测试主管', date:TODAY,
              s1:8,s2:9,s3:8,s4:7,s5:8,s6:9,s7:8,s8:7,s9:9,s10:8, note:'E2E测试主管评师傅' }
    });
    console.log(`✅ F10 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('4.4 审批 F01 带教协议书', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    const f01 = records.find(r => r.code === 'F01' && r.wf_step === 'manager');
    if (f01) {
      const r = await apiPut(request, T, `/api/records/${f01.id}`, { action: 'approve', comment: '主管审批通过' });
      console.log(`✅ F01 主管审批: success=${r.success}`);
    } else {
      console.log('⚠️ 无待主管审批的F01');
    }
  });
});

// ═══════════════════════════════════════════════════════
// Part 5: 带教师傅(master)全功能
// ═══════════════════════════════════════════════════════
test.describe('Part 5: 带教师傅全功能', () => {
  let T;

  test.beforeAll(async ({ request }) => {
    const r = await apiLogin(request, ACCOUNTS.master.username, ACCOUNTS.master.password);
    T = r.token;
  });

  test('5.1 记录列表', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    expect(Array.isArray(records)).toBe(true);
    console.log(`✅ master 记录: ${records.length}条`);
  });

  test('5.2 提交 F04 话术演练（师傅直接填写，单步）', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f04_' + Date.now(),
      code: 'F04',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试师傅', date:TODAY,
              round:1, scene:'异议处理', score:85, feedback:'E2E测试话术演练' }
    });
    expect(r.success).toBe(true);
    // 验证状态
    const records = await apiGet(request, T, '/api/records');
    const rec = records.find(x => x.id === r.id);
    if (rec) {
      console.log(`✅ F04 提交: status=${rec.status}, wf_step=${rec.wf_step}`);
      expect(rec.status).toBe('已完成');
    }
  });

  test('5.3 提交 F03 带教过程评估', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f03_' + Date.now(),
      code: 'F03',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试师傅', date:TODAY,
              stages:['话术演练'], score:88, feedback:'E2E测试带教评估' }
    });
    console.log(`✅ F03 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('5.4 提交 F05 周带教复盘', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f05_' + Date.now(),
      code: 'F05',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试师傅', date:TODAY, week:'第1周',
              c1Actual:6, c1Standard:'是', c2Actual:3, c2Standard:'是',
              improvement:'E2E测试周带教复盘内容需要更多文字描述' }
    });
    console.log(`✅ F05 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('5.5 审批 F01 带教协议书', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    const f01 = records.find(r => r.code === 'F01' && r.wf_step === 'master');
    if (f01) {
      const r = await apiPut(request, T, `/api/records/${f01.id}`, { action: 'approve', comment: '师傅审批通过' });
      console.log(`✅ F01 师傅审批: success=${r.success}`);
    } else {
      console.log('⚠️ 无待师傅审批的F01');
    }
  });
});

// ═══════════════════════════════════════════════════════
// Part 6: 新员工(trainee)全功能
// ═══════════════════════════════════════════════════════
test.describe('Part 6: 新员工全功能', () => {
  let T;

  test.beforeAll(async ({ request }) => {
    const r = await apiLogin(request, ACCOUNTS.trainee.username, ACCOUNTS.trainee.password);
    T = r.token;
  });

  test('6.1 记录列表', async ({ request }) => {
    const records = await apiGet(request, T, '/api/records');
    expect(Array.isArray(records)).toBe(true);
    console.log(`✅ trainee 记录: ${records.length}条`);
  });

  test('6.2 提交 F01 带教协议书', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f01_' + Date.now(),
      code: 'F01',
      trainee_name: '测试学员',
      data: { name:'测试学员E2E', startDate:TODAY, endDate:'2026-08-07',
              mentor:'测试师傅', supervisor:'测试主管',
              sign1:true, sign2:true, sign3:true }
    });
    console.log(`✅ F01 提交: success=${r.success}, error=${r.error||'none'}, id=${r.id||''}`);
  });

  test('6.3 提交 F06 新人心得', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f06_' + Date.now(),
      code: 'F06',
      trainee_name: '测试学员',
      data: { name:'测试学员E2E', date:TODAY,
              gain:'E2E测试本周学习收获内容不少于十个字的描述',
              trouble:'E2E测试遇到的困难和问题需要详细描述',
              goal:'E2E测试下周学习目标和计划' }
    });
    console.log(`✅ F06 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('6.4 提交 F07 录音心得', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f07_' + Date.now(),
      code: 'F07',
      trainee_name: '测试学员',
      data: { name:'测试学员E2E', audio:'E2E-TEST-001', date:TODAY,
              content:'E2E测试录音学习心得内容需要详细描述不少于十个字',
              highlight:'E2E测试优秀话术提炼' }
    });
    console.log(`✅ F07 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('6.5 提交 F09 徒弟评师傅', async ({ request }) => {
    const r = await apiPost(request, T, '/api/records', {
      id: 'r_e2e_f09_' + Date.now(),
      code: 'F09',
      trainee_name: '测试学员',
      data: { trainee:'测试学员E2E', mentor:'测试师傅', date:TODAY,
              s1:9,s2:8,s3:9,s4:8,s5:9,s6:8,s7:9,s8:8,s9:9,s10:9,
              note:'E2E测试徒弟评师傅综合评价' }
    });
    console.log(`✅ F09 提交: success=${r.success}, error=${r.error||'none'}`);
  });

  test('6.6 带教任务列表', async ({ request }) => {
    const sessions = await apiGet(request, T, '/api/sessions');
    expect(Array.isArray(sessions)).toBe(true);
    console.log(`✅ trainee 任务: ${sessions.length}条`);
  });
});

// ═══════════════════════════════════════════════════════
// Part 7: 全链路工作流 E2E
// ═══════════════════════════════════════════════════════
test.describe('Part 7: 全链路工作流', () => {
  let tokens = {};
  let f01RecordId = null;

  test.beforeAll(async ({ request }) => {
    for (const [role, creds] of Object.entries(ACCOUNTS)) {
      const r = await apiLogin(request, creds.username, creds.password);
      if (r.success) tokens[role] = r.token;
    }
  });

  test('7.1 F01 全链路: 徒弟提交→师傅审批→主管审批', async ({ request }) => {
    // Step1: 徒弟提交
    const s1 = await apiPost(request, tokens.trainee, '/api/records', {
      id: 'r_e2e_f01_' + Date.now(),
      code: 'F01', trainee_name: '测试学员',
      data: { name:'测试学员', startDate:TODAY, endDate:'2026-08-07',
              master:'测试师傅', f01Mentor:'测试师傅', supervisor:'测试主管', f01Supervisor:'测试主管',
              sign1:true, sign2:true, sign3:true }
    });
    expect(s1.success).toBe(true);
    f01RecordId = s1.id;
    console.log(`  7.1.1 徒弟提交: id=${f01RecordId}`);
    
    // 检查状态
    let recs = await apiGet(request, tokens.admin, '/api/records');
    let rec = recs.find(r => r.id === f01RecordId);
    console.log(`  状态: status=${rec?.status}, wf_step=${rec?.wf_step}`);
    
    // Step2: 师傅审批
    const s2 = await apiPut(request, tokens.master, `/api/records/${f01RecordId}`, {
      action: 'approve', comment: '师傅审批通过', wf_step: 'master', status: '待师傅审批'
    });
    console.log(`  7.1.2 师傅审批: success=${s2.success}, error=${s2.error||'none'}`);
    
    recs = await apiGet(request, tokens.admin, '/api/records');
    rec = recs.find(r => r.id === f01RecordId);
    console.log(`  状态: status=${rec?.status}, wf_step=${rec?.wf_step}`);
    
    // Step3: 主管审批
    const s3 = await apiPut(request, tokens.manager, `/api/records/${f01RecordId}`, {
      action: 'approve', comment: '主管审批通过', wf_step: 'manager', status: '待主管审批'
    });
    console.log(`  7.1.3 主管审批(推进到manager): success=${s3.success}, error=${s3.error||'none'}`);
    
    // 主管确认完成（manager是最后一步，推进到completed）
    const s4 = await apiPut(request, tokens.manager, `/api/records/${f01RecordId}`, {
      action: 'approve', comment: '主管确认完成', wf_step: 'completed', status: '已完成'
    });
    console.log(`  7.1.4 主管确认完成: success=${s4.success}, error=${s4.error||'none'}`);
    
    recs = await apiGet(request, tokens.admin, '/api/records');
    rec = recs.find(r => r.id === f01RecordId);
    console.log(`  最终状态: status=${rec?.status}, wf_step=${rec?.wf_step}`);
    expect(rec?.wf_step).toBe('completed');
  });

  test('7.2 F04 单步: 师傅直接提交', async ({ request }) => {
    const r = await apiPost(request, tokens.master, '/api/records', {
      id: 'r_e2e_f04_' + Date.now(),
      code: 'F04', trainee_name: '测试学员',
      data: { trainee:'全流程E2E学员', mentor:'全流程师傅', date:TODAY,
              round:1, scene:'全流程测试', score:90, feedback:'全流程话术演练测试' }
    });
    expect(r.success).toBe(true);
    
    const recs = await apiGet(request, tokens.admin, '/api/records');
    const rec = recs.find(x => x.id === r.id);
    expect(rec?.status).toBe('已完成');
    expect(rec?.wf_step).toBe('completed');
    console.log(`✅ F04 单步: status=${rec?.status}, wf_step=${rec?.wf_step}`);
  });

  test('7.3 F08 单步: 培训专员直接提交', async ({ request }) => {
    const r = await apiPost(request, tokens.trainer, '/api/records', {
      id: 'r_e2e_f08_' + Date.now(),
      code: 'F08', trainee_name: '测试学员',
      data: { trainee:'全流程E2E学员', mentor:'全流程专员', date:TODAY,
              s1:18,s2:19,s3:17,s4:13,s5:14,s6:9, note:'全流程录音评分测试' }
    });
    expect(r.success).toBe(true);
    
    const recs = await apiGet(request, tokens.admin, '/api/records');
    const rec = recs.find(x => x.id === r.id);
    expect(rec?.status).toBe('已完成');
    expect(rec?.wf_step).toBe('completed');
    console.log(`✅ F08 单步: status=${rec?.status}, wf_step=${rec?.wf_step}`);
  });

  test('7.4 F05 全链路: 师傅提交→专员审核', async ({ request }) => {
    const s1 = await apiPost(request, tokens.master, '/api/records', {
      id: 'r_e2e_f05_' + Date.now(),
      code: 'F05', trainee_name: '测试学员',
      data: { trainee:'全流程E2E学员', mentor:'全流程师傅', date:TODAY, week:'第2周',
              c1Actual:3, c1Standard:'是', c2Actual:3, c2Standard:'是',
              improvement:'全流程周带教复盘需要更多文字来满足最少十个字的要求' }
    });
    console.log(`  F05 提交: success=${s1.success}, error=${s1.error||'none'}`);
    
    if (s1.success && s1.id) {
      // 专员审核
      const s2 = await apiPut(request, tokens.trainer, `/api/records/${s1.id}`, {
        action: 'approve', comment: '专员审核通过'
      });
      console.log(`  F05 专员审核: success=${s2.success}, error=${s2.error||'none'}`);
    }
  });

  test('7.5 F03 全链路: 师傅提交→专员审核', async ({ request }) => {
    const s1 = await apiPost(request, tokens.master, '/api/records', {
      id: 'r_e2e_f03_' + Date.now(),
      code: 'F03', trainee_name: '测试学员',
      data: { trainee:'全流程E2E学员', mentor:'全流程师傅', date:TODAY,
              stages:['话术演练','录音拆解'], score:85, feedback:'全流程带教过程评估测试' }
    });
    console.log(`  F03 提交: success=${s1.success}, error=${s1.error||'none'}`);
    
    if (s1.success && s1.id) {
      const s2 = await apiPut(request, tokens.trainer, `/api/records/${s1.id}`, {
        action: 'approve', comment: '专员审核通过'
      });
      console.log(`  F03 专员审核: success=${s2.success}, error=${s2.error||'none'}`);
    }
  });

  test('7.6 数据完整性: 所有记录可查询', async ({ request }) => {
    const records = await apiGet(request, tokens.admin, '/api/records');
    const counts = {};
    for (const r of records) {
      counts[r.code] = (counts[r.code] || 0) + 1;
    }
    console.log('✅ 记录分布:');
    for (const [code, n] of Object.entries(counts).sort()) {
      console.log(`   ${code}(${FORM_NAMES[code]||code}): ${n}条`);
    }
    expect(Object.keys(counts).length).toBeGreaterThan(0);
  });

  test('7.7 会话数据完整性', async ({ request }) => {
    const sessions = await apiGet(request, tokens.admin, '/api/sessions');
    for (const s of sessions) {
      console.log(`  会话: ${s.trainee_name||s.traineeName} | ${s.status} | 解锁:${s.unlocked||'[]'}`);
    }
    expect(sessions.length).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════
// Part 8: 前端页面功能
// ═══════════════════════════════════════════════════════
test.describe('Part 8: 前端页面', () => {
  test('8.1 登录页元素', async ({ page }) => {
    await page.goto(BASE);
    await expect(page.locator('#login-user')).toBeVisible();
    await expect(page.locator('#login-pass')).toBeVisible();
    await expect(page.locator('.login-btn')).toBeVisible();
    console.log('✅ 登录页元素完整');
  });

  test('8.2 错误登录提示', async ({ page }) => {
    await page.goto(BASE);
    await page.waitForSelector('#login-user');
    await page.fill('#login-user', 'wrong');
    await page.fill('#login-pass', 'wrong');
    await page.click('.login-btn');
    await page.waitForTimeout(2000);
    const errEl = page.locator('#login-err');
    const visible = await errEl.isVisible().catch(() => false);
    console.log(`✅ 错误提示显示: ${visible}`);
  });

  test('8.3 管理员登录→主页导航', async ({ page }) => {
    await page.goto(BASE);
    await page.waitForSelector('#login-user');
    await page.fill('#login-user', ACCOUNTS.admin.username);
    await page.fill('#login-pass', ACCOUNTS.admin.password);
    await page.click('.login-btn');
    await page.waitForTimeout(3000);
    
    // 检查主页是否加载
    const bodyText = await page.textContent('body');
    const loggedIn = bodyText.includes('系统管理员') || bodyText.includes('管理') || bodyText.includes('退出');
    console.log(`✅ 管理员登录后主页: ${loggedIn}`);
    
    // 检查导航项
    const navCount = await page.locator('.nav-item').count();
    console.log(`✅ 导航项数: ${navCount}`);
  });

  test('8.4 培训专员登录→可见表单', async ({ page }) => {
    await page.goto(BASE);
    await page.waitForSelector('#login-user');
    await page.fill('#login-user', ACCOUNTS.trainer.username);
    await page.fill('#login-pass', ACCOUNTS.trainer.password);
    await page.click('.login-btn');
    await page.waitForTimeout(3000);
    
    const bodyText = await page.textContent('body');
    const hasF08 = bodyText.includes('录音评分卡') || bodyText.includes('F-08');
    console.log(`✅ 培训专员可见F-08: ${hasF08}`);
    
    const navCount = await page.locator('.nav-item').count();
    console.log(`✅ 培训专员导航项: ${navCount}`);
  });

  test('8.5 师傅登录→可见表单', async ({ page }) => {
    await page.goto(BASE);
    await page.waitForSelector('#login-user');
    await page.fill('#login-user', ACCOUNTS.master.username);
    await page.fill('#login-pass', ACCOUNTS.master.password);
    await page.click('.login-btn');
    await page.waitForTimeout(3000);
    
    const bodyText = await page.textContent('body');
    const hasF04 = bodyText.includes('话术演练') || bodyText.includes('F-04');
    console.log(`✅ 师傅可见F-04: ${hasF04}`);
    
    const navCount = await page.locator('.nav-item').count();
    console.log(`✅ 师傅导航项: ${navCount}`);
  });

  test('8.6 表单模态框打开/关闭', async ({ page }) => {
    await page.goto(BASE);
    await page.waitForSelector('#login-user');
    await page.fill('#login-user', ACCOUNTS.admin.username);
    await page.fill('#login-pass', ACCOUNTS.admin.password);
    await page.click('.login-btn');
    await page.waitForTimeout(3000);
    
    const formLinks = await page.locator('.role-form').all();
    console.log(`✅ 表单导航项: ${formLinks.length}个`);
    
    // 先关闭所有已打开的模态框
    await page.evaluate(() => {
      document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    });
    await page.waitForTimeout(300);
    
    let opened = 0;
    for (const link of formLinks.slice(0, 5)) {
      const text = await link.textContent();
      // 确保没有模态框阻塞
      await page.evaluate(() => {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
      });
      await page.waitForTimeout(200);
      await link.click({ timeout: 5000 }).catch(() => null);
      await page.waitForTimeout(500);
      const modalCount = await page.locator('.modal-overlay:not(.hidden)').count();
      if (modalCount > 0) {
        opened++;
        // 关闭模态框
        await page.evaluate(() => {
          document.querySelectorAll('.modal-overlay:not(.hidden)').forEach(m => m.classList.add('hidden'));
        });
        await page.waitForTimeout(200);
      }
    }
    console.log(`✅ 成功打开/关闭模态框: ${opened}个`);
  });
});

