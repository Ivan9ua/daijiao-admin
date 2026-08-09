// tests/security.test.js — Layer 4: 安全 + 边界测试
const { describe, test, expect, beforeAll } = require('@playwright/test');
const { BASE_URL, TEST_ACCOUNTS, api, login, genRecordData, preloginAll } = require('./setup');

describe('Layer 4: 安全测试 — 认证', () => {
  // 预登录所有角色
  beforeAll(async () => {
    await preloginAll();
  });

  test('4.1 无 Token → 401', async () => {
    const r = await api('GET', '/api/records');
    expect(r.status).toBe(401);
  });

  test('4.2 伪造 Token → 401/403', async () => {
    const resp = await fetch(BASE_URL + '/api/records', {
      headers: { Authorization: 'Bearer fake.token.here' },
    });
    expect([401, 403]).toContain(resp.status);
  });

  test('4.3 过期 Token → 401', async () => {
    // 使用一个明显过期的 token
    const expiredToken =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6ImFkbWluMSIsInVzZXJuYW1lIjoiY2h1YW5mYSIsInJvbGUiOiJhZG1pbiIsIm5hbWUiOiLnr6HmlYXnqIvluo8iLCJpYXQiOjE2MDAwMDAwMDAsImV4cCI6MTYwMDA4NjQwMH0.invalid';
    const resp = await fetch(BASE_URL + '/api/records', {
      headers: { Authorization: 'Bearer ' + expiredToken },
    });
    expect([401, 403]).toContain(resp.status);
  });

  test('4.4 空密码登录 → 400', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: 'admin', password: '' },
    });
    expect(r.status).toBe(400);
  });

  test('4.5 空用户名登录 → 400', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: '', password: 'invalid-test-password' },
    });
    expect(r.status).toBe(400);
  });

  test('4.6 不存在的用户登录 → 401', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: 'nonexistent_user_xyz', password: 'invalid-test-password' },
    });
    expect(r.status).toBe(401);
  });
});

describe('Layer 4: 安全测试 — 权限越权', () => {
  test('4.7 trainee 不能访问 /api/users → 403', async () => {
    const r = await api('GET', '/api/users', { role: 'trainee' });
    expect(r.status).toBe(403);
  });

  test('4.8 master 不能访问 /api/users → 403', async () => {
    const r = await api('GET', '/api/users', { role: 'master' });
    expect(r.status).toBe(403);
  });

  test('4.9 manager 不能创建用户 → 403', async () => {
    const r = await api('POST', '/api/users', {
      role: 'manager',
      body: { username: 'hack', password: 'hack', name: 'hack', role: 'admin' },
    });
    expect(r.status).toBe(403);
  });

  test('4.10 trainee 不能删除用户 → 403', async () => {
    const r = await api('DELETE', '/api/users/admin1', { role: 'trainee' });
    expect(r.status).toBe(403);
  });

  test('4.11 trainee 不能创建 F02（master 专属）', async () => {
    const rec = genRecordData('F02');
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(403);
  });

  test('4.12 master 不能创建 F01（trainee 专属）', async () => {
    const rec = genRecordData('F01');
    const r = await api('POST', '/api/records', { role: 'master', body: rec });
    expect(r.status).toBe(403);
  });
});

describe('Layer 4: 安全测试 — XSS/注入防护', () => {
  test('4.13 XSS payload 在用户名 → 被拒绝或消毒', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: '<script>alert(1)</script>', password: 'invalid-test-password' },
    });
    // 应该返回 401（用户不存在）而不是 500（服务器错误）
    expect(r.status).toBe(401);
  });

  test('4.14 XSS payload 在表单数据 → 被消毒', async () => {
    const rec = genRecordData('F06');
    rec.trainee_name = '<img src=x onerror=alert(1)>';
    rec.data = JSON.stringify({ note: '<script>alert("xss")</script>' });
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    // 应该成功但内容被消毒，或被拒绝
    if (r.ok) {
      // 检查返回的数据不含原始 XSS
      const dataStr = JSON.stringify(r.data);
      expect(dataStr).not.toContain('<script>');
      expect(dataStr).not.toContain('onerror');
    }
  });

  test('4.15 SQL 注入在查询参数 → 被参数化阻止', async () => {
    const r = await api('GET', '/api/records', {
      role: 'admin',
      query: { code: "F01'; DROP TABLE records; --" },
    });
    // 应该返回空结果或 400，而不是 500
    expect([200, 400]).toContain(r.status);

    // 验证表还在
    const r2 = await api('GET', '/api/records', { role: 'admin' });
    expect(r2.status).toBe(200);
    expect(Array.isArray(r2.data)).toBe(true);
  });

  test('4.16 ID 格式注入 → 400', async () => {
    const rec = genRecordData('F01');
    rec.id = '../../etc/passwd';
    const r = await api('POST', '/api/records', { role: 'trainee', body: rec });
    expect(r.status).toBe(400);
  });
});

describe('Layer 4: 安全测试 — 边界条件', () => {
  test('4.17 超大请求体 → 被拒绝', async () => {
    const bigData = 'x'.repeat(10 * 1024 * 1024); // 10MB
    try {
      const resp = await fetch(BASE_URL + '/api/records', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + (await login('admin')),
        },
        body: JSON.stringify({ id: 'TEST_BIG', code: 'F01', data: bigData }),
      });
      expect([400, 413, 500]).toContain(resp.status);
    } catch (e) {
      // 连接被拒绝也是可接受的
      expect(e).toBeTruthy();
    }
  });

  test('4.18 并发登录同一账号 → 不冲突', async () => {
    const promises = Array(3)
      .fill(null)
      .map(function () {
        return api('POST', '/api/auth/login', {
          body: { username: TEST_ACCOUNTS.admin.username, password: TEST_ACCOUNTS.admin.password },
        });
      });
    const results = await Promise.all(promises);
    // 至少一个成功（rate limiter 可能拦截部分请求，这是正常行为）
    const successCount = results.filter(function (r) {
      return r.status === 200;
    }).length;
    expect(successCount).toBeGreaterThanOrEqual(1);
    // 成功的请求应返回有效 token
    results
      .filter(function (r) {
        return r.status === 200;
      })
      .forEach(function (r) {
        expect(r.data.success).toBe(true);
      });
  });

  test('4.19 /api/db admin 可执行查询', async () => {
    const r = await api('POST', '/api/db', {
      role: 'admin',
      body: { sql: 'SELECT COUNT(*) as cnt FROM users' },
    });
    expect(r.status).toBe(200);
  });

  test('4.20 /api/db 非 admin → 403', async () => {
    const r = await api('POST', '/api/db', {
      role: 'trainee',
      body: { sql: 'SELECT * FROM users' },
    });
    expect(r.status).toBe(403);
  });

  test('4.21 无效 JSON body → 400/500 不崩溃', async () => {
    const resp = await fetch(BASE_URL + '/api/records', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (await login('admin')),
      },
      body: 'not valid json {{{',
    });
    expect([400, 500]).toContain(resp.status);
  });
});
