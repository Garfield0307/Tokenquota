'use strict';

const assert = require('node:assert/strict');
const { AppRunner } = require('./lib/appRunner.js');
const { sleep, waitFor, fetchJson, connectTarget } = require('./lib/cdp.js');
const {
  waitText,
  waitSelector,
  waitGone,
  waitToast,
  clickText,
  clickSelector,
  setInputValue,
  apiRaw,
  apiOk,
} = require('./lib/ui.js');

const WORK_KEY = 'sk-mock-ok-work-1234';
const LOW_KEY = 'sk-mock-low-5678';

function log(step, detail = '') {
  console.log(`[P5-02] ${step}${detail ? ` -> ${detail}` : ''}`);
}

async function addAccountViaModal(client, key, name) {
  await waitSelector(client, '.modal');
  await client.evaluate(`(() => {
    document.querySelector('#add-account-key').value = '';
    document.querySelector('#add-account-name').value = '';
  })()`);
  await client.evaluate(`(() => {
    document.querySelector('#add-account-key').value = ${JSON.stringify(key)};
    document.querySelector('#add-account-name').value = ${JSON.stringify(name)};
  })()`);
  await clickText(client, '.modal .btn', '保存', { exact: true });
}

async function main() {
  const runner = new AppRunner('p5-accounts');
  log('启动临时 Electron + Mock sidecar', runner.tempRoot);
  try {
    await runner.start({
      mockState: { scenario_id: 'accounts-1' },
    });
    let main = await runner.connectMain();
    await runner.waitForOnboarding();
    log('首次引导加载完成');

    // Startup round must not contain future accounts; wait for it to settle.
    await sleep(4200);

    // 1. Add first account through onboarding modal.
    await clickText(main, '.onboarding__actions .btn', '添加第一个账号');
    await addAccountViaModal(main, WORK_KEY, '工作账号');
    await waitFor(main, `Boolean(document.querySelector('.view--dashboard'))`, { timeoutMs: 10000 });
    await waitText(main, '.account-card', '工作账号');
    log('添加第一个账号并跳转总览');

    // 2. Add second account from accounts page.
    await clickText(main, '[data-route]', '账号管理', { exact: true });
    await waitSelector(main, '.accounts-table');
    await clickText(main, '.page-head .btn', '添加账号');
    await addAccountViaModal(main, LOW_KEY, '低余额账号');
    await waitFor(main, `document.querySelectorAll('.accounts-table tbody tr').length === 2`, { timeoutMs: 10000 });
    log('添加第二个账号');

    // 3. Add failure: 401 invalid key.
    await clickText(main, '.page-head .btn', '添加账号');
    await addAccountViaModal(main, 'sk-mock-unauth-x', '无效账号');
    await waitText(main, '.modal .form-error:not([hidden]), .modal .field__error:not([hidden])', 'API Key 无效', { timeoutMs: 8000 });
    const invalidError = await main.evaluate(`(document.querySelector('.modal .form-error:not([hidden])') || document.querySelector('.modal .field__error:not([hidden])') || {}).textContent || ''`);
    assert.ok(invalidError.includes('API Key 无效'), `401 错误提示不符合预期: ${invalidError}`);
    await clickSelector(main, '.modal__close');
    await waitGone(main, '.modal');
    log('401 添加失败提示', invalidError);

    // 4. Duplicate key failure.
    await clickText(main, '.page-head .btn', '添加账号');
    await addAccountViaModal(main, WORK_KEY, '重复账号');
    await waitText(main, '.modal .form-error', '已存在', { timeoutMs: 8000 });
    const dupError = await main.evaluate(`document.querySelector('.modal .form-error')?.textContent || ''`);
    assert.ok(dupError.includes('已存在'), `重复 Key 提示不符合预期: ${dupError}`);
    await clickSelector(main, '.modal__close');
    await waitGone(main, '.modal');
    log('重复 Key 拦截', dupError);

    const accounts = (await apiOk(main, 'GET', '/api/v1/accounts')).items;
    assert.equal(accounts.length, 2);
    const work = accounts.find((item) => item.name === '工作账号');
    const low = accounts.find((item) => item.name === '低余额账号');
    assert.ok(work && low);

    // 5. Configure mock balances and trigger global refresh.
    runner.writeMockState({
      scenario_id: 'accounts-2',
      keys: {
        [WORK_KEY]: {
          validate: { kind: 'ok' },
          response: {
            kind: 'ok',
            balances: [
              { currency: 'CNY', total_balance: '88.88', granted_balance: '8.88', topped_up_balance: '80.00' },
              { currency: 'USD', total_balance: '6.66', granted_balance: '1.00', topped_up_balance: '5.66' },
            ],
          },
        },
      },
    });
    await clickText(main, '[data-route]', '总览', { exact: true });
    await waitSelector(main, '.summary');
    await clickText(main, '.summary__actions .btn', '刷新全部');
    await waitSelector(main, '.modal .refresh-result', { timeoutMs: 15000 });
    const refreshSummary = await main.evaluateJson(`JSON.stringify({
      title: document.querySelector('.modal__title')?.textContent,
      stats: Array.from(document.querySelectorAll('.refresh-result__stat')).map((n) => n.textContent.trim()),
    })`);
    assert.equal(refreshSummary.title, '刷新结果');
    assert.deepEqual(refreshSummary.stats, ['2成功', '0失败', '0跳过']);
    await clickText(main, '.modal .btn', '知道了', { exact: true });
    await waitGone(main, '.modal');
    await waitText(main, '.summary-currency', '¥ 93.88', { timeoutMs: 8000 });
    await waitText(main, '.summary-currency', '$ 6.66');
    await waitText(main, '.account-card', '¥ 88.88');
    await waitText(main, '.account-card', '¥ 5.00');
    log('全局刷新成功', JSON.stringify(refreshSummary.stats));

    // 6. Single refresh too soon -> 12004 toast.
    await clickSelector(main, `.account-card[data-account-id="${work.id}"] [data-action="refresh"]`);
    await waitToast(main, '30 秒', 8000);
    log('30 秒限制提示显示');

    // 7. Rename account.
    await clickText(main, '[data-route]', '账号管理', { exact: true });
    await waitSelector(main, `.accounts-table tr[data-account-id="${work.id}"]`);
    await clickSelector(main, `.accounts-table tr[data-account-id="${work.id}"] [data-action="rename"]`);
    await waitSelector(main, '#rename-account-name');
    await setInputValue(main, '#rename-account-name', '主工作账号', 'input');
    await clickText(main, '.modal .btn', '保存', { exact: true });
    await waitText(main, '.accounts-table', '主工作账号', { timeoutMs: 8000 });
    await waitText(main, '.toast__message', '备注名已更新');
    log('修改备注名成功');

    // 8. Disable / enable account and summary follow.
    await clickSelector(main, `.accounts-table tr[data-account-id="${low.id}"] [data-action="toggle"]`);
    await waitFor(main, `document.querySelector('tr[data-account-id="${low.id}"]')?.classList.contains('is-disabled')`, { timeoutMs: 8000 });
    await waitFor(main, `(async () => {
      const s = await window.tqDesktop.api.get('/api/v1/settings');
      return s.code === 0;
    })()`, { timeoutMs: 5000 });
    await clickText(main, '[data-route]', '总览', { exact: true });
    await waitText(main, '.summary-currency', '¥ 88.88', { timeoutMs: 8000 });
    const summaryAfterDisable = await main.evaluate(`document.querySelector('.summary')?.innerText || ''`);
    assert.ok(summaryAfterDisable.includes('已启用\n1') || summaryAfterDisable.includes('已启用 1'), '禁用后已启用数未更新');
    await clickText(main, '[data-route]', '账号管理', { exact: true });
    await clickSelector(main, `.accounts-table tr[data-account-id="${low.id}"] [data-action="toggle"]`);
    await waitFor(main, `!document.querySelector('tr[data-account-id="${low.id}"]')?.classList.contains('is-disabled')`, { timeoutMs: 8000 });
    log('启用/禁用与汇总联动成功');

    // 9. Update key failure keeps original key; success updates masked key.
    await clickSelector(main, `.accounts-table tr[data-account-id="${low.id}"] [data-action="key"]`);
    await waitSelector(main, '#update-account-key');
    await main.evaluate(`document.querySelector('#update-account-key').value = 'sk-mock-unauth-new-key'`);
    await clickText(main, '.modal .btn', '确认更新', { exact: true });
    await waitText(main, '.modal .form-error:not([hidden]), .modal .field__error:not([hidden])', 'API Key 无效', { timeoutMs: 8000 });
    const stillOpen = await main.evaluate(`Boolean(document.querySelector('.modal'))`);
    assert.equal(stillOpen, true);
    const lowBefore = (await apiOk(main, 'GET', `/api/v1/accounts/${low.id}`)).api_key_masked;
    assert.ok(lowBefore.endsWith('5678'), `更新失败后原 Key 脱敏不应变化: ${lowBefore}`);
    await main.evaluate(`document.querySelector('#update-account-key').value = 'sk-mock-low-new-0000'`);
    await clickText(main, '.modal .btn', '确认更新', { exact: true });
    await waitGone(main, '.modal', { timeoutMs: 8000 });
    await waitText(main, '.accounts-table', 'sk-****0000', { timeoutMs: 8000 });
    log('更新 Key 失败保留原值、成功后脱敏更新');

    // 10. Floating specified account fallback when account disabled.
    await apiOk(main, 'PATCH', '/api/v1/settings', { floating_visible: true, floating_account: work.id });
    const floating = await runner.connectFloating();
    await waitText(floating, '.floating-row', '88.88', { timeoutMs: 8000 });
    await apiOk(main, 'PATCH', `/api/v1/accounts/${work.id}`, { enabled: false });
    await waitToast(main, '原指定账号不可用', 8000);
    const settingsAfterFallback = await apiOk(main, 'GET', '/api/v1/settings');
    assert.equal(settingsAfterFallback.floating_account, 'auto');
    await waitText(floating, '.floating-row', '5.00', { timeoutMs: 8000 });
    await apiOk(main, 'PATCH', `/api/v1/accounts/${low.id}`, { enabled: false });
    await waitText(floating, '.floating-window__placeholder', '暂无可用账户', { timeoutMs: 8000 });
    await apiOk(main, 'PATCH', `/api/v1/accounts/${work.id}`, { enabled: true });
    await waitText(floating, '.floating-row', '88.88', { timeoutMs: 8000 });
    await apiOk(main, 'PATCH', `/api/v1/accounts/${low.id}`, { enabled: true });
    await apiOk(main, 'PATCH', '/api/v1/settings', { floating_visible: false });
    floating.close();
    log('悬浮窗指定账号失效回退自动、占位与内容更新验证');

    // 11. Delete low account with confirmation and verify cascade.
    await waitFor(main, `Boolean(document.querySelector('.accounts-table tr[data-account-id="${low.id}"]'))`);
    await clickSelector(main, `.accounts-table tr[data-account-id="${low.id}"] [data-action="delete"]`);
    await waitSelector(main, '.modal');
    const deleteText = await main.evaluate(`document.querySelector('.modal')?.innerText || ''`);
    assert.ok(deleteText.includes('不可恢复'), '删除确认缺少不可恢复提示');
    await clickText(main, '.modal .btn', '确认删除', { exact: true });
    await waitGone(main, '.modal', { timeoutMs: 8000 });
    await waitGone(main, `.accounts-table tr[data-account-id="${low.id}"]`, { timeoutMs: 8000 });
    const counts = JSON.parse(runner.seed(['counts']));
    assert.equal(counts.accounts, 1);
    assert.equal(counts.query_statuses, 1);
    assert.equal(counts.notification_states, 0);
    assert.equal(counts.balance_snapshots, 1);
    assert.equal(counts.balance_details, 2);
    log('删除账号级联清理验证', JSON.stringify(counts));

    // 12. Credential abnormal + recovery (restart with DB mutation).
    await runner.quit();
    runner.seed(['status', '--account-id', work.id, '--credential-status', 'decrypt_failed', '--cipher-invalid']);
    await runner.start();
    main = await runner.connectMain();
    await runner.waitForDashboard();
    await waitText(main, '.account-card', '凭证异常', { timeoutMs: 10000 });
    await clickSelector(main, `.account-card[data-account-id="${work.id}"] [data-action="reenter"]`);
    await waitSelector(main, '#update-account-key');
    await main.evaluate(`document.querySelector('#update-account-key').value = 'sk-mock-recovered-9999'`);
    await clickText(main, '.modal .btn', '重新录入', { exact: true });
    await waitGone(main, '.modal', { timeoutMs: 8000 });
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/accounts/${work.id}');
      return r.code === 0 && r.data.credential_status === 'normal' && r.data.api_key_masked.endsWith('9999');
    })()`, { timeoutMs: 8000 });
    log('凭证异常模拟与重新录入恢复成功');

    const errors = [...main.errors];
    assert.deepEqual(errors, [], `控制台错误: ${errors.join(' | ')}`);
    log('全链路通过，无控制台错误');
  } finally {
    await runner.quit();
    runner.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
