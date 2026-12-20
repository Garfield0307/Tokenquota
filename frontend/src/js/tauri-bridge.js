(function () {
  'use strict';

  const tauri = window.__TAURI__;
  if (!tauri || !tauri.core || typeof tauri.core.invoke !== 'function') {
    return;
  }
  if (window.tqDesktop) {
    return;
  }

  const invoke = tauri.core.invoke;
  const eventApi = tauri.event;
  const eventListeners = new Map();
  const resyncListeners = new Set();
  const navigateListeners = new Set();
  const maximizeListeners = new Set();
  const quitListeners = new Set();
  const themeListeners = new Set();

  function fanout(listeners, payload) {
    for (const handler of Array.from(listeners)) {
      try {
        handler(payload);
      } catch {
        // Renderer handler errors must not break the event bridge.
      }
    }
  }

  function subscribeEvent(channel, callback) {
    if (!eventApi || typeof eventApi.listen !== 'function') {
      return;
    }
    eventApi.listen(channel, (event) => {
      try {
        callback(event && event.payload);
      } catch {
        // Ignore payload parse failures.
      }
    }).catch(() => {});
  }

  function assertHandler(handler) {
    if (typeof handler !== 'function') {
      throw new TypeError('handler 必须是函数');
    }
  }

  subscribeEvent('tq:event', (envelope) => {
    if (!envelope || typeof envelope !== 'object' || typeof envelope.event !== 'string') {
      return;
    }
    const listeners = eventListeners.get(envelope.event);
    if (!listeners) {
      return;
    }
    fanout(listeners, envelope.data);
  });
  subscribeEvent('tq:resync', (payload) => fanout(resyncListeners, payload || {}));
  subscribeEvent('tq:ui:navigate', (payload) => fanout(navigateListeners, payload || {}));
  subscribeEvent('tq:window:maximized-changed', (payload) => fanout(maximizeListeners, Boolean(payload)));
  subscribeEvent('tq:app:quit-requested', (payload) => fanout(quitListeners, payload || {}));
  subscribeEvent('tq:theme:system-changed', (payload) => fanout(themeListeners, payload || {}));

  function apiRequest(method, apiPath, body) {
    return invoke('api_request', {
      method: String(method),
      path: String(apiPath),
      body: body === undefined ? null : body,
    });
  }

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

  const events = {
    on(eventName, handler) {
      if (typeof eventName !== 'string' || eventName.length === 0) {
        throw new TypeError('eventName 必须是非空字符串');
      }
      assertHandler(handler);
      let listeners = eventListeners.get(eventName);
      if (!listeners) {
        listeners = new Set();
        eventListeners.set(eventName, listeners);
      }
      listeners.add(handler);
      return () => {
        const current = eventListeners.get(eventName);
        if (current) {
          current.delete(handler);
          if (current.size === 0) {
            eventListeners.delete(eventName);
          }
        }
      };
    },
    off(eventName, handler) {
      const listeners = eventListeners.get(eventName);
      if (listeners) {
        listeners.delete(handler);
      }
    },
    onResync(handler) {
      assertHandler(handler);
      resyncListeners.add(handler);
      return () => resyncListeners.delete(handler);
    },
    onNavigate(handler) {
      assertHandler(handler);
      navigateListeners.add(handler);
      return () => navigateListeners.delete(handler);
    },
  };

  const windowApi = {
    minimize() {
      return invoke('window_minimize');
    },
    toggleMaximize() {
      return invoke('window_toggle_maximize');
    },
    close() {
      return invoke('window_close');
    },
    isMaximized() {
      return invoke('window_is_maximized').then((value) => Boolean(value));
    },
    onMaximizeChange(handler) {
      assertHandler(handler);
      maximizeListeners.add(handler);
      return () => maximizeListeners.delete(handler);
    },
  };

  const floating = {
    openMain() {
      return invoke('floating_open_main');
    },
    hide() {
      return invoke('floating_hide');
    },
    beginDrag() {
      return invoke('floating_begin_drag');
    },
    endDrag() {
      return invoke('floating_end_drag');
    },
    resize(height) {
      return invoke('floating_resize', { height: Number(height) });
    },
  };

  const dialogApi = {
    saveFile(options) {
      return invoke('dialog_save_file', { options: options || null });
    },
  };

  const shellApi = {
    openDataDir() {
      return invoke('shell_open_data_dir');
    },
    openLogDir() {
      return invoke('shell_open_log_dir');
    },
    openNotificationSettings() {
      return invoke('shell_open_notification_settings');
    },
    showInFolder(targetPath) {
      return invoke('shell_show_in_folder', { path: String(targetPath || '') });
    },
  };

  const appApi = {
    onQuitRequest(handler) {
      assertHandler(handler);
      quitListeners.add(handler);
      return () => quitListeners.delete(handler);
    },
    confirmQuit() {
      return invoke('app_confirm_quit');
    },
    cancelQuit() {
      return invoke('app_cancel_quit');
    },
    restart() {
      return invoke('app_restart');
    },
    reportError(message) {
      invoke('report_renderer_error', { message: String(message || '').slice(0, 400) }).catch(() => {});
    },
  };

  const themeApi = {
    onSystemChange(handler) {
      assertHandler(handler);
      themeListeners.add(handler);
      return () => themeListeners.delete(handler);
    },
    isSystemDark() {
      return invoke('theme_is_system_dark').then((value) => Boolean(value));
    },
  };

  Object.defineProperty(window, 'tqDesktop', {
    configurable: false,
    enumerable: true,
    writable: false,
    value: Object.freeze({
      api: Object.freeze(api),
      events: Object.freeze(events),
      window: Object.freeze(windowApi),
      floating: Object.freeze(floating),
      dialog: Object.freeze(dialogApi),
      shell: Object.freeze(shellApi),
      app: Object.freeze(appApi),
      theme: Object.freeze(themeApi),
      runtime: Object.freeze({ platform: 'win32' }),
    }),
  });

  function setupTitlebarDragRegions() {
    const header = document.querySelector('[data-titlebar]');
    if (!header) {
      return;
    }
    header.setAttribute('data-tauri-drag-region', '');
    for (const selector of ['.titlebar__brand', '.titlebar__spacer']) {
      const target = header.querySelector(selector);
      if (target) {
        target.setAttribute('data-tauri-drag-region', '');
      }
    }
  }

  function setupFloatingContextMenu() {
    if (!document.body || !document.body.classList.contains('floating-body')) {
      return;
    }
    window.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      invoke('floating_context_menu').catch(() => {});
    });
  }

  function setupDocument() {
    setupTitlebarDragRegions();
    setupFloatingContextMenu();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupDocument, { once: true });
  } else {
    setupDocument();
  }
})();
