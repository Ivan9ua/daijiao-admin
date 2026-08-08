const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const username = `frontend_ok_${Date.now()}`;

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('cdn.tailwindcss.com') || url.includes('cdn.jsdelivr.net')) return route.abort();
    return route.continue();
  });
  await page.goto(BASE, { waitUntil: 'commit', timeout: 10000 });
  await page.waitForSelector('#page-login', { timeout: 10000 });
  await page.waitForTimeout(800);

  const result = await page.evaluate(async (username) => {
    const login = await window.apiAdapter.login('admin', '123456');
    if (!login || !login.success) return { step: 'admin-login', login };
    const user = login.user;
    window.currentUser = {
      role: user.role,
      username: user.username,
      displayName: user.name,
      userId: user.id,
      config: getEffectiveRoleConfig(user.role),
      orgCenter: user.center || '',
      orgDept1: user.dept1 || '',
      orgDept2: user.dept2 || '',
      orgPosition: user.position || '',
      orgLevel: user.level || '',
    };
    window.DB = await loadDataSafe();
    await syncFromApi().catch(() => {});

    const ids = {
      'u-name': '前端验证用户',
      'u-username': username,
      'u-pwd': '123456',
      'u-role': 'trainee',
      'u-team': '太原中心',
      'u-edit-id': '',
      'u-center': '太原中心',
      'u-dept1': '太原',
      'u-dept2': '资产保全管理',
      'u-position': '',
      'u-level': '',
      'u-master': '',
      'u-manager': '',
    };
    for (const [id, value] of Object.entries(ids)) {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement('input');
        el.id = id;
        document.body.appendChild(el);
      }
      el.value = value;
    }
    let status = document.querySelector('input[name="u-status"]:checked');
    if (!status) {
      status = document.createElement('input');
      status.type = 'radio';
      status.name = 'u-status';
      status.value = 'active';
      status.checked = true;
      document.body.appendChild(status);
    }

    await window.saveUser();
    const loginNew = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: '123456' }),
    });
    const loginNewBody = await loginNew.json().catch(() => ({}));
    return { step: 'done', status: loginNew.status, body: loginNewBody };
  }, username);

  // cleanup via admin token in browser
  await page.evaluate(async (username) => {
    try {
      const db = await window.apiAdapter.loadDB();
      const u = (db.users || []).find(x => x.username === username);
      if (u) await fetch('/api/users/' + u.id, { method: 'DELETE', headers: { 'Authorization': 'Bearer ' + sessionStorage.getItem('zf_api_token') } });
    } catch {}
  }, username);

  console.log(JSON.stringify({ BASE, username, result }, null, 2));
  await browser.close();
  if (result.status !== 200) process.exit(2);
}

main().catch(err => { console.error(err); process.exit(1); });
