'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateMainBounds,
  validateFloatingPosition,
} = require('../electron/services/windowState');

const PRIMARY = {
  isPrimary: true,
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const LEFT_SECONDARY = {
  isPrimary: false,
  workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
};

test('validateMainBounds returns centered default when state is missing', () => {
  const bounds = validateMainBounds(null, [PRIMARY]);
  assert.deepEqual(bounds, {
    x: 320,
    y: 120,
    width: 1280,
    height: 800,
    maximized: false,
    source: 'default',
  });
});

test('validateMainBounds falls back when saved bounds are fully offscreen', () => {
  const bounds = validateMainBounds(
    { x: 5000, y: 5000, width: 1280, height: 800, maximized: false },
    [PRIMARY],
  );
  assert.equal(bounds.source, 'default');
  assert.equal(bounds.x, 320);
  assert.equal(bounds.y, 120);
});

test('validateMainBounds clamps partially visible bounds into the display', () => {
  const bounds = validateMainBounds(
    { x: 1800, y: 1000, width: 1280, height: 800, maximized: false },
    [PRIMARY],
  );
  assert.equal(bounds.source, 'adjusted');
  assert.equal(bounds.x, 640);
  assert.equal(bounds.y, 240);
  assert.equal(bounds.width, 1280);
  assert.equal(bounds.height, 800);
});

test('validateMainBounds enforces minimum size and preserves maximized flag', () => {
  const bounds = validateMainBounds(
    { x: 100, y: 50, width: 800, height: 600, maximized: true },
    [PRIMARY],
  );
  assert.equal(bounds.width, 1024);
  assert.equal(bounds.height, 700);
  assert.equal(bounds.maximized, true);
  assert.equal(bounds.source, 'restored');
});

test('validateMainBounds keeps window on a secondary display', () => {
  const bounds = validateMainBounds(
    { x: 100, y: 100, width: 1280, height: 800, maximized: false },
    [PRIMARY, LEFT_SECONDARY],
  );
  assert.equal(bounds.source, 'restored');
  assert.equal(bounds.x, 100);
  assert.equal(bounds.y, 100);
});

test('validateFloatingPosition places default at bottom-right with 24px margin', () => {
  const bounds = validateFloatingPosition(null, [PRIMARY]);
  assert.deepEqual(bounds, {
    x: 1800,
    y: 980,
    width: 96,
    height: 36,
    source: 'default',
  });
});

test('validateFloatingPosition restores visible saved position', () => {
  const bounds = validateFloatingPosition({ x: 100, y: 200 }, [PRIMARY], 60);
  assert.equal(bounds.source, 'restored');
  assert.deepEqual(bounds, {
    x: 100,
    y: 200,
    width: 96,
    height: 60,
    source: 'restored',
  });
});

test('validateFloatingPosition falls back when saved position is offscreen', () => {
  const bounds = validateFloatingPosition({ x: 4000, y: 4000 }, [PRIMARY], 40);
  assert.equal(bounds.source, 'default');
  assert.equal(bounds.x, 1800);
  assert.equal(bounds.y, 976);
});

test('validateFloatingPosition clamps partially visible position', () => {
  const bounds = validateFloatingPosition({ x: 1900, y: 1030 }, [PRIMARY], 80);
  assert.equal(bounds.source, 'adjusted');
  assert.equal(bounds.x, 1824);
  assert.equal(bounds.y, 960);
});

test('window validators handle missing displays', () => {
  const main = validateMainBounds(null, []);
  assert.equal(main.width, 1280);
  assert.equal(main.height, 800);
  assert.equal(main.x, 0);
  const floating = validateFloatingPosition({ x: 10, y: 10 }, [], 36);
  assert.equal(floating.x, 0);
  assert.equal(floating.y, 0);
});
