const http = require('http');
const cp = require('child_process');
const BASE = 'http://localhost:3000';
const TEST_ACCOUNT_PASSWORD = process.env.TEST_ACCOUNT_PASSWORD || '';
if (!TEST_ACCOUNT_PASSWORD) throw new Error('请设置 TEST_ACCOUNT_PASSWORD 后运行全系统审计');
function req(m, p, d, t) {
  return new Promise(r => {
    const u = new URL(p, BASE); const b = d ? JSON.stringify(d) : null;
    const o = { method: m, hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { 'Content-Type': 'application/json' } };
    if (t) o.headers.Authorization = 'Bearer ' + t; if (b) o.headers['Content-Length'] = Buffer.byteLength(b);
    const h = http.request(o, res => { let c = ''; res.on('data', ch => c += ch); res.on('end', () => { try { r({ status: res.statusCode, body: JSON.parse(c), raw: c }); } catch { r({ status: res.statusCode, body: c, raw: c }); } }); });
    h.on('error', e => r({ status: 0, body: String(e) })); if (b) h.write(b); h.end();
  });
}
async function login(u) { const r = await req('POST', '/api/auth/login', { username: u, password: TEST_ACCOUNT_PASSWORD }); if (r.status !== 200) throw new Error(u + ' login fail: ' + r.status + ' ' + JSON.stringify(r.body).slice(0,80)); return r.body.token; }
const TS = Date.now(); const T = 'at_' + TS; const results = [];
async function check(name, fn) {
  try { const r = await fn(); const ok = !r; results.push({ name, ok, msg: r || '' }); console.log(ok ? '✅' : '❌', name, ok ? '' : '- ' + r); }
  catch (e) { results.push({ name, ok: false, msg: e.message }); console.log('❌', name, '- ERR:', e.message.slice(0,100)); }
}
const TEST_DB_USER = process.env.TEST_DB_USER || process.env.DB_USER || 'root';
const TEST_DB_NAME = process.env.TEST_DB_DATABASE || process.env.DB_DATABASE || 'daijiao_admin';
const TEST_DB_ENV = { ...process.env };
if (process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD) {
  TEST_DB_ENV.MYSQL_PWD = process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD;
}
function db(sql) {
  return cp.execFileSync(
    'mysql',
    ['-u', TEST_DB_USER, TEST_DB_NAME, '-N', '-e', sql],
    { encoding: 'utf8', env: TEST_DB_ENV }
  ).trim();
}

