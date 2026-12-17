'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('formatMoney formats decimal strings without floating point loss', async () => {
  const { formatMoney } = await import('../src/js/utils/money.js');
  assert.equal(formatMoney('110'), '110.00');
  assert.equal(formatMoney('1234.5'), '1,234.50');
  assert.equal(formatMoney('1234567.891'), '1,234,567.891');
  assert.equal(formatMoney('0'), '0.00');
  assert.equal(formatMoney('0.005'), '0.005');
  assert.equal(formatMoney('-1234.5'), '-1,234.50');
  assert.equal(formatMoney('-0.00'), '0.00');
  assert.equal(formatMoney('not-a-number'), 'not-a-number');
  assert.equal(formatMoney(''), '--');
});

test('formatMoney preserves huge integer precision', async () => {
  const { formatMoney } = await import('../src/js/utils/money.js');
  assert.equal(formatMoney('123456789012345678.90'), '123,456,789,012,345,678.90');
});

test('currency helpers handle known and unknown currencies', async () => {
  const { currencySymbol, formatCurrencyAmount } = await import('../src/js/utils/money.js');
  assert.equal(currencySymbol('CNY'), '¥');
  assert.equal(currencySymbol('USD'), '$');
  assert.equal(currencySymbol('EUR'), 'EUR');
  assert.equal(formatCurrencyAmount('CNY', '110'), '¥ 110.00');
  assert.equal(formatCurrencyAmount('EUR', '5.5'), 'EUR 5.50');
});
