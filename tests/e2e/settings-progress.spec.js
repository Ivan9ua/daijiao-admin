// tests/e2e/settings-progress.spec.js — 系统设置 + 进度追踪 UI 测试
const { test, expect } = require('@playwright/test');
const { loginViaToken, collectErrors } = require('./helpers');

test.describe('系统设置 UI', () => {
  test('admin: 设置页面展示账号信息', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-settings');
    await page.waitForTimeout(500);

    // 账号信息应显示
    await expect(page.locator('#cfg-username')).toBeVisible();
    var username = await page.inputValue('#cfg-username');
    expect(username).toBeTruthy();

    await expect(page.locator('#cfg-role')).toBeVisible();
    var role = await page.inputValue('#cfg-role');
    expect(role).toBeTruthy();
  });

  test('admin: 密码修改区域存在', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-settings');
    await page.waitForTimeout(500);

    // 密码输入框应存在
    await expect(page.locator('#new-pwd')).toBeVisible();

    // 确认修改按钮应存在
    await expect(page.locator('button:has-text("确认修改")')).toBeVisible();
  });

  test('admin: 数据导出按钮存在', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-settings');
    await page.waitForTimeout(500);

    // 导出按钮应存在
    await expect(page.locator('button:has-text("全量导出")')).toBeVisible();
    await expect(page.locator('button:has-text("带教对象")')).toBeVisible();
    await expect(page.locator('button:has-text("表单记录")')).toBeVisible();
  });

  test('trainee: 设置页面显示自己的账号', async ({ page }) => {
    await loginViaToken(page, 'trainee');
    await page.click('#nav-settings');
    await page.waitForTimeout(500);

    var username = await page.inputValue('#cfg-username');
    expect(username).toBe('trainee_demo');
  });
});

test.describe('进度追踪 UI', () => {
  test('admin: 进度追踪页面展示', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-progress');
    await page.waitForTimeout(800);

    await expect(page.locator('#view-progress')).toBeVisible();

    // 带教任务总览区域应存在
    await expect(page.locator('#session-overview-list')).toBeVisible();
  });

  test('admin: 组织筛选下拉框存在', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-progress');
    await page.waitForTimeout(500);

    await expect(page.locator('#prog-org-center')).toBeVisible();
  });
});
