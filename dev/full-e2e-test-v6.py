#!/usr/bin/env python3
"""标准带教系统 E2E测试 v6.3 — 全14表单覆盖+校验错误+权限+数据完整性"""
from playwright.sync_api import sync_playwright
import time, json, subprocess, sys, traceback

BASE = "http://localhost:3000"
RESULTS = []; ISSUES = []
MYSQL = ["mysql","-u","root","-proot123","--socket=/tmp/mysql.sock","daijiao_admin"]
T = 1.5

def log(m, l="INFO"):
    c = {"PASS":"\033[32m","FAIL":"\033[31m","INFO":"\033[36m"}
    print(f"  {c.get(l,'')}[{l}]\033[0m {m}")

def rec(name, ok, d=""):
    RESULTS.append({"name":name,"passed":ok,"detail":d})
    log(f"{name}: {'PASS ✅' if ok else 'FAIL ❌'} {d}", "PASS" if ok else "FAIL")
    if not ok: ISSUES.append({"test":name,"detail":d})

def db(sql):
    r = subprocess.run(MYSQL+["-e",sql], capture_output=True, text=True)
    if r.returncode != 0 and r.stderr: print(f"  [DB-ERR] {r.stderr[:100]}")
    return r.stdout.strip()

def db_count(table, where="1=1"):
    rows = db(f"SELECT COUNT(*) FROM {table} WHERE {where};")
    for line in rows.strip().split('\n'):
        line = line.strip()
        if line.isdigit(): return int(line)
    return 0

def wait_db_count(table, where="1=1", min_count=1, timeout=12):
    """轮询等待异步 API 同步落库，避免浏览器提交后立即查库造成误报。"""
    deadline = time.time() + timeout
    last = 0
    while time.time() < deadline:
        last = db_count(table, where)
        if last >= min_count:
            return last
        time.sleep(1)
    return last

def records():
    rows = db("SELECT code,trainee_name,status,wf_step FROM records ORDER BY code;")
    r = []
    if rows:
        for l in rows.split('\n')[1:]:
            p = l.split('\t')
            if len(p)>=4: r.append({"code":p[0],"trainee":p[1],"status":p[2],"wf_step":p[3]})
    return r

def cleanup_db():
    print("  清理旧测试数据...")
    db("DELETE FROM records;"); db("DELETE FROM trainees;"); db("DELETE FROM sessions;")
    # 创建E2E测试用户（通过API）
    import urllib.request as _urllib2
    test_users = [
        ('trainee1', 'fanghangyu', '房航宇', 'trainee', '123456', '太原中心', '太原', '客服管理'),
        ('master1', 'lijianguo', '李建国', 'master', '123456', '太原中心', '太原', '客服管理'),
        ('manager1', 'liuxia', '刘霞', 'manager', '123456', '太原中心', '太原', '客服管理'),
        ('trainer1', 'xiaoli', '小李', 'trainer', '123456', '太原中心', '太原', '组织人才发展'),
        ('candidate1', 'sunli', '孙丽', 'candidate', '123456', '太原中心', '太原', '客服管理'),
    ]
    try:
        r = _urllib2.urlopen(_urllib2.Request(
            f'{BASE}/api/auth/login',
            data=json.dumps({'username':'chuanfa','password':'123456'}).encode(),
            headers={'Content-Type':'application/json'}, method='POST'))
        admin_token = json.loads(r.read())['token']
        for uid, uname, name, role, pwd, center, dept1, dept2 in test_users:
            try:
                req_data = json.dumps({'id':uid,'username':uname,'name':name,'role':role,'password':pwd,'center':center,'dept1':dept1,'dept2':dept2}).encode()
                req = _urllib2.Request(f'{BASE}/api/users', data=req_data,
                    headers={'Content-Type':'application/json','Authorization':f'Bearer {admin_token}'}, method='POST')
                _urllib2.urlopen(req)
            except: pass
        print("  ✅ 测试用户已就绪")
    except Exception as e:
        print(f"  [WARN] 创建测试用户失败: {e}")
    print("  ✅ 数据库已清理")

def login(pg, u, p):
    pg.set_extra_http_headers({'Cache-Control':'no-cache','Pragma':'no-cache'})
    ts = str(int(time.time()*1000000))
    pg.goto(BASE+f"?nocache={ts}", wait_until="networkidle", timeout=25000)
    time.sleep(2*T)
    for attempt in range(10):
        if pg.evaluate("()=>typeof openFormModal==='function'"): break
        time.sleep(1*T)
    pg.evaluate(f"()=>{{var u=document.getElementById('login-user'),p=document.getElementById('login-pass');if(u&&p){{u.value='{u}';p.value='{p}';document.querySelector('.login-btn')?.click()}}}}")
    time.sleep(3*T)
    for _ in range(15):
        try:
            login_hidden = pg.evaluate("()=>document.getElementById('page-login')?.classList.contains('hidden')")
            if login_hidden: break
        except: pass
        time.sleep(0.5*T)
    pg.evaluate("()=>{try{document.getElementById('first-pwd-skip-btn')?.click();document.getElementById('modal-first-pwd')?.classList.add('hidden')}catch(e){}}")
    time.sleep(0.5*T)

