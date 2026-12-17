'use strict';

const path = require('node:path');
const { app, dialog, nativeTheme, powerMonitor, screen } = require('electron');
const {
  APP_ID,
  APP_NAME,
  isAutostartLaunch,
  resolveEnvMode,
  resolveDataDir,
  resolveBackendCommand,
} = require('./services/appConfig');
const { BackendProcess } = require('./backendProcess');
const { SseClient } = require('./services/sseClient');
const { LogBuffer } = require('./services/logBuffer');
const { sanitizeRendererError } = require('./services/ipcValidation');
const {
  applyTheme,
  applyAutoStart,
  getSystemPaths,
} = require('./services/systemIntegration');
const { validateMainBounds } = require('./services/windowState');
const { MainWindowManager } = require('./windows/mainWindow');
const { FloatingWindowManager } = require('./windows/floatingWindow');
const { TrayManager } = require('./tray');
const { NotificationManager } = require('./notifications');
const { registerIpcHandlers } = require('./ipc');

const runtime = {
  envMode: 'development',
  dataDir: '',
  isPackaged: false,
  isAutostart: false,
  starting: false,
  restarting: false,
  quitting: false,
  settings: null,
  systemInfo: null,
  backend: null,
  apiClient: null,
  sseClient: null,
  logBuffer: null,
  mainWindow: null,
  floatingWindow: null,
  tray: null,
  notifications: null,
  lastExportPath: null,
  manualGlobalRefreshing: false,
  manualGlobalRoundId: null,
  appliedAutoStart: null,
  pendingFocus: false,
  nativeQuitDialogOpen: false,
  backendExitDialogOpen: false,
  mainLoadErrorShown: false,
  restartExpected: false,
  ipcRegistered: false,
  crashHandlersAttached: false,
  systemIntegrationAttached: false,
};

function pushLog(level, moduleName, event, message, fields) {
  if (!runtime.logBuffer) {
    return;
  }
  runtime.logBuffer.push({
    level,
    module: moduleName,
    event,
    message,
    fields: fields || {},
  });
}

function setupLogBuffer() {
  runtime.logBuffer = new LogBuffer({
    flush: async (entries) => {
      const client = runtime.apiClient;
      if (!client) {
        return;
      }
      for (const entry of entries) {
        try {
          await client.post('/api/v1/internal/logs', entry, { timeoutMs: 2000 });
        } catch {
          // Logging must never break desktop flows.
        }
      }
    },
  });
}

function attachCrashHandlers() {
  if (runtime.crashHandlersAttached) {
    return;
  }
  runtime.crashHandlersAttached = true;
  process.on('uncaughtException', (error) => {
    const reason = error && error.name ? String(error.name).slice(0, 100) : 'unknown';
    pushLog('ERROR', 'system', 'uncaught_exception', '主进程发生未捕获异常', { reason });
  });
  process.on('unhandledRejection', (reason) => {
    const name = reason && reason.name ? String(reason.name).slice(0, 100) : 'unknown';
    pushLog('ERROR', 'system', 'unhandled_rejection', '主进程存在未处理异步错误', { reason: name });
  });
}

function createBackendProcess() {
  return new BackendProcess({
    resolveCommand: () => resolveBackendCommand({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      envMode: runtime.envMode,
      env: process.env,
    }),
    envMode: runtime.envMode,
    dataDir: runtime.dataDir,
    appVersion: app.getVersion(),
    logBuffer: runtime.logBuffer,
    baseEnv: process.env,
  });
}

function getFrontendPaths() {
  const frontendDir = path.join(__dirname, '..');
  const sourceDirectory = path.join(frontendDir, 'src');
  return {
    preloadPath: path.join(__dirname, 'preload.js'),
    sourceDirectory,
    indexHtmlPath: path.join(sourceDirectory, 'index.html'),
    floatingHtmlPath: path.join(sourceDirectory, 'floating.html'),
    trayIconPath: path.join(sourceDirectory, 'assets', 'tray.png'),
  };
}

function getDialogWindow() {
  if (!runtime.mainWindow) {
    return null;
  }
  return runtime.mainWindow.getWindow();
}

async function showMessageBox(options, { parent = true } = {}) {
  const window = parent ? getDialogWindow() : null;
  if (window) {
    try {
      return await dialog.showMessageBox(window, options);
    } catch {
      // Fall through to an unparented dialog if the window is gone.
    }
  }
  return dialog.showMessageBox(options);
}

