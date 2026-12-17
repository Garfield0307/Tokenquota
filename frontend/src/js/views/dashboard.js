import { clear, el, replaceChildren } from '../utils/dom.js';
import { api } from '../api.js';
import { ERROR_CODES, errorMessage } from '../errorCodes.js';
import {
  applyRefreshProgress,
  selectManualGlobalRound,
  sortAccounts,
  store,
} from '../store.js';
import { formatCurrencyAmount } from '../utils/money.js';
import { formatLastUpdated, formatLocalDateTime } from '../utils/time.js';
import { createButton } from '../components/button.js';
import { createStatusBadges, statusModifier } from '../components/tag.js';
import { createBalanceList } from '../components/balanceList.js';
import { createQuotaList } from '../components/quotaList.js';
import { createSkeleton } from '../components/skeleton.js';
import { createEmptyState } from '../components/emptyState.js';
import { showToast } from '../components/toast.js';
import {
  openAddAccountModal,
  openUpdateKeyModal,
} from '../components/accountModals.js';

export function mountDashboard({ root, app }) {
  let destroyed = false;
  let localGlobalBusy = false;
  const pendingSingle = new Map();

  const summaryNode = el('section', { className: 'summary surface', 'aria-label': '余额汇总' });
  const grid = el('section', { className: 'account-grid', 'aria-label': '账号列表' });
  const view = el('section', { className: 'view view--dashboard' }, [summaryNode, grid]);
  root.replaceChildren(view);

  const globalButton = createButton({
    label: '刷新全部',
    variant: 'primary',
    icon: 'refresh',
    onClick: () => {
      void handleGlobalRefresh();
    },
  });

  function isAccountRefreshing(account, state) {
    return Boolean(account.isRefreshing)
      || pendingSingle.has(account.id)
      || account.status === 'refreshing'
      || Boolean(
        Object.values(state.refresh.rounds).find(
          (round) => round && round.accountId === account.id && round.status === 'running',
        ),
      );
  }

  function renderSummary(state) {
    clear(summaryNode);
    const summary = state.summary;
    const currenciesNode = el('div', { className: 'summary__currencies' });
    if (!state.summaryLoaded || !summary) {
      currenciesNode.appendChild(createSkeleton({ lines: 2, className: 'summary__skeleton' }));
    } else if (summary.hasData && Array.isArray(summary.currencies) && summary.currencies.length > 0) {
      for (const item of summary.currencies) {
        currenciesNode.appendChild(el('div', { className: 'summary-currency' }, [
          el('span', { className: 'summary-currency__code', text: item.currency }),
          el('span', {
            className: 'summary-currency__amount',
            text: formatCurrencyAmount(item.currency, item.totalBalance),
          }),
        ]));
      }
    } else {
      const stats = summary.stats || {};
      const noEnabled = Number(stats.totalAccounts) > 0 && Number(stats.enabledAccounts) === 0;
      currenciesNode.appendChild(el('div', { className: 'summary__empty' }, [
        el('p', {
          className: 'summary__empty-text',
          text: noEnabled ? '暂无启用账号' : '暂无可用余额数据',
        }),
        noEnabled
          ? el('button', {
            type: 'button',
            className: 'link-button',
            text: '前往账号管理',
            on: { click: () => app.navigate({ name: 'accounts' }) },
          })
          : null,
      ]));
    }

    const stats = summary && summary.stats ? summary.stats : null;
    const statsNode = el('div', { className: 'summary__stats' }, [
      el('div', { className: 'summary-stat' }, [
        el('span', { className: 'summary-stat__label', text: '账号总数' }),
        el('span', { className: 'summary-stat__value', text: stats ? String(stats.totalAccounts) : '--' }),
      ]),
      el('div', { className: 'summary-stat' }, [
        el('span', { className: 'summary-stat__label', text: '已启用' }),
        el('span', { className: 'summary-stat__value', text: stats ? String(stats.enabledAccounts) : '--' }),
      ]),
      el('div', { className: 'summary-stat summary-stat--abnormal' }, [
        el('span', { className: 'summary-stat__label', text: '异常' }),
        el('span', {
          className: `summary-stat__value${stats && Number(stats.abnormalAccounts) > 0 ? ' is-danger' : ''}`,
          text: stats ? String(stats.abnormalAccounts) : '--',
        }),
      ]),
      el('div', { className: 'summary__updated' }, [
        el('span', { className: 'summary-stat__label', text: '最后更新' }),
        el('span', {
          className: 'summary-stat__value summary-stat__value--small',
          text: summary && summary.lastUpdatedAt
            ? formatLastUpdated(summary.lastUpdatedAt)
            : '暂无',
          title: summary && summary.lastUpdatedAt
            ? formatLocalDateTime(summary.lastUpdatedAt, { seconds: true })
            : '',
        }),
      ]),
    ]);

    const actionsNode = el('div', { className: 'summary__actions' }, [globalButton]);
    summaryNode.append(
      currenciesNode,
      statsNode,
      actionsNode,
      el('p', {
        className: 'summary__note',
        text: '汇总仅包含已启用、凭证正常且有查询数据的余额账号；套餐配额账号不参与币种汇总，不进行跨币种折算。',
      }),
    );
    updateGlobalButton(state);
  }

  function updateGlobalButton(state) {
    const round = selectManualGlobalRound(state.refresh);
    const running = Boolean(round) || localGlobalBusy;
    const labelNode = globalButton.querySelector('.btn__label');
    if (labelNode) {
      if (round && Number(round.total) > 0) {
        labelNode.textContent = `刷新中 ${Math.min(round.processed, round.total)}/${round.total}`;
      } else if (running) {
        labelNode.textContent = '刷新中...';
      } else {
        labelNode.textContent = '刷新全部';
      }
    }
    globalButton.disabled = running;
    globalButton.classList.toggle('is-loading', running);
    globalButton.setAttribute('aria-busy', running ? 'true' : 'false');
  }

  function renderCard(account, state) {
    const status = account.status || 'normal';
    const credentialError = status === 'credential_error' || account.credentialStatus === 'decrypt_failed';
    const disabled = status === 'disabled' || account.enabled === false;
    const refreshing = isAccountRefreshing(account, state);
    const card = el('article', {
      className: [
        'account-card',
        `account-card--${statusModifier(status)}`,
        disabled ? 'is-disabled' : '',
        refreshing ? 'is-refreshing' : '',
      ].filter(Boolean).join(' '),
      dataset: { accountId: account.id },
      role: 'link',
      tabindex: '0',
      'aria-label': `查看账号 ${account.name} 的详情`,
    });

    const platformLabel = account.platformName || account.platform || 'DeepSeek';
    const modeLabel = account.dataModeLabel || (account.dataMode === 'quota' ? '套餐配额' : '钱包余额');
    card.appendChild(el('header', { className: 'account-card__header' }, [
      el('div', { className: 'account-card__identity' }, [
        el('h2', { className: 'account-card__name', text: account.name, title: account.name }),
        el('span', {
          className: 'account-card__platform',
          text: `${platformLabel} · ${modeLabel} · ${account.apiKeyMasked || '****'}`,
        }),
      ]),
      createStatusBadges(account),
    ]));

    const body = el('div', { className: 'account-card__body' });
    const snapshot = account.latestSnapshot;
    const isQuota = account.dataMode === 'quota';

    if (credentialError) {
      body.appendChild(el('div', { className: 'account-card__message account-card__message--danger' }, [
        el('p', { text: '凭证异常，请重新录入' }),
        createButton({
          label: '重新录入',
          variant: 'secondary',
          size: 'sm',
          icon: 'key',
          disabled: refreshing,
          dataset: { action: 'reenter', accountId: account.id },
        }),
      ]));
    } else if (refreshing) {
      body.appendChild(createSkeleton({ lines: 3, className: 'account-card__skeleton' }));
    } else if (status === 'never_success') {
      body.appendChild(el('div', { className: 'account-card__message account-card__message--danger' }, [
        el('p', {
          text: account.lastErrorMessage
            || (isQuota ? '查询失败，尚未获取到配额数据' : '查询失败，尚未获取到余额数据'),
        }),
      ]));
    } else if (isQuota) {
      body.appendChild(createQuotaList(account.latestQuota, { variant: 'card' }));
    } else {
      body.appendChild(createBalanceList(snapshot ? snapshot.balances : []));
    }

    if (status === 'update_failed') {
      body.appendChild(el('p', {
        className: 'account-card__alert account-card__alert--danger',
        text: account.lastErrorMessage ? `更新失败：${account.lastErrorMessage}` : '更新失败，当前展示最近一次成功数据',
      }));
    } else if (status === 'balance_unavailable') {
      body.appendChild(el('p', {
        className: 'account-card__alert account-card__alert--warning',
        text: '余额不足，暂不可调用',
      }));
    } else if (status === 'disabled') {
      body.appendChild(el('p', {
        className: 'account-card__alert',
        text: isQuota ? '已禁用，不参与配额查询' : '已禁用，不参与余额查询',
      }));
    }
    card.appendChild(body);

    const fetchedAt = account.latestFetchedAt || (snapshot && snapshot.fetchedAt);
    const updatedText = fetchedAt
      ? `更新于 ${formatLastUpdated(fetchedAt)}`
      : account.lastSuccessAt
        ? `更新于 ${formatLastUpdated(account.lastSuccessAt)}`
        : '暂无成功查询';
    const footer = el('footer', { className: 'account-card__footer' }, [
      el('span', {
        className: 'account-card__updated',
        text: updatedText,
        title: fetchedAt
          ? formatLocalDateTime(fetchedAt, { seconds: true })
          : '',
      }),
    ]);
    if (credentialError) {
      footer.appendChild(el('span', { className: 'account-card__action-spacer' }));
    } else {
      const retry = status === 'update_failed' || status === 'never_success';
      const refreshButton = createButton({
        label: refreshing ? '刷新中' : retry ? '重试' : '刷新',
        variant: 'secondary',
        size: 'sm',
        icon: refreshing ? null : 'refresh',
        disabled: disabled || refreshing,
        className: refreshing ? 'is-loading' : '',
        ariaLabel: `刷新账号 ${account.name}`,
        dataset: { action: 'refresh', accountId: account.id },
      });
      if (refreshing) {
        refreshButton.setAttribute('aria-busy', 'true');
      }
      footer.appendChild(refreshButton);
    }
    card.appendChild(footer);
    return card;
  }

  function renderCards() {
    if (destroyed) {
      return;
    }
    const state = store.getState();
    if (!state.accountsLoaded) {
      replaceChildren(grid, createSkeleton({ lines: 3, className: 'account-grid__skeleton' }));
      return;
    }
    const accounts = sortAccounts(state.accounts);
    if (accounts.length === 0) {
      replaceChildren(grid, createEmptyState({
        title: '暂无账号',
        description: '添加第一个账号开始使用 TokenQuota。',
        action: createButton({
          label: '添加第一个账号',
          variant: 'primary',
          icon: 'plus',
          onClick: () => openAddAccountModal({
            onCreated: () => {
              app.navigate({ name: 'dashboard' });
              app.refreshAccounts().catch(() => {});
              app.refreshSummary().catch(() => {});
            },
          }),
        }),
      }));
      return;
    }
    clear(grid);
    for (const account of accounts) {
      grid.appendChild(renderCard(account, state));
    }
  }

  function renderAll() {
    if (destroyed) {
      return;
    }
    const state = store.getState();
    renderSummary(state);
    renderCards();
  }

  function handleRefreshError(error, fallback) {
    const code = error && error.code;
    let type = 'error';
    if (code === ERROR_CODES.REFRESH_IN_PROGRESS || code === ERROR_CODES.NO_REFRESH_CANDIDATE) {
      type = 'info';
    } else if (code === ERROR_CODES.REFRESH_TOO_SOON) {
      type = 'warning';
    }
    showToast(errorMessage(error, fallback), { type });
  }

  async function handleGlobalRefresh() {
    const state = store.getState();
    if (localGlobalBusy || selectManualGlobalRound(state.refresh)) {
      showToast('刷新正在进行中，请稍候', { type: 'info' });
      return;
    }
    localGlobalBusy = true;
    renderAll();
    try {
      const round = await api.refreshAll();
      if (round && round.roundId) {
        const current = store.getState().refresh;
        const finished = current.lastCompletedRoundId === round.roundId
          || (current.lastResult && current.lastResult.roundId === round.roundId);
        if (!finished) {
          store.patch({ refresh: applyRefreshProgress(current, round) });
        }
      }
    } catch (error) {
      handleRefreshError(error, '刷新失败');
      if (error && error.code === ERROR_CODES.REFRESH_IN_PROGRESS) {
        app.refreshStatus().catch(() => {});
      }
    } finally {
      localGlobalBusy = false;
      renderAll();
    }
  }

  async function handleSingleRefresh(account) {
    if (!account) {
      return;
    }
    const state = store.getState();
    if (isAccountRefreshing(account, state)) {
      showToast('正在刷新中，请稍候', { type: 'info' });
      return;
    }
    if (!account.enabled || account.credentialStatus !== 'normal') {
      if (account.credentialStatus === 'decrypt_failed') {
        showToast('凭证异常，请重新录入 API Key', { type: 'warning' });
      } else {
        showToast('账号已禁用，无法刷新', { type: 'warning' });
      }
      return;
    }
    pendingSingle.set(account.id, null);
    renderCards();
    try {
      const round = await api.refreshAccount(account.id);
      const roundId = round && round.roundId ? round.roundId : null;
      const current = store.getState().refresh;
      const finished = roundId && (
        current.lastCompletedRoundId === roundId
        || (current.lastResult && current.lastResult.roundId === roundId)
      );
      if (roundId && !finished) {
        pendingSingle.set(account.id, roundId);
      } else {
        pendingSingle.delete(account.id);
      }
    } catch (error) {
      pendingSingle.delete(account.id);
      handleRefreshError(error, '刷新失败');
      if (error && error.code === ERROR_CODES.REFRESH_IN_PROGRESS) {
        app.refreshStatus().catch(() => {});
      }
      if (error && [
        ERROR_CODES.ACCOUNT_NOT_FOUND,
        ERROR_CODES.ACCOUNT_DISABLED,
        ERROR_CODES.CREDENTIAL_ABNORMAL,
      ].includes(error.code)) {
        app.refreshAccounts().catch(() => {});
      }
    } finally {
      if (!destroyed) {
        renderCards();
      }
    }
  }

  function handleGridClick(event) {
    const actionTarget = event.target instanceof Element
      ? event.target.closest('[data-action]')
      : null;
    if (actionTarget) {
      event.stopPropagation();
      const action = actionTarget.dataset.action;
      const accountId = actionTarget.dataset.accountId;
      const account = store.getState().accounts.find((item) => item.id === accountId);
      if (!account) {
        return;
      }
      if (action === 'refresh') {
        void handleSingleRefresh(account);
      } else if (action === 'reenter') {
        openUpdateKeyModal({
          account,
          onUpdated: () => {
            app.refreshAccounts().catch(() => {});
            app.refreshSummary().catch(() => {});
          },
        });
      }
      return;
    }
    const card = event.target instanceof Element ? event.target.closest('.account-card') : null;
    if (card && card.dataset.accountId) {
      app.navigate({ name: 'detail', accountId: card.dataset.accountId });
    }
  }

  function handleGridKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('button')) {
      return;
    }
    const card = target.closest('.account-card');
    if (card && card.dataset.accountId) {
      event.preventDefault();
      app.navigate({ name: 'detail', accountId: card.dataset.accountId });
    }
  }

  grid.addEventListener('click', handleGridClick);
  grid.addEventListener('keydown', handleGridKeydown);

  const unsubscribe = store.subscribe((state, changed) => {
    if (destroyed) {
      return;
    }
    if (changed.includes('accounts') && state.ui.lastAccountEvent) {
      const event = state.ui.lastAccountEvent;
      if (pendingSingle.has(event.accountId)
        && (event.action === 'query_finished' || event.action === 'deleted')) {
        pendingSingle.delete(event.accountId);
      }
    }
    if (changed.includes('refresh')) {
      for (const [accountId, roundId] of pendingSingle.entries()) {
        if (!roundId) {
          continue;
        }
        if (roundId === state.refresh.lastCompletedRoundId
          || (state.refresh.lastResult && state.refresh.lastResult.roundId === roundId)) {
          pendingSingle.delete(accountId);
        }
      }
    }
    if (changed.includes('summary') || changed.includes('summaryLoaded')) {
      renderSummary(state);
    }
    if (changed.includes('accounts') || changed.includes('accountsLoaded')
      || changed.includes('refresh') || changed.includes('ui')) {
      renderSummary(state);
      renderCards();
    }
  });

  renderAll();

  return {
    updateRoute() {
      renderAll();
    },
    destroy() {
      destroyed = true;
      unsubscribe();
      grid.removeEventListener('click', handleGridClick);
      grid.removeEventListener('keydown', handleGridKeydown);
    },
  };
}
