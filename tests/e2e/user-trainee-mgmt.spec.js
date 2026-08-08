// tests/e2e/user-trainee-mgmt.spec.js — 用户管理 + 学员管理 UI 测试
const { test, expect } = require('@playwright/test');
const { loginViaToken, collectErrors } = require('./helpers');

test.describe('用户管理 UI', () => {
  test('admin: 打开添加用户模态框 → 填写 → 保存 → 删除', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'admin');
    await page.click('#nav-users');
    await page.waitForTimeout(800);

    // 打开添加用户
    await page.evaluate(function () {
      openUserModal();
    });
    await page.waitForTimeout(500);
    await expect(page.locator('#modal-user')).not.toHaveClass(/hidden/);
    await expect(page.locator('#user-modal-title')).toHaveText('添加用户');

    // 填写
    var testName = 'E2E测试用户_' + Date.now();
    await page.fill('#u-name', testName);
    await page.waitForTimeout(200);
    var username = await page.inputValue('#u-username');
    if (!username) await page.fill('#u-username', testName);
    await page.selectOption('#u-role', 'trainee');
    await page.fill('#u-pwd', 'test123456');

    // 保存
    await page.click('button:has-text("保存用户")');
    await page.waitForTimeout(1500);

    // 用户列表应包含新用户
    var userTable = await page.textContent('#user-table');
    expect(userTable).toContain(testName);

    // 清理
    await page.evaluate(async function (name) {
      var token = sessionStorage.getItem('zf_api_token');
      await fetch('/api/db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ sql: "DELETE FROM users WHERE name='" + name + "'" }),
      });
    }, testName);

    expect(errors).toHaveLength(0);
  });

  test('admin: 用户列表角色筛选', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-users');
    await page.waitForTimeout(800);

    await page.selectOption('#user-role-filter', 'trainee');
    await page.waitForTimeout(500);
    var rows = await page.locator('#user-table tr').count();
    expect(rows).toBeGreaterThan(0);

    await page.selectOption('#user-role-filter', '');
    await page.waitForTimeout(500);
  });

  test('admin: 用户搜索', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-users');
    await page.waitForTimeout(800);

    await page.fill('#user-search', '系统管理员');
    await page.waitForTimeout(500);
    var rows = await page.locator('#user-table tr').count();
    expect(rows).toBeGreaterThan(0);
  });
});

test.describe('学员管理 UI', () => {
  test('admin: 打开新增学员模态框 → 填写 → 保存', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'admin');
    await page.click('#nav-trainees');
    await page.waitForTimeout(800);

    await page.evaluate(function () {
      openTraineeModal();
    });
    await page.waitForTimeout(500);
    await expect(page.locator('#modal-trainee')).not.toHaveClass(/hidden/);
    await expect(page.locator('#trainee-modal-title')).toHaveText('新增学员');

    var testName = 'E2E学员_' + Date.now();
    await page.fill('#t-name', testName);
    await page.fill('#t-mentor', '王师傅');
    await page.fill('#t-supervisor', '刘主管');

    // 处理可能的 confirm 弹窗
    page.once('dialog', function (d) {
      d.accept();
    });
    await page.click('#modal-trainee button:has-text("保存")');
    await page.waitForTimeout(1500);

    // 清理
    await page.evaluate(async function (name) {
      var token = sessionStorage.getItem('zf_api_token');
      await fetch('/api/db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ sql: "DELETE FROM trainees WHERE name='" + name + "'" }),
      });
    }, testName);

    expect(errors).toHaveLength(0);
  });

  test('admin: 学员列表展示', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-trainees');
    await page.waitForTimeout(800);

    await expect(page.locator('#trainee-table')).toBeVisible();
    await expect(page.locator('#trainee-search')).toBeVisible();
    await expect(page.locator('#trainee-status-filter')).toBeVisible();
  });

  test('admin: 学员搜索', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-trainees');
    await page.waitForTimeout(800);

    await page.fill('#trainee-search', '张三');
    await page.waitForTimeout(500);
    var table = await page.textContent('#trainee-table');
    expect(table.length).toBeGreaterThan(0);
  });
});