function setupDesktopManagers() {
  const paths = getFrontendPaths();
  const isDev = runtime.envMode !== 'production';
  runtime.notifications = new NotificationManager({
    logBuffer: runtime.logBuffer,
    onActivate: (payload) => {
      void handleNotificationActivate(payload);
    },
  });
  runtime.mainWindow = new MainWindowManager({
    preloadPath: paths.preloadPath,
    indexHtmlPath: paths.indexHtmlPath,
    sourceDirectory: paths.sourceDirectory,
    isDev,
    logBuffer: runtime.logBuffer,
    getSettings: () => runtime.settings || {},
    saveWindowState: (state) => {
      void saveMainWindowState(state);
    },
    onCloseRequest: () => {
      handleMainWindowClose();
    },
    onDidFinishLoad: () => {
      handleMainWindowLoaded();
    },
    onRendererGone: () => {
      handleMainRendererGone();
    },
    onLoadFailed: () => {
      handleMainLoadFailed();
    },
  });
  runtime.floatingWindow = new FloatingWindowManager({
    preloadPath: paths.preloadPath,
    floatingHtmlPath: paths.floatingHtmlPath,
    sourceDirectory: paths.sourceDirectory,
    isDev,
    logBuffer: runtime.logBuffer,
    getSettings: () => runtime.settings || {},
    patchSettings: (patch) => patchSettings(patch),
    onOpenMain: () => {
      showMainWindow();
    },
  });
  runtime.tray = new TrayManager({
    iconPath: paths.trayIconPath,
    logBuffer: runtime.logBuffer,
    actions: {
      onShowMain: () => showMainWindow(),
      onRefreshNow: () => handleTrayRefresh(),
      onToggleFloating: () => handleTrayToggleFloating(),
      onShowSettings: () => handleTraySettings(),
      onQuit: () => requestQuitConfirmation(),
    },
  });
}

function registerIpcHandlersOnce() {
  if (runtime.ipcRegistered) {
    return;
  }
  runtime.ipcRegistered = true;
  registerIpcHandlers({
    requestApi: (method, apiPath, body) => requestApi(method, apiPath, body),
    getMainWindow: () => runtime.mainWindow,
    getFloatingWindow: () => runtime.floatingWindow,
    getDialogWindow: () => getDialogWindow(),
    getSystemPaths: () => getSystemPaths(runtime.systemInfo, runtime.dataDir),
    getLastExportPath: () => runtime.lastExportPath,
    showMainWindow: () => showMainWindow(),
    logRendererError: (sender, payload) => {
      const clean = sanitizeRendererError(payload);
      let windowName = 'unknown';
      if (runtime.mainWindow && runtime.mainWindow.ownsSender(sender)) {
        windowName = 'main';
      } else if (runtime.floatingWindow && runtime.floatingWindow.ownsSender(sender)) {
        windowName = 'floating';
      }
      pushLog(clean.level, clean.module, clean.event, clean.message, {
        window: windowName,
      });
    },
    confirmQuit: () => {
      setImmediate(() => {
        void performQuit();
      });
      return null;
    },
    cancelQuit: () => null,
    restartApp: () => {
      setImmediate(() => {
        void performRestart();
      });
      return null;
    },
  });
}

async function requestApi(method, apiPath, body) {
  const client = runtime.apiClient;
  if (!client) {
    return { code: 50001, message: '本地服务不可用', data: null };
  }
  const result = await client.request(method, apiPath, body);
  if (result && result.code === 0) {
    if (
      method === 'PATCH'
      && apiPath === '/api/v1/settings'
      && body
      && typeof body === 'object'
      && !Array.isArray(body)
      && result.data
      && typeof result.data === 'object'
    ) {
      applySettingsSnapshot(result.data, Object.keys(body));
    } else if (
      method === 'POST'
      && apiPath === '/api/v1/settings/reset'
      && result.data
      && typeof result.data === 'object'
    ) {
      applySettingsSnapshot(result.data, ['theme', 'floating_visible', 'auto_start']);
    } else if (
      method === 'POST'
      && apiPath === '/api/v1/diagnostics/export'
      && result.data
      && typeof result.data.path === 'string'
    ) {
      runtime.lastExportPath = result.data.path;
    } else if (
      method === 'POST'
      && (apiPath === '/api/v1/data/clear' || apiPath === '/api/v1/system/repair')
      && result.data
      && result.data.restart_required === true
    ) {
      runtime.restartExpected = true;
    }
  }
  return result;
}

async function patchSettings(patch) {
  const client = runtime.apiClient;
  if (!client) {
    return { code: 50001, message: '本地服务不可用', data: null };
  }
  const result = await client.patch('/api/v1/settings', patch);
  if (result && result.code === 0 && result.data && typeof result.data === 'object') {
    applySettingsSnapshot(result.data, Object.keys(patch));
  }
  return result;
}

