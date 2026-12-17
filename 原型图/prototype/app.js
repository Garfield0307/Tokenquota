(() => {
  'use strict';

  const STORAGE_KEY = 'tokenquota-prototype-v1';
  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    shield: '<path d="M12 3 20 6v6c0 4.5-3.4 7.6-8 9-4.6-1.4-8-4.5-8-9V6l8-3Z"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.34 5.66"/><path d="M20 4v7h-7"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    chart: '<path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.14.38.5.65.91.65H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.35Z"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M1 14h6M9 8h6M17 16h6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>',
    'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
    layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M9 9h12"/>',
    power: '<path d="M12 2v10"/><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/>',
    check: '<path d="m20 6-11 11-5-5"/>',
    alert: '<path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l2 2M14 9l2 2"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
    'eye-off': '<path d="m3 3 18 18"/><path d="M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a17.8 17.8 0 0 1-3.2 3.6M6.6 6.6A17.7 17.7 0 0 0 2 12s3.5 6 10 6a10.7 10.7 0 0 0 4.1-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    more: '<circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/>',
    'arrow-up-right': '<path d="M7 17 17 7M8 7h9v9"/>',
    sparkles: '<path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3Z"/><path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z"/>'
  };

  function icon(name, size = 16) {
    const body = ICONS[name] || ICONS.info;
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  function fillIcons(root = document) {
    $$('[data-icon]', root).forEach((el) => {
      if (el.dataset.iconFilled) return;
      el.innerHTML = icon(el.dataset.icon, 16);
      el.dataset.iconFilled = '1';
    });
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  const isoAgo = (ms) => new Date(Date.now() - ms).toISOString();
  const isIso = (value) => value && !Number.isNaN(new Date(value).getTime());

  function relativeTime(value) {
    if (!isIso(value)) return '从未成功';
    const diff = Date.now() - new Date(value).getTime();
    if (diff < MINUTE) return '刚刚';
    if (diff < HOUR) return `${Math.max(1, Math.floor(diff / MINUTE))} 分钟前`;
    if (diff < DAY) return `${Math.floor(diff / HOUR)} 小时前`;
    if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} 天前`;
    return formatDateShort(value);
  }

  function formatDateTime(value) {
    if (!isIso(value)) return '—';
    const d = new Date(value);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatDateShort(value) {
    if (!isIso(value)) return '—';
    const d = new Date(value);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function currencySymbol(currency) {
    if (currency === 'CNY') return '¥';
    if (currency === 'USD') return '$';
    return currency;
  }

  function fmtNumber(cents) {
    return (Number(cents || 0) / 100).toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function fmtMoney(cents, currency, withSymbol = true) {
    return withSymbol ? `${currencySymbol(currency)} ${fmtNumber(cents)}` : fmtNumber(cents);
  }

  function floatingAmountClass(text) {
    const length = String(text).length;
    if (length >= 17) return 'is-micro';
    if (length >= 15) return 'is-tiny';
    if (length >= 13) return 'is-xxlong';
    if (length >= 11) return 'is-xlong';
    if (length >= 9) return 'is-long';
    return '';
  }

  function axisMoney(cents, currency) {
    const value = Number(cents || 0) / 100;
    const symbol = currencySymbol(currency);
    if (value >= 10000) return `${symbol}${(value / 10000).toFixed(1)}万`;
    if (value >= 1000) return `${symbol}${(value / 1000).toFixed(1)}k`;
    if (value >= 100) return `${symbol}${value.toFixed(0)}`;
    return `${symbol}${value.toFixed(1)}`;
  }

  function maskKey(key) {
    const trimmed = String(key || '').trim();
    if (trimmed.length < 8) return '****';
    return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
  }

  function hashString(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function makeRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function makeDefaultSettings() {
    return {
      refreshInterval: 30,
      autoStart: false,
      startMinimized: true,
      closeToTray: true,
      notifMaster: true,
      notifLowBalance: true,
      notifUnavailable: true,
      notifFailure: true,
      notifCredential: true,
      cnyThreshold: 10,
      usdThreshold: 0,
      detailedLog: false,
      floatingVisible: false,
      floatingAccount: 'auto',
      theme: 'system'
    };
  }

  function defaultAccounts() {
    return [
      {
        id: 'a1', name: '工作主号', platform: 'DeepSeek', keyMasked: 'sk-****3f2a',
        enabled: true, credential: 'normal', status: 'normal', isAvailable: true,
        balances: [{ currency: 'CNY', total: 11000, granted: 1000, toppedUp: 10000 }],
        lastSuccessAt: isoAgo(2 * MINUTE), lastAttemptAt: isoAgo(2 * MINUTE), createdAt: isoAgo(10 * MINUTE)
      },
      {
        id: 'a2', name: '个人备用', platform: 'DeepSeek', keyMasked: 'sk-****8c41',
        enabled: true, credential: 'normal', status: 'normal', isAvailable: true,
        balances: [
          { currency: 'CNY', total: 5832, granted: 832, toppedUp: 5000 },
          { currency: 'USD', total: 500, granted: 0, toppedUp: 500 }
        ],
        lastSuccessAt: isoAgo(12 * MINUTE), lastAttemptAt: isoAgo(20 * 1000), createdAt: isoAgo(DAY)
      },
      {
        id: 'a3', name: '测试账号', platform: 'DeepSeek', keyMasked: 'sk-****7b10',
        enabled: true, credential: 'normal', status: 'update_failed', isAvailable: true,
        balances: [{ currency: 'CNY', total: 800, granted: 800, toppedUp: 0 }],
        lastSuccessAt: isoAgo(2 * HOUR), lastAttemptAt: isoAgo(5 * MINUTE), createdAt: isoAgo(2 * DAY),
        errorType: 'NETWORK_ERROR', errorMessage: '网络连接失败，请检查网络或代理设置'
      },
      {
        id: 'a4', name: '新注册账号', platform: 'DeepSeek', keyMasked: 'sk-****2d77',
        enabled: true, credential: 'normal', status: 'never_succeeded', isAvailable: false,
        balances: [], lastSuccessAt: null, lastAttemptAt: isoAgo(10 * MINUTE), createdAt: isoAgo(3 * DAY),
        errorType: 'AUTH_INVALID', errorMessage: 'API Key 无效或已失效，请检查后重新填写'
      },
      {
        id: 'a5', name: '小额账号', platform: 'DeepSeek', keyMasked: 'sk-****9a02',
        enabled: true, credential: 'normal', status: 'normal', isAvailable: false,
        balances: [{ currency: 'CNY', total: 50, granted: 0, toppedUp: 50 }],
        lastSuccessAt: isoAgo(8 * MINUTE), lastAttemptAt: isoAgo(8 * MINUTE), createdAt: isoAgo(4 * DAY)
      },
      {
        id: 'a6', name: '旧账号', platform: 'DeepSeek', keyMasked: 'sk-****4e18',
        enabled: false, credential: 'normal', status: 'normal', isAvailable: true,
        balances: [{ currency: 'CNY', total: 3000, granted: 0, toppedUp: 3000 }],
        lastSuccessAt: isoAgo(5 * HOUR), lastAttemptAt: isoAgo(5 * HOUR), createdAt: isoAgo(5 * DAY)
      },
      {
        id: 'a7', name: '换机账号', platform: 'DeepSeek', keyMasked: 'sk-****6c90',
        enabled: true, credential: 'decrypt_failed', status: 'normal', isAvailable: false,
        balances: [], lastSuccessAt: null, lastAttemptAt: null, createdAt: isoAgo(6 * DAY)
      },
      {
        id: 'a8', name: '长期账号', platform: 'DeepSeek', keyMasked: 'sk-****1f55',
        enabled: true, credential: 'normal', status: 'normal', isAvailable: true,
        balances: [{ currency: 'CNY', total: 4200, granted: 200, toppedUp: 4000 }],
        lastSuccessAt: isoAgo(200 * MINUTE), lastAttemptAt: isoAgo(200 * MINUTE), createdAt: isoAgo(7 * DAY)
      }
    ];
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && Array.isArray(parsed.accounts)) {
          parsed.settings = { ...makeDefaultSettings(), ...(parsed.settings || {}) };
          parsed.globalRefreshing = false;
          parsed.minimized = false;
          if (!parsed.detailRange) parsed.detailRange = 7;
          if (!parsed.detailCurrency) parsed.detailCurrency = 'CNY';
          return parsed;
        }
      }
    } catch (error) {
      // fall through to defaults
    }
    return {
      version: 1,
      view: 'dashboard',
      accounts: defaultAccounts(),
      settings: { ...makeDefaultSettings(), floatingVisible: true },
      selectedAccountId: 'a1',
      detailCurrency: 'CNY',
      detailRange: 7,
      floatingPos: null,
      firstCloseHintShown: false,
      lastGlobalRefresh: null,
      globalRefreshing: false,
      minimized: false
    };
  }

  const state = loadState();
  let chartMeta = null;
  let trayClickTimer = null;
  let floatDrag = null;
  let suppressFloatDoubleClick = false;
  const systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function save() {
    try {
      const snapshot = {
        ...state,
        globalRefreshing: false,
        minimized: false
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch (error) {
      // prototype: ignore storage failures
    }
  }

  function accountsSorted() {
    return [...state.accounts].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  function accountById(id) {
    return state.accounts.find((account) => account.id === id);
  }

  function accountStatus(account) {
    if (!account) return 'normal';
    if (account.refreshing) return 'refresh';
    if (!account.enabled) return 'disabled';
    if (account.credential === 'decrypt_failed') return 'credential_error';
    if (account.status === 'never_succeeded') return 'never_succeeded';
    if (account.status === 'update_failed') return 'update_failed';
    if (account.isAvailable === false) return 'balance_low';
    return 'normal';
  }

  const STATUS_META = {
    normal: { label: '正常', cls: 'is-normal' },
    refresh: { label: '刷新中', cls: 'is-refresh' },
    update_failed: { label: '更新失败', cls: 'is-failed' },
    never_succeeded: { label: '查询失败', cls: 'is-failed' },
    balance_low: { label: '余额不足', cls: 'is-warning' },
    disabled: { label: '已禁用', cls: 'is-muted' },
    credential_error: { label: '凭证异常', cls: 'is-credential' }
  };

  function statusTag(status) {
    const meta = STATUS_META[status] || STATUS_META.normal;
    const marker = status === 'refresh'
      ? '<span class="tag-spinner"></span>'
      : '<span class="tag-dot"></span>';
    return `<span class="status-tag ${meta.cls}">${marker}${meta.label}</span>`;
  }

  function isStale(account) {
    if (!account || !isIso(account.lastSuccessAt)) return false;
    return Date.now() - new Date(account.lastSuccessAt).getTime() > state.settings.refreshInterval * 2 * MINUTE;
  }

  function within30Seconds(account) {
    if (!isIso(account.lastAttemptAt)) return false;
    return Date.now() - new Date(account.lastAttemptAt).getTime() < 30 * 1000;
  }

  function summaryAccounts() {
    return state.accounts.filter((account) =>
      account.enabled && account.credential === 'normal' && account.balances.length > 0
    );
  }

  function availableAccounts() {
    return state.accounts.filter((account) => account.enabled && account.credential === 'normal');
  }

  function summaryTotals() {
    const map = new Map();
    summaryAccounts().forEach((account) => {
      account.balances.forEach((balance) => {
        if (!map.has(balance.currency)) {
          map.set(balance.currency, { currency: balance.currency, total: 0, accounts: 0 });
        }
        const entry = map.get(balance.currency);
        entry.total += balance.total;
        entry.accounts += 1;
      });
    });
    const order = { CNY: 0, USD: 1 };
    return [...map.values()].sort((a, b) => {
      const ao = order[a.currency] ?? 2;
      const bo = order[b.currency] ?? 2;
      if (ao !== bo) return ao - bo;
      return a.currency.localeCompare(b.currency);
    });
  }

  function getDisplayAccount() {
    const available = availableAccounts();
    const selected = state.settings.floatingAccount;
    if (selected && selected !== 'auto') {
      const found = available.find((account) => account.id === selected);
      if (found) return found;
    }
    const withData = available
      .filter((account) => account.balances.length > 0)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    if (withData.length) return withData[0];
    return available.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0] || null;
  }

  function totalAbnormal() {
    return state.accounts.filter((account) => {
      const status = accountStatus(account);
      return status === 'update_failed' || status === 'never_succeeded' || status === 'credential_error';
    }).length;
  }

  function lastSummaryUpdate() {
    const dates = summaryAccounts()
      .map((account) => account.lastSuccessAt)
      .filter(isIso)
      .map((value) => new Date(value).getTime());
    if (!dates.length) return null;
    return new Date(Math.max(...dates)).toISOString();
  }

  /* ---------- theme ---------- */

  function resolvedTheme() {
    if (state.settings.theme === 'system') {
      return systemThemeQuery.matches ? 'dark' : 'light';
    }
    return state.settings.theme;
  }

  function applyTheme() {
    const theme = resolvedTheme();
    document.documentElement.dataset.theme = theme;
    const toggle = $('#themeToggleBtn');
    if (toggle) {
      const setting = state.settings.theme;
      toggle.innerHTML = icon(setting === 'system' ? 'monitor' : setting === 'dark' ? 'moon' : 'sun', 17);
      toggle.title = setting === 'system' ? '主题：跟随系统' : setting === 'dark' ? '主题：深色' : '主题：浅色';
    }
    $$('#themeChoice [data-theme-choice]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.themeChoice === state.settings.theme);
    });
  }

  function setTheme(theme) {
    state.settings.theme = theme;
    save();
    applyTheme();
    renderSettings();
  }

  function cycleTheme() {
    const order = ['system', 'dark', 'light'];
    const index = order.indexOf(state.settings.theme);
    setTheme(order[(index + 1) % order.length]);
  }

  /* ---------- rendering ---------- */

  function render() {
    const app = $('#appWindow');
    app.classList.toggle('is-onboarding', state.view === 'onboarding');
    app.classList.toggle('is-minimized', Boolean(state.minimized));
    renderNav();
    renderViews();
    renderFloating();
    renderTray();
    renderStatusbar();
    fillIcons(document);
    applyTheme();
  }

  function renderNav() {
    const activeView = state.view === 'detail' ? 'dashboard' : state.view;
    $$('#mainNav .nav-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.view === activeView);
    });
  }

  function renderViews() {
    $$('[data-view-panel]').forEach((section) => {
      section.classList.toggle('is-active', section.dataset.viewPanel === state.view);
    });
    // Keep hidden views in sync so state changes never leave stale cards behind.
    renderDashboard();
    renderAccounts();
    if (state.view === 'detail') renderDetail();
    if (state.view === 'settings') renderSettings();
  }

  function renderDashboard() {
    const totals = summaryTotals();
    const summaryEl = $('#summaryCurrencies');
    if (!totals.length) {
      summaryEl.innerHTML = '<div class="empty-balance">暂无可用余额数据</div>';
    } else {
      summaryEl.innerHTML = totals.map((entry) => `
        <div class="summary-currency">
          <div class="summary-currency-label"><span class="currency-dot"></span>${entry.currency} 合计</div>
          <div class="summary-currency-value">${fmtMoney(entry.total, entry.currency)}</div>
          <div class="summary-currency-meta">${entry.accounts} 个账号 · 按币种合计</div>
        </div>
      `).join('');
    }

    const enabledCount = state.accounts.filter((account) => account.enabled).length;
    const abnormal = totalAbnormal();
    const lastUpdate = lastSummaryUpdate();
    $('#summaryStats').innerHTML = `
      <div><div class="summary-stat-label">账号总数</div><div class="summary-stat-value">${state.accounts.length}</div></div>
      <div><div class="summary-stat-label">已启用</div><div class="summary-stat-value">${enabledCount}</div></div>
      <div><div class="summary-stat-label">异常</div><div class="summary-stat-value ${abnormal ? 'is-danger' : ''}">${abnormal}</div></div>
      <div><div class="summary-stat-label">最后更新</div><div class="summary-stat-value">${lastUpdate ? relativeTime(lastUpdate) : '—'}</div></div>
    `;
    $('#summaryUpdated').textContent = lastUpdate
      ? `最后更新 ${relativeTime(lastUpdate)} · 基于各账号最近一次成功查询`
      : '暂无成功查询记录';
    $('#summaryLiveText').textContent = state.globalRefreshing ? '正在刷新' : '数据已同步';

    const refreshBtn = $('#globalRefreshBtn');
    refreshBtn.disabled = state.globalRefreshing;
    refreshBtn.classList.toggle('is-loading', state.globalRefreshing);
    refreshBtn.querySelector('.btn-label').textContent = state.globalRefreshing
      ? `刷新中 ${state.globalProgress?.done || 0}/${state.globalProgress?.total || 0}`
      : '刷新全部';

    const progress = $('#summaryProgress');
    progress.hidden = !state.globalRefreshing;
    if (state.globalRefreshing) updateGlobalProgressUI();

    const grid = $('#accountGrid');
    if (!state.accounts.length) {
      grid.innerHTML = '<div class="table-empty" style="grid-column:1/-1">暂无账号，添加第一个账号开始使用。</div>';
    } else {
      grid.innerHTML = accountsSorted().map(renderAccountCard).join('');
    }

    $('#sectionLegend').innerHTML = `
      <span class="legend-item"><span class="legend-dot" style="background:var(--success);box-shadow:0 0 6px var(--success)"></span>正常</span>
      <span class="legend-item"><span class="legend-dot" style="background:var(--warning);box-shadow:0 0 6px var(--warning)"></span>需关注</span>
      <span class="legend-item"><span class="legend-dot" style="background:var(--danger);box-shadow:0 0 6px var(--danger)"></span>异常</span>
    `;
  }

  function renderAccountCard(account) {
    const status = accountStatus(account);
    const stale = isStale(account) && status !== 'update_failed' && status !== 'disabled';
    const timeText = status === 'refresh'
      ? '正在刷新…'
      : status === 'credential_error'
        ? '凭证异常'
        : status === 'never_succeeded'
          ? '从未成功'
          : account.enabled
            ? relativeTime(account.lastSuccessAt)
            : `已禁用 · ${relativeTime(account.lastSuccessAt)}`;

    let body = '';
    if (status === 'refresh') {
      body = `
        <div class="skeleton-row"></div>
        <div class="skeleton-row short"></div>
        <div class="skeleton-row tiny"></div>
      `;
    } else if (status === 'credential_error') {
      body = `
        <div class="credential-block">
          <div class="credential-icon">${icon('alert', 19)}</div>
          <p>凭证无法解密，请重新录入 API Key。</p>
          <button class="btn btn-danger btn-sm" data-action="credential-reenter">重新录入</button>
        </div>
      `;
    } else {
      if (account.balances.length) {
        body += account.balances.map((balance) => `
          <div class="balance-row">
            <div class="balance-main">
              <span class="balance-currency">${escapeHtml(balance.currency)}</span>
              <span class="balance-total ${status === 'balance_low' ? 'is-warning' : ''}">${fmtNumber(balance.total)}</span>
            </div>
            <span class="balance-detail">充值 <b>${fmtNumber(balance.toppedUp)}</b> · 赠送 <b>${fmtNumber(balance.granted)}</b></span>
          </div>
        `).join('');
      } else {
        body += '<div class="empty-balance">暂无余额数据</div>';
      }

      if (status === 'never_succeeded') {
        body += `
          <div class="error-block">
            <strong>查询失败</strong>
            ${escapeHtml(account.errorMessage || 'API Key 无效或已失效，请检查后重新填写')}
          </div>
        `;
      } else if (status === 'update_failed') {
        body += `
          <div class="error-block">
            <strong>更新失败</strong>
            ${escapeHtml(account.errorMessage || '平台接口返回异常，请稍后重试')}
          </div>
        `;
      } else if (status === 'balance_low') {
        body += '<div class="warning-strip">余额不足，暂不可调用</div>';
      } else if (stale) {
        body += `<span class="stale-pill">${icon('clock', 10)}数据可能过期</span>`;
      }
    }

    const disabledRefresh = status === 'refresh' || status === 'disabled';
    const refreshAction = status === 'credential_error'
      ? ''
      : `<button class="card-refresh" data-action="refresh-card" title="刷新该账号" aria-label="刷新该账号" ${disabledRefresh ? 'disabled' : ''}>${icon('refresh', 13)}</button>`;

    return `
      <article class="account-card" data-status="${status}" data-account-id="${account.id}">
        <div class="card-head">
          <div class="card-identity">
            <div class="card-name" title="${escapeHtml(account.name)}">${escapeHtml(account.name)}</div>
            <div class="card-platform"><span class="platform-dot"></span>${escapeHtml(account.platform)}</div>
          </div>
          ${statusTag(status)}
        </div>
        <div class="card-body">${body}</div>
        <div class="card-foot">
          <div class="card-time">${icon('clock', 11)}${escapeHtml(timeText)}</div>
          <div class="card-actions">${refreshAction}</div>
        </div>
      </article>
    `;
  }

  function renderAccounts() {
    const tbody = $('#accountsTbody');
    const empty = $('#accountsEmpty');
    const sorted = accountsSorted();
    empty.hidden = sorted.length > 0;
    tbody.innerHTML = sorted.map((account) => {
      const status = accountStatus(account);
      const toggleLabel = account.enabled ? '禁用' : '启用';
      return `
        <tr data-account-id="${account.id}">
          <td class="cell-name">${escapeHtml(account.name)}</td>
          <td class="cell-platform">${escapeHtml(account.platform)}</td>
          <td><code>${escapeHtml(account.keyMasked)}</code></td>
          <td>${statusTag(status)}</td>
          <td>${formatDateShort(account.createdAt)}</td>
          <td>
            <div class="row-actions">
              <button class="table-action" data-action="edit-name">编辑</button>
              <button class="table-action" data-action="update-key">${status === 'credential_error' ? '重新录入' : '更新 Key'}</button>
              <button class="table-action" data-action="toggle">${toggleLabel}</button>
              <button class="table-action is-danger" data-action="delete">删除</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    $('#quotaNote').textContent = `最多可添加 20 个账号 · 当前 ${state.accounts.length}/20`;
  }

  function renderDetail() {
    let account = accountById(state.selectedAccountId);
    if (!account) {
      account = accountsSorted()[0] || null;
      state.selectedAccountId = account?.id || null;
    }
    if (!account) {
      state.view = 'onboarding';
      render();
      return;
    }

    const status = accountStatus(account);
    const currencies = account.balances.map((balance) => balance.currency);
    if (!currencies.includes(state.detailCurrency)) {
      state.detailCurrency = currencies[0] || null;
    }

    $('#detailHead').innerHTML = `
      <div class="detail-identity">
        <div>
          <h2 class="detail-name">${escapeHtml(account.name)}</h2>
          <div class="detail-meta">
            <span>${escapeHtml(account.platform)}</span>
            <span>·</span>
            <code>${escapeHtml(account.keyMasked)}</code>
            <span>·</span>
            ${statusTag(status)}
          </div>
        </div>
      </div>
      <div class="detail-updated">最后更新<strong>${account.enabled ? relativeTime(account.lastSuccessAt) : '已禁用'}</strong></div>
    `;

    const balanceHtml = account.balances.length
      ? account.balances.map((balance) => `
          <div class="balance-card">
            <div class="balance-card-head">
              <span class="currency-chip">${escapeHtml(balance.currency)}</span>
              <span class="availability ${account.isAvailable === false ? 'is-unavailable' : 'is-available'}">
                ${account.isAvailable === false ? '余额不足' : '可用'}
              </span>
            </div>
            <div class="balance-card-total">${fmtMoney(balance.total, balance.currency)}</div>
            <div class="balance-card-meta">
              <span>充值 <b>${fmtNumber(balance.toppedUp)}</b></span>
              <span>赠送 <b>${fmtNumber(balance.granted)}</b></span>
            </div>
          </div>
        `).join('')
      : '<div class="empty-balance">暂无余额数据</div>';

    let statusNote = '';
    if (status === 'credential_error') {
      statusNote = `<div class="error-block"><strong>凭证异常</strong>凭证无法解密，请重新录入 API Key。<div style="margin-top:7px"><button class="btn btn-danger btn-sm" data-action="credential-reenter">重新录入</button></div></div>`;
    } else if (status === 'never_succeeded') {
      statusNote = `<div class="error-block"><strong>查询失败</strong>${escapeHtml(account.errorMessage || 'API Key 无效或已失效，请检查后重新填写')}</div>`;
    } else if (status === 'update_failed') {
      statusNote = `<div class="error-block"><strong>更新失败</strong>${escapeHtml(account.errorMessage || '平台接口返回异常，请稍后重试')}</div>`;
    } else if (status === 'disabled') {
      statusNote = '<div class="warning-strip">账号已禁用，不参与刷新与提醒。</div>';
    } else if (status === 'balance_low') {
      statusNote = '<div class="warning-strip">余额不足，暂不可调用</div>';
    } else if (isStale(account)) {
      statusNote = `<span class="stale-pill">${icon('clock', 10)}数据可能过期</span>`;
    }

    $('#detailBalance').innerHTML = `
      <div class="panel-kicker">当前余额</div>
      <h3 class="panel-title">余额明细</h3>
      <div class="balance-grid">${balanceHtml}</div>
      ${statusNote}
    `;

    $('#currencyTabs').innerHTML = currencies.length
      ? currencies.map((currency) => `
          <button data-currency="${currency}" class="${state.detailCurrency === currency ? 'is-active' : ''}">${currency}</button>
        `).join('')
      : '<button disabled>暂无币种</button>';

    $$('#rangeTabs button').forEach((button) => {
      button.classList.toggle('is-active', Number(button.dataset.range) === Number(state.detailRange));
    });

    const refreshButton = $('#detailRefreshBtn');
    refreshButton.disabled = !account.enabled || account.credential === 'decrypt_failed' || status === 'refresh';
    renderChart(account);
  }

  function updateGlobalProgressUI() {
    const progress = state.globalProgress;
    if (!progress) return;
    const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    const fill = $('#summaryProgressFill');
    const text = $('#summaryProgressText');
    if (fill) fill.style.width = `${percent}%`;
    if (text) text.textContent = `刷新中 ${progress.done}/${progress.total} · 成功 ${progress.success} · 失败 ${progress.fail} · 跳过 ${progress.skip}`;
  }

  /* ---------- chart ---------- */

  function generateSeries(account, currency, range) {
    const balance = account.balances.find((item) => item.currency === currency);
    if (!balance) return [];
    const count = range === 7 ? 169 : range === 30 ? 721 : 91;
    const span = range * DAY;
    const step = span / (count - 1);
    const random = makeRandom(hashString(`${account.id}:${currency}:${range}`));
    let value = Math.max(1, balance.total * (0.64 + random() * 0.28));
    const points = [];
    for (let i = 0; i < count; i += 1) {
      const t = Date.now() - span + i * step;
      const drift = (balance.total - value) * 0.012;
      value = Math.max(1, value + drift + (random() - 0.5) * Math.max(20, balance.total * 0.03));
      points.push({ t, v: Math.round(value) });
    }
    const last = points[points.length - 1];
    const scale = balance.total / last.v;
    points.forEach((point) => { point.v = Math.max(1, Math.round(point.v * scale)); });

    if (account.id === 'a8' && range >= 30) {
      const start = Math.floor(points.length * 0.42);
      const end = Math.floor(points.length * 0.51);
      for (let i = start; i < end; i += 1) points[i].v = null;
    }

    const grantedRatio = balance.total ? balance.granted / balance.total : 0;
    points.forEach((point) => {
      if (point.v !== null) {
        point.granted = Math.max(0, Math.min(point.v, Math.round(point.v * grantedRatio)));
        point.toppedUp = Math.max(0, point.v - point.granted);
      }
    });
    return points;
  }

  function splitSegments(points, step) {
    const segments = [];
    let current = [];
    points.forEach((point, index) => {
      if (point.v === null) {
        if (current.length) segments.push(current);
        current = [];
        return;
      }
      if (current.length && point.t - current[current.length - 1].t > step * 2.2) {
        segments.push(current);
        current = [];
      }
      current.push(point);
    });
    if (current.length) segments.push(current);
    return segments.filter((segment) => segment.length > 1);
  }

  function renderChart(account) {
    const svg = $('#trendChart');
    const empty = $('#chartEmpty');
    const tooltip = $('#chartTooltip');
    tooltip.hidden = true;

    if (!account || !state.detailCurrency) {
      svg.innerHTML = '';
      empty.hidden = false;
      chartMeta = null;
      return;
    }

    const range = Number(state.detailRange);
    const points = generateSeries(account, state.detailCurrency, range);
    const valid = points.filter((point) => point.v !== null);
    if (!valid.length) {
      svg.innerHTML = '';
      empty.hidden = false;
      chartMeta = null;
      return;
    }
    empty.hidden = true;

    const W = 1000;
    const H = 300;
    const pad = { l: 58, r: 20, t: 18, b: 38 };
    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;
    const t0 = points[0].t;
    const t1 = points[points.length - 1].t;
    const values = valid.map((point) => point.v);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) {
      min = Math.max(0, min * 0.9);
      max = max * 1.1 || 1;
    }
    const rangePad = (max - min) * 0.14;
    min = Math.max(0, min - rangePad);
    max += rangePad;

    const x = (t) => pad.l + ((t - t0) / (t1 - t0 || 1)) * plotW;
    const y = (v) => pad.t + plotH - ((v - min) / (max - min || 1)) * plotH;
    const step = (t1 - t0) / (points.length - 1 || 1);
    const segments = splitSegments(points, step);
    const baseY = pad.t + plotH;

    let grid = '';
    for (let i = 0; i <= 4; i += 1) {
      const gy = pad.t + (plotH / 4) * i;
      const value = max - ((max - min) / 4) * i;
      grid += `<line class="chart-grid-line" x1="${pad.l}" y1="${gy}" x2="${W - pad.r}" y2="${gy}" vector-effect="non-scaling-stroke"/>`;
      grid += `<text class="chart-axis" x="${pad.l - 10}" y="${gy + 3}" text-anchor="end">${axisMoney(value, state.detailCurrency)}</text>`;
    }
    for (let i = 0; i <= 4; i += 1) {
      const gx = pad.l + (plotW / 4) * i;
      const t = t0 + ((t1 - t0) / 4) * i;
      const date = new Date(t);
      grid += `<line class="chart-grid-line" x1="${gx}" y1="${pad.t}" x2="${gx}" y2="${baseY}" vector-effect="non-scaling-stroke"/>`;
      grid += `<text class="chart-axis" x="${gx}" y="${H - 14}" text-anchor="middle">${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}</text>`;
    }

    let paths = '';
    segments.forEach((segment) => {
      const line = segment.map((point, index) => `${index ? 'L' : 'M'}${x(point.t).toFixed(2)},${y(point.v).toFixed(2)}`).join(' ');
      const area = `M${x(segment[0].t).toFixed(2)},${baseY} ${segment.map((point) => `L${x(point.t).toFixed(2)},${y(point.v).toFixed(2)}`).join(' ')} L${x(segment[segment.length - 1].t).toFixed(2)},${baseY} Z`;
      paths += `<path class="chart-area" d="${area}"/>`;
      paths += `<path class="chart-line" d="${line}" pathLength="1" vector-effect="non-scaling-stroke"/>`;
    });

    svg.innerHTML = `
      <defs>
        <linearGradient id="chartArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color:var(--primary);stop-opacity:0.26"/>
          <stop offset="100%" style="stop-color:var(--primary);stop-opacity:0"/>
        </linearGradient>
      </defs>
      ${grid}
      ${paths}
      <line class="chart-hover-line" id="chartHoverLine" x1="0" y1="${pad.t}" x2="0" y2="${baseY}" style="opacity:0" vector-effect="non-scaling-stroke"/>
      <circle class="chart-hover-dot" id="chartHoverDot" cx="0" cy="0" r="3.6" style="opacity:0"/>
    `;

    chartMeta = { points, W, H, pad, plotH, t0, t1, min, max, x, y, currency: state.detailCurrency, step };
    const wrap = $('#chartWrap');
    wrap.onmousemove = (event) => handleChartMove(event);
    wrap.onmouseleave = () => {
      tooltip.hidden = true;
      const line = $('#chartHoverLine');
      const dot = $('#chartHoverDot');
      if (line) line.style.opacity = '0';
      if (dot) dot.style.opacity = '0';
    };
  }

  function handleChartMove(event) {
    if (!chartMeta) return;
    const wrap = $('#chartWrap');
    const rect = wrap.getBoundingClientRect();
    const mx = ((event.clientX - rect.left) / rect.width) * chartMeta.W;
    const my = ((event.clientY - rect.top) / rect.height) * chartMeta.H;
    let nearest = null;
    let best = Infinity;
    chartMeta.points.forEach((point) => {
      if (point.v === null) return;
      const px = chartMeta.x(point.t);
      const distance = Math.abs(px - mx);
      if (distance < best) {
        best = distance;
        nearest = point;
      }
    });
    if (!nearest) return;

    const px = chartMeta.x(nearest.t);
    const py = chartMeta.y(nearest.v);
    const line = $('#chartHoverLine');
    const dot = $('#chartHoverDot');
    const tooltip = $('#chartTooltip');
    if (line) {
      line.setAttribute('x1', px);
      line.setAttribute('x2', px);
      line.style.opacity = '1';
    }
    if (dot) {
      dot.setAttribute('cx', px);
      dot.setAttribute('cy', py);
      dot.style.opacity = '1';
    }

    tooltip.innerHTML = `
      <div class="tooltip-time">${formatDateTime(new Date(nearest.t).toISOString())}</div>
      <div class="tooltip-row total"><span>总余额</span><b>${fmtMoney(nearest.v, chartMeta.currency)}</b></div>
      <div class="tooltip-row"><span>充值余额</span><b>${fmtMoney(nearest.toppedUp, chartMeta.currency)}</b></div>
      <div class="tooltip-row"><span>赠送余额</span><b>${fmtMoney(nearest.granted, chartMeta.currency)}</b></div>
    `;
    const left = Math.min(Math.max(90, (px / chartMeta.W) * rect.width), rect.width - 90);
    const top = Math.max(10, (py / chartMeta.H) * rect.height - 12);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
    tooltip.hidden = false;
  }

  /* ---------- floating / tray / status ---------- */

  function renderFloating() {
    const el = $('#floatingWindow');
    const visible = Boolean(state.settings.floatingVisible) && !state.minimizedExit;
    el.hidden = !visible;
    if (!visible) return;

    const account = getDisplayAccount();
    let html = '';
    if (!state.accounts.length) {
      html = '<div class="floating-empty">暂无账户</div>';
    } else if (!account) {
      html = '<div class="floating-empty">暂无可用账户</div>';
    } else if (!account.balances.length) {
      html = '<div class="floating-empty">--</div>';
    } else {
      html = account.balances.map((balance) => {
        const text = fmtNumber(balance.total);
        const sizeClass = floatingAmountClass(text);
        return `
          <div class="floating-row">
            <span class="currency">${currencySymbol(balance.currency)}</span>
            <span class="amount ${sizeClass}">${text}</span>
          </div>
        `;
      }).join('');
    }
    $('#floatingBalances').innerHTML = html;

    requestAnimationFrame(() => {
      const rect = el.getBoundingClientRect();
      if (state.floatingPos && Number.isFinite(state.floatingPos.x) && Number.isFinite(state.floatingPos.y)) {
        el.style.left = `${clamp(state.floatingPos.x, 8, window.innerWidth - rect.width - 8)}px`;
        el.style.top = `${clamp(state.floatingPos.y, 8, window.innerHeight - rect.height - 8)}px`;
      } else if (!el.style.left) {
        el.style.left = `${window.innerWidth - rect.width - 18}px`;
        el.style.top = `${window.innerHeight - rect.height - 64}px`;
      } else {
        el.style.left = `${clamp(parseFloat(el.style.left), 8, window.innerWidth - rect.width - 8)}px`;
        el.style.top = `${clamp(parseFloat(el.style.top), 8, window.innerHeight - rect.height - 8)}px`;
      }
    });
  }

  function renderTray() {
    const label = state.settings.floatingVisible ? '隐藏悬浮窗' : '显示悬浮窗';
    const el = $('#trayFloatingLabel');
    if (el) el.textContent = label;
  }

  function renderStatusbar() {
    $('#statusInterval').textContent = `刷新间隔 ${state.settings.refreshInterval} 分钟`;
    $('#statusText').textContent = state.globalRefreshing ? '正在刷新余额…' : '本地存储 · 数据已加密';
    updateClocks();
  }

  function updateClocks() {
    const text = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const tray = $('#trayClock');
    const status = $('#statusClock');
    if (tray) tray.textContent = text;
    if (status) status.textContent = text;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  /* ---------- settings ---------- */

  function renderSettings() {
    const s = state.settings;
    const interval = $('#refreshIntervalInput');
    if (interval) interval.value = s.refreshInterval;
    const cny = $('#cnyThresholdInput');
    if (cny) cny.value = s.cnyThreshold;
    const usd = $('#usdThresholdInput');
    if (usd) usd.value = s.usdThreshold;

    const switchMap = {
      autoStart: s.autoStart,
      startMinimized: s.startMinimized,
      closeToTray: s.closeToTray,
      notifMaster: s.notifMaster,
      notifLowBalance: s.notifLowBalance,
      notifUnavailable: s.notifUnavailable,
      notifFailure: s.notifFailure,
      notifCredential: s.notifCredential,
      floatingVisible: s.floatingVisible,
      detailedLog: s.detailedLog
    };
    Object.entries(switchMap).forEach(([key, value]) => {
      const el = $(`.switch[data-setting="${key}"]`);
      if (el) {
        el.setAttribute('aria-checked', value ? 'true' : 'false');
        el.classList.toggle('is-disabled', key === 'startMinimized' && !s.autoStart);
      }
    });

    const select = $('#floatingAccountSelect');
    if (select) {
      const available = availableAccounts();
      const options = [
        `<option value="auto">自动（优先有快照的可用账号）</option>`,
        ...available.map((account) => `<option value="${account.id}">${escapeHtml(account.name)} · ${escapeHtml(account.keyMasked)}</option>`)
      ];
      select.innerHTML = options.join('');
      select.value = s.floatingAccount === 'auto' || available.some((account) => account.id === s.floatingAccount)
        ? s.floatingAccount
        : 'auto';
      if (select.value !== s.floatingAccount) {
        s.floatingAccount = 'auto';
      }
    }

    $$('#themeChoice [data-theme-choice]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.themeChoice === s.theme);
    });
  }

  function toggleSetting(key) {
    const s = state.settings;
    s[key] = !s[key];
    if (key === 'floatingVisible') {
      renderFloating();
      renderTray();
    }
    if (key === 'detailedLog') {
      showToast(s.detailedLog ? '详细日志已开启，日志量会增加' : '详细日志已关闭', 'info');
    }
    if (key === 'autoStart' && !s.autoStart) {
      // start minimized stays stored but is inactive while auto-start is off
    }
    save();
    renderSettings();
  }

  /* ---------- actions ---------- */

  function showView(view) {
    if (view === 'dashboard' && !state.accounts.length) view = 'onboarding';
    if (view === 'detail') {
      if (!state.selectedAccountId || !accountById(state.selectedAccountId)) {
        const first = accountsSorted()[0];
        if (!first) {
          view = 'onboarding';
        } else {
          state.selectedAccountId = first.id;
        }
      }
    }
    state.view = view;
    state.minimized = false;
    $('#appWindow').classList.remove('is-minimized');
    save();
    render();
    const main = $('#appMain');
    if (main) main.scrollTop = 0;
  }

  function openDetail(id) {
    const account = accountById(id);
    if (!account) return;
    state.selectedAccountId = id;
    if (!account.balances.some((balance) => balance.currency === state.detailCurrency)) {
      state.detailCurrency = account.balances[0]?.currency || 'CNY';
    }
    showView('detail');
  }

  function setRefreshing(account, value) {
    account.refreshing = value;
  }

  async function refreshAccount(id) {
    const account = accountById(id);
    if (!account) return;
    if (!account.enabled) {
      showToast('账号已禁用，请先启用', 'warning');
      return;
    }
    if (account.credential === 'decrypt_failed') {
      openCredentialModal(account);
      return;
    }
    if (account.refreshing) {
      showToast('正在刷新中', 'info');
      return;
    }
    if (within30Seconds(account)) {
      showToast('距离上次查询不足 30 秒，请稍后再试', 'warning');
      return;
    }

    setRefreshing(account, true);
    render();
    await sleep(1100);
    setRefreshing(account, false);
    account.lastAttemptAt = new Date().toISOString();

    if (account.status === 'never_succeeded' || account.errorType === 'AUTH_INVALID') {
      account.errorType = 'AUTH_INVALID';
      account.errorMessage = 'API Key 无效或已失效，请检查后重新填写';
      showToast('API Key 无效或已失效', 'danger');
    } else if (account.isAvailable === false) {
      account.lastSuccessAt = new Date().toISOString();
      account.status = 'normal';
      account.errorType = null;
      account.errorMessage = null;
      showToast('账户余额不足，暂不可调用', 'warning');
    } else {
      account.status = 'normal';
      account.errorType = null;
      account.errorMessage = null;
      account.isAvailable = true;
      account.lastSuccessAt = new Date().toISOString();
      showToast('刷新成功', 'success');
    }
    save();
    render();
  }

  async function globalRefresh() {
    if (state.globalRefreshing) return;
    const candidates = state.accounts.filter((account) => account.enabled && account.credential === 'normal');
    if (!candidates.length) {
      showToast('暂无可用账号可刷新', 'warning');
      return;
    }

    state.globalRefreshing = true;
    state.globalProgress = { total: candidates.length, done: 0, success: 0, fail: 0, skip: 0 };
    const results = [];
    render();

    for (const account of candidates) {
      if (within30Seconds(account)) {
        state.globalProgress.skip += 1;
        state.globalProgress.done += 1;
        results.push({ name: account.name, status: 'skip', reason: '距离上次查询不足 30 秒' });
        renderDashboard();
        updateGlobalProgressUI();
        continue;
      }

      setRefreshing(account, true);
      renderDashboard();
      await sleep(420 + Math.random() * 320);
      setRefreshing(account, false);
      account.lastAttemptAt = new Date().toISOString();

      if (account.status === 'never_succeeded' || account.errorType === 'AUTH_INVALID') {
        state.globalProgress.fail += 1;
        results.push({ name: account.name, status: 'fail', reason: 'API Key 无效或已失效' });
      } else {
        state.globalProgress.success += 1;
        account.status = 'normal';
        account.errorType = null;
        account.errorMessage = null;
        account.isAvailable = account.id !== 'a5';
        account.lastSuccessAt = new Date().toISOString();
        results.push({ name: account.name, status: 'success', reason: '刷新成功' });
      }
      state.globalProgress.done += 1;
      renderDashboard();
      updateGlobalProgressUI();
      renderFloating();
    }

    state.globalRefreshing = false;
    state.lastGlobalRefresh = new Date().toISOString();
    save();
    render();
    openRefreshResult(results);
    showToast('刷新完成', 'success');
  }

  function demonstrateRefreshing() {
    const account = state.accounts[0];
    if (!account) return;
    account.refreshing = true;
    render();
    setTimeout(() => {
      account.refreshing = false;
      save();
      render();
    }, 2200);
  }

  /* ---------- modals ---------- */

  function openModal({ title, kicker = 'TokenQuota', body = '', footer = '', width = 480 }) {
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal-panel" style="width:${width}px" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-head">
          <div><div class="modal-kicker">${escapeHtml(kicker)}</div><h3 class="modal-title">${escapeHtml(title)}</h3></div>
          <button class="modal-close" data-modal-close aria-label="关闭">${icon('x', 15)}</button>
        </div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot">${footer}</div>
      </div>
    `;
    root.classList.add('is-open');
    fillIcons(root);
    setTimeout(() => {
      const focusTarget = root.querySelector('input:not([type="hidden"]), select, button');
      if (focusTarget) focusTarget.focus();
    }, 30);
  }

  function closeModal() {
    const root = $('#modalRoot');
    root.classList.remove('is-open');
    root.innerHTML = '';
  }

  function openConfirm({ title, message, confirmText = '确认', cancelText = '取消', danger = false, onConfirm }) {
    openModal({
      title,
      kicker: danger ? '危险操作' : '请确认',
      body: `<p>${message}</p>`,
      footer: `<button class="btn btn-ghost" data-modal-close>${cancelText}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="modalConfirmBtn">${confirmText}</button>`
    });
    $('#modalConfirmBtn').addEventListener('click', () => {
      closeModal();
      if (onConfirm) onConfirm();
    });
  }

  function openAddAccount() {
    openModal({
      title: '添加账号',
      kicker: 'DeepSeek · API Key',
      body: `
        <form id="addAccountForm" autocomplete="off">
          <label class="form-field">
            <span>API Key <em>必填</em></span>
            <div class="input-wrap">
              <input class="input" id="newAccountKey" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false">
              <button type="button" class="input-action" data-toggle-password aria-label="显示或隐藏 Key">${icon('eye', 15)}</button>
            </div>
          </label>
          <label class="form-field">
            <span>备注名 <em>选填 · 30 字以内</em></span>
            <input class="input" id="newAccountName" maxlength="30" placeholder="留空自动生成「DeepSeek 账号 N」">
          </label>
          <p class="form-hint">同一账户的多个 API Key 会显示相同余额，建议每个账户只配置一个 Key。重复 Key 会被拦截。</p>
          <div class="form-error" id="addAccountError" hidden></div>
        </form>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-primary" type="submit" form="addAccountForm" id="addAccountSubmit">保存账号</button>`
    });

    const form = $('#addAccountForm');
    const error = $('#addAccountError');
    const toggle = $('[data-toggle-password]');
    const keyInput = $('#newAccountKey');
    toggle.addEventListener('click', () => {
      const showing = keyInput.type === 'text';
      keyInput.type = showing ? 'password' : 'text';
      toggle.innerHTML = icon(showing ? 'eye' : 'eye-off', 15);
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.hidden = true;
      const key = keyInput.value.trim();
      const name = $('#newAccountName').value.trim();
      if (!key) {
        error.textContent = '请输入 API Key';
        error.hidden = false;
        return;
      }
      if (key.length < 8) {
        error.textContent = 'API Key 长度不足，请检查后重新输入';
        error.hidden = false;
        return;
      }
      if (key.endsWith('3f2a') || /duplicate|dup-key/i.test(key)) {
        error.textContent = '该 API Key 已存在于账号「工作主号」，请勿重复添加';
        error.hidden = false;
        return;
      }
      const submit = $('#addAccountSubmit');
      submit.disabled = true;
      submit.classList.add('is-loading');
      submit.innerHTML = `${icon('refresh', 14)} 校验中…`;
      await sleep(720);
      const id = `a${Date.now()}`;
      const account = {
        id,
        name: name || `DeepSeek 账号 ${state.accounts.length + 1}`,
        platform: 'DeepSeek',
        keyMasked: maskKey(key),
        enabled: true,
        credential: 'normal',
        status: 'normal',
        isAvailable: true,
        balances: [{ currency: 'CNY', total: 6666, granted: 666, toppedUp: 6000 }],
        lastSuccessAt: new Date().toISOString(),
        lastAttemptAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      state.accounts.push(account);
      state.selectedAccountId = id;
      state.view = 'dashboard';
      save();
      closeModal();
      render();
      showToast('账号已添加，连通性校验通过', 'success');
    });
  }

  function openUpdateKey(account) {
    if (!account) return;
    openModal({
      title: '更新 API Key',
      kicker: `${account.name} · 连通性校验`,
      body: `
        <form id="updateKeyForm" autocomplete="off">
          <label class="form-field">
            <span>新的 API Key <em>必填</em></span>
            <div class="input-wrap">
              <input class="input" id="updateKeyInput" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false">
              <button type="button" class="input-action" data-toggle-password aria-label="显示或隐藏 Key">${icon('eye', 15)}</button>
            </div>
          </label>
          <p class="form-hint">校验失败时会保留原 Key，账号继续使用原 Key 查询。</p>
          <div class="modal-note">当前脱敏 Key：<code>${escapeHtml(account.keyMasked)}</code></div>
          <div class="form-error" id="updateKeyError" hidden></div>
        </form>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-primary" type="submit" form="updateKeyForm" id="updateKeySubmit">确认更新</button>`
    });

    const form = $('#updateKeyForm');
    const input = $('#updateKeyInput');
    const error = $('#updateKeyError');
    const toggle = $('[data-toggle-password]');
    toggle.addEventListener('click', () => {
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      toggle.innerHTML = icon(showing ? 'eye' : 'eye-off', 15);
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.hidden = true;
      const key = input.value.trim();
      if (!key || key.length < 8) {
        error.textContent = '请输入有效的 API Key';
        error.hidden = false;
        return;
      }
      const submit = $('#updateKeySubmit');
      submit.disabled = true;
      submit.innerHTML = `${icon('refresh', 14)} 校验中…`;
      await sleep(700);
      account.keyMasked = maskKey(key);
      account.credential = 'normal';
      account.status = 'normal';
      account.errorType = null;
      account.errorMessage = null;
      account.isAvailable = true;
      if (!account.balances.length) {
        account.balances = [{ currency: 'CNY', total: 5200, granted: 200, toppedUp: 5000 }];
      }
      account.lastSuccessAt = new Date().toISOString();
      account.lastAttemptAt = new Date().toISOString();
      save();
      closeModal();
      render();
      showToast('API Key 已更新，连通性校验通过', 'success');
    });
  }

  function openEditName(account) {
    if (!account) return;
    openModal({
      title: '修改备注名',
      kicker: account.name,
      body: `
        <form id="editNameForm">
          <label class="form-field">
            <span>备注名 <em>1–30 字</em></span>
            <input class="input" id="editNameInput" maxlength="30" value="${escapeHtml(account.name)}">
          </label>
          <p class="form-hint">清空后保存会自动生成「DeepSeek 账号 N」。</p>
        </form>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-primary" type="submit" form="editNameForm">保存</button>`
    });
    $('#editNameForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const value = $('#editNameInput').value.trim();
      account.name = value || `DeepSeek 账号 ${state.accounts.length + 1}`;
      save();
      closeModal();
      render();
      showToast('备注名已更新', 'success');
    });
  }

  function openCredentialModal(account) {
    if (!account) return;
    openModal({
      title: '凭证异常',
      kicker: 'API Key 无法解密',
      body: `
        <p>该账号的 API Key 密文无法解密，通常发生在更换 Windows 用户或换机之后。</p>
        <div class="modal-note">账号与历史数据会保留，重新录入 Key 后即可恢复查询。</div>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-danger" id="reenterKeyBtn">重新录入</button>`
    });
    $('#reenterKeyBtn').addEventListener('click', () => {
      closeModal();
      openUpdateKey(account);
    });
  }

  function openDelete(account) {
    if (!account) return;
    openConfirm({
      title: '删除账号',
      message: `确定删除「${escapeHtml(account.name)}」吗？删除后该账号的余额历史与查询状态将一并删除，且不可恢复。`,
      confirmText: '确认删除',
      danger: true,
      onConfirm: () => {
        state.accounts = state.accounts.filter((item) => item.id !== account.id);
        if (state.selectedAccountId === account.id) state.selectedAccountId = null;
        if (!state.accounts.length) state.view = 'onboarding';
        save();
        render();
        showToast('账号已删除', 'success');
      }
    });
  }

  function toggleAccount(account) {
    if (!account) return;
    account.enabled = !account.enabled;
    save();
    render();
    showToast(account.enabled ? '账号已启用' : '账号已禁用', 'info');
  }

  function openRefreshResult(results) {
    const success = results.filter((item) => item.status === 'success').length;
    const fail = results.filter((item) => item.status === 'fail').length;
    const skip = results.filter((item) => item.status === 'skip').length;
    const rows = results.map((item) => `
      <div class="result-item">
        <b>${escapeHtml(item.name)}</b>
        <span>${item.status === 'success' ? '成功' : item.status === 'fail' ? `失败 · ${escapeHtml(item.reason)}` : `跳过 · ${escapeHtml(item.reason)}`}</span>
      </div>
    `).join('');

    openModal({
      title: '刷新结果',
      kicker: '本轮自动/手动刷新汇总',
      body: `
        <div class="result-summary">
          <div class="result-stat is-success"><b>${success}</b><span>成功</span></div>
          <div class="result-stat is-fail"><b>${fail}</b><span>失败</span></div>
          <div class="result-stat is-skip"><b>${skip}</b><span>跳过</span></div>
        </div>
        <div class="result-list">${rows || '<div class="result-item">本轮没有可刷新的账号</div>'}</div>
      `,
      footer: '<button class="btn btn-primary" data-modal-close>知道了</button>'
    });
  }

  function startClearData() {
    openModal({
      title: '清除本地数据',
      kicker: '危险操作 · 第一步',
      body: `
        <p>此操作将删除全部账号、凭证、余额历史、设置、备份与本地日志。</p>
        <div class="modal-note danger-note"><strong>该操作不可恢复。</strong>清除完成后应用会进入初始引导。</div>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-danger" id="clearStep1Btn">继续</button>`
    });
    $('#clearStep1Btn').addEventListener('click', () => {
      closeModal();
      startClearDataStep2();
    });
  }

  function startClearDataStep2() {
    openModal({
      title: '最后确认',
      kicker: '危险操作 · 第二步',
      body: `
        <p>请再次确认：账号、凭证、余额历史、设置与本地日志将被永久删除。</p>
        <div class="modal-note danger-note"><strong>删除后无法恢复。</strong></div>
      `,
      footer: `<button class="btn btn-ghost" data-modal-close>取消</button><button class="btn btn-danger" id="clearStep2Btn">确认清除</button>`
    });
    $('#clearStep2Btn').addEventListener('click', () => {
      state.accounts = [];
      state.settings = makeDefaultSettings();
      state.view = 'onboarding';
      state.selectedAccountId = null;
      state.floatingPos = null;
      state.floatingVisible = false;
      save();
      closeModal();
      applyTheme();
      render();
      showToast('本地数据已清除（原型演示）', 'success');
    });
  }

  function restoreDefaults() {
    openConfirm({
      title: '恢复默认设置',
      message: '将重置所有设置项，账号与余额历史不受影响。是否继续？',
      confirmText: '恢复默认',
      onConfirm: () => {
        state.settings = makeDefaultSettings();
        save();
        applyTheme();
        render();
        showToast('已恢复默认设置，账号与历史保留', 'success');
      }
    });
  }

  function minimizeApp() {
    state.minimized = true;
    $('#appWindow').classList.add('is-minimized');
    hideDemo();
    hideTrayMenu();
    hideFloatMenu();
    if (!state.firstCloseHintShown) {
      state.firstCloseHintShown = true;
      save();
      showToast('应用已最小化到托盘，余额刷新与提醒将继续运行', 'info');
    }
  }

  function restoreApp() {
    state.minimized = false;
    $('#appWindow').classList.remove('is-minimized');
    $('#appWindow').focus?.();
  }

  function handleClose() {
    if (state.settings.closeToTray) {
      minimizeApp();
    } else {
      openConfirm({
        title: '退出应用',
        message: '退出后将停止余额刷新和提醒，确定退出？',
        confirmText: '退出',
        danger: true,
        onConfirm: () => {
          minimizeApp();
          showToast('已退出（原型演示），刷新与提醒停止', 'warning');
        }
      });
    }
  }

  function openExitConfirm() {
    openConfirm({
      title: '退出应用',
      message: '退出后将停止余额刷新和提醒，确定退出？',
      confirmText: '退出',
      danger: true,
      onConfirm: () => {
        minimizeApp();
        showToast('已退出（原型演示），刷新与提醒停止', 'warning');
      }
    });
  }

  /* ---------- toast / notification ---------- */

  function showToast(message, type = 'info', title = '') {
    const stack = $('#toastStack');
    const el = document.createElement('div');
    el.className = `toast ${type === 'success' ? 'is-success' : type === 'warning' ? 'is-warning' : type === 'danger' ? 'is-danger' : ''}`;
    const iconName = type === 'success' ? 'check' : type === 'danger' || type === 'warning' ? 'alert' : 'info';
    el.innerHTML = `${icon(iconName, 15)}<div>${title ? `<strong>${escapeHtml(title)}</strong>` : ''}<span>${escapeHtml(message)}</span></div>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(12px)';
      el.style.transition = 'opacity .2s, transform .2s';
      setTimeout(() => el.remove(), 220);
    }, 3400);
  }

  function showNotificationToast() {
    const stack = $('#toastStack');
    const el = document.createElement('div');
    el.className = 'toast notification-toast';
    el.innerHTML = `
      ${icon('bell', 17)}
      <div>
        <strong>TokenQuota 余额提醒</strong>
        <span>「小额账号 #A5C1」余额不足，暂不可调用</span>
      </div>
      <button class="toast-close" aria-label="关闭通知">×</button>
    `;
    stack.appendChild(el);
    el.querySelector('.toast-close').addEventListener('click', () => el.remove());
    setTimeout(() => el.remove(), 6500);
  }

  /* ---------- floating interactions ---------- */

  function hideFloating() {
    state.settings.floatingVisible = false;
    save();
    renderFloating();
    renderSettings();
    renderTray();
    hideFloatMenu();
  }

  function toggleFloating() {
    state.settings.floatingVisible = !state.settings.floatingVisible;
    save();
    renderFloating();
    renderSettings();
    renderTray();
  }

  function resetFloatingPosition() {
    state.floatingPos = null;
    const el = $('#floatingWindow');
    el.style.left = '';
    el.style.top = '';
    save();
    renderFloating();
    showToast('悬浮窗位置已重置', 'success');
  }

  function hideFloatMenu() {
    const menu = $('#floatContextMenu');
    if (menu) menu.hidden = true;
  }

  function hideTrayMenu() {
    const menu = $('#trayMenu');
    if (menu) menu.hidden = true;
  }

  function showFloatMenu(x, y) {
    const menu = $('#floatContextMenu');
    menu.hidden = false;
    menu.style.left = `${Math.min(x, window.innerWidth - 170)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - 90)}px`;
  }

  /* ---------- demo ---------- */

  function toggleDemo() {
    const pop = $('#demoPopover');
    const open = pop.hidden;
    pop.hidden = !open;
    $('#demoMenuBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) hideTrayMenu();
  }

  function hideDemo() {
    const pop = $('#demoPopover');
    if (pop) pop.hidden = true;
    $('#demoMenuBtn').setAttribute('aria-expanded', 'false');
  }

  function handleDemoAction(action) {
    if (action === 'refresh') {
      hideDemo();
      restoreApp();
      showView('dashboard');
      globalRefresh();
    } else if (action === 'result') {
      hideDemo();
      openRefreshResult([
        { name: '工作主号', status: 'success' },
        { name: '个人备用', status: 'success' },
        { name: '测试账号', status: 'fail', reason: '网络连接失败' },
        { name: '新注册账号', status: 'fail', reason: 'API Key 无效' },
        { name: '旧账号', status: 'skip', reason: '已禁用，不参与刷新' }
      ]);
    } else if (action === 'notification') {
      hideDemo();
      showNotificationToast();
    } else if (action === 'clear-confirm') {
      hideDemo();
      startClearData();
    } else if (action === 'refreshing') {
      hideDemo();
      restoreApp();
      showView('dashboard');
      demonstrateRefreshing();
    } else if (action === 'toggle-floating') {
      toggleFloating();
      hideDemo();
    } else if (action === 'reset') {
      hideDemo();
      openConfirm({
        title: '重置演示数据',
        message: '将恢复初始账号、设置与悬浮窗状态，并重新加载页面。是否继续？',
        confirmText: '重置',
        danger: true,
        onConfirm: () => {
          localStorage.removeItem(STORAGE_KEY);
          window.location.reload();
        }
      });
    }
  }

  function toggleMaximize() {
    const app = $('#appWindow');
    app.classList.toggle('is-maximized');
    if (app.classList.contains('is-maximized')) {
      app.dataset.width = 'max';
    } else {
      app.dataset.width = '1280';
    }
    showToast(app.classList.contains('is-maximized') ? '窗口已最大化（演示）' : '窗口已还原', 'info');
  }

  function setAppWidth(width) {
    const app = $('#appWindow');
    app.classList.remove('is-maximized');
    if (width === 'max') {
      app.classList.add('is-maximized');
      app.dataset.width = 'max';
    } else {
      app.dataset.width = String(width);
    }
  }

  /* ---------- events ---------- */

  function bindEvents() {
    $('#mainNav').addEventListener('click', (event) => {
      const tab = event.target.closest('[data-view]');
      if (!tab) return;
      showView(tab.dataset.view);
    });

    $('#themeToggleBtn').addEventListener('click', cycleTheme);
    $('#demoMenuBtn').addEventListener('click', (event) => {
      event.stopPropagation();
      toggleDemo();
    });
    $('#demoCloseBtn').addEventListener('click', hideDemo);

    $('#onboardingAddBtn').addEventListener('click', openAddAccount);
    $('#addAccountBtn').addEventListener('click', openAddAccount);
    $('#globalRefreshBtn').addEventListener('click', globalRefresh);
    $('#dashboardAccountsBtn').addEventListener('click', () => showView('accounts'));

    $('#accountGrid').addEventListener('click', (event) => {
      const card = event.target.closest('.account-card');
      if (!card) return;
      const account = accountById(card.dataset.accountId);
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (action === 'refresh-card') {
        event.stopPropagation();
        refreshAccount(card.dataset.accountId);
        return;
      }
      if (action === 'credential-reenter') {
        event.stopPropagation();
        openCredentialModal(account);
        return;
      }
      openDetail(card.dataset.accountId);
    });

    $('#detailBackBtn').addEventListener('click', () => showView('dashboard'));
    $('#detailRefreshBtn').addEventListener('click', () => refreshAccount(state.selectedAccountId));
    $('#detailManageBtn').addEventListener('click', () => showView('accounts'));
    $('#detailBalance').addEventListener('click', (event) => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (action === 'credential-reenter') {
        const account = accountById(state.selectedAccountId);
        openCredentialModal(account);
      }
    });

    $('#currencyTabs').addEventListener('click', (event) => {
      const button = event.target.closest('[data-currency]');
      if (!button) return;
      state.detailCurrency = button.dataset.currency;
      save();
      renderDetail();
    });
    $('#rangeTabs').addEventListener('click', (event) => {
      const button = event.target.closest('[data-range]');
      if (!button) return;
      state.detailRange = Number(button.dataset.range);
      save();
      renderDetail();
    });

    $('#accountsTbody').addEventListener('click', (event) => {
      const row = event.target.closest('tr[data-account-id]');
      if (!row) return;
      const account = accountById(row.dataset.accountId);
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) {
        openDetail(row.dataset.accountId);
        return;
      }
      if (action === 'edit-name') openEditName(account);
      if (action === 'update-key') openUpdateKey(account);
      if (action === 'toggle') toggleAccount(account);
      if (action === 'delete') openDelete(account);
    });

    $('#settingsNav').addEventListener('click', (event) => {
      const button = event.target.closest('[data-section]');
      if (!button) return;
      $$('#settingsNav .settings-nav-item').forEach((item) => item.classList.toggle('is-active', item === button));
      $$('#settingsContent .settings-section').forEach((section) => {
        section.classList.toggle('is-active', section.dataset.section === button.dataset.section);
      });
    });

    $('#settingsContent').addEventListener('click', (event) => {
      const switchEl = event.target.closest('.switch[data-setting]');
      if (switchEl) {
        if (switchEl.classList.contains('is-disabled')) return;
        toggleSetting(switchEl.dataset.setting);
        return;
      }
      const themeButton = event.target.closest('[data-theme-choice]');
      if (themeButton) {
        setTheme(themeButton.dataset.themeChoice);
        return;
      }
      const target = event.target.closest('button');
      if (!target) return;
      if (target.id === 'openNotifSettingsBtn') {
        showToast('已打开 Windows 通知设置（原型演示）', 'info');
      } else if (target.id === 'resetFloatingPosBtn') {
        resetFloatingPosition();
      } else if (target.id === 'openDataDirBtn') {
        showToast('已打开数据目录：%LOCALAPPDATA%\\TokenQuota（原型演示）', 'info');
      } else if (target.id === 'restoreDefaultsBtn') {
        restoreDefaults();
      } else if (target.id === 'clearDataBtn') {
        startClearData();
      } else if (target.id === 'openLogDirBtn') {
        showToast('已打开日志目录：%LOCALAPPDATA%\\TokenQuota\\logs（原型演示）', 'info');
      } else if (target.id === 'exportDiagnosticsBtn') {
        showToast('诊断包已生成（原型演示，不含账号、余额、Key 或数据库）', 'success');
      }
    });

    $('#settingsContent').addEventListener('change', (event) => {
      const target = event.target;
      if (target.id === 'refreshIntervalInput') {
        const value = Number(target.value);
        if (!Number.isInteger(value) || value < 1 || value > 60) {
          target.value = state.settings.refreshInterval;
          showToast('刷新间隔需为 1–60 分钟的整数', 'warning');
        } else {
          state.settings.refreshInterval = value;
          save();
          renderStatusbar();
        }
      } else if (target.id === 'cnyThresholdInput' || target.id === 'usdThresholdInput') {
        const value = Number(target.value);
        if (!Number.isFinite(value) || value < 0) {
          target.value = target.id === 'cnyThresholdInput' ? state.settings.cnyThreshold : state.settings.usdThreshold;
          showToast('阈值需为不小于 0 的数字', 'warning');
        } else {
          const key = target.id === 'cnyThresholdInput' ? 'cnyThreshold' : 'usdThreshold';
          state.settings[key] = Number(value.toFixed(2));
          target.value = state.settings[key];
          save();
        }
      } else if (target.id === 'floatingAccountSelect') {
        state.settings.floatingAccount = target.value;
        save();
        renderFloating();
      }
    });

    $('#trayIcon').addEventListener('click', () => {
      clearTimeout(trayClickTimer);
      trayClickTimer = setTimeout(() => {
        const menu = $('#trayMenu');
        menu.hidden = !menu.hidden;
      }, 180);
    });
    $('#trayIcon').addEventListener('dblclick', () => {
      clearTimeout(trayClickTimer);
      $('#trayMenu').hidden = true;
      restoreApp();
      showView('dashboard');
    });
    $('#trayMenu').addEventListener('click', (event) => {
      const button = event.target.closest('[data-tray-action]');
      if (!button) return;
      event.stopPropagation();
      const action = button.dataset.trayAction;
      $('#trayMenu').hidden = true;
      if (action === 'show-main') {
        restoreApp();
        showView('dashboard');
      } else if (action === 'refresh-all') {
        restoreApp();
        showView('dashboard');
        globalRefresh();
      } else if (action === 'toggle-floating') {
        toggleFloating();
      } else if (action === 'settings') {
        restoreApp();
        showView('settings');
      } else if (action === 'quit') {
        openExitConfirm();
      }
    });

    $('#minimizeBtn').addEventListener('click', minimizeApp);
    $('#maximizeBtn').addEventListener('click', toggleMaximize);
    $('#closeBtn').addEventListener('click', handleClose);

    $('#floatingWindow').addEventListener('dblclick', () => {
      if (suppressFloatDoubleClick) return;
      restoreApp();
      showView('dashboard');
    });
    $('#floatingWindow').addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      showFloatMenu(event.clientX, event.clientY);
    });
    $('#floatContextMenu').addEventListener('click', (event) => {
      const button = event.target.closest('[data-float-action]');
      if (!button) return;
      event.stopPropagation();
      hideFloatMenu();
      if (button.dataset.floatAction === 'open-main') {
        restoreApp();
        showView('dashboard');
      } else if (button.dataset.floatAction === 'hide-float') {
        hideFloating();
      }
    });

    bindFloatingDrag();

    $('#demoPopover').addEventListener('click', (event) => {
      const target = event.target.closest('button');
      if (!target) return;
      event.stopPropagation();
      if (target.dataset.demoView) {
        hideDemo();
        restoreApp();
        showView(target.dataset.demoView);
      } else if (target.dataset.demoAction) {
        handleDemoAction(target.dataset.demoAction);
      } else if (target.dataset.demoTheme) {
        setTheme(target.dataset.demoTheme);
        hideDemo();
      } else if (target.dataset.demoWidth) {
        setAppWidth(target.dataset.demoWidth);
        hideDemo();
      }
    });

    $('#modalRoot').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeModal();
      if (event.target.closest('[data-modal-close]')) closeModal();
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('#demoPopover') && !event.target.closest('#demoMenuBtn')) hideDemo();
      if (!event.target.closest('#trayDock')) {
        const menu = $('#trayMenu');
        if (menu) menu.hidden = true;
      }
      if (!event.target.closest('#floatingWindow') && !event.target.closest('#floatContextMenu')) {
        hideFloatMenu();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeModal();
        hideDemo();
        const tray = $('#trayMenu');
        if (tray) tray.hidden = true;
        hideFloatMenu();
      }
    });

    window.addEventListener('resize', () => {
      renderFloating();
      const menu = $('#floatContextMenu');
      if (menu) menu.hidden = true;
    });

    systemThemeQuery.addEventListener('change', () => {
      if (state.settings.theme === 'system') applyTheme();
    });
  }

  function bindFloatingDrag() {
    const el = $('#floatingWindow');
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (event.target.closest('button')) return;
      const rect = el.getBoundingClientRect();
      floatDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        moved: false
      };
      el.setPointerCapture(event.pointerId);
    });
    el.addEventListener('pointermove', (event) => {
      if (!floatDrag || floatDrag.pointerId !== event.pointerId) return;
      const dx = event.clientX - floatDrag.startX;
      const dy = event.clientY - floatDrag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) floatDrag.moved = true;
      const rect = el.getBoundingClientRect();
      const left = clamp(floatDrag.left + dx, 8, window.innerWidth - rect.width - 8);
      const top = clamp(floatDrag.top + dy, 8, window.innerHeight - rect.height - 8);
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    });
    const finish = (event) => {
      if (!floatDrag || floatDrag.pointerId !== event.pointerId) return;
      if (floatDrag.moved) {
        state.floatingPos = {
          x: parseFloat(el.style.left || '0'),
          y: parseFloat(el.style.top || '0')
        };
        save();
        suppressFloatDoubleClick = true;
        setTimeout(() => { suppressFloatDoubleClick = false; }, 260);
      }
      floatDrag = null;
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  }

  /* ---------- init ---------- */

  function init() {
    if (!state.accounts.length && state.view !== 'settings' && state.view !== 'onboarding') {
      state.view = 'onboarding';
    }
    if (state.view === 'detail' && !accountById(state.selectedAccountId)) {
      state.view = state.accounts.length ? 'dashboard' : 'onboarding';
    }
    applyTheme();
    bindEvents();
    render();
    setInterval(updateClocks, 30000);
    updateClocks();
  }

  init();
})();
