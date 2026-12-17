import { clear, el } from '../utils/dom.js';
import { api } from '../api.js';
import { ERROR_CODES, errorMessage } from '../errorCodes.js';
import { store } from '../store.js';
import { formatCurrencyAmount, formatMoney, currencySymbol } from '../utils/money.js';
import {
  formatLastUpdated,
  formatLocalDateTime,
  getTimezoneOffsetMinutes,
} from '../utils/time.js';
import { createButton } from '../components/button.js';
import { createIcon } from '../components/icons.js';
import {
  createAvailabilityTag,
  createStatusBadges,
} from '../components/tag.js';
import { createSkeleton } from '../components/skeleton.js';
import { createEmptyState } from '../components/emptyState.js';
import { createTrendChart } from '../components/trendChart.js';
import { createQuotaList } from '../components/quotaList.js';
import { quotaWindowLabel } from '../utils/quota.js';
import { showToast } from '../components/toast.js';
import { openUpdateKeyModal } from '../components/accountModals.js';

const RANGES = [
  { value: '7d', label: '7 天' },
  { value: '30d', label: '30 天' },
  { value: '90d', label: '90 天' },
];

export function mountDetail({ root, app, route }) {
  let destroyed = false;
  let accountId = route.accountId;
  let detail = null;
  let loading = true;
  let loadError = null;
  let selectedCurrency = null;
  let selectedWindow = null;
  let selectedRange = '7d';
  let trendSeq = 0;
  let localRefreshing = false;
  let reloadTimer = null;

  const loadingNode = el('div', { className: 'page-loading' }, [
    createSkeleton({ lines: 4 }),
  ]);
  const errorNode = el('div', { className: 'page-error', hidden: true });
  const headerNode = el('header', { className: 'detail-header' });
  const balanceNode = el('section', { className: 'surface detail-balance' });
  const controlsNode = el('div', { className: 'trend-controls' });
  const chartHost = el('div', { className: 'trend-chart-host' });
  const trendSection = el('section', { className: 'surface detail-trend' }, [
    controlsNode,
    chartHost,
  ]);
  const content = el('div', { className: 'detail', hidden: true }, [
    headerNode,
    balanceNode,
    trendSection,
  ]);
  const view = el('section', { className: 'view view--detail' }, [
    loadingNode,
    errorNode,
    content,
  ]);
  root.replaceChildren(view);
  const chart = createTrendChart(chartHost);

  function statusOf() {
    return detail ? detail.status : 'normal';
  }

  function handleDetailError(error, { silent = false } = {}) {
    if (error && (error.code === ERROR_CODES.ACCOUNT_NOT_FOUND || error.code === ERROR_CODES.NOT_FOUND)) {
      showToast('账号不存在', { type: 'warning' });
      app.navigate({ name: 'dashboard' });
      return true;
    }
    if (!silent) {
      loadError = errorMessage(error, '账号详情加载失败');
    }
    return false;
  }

  function chooseCurrency() {
    if (detail && detail.dataMode === 'quota') {
      const windows = detail.latestQuota && Array.isArray(detail.latestQuota.windows)
        ? detail.latestQuota.windows
        : [];
      const keys = windows.map((item) => item.windowKey).filter(Boolean);
      if (keys.length === 0) {
        selectedWindow = null;
      } else if (!selectedWindow || !keys.includes(selectedWindow)) {
        selectedWindow = keys[0];
      }
      selectedCurrency = null;
      return;
    }
    const currencies = Array.isArray(detail && detail.currencies) ? detail.currencies : [];
    if (currencies.length === 0) {
      selectedCurrency = null;
      return;
    }
    if (!selectedCurrency || !currencies.includes(selectedCurrency)) {
      selectedCurrency = currencies[0];
    }
  }

  async function loadTrend() {
    if (!detail) {
      chart.setData({ points: [], gapSeconds: 0, currency: '', range: selectedRange });
      return;
    }
    if (detail.dataMode === 'quota') {
      if (!selectedWindow) {
        chart.setData({
          mode: 'quota',
          points: [],
          gapSeconds: 0,
          currency: '',
          range: selectedRange,
        });
        return;
      }
      const seq = ++trendSeq;
      chart.setLoading();
      try {
        const data = await api.getQuotaTrend(detail.id, {
          window: selectedWindow,
          range: selectedRange,
          tzOffsetMinutes: getTimezoneOffsetMinutes(),
        });
        if (destroyed || seq !== trendSeq) {
          return;
        }
        const points = (Array.isArray(data.points) ? data.points : []).map((point) => ({
          ...point,
          totalBalance: point.remainingPercent,
        }));
        chart.setData({ ...data, mode: 'quota', points });
      } catch (error) {
        if (destroyed || seq !== trendSeq) {
          return;
        }
        if (error && (error.code === ERROR_CODES.ACCOUNT_NOT_FOUND || error.code === ERROR_CODES.NOT_FOUND)) {
          handleDetailError(error);
          return;
        }
        chart.setError(errorMessage(error, '套餐趋势加载失败'), () => {
          void loadTrend();
        });
      }
      return;
    }
    if (!selectedCurrency) {
      chart.setData({ points: [], gapSeconds: 0, currency: selectedCurrency || '', range: selectedRange });
      return;
    }
    const seq = ++trendSeq;
    chart.setLoading();
    try {
      const data = await api.getTrend(detail.id, {
        currency: selectedCurrency,
        range: selectedRange,
        tzOffsetMinutes: getTimezoneOffsetMinutes(),
      });
      if (destroyed || seq !== trendSeq) {
        return;
      }
      chart.setData(data);
    } catch (error) {
      if (destroyed || seq !== trendSeq) {
        return;
      }
      if (error && (error.code === ERROR_CODES.ACCOUNT_NOT_FOUND || error.code === ERROR_CODES.NOT_FOUND)) {
        handleDetailError(error);
        return;
      }
      chart.setError(errorMessage(error, '趋势数据加载失败'), () => {
        void loadTrend();
      });
    }
  }

  async function loadDetail({ silent = false, reloadTrend = false } = {}) {
    if (!silent) {
      loading = true;
      loadError = null;
      render();
    }
    try {
      const data = await api.getAccount(accountId);
      if (destroyed) {
        return;
      }
      detail = data;
      loading = false;
      loadError = null;
      localRefreshing = false;
      chooseCurrency();
      render();
      if (reloadTrend || trendSeq === 0) {
        void loadTrend();
      }
    } catch (error) {
      if (destroyed) {
        return;
      }
      loading = false;
      if (!handleDetailError(error, { silent })) {
        loadError = errorMessage(error, '账号详情加载失败');
        render();
      }
    }
  }

  function scheduleDetailReload() {
    if (reloadTimer) {
      clearTimeout(reloadTimer);
    }
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      if (!destroyed) {
        void loadDetail({ silent: true, reloadTrend: true });
      }
    }, 80);
  }

  function renderHeader() {
    clear(headerNode);
    if (!detail) {
      return;
    }
    const backButton = el('button', {
      type: 'button',
      className: 'btn btn--ghost btn--sm detail-header__back',
      on: { click: () => app.navigate({ name: 'dashboard' }) },
    }, [createIcon('back', { size: 16 }), el('span', { text: '返回' })]);

    const credentialError = detail.credentialStatus === 'decrypt_failed'
      || detail.status === 'credential_error';
    const disabled = !detail.enabled || detail.status === 'disabled';
    const actions = [];
    if (credentialError) {
      actions.push(createButton({
        label: '重新录入 Key',
        variant: 'primary',
        size: 'sm',
        icon: 'key',
        onClick: () => openUpdateKeyModal({
          account: detail,
          onUpdated: () => {
            app.refreshAccounts().catch(() => {});
            scheduleDetailReload();
          },
        }),
      }));
    } else {
      actions.push(createButton({
        label: localRefreshing || detail.isRefreshing ? '刷新中' : '刷新该账号',
        variant: 'primary',
        size: 'sm',
        icon: localRefreshing || detail.isRefreshing ? null : 'refresh',
        disabled: disabled || localRefreshing || detail.isRefreshing,
        className: localRefreshing || detail.isRefreshing ? 'is-loading' : '',
        onClick: () => {
          void refreshCurrent();
        },
      }));
    }
    actions.push(createButton({
      label: '管理账号',
      variant: 'secondary',
      size: 'sm',
      onClick: () => {
        const state = store.getState();
        store.patch({ ui: { ...state.ui, focusAccountId: detail.id } });
        app.navigate({ name: 'accounts' });
      },
    }));

    const updatedAt = detail.latestFetchedAt
      || (detail.latestSnapshot && detail.latestSnapshot.fetchedAt)
      || (detail.latestQuota && detail.latestQuota.fetchedAt)
      || detail.lastSuccessAt;
    headerNode.append(
      el('div', { className: 'detail-header__main' }, [
        backButton,
        el('div', { className: 'detail-header__identity' }, [
          el('h1', { className: 'detail-header__name', text: detail.name, title: detail.name }),
          el('div', { className: 'detail-header__meta' }, [
            el('span', {
              text: `${detail.platformName || 'DeepSeek'} · ${detail.dataModeLabel || '钱包余额'}`,
            }),
            el('span', { className: 'mono', text: detail.apiKeyMasked || '****' }),
            el('span', {
              className: 'detail-header__updated',
              text: updatedAt ? `最后更新 ${formatLastUpdated(updatedAt)}` : '暂无成功查询',
              title: updatedAt ? formatLocalDateTime(updatedAt, { seconds: true }) : '',
            }),
          ]),
        ]),
        createStatusBadges(detail),
      ]),
      el('div', { className: 'detail-header__actions' }, actions),
    );
  }

  function renderQuota() {
    clear(balanceNode);
    if (!detail) {
      return;
    }
    const quota = detail.latestQuota;
    balanceNode.appendChild(el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: '套餐配额' }),
      quota && quota.planName
        ? el('span', { className: 'tag tag--neutral', text: quota.planName })
        : null,
    ]));
    if (quota && Array.isArray(quota.windows) && quota.windows.length > 0) {
      balanceNode.appendChild(createQuotaList(quota, { variant: 'detail' }));
      if (detail.lastQueryStatus === 'FAILED' && detail.lastErrorMessage) {
        balanceNode.appendChild(el('p', {
          className: 'detail-banner detail-banner--danger',
          text: `最近一次查询失败：${detail.lastErrorMessage}。当前展示最后一次成功获取的配额数据。`,
        }));
      }
    } else if (statusOf() === 'never_success') {
      balanceNode.appendChild(createEmptyState({
        title: '尚未成功获取配额',
        description: detail.lastErrorMessage || '最近一次查询失败，请稍后重试。',
      }));
    } else if (statusOf() === 'credential_error') {
      balanceNode.appendChild(createEmptyState({
        title: '凭证异常',
        description: '无法解密本地保存的订阅 Key，请重新录入以恢复查询。',
      }));
    } else {
      balanceNode.appendChild(createEmptyState({
        title: '暂无配额数据',
        description: detail.enabled
          ? '账号尚未完成首次配额查询，可点击「刷新该账号」开始查询。'
          : '账号已禁用，启用后可继续查询配额。',
      }));
    }
    if (detail.dataStale === true) {
      balanceNode.appendChild(el('p', {
        className: 'detail-banner detail-banner--muted',
        text: '数据可能过期：距离上次成功查询已超过两个刷新周期。',
      }));
    }
  }

  function renderBalance() {
    if (detail && detail.dataMode === 'quota') {
      renderQuota();
      return;
    }
    clear(balanceNode);
    if (!detail) {
      return;
    }
    const snapshot = detail.latestSnapshot;
    balanceNode.appendChild(el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: '当前余额' }),
      snapshot ? createAvailabilityTag(snapshot.isAvailable) : null,
    ]));
    if (snapshot && Array.isArray(snapshot.balances) && snapshot.balances.length > 0) {
      const grid = el('div', { className: 'detail-currencies' });
      for (const balance of snapshot.balances) {
        const symbol = currencySymbol(balance.currency);
        grid.appendChild(el('div', { className: 'detail-currency' }, [
          el('div', { className: 'detail-currency__head' }, [
            el('span', { className: 'detail-currency__code', text: balance.currency }),
            createAvailabilityTag(snapshot.isAvailable),
          ]),
          el('div', {
            className: 'detail-currency__total',
            text: formatCurrencyAmount(balance.currency, balance.totalBalance),
          }),
          el('div', { className: 'detail-currency__sub' }, [
            el('span', { text: `充值 ${symbol ? `${symbol} ` : ''}${formatMoney(balance.toppedUpBalance)}` }),
            el('span', { text: `赠送 ${symbol ? `${symbol} ` : ''}${formatMoney(balance.grantedBalance)}` }),
          ]),
        ]));
      }
      balanceNode.appendChild(grid);
      if (!snapshot.isAvailable) {
        balanceNode.appendChild(el('p', {
          className: 'detail-banner detail-banner--warning',
          text: '余额不足，暂不可调用',
        }));
      }
      if (detail.lastQueryStatus === 'FAILED' && detail.lastErrorMessage) {
        balanceNode.appendChild(el('p', {
          className: 'detail-banner detail-banner--danger',
          text: `最近一次查询失败：${detail.lastErrorMessage}。当前展示最后一次成功获取的余额数据。`,
        }));
      }
    } else if (statusOf() === 'never_success') {
      balanceNode.appendChild(createEmptyState({
        title: '尚未成功获取余额',
        description: detail.lastErrorMessage || '最近一次查询失败，请稍后重试。',
      }));
    } else if (statusOf() === 'credential_error') {
      balanceNode.appendChild(createEmptyState({
        title: '凭证异常',
        description: '无法解密本地保存的 API Key，请重新录入以恢复查询。',
      }));
    } else {
      balanceNode.appendChild(createEmptyState({
        title: '暂无余额数据',
        description: detail.enabled
          ? '账号尚未完成首次余额查询，可点击「刷新该账号」开始查询。'
          : '账号已禁用，启用后可继续查询余额。',
      }));
    }
    if (detail.dataStale === true) {
      balanceNode.appendChild(el('p', {
        className: 'detail-banner detail-banner--muted',
        text: '数据可能过期：距离上次成功查询已超过两个刷新周期。',
      }));
    }
  }

  function renderControls() {
    clear(controlsNode);
    if (!detail) {
      return;
    }
    const isQuota = detail.dataMode === 'quota';
    let group;
    let groupLabel = '币种';
    let emptyText = '暂无历史币种';
    if (isQuota) {
      groupLabel = '窗口';
      emptyText = '暂无历史窗口';
      group = el('div', { className: 'segmented', role: 'group', 'aria-label': '套餐窗口切换' });
      const windows = detail.latestQuota && Array.isArray(detail.latestQuota.windows)
        ? detail.latestQuota.windows
        : [];
      if (windows.length === 0) {
        group.appendChild(el('span', { className: 'segmented__empty', text: emptyText }));
      } else {
        for (const window of windows) {
          const key = window.windowKey;
          const active = key === selectedWindow;
          group.appendChild(el('button', {
            type: 'button',
            className: `segmented__button${active ? ' is-active' : ''}`,
            'aria-pressed': active ? 'true' : 'false',
            text: quotaWindowLabel(window),
            on: {
              click: () => {
                if (selectedWindow === key) {
                  return;
                }
                selectedWindow = key;
                renderControls();
                void loadTrend();
              },
            },
          }));
        }
      }
    } else {
      const currencies = Array.isArray(detail.currencies) ? detail.currencies : [];
      group = el('div', { className: 'segmented', role: 'group', 'aria-label': '币种切换' });
      if (currencies.length === 0) {
        group.appendChild(el('span', { className: 'segmented__empty', text: emptyText }));
      } else {
        for (const currency of currencies) {
          const active = currency === selectedCurrency;
          group.appendChild(el('button', {
            type: 'button',
            className: `segmented__button${active ? ' is-active' : ''}`,
            'aria-pressed': active ? 'true' : 'false',
            text: currency,
            on: {
              click: () => {
                if (selectedCurrency === currency) {
                  return;
                }
                selectedCurrency = currency;
                renderControls();
                void loadTrend();
              },
            },
          }));
        }
      }
    }
    const rangeGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': '时间范围切换' });
    for (const item of RANGES) {
      const active = selectedRange === item.value;
      rangeGroup.appendChild(el('button', {
        type: 'button',
        className: `segmented__button${active ? ' is-active' : ''}`,
        'aria-pressed': active ? 'true' : 'false',
        text: item.label,
        on: {
          click: () => {
            if (selectedRange === item.value) {
              return;
            }
            selectedRange = item.value;
            renderControls();
            void loadTrend();
          },
        },
      }));
    }
    controlsNode.append(
      el('div', { className: 'trend-controls__group' }, [
        el('span', { className: 'trend-controls__label', text: groupLabel }),
        group,
      ]),
      el('div', { className: 'trend-controls__group' }, [
        el('span', { className: 'trend-controls__label', text: '时间范围' }),
        rangeGroup,
      ]),
    );
  }

  function renderError() {
    clear(errorNode);
    errorNode.appendChild(el('div', { className: 'page-error__inner' }, [
      el('h2', { className: 'page-error__title', text: '无法加载账号详情' }),
      el('p', { className: 'page-error__message', text: loadError || '请稍后重试' }),
      el('div', { className: 'page-error__actions' }, [
        createButton({
          label: '重试',
          variant: 'primary',
          onClick: () => {
            void loadDetail();
          },
        }),
        createButton({
          label: '返回总览',
          variant: 'secondary',
          onClick: () => app.navigate({ name: 'dashboard' }),
        }),
      ]),
    ]));
  }

  function render() {
    if (destroyed) {
      return;
    }
    loadingNode.hidden = !loading;
    errorNode.hidden = loading || !loadError;
    content.hidden = loading || Boolean(loadError) || !detail;
    if (loading) {
      return;
    }
    if (loadError) {
      renderError();
      return;
    }
    if (!detail) {
      return;
    }
    renderHeader();
    renderBalance();
    renderControls();
  }

  async function refreshCurrent() {
    if (!detail || localRefreshing) {
      return;
    }
    if (detail.credentialStatus === 'decrypt_failed' || detail.status === 'credential_error') {
      showToast('凭证异常，请重新录入 API Key', { type: 'warning' });
      return;
    }
    if (!detail.enabled || detail.status === 'disabled') {
      showToast('账号已禁用，无法刷新', { type: 'warning' });
      return;
    }
    if (detail.isRefreshing) {
      showToast('正在刷新中，请稍候', { type: 'info' });
      return;
    }
    localRefreshing = true;
    renderHeader();
    try {
      await api.refreshAccount(detail.id);
    } catch (error) {
      localRefreshing = false;
      const code = error && error.code;
      const type = code === ERROR_CODES.REFRESH_IN_PROGRESS
        ? 'info'
        : code === ERROR_CODES.REFRESH_TOO_SOON
          ? 'warning'
          : 'error';
      showToast(errorMessage(error, '刷新失败'), { type });
      renderHeader();
    }
  }

  const unsubscribe = store.subscribe((state, changed) => {
    if (destroyed) {
      return;
    }
    if (changed.includes('accounts') && state.accountsLoaded) {
      const account = state.accounts.find((item) => item.id === accountId);
      if (!account) {
        return;
      }
      if (detail) {
        detail = { ...detail, ...account };
        const event = state.ui.lastAccountEvent;
        if (event && event.accountId === accountId && event.action === 'query_finished') {
          localRefreshing = false;
          renderHeader();
          renderBalance();
          scheduleDetailReload();
        } else {
          renderHeader();
          renderBalance();
        }
      }
    }
  });

  function destroy() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    trendSeq += 1;
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    unsubscribe();
    chart.destroy();
  }

  if (!accountId) {
    app.navigate({ name: 'dashboard' });
  } else {
    void loadDetail();
  }

  return {
    updateRoute(nextRoute) {
      if (nextRoute.accountId && nextRoute.accountId !== accountId) {
        accountId = nextRoute.accountId;
        detail = null;
        selectedCurrency = null;
        selectedWindow = null;
        selectedRange = '7d';
        localRefreshing = false;
        void loadDetail();
      }
    },
    destroy,
  };
}