function sameMainWindowState(first, second) {
  if (!first || !second) {
    return first === second;
  }
  return first.x === second.x
    && first.y === second.y
    && first.width === second.width
    && first.height === second.height
    && Boolean(first.maximized) === Boolean(second.maximized);
}

async function saveMainWindowState(state) {
  if (!runtime.settings || runtime.quitting || runtime.restarting) {
    return;
  }
  const previous = runtime.settings.main_window_state;
  if (sameMainWindowState(previous, state)) {
    return;
  }
  runtime.settings = { ...runtime.settings, main_window_state: state };
  const client = runtime.apiClient;
  if (!client) {
    return;
  }
  const result = await client.patch('/api/v1/settings', { main_window_state: state });
  if (!result || result.code !== 0) {
    if (runtime.settings) {
      runtime.settings = { ...runtime.settings, main_window_state: previous };
    }
    pushLog('WARN', 'window', 'window_state_save_failed', '主窗口状态保存失败', {
      window: 'main',
    });
  }
}

function applyThemeSetting(theme) {
  applyTheme(nativeTheme, theme);
}

function syncFloatingVisibility() {
  if (!runtime.floatingWindow) {
    return;
  }
  const visible = Boolean(runtime.settings && runtime.settings.floating_visible);
  if (visible) {
    runtime.floatingWindow.show();
  } else {
    runtime.floatingWindow.hide();
  }
}

function updateTrayState() {
  if (!runtime.tray) {
    return;
  }
  runtime.tray.update({
    floatingVisible: Boolean(runtime.settings && runtime.settings.floating_visible),
    refreshing: runtime.manualGlobalRefreshing,
  });
}

function applySettingsSnapshot(settings, changedKeys) {
  if (!settings || typeof settings !== 'object') {
    return;
  }
  const previous = runtime.settings;
  const previousAutoStart = previous && typeof previous.auto_start === 'boolean'
    ? previous.auto_start
    : null;
  runtime.settings = settings;
  const keys = Array.isArray(changedKeys) ? changedKeys : [];
  if (keys.includes('theme')) {
    applyThemeSetting(settings.theme);
  }
  if (keys.includes('floating_visible')) {
    syncFloatingVisibility();
  }
  if (keys.includes('floating_position') && runtime.floatingWindow) {
    runtime.floatingWindow.applySavedPosition(settings.floating_position);
  }
  if (keys.includes('auto_start')) {
    const target = Boolean(settings.auto_start);
    if (runtime.appliedAutoStart !== target) {
      handleAutoStartChange(target, previousAutoStart);
    }
  }
  updateTrayState();
}

function handleAutoStartChange(target, previousValue) {
  try {
    applyAutoStart(app, {
      enabled: target,
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
    });
    runtime.appliedAutoStart = target;
  } catch {
    runtime.appliedAutoStart = previousValue;
    pushLog('ERROR', 'system', 'auto_start_apply_failed', '开机自启设置应用失败', {
      state: String(target),
    });
    void rollbackAutoStart(previousValue, target);
  }
}

async function rollbackAutoStart(previousValue, failedTarget) {
  const rollbackValue = typeof previousValue === 'boolean' ? previousValue : !failedTarget;
  const client = runtime.apiClient;
  if (client) {
    const result = await client.patch('/api/v1/settings', { auto_start: rollbackValue });
    if (result && result.code === 0 && result.data) {
      runtime.settings = result.data;
    } else if (runtime.settings) {
      runtime.settings = { ...runtime.settings, auto_start: rollbackValue };
    }
  } else if (runtime.settings) {
    runtime.settings = { ...runtime.settings, auto_start: rollbackValue };
  }
  await showMessageBox({
    type: 'warning',
    title: APP_NAME,
    message: '开机自启设置失败',
    detail: '无法修改当前用户的开机自启项，已还原设置。',
    buttons: ['知道了'],
  });
}

function syncAutoStartOnStartup() {
  if (!runtime.settings) {
    return;
  }
  const target = Boolean(runtime.settings.auto_start);
  try {
    applyAutoStart(app, {
      enabled: target,
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
    });
    runtime.appliedAutoStart = target;
  } catch {
    runtime.appliedAutoStart = null;
    pushLog('WARN', 'system', 'auto_start_sync_failed', '开机自启状态同步失败', {
      state: String(target),
    });
  }
}

function startSseClient() {
  if (runtime.sseClient) {
    runtime.sseClient.stop();
  }
  runtime.sseClient = new SseClient({
    getBaseUrl: () => (runtime.backend ? runtime.backend.getBaseUrl() : null),
    getToken: () => (runtime.backend ? runtime.backend.getToken() : null),
    onEvent: (envelope) => handleSseEvent(envelope),
    onReconnect: () => {
      void resyncConnectionState();
    },
  });
  runtime.sseClient.start();
}

