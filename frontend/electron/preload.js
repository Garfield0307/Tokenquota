'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const eventListeners = new Map();
const resyncListeners = new Set();

ipcRenderer.on('tq:event', (_event, envelope) => {
  if (!envelope || typeof envelope !== 'object' || typeof envelope.event !== 'string') {
    return;
  }
  const listeners = eventListeners.get(envelope.event);
  if (!listeners) {
    return;
  }
  for (const handler of Array.from(listeners)) {
    try {
      handler(envelope.data);
    } catch {
      // Renderer handler errors must not break the event bridge.
    }
  }
});

ipcRenderer.on('tq:resync', (_event, payload) => {
  for (const handler of Array.from(resyncListeners)) {
    try {
      handler(payload || {});
    } catch {
      // Ignore subscriber failures.
    }
  }
});

function assertFunction(handler) {
  if (typeof handler !== 'function') {
    throw new TypeError('handler 必须是函数');
  }
}

function subscribe(channel, handler) {
  assertFunction(handler);
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function apiRequest(method, apiPath, body) {
  const payload = { method, path: apiPath };
  if (body !== undefined) {
    payload.body = body;
  }
  return ipcRenderer.invoke('tq:api:request', payload);
}

const events = {
  on(eventName, handler) {
    if (typeof eventName !== 'string' || eventName.length === 0) {
      throw new TypeError('eventName 必须是非空字符串');
    }
    assertFunction(handler);
    let listeners = eventListeners.get(eventName);
    if (!listeners) {
      listeners = new Set();
      eventListeners.set(eventName, listeners);
    }
    listeners.add(handler);
    return () => {
      const current = eventListeners.get(eventName);
      if (!current) {
        return;
      }
      current.delete(handler);
      if (current.size === 0) {
        eventListeners.delete(eventName);
      }
    };
  },
  off(eventName, handler) {
    const listeners = eventListeners.get(eventName);
    if (!listeners) {
      return;
    }
    listeners.delete(handler);
    if (listeners.size === 0) {
      eventListeners.delete(eventName);
    }
  },
  onResync(handler) {
    assertFunction(handler);
    resyncListeners.add(handler);
    return () => {
      resyncListeners.delete(handler);
    };
  },
  onNavigate(handler) {
    return subscribe('tq:ui:navigate', handler);
  },
};

const api = {
  request: apiRequest,
  get(apiPath) {
    return apiRequest('GET', apiPath);
  },
  post(apiPath, body) {
    return apiRequest('POST', apiPath, body);
  },
  put(apiPath, body) {
    return apiRequest('PUT', apiPath, body);
  },
  patch(apiPath, body) {
    return apiRequest('PATCH', apiPath, body);
  },
  delete(apiPath) {
    return apiRequest('DELETE', apiPath);
  },
};

const windowApi = {
  minimize() {
    return ipcRenderer.invoke('tq:window:minimize');
  },
  toggleMaximize() {
    return ipcRenderer.invoke('tq:window:toggle-maximize');
  },
  close() {
    return ipcRenderer.invoke('tq:window:close');
  },
  isMaximized() {
    return ipcRenderer.invoke('tq:window:get-maximized');
  },
  onMaximizeChange(handler) {
    return subscribe('tq:window:maximized-changed', handler);
  },
};

const floating = {
  openMain() {
    return ipcRenderer.invoke('tq:floating:open-main');
  },
  hide() {
    return ipcRenderer.invoke('tq:floating:hide');
  },
  beginDrag() {
    return ipcRenderer.invoke('tq:floating:drag-start');
  },
  endDrag() {
    return ipcRenderer.invoke('tq:floating:drag-end');
  },
  resize(height) {
    return ipcRenderer.invoke('tq:floating:resize', height);
  },
};

const dialogApi = {
  saveFile(options) {
    return ipcRenderer.invoke('tq:dialog:save-file', options);
  },
};

const shellApi = {
  openDataDir() {
    return ipcRenderer.invoke('tq:shell:open-data-dir');
  },
  openLogDir() {
    return ipcRenderer.invoke('tq:shell:open-log-dir');
  },
  openNotificationSettings() {
    return ipcRenderer.invoke('tq:shell:open-notification-settings');
  },
  showInFolder(targetPath) {
    return ipcRenderer.invoke('tq:shell:show-in-folder', targetPath);
  },
};

const appApi = {
  onQuitRequest(handler) {
    return subscribe('tq:app:quit-requested', handler);
  },
  confirmQuit() {
    return ipcRenderer.invoke('tq:app:confirm-quit');
  },
  cancelQuit() {
    return ipcRenderer.invoke('tq:app:cancel-quit');
  },
  restart() {
    return ipcRenderer.invoke('tq:app:restart');
  },
  reportError(message) {
    ipcRenderer.send('tq:log:renderer-error', {
      message: typeof message === 'string' ? message.slice(0, 400) : '渲染进程发生错误',
    });
  },
};

const themeApi = {
  onSystemChange(handler) {
    return subscribe('tq:theme:system-changed', handler);
  },
  isSystemDark() {
    return ipcRenderer.invoke('tq:theme:get-system');
  },
};

contextBridge.exposeInMainWorld('tqDesktop', Object.freeze({
  api: Object.freeze(api),
  events: Object.freeze(events),
  window: Object.freeze(windowApi),
  floating: Object.freeze(floating),
  dialog: Object.freeze(dialogApi),
  shell: Object.freeze(shellApi),
  app: Object.freeze(appApi),
  theme: Object.freeze(themeApi),
  runtime: Object.freeze({
    platform: process.platform,
  }),
}));
