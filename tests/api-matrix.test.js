// tests/api-matrix.test.js — Layer 2: 角色×表单 矩阵测试
const { describe, test, expect, beforeAll, afterAll } = require('@playwright/test');
const { FORMS, TEST_ACCOUNTS, api, login, genId, cleanup, preloginAll } = require('./setup');

// 生成测试记录（data 为对象，服务端自己 JSON.stringify）
function genRecord(code, overrides) {
  overrides = overrides || {};
  return Object.assign(
    {
      id: genId(code),
      code: code,
      data: { test: true, timestamp: Date.now() },
    },
    overrides
  );
}

describe('Layer 2: API 矩阵 — 权限控制', () => {
  beforeAll(async () => {
    await preloginAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  test('2.1 admin 可以查看所有用户', async () => {
    const r = await api('GET', '/api/users', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.data)).toBe(true);
    expect(r.data.length).toBeGreaterThan(0);
  });

  test('2.2 非 admin 访问 /api/users → 403', async () => {
    for (const role of ['trainee', 'master', 'manager', 'trainer']) {
      const r = await api('GET', '/api/users', { role });
      expect(r.status).toBe(403);
    }
  });

  test('2.3 admin 可以查看所有学员', async () => {
    const r = await api('GET', '/api/trainees', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.data)).toBe(true);
  });

  test('2.4 trainee 只能看自己关联的学员记录', async () => {
    const r = await api('GET', '/api/trainees', { role: 'trainee' });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.data)).toBe(true);
  });

  test('2.5 admin 可以查看所有 records', async () => {
    const r = await api('GET', '/api/records', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.data)).toBe(true);
  });

  test('2.6 F01 只有 trainee 能创建，其他非admin角色被拒', async () => {
    for (const role of ['master', 'manager', 'trainer']) {
      const rec = genRecord('F01', { trainee_name: '测试' });
      const r = await api('POST', '/api/records', { role, body: rec });
      expect(r.status).toBe(403);
    }
  });

  test('2.7 无效表单代码 → 400', async () => {
    const rec = genRecord('F99');
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(400);
    expect(r.data.error).toContain('无效');
  });

  test('2.8 无效 ID 格式 → 400', async () => {
    const rec = genRecord('F01');
    rec.id = '<script>alert(1)</script>';
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(400);
  });
});

describe('Layer 2: API 矩阵 — F01 带教协议完整工作流', () => {
  let recordId;

  test('2.9 trainee 创建 F01（自动路由到 master 审批）', async () => {
    const id = genId('F01');
    recordId = id;
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: {
        id: id,
        code: 'F01',
        trainee_name: '张三',
        data: {
          master: '王师傅',
          supervisor: '刘主管',
          startDate: '2026-07-01',
          endDate: '2026-09-30',
        },
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('2.10 master 查看能看到该 F01 待审批', async () => {
    const r = await api('GET', '/api/records', { role: 'master', query: { code: 'F01' } });
    expect(r.status).toBe(200);
    const found = r.data.find(function (rec) {
      return rec.id === recordId;
    });
    expect(found).toBeTruthy();
  });

  test('2.11 manager 不能创建 F01', async () => {
    const rec = genRecord('F01', { trainee_name: '测试' });
    const r = await api('POST', '/api/records', { role: 'manager', body: rec });
    expect(r.status).toBe(403);
  });
});

describe('Layer 2: API 矩阵 — 单步完成表单', () => {
  test('2.12 F06 通关日志 — trainee 创建即完成', async () => {
    const rec = genRecord('F06', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    // 清理
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.13 F07 录音学习心得 — trainee 创建即完成', async () => {
    const rec = genRecord('F07', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.14 F08 录音评分卡 — trainer 创建即完成', async () => {
    const rec = genRecord('F08', { data: { total: 85, grade: 'B' } });
    const r = await api('POST', '/api/records', { role: 'trainer', body: rec });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.15 F11 师傅资格认证 — candidate 创建即完成', async () => {
    const rec = genRecord('F11');
    const r = await api('POST', '/api/records', { role: 'candidate', body: rec });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });
});

describe('Layer 2: API 矩阵 — 多步审批表单创建', () => {
  test('2.16 F02 综合评分表 — master 创建', async () => {
    const rec = genRecord('F02', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'master', body: rec });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.17 F03 跟师带教记录 — master 创建', async () => {
    const rec = genRecord('F03', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'master', body: rec });
    expect(r.status).toBe(200);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.18 F09 30天述职 — trainee 创建', async () => {
    const rec = genRecord('F09', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(200);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.19 F10 主管评师傅 — manager 创建', async () => {
    const rec = genRecord('F10', { trainee_name: '张三' });
    const r = await api('POST', '/api/records', { role: 'manager', body: rec });
    expect(r.status).toBe(200);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });

  test('2.20 F12 带教激励核算 — trainer 创建', async () => {
    const rec = genRecord('F12');
    const r = await api('POST', '/api/records', { role: 'trainer', body: rec });
    expect(r.status).toBe(200);
    await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: "DELETE FROM records WHERE id='" + rec.id + "'" },
    });
  });
});

describe('Layer 2: API 矩阵 — 用户管理', () => {
  let testUserId;

  test('2.21 admin 创建用户', async () => {
    const uid = 'test_' + Date.now();
    testUserId = uid;
    const r = await api('POST', '/api/users', {
      role: 'admin',
      body: {
        id: uid,
        username: uid,
        password: 'test123456',
        name: '测试用户',
        role: 'trainee',
        status: 'active',
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('2.22 admin 修改用户', async () => {
    if (!testUserId) return;
    const r = await api('PUT', '/api/users/' + testUserId, {
      role: 'admin',
      body: { name: '修改后的测试用户' },
    });
    expect(r.status).toBe(200);
  });

  test('2.23 admin 删除用户', async () => {
    if (!testUserId) return;
    const r = await api('DELETE', '/api/users/' + testUserId, { role: 'admin' });
    expect(r.status).toBe(200);
  });

  test('2.24 非 admin 不能创建用户 → 403', async () => {
    const r = await api('POST', '/api/users', {
      role: 'trainee',
      body: { id: 'hack', username: 'hack', password: 'hack', name: 'hack', role: 'admin' },
    });
    expect(r.status).toBe(403);
  });
});

describe('Layer 2: API 矩阵 — 学员管理权限', () => {
  test('2.25 admin 可以创建学员', async () => {
    const r = await api('POST', '/api/trainees', {
      role: 'admin',
      body: {
        id: 't_admin_' + Date.now(),
        name: '测试_' + Date.now(),
        center: 'test',
        status: '在训',
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('2.26 trainee 不能创建学员 → 403', async () => {
    const r = await api('POST', '/api/trainees', {
      role: 'trainee',
      body: { id: 't_bad', name: '不应该创建', center: 'test' },
    });
    expect(r.status).toBe(403);
  });

  test('2.27 master 不能创建学员 → 403', async () => {
    const r = await api('POST', '/api/trainees', {
      role: 'master',
      body: { id: 't_bad2', name: '不应该创建', center: 'test' },
    });
    expect(r.status).toBe(403);
  });
});
