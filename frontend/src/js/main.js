import { desktop } from './desktop.js';
import { api } from './api.js';
import { errorMessage } from './errorCodes.js';
import { createRouter } from './router.js';
import {
  applyAccountEvent,
  applyRefreshProgress,
  applyRefreshResult,
  normalizeRefreshStatus,
  sortAccounts,
  store,
} from './store.js';
import { clear, delegate, el, replaceChildren } from './utils/dom.js';
import { createButton } from './components/button.js';
import { confirmDialog } from './components/confirm.js';
import { createSkeleton } from './components/skeleton.js';
import { showToast } from './components/toast.js';
import { openRefreshResultModal } from './components/refreshResultModal.js';
import { mountOnboarding } from './views/onboarding.js';
import { mountDashboard } from './views/dashboard.js';
import { mountDetail } from './views/detail.js';
import { mountAccounts } from './views/accounts.js';
import { mountSettings } from './views/settings/index.js';

const viewRoot = document.getElementById('view-root');
const titlebar = document.querySelector('[data-titlebar]');
const navNode = document.querySelector('[data-nav]');
const syncBanner = document.querySelector('[data-sync-banner]');
const maximizeButton = document.querySelector('[data-window-action="maximize"]');
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');

let initialized = false;
let eventsBound = false;
let currentView = null;
let currentViewName = null;
let currentRoute = { name: 'dashboard', accountId: null, section: null };
let lastTheme = null;
let summaryTimer = null;
let resyncInFlight = null;
let quitConfirmOpen = false;
let lastErrorToastAt = 0;
let router = null;

const VIEW_MOUNTERS = {
  onboarding: mountOnboarding,
  dashboard: mountDashboard,
  detail: mountDetail,
  accounts: mountAccounts,
  settings: mountSettings,
};

function applyResolvedTheme(isDark) {
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
}

function applyTheme(theme) {
  const resolved = theme === 'system'
    ? (systemTheme.matches ? 'dark' : 'light')
    : theme;
  applyResolvedTheme(resolved === 'light' ? false : true);
}

function updateMaximizeButton(isMaximized) {
  if (!maximizeButton) {
    return;
  }
  maximizeButton.textContent = isMaximized ? '❐' : '□';
  maximizeButton.setAttribute('aria-label', isMaximized ? '还原' : '最大化');
}

function updateTitlebar(route) {
  if (titlebar) {
    titlebar.classList.toggle('is-onboarding', route.name === 'onboarding');
  }
  if (!navNode) {
    return;
  }
  navNode.hidden = route.name === 'onboarding';
  const activeRoute = route.name === 'detail' || route.name === 'onboarding'
    ? 'dashboard'
    : route.name;
  for (const button of navNode.querySelectorAll('[data-route]')) {
    const active = button.dataset.route === activeRoute;
    button.classList.toggle('is-active', active);
    if (active) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  }
}

function setViewError(title, message, onRetry) {
  const retryButton = createButton({
    label: '重试',
    variant: 'primary',
    onClick: () => {
      if (typeof onRetry === 'function') {
        onRetry();
      }
    },
  });
  const openDirButton = createButton({
    label: '打开数据目录',
    variant: 'secondary',
    icon: 'folder',
    onClick: () => {
      void desktop.shell.openDataDir().then((result) => {
        if (!result || !result.ok) {
          showToast((result && result.message) || '无法打开数据目录', { type: 'error' });
        }
      });
    },
  });
  replaceChildren(viewRoot, el('div', { className: 'page-error' }, [
    el('div', { className: 'page-error__inner' }, [
      el('h2', { className: 'page-error__title', text: title }),
      el('p', { className: 'page-error__message', text: message }),
      el('div', { className: 'page-error__actions' }, [retryButton, openDirButton]),
    ]),
  ]));
}

function showLoadingView() {
  replaceChildren(viewRoot, el('div', { className: 'page-loading' }, [
    createSkeleton({ lines: 6 }),
  ]));
}

function extractAccounts(response) {
  if (Array.isArray(response)) {
    return response;
  }
  return response && Array.isArray(response.items) ? response.items : [];
}

