'use strict';

const { Menu, Tray, nativeImage } = require('electron');
const { APP_NAME } = require('./services/appConfig');

class TrayManager {
  constructor({ iconPath, actions, logBuffer }) {
    this._iconPath = iconPath;
    this._actions = actions;
    this._logBuffer = logBuffer;
    this._tray = null;
    this._floatingVisible = false;
    this._refreshing = false;
  }

  create() {
    if (this._tray && !this._tray.isDestroyed()) {
      return;
    }
    const image = nativeImage.createFromPath(this._iconPath);
    this._tray = new Tray(image);
    this._tray.setToolTip(APP_NAME);
    this._tray.on('click', () => this._invoke('onShowMain'));
    this._tray.on('double-click', () => this._invoke('onShowMain'));
    this._rebuildMenu();
  }

  update({ floatingVisible, refreshing }) {
    const nextFloating = Boolean(floatingVisible);
    const nextRefreshing = Boolean(refreshing);
    if (nextFloating === this._floatingVisible && nextRefreshing === this._refreshing) {
      return;
    }
    this._floatingVisible = nextFloating;
    this._refreshing = nextRefreshing;
    this._rebuildMenu();
  }

  destroy() {
    if (this._tray && !this._tray.isDestroyed()) {
      this._tray.destroy();
    }
    this._tray = null;
  }

  _invoke(name) {
    const action = this._actions[name];
    if (typeof action === 'function') {
      action();
    }
  }

  _rebuildMenu() {
    if (!this._tray || this._tray.isDestroyed()) {
      return;
    }
    const menu = Menu.buildFromTemplate([
      {
        label: '显示主界面',
        click: () => this._invoke('onShowMain'),
      },
      {
        label: '立即刷新',
        enabled: !this._refreshing,
        click: () => this._invoke('onRefreshNow'),
      },
      {
        label: this._floatingVisible ? '隐藏悬浮窗' : '显示悬浮窗',
        click: () => this._invoke('onToggleFloating'),
      },
      { type: 'separator' },
      {
        label: '设置',
        click: () => this._invoke('onShowSettings'),
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => this._invoke('onQuit'),
      },
    ]);
    this._tray.setContextMenu(menu);
  }
}

module.exports = { TrayManager };
