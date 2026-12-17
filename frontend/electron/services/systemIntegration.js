'use strict';

const fs = require('node:fs');
const { AUTOSTART_FLAG, resolvePaths } = require('./appConfig');

const THEMES = new Set(['system', 'dark', 'light']);

function normalizeTheme(theme) {
  return THEMES.has(theme) ? theme : 'system';
}

function applyTheme(nativeTheme, theme) {
  nativeTheme.themeSource = normalizeTheme(theme);
}

function getLoginItemOptions({ isPackaged, appPath }) {
  const args = isPackaged ? [AUTOSTART_FLAG] : [appPath, AUTOSTART_FLAG];
  return { path: process.execPath, args };
}

function applyAutoStart(app, { enabled, isPackaged, appPath }) {
  const options = getLoginItemOptions({ isPackaged, appPath });
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), ...options });
  const current = app.getLoginItemSettings(options);
  if (Boolean(current.openAtLogin) !== Boolean(enabled)) {
    throw new Error('开机自启设置未生效');
  }
}

async function openDirectory(shell, targetPath) {
  try {
    fs.mkdirSync(targetPath, { recursive: true });
  } catch {
    return { ok: false, message: '无法创建目录' };
  }
  try {
    const errorMessage = await shell.openPath(targetPath);
    if (errorMessage) {
      return { ok: false, message: String(errorMessage) };
    }
    return { ok: true, message: null };
  } catch {
    return { ok: false, message: '无法打开目录' };
  }
}

async function openNotificationSettings(shell) {
  try {
    await shell.openExternal('ms-settings:notifications');
    return { ok: true, message: null };
  } catch {
    return { ok: false, message: '无法打开 Windows 通知设置' };
  }
}

function getSystemPaths(systemInfo, dataDir) {
  if (
    systemInfo
    && typeof systemInfo.data_dir === 'string'
    && typeof systemInfo.log_dir === 'string'
  ) {
    return {
      dataDir: systemInfo.data_dir,
      logDir: systemInfo.log_dir,
      backupDir: typeof systemInfo.backup_dir === 'string'
        ? systemInfo.backup_dir
        : resolvePaths(systemInfo.data_dir).backupDir,
    };
  }
  return resolvePaths(dataDir);
}

module.exports = {
  normalizeTheme,
  applyTheme,
  getLoginItemOptions,
  applyAutoStart,
  openDirectory,
  openNotificationSettings,
  getSystemPaths,
};
