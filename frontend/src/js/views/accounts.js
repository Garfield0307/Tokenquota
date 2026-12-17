import { clear, delegate, el } from '../utils/dom.js';
import { api } from '../api.js';
import { ERROR_CODES, errorMessage } from '../errorCodes.js';
import { store, sortAccounts, upsertAccount } from '../store.js';
import { formatLocalDateTime } from '../utils/time.js';
import { createButton } from '../components/button.js';
import { createStatusBadges } from '../components/tag.js';
import { createEmptyState } from '../components/emptyState.js';
import {
  openAddAccountModal,
  openDeleteAccountModal,
  openRenameModal,
  openUpdateKeyModal,
} from '../components/accountModals.js';
import { showToast } from '../components/toast.js';

const ACCOUNT_LIMIT = 20;

export function mountAccounts({ root, app }) {
  let destroyed = false;
  const header = el('div', { className: 'page-head' });
  const tableWrap = el('div', { className: 'accounts-table-wrap' });
  const footer = el('p', { className: 'accounts-footer' });
  const content = el('div', { className: 'accounts-content' });
  const view = el('section', { className: 'view view--accounts' }, [
    header,
    content,
  ]);
  root.replaceChildren(view);

  function renderHeader() {
    clear(header);
    const count = store.getState().accounts.length;
    const addButton = createButton({
      label: '添加账号',
      variant: 'primary',
      icon: 'plus',
      disabled: count >= ACCOUNT_LIMIT,
      onClick: () => {
        if (store.getState().accounts.length >= ACCOUNT_LIMIT) {
          showToast('最多可添加 20 个账号', { type: 'warning' });
          return;
        }
        openAddAccountModal({
          onCreated: (account) => {
            const state = store.getState();
            store.patch({
              accounts: upsertAccount(state.accounts, account),
              accountsLoaded: true,
            });
            app.refreshSummary().catch(() => {});
            app.refreshAccounts().catch(() => {});
          },
        });
      },
    });
    header.append(
      el('div', { className: 'page-head__leading' }, [
        el('div', { className: 'page-head__titles' }, [
          el('h1', { className: 'page-head__title', text: '账号管理' }),
          el('p', {
            className: 'page-head__subtitle',
            text: `最多可添加 ${ACCOUNT_LIMIT} 个账号 · 当前 ${count}/${ACCOUNT_LIMIT}`,
          }),
        ]),
      ]),
      el('div', { className: 'page-head__actions' }, [addButton]),
    );
  }

  function handleToggle(account) {
    const nextEnabled = !account.enabled;
    api.updateAccount(account.id, { enabled: nextEnabled })
      .then((updated) => {
        const state = store.getState();
        store.patch({ accounts: upsertAccount(state.accounts, updated) });
        showToast(nextEnabled ? '账号已启用' : '账号已禁用', { type: 'success' });
        app.refreshSummary().catch(() => {});
        app.refreshAccounts().catch(() => {});
      })
      .catch(async (error) => {
        showToast(errorMessage(error, '操作失败'), { type: 'error' });
        if (error.code === ERROR_CODES.ACCOUNT_NOT_FOUND) {
          app.refreshAccounts().catch(() => {});
        }
      });
  }

  function createRow(account) {
    const disabled = !account.enabled;
    const credentialError = account.credentialStatus === 'decrypt_failed';
    const actions = el('div', { className: 'table-actions' }, [
      el('button', {
        type: 'button',
        className: 'link-button',
        text: '编辑',
        dataset: { action: 'rename', accountId: account.id },
        'aria-label': `修改 ${account.name} 的备注名`,
      }),
      credentialError
        ? el('button', {
          type: 'button',
          className: 'link-button link-button--warning',
          text: '重新录入',
          dataset: { action: 'reenter', accountId: account.id },
          'aria-label': `重新录入 ${account.name} 的 API Key`,
        })
        : el('button', {
          type: 'button',
          className: 'link-button',
          text: '更新 Key',
          dataset: { action: 'key', accountId: account.id },
          'aria-label': `更新 ${account.name} 的 API Key`,
        }),
      el('button', {
        type: 'button',
        className: 'link-button',
        text: disabled ? '启用' : '禁用',
        dataset: { action: 'toggle', accountId: account.id },
        'aria-label': `${disabled ? '启用' : '禁用'}账号 ${account.name}`,
      }),
      el('button', {
        type: 'button',
        className: 'link-button link-button--danger',
        text: '删除',
        dataset: { action: 'delete', accountId: account.id },
        'aria-label': `删除账号 ${account.name}`,
      }),
    ]);
    const row = el('tr', {
      className: `${disabled ? 'is-disabled' : ''}${credentialError ? ' is-credential-error' : ''}`.trim(),
      dataset: { accountId: account.id },
    }, [
      el('td', { className: 'cell-name' }, [
        el('span', { className: 'cell-name__text', text: account.name, title: account.name }),
      ]),
      el('td', {}, [
        el('span', {
          className: 'accounts-table__platform',
          text: account.platformName || account.platform || 'DeepSeek',
        }),
        el('span', {
          className: 'accounts-table__mode',
          text: account.dataModeLabel || (account.dataMode === 'quota' ? '套餐配额' : '钱包余额'),
        }),
      ]),
      el('td', { className: 'cell-mono', text: account.apiKeyMasked || '****' }),
      el('td', {}, [createStatusBadges(account)]),
      el('td', { className: 'cell-time', text: formatLocalDateTime(account.createdAt) }),
      el('td', {}, [actions]),
    ]);
    return row;
  }

  function render() {
    if (destroyed) {
      return;
    }
    const state = store.getState();
    renderHeader();
    const accounts = sortAccounts(state.accounts);
    if (!state.accountsLoaded) {
      content.replaceChildren(el('p', { className: 'page-loading', text: '正在加载账号列表...' }));
      return;
    }
    if (accounts.length === 0) {
      content.replaceChildren(createEmptyState({
        title: '暂无账号',
        description: '添加第一个账号后即可开始查询余额。',
        action: createButton({
          label: '添加第一个账号',
          variant: 'primary',
          icon: 'plus',
          onClick: () => openAddAccountModal({
            onCreated: (account) => {
              const current = store.getState();
              store.patch({
                accounts: upsertAccount(current.accounts, account),
                accountsLoaded: true,
              });
              app.refreshSummary().catch(() => {});
              app.refreshAccounts().catch(() => {});
            },
          }),
        }),
      }));
      return;
    }
    const tbody = el('tbody');
    for (const account of accounts) {
      tbody.appendChild(createRow(account));
    }
    clear(tableWrap);
    tableWrap.appendChild(el('table', { className: 'accounts-table' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: '备注名' }),
          el('th', { text: '平台' }),
          el('th', { text: '脱敏 Key' }),
          el('th', { text: '状态' }),
          el('th', { text: '创建时间' }),
          el('th', { text: '操作' }),
        ]),
      ]),
      tbody,
    ]));
    clear(footer);
    footer.textContent = `最多可添加 ${ACCOUNT_LIMIT} 个账号 · 当前 ${accounts.length}/${ACCOUNT_LIMIT}`;
    content.replaceChildren(tableWrap, footer);

    const focusId = state.ui.focusAccountId;
    if (focusId) {
      const row = Array.from(tbody.querySelectorAll('tr[data-account-id]'))
        .find((item) => item.dataset.accountId === focusId);
      if (row) {
        row.classList.add('is-highlighted');
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      store.patch({ ui: { ...state.ui, focusAccountId: null } });
    }
  }

  const onClick = (event, target) => {
    const action = target.dataset.action;
    const accountId = target.dataset.accountId;
    const account = store.getState().accounts.find((item) => item.id === accountId);
    if (!action || !account) {
      return;
    }
    if (action === 'rename') {
      openRenameModal({
        account,
        onUpdated: (updated) => {
          const state = store.getState();
          store.patch({ accounts: upsertAccount(state.accounts, updated) });
          app.refreshAccounts().catch(() => {});
        },
      });
    } else if (action === 'key' || action === 'reenter') {
      openUpdateKeyModal({
        account,
        onUpdated: (updated) => {
          const state = store.getState();
          if (updated && updated.id) {
            store.patch({ accounts: upsertAccount(state.accounts, updated) });
          }
          app.refreshAccounts().catch(() => {});
          app.refreshSummary().catch(() => {});
        },
      });
    } else if (action === 'toggle') {
      handleToggle(account);
    } else if (action === 'delete') {
      openDeleteAccountModal({
        account,
        onDeleted: () => {
          const state = store.getState();
          store.patch({
            accounts: state.accounts.filter((item) => item.id !== account.id),
          });
          app.refreshSummary().catch(() => {});
          app.refreshAccounts().catch(() => {});
          if (state.ui.route.name === 'detail' && state.ui.route.accountId === account.id) {
            app.navigate({ name: 'dashboard' });
          }
        },
      });
    }
  };

  const stopClick = delegate(view, 'click', '[data-action]', onClick);
  const unsubscribe = store.subscribe((state, changed) => {
    if (changed.includes('accounts') || changed.includes('accountsLoaded') || changed.includes('ui')) {
      render();
    }
  });
  render();

  return {
    updateRoute() {
      render();
    },
    destroy() {
      destroyed = true;
      stopClick();
      unsubscribe();
    },
  };
}
