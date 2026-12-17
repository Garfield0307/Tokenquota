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

async function addAccountViaUi(page, { platformValue, apiKey, name }) {
  await page.getByRole('button', { name: /添加账号|添加第一个账号/ }).first().click();
  await expect(page.locator('.modal__title')).toHaveText('添加账号');
  await page.locator('#add-account-platform').selectOption(platformValue);
  await page.locator('#add-account-key').fill(apiKey);
  await page.locator('#add-account-name').fill(name);
  await page.locator('.modal .btn--primary').click();
  await expect(page.locator('.modal')).toHaveCount(0);
}

test('多平台余额、MiniMax 套餐配额、悬浮窗与配额提醒设置', async () => {
  const workspace = createWorkspace('multi-platform');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    const page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);

    const platforms = await apiOk(page, 'GET', '/api/v1/platforms');
    const modes = platforms.items.map((item) => `${item.platform_id}:${item.data_mode}`);
    expect(modes).toEqual(expect.arrayContaining([
      'deepseek:balance',
      'moonshot:balance',
      'stepfun:balance',
      'minimax:balance',
      'minimax:quota',
    ]));

    await addAccountViaUi(page, {
      platformValue: 'stepfun:balance',
      apiKey: 'sk-mock-ok-e2e-stepfun',
      name: '阶跃账号',
    });
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator('.account-card')).toHaveCount(1);
    await expect(page.locator('.account-card')).toContainText('阶跃星辰 · 钱包余额');

    await page.locator('[data-route="accounts"]').click();
    await expect(page.locator('.accounts-table')).toBeVisible();
    await addAccountViaUi(page, {
      platformValue: 'moonshot:balance',
      apiKey: 'sk-mock-low-e2e-kimi',
      name: 'Kimi 账号',
    });
    await addAccountViaUi(page, {
      platformValue: 'minimax:balance',
      apiKey: 'sk-mock-ok-e2e-minimax-bal',
      name: 'MiniMax 按量',
    });
    await addAccountViaUi(page, {
      platformValue: 'minimax:quota',
      apiKey: 'sk-cp-mock-ok-e2e-plan',
      name: 'MiniMax 套餐',
    });
    await expect(page.locator('.accounts-table tbody tr')).toHaveCount(4);
    await expect(page.locator('.accounts-table')).toContainText('MiniMax');
    await expect(page.locator('.accounts-table')).toContainText('M Plan 套餐');

    await page.locator('[data-route="dashboard"]').click();
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator('.account-card')).toHaveCount(4);
    const accounts = (await apiOk(page, 'GET', '/api/v1/accounts')).items;
    const plan = accounts.find((item) => item.name === 'MiniMax 套餐');
    expect(plan.platform).toBe('minimax');
    expect(plan.data_mode).toBe('quota');

    await page.locator('.summary__actions .btn').click();
    await expect(page.locator('.modal .refresh-result')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.modal .refresh-result__stat')).toHaveText(['4成功', '0失败', '0跳过']);
    await page.getByRole('button', { name: '知道了' }).click();
    await expect(page.locator('.summary')).toContainText('¥ 205.00');
    await expect(page.locator('.summary')).toContainText('$ 10.00');
    const planCard = page.locator(`.account-card[data-account-id="${plan.id}"]`);
    await expect(planCard).toContainText('MiniMax · M Plan 套餐');
    await expect(planCard).toContainText('剩余 92%');
    await expect(planCard).toContainText('剩余 81%');

    await planCard.click();
    await expect(page.locator('.view--detail')).toBeVisible();
    await expect(page.locator('.detail-header__meta')).toContainText('MiniMax · M Plan 套餐');
    await expect(page.locator('.quota-list--detail')).toContainText('5 小时');
    await expect(page.locator('.quota-list--detail')).toContainText('每周');
    await expect(page.locator('.trend-chart__svg')).toBeVisible();
    await page.getByRole('button', { name: '每周', exact: true }).click();
    await expect(page.locator('.trend-chart__svg')).toBeVisible();
    await page.locator('.detail-header__back').click();
    await expect(page.locator('.view--dashboard')).toBeVisible();

    await page.locator('[data-route="settings"]').click();
    await expect(page.locator('.settings-nav__item')).toHaveCount(7);
    await page.locator('.settings-nav__item', { hasText: '通知' }).click();
    await expect(page.locator('label[for="setting-quota-alert-enabled"]')).toBeVisible();
    const quotaPercent = page.locator('#setting-quota-alert-percent');
    await expect(quotaPercent).toHaveValue('20');
    await quotaPercent.fill('150');
    await quotaPercent.press('Tab');
    await expect(page.locator('#setting-quota-alert-percent-error')).toContainText('1–100');
    await quotaPercent.fill('15');
    await quotaPercent.press('Tab');
    await expect.poll(async () => {
      const settings = await apiOk(page, 'GET', '/api/v1/settings');
      return settings.quota_alert_remaining_percent;
    }).toBe(15);

    await page.locator('.settings-nav__item', { hasText: '外观' }).click();
    await page.locator('#setting-theme-dark').check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.locator('.settings-nav__item', { hasText: '悬浮窗' }).click();
    await page.locator('#setting-floating-visible').evaluate((input) => input.click());
    await expect.poll(async () => (await apiOk(page, 'GET', '/api/v1/settings')).floating_visible).toBe(true);
    await page.locator('#setting-floating-account').selectOption(plan.id);
    let floating = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      floating = app.windows().find((item) => item.url().includes('floating.html'));
      if (floating) {
        break;
      }
      await sleep(200);
    }
    expect(floating).toBeTruthy();
    await floating.waitForLoadState('domcontentloaded');
    await expect(floating.locator('.floating-row--quota')).toHaveCount(2);
    await expect(floating.locator('.floating-window')).toContainText('5H');
    await expect(floating.locator('.floating-window')).toContainText('92%');
    await expect(floating.locator('.floating-window')).toContainText('7D');
    await expect(floating.locator('.floating-window')).toContainText('81%');
    await expect(floating.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await floating.evaluate(() => window.innerWidth)).toBe(96);

    if (floating && !floating.isClosed()) {
      await floating.close();
    }
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
