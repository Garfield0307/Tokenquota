'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('toCamel and toSnake map nested payloads', async () => {
  const { toCamel, toSnake, camelKey, snakeKey } = await import('../src/js/utils/keys.js');
  assert.equal(camelKey('refresh_interval_minutes'), 'refreshIntervalMinutes');
  assert.equal(camelKey('threshold_cny'), 'thresholdCny');
  assert.equal(snakeKey('refreshIntervalMinutes'), 'refresh_interval_minutes');
  assert.equal(snakeKey('thresholdCny'), 'threshold_cny');
  assert.equal(snakeKey('apiKey'), 'api_key');

  const camel = toCamel({
    total_accounts: 2,
    latest_snapshot: {
      fetched_at: '2026-12-15T08:00:00Z',
      balances: [{ total_balance: '10.00' }],
    },
  });
  assert.deepEqual(camel, {
    totalAccounts: 2,
    latestSnapshot: {
      fetchedAt: '2026-12-15T08:00:00Z',
      balances: [{ totalBalance: '10.00' }],
    },
  });
  const snake = toSnake({ refreshIntervalMinutes: 30, notifLowBalance: true });
  assert.deepEqual(snake, { refresh_interval_minutes: 30, notif_low_balance: true });
});

test('key conversion leaves primitives and dates alone', async () => {
  const { toCamel, toSnake } = await import('../src/js/utils/keys.js');
  assert.equal(toCamel('plain'), 'plain');
  assert.equal(toCamel(null), null);
  assert.equal(toSnake(42), 42);
  assert.deepEqual(toCamel([{ account_id: 'a' }]), [{ accountId: 'a' }]);
});