async function loadAccounts() {
  const response = await api.getAccounts();
  const accounts = sortAccounts(extractAccounts(response));
  store.patch({ accounts, accountsLoaded: true });
  return accounts;
}

async function loadPlatforms() {
  const response = await api.getPlatforms();
  const platforms = extractAccounts(response);
  store.patch({ platforms, platformsLoaded: true });
  return platforms;
}

async function loadSummary() {
  const summary = await api.getSummary();
  store.patch({ summary, summaryLoaded: true });
  return summary;
}

async function loadFloating() {
  const floating = await api.getFloating();
  store.patch({ floating });
  return floating;
}

async function loadSystemInfo() {
  const systemInfo = await api.getSystemInfo();
  store.patch({ systemInfo });
  return systemInfo;
}

async function loadRefreshStatus() {
  const status = await api.getRefreshStatus();
  const rounds = normalizeRefreshStatus(status);
  const current = store.getState().refresh;
  store.patch({ refresh: { ...current, rounds } });
  return status;
}

function scheduleSummaryRefresh() {
  if (summaryTimer) {
    clearTimeout(summaryTimer);
  }
  summaryTimer = setTimeout(() => {
    summaryTimer = null;
    if (!initialized) {
      return;
    }
    loadSummary().catch(() => {});
  }, 140);
}

function resolveEffectiveRoute(route, state) {
  if (
    state.accountsLoaded
    && state.accounts.length === 0
    && (route.name === 'dashboard' || route.name === 'onboarding')
  ) {
    return { name: 'onboarding', accountId: null, section: null };
  }
  return route;
}

function handleRouteChange(route) {
  const state = store.getState();
  store.patch({ ui: { ...state.ui, route } });
  currentRoute = route;
  renderRoute(route);
}

function renderRoute(route, { force = false } = {}) {
  const state = store.getState();
  if (!state.initialized) {
    return;
  }
  const effective = resolveEffectiveRoute(route, state);
  updateTitlebar(effective);
  if (currentView && currentViewName === effective.name && !force) {
    if (typeof currentView.updateRoute === 'function') {
      currentView.updateRoute(effective);
    }
    return;
  }
  if (currentView && typeof currentView.destroy === 'function') {
    currentView.destroy();
  }
  currentView = null;
  currentViewName = effective.name;
  clear(viewRoot);
  try {
    const mount = VIEW_MOUNTERS[effective.name] || VIEW_MOUNTERS.dashboard;
    currentView = mount({ root: viewRoot, app, route: effective });
  } catch (error) {
    desktop.app.reportError(error && error.message ? error.message : '页面渲染失败');
    setViewError('页面加载失败', errorMessage(error, '界面渲染出现异常'), () => {
      renderRoute(router.getRoute(), { force: true });
    });
  }
}

function navigate(route, options = {}) {
  if (!router) {
    return;
  }
  if (route && route.name === 'detail' && route.accountId) {
    const state = store.getState();
    if (state.accountsLoaded && !state.accounts.some((account) => account.id === route.accountId)) {
      showToast('账号不存在', { type: 'warning' });
      router.navigate({ name: 'dashboard' }, options);
      return;
    }
  }
  router.navigate(route, options);
}

function showSyncBanner(failures) {
  if (!syncBanner) {
    return;
  }
  clear(syncBanner);
  syncBanner.hidden = false;
  syncBanner.appendChild(el('span', {
    className: 'app-banner__text',
    text: `连接恢复后的数据同步有 ${failures} 项失败，当前显示的数据可能不是最新。`,
  }));
  syncBanner.appendChild(createButton({
    label: '重试',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      resyncAll().catch(() => {});
    },
  }));
  syncBanner.appendChild(el('button', {
    type: 'button',
    className: 'app-banner__close',
    'aria-label': '关闭提示',
    text: '×',
    on: {
      click: () => {
        syncBanner.hidden = true;
      },
    },
  }));
}

function hideSyncBanner() {
  if (syncBanner) {
    syncBanner.hidden = true;
    clear(syncBanner);
  }
}

