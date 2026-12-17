'use strict';

const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { AppRunner } = require('./lib/appRunner.js');
const { sleep, waitFor } = require('./lib/cdp.js');
const { apiOk, clickText, waitSelector, waitGone } = require('./lib/ui.js');

function log(step, detail = '') {
  console.log(`[P5-08] ${step}${detail ? ` -> ${detail}` : ''}`);
}

function sampleProcessTree(rootPid) {
  const script = `Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,KernelModeTime,UserModeTime | ConvertTo-Json -Compress`;
  const output = execFileSync('powershell', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    timeout: 15000,
  });
  const raw = output.trim();
  const all = raw ? JSON.parse(raw) : [];
  const list = Array.isArray(all) ? all : [all];
  const byParent = new Map();
  for (const proc of list) {
    const parent = proc.ParentProcessId;
    if (!byParent.has(parent)) {
      byParent.set(parent, []);
    }
    byParent.get(parent).push(proc);
  }
  const collected = [];
  const queue = [Number(rootPid)];
  const seen = new Set();
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) {
      continue;
    }
    seen.add(pid);
    const proc = list.find((item) => item.ProcessId === pid);
    if (proc) {
      collected.push(proc);
    }
    for (const child of byParent.get(pid) || []) {
      queue.push(child.ProcessId);
    }
  }
  const workingSetBytes = collected.reduce((sum, proc) => sum + Number(proc.WorkingSetSize || 0), 0);
  const cpuSeconds = collected.reduce(
    (sum, proc) => sum + (Number(proc.KernelModeTime || 0) + Number(proc.UserModeTime || 0)) / 1e7,
    0,
  );
  return {
    processCount: collected.length,
    memoryMb: Math.round((workingSetBytes / (1024 * 1024)) * 10) / 10,
    cpuSeconds: Math.round(cpuSeconds * 10) / 10,
  };
}

async function triggerRefresh(main) {
  const envelope = await main.evaluateJson(`(async () => JSON.stringify(await window.tqDesktop.api.request('POST', '/api/v1/refresh', undefined)))()`);
  if (envelope.code !== 0) {
    throw new Error(`刷新失败: ${JSON.stringify(envelope)}`);
  }
  await waitSelector(main, '.modal .refresh-result', { timeoutMs: 15000 });
  const stats = await main.evaluateJson(`JSON.stringify(Array.from(document.querySelectorAll('.refresh-result__stat')).map((node) => node.textContent.trim()))`);
  await clickText(main, '.modal .btn', '知道了', { exact: true });
  await waitGone(main, '.modal');
  return stats;
}

async function main() {
  const runner = new AppRunner('p5-stability');
  const samples = [];
  log('启动稳定性冒烟', runner.tempRoot);
  try {
    await runner.start({ mockState: { scenario_id: 'stability-1' } });
    const main = await runner.connectMain();
    await runner.waitForOnboarding();
    await sleep(4200);
    const first = await apiOk(main, 'POST', '/api/v1/accounts', {
      api_key: 'sk-mock-ok-stable-1111',
      name: '稳定账号一',
    });
    await apiOk(main, 'POST', '/api/v1/accounts', {
      api_key: 'sk-mock-ok-stable-2222',
      name: '稳定账号二',
    });
    await runner.waitForDashboard();
    await waitFor(main, `document.querySelectorAll('.account-card').length === 2`, { timeoutMs: 8000 });
    await apiOk(main, 'PATCH', '/api/v1/settings', { floating_visible: true });
    const floating = await runner.connectFloating();
    await waitFor(floating, `Boolean(document.querySelector('#floating-root')?.textContent?.trim())`, { timeoutMs: 8000 });

    const initialRefresh = await triggerRefresh(main);
    await waitFor(floating, `document.querySelectorAll('.floating-row').length >= 1`, { timeoutMs: 8000 });
    log('首次刷新结果', JSON.stringify(initialRefresh));
    const started = Date.now();
    samples.push({ elapsedSeconds: 0, ...sampleProcessTree(runner.child.pid) });

    for (let step = 1; step <= 9; step += 1) {
      await sleep(10000);
      if (step === 4 || step === 8) {
        const stats = await triggerRefresh(main);
        log(`第 ${step} 个采样点触发刷新`, JSON.stringify(stats));
      }
      const responsive = await main.evaluate(`Boolean(document.querySelector('.view--dashboard')) && Boolean(window.tqDesktop)`);
      const floatingRows = await floating.evaluate(`document.querySelectorAll('.floating-row').length`);
      assert.equal(responsive, true, '主窗口在长时间运行后失去响应');
      assert.ok(floatingRows >= 1, '悬浮窗长时间显示后内容缺失');
      const sample = {
        elapsedSeconds: Math.round((Date.now() - started) / 1000),
        ...sampleProcessTree(runner.child.pid),
      };
      samples.push(sample);
      log('采样', JSON.stringify(sample));
    }

    const logs = runner.readBackendLogs();
    assert.ok(logs.includes('app_started'), '后端运行日志缺失');
    assert.deepEqual(main.errors, [], `主窗口控制台错误: ${main.errors.join(' | ')}`);
    assert.deepEqual(floating.errors, [], `悬浮窗控制台错误: ${floating.errors.join(' | ')}`);
    floating.close();
    const summary = {
      durationSeconds: Math.round((Date.now() - started) / 1000),
      samples,
      firstAccountId: first.id,
      memoryDeltaMb: Math.round((samples[samples.length - 1].memoryMb - samples[0].memoryMb) * 10) / 10,
    };
    log('稳定性冒烟完成', JSON.stringify(summary));
  } finally {
    await runner.quit();
    runner.cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
