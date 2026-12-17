'use strict';

const { test, expect } = require('@playwright/test');
const {
  sleep,
  createWorkspace,
  launchApp,
  waitOnboarding,
  api,
  apiOk,
  closeApp,
} = require('../helpers/app.js');

test('引导、添加账号校验、改名启停、更新 Key 与删除级联', async () => {
  const workspace = createWorkspace('accounts');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    let page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);

    await expect(page.locator('.onboarding__title')).toHaveText('TokenQuota');
    await page.getByRole('button', { name: '添加第一个账号' }).click();
    await expect(page.locator('.modal__title')).toHaveText('添加账号');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('#add-account-key-error')).toContainText('不能为空');

    await page.locator('#add-account-key').fill('sk-mock-ok-e2e-1111');
    await page.locator('#add-account-name').fill('工作账号');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator('.account-card')).toContainText('工作账号');

    await page.locator('[data-route="accounts"]').click();
    await expect(page.locator('.accounts-table')).toBeVisible();
    await page.getByRole('button', { name: '添加账号' }).click();
    await page.locator('#add-account-key').fill('sk-mock-low-e2e-2222');
    await page.locator('#add-account-name').fill('低余额账号');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.accounts-table tbody tr')).toHaveCount(2);

    await page.getByRole('button', { name: '添加账号' }).click();
    await page.locator('#add-account-key').fill('sk-mock-unauth-x');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.modal .form-error')).toContainText('API Key 无效');
    await page.locator('.modal__close').click();

    await page.getByRole('button', { name: '添加账号' }).click();
    await page.locator('#add-account-key').fill('sk-mock-ok-e2e-1111');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.modal .form-error')).toContainText('已存在');
    await page.locator('.modal__close').click();

    const accounts = (await apiOk(page, 'GET', '/api/v1/accounts')).items;
    const work = accounts.find((item) => item.name === '工作账号');
    const low = accounts.find((item) => item.name === '低余额账号');

    await page.locator(`tr[data-account-id="${work.id}"] [data-action="rename"]`).click();
    await page.locator('#rename-account-name').fill('主工作账号');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.accounts-table')).toContainText('主工作账号');

    await page.locator(`tr[data-account-id="${low.id}"] [data-action="toggle"]`).click();
    await expect(page.locator(`tr[data-account-id="${low.id}"]`)).toHaveClass(/is-disabled/);
    await page.locator(`tr[data-account-id="${low.id}"] [data-action="toggle"]`).click();
    await expect(page.locator(`tr[data-account-id="${low.id}"]`)).not.toHaveClass(/is-disabled/);

    await page.locator(`tr[data-account-id="${low.id}"] [data-action="key"]`).click();
    await page.locator('#update-account-key').fill('sk-mock-unauth-new');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.modal .form-error')).toContainText('API Key 无效');
    const masked = (await apiOk(page, 'GET', `/api/v1/accounts/${low.id}`)).api_key_masked;
    expect(masked.endsWith('2222')).toBe(true);
    await page.locator('#update-account-key').fill('sk-mock-low-new-3333');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.modal')).toHaveCount(0);
    await expect(page.locator('.accounts-table')).toContainText('sk-****3333');

    await page.locator(`tr[data-account-id="${low.id}"] [data-action="delete"]`).click();
    await expect(page.locator('.modal')).toContainText('删除后该账号的余额或配额历史将一并删除，且不可恢复');
    await page.getByRole('button', { name: '确认删除' }).click();
    await expect(page.locator(`tr[data-account-id="${low.id}"]`)).toHaveCount(0);
    const counts = JSON.parse(workspace.seed(['counts']));
    expect(counts.accounts).toBe(1);
    expect(counts.query_statuses).toBe(1);
    expect(counts.notification_states).toBe(0);
    expect(counts.balance_snapshots).toBeLessThanOrEqual(1);

    await page.locator('[data-route="dashboard"]').click();
    await expect(page.locator('.account-card')).toHaveCount(1);
    await closeApp(app);
    app = null;

    workspace.seed(['status', '--account-id', work.id, '--credential-status', 'decrypt_failed', '--cipher-invalid']);
    ({ app } = await launchApp(workspace));
    page = await app.firstWindow();
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator(`.account-card[data-account-id="${work.id}"]`)).toContainText('凭证异常');
    await page.locator(`.account-card[data-account-id="${work.id}"] [data-action="reenter"]`).click();
    await page.locator('#update-account-key').fill('sk-mock-recovered-9999');
    await page.locator('.modal .btn--primary').click();
    await expect(page.locator('.modal')).toHaveCount(0);
    await expect.poll(async () => {
      const detail = await apiOk(page, 'GET', `/api/v1/accounts/${work.id}`);
      return `${detail.credential_status}:${detail.api_key_masked}`;
    }).toBe('normal:sk-****9999');

    await page.locator('[data-route="accounts"]').click();
    for (let index = 0; index < 19; index += 1) {
      await apiOk(page, 'POST', '/api/v1/accounts', {
        api_key: `sk-mock-ok-limit-${index}`,
        name: `上限账号${index}`,
      });
    }
    await expect(page.locator('.accounts-table tbody tr')).toHaveCount(20);
    await expect(page.getByRole('button', { name: '添加账号' })).toBeDisabled();
    const overLimit = await api(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-ok-limit-over' });
    expect(overLimit.code).toBe(11005);
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
