'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  sleep,
  createWorkspace,
  launchApp,
  waitOnboarding,
  apiOk,
  closeApp,
} = require('../helpers/app.js');

test('诊断导出、清除数据两次确认、重启进入初始引导', async () => {
  const workspace = createWorkspace('data');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    let page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);
    await apiOk(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-ok-e2e-data', name: '待清除账号' });
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator('.account-card')).toHaveCount(1);

    await page.locator('[data-route="settings"]').click();
    await page.locator('.settings-nav__item', { hasText: '诊断' }).click();
    await page.getByRole('button', { name: '导出诊断包' }).click();
    await expect(page.locator('.modal__title')).toHaveText('导出诊断包');
    await expect(page.locator('.modal')).toContainText('不包含账号、余额、API Key');
    await page.locator('.modal__close').click();
    await expect(page.locator('.modal')).toHaveCount(0);

    const exportDir = path.join(workspace.root, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exportPath = path.join(exportDir, 'TokenQuota-diagnostics.zip');
    const exported = await apiOk(page, 'POST', '/api/v1/diagnostics/export', { path: exportPath });
    expect(fs.existsSync(exportPath)).toBe(true);
    expect(exported.file_name).toBe('TokenQuota-diagnostics.zip');
    const invalidShow = await page.evaluate(async () => {
      return window.tqDesktop.shell.showInFolder('C:\\Windows\\win.ini');
    });
    expect(invalidShow.ok).toBe(false);

    await page.locator('.settings-nav__item', { hasText: '数据' }).click();
    await page.getByRole('button', { name: '清除本地数据' }).click();
    await expect(page.locator('.modal__title')).toHaveText('清除本地数据');
    await page.getByRole('button', { name: '继续', exact: true }).click();
    await expect(page.locator('.modal__title')).toHaveText('确认清除本地数据');
    const newWindowPromise = app.waitForEvent('window', { timeout: 20000 }).catch(() => null);
    await page.getByRole('button', { name: '确认清除', exact: true }).click();
    const newPage = await newWindowPromise;
    const targetPage = newPage || page;
    if (newPage) {
      await newPage.waitForLoadState('domcontentloaded').catch(() => {});
    }
    await waitOnboarding(targetPage);
    await expect(targetPage.locator('.onboarding')).toBeVisible();
    const accounts = await apiOk(targetPage, 'GET', '/api/v1/accounts');
    expect(accounts.total).toBe(0);
    const settings = await apiOk(targetPage, 'GET', '/api/v1/settings');
    expect(settings.refresh_interval_minutes).toBe(30);
    expect(settings.theme).toBe('system');
    await expect.poll(() => workspace.readLogs().includes('db_created')).toBe(true);
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
