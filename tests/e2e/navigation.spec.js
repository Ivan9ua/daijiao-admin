// tests/e2e/navigation.spec.js — 导航切换 + 页面渲染测试
const { test, expect } = require('@playwright/test');
const { loginViaToken } = require('./helpers');

test.describe('导航切换', () => {
  test('admin: 数据看板 → 表单中心 → 带教对象 → 进度追踪 → 系统设置', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await expect(page.locator('#view-dashboard')).toBeVisible();

    // 表单中心（直接调用 navTo 绕过子菜单展开）
    await page.evaluate(function () {
      navTo('form-list', 'mine');
    });
    await page.waitForTimeout(500);
    await expect(page.locator('#view-form-list')).toBeVisible();
    await expect(page.locator('#form-list-table')).toBeVisible();

    // 带教对象
    await page.click('#nav-trainees');
    await page.waitForTimeout(500);
    await expect(page.locator('#view-trainees')).toBeVisible();
    await expect(page.locator('#trainee-table')).toBeVisible();

    // 进度追踪
    await page.click('#nav-progress');
    await page.waitForTimeout(500);
    await expect(page.locator('#view-progress')).toBeVisible();

    // 系统设置
    await page.click('#nav-settings');
    await page.waitForTimeout(500);
    await expect(page.locator('#view-settings')).toBeVisible();
    await expect(page.locator('#cfg-username')).toBeVisible();

    // 看板
    await page.click('#nav-dashboard');
    await page.waitForTimeout(500);
    await expect(page.locator('#view-dashboard')).toBeVisible();
  });

  test('admin: 用户管理页面展示用户列表', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.click('#nav-users');
    await page.waitForTimeout(800);
    await expect(page.locator('#view-users')).toBeVisible();
    await expect(page.locator('#user-table')).toBeVisible();
    const rows = page.locator('#user-table tr');
    await expect(rows.first()).toBeVisible({ timeout: 5000 });
  });

  test('trainee: 看不到用户管理菜单', async ({ page }) => {
    await loginViaToken(page, 'trainee');
    const usersNav = page.locator('#nav-users');
    await expect(usersNav).toHaveCSS('display', 'none');
  });

  test('admin: 看板显示统计卡片', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await expect(page.locator('#view-dashboard')).toBeVisible();
    const content = await page.textContent('#view-dashboard');
    expect(content.length).toBeGreaterThan(50);
  });
});