function broadcastChannel(channel, payload) {
  if (runtime.mainWindow) {
    runtime.mainWindow.sendIfReady(channel, payload);
  }
  if (runtime.floatingWindow) {
    runtime.floatingWindow.sendIfReady(channel, payload);
  }
}

function broadcastEvent(envelope) {
  broadcastChannel('tq:event', envelope);
}

function broadcastResync() {
  broadcastChannel('tq:resync', { ts: new Date().toISOString() });
}

function handleSseEvent(envelope) {
  if (!envelope || typeof envelope !== 'object' || typeof envelope.event !== 'string') {
    return;
  }
  const { event, data } = envelope;
  if (event === 'notification' && runtime.notifications) {
    runtime.notifications.showBusiness(data);
  } else if (event === 'settings_updated' && data && data.settings) {
    applySettingsSnapshot(data.settings, data.changed_keys);
  } else if (event === 'refresh_progress') {
    handleRefreshProgressEvent(data);
  } else if (event === 'refresh_result') {
    handleRefreshResultEvent(data);
  }
  broadcastEvent(envelope);
}

function handleRefreshProgressEvent(data) {
  if (!data || typeof data !== 'object' || data.trigger_source !== 'manual_global') {
    return;
  }
  if (data.status === 'running') {
    runtime.manualGlobalRefreshing = true;
    if (typeof data.round_id === 'string') {
      runtime.manualGlobalRoundId = data.round_id;
    }
  } else if (
    data.status === 'completed'
    && (!runtime.manualGlobalRoundId || data.round_id === runtime.manualGlobalRoundId)
  ) {
    runtime.manualGlobalRefreshing = false;
    runtime.manualGlobalRoundId = null;
  }
  updateTrayState();
}

function handleRefreshResultEvent(data) {
  if (!data || typeof data !== 'object') {
    return;
  }
  const matchesManualRound = runtime.manualGlobalRoundId
    && data.round_id === runtime.manualGlobalRoundId;
  if (data.trigger_source === 'manual_global' || matchesManualRound) {
    runtime.manualGlobalRefreshing = false;
    runtime.manualGlobalRoundId = null;
    updateTrayState();
  }
}

function applyRefreshStatus(status) {
  if (!status || !Array.isArray(status.rounds)) {
    return;
  }
  const manualRound = status.rounds.find(
    (round) => round && round.trigger_source === 'manual_global' && round.status === 'running',
  );
  runtime.manualGlobalRefreshing = Boolean(manualRound);
  runtime.manualGlobalRoundId = manualRound && typeof manualRound.round_id === 'string'
    ? manualRound.round_id
    : null;
  updateTrayState();
}

async function syncRefreshStatusFromApi() {
  if (!runtime.apiClient) {
    return;
  }
  const result = await runtime.apiClient.get('/api/v1/refresh/status');
  if (result && result.code === 0 && result.data) {
    applyRefreshStatus(result.data);
  }
}

async function resyncConnectionState() {
  const client = runtime.apiClient;
  if (!client || runtime.quitting || runtime.restarting) {
    return;
  }
  const results = await Promise.all([
    client.get('/api/v1/settings'),
    client.get('/api/v1/refresh/status'),
    client.get('/api/v1/refresh/last'),
    client.get('/api/v1/accounts'),
    client.get('/api/v1/summary'),
    client.get('/api/v1/floating'),
    client.get('/api/v1/system/info'),
  ]);
  const settingsResult = results[0];
  const statusResult = results[1];
  const infoResult = results[6];
  if (settingsResult && settingsResult.code === 0 && settingsResult.data) {
    applySettingsSnapshot(settingsResult.data, [
      'theme',
      'floating_visible',
      'floating_position',
      'auto_start',
    ]);
  }
  if (statusResult && statusResult.code === 0 && statusResult.data) {
    applyRefreshStatus(statusResult.data);
  }
  if (infoResult && infoResult.code === 0 && infoResult.data) {
    runtime.systemInfo = infoResult.data;
  }
  broadcastResync();
}

async function loadInitialState() {
  if (!runtime.apiClient) {
    return false;
  }
  const settingsResult = await runtime.apiClient.get('/api/v1/settings');
  if (!settingsResult || settingsResult.code !== 0 || !settingsResult.data) {
    return false;
  }
  runtime.settings = settingsResult.data;
  const infoResult = await runtime.apiClient.get('/api/v1/system/info');
  if (infoResult && infoResult.code === 0 && infoResult.data) {
    runtime.systemInfo = infoResult.data;
  }
  return true;
}

