#!/usr/bin/env python3
"""带教管理系统 UI端到端测试 - 按真实角色权限流程"""
from playwright.sync_api import sync_playwright
import time, subprocess, json

R = {}
def db_q(sql):
    r = subprocess.run(["mysql","-u","root","-proot123","--socket=/tmp/mysql.sock","daijiao_admin","-e",sql],
        capture_output=True, text=True)
    return r.stdout.strip()

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width":1400,"height":900})
    page.goto("http://localhost:3000")
    time.sleep(2)

    # === 徒弟: F01提交 ===
    print("="*60)
    print("[徒弟] 房航宇 - F01带教协议书")
    print("="*60)
    page.fill("#login-user", "fanghangyu")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b) b.click(); const m=document.getElementById('modal-first-pwd'); if(m) m.classList.add('hidden'); }")
    time.sleep(0.5)
    
    R["trainee_login"] = page.evaluate("() => !!window.currentUser")
    print(f"  登录: {R['trainee_login']}")
    
    # 检查徒弟可见表单
    visible_forms = page.evaluate("""() => {
        const forms = [];
        document.querySelectorAll('.role-form').forEach(el => {
            if(el.style.display !== 'none') forms.push(el.dataset.form);
        });
        return forms;
    }""")
    print(f"  可见表单: {visible_forms}")
    R["trainee_forms"] = set(visible_forms) == {"F01","F02","F06","F07","F09"}
    
    # 打开F01
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    R["F01_modal"] = page.evaluate("() => !document.getElementById('modal-F01').classList.contains('hidden')")
    
    # 填写F01
    page.evaluate("""() => {
        document.getElementById('f01-name').value = '房航宇';
        document.getElementById('f01-mentor').value = '李建国';
        document.getElementById('f01-supervisor').value = '刘霞';
        document.getElementById('f01-joindate').value = '2026-06-20';
        document.getElementById('f01-sign2').checked = true;
    }""")
    R["F01_fill"] = page.evaluate("() => document.getElementById('f01-name').value === '房航宇'")
    print(f"  F01填写: {R['F01_fill']}")
    
    # 提交F01
    page.evaluate("() => submitForm('F01')")
    time.sleep(2)
    R["F01_submit"] = page.evaluate("() => document.getElementById('modal-F01').classList.contains('hidden')")
    print(f"  F01提交: {R['F01_submit']}")
    page.screenshot(path="/tmp/ui_trainee_f01.png")
    
    # 徒弟填写F06新人心得
    page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")
    page.evaluate("() => openFormModal('F06')")
    time.sleep(1)
    R["F06_modal"] = page.evaluate("() => !document.getElementById('modal-F06').classList.contains('hidden')")
    if R["F06_modal"]:
        page.evaluate("""() => {
            document.getElementById('f06-name').value = '房航宇';
            document.getElementById('f06-week').value = '第1周';
            document.getElementById('f06-date').value = '2026-06-27';
        }""")
        R["F06_fill"] = page.evaluate("() => document.getElementById('f06-name').value === '房航宇'")
        print(f"  F06填写: {R['F06_fill']}")
    page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")

    # === 师傅: 审批F01 + F03-F05 ===
    print("\n" + "="*60)
    print("[师傅] 李建国 - 审批F01 + 填写F03-F05")
    print("="*60)
    page.evaluate("() => doLogout()")
    time.sleep(1)
    page.reload(); time.sleep(2)
    page.fill("#login-user", "lijianguo")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b) b.click(); const m=document.getElementById('modal-first-pwd'); if(m) m.classList.add('hidden'); }")
    time.sleep(0.5)
    
    R["master_login"] = page.evaluate("() => !!window.currentUser")
    master_forms = page.evaluate("""() => {
        const forms = [];
        document.querySelectorAll('.role-form').forEach(el => {
            if(el.style.display !== 'none') forms.push(el.dataset.form);
        });
        return forms;
    }""")
    print(f"  登录: {R['master_login']} 可见表单: {master_forms}")
    R["master_forms"] = set(master_forms) == {"F01","F02","F03","F04","F05","F09"}
    
    # 师傅打开F03
    page.evaluate("() => openFormModal('F03')")
    time.sleep(1)
    R["F03_modal"] = page.evaluate("() => !document.getElementById('modal-F03').classList.contains('hidden')")
    if R["F03_modal"]:
        page.evaluate("""() => {
            document.getElementById('f03-mentor').value = '李建国';
            document.getElementById('f03-trainee').value = '房航宇';
            document.getElementById('f03-date').value = '2026-06-20';
            document.getElementById('f03-session').value = '1';
        }""")
        R["F03_fill"] = page.evaluate("() => document.getElementById('f03-mentor').value === '李建国'")
        print(f"  F03填写: {R['F03_fill']}")
    page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")

    # === 主管: 审批F01 + F08/F10 ===
    print("\n" + "="*60)
    print("[主管] 刘霞 - F08/F10")
    print("="*60)
    page.evaluate("() => doLogout()")
    time.sleep(1)
    page.reload(); time.sleep(2)
    page.fill("#login-user", "liuxia")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b) b.click(); const m=document.getElementById('modal-first-pwd'); if(m) m.classList.add('hidden'); }")
    time.sleep(0.5)
    
    R["manager_login"] = page.evaluate("() => !!window.currentUser")
    mgr_forms = page.evaluate("""() => {
        const forms = [];
        document.querySelectorAll('.role-form').forEach(el => {
            if(el.style.display !== 'none') forms.push(el.dataset.form);
        });
        return forms;
    }""")
    print(f"  登录: {R['manager_login']} 可见表单: {mgr_forms}")
    R["manager_forms"] = set(mgr_forms) == {"F01","F02","F08","F10"}
    
    # 主管填写F10(7维度)
    page.evaluate("() => openFormModal('F10')")
    time.sleep(1)
    R["F10_modal"] = page.evaluate("() => !document.getElementById('modal-F10').classList.contains('hidden')")
    if R["F10_modal"]:
        f10_cnt = page.evaluate("""() => {
            let c=0; for(let i=1;i<=7;i++) if(document.getElementById('f10-s'+i)) c++; return c;
        }""")
        print(f"  F10维度: {f10_cnt}/7")
        R["F10_dims"] = f10_cnt == 7
        # 填写F10
        page.evaluate("""() => {
            document.getElementById('f10-supervisor').value = '刘霞';
            document.getElementById('f10-mentor').value = '李建国';
            document.getElementById('f10-s1').value = '18';
            document.getElementById('f10-s2').value = '13';
            document.getElementById('f10-s3').value = '14';
            document.getElementById('f10-s4').value = '9';
            document.getElementById('f10-s5').value = '9';
            document.getElementById('f10-s6').value = '8';
            document.getElementById('f10-s7').value = '18';
            calcF10Score();
        }""")
        time.sleep(0.5)
        f10_total = page.evaluate("() => document.getElementById('f10-total')?.textContent || ''")
        print(f"  F10总分: {f10_total} (expect 91)")
        R["F10_calc"] = f10_total == "91"
    page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")

    # === 专员: F08/F09/F12-F14 ===
    print("\n" + "="*60)
    print("[专员] 小李 - F08/F09/F12/F13/F14")
    print("="*60)
    page.evaluate("() => doLogout()")
    time.sleep(1)
    page.reload(); time.sleep(2)
    page.fill("#login-user", "xiaoli")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b) b.click(); const m=document.getElementById('modal-first-pwd'); if(m) m.classList.add('hidden'); }")
    time.sleep(0.5)
    
    R["trainer_login"] = page.evaluate("() => !!window.currentUser")
    tr_forms = page.evaluate("""() => {
        const forms = [];
        document.querySelectorAll('.role-form').forEach(el => {
            if(el.style.display !== 'none') forms.push(el.dataset.form);
        });
        return forms;
    }""")
    print(f"  登录: {R['trainer_login']} 可见表单: {tr_forms}")
    R["trainer_forms"] = set(tr_forms) == {"F01","F02","F08","F09","F10","F12","F13","F14"}
    
    # 专员填写F12激励核算
    page.evaluate("() => openFormModal('F12')")
    time.sleep(1)
    page.evaluate("""() => {
        document.getElementById('f12-p1').value = '2';
        document.getElementById('f12-p2').value = '3';
        document.getElementById('f12-p3').value = '1';
        document.getElementById('f12-r1').value = '1';
        document.getElementById('f12-r2').value = '0';
        document.getElementById('f12-deduct').value = '0';
        calcF12();
    }""")
    time.sleep(0.5)
    f12_total = page.evaluate("() => document.getElementById('f12-total')?.textContent || ''")
    print(f"  F12激励: {f12_total}")
    R["F12_calc"] = f12_total != "" and f12_total != "¥0"
    page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")

    # F13/F14模态框
    for code in ["F13","F14"]:
        page.evaluate(f"() => openFormModal('{code}')")
        time.sleep(0.5)
        R[f"{code}_modal"] = page.evaluate(f"() => !document.getElementById('modal-{code}').classList.contains('hidden')")
        print(f"  {code} modal: {R[f'{code}_modal']}")
        page.evaluate("() => { document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden')); }")

    page.screenshot(path="/tmp/ui_final.png")
    browser.close()

# DB
db_data = db_q("SELECT code,status,wf_step,trainee_name FROM records ORDER BY code;")
print("\n" + "="*60)
print("[DB] Records")
print("="*60)
print(db_data)

# Summary
print("\n" + "="*60)
print("UI E2E Results (by role)")
print("="*60)
for k,v in sorted(R.items()):
    print(f"  {k}: {'PASS' if v else 'FAIL'}")
ok = sum(1 for v in R.values() if v)
print(f"\nTotal: {ok}/{len(R)}")
