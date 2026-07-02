#!/usr/bin/env python3
"""Deep workflow probe for daijiao-admin.

Run after dev/full-e2e-test-v6.py. It uses a real Chromium page to approve all
pending workflow records through the app's own review functions, then verifies
final DB state and JSON field completeness.
"""
import json
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = "http://localhost:3000"
MYSQL = ["mysql", "-u", "root", "-proot123", "--socket=/tmp/mysql.sock", "daijiao_admin", "-N", "-B"]


def run_sql(sql: str) -> str:
    result = subprocess.run(MYSQL + ["-e", sql], capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()


def login(page, username: str, password: str = "123456"):
    page.goto(f"{BASE}?deep={username}-{int(time.time()*1000)}", wait_until="networkidle", timeout=30000)
    page.fill("#login-user", username)
    page.fill("#login-pass", password)
    page.click("button[onclick='doLogin()'], .login-btn")
    page.wait_for_timeout(2500)
    page.evaluate("""() => {
      document.getElementById('first-pwd-skip-btn')?.click();
      document.getElementById('modal-first-pwd')?.classList.add('hidden');
    }""")
    page.wait_for_timeout(800)


def logout(page):
    try:
        page.evaluate("() => { localStorage.clear(); sessionStorage.clear(); }")
    except Exception:
        pass


def approve_code(page, code: str) -> dict:
    return page.evaluate("""async (code) => {
      DB = loadData();
      const rec = DB.records.find(r => r.code === code && r.wfStep && r.wfStep !== 'completed' && !['已完成','已审核'].includes(r.status));
      if (!rec) return {code, skipped: true, reason: 'no pending record'};
      if (!canUserApproveStep(rec.code, rec.wfStep, rec)) {
        const step = getWorkflowStep(rec.code, rec.wfStep);
        return {code, id: rec.id, passed: false, reason: 'not approver', wfStep: rec.wfStep, need: step?.role, current: currentUser?.role};
      }
      document.getElementById('review-action-type').value = 'approve';
      document.getElementById('review-record-id').value = rec.id;
      document.getElementById('review-comment-input').value = '部署前深度审计通过';
      await submitReview();
      const ok = await waitForSync(8000);
      await new Promise(r => setTimeout(r, 500));
      DB = loadData();
      const updated = DB.records.find(r => r.id === rec.id);
      return {code, id: rec.id, passed: !!ok && updated?.wfStep === 'completed' && ['已完成','已审核'].includes(updated?.status), syncOk: ok, status: updated?.status, wfStep: updated?.wfStep};
    }""", code)


def key_check() -> list[dict]:
    sql = """
SELECT code,status,wf_step,submitter_name,reviewer,JSON_KEYS(data)
FROM records ORDER BY code, submit_time;
"""
    rows = run_sql(sql).splitlines()
    checks = []
    required = {
        "F09": [f"s{i}" for i in range(1, 11)],
        "F10": [f"s{i}" for i in range(1, 8)],
        "F14": ["period", "author", "count", "graduate", "avg"],
    }
    for line in rows:
        parts = line.split("\t")
        if len(parts) < 6:
            continue
        code, status, wf_step, submitter, reviewer, keys_raw = parts
        try:
            keys = set(json.loads(keys_raw or "[]"))
        except Exception:
            keys = set()
        missing = [k for k in required.get(code, []) if k not in keys]
        illegal_pending = bool(wf_step and wf_step not in ("completed",) and status in ("已完成", "已审核"))
        checks.append({
            "code": code,
            "status": status,
            "wf_step": wf_step,
            "submitter": submitter,
            "reviewer": reviewer,
            "missing_keys": missing,
            "illegal_pending": illegal_pending,
            "passed": not missing and not illegal_pending,
        })
    return checks


def main() -> int:
    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1400, "height": 900})
        try:
            login(page, "lijianguo")
            for code in ["F06", "F07"]:
                results.append(approve_code(page, code))
            logout(page)

            login(page, "xiaoli")
            for code in ["F03", "F05", "F08", "F09", "F10", "F12", "F13", "F14"]:
                results.append(approve_code(page, code))
            logout(page)
        finally:
            browser.close()

    checks = key_check()
    passed = all(r.get("passed", True) or r.get("skipped") for r in results) and all(c["passed"] for c in checks)
    payload = {
        "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
        "workflow_approvals": results,
        "db_checks": checks,
        "passed": passed,
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
