'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { dialog, ipcMain, nativeTheme, shell } = require('electron');
const {
  validateApiRequest,
  validateSaveDialogOptions,
  validateFloatingHeight,
} = require('./services/ipcValidation');
const {
  openDirectory,
  openNotificationSettings,
} = require('./services/systemIntegration');

function registerIpcHandlers(controller) {
  const isKnownSender = (sender) => {
    const mainWindow = controller.getMainWindow();
    if (mainWindow && mainWindow.ownsSender(sender)) {
      return true;
    }
    const floatingWindow = controller.getFloatingWindow();
    return Boolean(floatingWindow && floatingWindow.ownsSender(sender));
  };

  const requireMainWindow = (event) => {
    const manager = controller.getMainWindow();
    if (!manager || !manager.ownsSender(event.sender)) {
      throw new Error('无权控制主窗口');
    }
    return manager;
  };

  const requireFloatingWindow = (event) => {
    const manager = controller.getFloatingWindow();
    if (!manager || !manager.ownsSender(event.sender)) {
      throw new Error('无权控制悬浮窗');
    }
    return manager;
  };

  ipcMain.handle('tq:api:request', async (event, payload) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    const request = validateApiRequest(payload);
    return controller.requestApi(request.method, request.path, request.body);
  });

  ipcMain.handle('tq:window:minimize', (event) => {
    requireMainWindow(event).minimize();
    return null;
  });

  ipcMain.handle('tq:window:toggle-maximize', (event) => {
    requireMainWindow(event).toggleMaximize();
    return null;
  });

  ipcMain.handle('tq:window:close', (event) => {
    requireMainWindow(event).close();
    return null;
  });

  ipcMain.handle('tq:window:get-maximized', (event) => {
    return requireMainWindow(event).isMaximized();
  });

  ipcMain.handle('tq:floating:open-main', (event) => {
    requireFloatingWindow(event);
    if (typeof controller.showMainWindow === 'function') {
      controller.showMainWindow();
    }
    return null;
  });

  ipcMain.handle('tq:floating:hide', async (event) => {
    const manager = requireFloatingWindow(event);
    await manager.hideByUser();
    return null;
  });

  ipcMain.handle('tq:floating:drag-start', (event) => {
    requireFloatingWindow(event).startDrag();
    return null;
  });

  ipcMain.handle('tq:floating:drag-end', (event) => {
    return requireFloatingWindow(event).endDrag();
  });

  ipcMain.handle('tq:floating:resize', (event, height) => {
    const manager = requireFloatingWindow(event);
    manager.resizeHeight(validateFloatingHeight(height));
    return null;
  });

  ipcMain.handle('tq:dialog:save-file', async (event, options) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    const safeOptions = validateSaveDialogOptions(options);
    const parentWindow = controller.getDialogWindow();
    try {
      const result = parentWindow
        ? await dialog.showSaveDialog(parentWindow, safeOptions)
        : await dialog.showSaveDialog(safeOptions);
      if (!result || result.canceled || typeof result.filePath !== 'string') {
        return null;
      }
      return result.filePath;
    } catch {
      return null;
    }
  });

  ipcMain.handle('tq:shell:open-data-dir', async (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    const paths = controller.getSystemPaths();
    return openDirectory(shell, paths.dataDir);
  });

  ipcMain.handle('tq:shell:open-log-dir', async (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    const paths = controller.getSystemPaths();
    return openDirectory(shell, paths.logDir);
  });

  ipcMain.handle('tq:shell:open-notification-settings', async (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    return openNotificationSettings(shell);
  });

  ipcMain.handle('tq:shell:show-in-folder', (event, requestedPath) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    const lastExportPath = controller.getLastExportPath();
    if (
      typeof requestedPath !== 'string'
      || requestedPath.length === 0
      || requestedPath.length > 1024
      || !lastExportPath
    ) {
      return { ok: false, message: '仅支持定位最近导出的诊断包' };
    }
    const normalizedRequested = path.resolve(requestedPath);
    const normalizedLast = path.resolve(lastExportPath);
    const isWindows = process.platform === 'win32';
    const samePath = isWindows
      ? normalizedRequested.toLowerCase() === normalizedLast.toLowerCase()
      : normalizedRequested === normalizedLast;
    if (!samePath) {
      return { ok: false, message: '仅支持定位最近导出的诊断包' };
    }
    if (!fs.existsSync(normalizedLast)) {
      return { ok: false, message: '诊断包文件不存在' };
    }
    try {
      shell.showItemInFolder(normalizedLast);
      return { ok: true, message: null };
    } catch {
      return { ok: false, message: '无法在资源管理器中打开诊断包' };
    }
  });

  ipcMain.handle('tq:app:confirm-quit', (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    if (typeof controller.confirmQuit === 'function') {
      controller.confirmQuit();
    }
    return null;
  });

  ipcMain.handle('tq:app:cancel-quit', (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    if (typeof controller.cancelQuit === 'function') {
      controller.cancelQuit();
    }
    return null;
  });

  ipcMain.handle('tq:app:restart', (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    if (typeof controller.restartApp === 'function') {
      controller.restartApp();
    }
    return null;
  });

  ipcMain.handle('tq:theme:get-system', (event) => {
    if (!isKnownSender(event.sender)) {
      throw new Error('未授权的调用方');
    }
    return nativeTheme.shouldUseDarkColors;
  });

  ipcMain.on('tq:log:renderer-error', (event, payload) => {
    if (!isKnownSender(event.sender)) {
      return;
    }
    if (typeof controller.logRendererError === 'function') {
      controller.logRendererError(event.sender, payload);
    }
  });
}

module.exports = { registerIpcHandlers };