function createMainWindow() {
  if (!runtime.mainWindow || !runtime.settings) {
    return;
  }
  if (runtime.mainWindow.exists()) {
    return;
  }
  const bounds = validateMainBounds(runtime.settings.main_window_state, screen.getAllDisplays());
  const showAtStart = !(runtime.isAutostart && runtime.settings.start_minimized === true);
  runtime.mainWindow.create({ bounds, show: showAtStart });
}

function showMainWindow() {
  if (runtime.quitting || runtime.restarting || !runtime.mainWindow) {
    return;
  }
  if (!runtime.mainWindow.exists()) {
    createMainWindow();
    if (!runtime.mainWindow.isReady()) {
      runtime.pendingFocus = true;
      return;
    }
  }
  runtime.mainWindow.showAndFocus();
}

function handleMainWindowLoaded() {
  if (runtime.pendingFocus) {
    runtime.pendingFocus = false;
    if (runtime.mainWindow) {
      runtime.mainWindow.showAndFocus();
    }
  }
}

function hideMainToTray() {
  if (!runtime.mainWindow || !runtime.mainWindow.exists()) {
    return;
  }
  runtime.mainWindow.hide();
  if (runtime.settings && runtime.settings.first_close_hint_shown !== true) {
    runtime.settings = { ...runtime.settings, first_close_hint_shown: true };
    if (runtime.notifications) {
      runtime.notifications.showCloseHint();
    }
    void patchSettings({ first_close_hint_shown: true }).then((result) => {
      if (!result || result.code !== 0) {
        pushLog('WARN', 'window', 'close_hint_state_save_failed', '首次关闭提示状态保存失败', {
          window: 'main',
        });
      }
    });
  }
}

function handleMainWindowClose() {
  if (runtime.quitting || !runtime.settings) {
    return;
  }
  if (runtime.settings.close_to_tray) {
    hideMainToTray();
  } else {
    requestQuitConfirmation();
  }
}

function requestQuitConfirmation() {
  if (runtime.quitting) {
    return;
  }
  const main = runtime.mainWindow;
  if (main && main.isReady()) {
    main.showAndFocus();
    main.sendIfReady('tq:app:quit-requested', {});
    return;
  }
  void nativeQuitFallback();
}

