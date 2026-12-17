'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('floatingSizeClass switches classes by formatted amount length', async () => {
  const { floatingSizeClass } = await import('../src/js/utils/money.js');
  assert.equal(floatingSizeClass('12345678'), '');
  assert.equal(floatingSizeClass('123456789'), 'is-long');
  assert.equal(floatingSizeClass('12345678901'), 'is-xlong');
  assert.equal(floatingSizeClass('1234567890123'), 'is-xxlong');
  assert.equal(floatingSizeClass('123456789012345'), 'is-tiny');
  assert.equal(floatingSizeClass('12345678901234567'), 'is-micro');
});
