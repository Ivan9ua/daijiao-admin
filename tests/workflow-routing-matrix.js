const http = require('http');
const cp = require('child_process');
const BASE = 'http://localhost:3000';
const TEST_ACCOUNT_PASSWORD = process.env.TEST_ACCOUNT_PASSWORD || '';
if (!TEST_ACCOUNT_PASSWORD) throw new Error('请设置 TEST_ACCOUNT_PASSWORD 后运行工作流路由矩阵');
const RUN = 'route_' + Date.now();

function request(method, path, data, token) {
  return new Promise((resolve) => {
    const url = new URL(path, BASE);
    const body = data ? JSON.stringify(data) : null;
    const opts = { method, hostname: url.hostname, port: url.port, path: url.pathname + url.search, headers: { 'Content-Type': 'application/json' } };
    if (token) opts.headers.Authorization = 'Bearer ' + token;
    if (body) opts.headers['Content-Length'] = Buffer.byteLength(body);
    const req = http.request(opts, (res) => {
      let chunks = '';
      res.on('data', c => chunks += c);
      res.on('end', () => {
        let parsed = chunks;
        try { parsed = JSON.parse(chunks); } catch { /* keep raw response */ }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', e => resolve({ status: 0, body: String(e) }));
    if (body) req.write(body);
    req.end();
  });
}

async function login(username) {
  const r = await request('POST', '/api/auth/login', { username, password: TEST_ACCOUNT_PASSWORD });
  if (r.status !== 200 || !r.body.token) throw new Error('login failed ' + username + ': ' + r.status + ' ' + JSON.stringify(r.body));
  return r.body.token;
}

async function visible(token, id) {
  const r = await request('GET', '/api/records', null, token);
  if (r.status !== 200 || !Array.isArray(r.body)) return { ok:false, status:r.status, count:-1, record:null };
  const hit = r.body.find(x => x.id === id);
  return { ok: !!hit, status:r.status, count:r.body.length, record: hit || null };
}

function rec(id, code, wfStep, submitterName) {
  return {
    id, code, name: code + ' 测试', status: '待审核', wf_step: wfStep,
    trainee_name: '测试学员', submitter_name: submitterName,
    submit_time: new Date().toISOString(),
    session_id: 's1783415576072_tr3s0z',
    data: {
      trainee: '测试学员', master: '李师傅', mentor: '李师傅', f01Mentor: '李师傅', f02Mentor: '李师傅',
      supervisor: '王主管', manager: '王主管', f01Supervisor: '王主管', orgCenter: '太原中心', date: '2026-07-07', startDate: '2026-07-07', total: '90'
    }
  };
}

(async () => {
  await new Promise(r => setTimeout(r, 1500));
  const health = await request('GET', '/api/health');
  console.log('HEALTH', health.status, JSON.stringify(health.body));
  const tokens = {
    trainee: await login('测试学员'),
    master: await login('李师傅'),
    manager: await login('王主管'),
    trainer: await login('小李'),
    trainer2: await login('韩淼'),
    trainerNanchang: await login('张三'),
  };
  const cases = [
    { code:'F01', creator:'trainee', creatorName:'测试学员', first:'trainee', target:'master', targetUser:'master' },
    { code:'F03', creator:'master', creatorName:'李师傅', first:'submitter', target:'trainer', targetUser:'trainer' },
    { code:'F05', creator:'master', creatorName:'李师傅', first:'master', target:'trainer', targetUser:'trainer' },
    { code:'F06', creator:'trainee', creatorName:'测试学员', first:'submitter', target:'master', targetUser:'master' },
    { code:'F07', creator:'trainee', creatorName:'测试学员', first:'submitter', target:'master', targetUser:'master' },
    { code:'F09', creator:'trainee', creatorName:'测试学员', first:'trainee', target:'reviewer', targetUser:'trainer' },
    { code:'F10', creator:'manager', creatorName:'王主管', first:'manager', target:'reviewer', targetUser:'trainerNanchang' },
    { code:'F12', creator:'trainer', creatorName:'小李', first:'submitter', target:'reviewer', targetUser:'trainer2' },
    { code:'F13', creator:'trainer', creatorName:'小李', first:'submitter', target:'reviewer', targetUser:'trainer2' },
    { code:'F14', creator:'trainer', creatorName:'小李', first:'submitter', target:'reviewer', targetUser:'trainer2' },
  ];
  const results = [];
  for (const c of cases) {
    const id = `${RUN}_${c.code}`;
    const payload = rec(id, c.code, c.first, c.creatorName);
    const post = await request('POST', '/api/records', payload, tokens[c.creator]);
    const vis = await visible(tokens[c.targetUser], id);
    const stored = vis.record || {};
    results.push({ code:c.code, post:post.status, targetUser:c.targetUser, visible:vis.ok, wfStep:stored.wf_step || stored.wfStep, reviewer:stored.reviewer, status:stored.status });
  }
  // F01 第二段：师傅审批后必须路由到主管王主管可见
  const f01Id = `${RUN}_F01`;
  const masterView = await visible(tokens.master, f01Id);
  let f01Advance = { status: 0, body: 'missing f01' };
  let managerVisible = { ok: false };
  if (masterView.record) {
    const approved = { ...masterView.record, wf_step: 'manager', wfStep: 'manager', status: '待主管审批', action: 'approve', review_comment: 'ok', data: masterView.record.data || {} };
    f01Advance = await request('PUT', '/api/records/' + f01Id, approved, tokens.master);
    managerVisible = await visible(tokens.manager, f01Id);
  }
  console.log('MATRIX_RESULTS');
  for (const r of results) console.log(JSON.stringify(r));
  console.log('F01_MASTER_TO_MANAGER', JSON.stringify({ put:f01Advance.status, managerVisible:managerVisible.ok, wfStep:managerVisible.record?.wf_step || managerVisible.record?.wfStep, reviewer:managerVisible.record?.reviewer }));
  const failed = results.filter(r => r.post !== 200 || !r.visible || r.wfStep !== cases.find(c => c.code === r.code).target);
  if (f01Advance.status !== 200 || !managerVisible.ok) failed.push({ code:'F01 manager step', put:f01Advance.status, visible:managerVisible.ok });
  console.log('FAILED', JSON.stringify(failed));
  if (failed.length) throw new Error('workflow routing matrix failed: ' + JSON.stringify(failed));
})().finally(() => {
  try { cp.execFileSync('mysql', ['-u', process.env.TEST_DB_USER || process.env.DB_USER || 'root', process.env.TEST_DB_DATABASE || process.env.DB_DATABASE || 'daijiao_admin', '-e', "DELETE FROM records WHERE id LIKE '" + RUN + "_%';"], { stdio:'ignore', env:{ ...process.env, ...(process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD ? { MYSQL_PWD: process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD } : {}) } }); } catch { /* cleanup is best effort */ }
});