async function resyncAll() {
  if (!initialized) {
    return;
  }
  if (resyncInFlight) {
    return resyncInFlight;
  }
  resyncInFlight = (async () => {
    const results = await Promise.allSettled([
      api.getSettings(),
      api.getAccounts(),
      api.getSummary(),
      api.getFloating(),
      api.getRefreshStatus(),
      api.getRefreshLast(),
      api.getSystemInfo(),
      api.getPlatforms(),
    ]);
    let failures = 0;
    const [
      settingsRes,
      accountsRes,
      summaryRes,
      floatingRes,
      statusRes,
      lastRes,
      infoRes,
      platformsRes,
    ] = results;
    if (settingsRes.status === 'fulfilled') {
      store.patch({ settings: settingsRes.value });
    } else {
      failures += 1;
    }
    if (accountsRes.status === 'fulfilled') {
      store.patch({
        accounts: sortAccounts(extractAccounts(accountsRes.value)),
        accountsLoaded: true,
      });
    } else {
      failures += 1;
    }
    if (summaryRes.status === 'fulfilled') {
      store.patch({ summary: summaryRes.value, summaryLoaded: true });
    } else {
      failures += 1;
    }
    if (floatingRes.status === 'fulfilled') {
      store.patch({ floating: floatingRes.value });
    } else {
      failures += 1;
    }
    if (statusRes.status === 'fulfilled') {
      const rounds = normalizeRefreshStatus(statusRes.value);
      const current = store.getState().refresh;
      store.patch({ refresh: { ...current, rounds } });
    } else {
      failures += 1;
    }
    if (lastRes.status === 'fulfilled') {
      const result = lastRes.value && lastRes.value.result ? lastRes.value.result : null;
      if (result) {
        const current = store.getState().refresh;
        store.patch({ refresh: { ...current, lastResult: result } });
      }
    } else {
      failures += 1;
    }
    if (infoRes.status === 'fulfilled') {
      store.patch({ systemInfo: infoRes.value });
    } else {
      failures += 1;
    }
    if (platformsRes.status === 'fulfilled') {
      store.patch({
        platforms: extractAccounts(platformsRes.value),
        platformsLoaded: true,
      });
    } else {
      failures += 1;
    }
    if (failures > 0) {
      showSyncBanner(failures);
    } else {
      hideSyncBanner();
    }
  })().finally(() => {
    resyncInFlight = null;
  });
  return resyncInFlight;
}

function handleSettingsUpdated(data) {
  if (!data || !data.settings) {
    return;
  }
  store.patch({ settings: data.settings });
  if (data.notice && typeof data.notice.message === 'string' && data.notice.message) {
    showToast(data.notice.message, { type: 'info' });
  }
}

function handleAccountUpdated(data) {
  if (!data || typeof data !== 'object') {
    return;
  }
  const state = store.getState();
  const accounts = applyAccountEvent(state.accounts, data);
  store.patch({
    accounts,
    accountsLoaded: true,
    ui: {
      ...state.ui,
      lastAccountEvent: {
        action: data.action,
        accountId: data.accountId,
        occurredAt: data.occurredAt || new Date().toISOString(),
      },
    },
  });
  scheduleSummaryRefresh();
}

function handleRefreshProgress(round) {
  if (!round || !round.roundId) {
    return;
  }
  const state = store.getState();
  store.patch({ refresh: applyRefreshProgress(state.refresh, round) });
}

function handleRefreshResult(result) {
  if (!result || !result.roundId) {
    return;
  }
  const state = store.getState();
  store.patch({ refresh: applyRefreshResult(state.refresh, result) });
  if (result.triggerSource === 'manual_global') {
    openRefreshResultModal(result);
  } else if (result.triggerSource === 'manual_single') {
    if (Number(result.failed) > 0) {
      const first = Array.isArray(result.failures) ? result.failures[0] : null;
      showToast(first && first.message ? `刷新失败：${first.message}` : '账号刷新失败', { type: 'error' });
    } else if (Number(result.skipped) > 0) {
      const first = Array.isArray(result.skips) ? result.skips[0] : null;
      showToast(
        first && first.reason === 'too_soon'
          ? '距离上次查询不足 30 秒，已跳过刷新'
          : '已跳过刷新',
        { type: 'info' },
      );
    } else {
      showToast('账号刷新完成', { type: 'success' });
    }
  }
  scheduleSummaryRefresh();
}