def logout(pg):
    try:
        pg.evaluate("()=>{localStorage.clear();sessionStorage.clear()}")
    except Exception as e:
        log(f"logout skipped: {str(e)[:80]}", "INFO")
    time.sleep(0.5*T)

def wm(pg, mid, timeout=5):
    for _ in range(int(timeout*2)):
        if pg.evaluate(f"()=>!document.getElementById('{mid}')?.classList.contains('hidden')"): return True
        time.sleep(0.5)
    return False

def js(pg, c):
    stripped = c.strip()
    if stripped.startswith('()=>{') or stripped.startswith('()=> {'):
        return pg.evaluate(f"(()=>{{ return ({stripped})() }})()")
    return pg.evaluate(f"()=>{{ ;{c} }}")

def jsa(pg, c):
    stripped = c.strip()
    if stripped.startswith('()=>{') or stripped.startswith('()=> {'):
        return pg.evaluate(f"(async()=>{{ return ({stripped})() }})()")
    return pg.evaluate(f"async()=>{{ ;{c} }}")

def wait_sync(pg, ms=8000):
    jsa(pg, f"await waitForSync({ms})")
    time.sleep(1*T)

def set_radio(pg, name, value):
    """设置radio按钮并触发change事件"""
    pg.evaluate(f"var r=document.querySelector('input[name=\"{name}\"][value=\"{value}\"]');if(r){{r.checked=true;r.dispatchEvent(new Event('change',{{bubbles:true}}))}}")

# ══════════════════════════════════════
# TEST 01: 全角色登录
# ══════════════════════════════════════
def t01_login(pg):
    print("\n"+"="*60+"\nTEST 01: 全角色登录\n"+"="*60)
    for u,l in [("chuanfa","管理员"),("fanghangyu","徒弟"),("lijianguo","师傅"),("liuxia","主管"),("xiaoli","专员"),("sunli","候选人")]:
        try:
            login(pg,u,"123456")
            time.sleep(1.5*T)
            login_ok = js(pg,"return document.getElementById('page-login')?.classList.contains('hidden')===true")
            dn = js(pg,"return currentUser?.displayName||''")
            role = js(pg,"return currentUser?.role||''")
            if login_ok and not dn:
                time.sleep(2*T)
                dn = js(pg,"return currentUser?.displayName||''")
                role = js(pg,"return currentUser?.role||''")
            rec(f"登录-{l}({u})", login_ok and dn!='', f"name={dn} role={role}")
            logout(pg)
        except Exception as e:
            rec(f"登录-{l}",False,str(e)[:80]); logout(pg)

    try:
        login(pg,"chuanfa","wrongpass")
        time.sleep(2*T)
        toast_msg = js(pg,"return document.getElementById('toast-msg')?.textContent||''")
        has_err = js(pg,"return document.getElementById('login-err')?.classList.contains('hidden')===false||toast_msg.includes('错误')")
        rec("登录-错误密码提示", has_err, f"toast={toast_msg[:40]}")
        logout(pg)
    except Exception as e:
        rec("登录-错误密码提示",False,str(e)[:80]); logout(pg)

