// tests/workflow-f02.test.js — Layer 3: F02 综合评分表完整审批链 TDD 测试
// 审批链: master(创建) → trainee(学员评分) → manager(主管审批) → trainer(培训专员终审) → completed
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

describe('Layer 3: F02 审批链完整流转', () => {
  let recordId;
  const masterName = '王师傅';
  const traineeName = '张三';
  const managerName = '刘主管';
  const trainerName = '王姣姣';

  beforeAll(async () => {
    await preloginAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  // ── Step 1: master 创建 F02 ──
  test('4.1 master 创建 F02 → 自动路由到 trainee 审批', async () => {
    recordId = genId2('F02');
    const r = await api('POST', '/api/records', {
      role: 'master',
      body: {
        id: recordId,
        code: 'F02',
        trainee_name: traineeName,
        data: { master: masterName, supervisor: managerName },
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('4.2 创建后 wf_step = trainee, status = 待学员评分', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('trainee');
    expect(rec.status).toBe('待学员评分');
  });

  test('4.3 创建后 trainee 能看到该记录', async () => {
    const r = await api('GET', '/api/records', { role: 'trainee' });
    expect(r.status).toBe(200);
    const found = r.data.find(function (rec) {
      return rec.id === recordId;
    });
    expect(found).toBeTruthy();
  });

  test('4.4 创建后 manager 不能审批（不是当前步骤）', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'manager',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  // ── Step 2: trainee 审批 → 推进到 manager ──
  test('4.5 trainee 审批通过 → wf_step 推进到 manager', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('4.6 trainee 审批后 wf_step = manager, status = 待主管审批', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('manager');
    expect(rec.status).toBe('待主管审批');
  });

  // ── Step 3: manager 审批 → 推进到 trainer ──
  test('4.7 manager 审批通过 → wf_step 推进到 trainer', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'manager',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('4.8 manager 审批后 wf_step = trainer, status = 待培训终审', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('trainer');
    expect(rec.status).toBe('待培训终审');
  });

  // ── Step 4: trainer 终审 → 完成（admin 代替，因为 resolveWorkflowReviewer 按中心分配 trainer） ──
  test('4.9 trainer 终审通过 → wf_step = completed', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('4.10 最终状态: wf_step = completed, status = 已完成', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('completed');
    expect(rec.status).toBe('已完成');
  });

  test('4.11 完成后任何角色不能再修改', async () => {
    for (const role of ['trainee', 'master', 'manager', 'trainer']) {
      const r = await api('PUT', '/api/records/' + recordId, {
        role: role,
        body: { action: 'approve', data: { hacked: true } },
      });
      expect(r.status).toBe(403);
    }
  });
});

describe('Layer 3: F02 审批链 — 越权攻击', () => {
  let recordId;

  test('4.12 创建 F02 用于越权测试', async () => {
    recordId = genId2('F02X');
    const r = await api('POST', '/api/records', {
      role: 'master',
      body: {
        id: recordId,
        code: 'F02',
        trainee_name: '张三',
        data: { master: '王师傅', supervisor: '刘主管' },
      },
    });
    expect(r.status).toBe(200);
  });

  test('4.13 trainer 不能审批 F02 trainee 步骤', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainer',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('4.14 直接跳到 completed 被拒', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve', wf_step: 'completed', status: '已完成' },
    });
    expect(r.status).toBe(403);
  });
});
