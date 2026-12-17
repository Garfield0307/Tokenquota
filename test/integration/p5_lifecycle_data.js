'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { AppRunner } = require('./lib/appRunner.js');
const { sleep, waitFor, connectTarget } = require('./lib/cdp.js');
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

const WORK_KEY = 'sk-mock-ok-data-1234';

function log(step, detail = '') {
  console.log(`[P5-01/03/04/07] ${step}${detail ? ` -> ${detail}` : ''}`);
}

async function closeModalIfAny(client) {
  const has = await client.evaluate(`Boolean(document.querySelector('.modal'))`);
  if (has) {
    await clickSelector(client, '.modal__close');
    await waitGone(client, '.modal');
  }
}

async function expectAddError(client, key, name) {
  await clickText(client, '.page-head .btn', '添加账号');
  await waitSelector(client, '#add-account-key');
  await client.evaluate(`(() => {
    document.querySelector('#add-account-key').value = ${JSON.stringify(key)};
    document.querySelector('#add-account-name').value = ${JSON.stringify(name)};
  })()`);
  await clickText(client, '.modal .btn', '保存', { exact: true });
  await waitSelector(client, '.modal .form-error:not([hidden]), .modal .field__error:not([hidden])', { timeoutMs: 8000 });
  const message = await client.evaluate(`(document.querySelector('.modal .form-error:not([hidden])') || document.querySelector('.modal .field__error:not([hidden])') || {}).textContent || ''`);
  await closeModalIfAny(client);
  return message;
}

async function waitForOnboardingAfterRestart(runner, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const client = await connectTarget(
        runner.port,
        (target) => target.url.includes('/index.html'),
        3000,
      );
      const ready = await client.evaluate(`(async () => {
        if (!document.querySelector('.onboarding')) return false;
        const r = await window.tqDesktop.api.get('/api/v1/settings');
        return Boolean(r && r.code === 0);
      })()`);
      if (ready) {
        return client;
      }
      client.close();
    } catch (error) {
      lastError = error;
    }
    await sleep(300);
  }
  throw new Error(`等待重启后的引导页超时: ${lastError ? lastError.message : ''}`);
}

