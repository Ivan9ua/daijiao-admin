// tests/e2e/helpers.js — E2E 测试共享工具
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { BASE_URL, TEST_ACCOUNTS } = require('../setup');

function getJwtSecret() {
  var envContent = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8');
  return envContent.match(/JWT_SECRET=(.+)/)[1].trim();
}

var JWT_SECRET = getJwtSecret();

// JWT token 注入登录（不走表单，不消耗 rate limit）
async function loginViaToken(page, role) {
  var account = TEST_ACCOUNTS[role];
  var token = jwt.sign(
    { id: account.id, username: account.username, role: role, name: account.name },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  var userObj = {
    id: account.id,
    username: account.username,
    name: account.name,
    role: role,
    center: account.center || '',
    dept1: account.dept1 || '',
    dept2: account.dept2 || '',
    position: account.position || '',
    level: account.level || '',
    pwdChanged: true,
  };

  await page.goto(BASE_URL);
  await page.evaluate(
    function (args) {
      sessionStorage.setItem('zf_api_token', args.token);
      localStorage.setItem('zf_api_user', JSON.stringify(args.user));
      localStorage.setItem(
        'zf_user',
        JSON.stringify({
          username: args.user.username,
          role: args.user.role,
          displayName: args.user.name,
          config: {},
        })
      );
      localStorage.setItem('zf_auth', '1');
    },
    { token, user: userObj }
  );
  await page.reload();

  await page.waitForFunction(
    function () {
      var app = document.getElementById('page-app');
      return app && !app.classList.contains('hidden');
    },
    { timeout: 15000 }
  );

  return account;
}

// 等待 toast 消息
async function waitForToast(page, text, timeout) {
  timeout = timeout || 5000;
  await page.waitForFunction(
    function (t) {
      var toasts = document.querySelectorAll('.toast, [class*="toast"], [role="alert"]');
      for (var i = 0; i < toasts.length; i++) {
        if (toasts[i].textContent.includes(t)) return true;
      }
      return false;
    },
    text,
    { timeout: timeout }
  );
}

// 收集页面 JS 错误
function collectErrors(page) {
  var errors = [];
  page.on('pageerror', function (err) {
    errors.push(err.message);
  });
  return errors;
}

module.exports = {
  BASE_URL: BASE_URL,
  TEST_ACCOUNTS: TEST_ACCOUNTS,
  JWT_SECRET: JWT_SECRET,
  loginViaToken: loginViaToken,
  waitForToast: waitForToast,
  collectErrors: collectErrors,
};
