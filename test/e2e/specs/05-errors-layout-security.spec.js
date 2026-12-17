'use strict';

const { test, expect } = require('@playwright/test');
const {
  sleep,
  createWorkspace,
  launchApp,
  waitReady,
  waitOnboarding,
  apiOk,
  closeApp,
} = require('../helpers/app.js');

test('渲染安全边界、页面刷新后恢复与事件继续工作', async () => {
  const workspace = createWorkspace('security');
  let app = null;
  try {
    ({ app } = await launchApp(workspace));
    let page = await app.firstWindow();
    await waitOnboarding(page);
    await sleep(4200);

    const security = await page.evaluate(async () => {
      const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '';
      let badPath = 'resolved';
      try {
        await window.tqDesktop.api.request('GET', '/etc/passwd');
      } catch {
        badPath = 'rejected';
      }
      let badMethod = 'resolved';
      try {
        await window.tqDesktop.api.request('TRACE', '/api/v1/settings');
      } catch {
        badMethod = 'rejected';
      }
      let directFetch = 'resolved';
      try {
        await fetch('https://example.com');
      } catch {
        directFetch = 'rejected';
      }
      return {
        requireType: typeof window.require,
        processType: typeof window.process,
        csp,
        badPath,
        badMethod,
        directFetch,
        bridgeKeys: Object.keys(window.tqDesktop || {}).sort(),
      };
    });
    expect(security.requireType).toBe('undefined');
    expect(security.processType).toBe('undefined');
    expect(security.csp).toContain("default-src 'self'");
    expect(security.csp).toContain("connect-src 'none'");
    expect(security.badPath).toBe('rejected');
    expect(security.badMethod).toBe('rejected');
    expect(security.directFetch).toBe('rejected');
    expect(security.bridgeKeys).toEqual([
      'api', 'app', 'dialog', 'events', 'floating', 'runtime', 'shell', 'theme', 'window',
    ]);

    const created = await apiOk(page, 'POST', '/api/v1/accounts', { api_key: 'sk-mock-ok-e2e-security', name: '安全测试账号' });
    await expect(page.locator(`.account-card[data-account-id="${created.id}"]`)).toBeVisible();

    await page.reload();
    await waitReady(page);
    await expect(page.locator('.view--dashboard')).toBeVisible();
    await expect(page.locator(`.account-card[data-account-id="${created.id}"]`)).toBeVisible();

    await page.evaluate(() => {
      window.__e2eEvents = [];
      window.tqDesktop.events.on('settings_updated', (data) => {
        window.__e2eEvents.push(data && data.changed_keys);
      });
    });
    await apiOk(page, 'PATCH', '/api/v1/settings', { detailed_log: true });
    await expect.poll(() => page.evaluate(() => window.__e2eEvents.length), { timeout: 8000 }).toBeGreaterThan(0);
    await apiOk(page, 'PATCH', '/api/v1/settings', { detailed_log: false });

    const sizes = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('index.html'));
      win.setSize(1280, 800);
      return win.getSize();
    });
    expect(sizes).toEqual([1280, 800]);
    await page.locator('.page-error').count();
  } finally {
    await closeApp(app);
    workspace.cleanup();
  }
});