function handleFloatingUpdated(data) {
  if (data && data.floating) {
    store.patch({ floating: data.floating });
  }
}

function handleNavigateFromMain(payload) {
  if (!payload || typeof payload !== 'object' || !payload.page) {
    return;
  }
  const notice = payload.notice && typeof payload.notice.message === 'string'
    ? payload.notice.message
    : '';
  if (payload.page === 'detail' && payload.accountId) {
    const state = store.getState();
    if (state.accountsLoaded && !state.accounts.some((account) => account.id === payload.accountId)) {
      showToast(notice || '账号不存在', { type: 'warning' });
      router.navigate({ name: 'dashboard' });
      return;
    }
    if (notice) {
      showToast(notice, { type: 'info' });
    }
    router.navigate({ name: 'detail', accountId: payload.accountId });
    return;
  }
  if (payload.page === 'accounts') {
    router.navigate({ name: 'accounts' });
    return;
  }
  if (payload.page === 'settings') {
    router.navigate({ name: 'settings', section: 'general' });
    return;
  }
  if (notice) {
    showToast(notice, { type: 'info' });
  }
  router.navigate({ name: 'dashboard' });
}

function bindEvents() {
  if (eventsBound) {
    return;
  }
  eventsBound = true;
  desktop.events.on('settings_updated', handleSettingsUpdated);
  desktop.events.on('account_updated', handleAccountUpdated);
  desktop.events.on('refresh_progress', handleRefreshProgress);
  desktop.events.on('refresh_result', handleRefreshResult);
  desktop.events.on('floating_updated', handleFloatingUpdated);
  desktop.events.onResync(() => {
    void resyncAll().catch(() => {});
  });
  desktop.events.onNavigate(handleNavigateFromMain);
}

async function bootstrap() {
  showLoadingView();
  try {
    const results = await Promise.allSettled([
      api.getSettings(),
      api.getAccounts(),
      api.getSummary(),
      api.getFloating(),
      api.getRefreshStatus(),
      api.getRefreshLast(),
      api.getSystemInfo(),
      api.getPlatforms(),
    ]);
    const [
      settingsRes,
      accountsRes,
      summaryRes,
      floatingRes,
      statusRes,
      lastRes,
      infoRes,
      platformsRes,
    ] = results;
    if (settingsRes.status === 'rejected') {
      throw settingsRes.reason;
    }
    if (accountsRes.status === 'rejected') {
      throw accountsRes.reason;
    }
    store.patch({
      settings: settingsRes.value,
      platforms: platformsRes.status === 'fulfilled' ? extractAccounts(platformsRes.value) : [],
      platformsLoaded: platformsRes.status === 'fulfilled',
      accounts: sortAccounts(extractAccounts(accountsRes.value)),
      accountsLoaded: true,
      summary: summaryRes.status === 'fulfilled' ? summaryRes.value : null,
      summaryLoaded: summaryRes.status === 'fulfilled',
      floating: floatingRes.status === 'fulfilled' ? floatingRes.value : null,
      systemInfo: infoRes.status === 'fulfilled' ? infoRes.value : null,
      initialized: true,
      bootstrapError: null,
    });
    const statusRounds = statusRes.status === 'fulfilled'
      ? normalizeRefreshStatus(statusRes.value)
      : {};
    const lastResult = lastRes.status === 'fulfilled' && lastRes.value && lastRes.value.result
      ? lastRes.value.result
      : null;
    store.patch({
      refresh: {
        rounds: statusRounds,
        lastResult,
        lastCompletedRoundId: null,
      },
    });
    const settings = store.getState().settings;
    if (settings && settings.theme !== lastTheme) {
      lastTheme = settings.theme;
      applyTheme(lastTheme);
    }
    bindEvents();
    const setInitialization = store.getState();
    if (!setInitialization.initialized) {
      return;
    }
    if (!router) {
      router = createRouter({
        onChange: (route) => {
          handleRouteChange(route);
        },
      });
      router.start();
    }
    initialized = true;
    const initialRoute = router.getRoute();
    store.patch({ ui: { ...store.getState().ui, route: initialRoute } });
    currentRoute = initialRoute;
    renderRoute(initialRoute, { force: true });
    if (summaryRes.status === 'rejected') {
      scheduleSummaryRefresh();
    }
  } catch (error) {
    initialized = false;
    store.patch({ bootstrapError: errorMessage(error, '应用初始化失败，请稍后重试') });
    setViewError(
      '无法启动 TokenQuota',
      errorMessage(error, '无法连接本地服务，请稍后重试'),
      () => {
        void bootstrap();
      },
    );
  }
}

