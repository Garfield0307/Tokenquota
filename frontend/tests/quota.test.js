'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('quota utilities compute remaining percent and floating labels', async () => {
  const quota = await import('../src/js/utils/quota.js');
  assert.equal(quota.parsePercent('8%'), 8);
  assert.equal(quota.parsePercent('12.5%'), 12.5);
  assert.equal(quota.parsePercent('bad'), null);
  assert.equal(quota.remainingPercent({ usedPercent: '88.00' }), 12);
  assert.equal(quota.remainingPercent({ usedPercent: '150' }), 0);
  assert.equal(quota.remainingPercent({ remainingPercent: '12.00', usedPercent: '88.00' }), 12);
  assert.equal(quota.formatPercent(12.5), '12.5%');
  assert.equal(quota.formatPercent('12.00'), '12%');
  assert.equal(quota.formatPercent('84.19'), '84.19%');
  assert.equal(quota.formatPercent('bad'), '--');
  assert.equal(quota.formatPercent(null), '--');
  assert.equal(quota.floatingQuotaLabel({ windowKey: '5h', windowLabel: '5 小时' }), '5H');
  assert.equal(quota.floatingQuotaLabel({ windowKey: 'weekly', windowLabel: '每周' }), '7D');
  assert.equal(quota.floatingQuotaText({ usedPercent: '88.00' }), '12%');
  assert.equal(
    quota.floatingQuotaText({ usedPercent: '88.00', remainingValue: '1000' }),
    '1,000',
  );
  assert.equal(quota.quotaStatusLabel('exhausted'), '已用尽');
});

test('quota alert percent validation accepts 1-100 integers only', async () => {
  const { validateQuotaAlertPercent } = await import('../src/js/utils/validation.js');
  assert.deepEqual(validateQuotaAlertPercent('20'), { ok: true, value: 20 });
  assert.deepEqual(validateQuotaAlertPercent('1'), { ok: true, value: 1 });
  assert.deepEqual(validateQuotaAlertPercent('100'), { ok: true, value: 100 });
  assert.equal(validateQuotaAlertPercent('0').ok, false);
  assert.equal(validateQuotaAlertPercent('101').ok, false);
  assert.equal(validateQuotaAlertPercent('2.5').ok, false);
  assert.equal(validateQuotaAlertPercent('').ok, false);
});

