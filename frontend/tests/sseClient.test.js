'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { SseClient } = require('../electron/services/sseClient.js');

function createEventServer() {
  const state = { connections: 0 };
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/api/v1/events')) {
      res.writeHead(404);
      res.end();
      return;
    }
    state.connections += 1;
    const connectionNumber = state.connections;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': ping\n\n');
    const payload = JSON.stringify({
      event: 'settings_updated',
      data: { changed_keys: ['theme'], settings: {}, notice: null },
      ts: '2026-12-15T08:00:00Z',
    });
    res.write(`event: settings_updated\ndata: ${payload}\n\n`);
    if (connectionNumber === 1) {
      setTimeout(() => res.end(), 50);
    }
  });
  return { server, state };
}

test('SseClient reconnects with backoff and resumes events', async () => {
  const { server, state } = createEventServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const events = [];
  let reconnects = 0;
  const states = [];
  const client = new SseClient({
    getBaseUrl: () => `http://127.0.0.1:${port}`,
    getToken: () => 'test-token',
    onEvent: (payload) => events.push(payload),
    onReconnect: () => { reconnects += 1; },
    onStateChange: (connected) => states.push(connected),
    random: () => 0,
  });
  try {
    client.start();
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && (events.length < 2 || reconnects < 1)) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(state.connections >= 2, `应至少重连一次，实际连接数 ${state.connections}`);
    assert.equal(reconnects >= 1, true);
    assert.equal(events.length >= 2, true);
    assert.equal(events[0].event, 'settings_updated');
    assert.deepEqual(events[0].data.changed_keys, ['theme']);
    assert.ok(states.includes(false));
    assert.ok(states.includes(true));
  } finally {
    client.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});
