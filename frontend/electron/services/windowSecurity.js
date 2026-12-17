'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

function toDirectoryUrl(directoryPath) {
  const url = pathToFileURL(directoryPath).href;
  return url.endsWith('/') ? url : `${url}/`;
}

function configureWindowSecurity(window, options) {
  const {
    windowName,
    allowedDirectory,
    isDev,
    logBuffer,
    onRendererGone,
    onLoadFailed,
  } = options;
  const allowedPrefix = toDirectoryUrl(allowedDirectory);
  const webContents = window.webContents;

  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(allowedPrefix)) {
      event.preventDefault();
      if (logBuffer) {
        logBuffer.push({
          level: 'WARN',
          module: 'window',
          event: 'navigation_blocked',
          message: '已阻止界面跳转到非本地页面',
          fields: { window: windowName },
        });
      }
    }
  });
  webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  if (!isDev) {
    webContents.on('devtools-opened', () => {
      webContents.closeDevTools();
    });
    webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') {
        return;
      }
      const key = String(input.key || '').toLowerCase();
      const devToolsShortcut = key === 'f12'
        || (input.control && input.shift && (key === 'i' || key === 'j' || key === 'c'));
      if (devToolsShortcut) {
        event.preventDefault();
      }
    });
  }

  webContents.on('render-process-gone', (_event, details) => {
    if (logBuffer) {
      logBuffer.push({
        level: 'ERROR',
        module: 'window',
        event: 'renderer_gone',
        message: '界面渲染进程异常退出',
        fields: {
          window: windowName,
          reason: String(details && details.reason ? details.reason : 'unknown').slice(0, 100),
        },
      });
    }
    if (typeof onRendererGone === 'function') {
      onRendererGone(details);
    }
  });

  webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) {
      return;
    }
    if (logBuffer) {
      logBuffer.push({
        level: 'ERROR',
        module: 'window',
        event: 'page_load_failed',
        message: '界面页面加载失败',
        fields: {
          window: windowName,
          reason: String(errorDescription || errorCode).slice(0, 100),
        },
      });
    }
    if (typeof onLoadFailed === 'function') {
      onLoadFailed(errorCode, errorDescription);
    }
  });
}

function resolveHtmlDirectory(baseDir) {
  return path.resolve(baseDir);
}

module.exports = { configureWindowSecurity, resolveHtmlDirectory };
