const { chromium } = require('playwright');
const crypto = require('crypto');

const BASE = process.env.BASE_URL || 'http://0.0.0.0:3000';
const username = `local_only_${Date.now()}`;
const TEST_PASSWORD = crypto.randomBytes(18).toString('base64url');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', msg => logs.push(`[${msg.type()}] ${msg.text()}`));

  // 阻断外部 CDN，避免内网页面加载被 tailwind/jsdelivr 卡住，复现只依赖本地业务脚本。
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('cdn.tailwindcss.com') || url.includes('cdn.jsdelivr.net')) return route.abort();
    return route.continue();
  });
  await page.goto(BASE, { waitUntil: 'commit', timeout: 10000 });
  await page.waitForSelector('#page-login', { timeout: 10000 });

  // 模拟生产浏览器状态：localStorage 有管理员登录态和本地用户缓存，但 sessionStorage 没有 JWT token。
  await page.evaluate(() => {
    sessionStorage.removeItem('zf_api_token');
    localStorage.setItem('zf_auth', '1');
    localStorage.setItem('zf_user', JSON.stringify({
      role: 'admin', username: 'admin', displayName: '管理员', userId: 'admin1', config: { label: '系统管理员', forms: [] }
    }));
    localStorage.setItem('zf_users', JSON.stringify([
      { id: 'admin1', username: 'admin', name: '管理员', role: 'admin', status: 'active', password: 'sha256:dummy' }
    ]));
    localStorage.setItem('zf_trainees', '[]');
    localStorage.setItem('zf_records', '[]');
    localStorage.setItem('zf_sessions', '[]');
  });

  await page.reload({ waitUntil: 'commit', timeout: 10000 });
  await page.waitForTimeout(1200);

  const state = await page.evaluate(() => ({
    isLoginHidden: document.getElementById('page-login')?.classList.contains('hidden'),
    isAppVisible: !document.getElementById('page-app')?.classList.contains('hidden'),
    currentUser: window.currentUser || null,
    hasToken: !!sessionStorage.getItem('zf_api_token'),
    apiAvailable: !!(window.apiAdapter && window.apiAdapter.isAvailable),
  }));

  // 给 saveUser 所需输入赋值，直接调用业务函数，不依赖手工点击。
  const result = await page.evaluate(async ({ username, testPassword }) => {
    const ids = {
      'u-name': '本地假用户',
      'u-username': username,
      'u-pwd': testPassword,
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
    const localUsers = JSON.parse(localStorage.getItem('zf_users') || '[]');
    return {
      localCreated: localUsers.some(u => u.username === username),
      apiAvailable: !!(window.apiAdapter && window.apiAdapter.isAvailable),
      currentUser: window.currentUser || null,
    };
  }, { username, testPassword: TEST_PASSWORD });

  const loginResp = await page.evaluate(async ({ username, testPassword }) => {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: testPassword }),
    });
    const body = await resp.json().catch(() => ({}));
    return { status: resp.status, body };
  }, { username, testPassword: TEST_PASSWORD });

  console.log(JSON.stringify({ BASE, username, state, result, loginResp, logs: logs.slice(-10) }, null, 2));

  await browser.close();

  // 当前版本如果存在漏洞：localCreated=true 且 loginResp.status=401。
  // 修复后期望：生产无 token 不允许恢复为 app 或不允许 saveUser 本地创建。
  if (result.localCreated && loginResp.status === 401) {
    process.exit(2);
  }
}

main().catch(err => { console.error(err); process.exit(1); });