async function nativeQuitFallback() {
  if (runtime.quitting || runtime.nativeQuitDialogOpen) {
    return;
  }
  runtime.nativeQuitDialogOpen = true;
  try {
    const result = await showMessageBox({
      type: 'question',
      title: APP_NAME,
      message: '确定要退出 TokenQuota 吗？',
      detail: '退出后将停止余额刷新与提醒。',
      buttons: ['退出', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (result.response === 0) {
      await performQuit();
    }
  } finally {
    runtime.nativeQuitDialogOpen = false;
  }
}

async function performQuit() {
  if (runtime.quitting) {
    return;
  }
  runtime.quitting = true;
  runtime.starting = false;
  pushLog('INFO', 'system', 'app_quit', '应用正在退出', {});
  if (runtime.sseClient) {
    runtime.sseClient.stop();
    runtime.sseClient = null;
  }
  if (runtime.mainWindow) {
    runtime.mainWindow.allowClose();
  }
  if (runtime.backend) {
    await runtime.backend.shutdown();
  }
  if (runtime.floatingWindow) {
    runtime.floatingWindow.destroy();
  }
  if (runtime.mainWindow) {
    runtime.mainWindow.destroy();
  }
  if (runtime.tray) {
    runtime.tray.destroy();
  }
  app.quit();
}

async function performRestart() {
  if (runtime.restarting || runtime.quitting) {
    return;
  }
  runtime.restarting = true;
  try {
    pushLog('INFO', 'system', 'app_restart', '应用正在重启', {});
    if (runtime.sseClient) {
      runtime.sseClient.stop();
      runtime.sseClient = null;
    }
    if (runtime.mainWindow) {
      runtime.mainWindow.allowClose();
      runtime.mainWindow.destroy();
    }
    if (runtime.floatingWindow) {
      runtime.floatingWindow.destroy();
    }
    if (runtime.tray) {
      runtime.tray.destroy();
    }
    runtime.logBuffer.setReady(false);
    runtime.restartExpected = false;
    if (runtime.backend) {
      await runtime.backend.shutdown();
    }
    runtime.settings = null;
    runtime.systemInfo = null;
    runtime.lastExportPath = null;
    runtime.manualGlobalRefreshing = false;
    runtime.manualGlobalRoundId = null;
    runtime.appliedAutoStart = null;
    runtime.mainLoadErrorShown = false;
    runtime.backend = createBackendProcess();
    runtime.apiClient = runtime.backend.getApiClient();
    runtime.backend.on('unexpected-exit', handleBackendUnexpectedExit);
    const startInfo = await runtime.backend.start();
    const status = startInfo && startInfo.health ? startInfo.health.status : 'unknown';
    if (status === 'repair_required') {
      runtime.restarting = false;
      runtime.starting = false;
      await handleRepairRequired();
      return;
    }
    if (status === 'incompatible') {
      runtime.restarting = false;
      runtime.starting = false;
      await handleIncompatible();
      return;
    }
    if (status !== 'ok') {
      throw new Error('本地服务状态异常');
    }
    const loaded = await loadInitialState();
    if (!loaded) {
      throw new Error('读取初始状态失败');
    }
    runtime.logBuffer.setReady(true);
    setupDesktopManagers();
    applyThemeSetting(runtime.settings.theme);
    setupSystemIntegration();
    startSseClient();
    createMainWindow();
    syncFloatingVisibility();
    runtime.tray.create();
    updateTrayState();
    syncAutoStartOnStartup();
    await syncRefreshStatusFromApi();
    runtime.restarting = false;
    runtime.starting = false;
    pushLog('INFO', 'system', 'app_restarted', '应用重启完成', {});
  } catch {
    runtime.restarting = false;
    runtime.starting = false;
    pushLog('ERROR', 'system', 'app_restart_failed', '应用重启失败', {});
    await showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: '应用重启失败',
      detail: '无法重新启动本地服务，请退出后重新打开 TokenQuota。',
      buttons: ['退出应用'],
    });
    await performQuit();
  }
}

function handleBackendUnexpectedExit() {
  if (runtime.quitting || runtime.restarting || !runtime.settings) {
    return;
  }
  if (runtime.sseClient) {
    runtime.sseClient.stop();
    runtime.sseClient = null;
  }
  if (runtime.restartExpected) {
    return;
  }
  runtime.manualGlobalRefreshing = false;
  runtime.manualGlobalRoundId = null;
  updateTrayState();
  if (runtime.backendExitDialogOpen) {
    return;
  }
  runtime.backendExitDialogOpen = true;
  void (async () => {
    let shouldRestart = false;
    try {
      const result = await showMessageBox({
        type: 'error',
        title: APP_NAME,
        message: '本地服务已停止',
        detail: '后台服务意外退出。可以重启应用以恢复功能，或退出应用。',
        buttons: ['重启应用', '退出应用'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }, { parent: false });
      shouldRestart = result.response === 0;
    } finally {
      runtime.backendExitDialogOpen = false;
    }
    if (shouldRestart) {
      await performRestart();
    } else {
      await performQuit();
    }
  })();
}

async function showStartupFailure(error) {
  let detail = '无法启动本地服务，请检查程序完整性后重试。';
  if (error && error.reason === 'timeout') {
    detail = '本地服务启动超时，请稍后重试或重新安装应用。';
  } else if (error && error.reason === 'exited') {
    detail = '本地服务进程提前退出，请检查程序文件是否完整。';
  } else if (error && error.reason === 'spawn_failed') {
    detail = '找不到本地服务程序，请重新安装 TokenQuota。';
  }
  pushLog('ERROR', 'system', 'startup_failed', '应用启动失败', {
    reason: error && error.reason ? String(error.reason) : 'unknown',
  });
  await showMessageBox({
    type: 'error',
    title: APP_NAME,
    message: '无法启动 TokenQuota',
    detail,
    buttons: ['退出'],
  }, { parent: false });
}

async function handleRepairRequired() {
  const infoResult = await runtime.apiClient.get('/api/v1/system/repair');
  const info = infoResult && infoResult.code === 0 && infoResult.data ? infoResult.data : null;
  while (!runtime.quitting) {
    const baseDetail = info && info.message
      ? info.message
      : '数据库损坏且没有可用备份，请选择新建空库或退出。';
    const corruptDetail = info && info.corrupt_file ? `\n损坏文件：${info.corrupt_file}` : '';
    const choice = await showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: '数据库需要修复',
      detail: `${baseDetail}${corruptDetail}`,
      buttons: ['新建空库', '退出'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }, { parent: false });
    if (choice.response !== 0) {
      await performQuit();
      return;
    }
    const confirm = await showMessageBox({
      type: 'warning',
      title: APP_NAME,
      message: '确认新建空库？',
      detail: '原损坏数据库文件会保留，新建后账号与历史数据为空。该操作不可撤销。',
      buttons: ['确认新建', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }, { parent: false });
    if (confirm.response !== 0) {
      continue;
    }
    const repair = await runtime.apiClient.post('/api/v1/system/repair', {
      action: 'create_empty',
      confirm: true,
    });
    if (repair && repair.code === 0) {
      await performRestart();
      return;
    }
    await showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: '新建空库失败',
      detail: repair && repair.message ? repair.message : '请稍后重试或退出应用。',
      buttons: ['确定'],
    }, { parent: false });
  }
}