(async () => {
  const tk = { trainee: await login("测试学员"), master: await login('李师傅'), manager: await login('王主管'), trainer: await login('培训员'), admin: await login('admin') };
  const tk2 = await login('黄婷钠'); // 第二个专员，用于F12-F14防自审
  console.log('登录成功\n');

  // ── F01 ──
  console.log('=== F01 带教协议 (trainee→master→manager→completed) ===');
  const f01 = T + '_F01';
  await check('F01 学员创建', async () => { const r = await req('POST','/api/records',{id:f01,code:'F01',name:'带教协议书',trainee_name:'测试学员',submitter_name:'测试学员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',master:'李师傅',supervisor:'王主管',startDate:'2026-07-07'},wf_step:'trainee',status:'待师傅审批',session_id:'s1783415576072_tr3s0z'},tk.trainee); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F01 师傅可见', async () => { const r = await req('GET','/api/records',null,tk.master); const rec=r.body?.find(x=>x.id===f01); return rec?null:'not visible'; });
  await check('F01 师傅审批→主管', async () => { const r = await req('PUT','/api/records/'+f01,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',master:'李师傅',supervisor:'王主管'}},tk.master); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F01 主管可见', async () => { const r = await req('GET','/api/records',null,tk.manager); const rec=r.body?.find(x=>x.id===f01); return rec&&rec.wfStep==='manager'?null:'wfStep='+(rec?.wfStep||'missing'); });
  await check('F01 主管审批→完成', async () => { const r = await req('PUT','/api/records/'+f01,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',master:'李师傅',supervisor:'王主管'}},tk.manager); return r.status===200?null:'HTTP '+r.status; });
  await check('F01 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f01}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f01}'`); });
  await check('F01 解锁链(F02-F10)', async () => { const u=JSON.parse(db(`SELECT unlocked FROM sessions WHERE id='s1783415576072_tr3s0z'`)); const m=['F02','F03','F04','F05','F06','F07','F08','F09','F10'].filter(f=>!u.includes(f)); return m.length===0?null:'missing:'+m.join(','); });

  // ── F02 ──
  console.log('\n=== F02 学习考核 (master→trainee→manager→trainer→completed) ===');
  const f02 = T + '_F02';
  await check('F02 师傅创建', async () => { const r = await req('POST','/api/records',{id:f02,code:'F02',name:'学习考核评分表',trainee_name:'测试学员',submitter_name:'李师傅',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',master:'李师傅',supervisor:'王主管',f02Week:1,f02MentorScores:[88,85,90,92]},wf_step:'master',status:'待师傅评分',session_id:'s1783415576072_tr3s0z'},tk.master); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F02 师傅→徒弟', async () => { const r = await req('PUT','/api/records/'+f02,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',f02MentorScores:[88,85,90,92]}},tk.master); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F02 徒弟可见', async () => { const r = await req('GET','/api/records',null,tk.trainee); const rec=r.body?.find(x=>x.id===f02); return rec&&rec.wfStep==='trainee'?null:'wfStep='+(rec?.wfStep||'missing'); });
  await check('F02 徒弟→主管', async () => { const r = await req('PUT','/api/records/'+f02,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',f02TraineeScores:[80,78,85,88]}},tk.trainee); return r.status===200?null:'HTTP '+r.status; });
  await check('F02 主管→专员', async () => { const r = await req('PUT','/api/records/'+f02,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',f02ManagerScores:[90,88,85,92]}},tk.manager); return r.status===200?null:'HTTP '+r.status; });
  await check('F02 专员→完成', async () => { const r = await req('PUT','/api/records/'+f02,{action:'approve',trainee_name:'测试学员',data:{trainee:'学员甲',finalScore:86.5}},tk.trainer); return r.status===200?null:'HTTP '+r.status; });
  await check('F02 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f02}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f02}'`); });

  // ── F03 ──
  console.log('\n=== F03 带教过程评估 (master→trainer) ===');
  const f03 = T + '_F03';
  await check('F03 师傅创建', async () => { const r = await req('POST','/api/records',{id:f03,code:'F03',name:'带教过程评估表',trainee_name:'测试学员',submitter_name:'李师傅',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',master:'李师傅',score:85},wf_step:'trainer',status:'待审核',session_id:'s1783415576072_tr3s0z'},tk.master); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F03 专员可见', async () => { const r = await req('GET','/api/records',null,tk.trainer); const rec=r.body?.find(x=>x.id===f03); return rec&&rec.wfStep==='trainer'?null:'not visible'; });
  await check('F03 专员审核→完成', async () => { const r = await req('PUT','/api/records/'+f03,{action:'approve',trainee_name:'测试学员'},tk.trainer); return r.status===200?null:'HTTP '+r.status; });
  await check('F03 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f03}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f03}'`); });

  // ── F04 单步 (submitter→auto-completed) ──
  console.log('\n=== F04 话术演练 (submitter→auto-completed) ===');
  const f04 = T + '_F04';
  await check('F04 师傅创建(自动完成)', async () => { const r = await req('POST','/api/records',{id:f04,code:'F04',name:'话术演练记录表',trainee_name:'测试学员',submitter_name:'李师傅',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',master:'李师傅',score:85},wf_step:'submitter',status:'未提交',session_id:'s1783415576072_tr3s0z'},tk.master); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F04 自动completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f04}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f04}'`); });

  // ── F05 ──
  console.log('\n=== F05 周复盘 (master→trainer) ===');
  const f05 = T + '_F05';
  await check('F05 师傅创建', async () => { const r = await req('POST','/api/records',{id:f05,code:'F05',name:'周带教工作复盘',trainee_name:'测试学员',submitter_name:'李师傅',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',master:'李师傅',week:'第1周'},wf_step:'trainer',status:'待审核',session_id:'s1783415576072_tr3s0z'},tk.master); return r.status===200?null:'HTTP '+r.status; });
  await check('F05 专员审核→完成', async () => { const r = await req('PUT','/api/records/'+f05,{action:'approve',trainee_name:'测试学员'},tk.trainer); return r.status===200?null:'HTTP '+r.status; });
  await check('F05 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f05}'`)==='completed'?null:'fail'; });

  // ── F06 ──
  console.log('\n=== F06 新人心得 (trainee→master) ===');
  const f06 = T + '_F06';
  await check('F06 学员创建', async () => { const r = await req('POST','/api/records',{id:f06,code:'F06',name:'新人周工作心得',trainee_name:'测试学员',submitter_name:'测试学员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',content:'本周学习了产品知识'},wf_step:'master',status:'待师傅审批',session_id:'s1783415576072_tr3s0z'},tk.trainee); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F06 师傅审批→完成', async () => { const r = await req('PUT','/api/records/'+f06,{action:'approve',trainee_name:'测试学员'},tk.master); return r.status===200?null:'HTTP '+r.status; });
  await check('F06 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f06}'`)==='completed'?null:'fail'; });

  // ── F07 ──
  console.log('\n=== F07 录音学习 (trainee→master) ===');
  const f07 = T + '_F07';
  await check('F07 学员创建', async () => { const r = await req('POST','/api/records',{id:f07,code:'F07',name:'录音学习心得',trainee_name:'测试学员',submitter_name:'测试学员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',content:'学习了录音技巧'},wf_step:'master',status:'待师傅审批',session_id:'s1783415576072_tr3s0z'},tk.trainee); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F07 师傅审批→完成', async () => { const r = await req('PUT','/api/records/'+f07,{action:'approve',trainee_name:'测试学员'},tk.master); return r.status===200?null:'HTTP '+r.status; });
  await check('F07 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f07}'`)==='completed'?null:'fail'; });

  // ── F08 单步 (submitter→auto-completed) ──
  console.log('\n=== F08 录音评分卡 (submitter→auto-completed) ===');
  const f08 = T + '_F08';
  await check('F08 专员创建(自动完成)', async () => { const r = await req('POST','/api/records',{id:f08,code:'F08',name:'录音评分卡',trainee_name:'测试学员',submitter_name:'培训员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',mentor:'李师傅',total:88},wf_step:'submitter',status:'未提交',session_id:'s1783415576072_tr3s0z'},tk.trainer); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F08 自动completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f08}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f08}'`); });

  // ── F09 (trainee→reviewer, AUTO_ROUTE) ──
  console.log('\n=== F09 徒评师 (trainee→reviewer) ===');
  const f09 = T + '_F09';
  await check('F09 学员创建', async () => { const r = await req('POST','/api/records',{id:f09,code:'F09',name:'徒弟评师傅',trainee_name:'测试学员',submitter_name:'测试学员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',mentor:'李师傅',score:90},wf_step:'trainee',status:'待审核',session_id:'s1783415576072_tr3s0z'},tk.trainee); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F09 专员审核→完成', async () => { const r = await req('PUT','/api/records/'+f09,{action:'approve',trainee_name:'测试学员'},tk.trainer); return r.status===200?null:'HTTP '+r.status; });
  await check('F09 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f09}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f09}'`); });

  // ── F10 (manager→reviewer, AUTO_ROUTE) ──
  console.log('\n=== F10 主评师 (manager→reviewer) ===');
  const f10 = T + '_F10';
  await check('F10 主管创建', async () => { const r = await req('POST','/api/records',{id:f10,code:'F10',name:'主管评师傅',trainee_name:'测试学员',submitter_name:'王主管',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',mentor:'李师傅',supervisor:'王主管',score:88},wf_step:'manager',status:'待审核',session_id:'s1783415576072_tr3s0z'},tk.manager); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
  await check('F10 专员审核→完成', async () => { const r = await req('PUT','/api/records/'+f10,{action:'approve',trainee_name:'测试学员'},tk.trainer); return r.status===200?null:'HTTP '+r.status; });
  await check('F10 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f10}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${f10}'`); });

  // ── F11 单步 ──
  console.log('\n=== F11 师傅认证 (admin→completed) ===');
  const f11 = T + '_F11';
  await check('F11 admin创建即完成', async () => { const r = await req('POST','/api/records',{id:f11,code:'F11',name:'师傅资格认证申请',trainee_name:'测试学员',submitter_name:'admin',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',candidate:'李师傅'},wf_step:'completed',status:'已审核',session_id:'s1783415576072_tr3s0z'},tk.admin); return r.status===200?null:'HTTP '+r.status; });
  await check('F11 completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${f11}'`)==='completed'?null:'fail'; });

  // ── F12/F13/F14 (submitter→reviewer, AUTO_ROUTE) ──
  for (const [code,name] of [['F12','带教激励核算'],['F13','60天对标报告'],['F14','汇总台账']]) {
    console.log('\n=== '+code+' '+name+' (submitter→reviewer) ===');
    const fid = T+'_'+code;
    await check(code+' 专员A创建', async () => { const r = await req('POST','/api/records',{id:fid,code,name,trainee_name:'测试学员',submitter_name:'培训员',submitter_center:'太原中心',submitter_dept1:'太原',data:{trainee:'学员甲',amount:500},wf_step:'submitter',status:'待审核',session_id:'s1783415576072_tr3s0z'},tk.trainer); return r.status===200?null:'HTTP '+r.status+' '+JSON.stringify(r.body).slice(0,80); });
    await check(code+' 专员B审核→完成', async () => { const r = await req('PUT','/api/records/'+fid,{action:'approve',trainee_name:'测试学员'},tk2); return r.status===200?null:'HTTP '+r.status; });
    await check(code+' completed', async () => { return db(`SELECT wf_step FROM records WHERE id='${fid}'`)==='completed'?null:'actual='+db(`SELECT wf_step FROM records WHERE id='${fid}'`); });
  }

  // ── 权限边界 ──
  console.log('\n=== 权限边界 ===');
  // 用一个未完成的记录来测试权限
  const f06bad = T + '_F06_bad';
  await req('POST','/api/records',{id:f06bad,code:'F06',trainee_name:'测试学员',submitter_name:'测试学员',data:{},wf_step:'master',status:'待师傅审批',session_id:'s1783415576072_tr3s0z'},tk.trainee);
  await check('学员不能审批F06师傅步骤', async () => { const r = await req('PUT','/api/records/'+f06bad,{action:'approve'},tk.trainee); return r.status===403?null:'HTTP '+r.status+' (expected 403)'; });
  await check('主管不能创建F06', async () => { const r = await req('POST','/api/records',{id:T+'_F06_mgr',code:'F06',trainee_name:'测试学员',submitter_name:'王主管',data:{}},tk.manager); return r.status===403?null:'HTTP '+r.status+' (expected 403)'; });

  // ── 清理 ──
  db("DELETE FROM records WHERE id LIKE '" + T + "%'");
  console.log('\n=== 清理完成 ===');

  // ── 汇总 ──
  const p = results.filter(r => r.ok).length, f = results.filter(r => !r.ok).length;
  console.log(`\n总计: ${results.length} | ✅ ${p} | ❌ ${f}`);
  if (f > 0) { console.log('\n失败项:'); results.filter(r => !r.ok).forEach(r => console.log('  ❌', r.name, '-', r.msg)); }
  process.exit(f > 0 ? 1 : 0);
})();
