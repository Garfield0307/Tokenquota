'use strict';

const { BrowserWindow, Menu, screen } = require('electron');
const {
  validateFloatingPosition,
  FLOATING_WIDTH,
  FLOATING_DEFAULT_HEIGHT,
} = require('../services/windowState');
const { configureWindowSecurity } = require('../services/windowSecurity');

const DRAG_POLL_MS = 16;
const DRAG_THRESHOLD_PX = 4;

class FloatingWindowManager {
  constructor(deps) {
    this._deps = deps;
    this._window = null;
    this._ready = false;
    this._loaded = false;
    this._shouldShow = false;
    this._height = FLOATING_DEFAULT_HEIGHT;
    this._dragTimer = null;
    this._dragStart = null;
  }

  exists() {
    return Boolean(this._window && !this._window.isDestroyed());
  }

  ownsSender(sender) {
    return this.exists() && this._window.webContents === sender;
  }

  getWindow() {
    return this.exists() ? this._window : null;
  }

  show() {
    this._shouldShow = true;
    if (!this.exists()) {
      this.create();
      return;
    }
    if (this._ready) {
      this._applyAlwaysOnTop();
      this._window.showInactive();
    }
  }

  hide() {
    this._shouldShow = false;
    this._stopDrag();
    if (this.exists()) {
      this._window.hide();
    }
  }

  create() {
    if (this.exists()) {
      return this._window;
    }
    const settings = this._deps.getSettings() || {};
    const bounds = validateFloatingPosition(
      settings.floating_position,
      screen.getAllDisplays(),
      this._height,
    );
    this._height = bounds.height;
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: FLOATING_WIDTH,
      height: bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      focusable: true,
      hasShadow: false,
      type: 'toolbar',
      webPreferences: {
        preload: this._deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    this._window = window;
    this._ready = false;
    this._loaded = false;
    this._applyAlwaysOnTop();

    if (bounds.source !== 'restored') {
      this._logPositionEvent(bounds.source, 'floating_window_create');
    }

    configureWindowSecurity(window, {
      windowName: 'floating',
      allowedDirectory: this._deps.sourceDirectory,
      isDev: this._deps.isDev,
      logBuffer: this._deps.logBuffer,
      onRendererGone: () => {
        this._handleRendererGone();
      },
    });

    window.webContents.on('did-finish-load', () => {
      this._loaded = true;
    });
    window.webContents.on('context-menu', () => {
      if (!this.exists()) {
        return;
      }
      const menu = Menu.buildFromTemplate([
        {
          label: '打开主界面',
          click: () => {
            if (typeof this._deps.onOpenMain === 'function') {
              this._deps.onOpenMain();
            }
          },
        },
        {
          label: '隐藏悬浮窗',
          click: () => {
            void this.hideByUser();
          },
        },
      ]);
      menu.popup({ window: this._window });
    });
    window.once('ready-to-show', () => {
      if (!this.exists()) {
        return;
      }
      this._ready = true;
      if (this._shouldShow) {
        this._applyAlwaysOnTop();
        window.showInactive();
      }
    });
    window.on('closed', () => {
      this._stopDrag();
      this._window = null;
      this._ready = false;
      this._loaded = false;
    });

    window.loadFile(this._deps.floatingHtmlPath);
    return window;
  }

  sendIfReady(channel, payload) {
    if (!this.exists() || !this._loaded || this._window.webContents.isDestroyed()) {
      return false;
    }
    this._window.webContents.send(channel, payload);
    return true;
  }

  applySavedPosition(position) {
    if (!this.exists()) {
      return;
    }
    const window = this._window;
    const current = window.getBounds();
    const validated = validateFloatingPosition(
      position,
      screen.getAllDisplays(),
      current.height,
    );
    if (validated.x !== current.x || validated.y !== current.y) {
      window.setPosition(validated.x, validated.y, false);
    }
    if (position == null) {
      this._logPositionEvent(validated.source, 'floating_position_reset');
    } else if (validated.source !== 'restored') {
      this._logPositionEvent(validated.source, 'floating_position_adjusted');
    }
  }

  resizeHeight(height) {
    if (!this.exists()) {
      this._height = height;
      return;
    }
    const window = this._window;
    const current = window.getBounds();
    const validated = validateFloatingPosition(
      { x: current.x, y: current.y },
      screen.getAllDisplays(),
      height,
    );
    this._height = height;
    window.setBounds({
      x: validated.x,
      y: validated.y,
      width: FLOATING_WIDTH,
      height,
    });
  }

  startDrag() {
    if (!this.exists() || this._dragTimer) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const [x, y] = this._window.getPosition();
    this._dragStart = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      windowX: x,
      windowY: y,
      moved: false,
    };
    this._dragTimer = setInterval(() => {
      if (!this.exists() || !this._dragStart) {
        return;
      }
      const point = screen.getCursorScreenPoint();
      const dx = point.x - this._dragStart.cursorX;
      const dy = point.y - this._dragStart.cursorY;
      if (Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX) {
        this._dragStart.moved = true;
      }
      this._window.setPosition(
        Math.round(this._dragStart.windowX + dx),
        Math.round(this._dragStart.windowY + dy),
        false,
      );
    }, DRAG_POLL_MS);
  }

