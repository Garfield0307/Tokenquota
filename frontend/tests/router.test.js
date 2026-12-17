'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('parseRoute and buildHash cover all pages', async () => {
  const { parseRoute, buildHash, sameRoute } = await import('../src/js/router.js');
  assert.deepEqual(parseRoute(''), { name: 'dashboard', accountId: null, section: null });
  assert.deepEqual(parseRoute('#/detail/acc_123'), {
    name: 'detail',
    accountId: 'acc_123',
    section: null,
  });
  assert.deepEqual(parseRoute('#/settings/notifications'), {
    name: 'settings',
    accountId: null,
    section: 'notifications',
  });
  assert.equal(parseRoute('#/settings/unknown').section, 'general');
  assert.deepEqual(parseRoute('#/accounts'), { name: 'accounts', accountId: null, section: null });
  assert.equal(buildHash({ name: 'detail', accountId: 'a/b' }), '#/detail/a%2Fb');
  assert.equal(buildHash({ name: 'settings', section: 'data' }), '#/settings/data');
  assert.equal(buildHash({ name: 'unknown' }), '#/dashboard');
  assert.equal(sameRoute({ name: 'settings', section: 'data' }, { name: 'settings', section: 'data' }), true);
  assert.equal(sameRoute({ name: 'dashboard' }, { name: 'accounts' }), false);
});

test('createRouter navigates and notifies on hash changes', async () => {
  const { createRouter } = await import('../src/js/router.js');
  let hash = '#/dashboard';
  const changes = [];
  const router = createRouter({
    getHash: () => hash,
    setHash: (value) => {
      hash = value;
      changes.push(value);
    },
    onChange: (route) => changes.push(route.name),
  });
  router.navigate({ name: 'accounts' });
  assert.equal(hash, '#/accounts');
  assert.equal(router.getRoute().name, 'accounts');
  assert.deepEqual(changes, ['#/accounts', 'accounts']);
});
