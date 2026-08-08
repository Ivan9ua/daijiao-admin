// tests/smoke.test.js — Layer 1: 健康检查 + 基础功能验证
// 30秒内完成，每次部署后必跑
const { describe, test, expect, beforeAll } = require('@playwright/test');
const { BASE_URL, TEST_ACCOUNTS, api, login, preloginAll } = require('./setup');

describe('Layer 1: Smoke Test — 健康检查', () => {
  // 预登录所有角色（带延迟避免 rate limit）
  beforeAll(async () => {
    await preloginAll();
  });

  test('1.1 健康检查端点正常', async () => {
    const r = await api('GET', '/api/health');
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('ok');
    expect(r.data.dbConnected).toBe(true);
    expect(r.data.authConfigured).toBe(true);
  });

  test('1.2 静态资源可访问', async () => {
    const r = await api('GET', '/');
    expect(r.status).toBe(200);
  });

  test('1.3 登录端点正常（admin）', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: TEST_ACCOUNTS.admin.username, password: TEST_ACCOUNTS.admin.password },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
    expect(r.data.token).toBeTruthy();
    expect(r.data.user.role).toBe('admin');
    expect(r.data.expiresAt).toBeGreaterThan(Date.now());
  });

  test('1.4 Token 验证端点正常', async () => {
    const r = await api('GET', '/api/auth/verify', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(r.data.user).toBeTruthy();
    expect(r.data.user.role).toBe('admin');
  });

  test('1.5 Token 刷新端点正常', async () => {
    const r = await api('POST', '/api/auth/refresh', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(r.data.token).toBeTruthy();
  });

  test('1.6 无 Token 访问受保护端点 → 401', async () => {
    const r = await api('GET', '/api/users');
    expect(r.status).toBe(401);
  });

  test('1.7 错误密码登录 → 401', async () => {
    const r = await api('POST', '/api/auth/login', {
      body: { username: TEST_ACCOUNTS.admin.username, password: 'wrongpassword' },
    });
    // 401 = 密码错误, 429 = rate limit（也是可接受的）
    expect([401, 429]).toContain(r.status);
    if (r.status === 401) {
      expect(r.data.error).toContain('错误');
    }
  });

  test('1.8 五角色全部能登录', async () => {
    for (const [role, account] of Object.entries(TEST_ACCOUNTS)) {
      // 使用缓存的 token（beforeAll 已预登录）
      const token = await login(role);
      expect(token).toBeTruthy();
      // 验证 token 有效
      const r = await api('GET', '/api/auth/verify', { role });
      expect(r.status).toBe(200);
      expect(r.data.user.role).toBe(role);
    }
  });

  test('1.9 数据库可查询（通过 records 端点）', async () => {
    const r = await api('GET', '/api/records', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.data)).toBe(true);
  });

  test('1.10 Role-config 端点正常', async () => {
    const r = await api('GET', '/api/role-config', { role: 'admin' });
    expect(r.status).toBe(200);
    expect(typeof r.data).toBe('object');
  });
});
