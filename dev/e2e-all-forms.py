#!/usr/bin/env python3
"""F01-F14 E2E test - correct roles"""
from playwright.sync_api import sync_playwright
import time, subprocess

R = {}

def check_db():
    r = subprocess.run(["mysql","-u","root","-proot123","--socket=/tmp/mysql.sock","daijiao_admin","-e",
        "SELECT id,code,status,wf_step FROM records ORDER BY code;"], capture_output=True, text=True)
    return r.stdout.strip()

def login(page, user, pwd):
    page.goto("http://localhost:3000"); time.sleep(2)
    page.fill("#login-user", user)
    page.fill("#login-pass", pwd)
    page.click("button[onclick='doLogin()']")
    time.sleep(5)
    page.evaluate("() => { document.getElementById('first-pwd-skip-btn')?.click(); document.getElementById('modal-first-pwd')?.classList.add('hidden'); }")
    time.sleep(2)

def open_and_check(browser, user, pwd, code):
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, user, pwd)
    page.evaluate(f"() => openFormModal('{code}')")
    time.sleep(0.5)
    vis = page.evaluate(f"() => !document.getElementById('modal-{code}').classList.contains('hidden')")
    page.close()
    return vis

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    
    # F01 complete flow
    print("[F01] Complete flow")
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "fanghangyu", "123456")
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    page.evaluate("() => { document.getElementById('f01-name').value='房航宇'; document.getElementById('f01-mentor').value='李建国'; document.getElementById('f01-supervisor').value='刘霞'; document.getElementById('f01-joindate').value='2026-06-20'; document.getElementById('f01-sign2').checked=true; }")
    page.evaluate("async () => await submitForm('F01')")
    time.sleep(6); page.close()
    
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "lijianguo", "123456")
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    if page.evaluate("() => document.getElementById('f01-name').value") == "房航宇":
        page.evaluate("async () => { document.getElementById('f01-sign1').checked=true; setF01Action('approve'); await submitForm('F01'); }")
        time.sleep(6)
    page.close()
    
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "liuxia", "123456")
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    if page.evaluate("() => document.getElementById('f01-name').value") == "房航宇":
        page.evaluate("async () => { document.getElementById('f01-sign3').checked=true; setF01Action('approve'); await submitForm('F01'); }")
        time.sleep(6)
    page.close()
    
    db = check_db()
    R["F01_complete"] = "已完成" in db
    print(f"  F01: {'PASS' if R['F01_complete'] else 'FAIL'}")

    # F03 徒弟提交(modal) + 师傅审核
    print("\n[F03] Trainee modal + submit")
    R["F03_modal"] = open_and_check(browser, "fanghangyu", "123456", "F03")
    print(f"  F03 trainee modal: {R['F03_modal']}")
    
    R["F03_master_modal"] = open_and_check(browser, "lijianguo", "123456", "F03")
    print(f"  F03 master modal: {R['F03_master_modal']}")

    # F04-F07 modals
    print("\n[F04-F07] Modals")
    for code in ["F04","F05","F06","F07"]:
        R[f"{code}_trainee"] = open_and_check(browser, "fanghangyu", "123456", code)
        R[f"{code}_master"] = open_and_check(browser, "lijianguo", "123456", code)
        print(f"  {code}: trainee={R[code+'_trainee']} master={R[code+'_master']}")

    # F08 话术评分卡
    print("\n[F08] Score card (6 dims)")
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "liuxia", "123456")
    page.evaluate("() => openFormModal('F08')")
    time.sleep(1)
    R["F08_modal"] = page.evaluate("() => !document.getElementById('modal-F08').classList.contains('hidden')")
    f08_cnt = page.evaluate("() => { let c=0; for(let i=1;i<=6;i++) if(document.getElementById('f08-s'+i)) c++; return c; }")
    R["F08_dims"] = f08_cnt == 6
    if R["F08_modal"]:
        page.evaluate("() => { document.getElementById('f08-trainee').value='房航宇'; document.getElementById('f08-mentor').value='李建国'; document.getElementById('f08-s1').value='18'; document.getElementById('f08-s2').value='17'; document.getElementById('f08-s3').value='19'; document.getElementById('f08-s4').value='13'; document.getElementById('f08-s5').value='12'; document.getElementById('f08-s6').value='9'; calcF08Score(); }")
        time.sleep(0.5)
        f08t = page.evaluate("() => document.getElementById('f08-total')?.textContent || ''")
        R["F08_calc"] = f08t == "88"
        print(f"  F08: modal={R['F08_modal']} dims={f08_cnt} calc={f08t} {'PASS' if R['F08_calc'] else 'FAIL'}")
    page.close()

    # F09 徒弟评师傅
    print("\n[F09] Trainee rates master (10 dims)")
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "fanghangyu", "123456")
    page.evaluate("() => openFormModal('F09')")
    time.sleep(1)
    R["F09_modal"] = page.evaluate("() => !document.getElementById('modal-F09').classList.contains('hidden')")
    f09_cnt = page.evaluate("() => { let c=0; for(let i=1;i<=10;i++) if(document.getElementById('f09-s'+i)) c++; return c; }")
    R["F09_dims"] = f09_cnt == 10
    if R["F09_modal"]:
        page.evaluate("() => { document.getElementById('f09-trainee').value='房航宇'; document.getElementById('f09-mentor').value='李建国'; for(let i=1;i<=10;i++) { const el=document.getElementById('f09-s'+i); if(el) el.value='3'; } calcF09Score(); }")
        time.sleep(0.5)
        f09t = page.evaluate("() => document.getElementById('f09-total')?.textContent || ''")
        R["F09_calc"] = f09t == "30"
        print(f"  F09: modal={R['F09_modal']} dims={f09_cnt} calc={f09t} {'PASS' if R['F09_calc'] else 'FAIL'}")
    page.close()

    # F10 主管评师傅
    print("\n[F10] Manager rates master (7 dims)")
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "liuxia", "123456")
    page.evaluate("() => openFormModal('F10')")
    time.sleep(1)
    R["F10_modal"] = page.evaluate("() => !document.getElementById('modal-F10').classList.contains('hidden')")
    f10_cnt = page.evaluate("() => { let c=0; for(let i=1;i<=7;i++) if(document.getElementById('f10-s'+i)) c++; return c; }")
    R["F10_dims"] = f10_cnt == 7
    if R["F10_modal"]:
        page.evaluate("() => { document.getElementById('f10-supervisor').value='刘霞'; document.getElementById('f10-mentor').value='李建国'; document.getElementById('f10-s1').value='18'; document.getElementById('f10-s2').value='13'; document.getElementById('f10-s3').value='14'; document.getElementById('f10-s4').value='9'; document.getElementById('f10-s5').value='9'; document.getElementById('f10-s6').value='8'; document.getElementById('f10-s7').value='18'; calcF10Score(); }")
        time.sleep(0.5)
        f10t = page.evaluate("() => document.getElementById('f10-total')?.textContent || ''")
        R["F10_calc"] = f10t == "89"
        print(f"  F10: modal={R['F10_modal']} dims={f10_cnt} calc={f10t} {'PASS' if R['F10_calc'] else 'FAIL'}")
    page.close()

    # F11 师傅资格认证(candidate)
    print("\n[F11] Mentor certification (candidate)")
    R["F11_modal"] = open_and_check(browser, "sunli", "123456", "F11")
    print(f"  F11: modal={R['F11_modal']}")

    # F12 激励核算(trainer)
    print("\n[F12] Incentive calc (trainer)")
    page = browser.new_page(viewport={"width":1400,"height":900})
    login(page, "xiaoli", "123456")
    page.evaluate("() => openFormModal('F12')")
    time.sleep(1)
    R["F12_modal"] = page.evaluate("() => !document.getElementById('modal-F12').classList.contains('hidden')")
    R["F12_fields"] = page.evaluate("() => ['f12-mentor','f12-p1','f12-p2','f12-p3','f12-r1','f12-r2','f12-deduct'].every(id=>document.getElementById(id))")
    if R["F12_modal"]:
        page.evaluate("() => { document.getElementById('f12-p1').value='2'; document.getElementById('f12-p2').value='3'; document.getElementById('f12-p3').value='1'; document.getElementById('f12-r1').value='1'; document.getElementById('f12-r2').value='0'; document.getElementById('f12-deduct').value='0'; calcF12(); }")
        time.sleep(0.5)
        f12t = page.evaluate("() => document.getElementById('f12-total')?.textContent || ''")
        R["F12_calc"] = f12t != "" and f12t != "¥0"
        print(f"  F12: modal={R['F12_modal']} fields={R['F12_fields']} calc={f12t}")
    page.close()

    # F13/F14 modals(trainer)
    print("\n[F13-F14] Modals (trainer)")
    for code in ["F13","F14"]:
        R[f"{code}_modal"] = open_and_check(browser, "xiaoli", "123456", code)
        print(f"  {code}: modal={R[code+'_modal']}")

    browser.close()

print("\n" + "="*60)
print("F01-F14 Results")
print("="*60)
for k,v in sorted(R.items()):
    print(f"  {k}: {'PASS' if v else 'FAIL'}")
ok = sum(1 for v in R.values() if v)
print(f"\nTotal: {ok}/{len(R)}")
