'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function installBridge(handler) {
  const calls = [];
  globalThis.window = {
    tqDesktop: {
      api: {
        request: async (method, path, body) => {
          calls.push({ method, path, body });
          return handler(method, path, body);
        },
      },
    },
  };
  return calls;
}

test('api boundary converts envelopes, requests bodies and errors', async () => {
  const calls = installBridge(async (method, path) => {
    if (path === '/api/v1/settings' && method === 'GET') {
      return {
        code: 0,
        message: 'ok',
        data: { refresh_interval_minutes: 30, threshold_cny: '10.00', main_window_state: null },
      };
    }
    if (path === '/api/v1/settings' && method === 'PATCH') {
      return { code: 0, message: 'ok', data: { refresh_interval_minutes: 45 } };
    }
    if (path === '/api/v1/accounts' && method === 'POST') {
      return { code: 0, message: 'ok', data: { id: 'acc_1', api_key_masked: 'sk-****1234' } };
    }
    if (path.startsWith('/api/v1/accounts/acc_1/trend')) {
      return { code: 0, message: 'ok', data: { points: [{ fetched_at: '2026-12-15T08:00:00Z' }] } };
    }
    if (path === '/api/v1/accounts/acc_x') {
      return {
        code: 11001,
        message: 'API Key 无效或已失效',
        data: { fields: [{ field: 'api_key', message: '无效' }] },
      };
    }
    return { code: 0, message: 'ok', data: null };
  });
  const { api, ApiError } = await import('../src/js/api.js');
  try {
    const settings = await api.getSettings();
    assert.equal(settings.refreshIntervalMinutes, 30);
    assert.equal(settings.thresholdCny, '10.00');
    assert.equal(settings.mainWindowState, null);

    await api.patchSettings({ refreshIntervalMinutes: 45, autoStart: true });
    assert.equal(calls[calls.length - 1].method, 'PATCH');
    assert.deepEqual(calls[calls.length - 1].body, {
      refresh_interval_minutes: 45,
      auto_start: true,
    });

    const account = await api.createAccount({ apiKey: 'sk-abc', name: '工作' });
    assert.equal(account.apiKeyMasked, 'sk-****1234');
    assert.deepEqual(calls[calls.length - 1].body, { api_key: 'sk-abc', name: '工作' });

    const trend = await api.getTrend('acc_1', {
      currency: 'USD',
      range: '30d',
      tzOffsetMinutes: 480,
    });
    assert.equal(trend.points[0].fetchedAt, '2026-12-15T08:00:00Z');
    const trendCall = calls[calls.length - 1];
    assert.ok(trendCall.path.includes('/api/v1/accounts/acc_1/trend?'));
    assert.ok(trendCall.path.includes('currency=USD'));
    assert.ok(trendCall.path.includes('range=30d'));
    assert.ok(trendCall.path.includes('tz_offset_minutes=480'));

    await assert.rejects(
      () => api.getAccount('acc_x'),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.code, 11001);
        assert.equal(error.message, 'API Key 无效或已失效');
        assert.deepEqual(error.data.fields, [{ field: 'api_key', message: '无效' }]);
        return true;
      },
    );
  } finally {
    delete globalThis.window;
  }
});

test('api converts IPC failures and missing bridge to 50001', async () => {
  const { api } = await import('../src/js/api.js');
  delete globalThis.window;
  await assert.rejects(
    () => api.getSettings(),
    (error) => error.code === 50001 && error.message === '本地服务不可用',
  );
  globalThis.window = {
    tqDesktop: {
      api: {
        request: async () => {
          throw new Error('ipc failed');
        },
      },
    },
  };
  try {
    await assert.rejects(
      () => api.getSettings(),
      (error) => error.code === 50001 && error.message === '本地服务不可用',
    );
  } finally {
    delete globalThis.window;
  }
});
