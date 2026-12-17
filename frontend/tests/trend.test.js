'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('buildTrendSegments breaks lines when gap exceeds threshold', async () => {
  const { buildTrendSegments } = await import('../src/js/utils/trend.js');
  const points = [
    { fetchedAt: '2026-12-15T08:00:00Z', totalBalance: '10.00' },
    { fetchedAt: '2026-12-15T08:10:00Z', totalBalance: '11.00' },
    { fetchedAt: '2026-12-15T09:10:00Z', totalBalance: '12.00' },
    { fetchedAt: '2026-12-15T09:20:00Z', totalBalance: '13.00' },
  ];
  const segments = buildTrendSegments(points, 1800);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].length, 2);
  assert.equal(segments[1].length, 2);
  assert.deepEqual(buildTrendSegments([], 1800), []);
  assert.equal(buildTrendSegments(points, 7200).length, 1);
});

test('scaleDecimalPoints and scaledToDecimalString preserve decimals with BigInt', async () => {
  const { scaleDecimalPoints, scaledToDecimalString } = await import('../src/js/utils/trend.js');
  const points = [
    { totalBalance: '0.05' },
    { totalBalance: '123456789012345678.90' },
    { totalBalance: '10' },
  ];
  const scale = scaleDecimalPoints(points);
  assert.equal(scale.maxFraction, 2);
  assert.equal(scaledToDecimalString(scale.min, scale.maxFraction), '0.05');
  assert.equal(scaledToDecimalString(scale.max, scale.maxFraction), '123456789012345678.90');
  assert.equal(scaledToDecimalString(-1234n, 2), '-12.34');
  assert.equal(scaledToDecimalString(50n, 0), '50');
});

test('findNearestIndex picks closest x position', async () => {
  const { findNearestIndex } = await import('../src/js/utils/trend.js');
  assert.equal(findNearestIndex([], 0), -1);
  assert.equal(findNearestIndex([0, 10, 20, 30], 12), 1);
  assert.equal(findNearestIndex([0, 10, 20, 30], 18), 2);
  assert.equal(findNearestIndex([0, 10, 20, 30], 100), 3);
});