async function handleIncompatible() {
  let detail = '数据库版本高于当前应用支持的版本，请升级 TokenQuota。';
  const infoResult = await runtime.apiClient.get('/api/v1/system/repair');
  if (infoResult && infoResult.code === 0 && infoResult.data && infoResult.data.message) {
    detail = infoResult.data.message;
  }
  await showMessageBox({
    type: 'error',
    title: APP_NAME,
    message: '数据库版本不兼容',
    detail,
    buttons: ['退出'],
  }, { parent: false });
  await performQuit();
}

async function handleNotificationActivate(payload) {
  if (runtime.quitting) {
    return;
  }
  showMainWindow();
  const target = payload && payload.target && typeof payload.target === 'object'
    ? payload.target
    : null;
  if (!target || target.type !== 'account' || typeof target.account_id !== 'string') {
    navigateMain({ page: 'dashboard' });
    return;
  }
  const accountId = target.account_id;
  const result = await runtime.apiClient.get(
    `/api/v1/accounts/${encodeURIComponent(accountId)}`,
  );
  if (result && result.code === 0) {
    navigateMain({ page: 'detail', account_id: accountId });
  } else if (result && result.code === 11003) {
    navigateMain({
      page: 'dashboard',
      notice: { code: 'account_not_found', message: '账号不存在' },
    });
  } else {
    navigateMain({
      page: 'dashboard',
      notice: {
        code: 'account_unavailable',
        message: result && result.message ? result.message : '无法打开账号详情',
      },
    });
  }
}

function navigateMain(payload) {
  if (runtime.mainWindow) {
    runtime.mainWindow.sendOrQueue('tq:ui:navigate', payload);
  }
}

function handleTrayRefresh() {
  showMainWindow();
  void (async () => {
    if (runtime.manualGlobalRefreshing) {
      return;
    }
    const client = runtime.apiClient;
    if (!client) {
      await showMessageBox({
        type: 'warning',
        title: APP_NAME,
        message: '本地服务不可用',
        buttons: ['知道了'],
      });
      return;
    }
    const result = await client.post('/api/v1/refresh');
    if (result && result.code === 0 && result.data) {
      if (result.data.trigger_source === 'manual_global') {
        runtime.manualGlobalRefreshing = result.data.status === 'running';
        runtime.manualGlobalRoundId = typeof result.data.round_id === 'string'
          ? result.data.round_id
          : null;
        updateTrayState();
      }
      return;
    }
    if (result && result.code === 12003) {
      await syncRefreshStatusFromApi();
    }
    await showMessageBox({
      type: result && (result.code === 12003 || result.code === 12007) ? 'info' : 'error',
      title: APP_NAME,
      message: result && result.message ? result.message : '刷新失败',
      buttons: ['知道了'],
    });
  })();
}

function handleTrayToggleFloating() {
  const nextVisible = !(runtime.settings && runtime.settings.floating_visible);
  void (async () => {
    const result = await patchSettings({ floating_visible: nextVisible });
    if (!result || result.code !== 0) {
      await showMessageBox({
        type: 'warning',
        title: APP_NAME,
        message: '无法切换悬浮窗',
        detail: result && result.message ? result.message : '请稍后重试。',
        buttons: ['知道了'],
      });
    }
  })();
}

function handleTraySettings() {
  showMainWindow();
  navigateMain({ page: 'settings' });
}

