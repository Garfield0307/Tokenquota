'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('formatRelativeTime follows 24-hour relative rules', async () => {
  const { formatRelativeTime, formatLocalDateTime } = await import('../src/js/utils/time.js');
  const now = Date.parse('2026-12-15T08:00:00Z');
  assert.equal(formatRelativeTime(new Date(now - 20 * 1000).toISOString(), now), '刚刚');
  assert.equal(formatRelativeTime(new Date(now - 5 * 60 * 1000).toISOString(), now), '5分钟前');
  assert.equal(formatRelativeTime(new Date(now - 3 * 3600 * 1000).toISOString(), now), '3小时前');
  const oldIso = new Date(now - 25 * 3600 * 1000).toISOString();
  assert.equal(formatRelativeTime(oldIso, now), formatLocalDateTime(oldIso));
  assert.equal(formatRelativeTime(null, now), '--');
  // 24-hour boundary: 23:59:59 stays relative, 24:00 switches to absolute local time.
  const almostDay = new Date(now - (24 * 3600 - 1) * 1000).toISOString();
  assert.equal(formatRelativeTime(almostDay, now), '23小时前');
  const exactlyDay = new Date(now - 24 * 3600 * 1000).toISOString();
  assert.equal(formatRelativeTime(exactlyDay, now), formatLocalDateTime(exactlyDay));
});

test('local time helpers format and handle invalid values', async () => {
  const {
    formatLocalDate,
    formatLocalTime,
    formatLocalDateTime,
    formatShortDateTime,
    getTimezoneOffsetMinutes,
    parseDate,
  } = await import('../src/js/utils/time.js');
  const iso = '2026-12-15T08:30:45Z';
  const date = new Date(iso);
  const expectedDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  assert.equal(formatLocalDate(iso), expectedDate);
  assert.match(formatLocalTime(iso), /^\d{2}:\d{2}$/);
  assert.match(formatLocalDateTime(iso, { seconds: true }), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.match(formatShortDateTime(iso), /^\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.match(formatShortDateTime(iso, { dateOnly: true }), /^\d{2}-\d{2}$/);
  assert.equal(parseDate('invalid'), null);
  assert.equal(formatLocalDateTime('invalid'), '--');
  const offset = getTimezoneOffsetMinutes();
  assert.equal(Number.isInteger(offset), true);
  assert.ok(offset >= -720 && offset <= 840);
});
