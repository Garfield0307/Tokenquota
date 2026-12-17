'use strict';

const { BrowserWindow, screen } = require('electron');
const {
  validateMainBounds,
  MAIN_MIN_WIDTH,
  MAIN_MIN_HEIGHT,
} = require('../services/windowState');
const { configureWindowSecurity } = require('../services/windowSecurity');

const SAVE_DEBOUNCE_MS = 500;

class MainWindowManager {
  constructor(deps) {
    this._deps = deps;
    this._window = null;
    this._loaded = false;
    this._allowClose = false;
    this._saveTimer = null;
    this._pendingMessages = [];
    this._ignoreBoundsUntil = 0;
    this._restoreMaximized = false;
  }

  exists() {
    return Boolean(this._window && !this._window.isDestroyed());
  }

  getWindow() {
    return this.exists() ? this._window : null;
  }

  ownsSender(sender) {
    return this.exists() && this._window.webContents === sender;
  }

  isReady() {
    return this.exists() && this._loaded && !this._window.webContents.isDestroyed();
  }

  create({ bounds, show }) {
    if (this.exists()) {
      return this._window;
    }
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: MAIN_MIN_WIDTH,
      minHeight: MAIN_MIN_HEIGHT,
      frame: false,
      show: false,
      backgroundColor: '#050912',
      webPreferences: {
        preload: this._deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    this._window = window;
    this._loaded = false;
    this._allowClose = false;
    this._restoreMaximized = bounds.maximized === true;
    this._ignoreBoundsUntil = Date.now() + 800;

    this._deps.logBuffer.push({
      level: 'INFO',
      module: 'window',
      event: 'main_window_create',
      message: '主窗口已创建',
      fields: { window: 'main', state: bounds.source },
    });

    configureWindowSecurity(window, {
      windowName: 'main',
      allowedDirectory: this._deps.sourceDirectory,
      isDev: this._deps.isDev,
      logBuffer: this._deps.logBuffer,
      onRendererGone: (details) => {
        if (typeof this._deps.onRendererGone === 'function') {
          this._deps.onRendererGone(details);
        }
      },
      onLoadFailed: (errorCode, description) => {
        if (typeof this._deps.onLoadFailed === 'function') {
          this._deps.onLoadFailed(errorCode, description);
        }
      },
    });

    window.webContents.on('did-finish-load', () => {
      if (!this.exists()) {
        return;
      }
      this._loaded = true;
      this._flushPendingMessages();
      if (typeof this._deps.onDidFinishLoad === 'function') {
        this._deps.onDidFinishLoad();
      }
    });

    window.once('ready-to-show', () => {
      if (!this.exists()) {
        return;
      }
      if (show) {
        if (this._restoreMaximized) {
          this._restoreMaximized = false;
          window.maximize();
        }
        window.show();
      }
      this._ignoreBoundsUntil = Date.now() + 400;
    });

    window.on('move', () => this._scheduleSave());
    window.on('resize', () => this._scheduleSave());
    window.on('maximize', () => {
      this._emitMaximizeState();
      this._scheduleSave();
    });
    window.on('unmaximize', () => {
      this._emitMaximizeState();
      this._scheduleSave();
    });
    window.on('close', (event) => {
      if (this._allowClose) {
        return;
      }
      event.preventDefault();
      if (typeof this._deps.onCloseRequest === 'function') {
        this._deps.onCloseRequest();
      }
    });
    window.on('closed', () => {
      this._clearSaveTimer();
      this._window = null;
      this._loaded = false;
      this._pendingMessages = [];
    });

    window.loadFile(this._deps.indexHtmlPath);
    return window;
  }

  allowClose() {
    this._allowClose = true;
  }

  showAndFocus() {
    if (!this.exists()) {
      return;
    }
    const window = this._window;
    if (window.isMinimized()) {
      window.restore();
    }
    if (this._restoreMaximized && !window.isVisible()) {
      this._restoreMaximized = false;
      window.maximize();
    }
    window.show();
    window.focus();
  }

  hide() {
    if (!this.exists()) {
      return;
    }
    this._saveStateNow();
    this._window.hide();
  }

  minimize() {
    if (this.exists()) {
      this._window.minimize();
    }
  }

  toggleMaximize() {
    if (!this.exists()) {
      return;
    }
    if (this._window.isMaximized()) {
      this._window.unmaximize();
    } else {
      this._window.maximize();
    }
  }

  isMaximized() {
    return this.exists() && this._window.isMaximized();
  }

  close() {
    if (this.exists()) {
      this._window.close();
    }
  }

  reload() {
    if (this.exists()) {
      this._loaded = false;
      this._window.webContents.reload();
    }
  }

  destroy() {
    this._clearSaveTimer();
    if (this.exists()) {
      this._allowClose = true;
      this._window.destroy();
    }
    this._window = null;
    this._loaded = false;
    this._pendingMessages = [];
  }

  sendIfReady(channel, payload) {
    if (!this.isReady()) {
      return false;
    }
    this._window.webContents.send(channel, payload);
    return true;
  }

  sendOrQueue(channel, payload) {
    if (this.sendIfReady(channel, payload)) {
      return;
    }
    this._pendingMessages.push({ channel, payload });
    if (this._pendingMessages.length > 20) {
      this._pendingMessages.shift();
    }
  }

  _flushPendingMessages() {
    if (!this.isReady()) {
      return;
    }
    const messages = this._pendingMessages.splice(0, this._pendingMessages.length);
    for (const message of messages) {
      this._window.webContents.send(message.channel, message.payload);
    }
  }

  _emitMaximizeState() {
    if (this.isReady()) {
      this._window.webContents.send('tq:window:maximized-changed', this._window.isMaximized());
    }
  }

  _scheduleSave() {
    if (Date.now() < this._ignoreBoundsUntil || !this.exists()) {
      return;
    }
    this._clearSaveTimer();
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._saveStateNow();
    }, SAVE_DEBOUNCE_MS);
  }

  _clearSaveTimer() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
  }

  _saveStateNow() {
    if (!this.exists()) {
      return;
    }
    const window = this._window;
    const normalBounds = typeof window.getNormalBounds === 'function'
      ? window.getNormalBounds()
      : window.getBounds();
    const state = {
      x: Math.round(normalBounds.x),
      y: Math.round(normalBounds.y),
      width: Math.round(normalBounds.width),
      height: Math.round(normalBounds.height),
      maximized: window.isMaximized(),
    };
    if (typeof this._deps.saveWindowState === 'function') {
      this._deps.saveWindowState(state);
    }
  }

  handleDisplayChange() {
    if (!this.exists()) {
      return;
    }
    const window = this._window;
    if (window.isMaximized() || window.isMinimized()) {
      return;
    }
    const current = window.getBounds();
    const validated = validateMainBounds(
      {
        x: current.x,
        y: current.y,
        width: current.width,
        height: current.height,
        maximized: false,
      },
      screen.getAllDisplays(),
    );
    if (
      validated.x !== current.x
      || validated.y !== current.y
      || validated.width !== current.width
      || validated.height !== current.height
    ) {
      window.setBounds({
        x: validated.x,
        y: validated.y,
        width: validated.width,
        height: validated.height,
      });
      this._deps.logBuffer.push({
        level: 'INFO',
        module: 'window',
        event: 'main_window_bounds_adjusted',
        message: '显示器变化后已调整主窗口位置',
        fields: { window: 'main', state: validated.source },
      });
    }
  }
}

module.exports = { MainWindowManager };
