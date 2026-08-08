// tests/workflow-f01.test.js — Layer 3: F01 带教协议完整审批链 TDD 测试
// 审批链: trainee(创建) → master(师傅审批) → manager(主管审批) → completed
const { describe, test, expect, beforeAll, afterAll } = require('@playwright/test');
const { FORMS, TEST_ACCOUNTS, api, login, genId, cleanup, preloginAll } = require('./setup');

function genId2(prefix) {
  return (prefix || 'WF') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

// 从列表中按 id 查找记录
async function findRecord(id, role) {
  const r = await api('GET', '/api/records', { role: role || 'admin' });
  if (r.status !== 200 || !Array.isArray(r.data)) return null;
  return (
    r.data.find(function (rec) {
      return rec.id === id;
    }) || null
  );
}

describe('Layer 3: F01 审批链完整流转', () => {
  let recordId;
  const masterName = '王师傅'; // TEST_ACCOUNTS.master.name
  const managerName = '刘主管'; // TEST_ACCOUNTS.manager.name
  const traineeName = '张三'; // TEST_ACCOUNTS.trainee.name

  beforeAll(async () => {
    await preloginAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  // ── Step 1: trainee 创建 F01 ──
  test('3.1 trainee 创建 F01 → 自动路由到 master 审批', async () => {
    recordId = genId2('F01');
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: {
        id: recordId,
        code: 'F01',
        trainee_name: traineeName,
        data: {
          master: masterName,
          supervisor: managerName,
          startDate: '2026-07-01',
          endDate: '2026-09-30',
        },
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('3.2 创建后 wf_step = master, status = 待师傅审批', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('master');
    expect(rec.status).toBe('待师傅审批');
    expect(rec.reviewer).toBe(masterName);
  });

  test('3.3 创建后 master 能看到该记录', async () => {
    const r = await api('GET', '/api/records', { role: 'master', query: { code: 'F01' } });
    expect(r.status).toBe(200);
    const found = r.data.find(function (rec) {
      return rec.id === recordId;
    });
    expect(found).toBeTruthy();
    expect(found.wf_step).toBe('master');
  });

  test('3.4 创建后 manager 不能审批（不是当前步骤）', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'manager',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('3.5 创建后 trainee 不能自己审批', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  // ── Step 2: master 审批 → 推进到 manager ──
  test('3.6 master 审批通过 → wf_step 推进到 manager', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('3.7 master 审批后 wf_step = manager, status = 待主管审批', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('manager');
    expect(rec.status).toBe('待主管审批');
    expect(rec.reviewer).toBe(managerName);
  });

  test('3.8 master 审批后 trainee 不能再操作', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('3.9 master 不能再重复审批（已不是当前步骤）', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  // ── Step 3: manager 审批 → 完成 ──
  test('3.10 manager 审批通过 → wf_step = completed', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'manager',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('3.11 最终状态: wf_step = completed, status = 已完成', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('completed');
    expect(rec.status).toBe('已完成');
  });

  test('3.12 完成后任何角色不能再修改', async () => {
    for (const role of ['trainee', 'master', 'manager', 'trainer']) {
      const r = await api('PUT', '/api/records/' + recordId, {
        role: role,
        body: { action: 'approve', data: { hacked: true } },
      });
      expect(r.status).toBe(403);
    }
  });
});

describe('Layer 3: F01 审批链 — 驳回场景', () => {
  let recordId;
  const masterName = '王师傅';
  const traineeName = '张三';

  test('3.13 创建 F01 用于驳回测试', async () => {
    recordId = genId2('F01R');
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: {
        id: recordId,
        code: 'F01',
        trainee_name: traineeName,
        data: { master: masterName, supervisor: '刘主管' },
      },
    });
    expect(r.status).toBe(200);
  });

  test('3.14 master 驳回 → status = 已驳回, wf_step 保持 master', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'reject', status: '已驳回', review_comment: '信息不完整' },
    });
    expect(r.status).toBe(200);
  });

  test('3.15 驳回后状态正确', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.status).toBe('已驳回');
    expect(rec.wf_step).toBe('master');
  });
});

describe('Layer 3: F01 审批链 — 越权攻击', () => {
  let recordId;

  test('3.16 创建 F01 用于越权测试', async () => {
    recordId = genId2('F01X');
    const r = await api('POST', '/api/records', {
      role: 'trainee',
      body: {
        id: recordId,
        code: 'F01',
        trainee_name: '张三',
        data: { master: '王师傅', supervisor: '刘主管' },
      },
    });
    expect(r.status).toBe(200);
  });

  test('3.17 trainer 不能审批 F01 master 步骤', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainer',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('3.18 直接发 wf_step=completed 被拒', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve', wf_step: 'completed', status: '已完成' },
    });
    expect(r.status).toBe(403);
  });

  test('3.19 伪造 action=approve 但改 code 被拒', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'approve', code: 'F06' },
    });
    expect(r.status).toBe(403);
  });
});