function setupTitlebar() {
  if (titlebar) {
    delegate(titlebar, 'click', '[data-route]', (_event, target) => {
      const route = target.dataset.route;
      if (route === 'settings') {
        navigate({ name: 'settings', section: 'general' });
      } else if (route === 'accounts') {
        navigate({ name: 'accounts' });
      } else {
        navigate({ name: 'dashboard' });
      }
    });
  }
  const appRoot = document.getElementById('app');
  if (appRoot) {
    delegate(appRoot, 'click', '[data-window-action]', (_event, target) => {
      const action = target.dataset.windowAction;
      if (action === 'minimize') {
        void desktop.window.minimize();
      } else if (action === 'maximize') {
        void desktop.window.toggleMaximize();
      } else if (action === 'close') {
        void desktop.window.close();
      }
    });
  }
  desktop.window.onMaximizeChange((isMaximized) => updateMaximizeButton(isMaximized));
  desktop.window.isMaximized().then((value) => updateMaximizeButton(value)).catch(() => {});
  desktop.app.onQuitRequest(() => {
    if (quitConfirmOpen) {
      return;
    }
    quitConfirmOpen = true;
    void confirmDialog({
      title: '退出 TokenQuota',
      message: '确定要退出 TokenQuota 吗？',
      detail: '退出后将停止余额刷新与提醒。',
      confirmText: '退出',
      cancelText: '取消',
    }).then(async (confirmed) => {
      quitConfirmOpen = false;
      if (confirmed) {
        await desktop.app.confirmQuit();
      } else {
        await desktop.app.cancelQuit();
      }
    });
  });
  desktop.theme.onSystemChange((payload) => {
    const settings = store.getState().settings;
    if (settings && settings.theme === 'system' && payload
      && typeof payload.shouldUseDarkColors === 'boolean') {
      applyResolvedTheme(payload.shouldUseDarkColors);
    }
  });
  systemTheme.addEventListener('change', () => {
    const settings = store.getState().settings;
    if (settings && settings.theme === 'system') {
      applyTheme('system');
    }
  });
}

function setupGlobalErrorHandlers() {
  const report = (message) => {
    desktop.app.reportError(message);
    const now = Date.now();
    if (now - lastErrorToastAt > 3000) {
      lastErrorToastAt = now;
      showToast('界面发生异常，请重试操作', { type: 'error' });
    }
  };
  window.addEventListener('error', (event) => {
    report(event.message || '界面发生错误');
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason && event.reason.message
      ? event.reason.message
      : '界面存在未处理的异步错误';
    report(reason);
  });
}

const app = {
  store,
  navigate,
  refreshAccounts: loadAccounts,
  refreshPlatforms: loadPlatforms,
  refreshSummary: loadSummary,
  refreshStatus: loadRefreshStatus,
  refreshSystemInfo: loadSystemInfo,
  refreshFloating: loadFloating,
  resyncAll,
};

store.subscribe((state, changed) => {
  if (changed.includes('settings') && state.settings) {
    const theme = state.settings.theme || 'system';
    if (theme !== lastTheme) {
      lastTheme = theme;
      applyTheme(theme);
    }
  }
  if (!initialized || !router) {
    return;
  }
  if (changed.includes('accounts') && state.accountsLoaded) {
    const route = router.getRoute();
    if (route.name === 'detail' && route.accountId
      && !state.accounts.some((account) => account.id === route.accountId)) {
      showToast('账号不存在', { type: 'warning' });
      router.navigate({ name: 'dashboard' });
      return;
    }
    const effective = resolveEffectiveRoute(route, state);
    if (currentViewName && effective.name !== currentViewName && currentRoute.name === route.name) {
      renderRoute(route);
    }
  }
});

setupTitlebar();
setupGlobalErrorHandlers();
applyTheme('system');
void bootstrap();
