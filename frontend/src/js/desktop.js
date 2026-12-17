import { toCamel } from './utils/keys.js';

function getBridge() {
  return typeof window !== 'undefined' && window.tqDesktop ? window.tqDesktop : null;
}

function call(methodPath, ...args) {
  const bridge = getBridge();
  if (!bridge) {
    return Promise.resolve(null);
  }
  const parts = methodPath.split('.');
  let owner = bridge;
  for (let i = 0; i < parts.length - 1; i += 1) {
    owner = owner && owner[parts[i]];
  }
  const fn = owner && owner[parts[parts.length - 1]];
  if (typeof fn !== 'function') {
    return Promise.resolve(null);
  }
  try {
    return Promise.resolve(fn.apply(owner, args));
  } catch {
    return Promise.reject(new Error('桌面能力调用失败'));
  }
}

function subscribe(methodName, eventName, handler, convert = false) {
  const bridge = getBridge();
  if (!bridge || !bridge.events) {
    return () => {};
  }
  const fn = bridge.events[methodName];
  if (typeof fn !== 'function') {
    return () => {};
  }
  const wrapped = convert ? (payload) => handler(toCamel(payload)) : handler;
  return fn.call(bridge.events, ...(methodName === 'on' ? [eventName, wrapped] : [wrapped]));
}

export const desktop = {
  events: {
    on(eventName, handler) {
      return subscribe('on', eventName, handler, true);
    },
    off(eventName, handler) {
      const bridge = getBridge();
      if (bridge && bridge.events && typeof bridge.events.off === 'function') {
        bridge.events.off(eventName, handler);
      }
    },
    onNavigate(handler) {
      return subscribe('onNavigate', null, handler, true);
    },
    onResync(handler) {
      return subscribe('onResync', null, handler);
    },
  },
  window: {
    minimize() {
      return call('window.minimize');
    },
    toggleMaximize() {
      return call('window.toggleMaximize');
    },
    close() {
      return call('window.close');
    },
    isMaximized() {
      return call('window.isMaximized').then((value) => Boolean(value));
    },
    onMaximizeChange(handler) {
      const bridge = getBridge();
      if (!bridge || !bridge.window) {
        return () => {};
      }
      return bridge.window.onMaximizeChange(handler);
    },
  },
  floating: {
    openMain() {
      return call('floating.openMain');
    },
    hide() {
      return call('floating.hide');
    },
    beginDrag() {
      return call('floating.beginDrag');
    },
    endDrag() {
      return call('floating.endDrag');
    },
    resize(height) {
      return call('floating.resize', height);
    },
  },
  dialog: {
    saveFile(options) {
      return call('dialog.saveFile', options);
    },
  },
  shell: {
    openDataDir() {
      return call('shell.openDataDir');
    },
    openLogDir() {
      return call('shell.openLogDir');
    },
    openNotificationSettings() {
      return call('shell.openNotificationSettings');
    },
    showInFolder(path) {
      return call('shell.showInFolder', path);
    },
  },
  app: {
    onQuitRequest(handler) {
      const bridge = getBridge();
      if (!bridge || !bridge.app) {
        return () => {};
      }
      return bridge.app.onQuitRequest(handler);
    },
    confirmQuit() {
      return call('app.confirmQuit');
    },
    cancelQuit() {
      return call('app.cancelQuit');
    },
    restart() {
      return call('app.restart');
    },
    reportError(message) {
      const bridge = getBridge();
      if (bridge && bridge.app && typeof bridge.app.reportError === 'function') {
        bridge.app.reportError(String(message || ''));
      }
    },
  },
  theme: {
    onSystemChange(handler) {
      const bridge = getBridge();
      if (!bridge || !bridge.theme) {
        return () => {};
      }
      return bridge.theme.onSystemChange(handler);
    },
    isSystemDark() {
      return call('theme.isSystemDark').then((value) => Boolean(value));
    },
  },
};
