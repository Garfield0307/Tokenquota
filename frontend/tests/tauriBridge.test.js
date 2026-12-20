'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const BRIDGE_PATH = path.join(__dirname, '..', 'src', 'js', 'tauri-bridge.js');
const BRIDGE_SOURCE = fs.readFileSync(BRIDGE_PATH, 'utf8');

function createTauriStub() {
  const calls = [];
  const eventListeners = new Map();
  const tauri = {
    core: {
      invoke(...args) {
        calls.push(args);
        return Promise.resolve('ok');
      },
    },
    event: {
      listen(channel, callback) {
        const list = eventListeners.get(channel) || [];
        list.push(callback);
        eventListeners.set(channel, list);
        return Promise.resolve(() => {});
      },
    },
  };
  return { tauri, calls, eventListeners };
}

function createHeaderStub() {
  const attributes = {};
  return {
    attributes,
    setAttribute(name, value) {
      attributes[name] = value;
    },
    querySelector() {
      return null;
    },
  };
}

function runBridge({ tauri = null, existingTq = null, header = null } = {}) {
  const windowObj = {};
  if (tauri) {
    windowObj.__TAURI__ = tauri;
  }
  if (existingTq) {
    windowObj.tqDesktop = existingTq;
  }
  const documentObj = {
    readyState: 'complete',
    body: { classList: { contains: () => false } },
    querySelector(selector) {
      if (selector === '[data-titlebar]') {
        return header;
      }
      return null;
    },
  };
  vm.runInNewContext(BRIDGE_SOURCE, { window: windowObj, document: documentObj }, {
    filename: 'tauri-bridge.js',
  });
  return windowObj;
}

test('tauri bridge stays inactive outside Tauri', () => {
  const windowObj = runBridge();
  assert.equal(windowObj.tqDesktop, undefined);
});

test('tauri bridge does not override existing desktop bridge', () => {
  const existing = Object.freeze({ api: {} });
  const { tauri, calls, eventListeners } = createTauriStub();
  const windowObj = runBridge({ tauri, existingTq: existing });
  assert.equal(windowObj.tqDesktop, existing);
  assert.equal(calls.length, 0);
  assert.equal(eventListeners.size, 0);
});

test('tauri bridge exposes API and forwards commands', async () => {
  const { tauri, calls } = createTauriStub();
  const header = createHeaderStub();
  const windowObj = runBridge({ tauri, header });
  const bridge = windowObj.tqDesktop;
  assert.ok(bridge);
  assert.deepEqual(Object.keys(bridge).sort(), [
    'api', 'app', 'dialog', 'events', 'floating', 'runtime', 'shell', 'theme', 'window',
  ]);
  assert.equal(header.attributes['data-tauri-drag-region'], '');

  await bridge.api.get('/api/v1/settings');
  await bridge.api.patch('/api/v1/settings', { theme: 'dark' });
  await bridge.window.close();
  await bridge.floating.resize(48);
  bridge.app.reportError('boom');
  await Promise.resolve();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['api_request', { method: 'GET', path: '/api/v1/settings', body: null }],
    ['api_request', { method: 'PATCH', path: '/api/v1/settings', body: { theme: 'dark' } }],
    ['window_close'],
    ['floating_resize', { height: 48 }],
    ['report_renderer_error', { message: 'boom' }],
  ]);
});

test('tauri bridge dispatches events to subscribers', () => {
  const { tauri, eventListeners } = createTauriStub();
  const windowObj = runBridge({ tauri });
  const bridge = windowObj.tqDesktop;
  const received = { event: [], theme: [], quit: [], maximize: [] };
  const offEvent = bridge.events.on('settings_updated', (data) => received.event.push(data));
  bridge.theme.onSystemChange((payload) => received.theme.push(payload));
  bridge.app.onQuitRequest((payload) => received.quit.push(payload));
  bridge.window.onMaximizeChange((value) => received.maximize.push(value));

  assert.ok(eventListeners.has('tq:event'));
  assert.ok(eventListeners.has('tq:theme:system-changed'));
  const emit = (channel, payload) => {
    for (const callback of eventListeners.get(channel) || []) {
      callback({ payload });
    }
  };
  emit('tq:event', { event: 'settings_updated', data: { changed_keys: ['theme'] } });
  emit('tq:event', { event: 'floating_updated', data: {} });
  emit('tq:theme:system-changed', { shouldUseDarkColors: true });
  emit('tq:app:quit-requested', {});
  emit('tq:window:maximized-changed', true);
  assert.deepEqual(received.event, [{ changed_keys: ['theme'] }]);
  assert.deepEqual(received.theme, [{ shouldUseDarkColors: true }]);
  assert.deepEqual(received.quit, [{}]);
  assert.deepEqual(received.maximize, [true]);

  offEvent();
  emit('tq:event', { event: 'settings_updated', data: { changed_keys: ['theme'] } });
  assert.equal(received.event.length, 1);
});
