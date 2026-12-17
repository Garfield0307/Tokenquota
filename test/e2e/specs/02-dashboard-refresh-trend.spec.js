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

const WORK_KEY = 'sk-mock-ok-e2e-work';
const LOW_KEY = 'sk-mock-low-e2e-low';
const INSUFFICIENT_KEY = 'sk-mock-402-e2e-402';

test('总览刷新进度、冲突提示、结果弹窗、趋势图与空态', async () => {
  const workspace = createWorkspace('dashboard');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    let page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);

    const work = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: WORK_KEY, name: '工作账号' });
    const low = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: LOW_KEY, name: '低余额账号' });
    const insufficient = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: INSUFFICIENT_KEY, name: '余额不足账号' });
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator('.account-card')).toHaveCount(3);
    await expect(page.locator('.summary')).toContainText('暂无可用余额数据');

    workspace.writeMockState({
      scenario_id: 'e2e-2',
      keys: {
        [WORK_KEY]: {
          validate: { kind: 'ok' },
          response: {
            kind: 'ok',
            delay_ms: 800,
            balances: [
              { currency: 'CNY', total_balance: '88.88', granted_balance: '8.88', topped_up_balance: '80.00' },
              { currency: 'USD', total_balance: '6.66', granted_balance: '1.00', topped_up_balance: '5.66' },
            ],
          },
        },
      },
    });

    await page.locator('.summary__actions .btn').click();
    await expect(page.locator('.summary__actions .btn')).toContainText('刷新中');
    const conflict = await api(page, 'POST', '/api/v1/refresh', undefined);
    expect(conflict.code).toBe(12003);
    await expect(page.locator('.modal .refresh-result')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.refresh-result__stat')).toHaveText(['2成功', '1失败', '0跳过']);
    await expect(page.locator('.modal')).toContainText('余额不足或请求被拒绝');
    await page.getByRole('button', { name: '知道了' }).click();
    await expect(page.locator('.modal')).toHaveCount(0);

    await expect(page.locator('.summary')).toContainText('¥ 93.88');
    await expect(page.locator('.summary')).toContainText('$ 6.66');
    await expect(page.locator(`.account-card[data-account-id="${work.id}"]`)).toContainText('88.88');
    await expect(page.locator(`.account-card[data-account-id="${insufficient.id}"]`)).toContainText('余额不足或请求被拒绝');
    await page.locator(`.account-card[data-account-id="${work.id}"] [data-action="refresh"]`).click();
    await expect(page.locator('.toast__message').filter({ hasText: '30 秒' })).toBeVisible();

    const never = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-ok-never', name: '未查询账号' });
    await expect(page.locator(`.account-card[data-account-id="${never.id}"]`)).toBeVisible();
    await page.locator(`.account-card[data-account-id="${never.id}"]`).click();
    await expect(page.locator('.view--detail')).toBeVisible();
    await expect(page.locator('.detail')).toContainText('暂无余额数据');
    await expect(page.locator('.trend-chart__state')).toContainText('暂无历史数据');
    await page.locator('.detail-header__back').click();
    await expect(page.locator('.view--dashboard')).toBeVisible();

    await closeApp(app);
    app = null;
    workspace.seed([
      'snapshots',
      '--account-id', work.id,
      '--count', '8',
      '--hours-step', '0.5',
      '--currencies', 'CNY,USD',
      '--base', '80',
      '--step-cny', '10',
    ]);
    for (const account of [work, low, insufficient, never]) {
      workspace.seed(['status', '--account-id', account.id, '--next-refresh-at', '2026-12-16T12:00:00Z']);
    }
    workspace.writeMockState({
      scenario_id: 'e2e-3',
      keys: {
        [WORK_KEY]: {
          validate: { kind: 'ok' },
          response: {
            kind: 'ok',
            balances: [
              { currency: 'CNY', total_balance: '150.00', granted_balance: '10.00', topped_up_balance: '140.00' },
              { currency: 'USD', total_balance: '12.00', granted_balance: '2.00', topped_up_balance: '10.00' },
            ],
          },
        },
      },
    });
    ({ app, page } = await launchApp(workspace));
    page = await app.firstWindow();
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await page.locator(`.account-card[data-account-id="${work.id}"]`).click();
    await expect(page.locator('.detail-header__name')).toHaveText('工作账号');
    await expect(page.locator('.trend-chart__svg')).toBeVisible();
    expect(await page.locator('.trend-chart__line').count()).toBeGreaterThanOrEqual(1);
    const overlay = page.locator('.trend-chart__overlay');
    const box = await overlay.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
    await expect(page.locator('.chart-tooltip')).toBeVisible();
    await expect(page.locator('.chart-tooltip')).toContainText('总余额');
    await page.getByRole('button', { name: 'USD', exact: true }).click();
    await expect(page.locator('.trend-chart__axis-label').first()).toContainText('$');
    await page.getByRole('button', { name: '30 天', exact: true }).click();
    await page.getByRole('button', { name: '90 天', exact: true }).click();
    await expect(page.locator('.trend-chart__svg')).toBeVisible();
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
