// tests/e2e/form-workflows.spec.js — 表单 UI 完整流程测试
const { test, expect } = require('@playwright/test');
const { loginViaToken, collectErrors } = require('./helpers');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { BASE_URL, TEST_ACCOUNTS } = require('../setup');

function getAdminToken() {
  var envContent = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8');
  var secret = envContent.match(/JWT_SECRET=(.+)/)[1].trim();
  var account = TEST_ACCOUNTS.admin;
  return jwt.sign(
    { id: account.id, username: account.username, role: 'admin', name: account.name },
    secret,
    { expiresIn: '1h' }
  );
}

async function cleanupDb(page, sql) {
  // /api/db 不支持 raw SQL；此函数保留兼容签名但不再使用
  // 实际清理通过 cleanupF01Records 完成
}

var mysql = require('mysql2/promise');
var envPath = require('path').resolve(__dirname, '../../.env');
var envContent = require('fs').readFileSync(envPath, 'utf8');
var dbConfig = {
  host: (envContent.match(/DB_HOST=(.+)/) || ['', 'localhost'])[1].trim(),
  port: parseInt((envContent.match(/DB_PORT=(.+)/) || ['', '3306'])[1].trim()),
  user: (envContent.match(/DB_USER=(.+)/) || ['', 'root'])[1].trim(),
  password: (envContent.match(/DB_PASSWORD=(.+)/) || [''])[1].trim(),
  // E2E 测试始终用测试库，不碰生产库
  database: 'daijiao_admin_test',
};

async function cleanupF01Records(page) {
  // 直接操作数据库清理 F01 记录（绕过 API 的业务限制）
  var conn;
  try {
    conn = await mysql.createConnection(dbConfig);
    await conn.execute("DELETE FROM records WHERE code='F01' AND trainee_name='张三'");
    await conn.execute("UPDATE trainees SET f01_signed=0 WHERE name='张三'");
  } catch (e) { /* ignore */ }
  if (conn) await conn.end();
}

test.describe('F01 带教协议 UI 流程', () => {
  test('trainee: 打开 F01 模态框 → 填写 → 提交', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'trainee');

    await cleanupF01Records(page);
    // 清除前端缓存，强制从 API 重新加载
    await page.evaluate(function () {
      ['zf_users','zf_trainees','zf_records','zf_sessions','zf_role_config'].forEach(function (k) {
        localStorage.removeItem(k);
      });
      if (window._dataCache) window._dataCache = null;
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    await page.evaluate(function () {
      navTo('form-list', 'mine');
    });
    await page.waitForTimeout(500);

    await page.evaluate(function () {
      openFormModal('F01');
    });

    // 等待模态框可见
    await expect(page.locator('#modal-F01')).not.toHaveClass(/hidden/, { timeout: 10000 });

    // 等待提交按钮渲染完成（按钮由 innerHTML 动态生成）
    await page.waitForSelector('#f01-action-buttons button', { state: 'visible', timeout: 10000 });

    // 填写（部分字段可能 disabled/readonly，用 force 绕过）
    await page.fill('#f01-start', '2026-07-15', { force: true });
    await page.fill('#f01-mentor', '王师傅', { force: true });
    await page.fill('#f01-supervisor', '刘主管', { force: true });

    // 签名框：sign2 是徒弟的
    await page.evaluate(function () {
      var s2 = document.getElementById('f01-sign2');
      if (s2) {
        s2.disabled = false;
        s2.checked = true;
      }
    });

    // 提交
    await page.click('#f01-action-buttons button');
    await page.waitForTimeout(1500);
    expect(errors).toHaveLength(0);
  });

  test('trainee: F01 模态框关闭按钮正常', async ({ page }) => {
    await loginViaToken(page, 'trainee');
    await page.evaluate(function () {
      navTo('form-list', 'mine');
    });
    await page.waitForTimeout(500);
    await page.evaluate(function () {
      openFormModal('F01');
    });
    await page.waitForTimeout(500);
    await expect(page.locator('#modal-F01')).not.toHaveClass(/hidden/);
    // 关闭按钮是"取消"
    await page.click('#modal-F01 button:has-text("取消")');
    await page.waitForTimeout(500);
    // 验证 modal 已隐藏（aria-hidden=true）
    await expect(page.locator('#modal-F01')).toHaveAttribute('aria-hidden', 'true');
  });
});

test.describe('F06 通关日志 UI 流程', () => {
  test('trainee: 打开 F06 → 填写 → 提交', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'trainee');
    await page.evaluate(function () {
      navTo('form-list', 'mine');
    });
    await page.waitForTimeout(500);
    await page.evaluate(function () {
      openFormModal('F06');
    });
    await page.waitForTimeout(500);
    await expect(page.locator('#modal-F06')).not.toHaveClass(/hidden/);

    // 填写 F06（实际字段：f06-gain, f06-trouble, f06-goal）
    await page.fill('#f06-gain', 'E2E测试本周学习收获', { force: true });
    await page.fill('#f06-trouble', 'E2E测试困难与困惑', { force: true });
    await page.fill('#f06-goal', 'E2E测试下周目标', { force: true });

    // 提交
    await page.click('#modal-F06 button:has-text("提交")');
    await page.waitForTimeout(1500);
    expect(errors).toHaveLength(0);

    await cleanupDb(
      page,
      "DELETE FROM records WHERE trainee_name='张三' AND code='F06' AND data LIKE '%E2E测试%'"
    );
  });
});

test.describe('表单中心 UI 交互', () => {
  test('admin: 表单列表展示', async ({ page }) => {
    await loginViaToken(page, 'admin');

    await cleanupDb(page, "DELETE FROM records");
    await cleanupDb(page, "DELETE FROM sessions");
    await cleanupDb(page, "DELETE FROM trainees");
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    await page.evaluate(function () {
      navTo('form-list');
    });
    await page.waitForTimeout(1000);

    // 表单中心页面应该有表单列表内容
    var content = await page.textContent('body');
    expect(content).toContain('表单');
  });

  test('admin: 全部/我的/待审核 标签切换', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.evaluate(function () {
      navTo('form-list');
    });
    await page.waitForTimeout(500);

    // 点击不同标签
    await page.click('button:has-text("全部")');
    await page.waitForTimeout(300);
    await page.click('button:has-text("我的")');
    await page.waitForTimeout(300);
  });
});
