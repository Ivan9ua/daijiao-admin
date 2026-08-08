// tests/workflow-f05.test.js — Layer 3: F05 周带教工作复盘 审批链完整流转 TDD 测试
// 审批链: master(创建) → trainer(审批) → completed
// AUTO_ROUTE_ON_CREATE 使创建即路由到 trainer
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

// ─────────────────────────────────────────────────────────────
//  F05 周带教工作复盘 — 审批链完整流转
// ─────────────────────────────────────────────────────────────
describe('Layer 3: F05 周带教工作复盘 — 审批链完整流转', () => {
  let recordId;
  const masterName = '王师傅';
  const traineeName = '张三';

  beforeAll(async () => {
    await preloginAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  // ── Step 1: master 创建 F05 → 自动路由到 trainer ──
  test('master 创建 F05 → 自动路由到 trainer', async () => {
    recordId = genId2('F05');
    const r = await api('POST', '/api/records', {
      role: 'master',
      body: {
        id: recordId,
        code: 'F05',
        trainee_name: traineeName,
        data: { master: masterName, date: '2026-07-01', summary: '本周带教工作复盘' },
      },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('创建后 wf_step = trainer, status = 待审核', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('trainer');
    expect(rec.status).toBe('待审核');
  });

  test('创建后 master 不能再操作（已不是当前步骤）', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('创建后 trainee 不能自己审批', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  // ── Step 2: admin（代 trainer）审批 → 完成 ──
  test('admin（代 trainer）审批通过 → wf_step = completed', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(200);
    expect(r.data.success).toBe(true);
  });

  test('最终状态: wf_step = completed, status = 已完成', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.wf_step).toBe('completed');
    expect(rec.status).toBe('已完成');
  });

  // ── Step 3: 完成后不可修改 ──
  test('完成后 admin 不能再修改 (403)', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'approve', data: { hacked: true } },
    });
    expect(r.status).toBe(403);
  });

  test('完成后 trainee 不能再修改 (403)', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'trainee',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });

  test('完成后 master 不能再修改 (403)', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'master',
      body: { action: 'approve' },
    });
    expect(r.status).toBe(403);
  });
});

// ─────────────────────────────────────────────────────────────
//  F05 周带教工作复盘 — 驳回场景
// ─────────────────────────────────────────────────────────────
describe('Layer 3: F05 周带教工作复盘 — 驳回场景', () => {
  let recordId;
  const masterName = '王师傅';
  const traineeName = '张三';

  test('创建 F05 用于驳回测试', async () => {
    recordId = genId2('F05R');
    const r = await api('POST', '/api/records', {
      role: 'master',
      body: {
        id: recordId,
        code: 'F05',
        trainee_name: traineeName,
        data: { master: masterName, date: '2026-07-02', summary: '需要复盘内容' },
      },
    });
    expect(r.status).toBe(200);
  });

  test('admin（代 trainer）驳回 → status = 已驳回, wf_step 保持 trainer', async () => {
    const r = await api('PUT', '/api/records/' + recordId, {
      role: 'admin',
      body: { action: 'reject', status: '已驳回', review_comment: '内容不完整' },
    });
    expect(r.status).toBe(200);
  });

  test('驳回后状态正确', async () => {
    const rec = await findRecord(recordId);
    expect(rec).toBeTruthy();
    expect(rec.status).toBe('已驳回');
    expect(rec.wf_step).toBe('trainer');
  });
});