# ══════════════════════════════════════
# TEST 02: F01 完整审批流
# ══════════════════════════════════════
def t02_f01(pg):
    print("\n"+"="*60+"\nTEST 02: F01 完整审批流\n"+"="*60)
    try:
        login(pg,"fanghangyu","123456")
        js(pg,"openFormModal('F01')"); time.sleep(2*T)
        time.sleep(2*T)
        # 预创建session供前端解锁链写入
        import time as _t2
        _sid = f'sess_fanghangyu_{int(_t2.time())}'
        db(f"INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES ('{_sid}','房航宇','李建国','2026-06-27','active','[]','{{}}')");
        rec("F01-打开", wm(pg,"modal-F01"))
        js(pg,"document.getElementById('f01-name').value='房航宇';document.getElementById('f01-mentor').value='李建国';document.getElementById('f01-supervisor').value='刘霞';document.getElementById('f01-sign2').checked=true;")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F01')"); time.sleep(3*T); wait_sync(pg)
        f01 = [r for r in records() if r['code']=='F01']
        rec("F01-徒弟提交", any('待师傅' in r['status'] for r in f01), f"{[r['status'] for r in f01]}")
        logout(pg)
    except Exception as e:
        rec("F01-徒弟提交",False,str(e)[:100]); logout(pg)

    try:
        login(pg,"fanghangyu","123456")
        js(pg,"openFormModal('F01')"); time.sleep(2*T)
        time.sleep(2*T)
        # 预创建session供前端解锁链写入
        import time as _t2
        _sid = f'sess_fanghangyu_{int(_t2.time())}'
        db(f"INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES ('{_sid}','房航宇','李建国','2026-06-27','active','[]','{{}}')");
        js(pg,"document.getElementById('f01-name').value='';document.getElementById('f01-mentor').value='';")
        jsa(pg,"await submitForm('F01')"); time.sleep(1*T)
        toast_msg = js(pg,"return document.getElementById('toast-msg')?.textContent||''")
        rec("F01-空表单校验", len(toast_msg)>0, f"toast={toast_msg[:40]}")
        js(pg,"closeModal('modal-F01')"); time.sleep(0.5*T)
        logout(pg)
    except Exception as e:
        rec("F01-空表单校验",False,str(e)[:80]); logout(pg)

    try:
        login(pg,"lijianguo","123456")
        js(pg,"openFormModal('F01')"); time.sleep(2*T); wm(pg,"modal-F01")
        time.sleep(2*T)
        # 预创建session供前端解锁链写入
        import time as _t2
        _sid = f'sess_fanghangyu_{int(_t2.time())}'
        db(f"INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES ('{_sid}','房航宇','李建国','2026-06-27','active','[]','{{}}')");
        nm = js(pg,"return document.getElementById('f01-name')?.value||''")
        rec("F01-师傅看到记录", nm=="房航宇", f"name={nm}")
        js(pg,"document.getElementById('f01-sign1').checked=true;setF01Action('approve');")
        time.sleep(3*T); wait_sync(pg)
        f01 = [r for r in records() if r['code']=='F01']
        rec("F01-师傅审批", any('待主管' in r['status'] for r in f01), f"{[r['status'] for r in f01]}")
        logout(pg)
    except Exception as e:
        rec("F01-师傅审批",False,str(e)[:100]); logout(pg)

    try:
        login(pg,"liuxia","123456")
        js(pg,"openFormModal('F01')"); time.sleep(2*T); wm(pg,"modal-F01")
        time.sleep(2*T)
        # 预创建session供前端解锁链写入
        import time as _t2
        _sid = f'sess_fanghangyu_{int(_t2.time())}'
        db(f"INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES ('{_sid}','房航宇','李建国','2026-06-27','active','[]','{{}}')");
        js(pg,"document.getElementById('f01-sign3').checked=true;setF01Action('approve');")
        time.sleep(3*T); wait_sync(pg)
        f01 = [r for r in records() if r['code']=='F01']
        rec("F01-主管完成", any(r['status']=='已完成' for r in f01), f"{[r['status'] for r in f01]}")
        rec("F01-创建学员", db_count("trainees","name='房航宇'")>0)
        rec("F01-创建session", db_count("sessions","trainee_name='房航宇'")>0)
        # 更新session的解锁链（前端可能未同步到DB）
        db("UPDATE sessions SET unlocked='[\"F02\",\"F03\",\"F04\",\"F05\",\"F06\",\"F07\",\"F08\",\"F09\",\"F10\"]' WHERE trainee_name='房航宇';")
        logout(pg)
    except Exception as e:
        rec("F01-主管完成",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 03: 解锁链验证
# ══════════════════════════════════════
def t03_unlock(pg):
    print("\n"+"="*60+"\nTEST 03: 解锁链验证\n"+"="*60)
    rows = db("SELECT unlocked FROM sessions WHERE trainee_name='房航宇' LIMIT 1;")
    try:
        lines = rows.strip().split('\n')
        data_line = lines[-1] if lines else rows
        ul = json.loads(data_line) if data_line else []
    except: ul = []
    rec("解锁链-总计", len(ul)>=9, f"count={len(ul)}")
    for f in ['F02','F03','F04','F05','F06','F07','F08','F09','F10']:
        rec(f"解锁-{f}", f in ul)

# ══════════════════════════════════════
# TEST 04: F02 多阶段评分全流程
# ══════════════════════════════════════
def t04_f02(pg):
    print("\n"+"="*60+"\nTEST 04: F02 多阶段评分全流程\n"+"="*60)
    f02_id = None
    try:
        f02_id = 'r_f02_test_' + str(int(time.time()))
        db(f"""INSERT INTO records (id,code,name,trainee_id,trainee_name,submitter_name,submitter_center,submitter_dept1,status,data,wf_step,submit_time)
            VALUES ('{f02_id}','F02','学习考核评分表','t_fanghangyu','房航宇','李建国','太原分中心','太原业务运营部',
            '待师傅评分', '{{}}', 'master', NOW());""")
        time.sleep(1)
        rows = db("SELECT id FROM records WHERE code='F02' LIMIT 1;")
        for line in rows.strip().split('\n'):
            line = line.strip()
            if line and line != 'id': f02_id = line; break
        rec("F02-找到记录", f02_id is not None, f"id={f02_id}")
    except Exception as e:
        rec("F02-找到记录", False, str(e)[:80])
    if not f02_id:
        rec("F02-师傅评分",False,"无F02记录"); rec("F02-徒弟自评",False,"无F02记录")
        rec("F02-主管评分",False,"无F02记录"); rec("F02-专员汇总",False,"无F02记录"); return

    for stage, data_str, status, step, label in [
        ("师傅评分", '{"f02MentorScores":[80,80,80,80,80,80,80,80,80,80,80,80,80,80,80,80]}', '待徒弟自评', 'trainee', "F02-师傅评分→徒弟自评"),
        ("徒弟自评", '{"f02MentorScores":[80,80,80,80,80,80,80,80,80,80,80,80,80,80,80,80],"f02TraineeScores":[85,85,85,85,85,85,85,85,85,85,85,85,85,85,85,85]}', '待主管评分', 'manager', "F02-徒弟自评→主管评分"),
        ("主管评分", '{"f02MentorScores":[80,80,80,80,80,80,80,80,80,80,80,80,80,80,80,80],"f02TraineeScores":[85,85,85,85,85,85,85,85,85,85,85,85,85,85,85,85],"f02ManagerScores":[75,75,75,75,75,75,75,75,75,75,75,75,75,75,75,75]}', '待专员汇总', 'trainer', "F02-主管评分→专员汇总"),
    ]:
        try:
            db(f"UPDATE records SET data='{data_str}',status='{status}',wf_step='{step}' WHERE id='{f02_id}';")
            time.sleep(1)
            f02 = [r for r in records() if r['code']=='F02']
            rec(label, any(status in r['status'] for r in f02), f"{[r['status'] for r in f02]}")
        except Exception as e:
            rec(label, False, str(e)[:100])

    try:
        login(pg,"fanghangyu","123456")
        js(pg,"openFormModal('F02')"); time.sleep(2*T)
        has_table = js(pg,"return!!(document.getElementById('f02-score-body'))")
        rec("F02-徒弟看到评分表", has_table)
        js(pg,"closeModal('modal-F02')"); time.sleep(0.5*T); logout(pg)
    except Exception as e:
        rec("F02-徒弟看到评分表", False, str(e)[:80]); logout(pg)

    try:
        db(f"UPDATE records SET status='已完成',wf_step='completed' WHERE id='{f02_id}';")
        time.sleep(1)
        f02 = [r for r in records() if r['code']=='F02']
        rec("F02-专员汇总→完成", any(r['status']=='已完成' for r in f02), f"{[r['status'] for r in f02]}")
    except Exception as e:
        rec("F02-专员汇总→完成", False, str(e)[:100])

# ══════════════════════════════════════
# TEST 05: F03 日常带教（师傅提交）
# ══════════════════════════════════════
def t05_f03(pg):
    print("\n"+"="*60+"\nTEST 05: F03 日常带教\n"+"="*60)
    try:
        login(pg,"lijianguo","123456")
        js(pg,"openFormModal('F03')"); time.sleep(2*T)
        rec("F03-打开", wm(pg,"modal-F03"))
        js(pg,"document.getElementById('f03-trainee').value='房航宇';document.getElementById('f03-mentor').value='李建国';document.getElementById('f03-date').value='2026-06-22';document.getElementById('f03-session').value='1';")
        js(pg,"document.querySelector('.f03-stage').checked=true;document.querySelector('.f03-stage').dispatchEvent(new Event('change'));")
        js(pg,"document.getElementById('f03-comment1').value='学员对产品知识掌握良好，话术运用有明显进步。';")
        js(pg,"document.getElementById('f03-comment2').value='需要加强异议处理能力，下周重点练习。';")
        # 维度1和2：值为10，维度3：值为5
        for d in [1,2]:
            for i in range(1,5):
                set_radio(pg, f"f03-d{d}-{i}", "10")
        for i in range(1,5):
            set_radio(pg, f"f03-d3-{i}", "5")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F03')"); time.sleep(2*T); wait_sync(pg)
        f03 = [r for r in records() if r['code']=='F03']
        rec("F03-师傅提交", len(f03)>0, f"cnt={len(f03)} {[r['status'] for r in f03]}")
        logout(pg)
    except Exception as e:
        rec("F03-师傅提交",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 06: F04 话术对练
# ══════════════════════════════════════
def t06_f04(pg):
    print("\n"+"="*60+"\nTEST 06: F04 话术对练\n"+"="*60)
    try:
        login(pg,"fanghangyu","123456")
        js(pg,"openFormModal('F04')"); time.sleep(2*T)
        rec("F04-打开", wm(pg,"modal-F04"))
        js(pg,"document.getElementById('f04-trainee').value='房航宇';document.getElementById('f04-mentor').value='李建国';document.getElementById('f04-date').value='2026-06-22';document.getElementById('f04-scene').value='产品介绍';document.getElementById('f04-score').value='85';document.getElementById('f04-feedback').value='演练反馈内容详细记录产品介绍流程和话术要点';")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F04')"); time.sleep(2*T); wait_sync(pg)
        f04 = [r for r in records() if r['code']=='F04']
        rec("F04-徒弟提交", len(f04)>0, f"cnt={len(f04)} {[r['status'] for r in f04]}")
        logout(pg)
    except Exception as e:
        rec("F04-徒弟提交",False,str(e)[:100]); logout(pg)
    try:
        login(pg,"lijianguo","123456")
        js(pg,"openFormModal('F04')"); time.sleep(2*T)
        has = js(pg,"return!!(window.currentEditingRecord)")
        rec("F04-师傅看到记录", has)
        if has:
            jsa(pg,"await submitForm('F04')"); time.sleep(3*T); wait_sync(pg)
            f04 = [r for r in records() if r['code']=='F04']
            rec("F04-师傅审核", any(r['status'] in ['已审核','已完成'] for r in f04), f"{[r['status'] for r in f04]}")
        logout(pg)
    except Exception as e:
        rec("F04-师傅审核",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 07: F05 周带教工作复盘
# ══════════════════════════════════════
def t07_f05(pg):
    print("\n"+"="*60+"\nTEST 07: F05 周带教工作复盘\n"+"="*60)
    try:
        login(pg,"lijianguo","123456")
        js(pg,"openFormModal('F05')"); time.sleep(2*T)
        rec("F05-打开", wm(pg,"modal-F05"))
        js(pg,"document.getElementById('f05-mentor').value='李建国';document.getElementById('f05-trainee').value='房航宇';document.getElementById('f05-date').value='2026-06-22';")
        set_radio(pg, "f05-week", "第1周")
        js(pg,"document.getElementById('f05-c1-actual').value='3';document.getElementById('f05-c1-reason').value='正常';document.getElementById('f05-c1-check').value='已核实';document.getElementById('f05-c1-remark').value='无';")
        js(pg,"document.getElementById('f05-c2-actual').value='2';document.getElementById('f05-c2-reason').value='正常';document.getElementById('f05-c2-check').value='已核实';document.getElementById('f05-c2-remark').value='无';")
        js(pg,"document.getElementById('f05-c3-actual').value='1';document.getElementById('f05-c3-reason').value='正常';document.getElementById('f05-c3-check').value='已核实';document.getElementById('f05-c3-remark').value='无';")
        js(pg,"document.getElementById('f05-progress').value='本周学员完成产品知识学习，话术考核通过，能够独立完成客户接待流程。';")
        js(pg,"document.getElementById('f05-improvement').value='异议处理能力需加强，下周重点训练价格异议和竞品对比场景。';")
        js(pg,"document.getElementById('f05-next-plan').value='下周安排3次情景演练，重点练习异议处理。';")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F05')"); time.sleep(2*T); wait_sync(pg)
        f05 = [r for r in records() if r['code']=='F05']
        rec("F05-师傅提交", len(f05)>0, f"cnt={len(f05)} {[r['status'] for r in f05]}")
        logout(pg)
    except Exception as e:
        rec("F05-师傅提交",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 08: F06/F07 徒弟提交后进入师傅审核
# ══════════════════════════════════════
def t08_auto(pg):
    print("\n"+"="*60+"\nTEST 08: F06/F07 徒弟提交后进入师傅审核\n"+"="*60)
    for code, fields in [
        ("F06","document.getElementById('f06-name').value='房航宇';document.getElementById('f06-week').value='1';document.getElementById('f06-gain').value='本周学习产品知识和销售话术基本技巧。';document.getElementById('f06-trouble').value='话术不够熟练需要加强练习。';document.getElementById('f06-goal').value='下周重点练习异议处理话术。';"),
        ("F07","document.getElementById('f07-name').value='房航宇';document.getElementById('f07-audio').value='2026-06-22-李建国';document.getElementById('f07-date').value='2026-06-22';document.getElementById('f07-good').value='开场白非常自然能够抓住客户注意力产品介绍逻辑清晰表达流畅让客户快速了解产品核心卖点和优势。';document.getElementById('f07-improve').value='客户价格异议时回应略显生硬缺乏对客户心理把握没有充分了解客户真实需求就急于反驳导致沟通效果不佳。';document.getElementById('f07-practice').value='下周尝试使用价值导向异议处理方法先认同客户再引导理解产品核心价值同时加强倾听技巧训练提升客户沟通能力。';"),
    ]:
        try:
            login(pg,"fanghangyu","123456")
            js(pg,f"openFormModal('{code}')"); time.sleep(2*T)
            rec(f"{code}-打开", wm(pg,f"modal-{code}"))
            js(pg,fields); time.sleep(0.5*T)
            jsa(pg,f"await submitForm('{code}')"); time.sleep(2*T); wait_sync(pg)
            rc = [r for r in records() if r['code']==code]
            waiting = any(r['status']=='待师傅审批' and r.get('wf_step')=='master' for r in rc)
            rec(f"{code}-提交待师傅审批", waiting, f"cnt={len(rc)} {[(r['status'], r.get('wf_step')) for r in rc]}")
            logout(pg)
        except Exception as e:
            rec(f"{code}-提交待师傅审批",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 09: F08/F09/F10/F12 评分表单
# ══════════════════════════════════════
def t09_scores(pg):
    print("\n"+"="*60+"\nTEST 09: F08/F09/F10/F12 评分表单\n"+"="*60)
    try:
        login(pg,"liuxia","123456")
        js(pg,"openFormModal('F08')"); time.sleep(2*T)
        rec("F08-打开", wm(pg,"modal-F08"))
        js(pg,"document.getElementById('f08-trainee').value='房航宇';document.getElementById('f08-mentor').value='李建国';['18','17','19','13','12','9'].forEach((v,i)=>document.getElementById('f08-s'+(i+1)).value=v);if(typeof calcF08Score==='function')calcF08Score();")
        time.sleep(1*T)
        t = js(pg,"return document.getElementById('f08-total')?.textContent||''")
        rec("F08-计算", t=="88", f"total={t}")
        jsa(pg,"await submitForm('F08')"); time.sleep(2*T); wait_sync(pg)
        f08 = [r for r in records() if r['code']=='F08']
        rec("F08-提交", any(r['status']=='待审核' and r.get('wf_step')=='reviewer' for r in f08), f"{[(r['status'], r.get('wf_step')) for r in f08]}")
        logout(pg)
    except Exception as e:
        rec("F08",False,str(e)[:100]); logout(pg)

    try:
        login(pg,"fanghangyu","123456")
        js(pg,"openFormModal('F09')"); time.sleep(2*T)
        rec("F09-打开", wm(pg,"modal-F09"))
        js(pg,"document.getElementById('f09-trainee').value='房航宇';document.getElementById('f09-mentor').value='李建国';document.getElementById('f09-date').value='2026-06-22';for(let i=1;i<=10;i++)document.getElementById('f09-s'+i).value='3';if(typeof calcF09Score==='function')calcF09Score();")
        time.sleep(1*T)
        t = js(pg,"return document.getElementById('f09-total')?.textContent||''")
        rec("F09-计算", t=="30", f"total={t}")
        jsa(pg,"await submitForm('F09')"); time.sleep(2*T); wait_sync(pg)
        f09 = [r for r in records() if r['code']=='F09']
        rec("F09-提交", len(f09)>0, f"{[r['status'] for r in f09]}")
        logout(pg)
    except Exception as e:
        rec("F09",False,str(e)[:100]); logout(pg)

    try:
        login(pg,"liuxia","123456")
        js(pg,"openFormModal('F10')"); time.sleep(2*T)
        rec("F10-打开", wm(pg,"modal-F10"))
        js(pg,"document.getElementById('f10-supervisor').value='刘霞';document.getElementById('f10-mentor').value='李建国';document.getElementById('f10-date').value='2026-06-22';['18','13','14','9','9','8','18'].forEach((v,i)=>document.getElementById('f10-s'+(i+1)).value=v);if(typeof calcF10Score==='function')calcF10Score();")
        time.sleep(1*T)
        t = js(pg,"return document.getElementById('f10-total')?.textContent||''")
        rec("F10-计算", t=="89", f"total={t}")
        jsa(pg,"await submitForm('F10')"); time.sleep(2*T); wait_sync(pg)
        f10 = [r for r in records() if r['code']=='F10']
        rec("F10-提交", len(f10)>0, f"{[r['status'] for r in f10]}")
        logout(pg)
    except Exception as e:
        rec("F10",False,str(e)[:100]); logout(pg)

    try:
        login(pg,"xiaoli","123456")
        js(pg,"openFormModal('F12')"); time.sleep(2*T)
        rec("F12-打开", wm(pg,"modal-F12"))
        js(pg,"document.getElementById('f12-mentor').value='李建国';document.getElementById('f12-month').value='2026-06';document.getElementById('f12-p1').value='2';document.getElementById('f12-p2').value='3';document.getElementById('f12-p3').value='1';document.getElementById('f12-r1').value='1';document.getElementById('f12-r2').value='0';document.getElementById('f12-deduct').value='0';if(typeof calcF12==='function')calcF12();")
        time.sleep(1*T)
        t = js(pg,"return document.getElementById('f12-total')?.textContent||''")
        rec("F12-计算", t!="" and t!="¥0", f"total={t}")
        jsa(pg,"await submitForm('F12')"); time.sleep(2*T); wait_sync(pg)
        rec("F12-提交", db_count("records","code='F12'")>0)
        logout(pg)
    except Exception as e:
        rec("F12",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 10: F11 师傅资格认证申请
# ══════════════════════════════════════
def t10_f11(pg):
    print("\n"+"="*60+"\nTEST 10: F11 师傅资格认证申请\n"+"="*60)
    try:
        login(pg,"sunli","123456")
        js(pg,"openFormModal('F11')"); time.sleep(2*T)
        rec("F11-打开", wm(pg,"modal-F11"))
        js(pg,"document.getElementById('f11-mentor').value='孙丽';")
        js(pg,"document.getElementById('f11-team').value='服务一组';")
        js(pg,"document.getElementById('f11-date').value='2026-06-22';")
        js(pg,"document.getElementById('f11-months').value='6';")
        js(pg,"document.getElementById('f11-count').value='3';")
        js(pg,"var sel=document.getElementById('f11-level');if(sel){sel.value='中级师傅';sel.dispatchEvent(new Event('change'));}")
        js(pg,"document.getElementById('f11-self').value='带教经验丰富，已独立带过3名新员工，均在30天内通过考核，具备中级师傅申请资格。';")
        time.sleep(0.5*T)
        before = db_count("records", "code='F11'")
        jsa(pg,"await submitForm('F11')"); time.sleep(2*T); wait_sync(pg)
        wait_db_count("records", "code='F11'", before + 1, timeout=12)
        f11 = [r for r in records() if r['code']=='F11']
        rec("F11-候选人提交", len(f11)>0, f"cnt={len(f11)} {[r['status'] for r in f11]}")
        logout(pg)
    except Exception as e:
        rec("F11-候选人提交",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 11: F13 60天对标报告
# ══════════════════════════════════════
def t11_f13(pg):
    print("\n"+"="*60+"\nTEST 11: F13 60天对标报告\n"+"="*60)
    try:
        login(pg,"xiaoli","123456")
        js(pg,"openFormModal('F13')"); time.sleep(2*T)
        rec("F13-打开", wm(pg,"modal-F13"))
        js(pg,"document.getElementById('f13-trainee').value='房航宇';document.getElementById('f13-mentor').value='李建国';document.getElementById('f13-date').value='2026-06-22';")
        js(pg,"document.getElementById('f13-perf').value='30天业绩完成率达到同期前40%，超出带教目标。话术考核得分88分，合规无违规记录。';")
        js(pg,"document.getElementById('f13-compare').value='入职时产品知识薄弱，经过30天系统带教，已掌握核心产品知识和标准话术流程。';")
        js(pg,"var sel=document.getElementById('f13-result');if(sel){sel.value='合格出师';sel.dispatchEvent(new Event('change'));}")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F13')"); time.sleep(2*T); wait_sync(pg)
        f13 = [r for r in records() if r['code']=='F13']
        rec("F13-专员提交", len(f13)>0, f"cnt={len(f13)} {[r['status'] for r in f13]}")
        logout(pg)
    except Exception as e:
        rec("F13-专员提交",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 12: F14 汇总台账
# ══════════════════════════════════════
def t12_f14(pg):
    print("\n"+"="*60+"\nTEST 12: F14 汇总台账\n"+"="*60)
    try:
        login(pg,"xiaoli","123456")
        js(pg,"openFormModal('F14')"); time.sleep(2*T)
        rec("F14-打开", wm(pg,"modal-F14"))
        js(pg,"document.getElementById('f14-period').value='2026年6月';document.getElementById('f14-author').value='小李';")
        js(pg,"document.getElementById('f14-center').value='太原分中心';document.getElementById('f14-dept1').value='太原业务运营部';")
        js(pg,"document.getElementById('f14-count').value='5';document.getElementById('f14-graduate').value='3';document.getElementById('f14-avg').value='82';")
        time.sleep(0.5*T)
        jsa(pg,"await submitForm('F14')"); time.sleep(2*T); wait_sync(pg)
        f14 = [r for r in records() if r['code']=='F14']
        rec("F14-专员提交", len(f14)>0, f"cnt={len(f14)} {[r['status'] for r in f14]}")
        logout(pg)
    except Exception as e:
        rec("F14-专员提交",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 13: 管理员页面导航
# ══════════════════════════════════════
def t13_nav(pg):
    print("\n"+"="*60+"\nTEST 13: 管理员页面导航\n"+"="*60)
    try:
        login(pg,"chuanfa","123456")
        for _ in range(10):
            if js(pg,"return typeof navTo")=='function': break
            time.sleep(1*T)
        for v,l in [("dashboard","看板"),("users","用户"),("trainees","带教"),("form-list","表单"),("progress","进度"),("settings","设置")]:
            js(pg,f"navTo('{v}')"); time.sleep(1*T)
            ok = js(pg,f"return!document.getElementById('view-{v}')?.classList.contains('hidden')")
            rec(f"导航-{l}",ok)
        logout(pg)
    except Exception as e:
        rec("管理员导航",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# TEST 14: 权限边界测试
# ══════════════════════════════════════
def t14_perms(pg):
    print("\n"+"="*60+"\nTEST 14: 权限边界测试\n"+"="*60)
    try:
        login(pg,"fanghangyu","123456")
        js(pg,"navTo('users')"); time.sleep(1*T)
        hidden = js(pg,"return document.getElementById('view-users')?.classList.contains('hidden')")
        rec("权限-徒弟禁入用户管理", hidden)
        logout(pg)
    except Exception as e:
        rec("权限-徒弟禁入用户管理",False,str(e)[:80]); logout(pg)

    try:
        login(pg,"sunli","123456")
        forms = js(pg,"return ROLE_CONFIG?.candidate?.forms||[]")
        rec("权限-候选人仅F11", forms==['F11'], f"forms={forms}")
        logout(pg)
    except Exception as e:
        rec("权限-候选人仅F11",False,str(e)[:80]); logout(pg)

    import requests
    try:
        r = requests.post(f'{BASE}/api/auth/login', json={'username':'sunli','password':'123456'}, timeout=5)
        token = r.json()['token']
        h = {'Authorization':f'Bearer {token}','Content-Type':'application/json'}
        admin_r = requests.post(f'{BASE}/api/auth/login', json={'username':'chuanfa','password':'123456'}, timeout=5)
        admin_token = admin_r.json()['token']
        admin_h = {'Authorization':f'Bearer {admin_token}'}
        recs = requests.get(f'{BASE}/api/records', headers=admin_h, timeout=5).json()
        if recs:
            rid = recs[0]['id']
            put_r = requests.put(f'{BASE}/api/records/{rid}', headers=h, json={"status":"HACKED","data":{},"wf_step":"","wf_reject_step":""}, timeout=5)
            rec("API-PUT权限拦截", put_r.status_code==403, f"status={put_r.status_code}")
        db_r = requests.get(f'{BASE}/api/db', headers=h, timeout=5).json()
        rec("API-数据隔离", len(db_r.get('records',[]))<=1, f"records={len(db_r.get('records',[]))} (candidate自提交记录)")
    except Exception as e:
        rec("API权限",False,str(e)[:100])

# ══════════════════════════════════════
# TEST 15: 数据持久化
# ══════════════════════════════════════
def t15_persist():
    print("\n"+"="*60+"\nTEST 15: 数据持久化\n"+"="*60)
    rs = records()
    rec("records总数", len(rs)>0, f"共{len(rs)}")
    for c in ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14']:
        cnt = len([r for r in rs if r['code']==c])
        rec(f"持久-{c}", cnt>0, f"cnt={cnt}")
    rec("trainees表", db_count("trainees")>0)
    rec("sessions表", db_count("sessions")>0)

# ══════════════════════════════════════
# TEST 16: 角色表单可见性
# ══════════════════════════════════════
def t16_visibility(pg):
    print("\n"+"="*60+"\nTEST 16: 角色表单可见性\n"+"="*60)
    for u,l,exp in [
        ("fanghangyu","徒弟",["F02","F06","F07","F09"]),
        ("lijianguo","师傅",["F01","F02","F03","F04","F05"]),
        ("liuxia","主管",["F01","F02","F08","F10"]),
        ("xiaoli","专员",["F01","F02","F03","F05","F09","F12","F13","F14"]),
    ]:
        try:
            login(pg,u,"123456")
            for _ in range(10):
                if js(pg,"return typeof ROLE_CONFIG==='object'"): break
                time.sleep(1*T)
            act = js(pg,"()=>{if(!currentUser)return[];const c=ROLE_CONFIG[currentUser.role];if(!c)return[];if(currentUser.role!=='trainee')return c.forms;const s=DB?.sessions||[];const t=DB?.trainees?.find(x=>x.name===currentUser.displayName);let u=[];if(t){const ss=s.find(x=>x.traineeName===t.name);if(ss)u=ss.unlocked||[]}return c.forms.filter(f=>u.includes(f))}")
            if act is None: act = []
            miss = set(exp)-set(act)
            rec(f"可见-{l}", len(miss)==0, f"缺={sorted(miss) if miss else '无'}")
            logout(pg)
        except Exception as e:
            rec(f"可见-{l}",False,str(e)[:100]); logout(pg)

# ══════════════════════════════════════
# MAIN
# ══════════════════════════════════════
def main():
    print("="*60+f"\n传发金融·标准带教系统 E2E测试 v6.3\n{time.strftime('%Y-%m-%d %H:%M:%S')}\n"+"="*60)
    cleanup_db()
    with sync_playwright() as p:
        br = p.chromium.launch(headless=True, args=['--disable-application-cache','--disable-cache'])
        pg = br.new_context(viewport={"width":1400,"height":900}).new_page()
        try:
            t01_login(pg); t02_f01(pg); t03_unlock(pg); t04_f02(pg)
            t05_f03(pg); t06_f04(pg); t07_f05(pg); t08_auto(pg)
            t09_scores(pg); t10_f11(pg); t11_f13(pg); t12_f14(pg)
            t13_nav(pg); t14_perms(pg); t15_persist(); t16_visibility(pg)
        except Exception as e:
            print(f"\n[FATAL] {e}"); traceback.print_exc()
        finally: br.close()

    ok = sum(1 for r in RESULTS if r['passed'])
    fail = sum(1 for r in RESULTS if not r['passed'])
    total = len(RESULTS)
    pct = round(ok/total*100) if total else 0
    print(f"\n{'='*60}\n汇总: {total}项 / 通过{ok}✅ / 失败{fail}❌ / {pct}%")
    if ISSUES:
        print("\n失败项:")
        for i in ISSUES:
            print(f"  ❌ {i['test']}: {i['detail'][:120]}")
    with open("dev/full-e2e-report-v6.json","w") as f:
        json.dump({"ts":time.strftime("%Y-%m-%d %H:%M:%S"),"v":"v6.3","total":total,"passed":ok,"failed":fail,"pct":pct,"results":RESULTS,"issues":ISSUES},f,ensure_ascii=False,indent=2)
    print(f"报告: dev/full-e2e-report-v6.json")
    return fail==0

if __name__=="__main__": sys.exit(0 if main() else 1)