function handleMainRendererGone() {
  if (runtime.quitting || runtime.restarting || runtime.mainLoadErrorShown) {
    return;
  }
  runtime.mainLoadErrorShown = true;
  void (async () => {
    try {
      const result = await showMessageBox({
        type: 'error',
        title: APP_NAME,
        message: '主界面进程异常退出',
        detail: '可以重新加载界面，或退出应用。',
        buttons: ['重新加载', '退出应用'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }, { parent: false });
      if (result.response === 0) {
        if (runtime.mainWindow) {
          runtime.mainWindow.reload();
        }
      } else {
        await performQuit();
      }
    } finally {
      runtime.mainLoadErrorShown = false;
    }
  })();
}

function handleMainLoadFailed() {
  if (runtime.quitting || runtime.restarting || runtime.mainLoadErrorShown) {
    return;
  }
  runtime.mainLoadErrorShown = true;
  void (async () => {
    try {
      const result = await showMessageBox({
        type: 'error',
        title: APP_NAME,
        message: '主界面加载失败',
        detail: '是否重试加载界面？',
        buttons: ['重试', '退出应用'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }, { parent: false });
      if (result.response === 0) {
        if (runtime.mainWindow) {
          runtime.mainWindow.reload();
        }
      } else {
        await performQuit();
      }
    } finally {
      runtime.mainLoadErrorShown = false;
    }
  })();
}

async function handleSystemWake() {
  if (!runtime.apiClient || runtime.quitting || runtime.restarting) {
    return;
  }
  const result = await runtime.apiClient.post('/api/v1/system/wake');
  if (!result || result.code !== 0) {
    pushLog('WARN', 'system', 'wake_failed', '休眠唤醒补刷请求失败', {
      result: result && result.code ? String(result.code) : 'unknown',
    });
  }
}

function handleDisplayChange() {
  if (runtime.mainWindow) {
    runtime.mainWindow.handleDisplayChange();
  }
  if (runtime.floatingWindow) {
    runtime.floatingWindow.handleDisplayChange();
  }
  if (runtime.floatingWindow && runtime.settings && runtime.settings.floating_position == null) {
    runtime.floatingWindow.applySavedPosition(null);
  }
}

function setupSystemIntegration() {
  if (runtime.systemIntegrationAttached) {
    return;
  }
  runtime.systemIntegrationAttached = true;
  powerMonitor.on('resume', () => {
    void handleSystemWake();
  });
  nativeTheme.on('updated', () => {
    broadcastChannel('tq:theme:system-changed', {
      shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    });
  });
  screen.on('display-added', () => handleDisplayChange());
  screen.on('display-removed', () => handleDisplayChange());
  screen.on('display-metrics-changed', () => handleDisplayChange());
}

async function startApplication() {
  if (runtime.quitting) {
    return;
  }
  runtime.starting = true;
  try {
    app.setAppUserModelId(APP_ID);
    runtime.isPackaged = app.isPackaged;
    runtime.envMode = resolveEnvMode({ isPackaged: app.isPackaged, env: process.env });
    runtime.dataDir = resolveDataDir({
      envMode: runtime.envMode,
      env: process.env,
      homeDir: app.getPath('home'),
    });
    runtime.isAutostart = isAutostartLaunch(process.argv);
    setupLogBuffer();
    attachCrashHandlers();
    registerIpcHandlersOnce();

    runtime.backend = createBackendProcess();
    runtime.apiClient = runtime.backend.getApiClient();
    runtime.backend.on('unexpected-exit', handleBackendUnexpectedExit);
    let startInfo;
    try {
      startInfo = await runtime.backend.start();
    } catch (error) {
      await showStartupFailure(error);
      await performQuit();
      return;
    }
    const status = startInfo && startInfo.health ? startInfo.health.status : 'unknown';
    if (status === 'repair_required') {
      await handleRepairRequired();
      return;
    }
    if (status === 'incompatible') {
      await handleIncompatible();
      return;
    }
    if (status !== 'ok') {
      await showStartupFailure(null);
      await performQuit();
      return;
    }
    const loaded = await loadInitialState();
    if (!loaded) {
      await showStartupFailure(null);
      await performQuit();
      return;
    }
    runtime.logBuffer.setReady(true);
    setupDesktopManagers();
    applyThemeSetting(runtime.settings.theme);
    setupSystemIntegration();
    startSseClient();
    createMainWindow();
    syncFloatingVisibility();
    runtime.tray.create();
    updateTrayState();
    syncAutoStartOnStartup();
    await syncRefreshStatusFromApi();
    runtime.starting = false;
    pushLog('INFO', 'system', 'app_started', '应用启动完成', {
      window: 'main',
    });
  } catch (error) {
    runtime.starting = false;
    pushLog('ERROR', 'system', 'app_start_failed', '应用启动失败', {});
    try {
      await showStartupFailure(error);
    } catch {
      // Ignore dialog failures while shutting down.
    }
    await performQuit();
  }
}

function handleSecondInstance() {
  if (runtime.quitting) {
    return;
  }
  if (runtime.mainWindow && runtime.mainWindow.isReady()) {
    showMainWindow();
    return;
  }
  runtime.pendingFocus = true;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', handleSecondInstance);
  app.whenReady().then(() => {
    void startApplication();
  }).catch(async (error) => {
    runtime.starting = false;
    await showStartupFailure(error);
    runtime.quitting = true;
    app.quit();
  });
  app.on('window-all-closed', () => {
    // The app lives in the tray until the user confirms quitting.
  });
  app.on('before-quit', (event) => {
    if (!runtime.quitting) {
      event.preventDefault();
      requestQuitConfirmation();
    }
  });
  app.on('activate', () => {
    if (!runtime.quitting) {
      showMainWindow();
    }
  });
}