  endDrag() {
    const dragStart = this._dragStart;
    this._stopDrag();
    if (!dragStart || !this.exists()) {
      this._dragStart = null;
      return { moved: false };
    }
    const point = screen.getCursorScreenPoint();
    const moved = dragStart.moved
      || Math.abs(point.x - dragStart.cursorX) > DRAG_THRESHOLD_PX
      || Math.abs(point.y - dragStart.cursorY) > DRAG_THRESHOLD_PX;
    const current = this._window.getBounds();
    const validated = validateFloatingPosition(
      { x: current.x, y: current.y },
      screen.getAllDisplays(),
      current.height,
    );
    if (validated.x !== current.x || validated.y !== current.y) {
      this._window.setPosition(validated.x, validated.y, false);
    }
    this._dragStart = null;
    if (moved) {
      this._savePosition({ x: validated.x, y: validated.y });
    }
    return { moved };
  }

  async hideByUser() {
    const result = await this._deps.patchSettings({ floating_visible: false });
    if (result && result.code === 0) {
      this.hide();
      return null;
    }
    if (this._deps.logBuffer) {
      this._deps.logBuffer.push({
        level: 'WARN',
        module: 'floating',
        event: 'floating_hide_failed',
        message: '隐藏悬浮窗失败',
        fields: { result: result && result.code ? String(result.code) : 'unknown' },
      });
    }
    return null;
  }

  handleDisplayChange() {
    if (!this.exists()) {
      return;
    }
    const window = this._window;
    const current = window.getBounds();
    const validated = validateFloatingPosition(
      { x: current.x, y: current.y },
      screen.getAllDisplays(),
      current.height,
    );
    if (validated.x !== current.x || validated.y !== current.y) {
      window.setPosition(validated.x, validated.y, false);
      this._logPositionEvent(validated.source, 'floating_position_adjusted');
    }
  }

  destroy() {
    this._stopDrag();
    this._shouldShow = false;
    if (this.exists()) {
      this._window.destroy();
    }
    this._window = null;
    this._ready = false;
    this._loaded = false;
  }

  _stopDrag() {
    if (this._dragTimer) {
      clearInterval(this._dragTimer);
      this._dragTimer = null;
    }
  }

  _applyAlwaysOnTop() {
    if (!this.exists()) {
      return;
    }
    this._window.setSkipTaskbar(true);
    this._window.setAlwaysOnTop(true, 'floating');
  }

  _savePosition(position) {
    const settings = this._deps.getSettings() || {};
    const cached = settings.floating_position;
    if (cached && cached.x === position.x && cached.y === position.y) {
      return;
    }
    Promise.resolve(this._deps.patchSettings({ floating_position: position }))
      .then((result) => {
        if (!result || result.code !== 0) {
          if (this._deps.logBuffer) {
            this._deps.logBuffer.push({
              level: 'WARN',
              module: 'floating',
              event: 'floating_position_save_failed',
              message: '悬浮窗位置保存失败',
              fields: { result: result && result.code ? String(result.code) : 'unknown' },
            });
          }
        }
      })
      .catch(() => {});
  }

  _logPositionEvent(source, event) {
    if (!this._deps.logBuffer) {
      return;
    }
    let message = '悬浮窗位置已调整到可见区域';
    if (event === 'floating_window_create') {
      message = '悬浮窗已按默认位置显示';
    } else if (event === 'floating_position_reset') {
      message = '悬浮窗位置已重置到默认位置';
    } else if (source === 'default') {
      message = '悬浮窗位置已回退到默认位置';
    }
    this._deps.logBuffer.push({
      level: 'INFO',
      module: 'floating',
      event,
      message,
      fields: { window: 'floating', state: source },
    });
  }

  _handleRendererGone() {
    this._stopDrag();
    this._shouldShow = false;
    const window = this._window;
    this._window = null;
    this._ready = false;
    this._loaded = false;
    if (window && !window.isDestroyed()) {
      window.destroy();
    }
  }
}

module.exports = { FloatingWindowManager, DRAG_THRESHOLD_PX };
