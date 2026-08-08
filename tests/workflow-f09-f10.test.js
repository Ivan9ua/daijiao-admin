// tests/workflow-f09-f10.test.js — Layer 3: F09/F10 审批链 TDD 测试
const { describe, test, expect, beforeAll, afterAll } = require('@playwright/test');
const { FORMS, TEST_ACCOUNTS, api, login, genId, cleanup, preloginAll } = require('./setup');

function genId2(prefix) {
  return (prefix || 'WF') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function findRecord(id, role) {
  const r = await api('GET', '/api/records', { role: role || 'admin' });
  if (r.status !== 200 || !Array.isArray(r.data)) return null;
  return (
    r.data.find(function (rec) {
      return rec.id === id;
    }) || null
  );
}

describe('Layer 3: F09 30天述职 — 审批链完整流转', () => {
  let recordId;
  beforeAll(async () => {
    await preloginAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  test('trainee 创建 F09 → 自动路由到 reviewer', async () => {
    recordId = genId2('F09');
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: { id: recordId, code: 'F09', trainee_name: '张三', data: {} },
    });
    expect(r.status).toBe(200);
  });

  test('创建后 wf_step = reviewer, status = 待审核', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('reviewer');
    expect(rec.status).toBe('待审核');
  });

  test('admin 审批通过 → completed', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
  });

  test('最终状态: completed, 已完成', async () => {
    const rec = await findRecord(recordId);
    expect(rec.wf_step).toBe('completed');
    expect(rec.status).toBe('已完成');
  });

  test('完成后不可修改', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });
});

describe('Layer 3: F09 — 驳回场景', () => {
  let recordId;

  test('创建 F09 用于驳回', async () => {
    recordId = genId2('F09R');
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: { id: recordId, code: 'F09', trainee_name: '张三', data: {} },
    });
    expect(r.status).toBe(200);
  });

  test('admin 驳回 → status=已驳回, wf_step 保持 reviewer', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'reject', status: '已驳回' },
    });
    expect(r.status).toBe(200);
    const rec = await findRecord(recordId);
    expect(rec.status).toBe('已驳回');
    expect(rec.wf_step).toBe('reviewer');
  });
});

describe('Layer 3: F10 主管评师傅 — 审批链完整流转', () => {
  let recordId;

  test('manager 创建 F10 → 自动路由到 reviewer', async () => {
    recordId = genId2('F10');
    const r = await api('POST', '/api/records', {
      role: 'manager',
      body: { id: recordId, code: 'F10', trainee_name: '张三', data: {} },
    });
    expect(r.status).toBe(200);
  });

  test('创建后 wf_step = reviewer, status = 待审核', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('reviewer');
    expect(rec.status).toBe('待审核');
  });

  test('admin 审批通过 → completed', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
  });

  test('最终状态: completed, 已完成', async () => {
    const rec = await findRecord(recordId);
    expect(rec.wf_step).toBe('completed');
    expect(rec.status).toBe('已完成');
  });

  test('trainee 不能审批 F10', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });
});

describe('Layer 3: F10 — 驳回场景', () => {
  let recordId;

  test('创建 F10 用于驳回', async () => {
    recordId = genId2('F10R');
    const r = await api('POST', '/api/records', {
      role: 'manager',
      body: { id: recordId, code: 'F10', trainee_name: '张三', data: {} },
    });
    expect(r.status).toBe(200);
  });

  test('admin 驳回 → status=已驳回, wf_step 保持 reviewer', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'reject', status: '已驳回' },
    });
    expect(r.status).toBe(200);
    const rec = await findRecord(recordId);
    expect(rec.status).toBe('已驳回');
    expect(rec.wf_step).toBe('reviewer');
  });
});
