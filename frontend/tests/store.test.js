'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('account reducers keep accounts sorted and handle delete events', async () => {
  const {
    sortAccounts,
    upsertAccount,
    applyAccountEvent,
  } = await import('../src/js/store.js');
  const accounts = [
    { id: 'a', createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b', createdAt: '2026-12-12T00:00:00Z' },
  ];
  assert.deepEqual(sortAccounts(accounts).map((item) => item.id), ['b', 'a']);
  const added = upsertAccount(accounts, { id: 'c', createdAt: '2026-12-11T00:00:00Z' });
  assert.deepEqual(added.map((item) => item.id), ['b', 'c', 'a']);
  const updated = applyAccountEvent(accounts, {
    action: 'query_finished',
    accountId: 'a',
    account: { id: 'a', createdAt: '2026-12-10T00:00:00Z', name: '新名称' },
  });
  assert.equal(updated.find((item) => item.id === 'a').name, '新名称');
  const deleted = applyAccountEvent(accounts, { action: 'deleted', accountId: 'a', account: null });
  assert.deepEqual(deleted.map((item) => item.id), ['b']);
});

test('refresh reducers merge rounds and track last result', async () => {
  const {
    applyRefreshProgress,
    applyRefreshResult,
    normalizeRefreshStatus,
    selectManualGlobalRound,
  } = await import('../src/js/store.js');
  let refresh = { rounds: {}, lastResult: null, lastCompletedRoundId: null };
  refresh = applyRefreshProgress(refresh, {
    roundId: 'r1',
    triggerSource: 'manual_global',
    status: 'running',
    startedAt: '2026-12-15T08:00:00Z',
    finishedAt: null,
  });
  assert.equal(selectManualGlobalRound(refresh).roundId, 'r1');
  refresh = applyRefreshProgress(refresh, {
    roundId: 'r1',
    triggerSource: 'manual_global',
    status: 'completed',
  });
  assert.equal(selectManualGlobalRound(refresh), null);
  assert.equal(refresh.lastCompletedRoundId, 'r1');
  refresh = applyRefreshProgress(refresh, {
    roundId: 'r2',
    triggerSource: 'scheduled',
    status: 'running',
  });
  refresh = applyRefreshResult(refresh, { roundId: 'r2', triggerSource: 'scheduled' });
  assert.equal(refresh.lastResult.roundId, 'r2');
  assert.deepEqual(refresh.rounds, {});

  const rounds = normalizeRefreshStatus({
    rounds: [
      { roundId: 'r3', status: 'running' },
      { roundId: 'r4', status: 'completed' },
    ],
  });
  assert.deepEqual(Object.keys(rounds), ['r3']);
});

test('createStore patches and notifies subscribers', async () => {
  const { createStore } = await import('../src/js/store.js');
  const instance = createStore({ count: 1, label: 'a' });
  const changes = [];
  const unsubscribe = instance.subscribe((state, changed) => {
    changes.push({ count: state.count, changed });
  });
  instance.patch({ count: 2 });
  instance.patch({ count: 2 });
  unsubscribe();
  instance.patch({ count: 3 });
  assert.equal(instance.getState().count, 3);
  assert.deepEqual(changes, [{ count: 2, changed: ['count'] }]);
});
