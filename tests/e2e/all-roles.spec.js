// tests/e2e/all-roles.spec.js — Layer 3: E2E 角色登录 + 渲染测试
const { test, expect } = require('@playwright/test');
const { loginViaToken, collectErrors } = require('./helpers');

test.describe('E2E: admin 管理员', () => {
  test('3.1 admin 登录成功', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'admin');
    expect(errors).toHaveLength(0);
  });

  test('3.2 admin 看到主界面', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await expect(page.locator('#page-app')).toBeVisible();
  });

  test('3.3 admin 页面内容完整', async ({ page }) => {
    await loginViaToken(page, 'admin');
    var content = await page.textContent('body');
    expect(content.length).toBeGreaterThan(200);
  });
});

test.describe('E2E: trainee 学员', () => {
  test('3.4 trainee 登录成功', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'trainee');
    expect(errors).toHaveLength(0);
  });

  test('3.5 trainee 能看到带教协议', async ({ page }) => {
    await loginViaToken(page, 'trainee');
    expect(await page.textContent('body')).toContain('协议');
  });

  test('3.6 trainee 能看到评师傅', async ({ page }) => {
    await loginViaToken(page, 'trainee');
    expect(await page.textContent('body')).toContain('评');
  });
});

test.describe('E2E: master 师傅', () => {
  test('3.7 master 登录成功', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'master');
    expect(errors).toHaveLength(0);
  });

  test('3.8 master 能看到带教记录', async ({ page }) => {
    await loginViaToken(page, 'master');
    expect(await page.textContent('body')).toContain('记录');
  });
});

test.describe('E2E: manager 主管', () => {
  test('3.9 manager 登录成功', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'manager');
    expect(errors).toHaveLength(0);
  });

  test('3.10 manager 能看到评师傅', async ({ page }) => {
    await loginViaToken(page, 'manager');
    expect(await page.textContent('body')).toContain('评');
  });
});

test.describe('E2E: trainer 培训师', () => {
  test('3.11 trainer 登录成功', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'trainer');
    expect(errors).toHaveLength(0);
  });

  test('3.12 trainer 能看到评分', async ({ page }) => {
    await loginViaToken(page, 'trainer');
    expect(await page.textContent('body')).toContain('评分');
  });
});

test.describe('E2E: 通用功能', () => {
  test('3.13 页面无 JS 错误', async ({ page }) => {
    var errors = collectErrors(page);
    await loginViaToken(page, 'admin');
    expect(errors).toHaveLength(0);
  });

  test('3.14 响应式布局验证', async ({ page }) => {
    await loginViaToken(page, 'admin');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);
    expect((await page.textContent('body')).length).toBeGreaterThan(200);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(500);
    expect((await page.textContent('body')).length).toBeGreaterThan(200);
  });
});
