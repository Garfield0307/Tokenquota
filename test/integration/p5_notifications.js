'use strict';

const assert = require('node:assert/strict');
const { AppRunner } = require('./lib/appRunner.js');
const { sleep, waitFor } = require('./lib/cdp.js');
const { waitText, apiOk } = require('./lib/ui.js');

function log(step, detail = '') {
  console.log(`[P5-06] ${step}${detail ? ` -> ${detail}` : ''}`);
}

async function waitForLog(runner, predicate, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = runner.readBackendLogs();
    if (predicate(text)) {
      return text;
    }
    await sleep(250);
  }
  throw new Error('等待后端日志条件超时');
}

function countNotificationLogs(text) {
  return text.split(/\r?\n/).filter((line) => line.includes('notification_send_result')).length;
}

async function main() {
  const runner = new AppRunner('p5-notify');
  log('启动临时 Electron + Mock sidecar', runner.tempRoot);
  try {
    await runner.start({ mockState: { scenario_id: 'notify-1' } });
    const main = await runner.connectMain();
    await runner.waitForOnboarding();
    await sleep(4200);

    await main.evaluate(`(() => {
      window.__p5notifications = [];
      window.tqDesktop.events.on('notification', (data) => window.__p5notifications.push(data));
    })()`);

    const lowAccount = await apiOk(main, 'POST', '/api/v1/accounts', {
      api_key: 'sk-mock-low-notify-1234',
      name: '提醒账号',
    });
    await runner.waitForDashboard();
    await waitFor(main, `Boolean(document.querySelector('.account-card[data-account-id="${lowAccount.id}"]'))`, { timeoutMs: 8000 });
    runner.seed(['status', '--account-id', lowAccount.id, '--next-refresh-at', '2020-01-01T00:00:00Z']);

    // Wake automatic round -> low balance notification.
    const wakeResult = await apiOk(main, 'POST', '/api/v1/system/wake');
    assert.equal(wakeResult.started, true, `唤醒轮次未启动: ${JSON.stringify(wakeResult)}`);
    await waitFor(main, `document.querySelector('.account-card[data-account-id="${lowAccount.id}"]')?.innerText.includes('¥ 5.00')`, { timeoutMs: 10000 });
    const logText = await waitForLog(
      runner,
      (text) => text.includes('notification_send_result') && text.includes('"notification_type":"low_balance"'),
    );
    const notifications = await main.evaluateJson(`JSON.stringify(window.__p5notifications)`);
    assert.equal(notifications.length >= 1, true);
    const single = notifications.find((item) => (item.notificationType || item.notification_type) === 'low_balance');
    assert.ok(single, `未收到低余额通知事件: ${JSON.stringify(notifications)}`);
    assert.equal(single.kind, 'single');
    assert.ok(String(single.body).includes('5.00'), `通知正文缺少余额: ${single.body}`);
    assert.ok(String(single.body).includes('10.00'), `通知正文缺少阈值: ${single.body}`);
    assert.ok(!String(single.body).includes('sk-mock'), '通知正文不应包含 API Key');
    assert.ok(logText.includes('"result":"success"'), '通知发送结果日志应记录成功');
    assert.ok(!logText.includes('sk-mock-low-notify-1234'), '日志不应包含 API Key');
    assert.ok(!logText.includes('提醒账号'), '日志不应包含账号备注名');
    log('低余额通知 SSE → Toast → 内部日志成功', single.body);

    // Manual refresh must not send notification.
    const manualAccount = await apiOk(main, 'POST', '/api/v1/accounts', {
      api_key: 'sk-mock-low-manual-5678',
      name: '手动刷新账号',
    });
    await waitFor(main, `Boolean(document.querySelector('.account-card[data-account-id="${manualAccount.id}"]'))`, { timeoutMs: 8000 });
    const beforeManual = countNotificationLogs(runner.readBackendLogs());
    await apiOk(main, 'POST', `/api/v1/accounts/${manualAccount.id}/refresh`);
    await waitFor(main, `document.querySelector('.account-card[data-account-id="${manualAccount.id}"]')?.innerText.includes('¥ 5.00')`, { timeoutMs: 10000 });
    await sleep(900);
    const afterManual = countNotificationLogs(runner.readBackendLogs());
    assert.equal(afterManual, beforeManual, '手动刷新不应产生系统通知');
    log('手动刷新不发通知验证');

    // Disabling low balance notification prevents notification on next wake.
    await apiOk(main, 'PATCH', '/api/v1/settings', { notif_low_balance: false });
    await sleep(300);
    const secondWakeAccount = await apiOk(main, 'POST', '/api/v1/accounts', {
      api_key: 'sk-mock-low-second-3333',
      name: '二次提醒账号',
    });
    await waitFor(main, `Boolean(document.querySelector('.account-card[data-account-id="${secondWakeAccount.id}"]'))`, { timeoutMs: 8000 });
    runner.seed(['status', '--account-id', secondWakeAccount.id, '--next-refresh-at', '2020-01-01T00:00:00Z']);
    const beforeSecondWake = countNotificationLogs(runner.readBackendLogs());
    const secondWake = await apiOk(main, 'POST', '/api/v1/system/wake');
    assert.equal(secondWake.started, true);
    await waitFor(main, `document.querySelector('.account-card[data-account-id="${secondWakeAccount.id}"]')?.innerText.includes('¥ 5.00')`, { timeoutMs: 10000 });
    await sleep(900);
    const afterSecondWake = countNotificationLogs(runner.readBackendLogs());
    assert.equal(afterSecondWake, beforeSecondWake, '关闭低余额提醒后不应发送通知');
    await apiOk(main, 'PATCH', '/api/v1/settings', { notif_low_balance: true });
    log('通知开关对下一次自动轮次生效');

    assert.deepEqual(main.errors, [], `控制台错误: ${main.errors.join(' | ')}`);
    log('通知全链路通过');
  } finally {
    await runner.quit();
    runner.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