async function main() {
  const runner = new AppRunner('p5-data');
  log('启动临时 Electron + Mock sidecar', runner.tempRoot);
  try {
    await runner.start({ mockState: { scenario_id: 'data-1' } });
    let main = await runner.connectMain();
    await runner.waitForOnboarding();
    await sleep(4200);

    // 1. Add from onboarding (success) and navigate dashboard.
    await clickText(main, '.onboarding__actions .btn', '添加第一个账号');
    await waitSelector(main, '#add-account-key');
    await main.evaluate(`(() => {
      document.querySelector('#add-account-key').value = ${JSON.stringify(WORK_KEY)};
      document.querySelector('#add-account-name').value = '数据主账号';
    })()`);
    await clickText(main, '.modal .btn', '保存', { exact: true });
    await waitFor(main, `Boolean(document.querySelector('.view--dashboard'))`, { timeoutMs: 10000 });

    // 2. Validation errors for upstream failure classes.
    await clickText(main, '[data-route]', '账号管理', { exact: true });
    await waitSelector(main, '.accounts-table');
    const forbidError = await expectAddError(main, 'sk-mock-forbid-1', '无权限');
    assert.ok(forbidError.includes('无权限') || forbidError.includes('受限'), `403 提示异常: ${forbidError}`);
    const limitError = await expectAddError(main, 'sk-mock-limit-1', '限流');
    assert.ok(limitError.includes('无权限') || limitError.includes('频繁'), `429 提示异常: ${limitError}`);
    const netError = await expectAddError(main, 'sk-mock-net-1', '网络');
    assert.ok(netError.includes('平台') || netError.includes('网络'), `网络异常提示异常: ${netError}`);
    const serverError = await expectAddError(main, 'sk-mock-500-1', '服务异常');
    assert.ok(serverError.length > 0, '500 校验错误提示为空');
    log('403/429/网络/500 校验错误提示', JSON.stringify([forbidError, limitError, netError, serverError]));

    // 3. 402 key is accepted by connectivity check; query fails later with 402.
    await clickText(main, '.page-head .btn', '添加账号');
    await waitSelector(main, '#add-account-key');
    await main.evaluate(`(() => {
      document.querySelector('#add-account-key').value = 'sk-mock-402-1111';
      document.querySelector('#add-account-name').value = '余额不足账号';
    })()`);
    await clickText(main, '.modal .btn', '保存', { exact: true });
    await waitFor(main, `document.querySelectorAll('.accounts-table tbody tr').length === 2`, { timeoutMs: 10000 });
    const accounts = (await apiOk(main, 'GET', '/api/v1/accounts')).items;
    const work = accounts.find((item) => item.name === '数据主账号');
    const insufficient = accounts.find((item) => item.name === '余额不足账号');
    assert.ok(work && insufficient);

    // 4. Detail page for never-success account shows empty states.
    await apiOk(main, 'PATCH', '/api/v1/settings', { refresh_interval_minutes: 60 });
    await clickText(main, '[data-route]', '总览', { exact: true });
    await waitSelector(main, '.account-card');
    await clickSelector(main, `.account-card[data-account-id="${insufficient.id}"]`);
    await waitSelector(main, '.view--detail .detail');
    await waitText(main, '.detail', '暂无余额数据', { timeoutMs: 8000 });
    await waitFor(main, `Boolean(document.querySelector('.trend-chart__state')?.textContent?.includes('暂无历史数据'))`, { timeoutMs: 8000 });
    await clickSelector(main, '.detail-header__back');
    await waitSelector(main, '.view--dashboard');
    log('无快照账号详情与趋势空状态验证');

    // 5. Global refresh mixes success and 402 failure.
    await clickText(main, '.summary__actions .btn', '刷新全部');
    await waitSelector(main, '.modal .refresh-result', { timeoutMs: 15000 });
    const resultInfo = await main.evaluateJson(`JSON.stringify({
      stats: Array.from(document.querySelectorAll('.refresh-result__stat')).map((n) => n.textContent.trim()),
      details: Array.from(document.querySelectorAll('.result-details__summary')).map((n) => n.textContent),
      text: document.querySelector('.modal')?.textContent || '',
    })`);
    assert.deepEqual(resultInfo.stats, ['1成功', '1失败', '0跳过']);
    assert.ok(resultInfo.text.includes('余额不足或请求被拒绝'), `缺少 402 失败明细: ${resultInfo.text}`);
    await clickText(main, '.modal .btn', '知道了', { exact: true });
    await waitGone(main, '.modal');
    await waitFor(main, `document.querySelector('.account-card[data-account-id="${insufficient.id}"]')?.innerText.includes('余额不足或请求被拒绝')`, { timeoutMs: 8000 });
    await waitText(main, '.account-card', '100.00', { timeoutMs: 8000 });
    log('全局刷新混合结果与 402 失败保留提示', JSON.stringify(resultInfo.stats));

    // 6. Seed trend snapshots and restart.
    await runner.quit();
    runner.seed([
      'snapshots',
      '--account-id', work.id,
      '--count', '8',
      '--hours-step', '0.5',
      '--currencies', 'CNY,USD',
      '--base', '80',
      '--step-cny', '10',
    ]);
    runner.seed(['status', '--account-id', work.id, '--next-refresh-at', '2026-12-16T12:00:00Z']);
    runner.seed(['status', '--account-id', insufficient.id, '--next-refresh-at', '2026-12-16T12:00:00Z']);
    runner.writeMockState({
      scenario_id: 'data-2',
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
    await runner.start();
    main = await runner.connectMain();
    await runner.waitForDashboard();
    await waitSelector(main, `.account-card[data-account-id="${work.id}"]`);
    log('重启后加载快照数据');

    // 7. Trend chart with real seed data, currencies and ranges.
    await clickSelector(main, `.account-card[data-account-id="${work.id}"]`);
    await waitSelector(main, '.trend-chart__svg', { timeoutMs: 10000 });
    const trend = await main.evaluateJson(`JSON.stringify({
      name: document.querySelector('.detail-header__name')?.textContent,
      totals: Array.from(document.querySelectorAll('.detail-currency__total')).map((n) => n.textContent),
      currencyButtons: Array.from(document.querySelectorAll('.trend-controls .segmented__button')).map((n) => n.textContent),
      lines: document.querySelectorAll('.trend-chart__line').length,
      points: document.querySelectorAll('.trend-chart__point').length,
      axis: Array.from(document.querySelectorAll('.trend-chart__axis-label')).map((n) => n.textContent),
    })`);
    assert.equal(trend.name, '数据主账号');
    assert.ok(trend.lines >= 1, `趋势折线未渲染: ${JSON.stringify(trend)}`);
    await clickText(main, '.trend-controls .segmented__button', 'USD', { exact: true });
    await sleep(600);
    const usdAxis = await main.evaluate(`Array.from(document.querySelectorAll('.trend-chart__axis-label')).map((n) => n.textContent).join('|')`);
    assert.ok(usdAxis.includes('$'), `币种切换后坐标轴未更新: ${usdAxis}`);
    await clickText(main, '.trend-controls .segmented__button', '30 天', { exact: true });
    await sleep(600);
    await clickText(main, '.trend-controls .segmented__button', '90 天', { exact: true });
    await sleep(600);
    const svgPresent = await main.evaluate(`Boolean(document.querySelector('.trend-chart__svg'))`);
    assert.equal(svgPresent, true);
    log('趋势图 7/30/90 天与币种切换', JSON.stringify({ lines: trend.lines, points: trend.points }));

    // 8. Settings: theme sync floating, thresholds, interval, auto_start, detailed log.
    await clickText(main, '[data-route]', '设置', { exact: true });
    await waitText(main, '.settings-section__title', '常规');
    await setInputValue(main, '#setting-refresh-interval', '45', 'change');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.refresh_interval_minutes === 45;
    })()`, { timeoutMs: 6000 });
    await setInputValue(main, '#setting-refresh-interval', '60', 'change');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.refresh_interval_minutes === 60;
    })()`, { timeoutMs: 6000 });
    log('刷新间隔即时保存验证');

    await clickText(main, '.settings-nav__item', '通知', { exact: true });
    await waitText(main, '.settings-section__title', '通知');
    await setInputValue(main, '#setting-threshold-cny', '20', 'change');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.threshold_cny === '20.00';
    })()`, { timeoutMs: 6000 });
    log('通知阈值保存验证');

    await clickText(main, '.settings-nav__item', '外观', { exact: true });
    await waitSelector(main, '#setting-theme-dark');
    await clickSelector(main, '#setting-theme-dark');
    await waitFor(main, `document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 5000 });
    await clickText(main, '.settings-nav__item', '悬浮窗', { exact: true });
    await waitText(main, '.settings-section__title', '悬浮窗');
    await clickSelector(main, '#setting-floating-visible');
    const floating = await runner.connectFloating();
    await waitFor(floating, `document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 6000 });
    await waitFor(floating, `Boolean(document.querySelector('.floating-row'))`, { timeoutMs: 6000 });
    await clickText(main, '.settings-nav__item', '外观', { exact: true });
    await clickSelector(main, '#setting-theme-light');
    await waitFor(floating, `document.documentElement.dataset.theme === 'light'`, { timeoutMs: 6000 });
    await waitFor(main, `document.documentElement.dataset.theme === 'light'`, { timeoutMs: 5000 });
    floating.close();
    log('主题深/浅色主窗口与悬浮窗同步');

    await clickText(main, '.settings-nav__item', '常规', { exact: true });
    await waitText(main, '.settings-section__title', '常规');
    await clickSelector(main, '#setting-auto-start');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.auto_start === true;
    })()`, { timeoutMs: 6000 });
    await sleep(500);
    const autoStartLogs = runner.readBackendLogs();
    assert.ok(!autoStartLogs.includes('auto_start_apply_failed'), '开机自启应用失败日志不应出现');
    await clickSelector(main, '#setting-auto-start');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.auto_start === false;
    })()`, { timeoutMs: 6000 });
    log('开机自启注册/取消验证');

    await clickText(main, '.settings-nav__item', '诊断', { exact: true });
    await waitSelector(main, '#setting-detailed-log');
    await clickSelector(main, '#setting-detailed-log');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.detailed_log === true;
    })()`, { timeoutMs: 6000 });
    await clickSelector(main, '#setting-detailed-log');
    await waitFor(main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r.code === 0 && r.data.detailed_log === false;
    })()`, { timeoutMs: 6000 });
    log('详细日志开关验证');

    // 9. Diagnostics export via backend API + shell path restriction.
    const exportDir = path.join(runner.tempRoot, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exportPath = path.join(exportDir, 'TokenQuota-diagnostics.zip');
    const exported = await apiOk(main, 'POST', '/api/v1/diagnostics/export', { path: exportPath });
    assert.equal(fs.existsSync(exportPath), true);
    assert.equal(exported.file_name, 'TokenQuota-diagnostics.zip');
    const invalidShow = await main.evaluateJson(`(async () => JSON.stringify(await window.tqDesktop.shell.showInFolder('C:\\\\Windows\\\\win.ini')))()`);
    assert.equal(invalidShow.ok, false);
    log('诊断包导出与受控文件定位验证', JSON.stringify({ size: exported.size_bytes }));

    // 10. Restore default settings keeps accounts.
    await clickText(main, '.settings-nav__item', '数据', { exact: true });
    await waitText(main, '.settings-section__title', '数据');
    await clickText(main, '.btn', '恢复默认设置', { exact: true });
    await waitSelector(main, '.modal');
    const restoreText = await main.evaluate(`document.querySelector('.modal')?.innerText || ''`);
    assert.ok(restoreText.includes('不会删除账号'), '恢复默认说明缺少不影响账号提示');
    await clickText(main, '.modal .btn', '恢复默认', { exact: true });
    await waitGone(main, '.modal', { timeoutMs: 8000 });
    const defaults = await apiOk(main, 'GET', '/api/v1/settings');
    assert.equal(defaults.refresh_interval_minutes, 30);
    assert.equal(defaults.threshold_cny, '10.00');
    assert.equal(defaults.theme, 'system');
    assert.equal(defaults.floating_visible, false);
    assert.equal(defaults.auto_start, false);
    const accountsAfterReset = await apiOk(main, 'GET', '/api/v1/accounts');
    assert.equal(accountsAfterReset.items.length, 2);
    log('恢复默认设置范围与账号保留验证');

    // 11. Clear local data with two confirmations -> restart -> onboarding.
    await clickText(main, '.btn', '清除本地数据', { exact: true });
    await waitSelector(main, '.modal');
    assert.equal(await main.evaluate(`document.querySelector('.modal__title')?.textContent`), '清除本地数据');
    await clickText(main, '.modal .btn', '继续', { exact: true });
    await waitFor(main, `document.querySelector('.modal__title')?.textContent === '确认清除本地数据'`, { timeoutMs: 5000 });
    await clickText(main, '.modal .btn', '确认清除', { exact: true });
    await sleep(800);
    try {
      main.close();
    } catch {
      // Ignore.
    }
    main = await waitForOnboardingAfterRestart(runner);
    runner.main = main;
    const afterClear = await apiOk(main, 'GET', '/api/v1/accounts');
    assert.equal(afterClear.total, 0);
    const settingsAfterClear = await apiOk(main, 'GET', '/api/v1/settings');
    assert.equal(settingsAfterClear.refresh_interval_minutes, 30);
    assert.equal(settingsAfterClear.theme, 'system');
    const logText = runner.readBackendLogs();
    assert.ok(logText.includes('db_created'), '清空重启后应重新初始化数据库');
    log('清除数据两次确认、重启并进入初始引导验证');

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
