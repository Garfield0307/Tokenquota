'use strict';

const { test, expect } = require('@playwright/test');
const {
  sleep,
  createWorkspace,
  launchApp,
  waitOnboarding,
  apiOk,
  closeApp,
} = require('../helpers/app.js');

test('设置 7 分区、校验即时保存、主题/悬浮窗联动、恢复默认与响应式', async () => {
  const workspace = createWorkspace('settings');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    let page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);
    const work = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-ok-e2e-set1', name: '设置账号一' });
    const low = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-low-e2e-set2', name: '设置账号二' });
    await expect(page.locator('.account-card')).toHaveCount(2);
    await page.locator('.summary__actions .btn').click();
    await expect(page.locator('.modal .refresh-result')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: '知道了' }).click();

    await page.locator('[data-route="settings"]').click();
    await expect(page.locator('.settings-nav__item')).toHaveCount(7);
    await expect(page.locator('.settings-section__title')).toHaveText('常规');

    const interval = page.locator('#setting-refresh-interval');
    await interval.fill('99');
    await interval.press('Tab');
    await expect(page.locator('#setting-refresh-interval-error')).toContainText('1–60');
    await interval.fill('45');
    await interval.press('Tab');
    await expect.poll(async () => (await apiOk(page, 'GET', '/api/v1/settings')).refresh_interval_minutes).toBe(45);

    await page.locator('.settings-nav__item', { hasText: '通知' }).click();
    const cny = page.locator('#setting-threshold-cny');
    await cny.fill('abc');
    await cny.press('Tab');
    await expect(page.locator('#setting-threshold-cny-error')).toContainText('2 位小数');
    await cny.fill('20');
    await cny.press('Tab');
    await expect.poll(async () => (await apiOk(page, 'GET', '/api/v1/settings')).threshold_cny).toBe('20.00');

    await page.locator('.settings-nav__item', { hasText: '外观' }).click();
    await page.locator('#setting-theme-dark').check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(async () => (await apiOk(page, 'GET', '/api/v1/settings')).theme).toBe('dark');

    await page.locator('.settings-nav__item', { hasText: '悬浮窗' }).click();
    await page.locator('#setting-floating-visible').evaluate((input) => input.click());
    await expect.poll(async () => (await apiOk(page, 'GET', '/api/v1/settings')).floating_visible).toBe(true);
    let floating = null;
    const floatingDeadline = Date.now() + 15000;
    while (Date.now() < floatingDeadline) {
      floating = app.windows().find((windowPage) => windowPage.url().includes('floating.html'));
      if (floating) {
        break;
      }
      await sleep(200);
    }
    expect(floating).toBeTruthy();
    await floating.waitForLoadState('domcontentloaded');
    await expect(floating.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('#setting-floating-account').selectOption(work.id);
    await expect(floating.locator('.floating-row')).toHaveCount(2);
    await expect(floating.locator('.floating-window')).toContainText('100.00');
    expect(await floating.evaluate(() => window.innerWidth)).toBe(96);

    await page.locator('.settings-nav__item', { hasText: '外观' }).click();
    await page.locator('#setting-theme-light').check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(floating.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.locator('.settings-nav__item', { hasText: '悬浮窗' }).click();
    await page.locator('#setting-floating-account').selectOption(low.id);
    await expect(floating.locator('.floating-window')).toContainText('5.00');
    await apiOk(page, 'PATCH', `/api/v1/accounts/${low.id}`, { enabled: false });
    await expect(page.locator('.toast__message').filter({ hasText: '原指定账号不可用' })).toBeVisible();
    await expect(page.locator('#setting-floating-account')).toHaveValue('auto');
    await expect(floating.locator('.floating-window')).toContainText('100.00');
    await page.getByRole('button', { name: '重置悬浮窗位置' }).click();
    await expect(page.locator('.toast__message').filter({ hasText: '悬浮窗位置已重置' })).toBeVisible();

    await page.locator('.settings-nav__item', { hasText: '数据' }).click();
    await expect(page.locator('#setting-data-dir')).toHaveValue(workspace.dataDir);
    await page.getByRole('button', { name: '恢复默认设置', exact: true }).click();
    await expect(page.locator('.modal')).toContainText('不会删除账号');
    await page.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(page.locator('.modal')).toHaveCount(0);
    const defaults = await apiOk(page, 'GET', '/api/v1/settings');
    expect(defaults.refresh_interval_minutes).toBe(30);
    expect(defaults.threshold_cny).toBe('10.00');
    expect(defaults.theme).toBe('system');
    expect(defaults.floating_visible).toBe(false);
    expect((await apiOk(page, 'GET', '/api/v1/accounts')).total).toBe(2);

    await page.locator('.settings-nav__item', { hasText: '诊断' }).click();
    await page.getByRole('button', { name: '导出诊断包' }).click();
    await expect(page.locator('.modal')).toContainText('不包含账号、余额、API Key');
    await page.locator('.modal__close').click();
    await page.locator('.settings-nav__item', { hasText: '关于' }).click();
    await expect(page.locator('.about-list')).toContainText('TokenQuota');
    await expect(page.locator('.about-list')).toContainText('0002_multi_platform_quota');

    const bounds = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('index.html'));
      win.setSize(1024, 700);
      return win.getSize();
    });
    expect(bounds[0]).toBe(1024);
    await sleep(400);
    await page.locator('[data-route="dashboard"]').click();
    await expect(page.locator('.account-card')).toHaveCount(2);
    const layout = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      cardWidth: document.querySelector('.account-card')?.getBoundingClientRect().width || 0,
    }));
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth + 1);
    expect(layout.cardWidth).toBeGreaterThanOrEqual(280);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('index.html'));
      win.setSize(1280, 800);
    });
    await sleep(300);
    await expect(page.locator('.titlebar__nav')).toBeVisible();
    if (!floating.isClosed()) {
      await floating.close();
    }
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
