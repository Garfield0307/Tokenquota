import { desktop } from './desktop.js';
import { api } from './api.js';
import { clear, el } from './utils/dom.js';
import {
  currencySymbol,
  floatingSizeClass,
  formatMoney,
} from './utils/money.js';
import { floatingQuotaLabel, floatingQuotaText } from './utils/quota.js';

const PLACEHOLDER_TEXT = Object.freeze({
  no_accounts: '暂无账户',
  no_available: '暂无可用账户',
  no_data: '--',
});

const root = document.getElementById('floating-root');
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
let currentTheme = 'system';
let currentView = null;
let lastHeight = 0;
let resizeFrame = null;
let dragging = false;
let suppressDoubleClick = false;

function applyTheme(theme) {
  const resolved = theme === 'system'
    ? (systemTheme.matches ? 'dark' : 'light')
    : theme;
  document.documentElement.dataset.theme = resolved === 'light' ? 'light' : 'dark';
}

function scheduleResize() {
  if (!root || resizeFrame) {
    return;
  }
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = null;
    if (!root) {
      return;
    }
    const measured = Math.ceil(root.getBoundingClientRect().height);
    const bounded = Math.min(600, Math.max(36, measured));
    if (bounded !== lastHeight) {
      lastHeight = bounded;
      void desktop.floating.resize(bounded);
    }
  });
}

function renderPlaceholder(text) {
  clear(root);
  root.appendChild(el('p', { className: 'floating-window__placeholder', text }));
  scheduleResize();
}

function applyView(view) {
  currentView = view;
  if (!root) {
    return;
  }
  if (!view || typeof view !== 'object') {
    renderPlaceholder('--');
    return;
  }
  if (view.placeholder) {
    renderPlaceholder(PLACEHOLDER_TEXT[view.placeholder] || '--');
    return;
  }
  if (view.dataMode === 'quota') {
    const windows = Array.isArray(view.windows) ? view.windows : [];
    if (windows.length === 0) {
      renderPlaceholder('--');
      return;
    }
    clear(root);
    const quotaRows = el('div', { className: 'floating-window__rows floating-window__rows--quota' });
    for (const window of windows.slice(0, 3)) {
      const valueText = floatingQuotaText(window);
      const sizeClass = floatingSizeClass(valueText);
      quotaRows.appendChild(el('div', { className: 'floating-row floating-row--quota' }, [
        el('span', {
          className: 'floating-row__label',
          text: floatingQuotaLabel(window),
        }),
        el('span', {
          className: `floating-row__amount ${sizeClass}`.trim(),
          text: valueText,
        }),
      ]));
    }
    root.appendChild(quotaRows);
    scheduleResize();
    return;
  }
  const balances = Array.isArray(view.balances) ? view.balances : [];
  if (balances.length === 0) {
    renderPlaceholder('--');
    return;
  }
  clear(root);
  const rows = el('div', { className: 'floating-window__rows' });
  for (const balance of balances) {
    const amountText = formatMoney(balance.totalBalance);
    const sizeClass = floatingSizeClass(amountText);
    rows.appendChild(el('div', { className: 'floating-row' }, [
      el('span', {
        className: 'floating-row__currency',
        text: currencySymbol(balance.currency),
      }),
      el('span', {
        className: `floating-row__amount ${sizeClass}`.trim(),
        text: amountText,
      }),
    ]));
  }
  root.appendChild(rows);
  scheduleResize();
}

async function loadFloating() {
  try {
    const view = await api.getFloating();
    applyView(view);
  } catch {
    if (!currentView) {
      renderPlaceholder('--');
    }
  }
}

async function loadTheme() {
  try {
    const settings = await api.getSettings();
    if (settings && typeof settings.theme === 'string') {
      currentTheme = settings.theme;
      applyTheme(currentTheme);
    }
  } catch {
    applyTheme(currentTheme);
  }
}

async function startDragging(event) {
  if (event.button !== 0) {
    return;
  }
  dragging = true;
  event.preventDefault();
  try {
    await desktop.floating.beginDrag();
  } catch {
    dragging = false;
  }
}

async function stopDragging() {
  if (!dragging) {
    return;
  }
  dragging = false;
  try {
    const result = await desktop.floating.endDrag();
    if (result && result.moved) {
      suppressDoubleClick = true;
      setTimeout(() => {
        suppressDoubleClick = false;
      }, 350);
    }
  } catch {
    // Ignore drag completion errors.
  }
}

if (root) {
  root.addEventListener('pointerdown', (event) => {
    void startDragging(event);
  });
  root.addEventListener('dblclick', () => {
    if (suppressDoubleClick) {
      return;
    }
    void desktop.floating.openMain();
  });
  window.addEventListener('pointerup', () => {
    void stopDragging();
  });
  window.addEventListener('pointercancel', () => {
    void stopDragging();
  });
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      if (currentView) {
        scheduleResize();
      }
    });
    observer.observe(root);
  }
  renderPlaceholder('--');
}

window.addEventListener('error', (event) => {
  desktop.app.reportError(event.message || '悬浮窗发生错误');
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason && event.reason.message
    ? event.reason.message
    : '悬浮窗存在未处理的异步错误';
  desktop.app.reportError(reason);
});

desktop.events.on('floating_updated', (data) => {
  if (data && data.floating) {
    applyView(data.floating);
  } else {
    void loadFloating();
  }
});

desktop.events.on('settings_updated', (data) => {
  if (data && data.settings && typeof data.settings.theme === 'string') {
    currentTheme = data.settings.theme;
    applyTheme(currentTheme);
  }
});

desktop.events.onResync(() => {
  void loadFloating();
  void loadTheme();
});

desktop.theme.onSystemChange((payload) => {
  if (currentTheme === 'system' && payload && typeof payload.shouldUseDarkColors === 'boolean') {
    document.documentElement.dataset.theme = payload.shouldUseDarkColors ? 'dark' : 'light';
  }
});

systemTheme.addEventListener('change', () => {
  if (currentTheme === 'system') {
    applyTheme('system');
  }
});

applyTheme(currentTheme);
void loadTheme();
void loadFloating();
