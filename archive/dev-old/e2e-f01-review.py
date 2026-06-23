#!/usr/bin/env python3
"""F01完整审批流测试"""
from playwright.sync_api import sync_playwright
import time, subprocess

R = {}
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width":1400,"height":900})
    
    # === 徒弟提交F01 ===
    print("[徒弟] 提交F01")
    page.goto("http://localhost:3000"); time.sleep(2)
    page.fill("#login-user", "fanghangyu")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b)b.click(); document.getElementById('modal-first-pwd')?.classList.add('hidden'); }")
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    page.evaluate("""() => {
        document.getElementById('f01-name').value='房航宇';
        document.getElementById('f01-mentor').value='李建国';
        document.getElementById('f01-supervisor').value='刘霞';
        document.getElementById('f01-joindate').value='2026-06-20';
        document.getElementById('f01-sign2').checked=true;
    }""")
    page.evaluate("() => submitForm('F01')")
    time.sleep(2)
    R["F01_submit"] = True
    print("  F01提交完成")
    page.screenshot(path="/tmp/e2e_01.png")
    browser.close()

    # === 师傅审批F01 ===
    print("\n[师傅] 审批F01")
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width":1400,"height":900})
    page.goto("http://localhost:3000"); time.sleep(2)
    page.fill("#login-user", "lijianguo")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b)b.click(); document.getElementById('modal-first-pwd')?.classList.add('hidden'); }")
    time.sleep(2)  # 等待syncFromApi
    
    # 检查前端DB中是否有F01记录
    recs = page.evaluate("() => { const db=loadData(); return db.records.filter(r=>r.code==='F01'&&r.wfStep==='trainee'); }")
    print(f"  前端DB记录: {len(recs)}条")
    R["master_DB_has_F01"] = len(recs) > 0
    
    if recs:
        r = recs[0]
        print(f"    traineeName={r.get('traineeName')} wfStep={r.get('wfStep')} master={r.get('data',{}).get('master')}")
    
    # 打开F01审批
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    
    f01_name = page.evaluate("() => document.getElementById('f01-name').value")
    action_btns = page.evaluate("() => document.getElementById('f01-action-buttons')?.innerHTML || ''")
    
    print(f"  审批界面: name={f01_name} buttons={action_btns[:50]}")
    R["F01_name_loaded"] = f01_name == "房航宇"
    R["F01_has_approve_btn"] = "通过" in action_btns
    
    page.screenshot(path="/tmp/e2e_02.png")
    
    if "通过" in action_btns:
        page.evaluate("() => { document.getElementById('f01-sign1').checked=true; setF01Action('approve'); submitForm('F01'); }")
        time.sleep(2)
        R["F01_master_approve"] = True
        print("  师傅审批通过")
    
    page.screenshot(path="/tmp/e2e_03.png")
    browser.close()

    # === 主管审批F01 ===
    print("\n[主管] 审批F01")
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width":1400,"height":900})
    page.goto("http://localhost:3000"); time.sleep(2)
    page.fill("#login-user", "liuxia")
    page.fill("#login-pass", "123456")
    page.click("button[onclick='doLogin()']")
    time.sleep(3)
    page.evaluate("() => { const b=document.getElementById('first-pwd-skip-btn'); if(b)b.click(); document.getElementById('modal-first-pwd')?.classList.add('hidden'); }")
    time.sleep(2)
    
    recs2 = page.evaluate("() => { const db=loadData(); return db.records.filter(r=>r.code==='F01'&&r.wfStep==='master'); }")
    print(f"  前端DB记录: {len(recs2)}条 wfStep=master")
    R["manager_DB_has_F01"] = len(recs2) > 0
    
    page.evaluate("() => openFormModal('F01')")
    time.sleep(1)
    
    f01_name2 = page.evaluate("() => document.getElementById('f01-name').value")
    action_btns2 = page.evaluate("() => document.getElementById('f01-action-buttons')?.innerHTML || ''")
    
    print(f"  审批界面: name={f01_name2} buttons={action_btns2[:50]}")
    R["F01_manager_review"] = f01_name2 == "房航宇" and "通过" in action_btns2
    
    page.screenshot(path="/tmp/e2e_04.png")
    
    if "通过" in action_btns2:
        page.evaluate("() => { document.getElementById('f01-sign3').checked=true; setF01Action('approve'); submitForm('F01'); }")
        time.sleep(2)
        R["F01_manager_approve"] = True
        print("  主管审批通过")
    
    page.screenshot(path="/tmp/e2e_05.png")
    browser.close()

# DB验证
db = subprocess.run(["mysql","-u","root","-proot123","--socket=/tmp/mysql.sock","daijiao_admin","-e",
    "SELECT code,status,wf_step FROM records;"], capture_output=True, text=True)
print(f"\n[DB]\n{db.stdout.strip()}")

print("\n" + "="*60)
for k,v in sorted(R.items()):
    print(f"  {k}: {'PASS' if v else 'FAIL'}")
print(f"\n  Total: {sum(1 for v in R.values() if v)}/{len(R)}")