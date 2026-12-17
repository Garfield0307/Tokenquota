'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('validateInterval accepts 1-60 integers only', async () => {
  const { validateInterval } = await import('../src/js/utils/validation.js');
  assert.deepEqual(validateInterval('30'), { ok: true, value: 30 });
  assert.equal(validateInterval('0').ok, false);
  assert.equal(validateInterval('61').ok, false);
  assert.equal(validateInterval('1.5').ok, false);
  assert.equal(validateInterval('').ok, false);
});

test('normalizeThreshold handles empty, decimals and invalid input', async () => {
  const { normalizeThreshold } = await import('../src/js/utils/validation.js');
  assert.deepEqual(normalizeThreshold(''), { ok: true, value: '0.00' });
  assert.deepEqual(normalizeThreshold('  '), { ok: true, value: '0.00' });
  assert.deepEqual(normalizeThreshold('10'), { ok: true, value: '10.00' });
  assert.deepEqual(normalizeThreshold('10.5'), { ok: true, value: '10.50' });
  assert.deepEqual(normalizeThreshold('0'), { ok: true, value: '0.00' });
  assert.equal(normalizeThreshold('-1').ok, false);
  assert.equal(normalizeThreshold('1.234').ok, false);
  assert.equal(normalizeThreshold('abc').ok, false);
});

test('api key and account name validation', async () => {
  const { validateApiKey, validateAccountName } = await import('../src/js/utils/validation.js');
  assert.deepEqual(validateApiKey('  sk-abc  '), { ok: true, value: 'sk-abc' });
  assert.equal(validateApiKey('   ').ok, false);
  assert.equal(validateApiKey('x'.repeat(201)).ok, false);
  assert.deepEqual(validateAccountName('', { allowEmpty: true }), { ok: true, value: '' });
  assert.equal(validateAccountName('', { allowEmpty: false }).ok, false);
  assert.equal(validateAccountName('x'.repeat(31)).ok, false);
  assert.deepEqual(validateAccountName(' 工作 ', { allowEmpty: false }), { ok: true, value: '工作' });
});
