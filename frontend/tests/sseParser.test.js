'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSseChunk, parseSseEvent } = require('../electron/services/sseParser');

test('parseSseChunk parses complete frames and keeps remainder', () => {
  const chunk = 'event: refresh_progress\ndata: {"event":"refresh_progress","data":{"total":2}}\n\n: ping\n\n';
  const first = parseSseChunk('', chunk);
  assert.equal(first.rest, '');
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].event, 'refresh_progress');
  assert.equal(first.events[0].data, '{"event":"refresh_progress","data":{"total":2}}');
});

test('parseSseChunk handles frames split across chunks and multiline data', () => {
  const part1 = 'event: settings_updated\ndata: {"event":"settings_up';
  const first = parseSseChunk('', part1);
  assert.equal(first.events.length, 0);
  const part2 = 'dated",\ndata: "data":{"changed_keys":["theme"]}}\n\n';
  const second = parseSseChunk(first.rest, part2);
  assert.equal(second.rest, '');
  assert.equal(second.events.length, 1);
  const payload = parseSseEvent(second.events[0]);
  assert.equal(payload.event, 'settings_updated');
  assert.deepEqual(payload.data, { changed_keys: ['theme'] });
});

test('parseSseChunk ignores comment-only blocks and malformed payloads', () => {
  const result = parseSseChunk('', ': keep-alive\n\ndata: not-json\n\n');
  assert.equal(result.events.length, 1);
  assert.equal(parseSseEvent(result.events[0]), null);
});

test('parseSseEvent falls back to the SSE event name', () => {
  const payload = parseSseEvent({ event: 'floating_updated', data: '{"data":{"reason":"x"}}' });
  assert.equal(payload.event, 'floating_updated');
  assert.deepEqual(payload.data, { reason: 'x' });
});
