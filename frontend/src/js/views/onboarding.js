import { el } from '../utils/dom.js';
import { createButton } from '../components/button.js';
import { createIcon } from '../components/icons.js';
import { openAddAccountModal } from '../components/accountModals.js';
import { store, upsertAccount } from '../store.js';

export function mountOnboarding({ root, app }) {
  const addButton = createButton({
    label: '添加第一个账号',
    variant: 'primary',
    size: 'lg',
    icon: 'plus',
    onClick: () => {
      openAddAccountModal({
        onCreated: (account) => {
          const state = store.getState();
          store.patch({
            accounts: upsertAccount(state.accounts, account),
            accountsLoaded: true,
          });
          app.navigate({ name: 'dashboard' });
          app.refreshSummary().catch(() => {});
          app.refreshAccounts().catch(() => {});
        },
      });
    },
  });

  const illustration = el('div', { className: 'onboarding__illustration', 'aria-hidden': 'true' }, [
    el('span', { className: 'onboarding__orbit onboarding__orbit--one' }),
    el('span', { className: 'onboarding__orbit onboarding__orbit--two' }),
    el('span', { className: 'onboarding__beam onboarding__beam--one' }),
    el('span', { className: 'onboarding__beam onboarding__beam--two' }),
    el('span', { className: 'onboarding__beam onboarding__beam--three' }),
  ]);

  const view = el('section', { className: 'view view--onboarding' }, [
    el('div', { className: 'onboarding' }, [
      el('div', { className: 'onboarding__logo', 'aria-hidden': 'true' }, [
        createIcon('shield', { size: 34 }),
      ]),
      el('p', { className: 'onboarding__eyebrow', text: 'TokenQuota V1' }),
      el('h1', { className: 'onboarding__title', text: 'TokenQuota' }),
      el('p', { className: 'onboarding__subtitle', text: '大模型余额管家' }),
      illustration,
      el('p', {
        className: 'onboarding__description',
        text: '添加第一个账号，开始在一个窗口里查看 DeepSeek、月之暗面 Kimi、阶跃星辰、MiniMax 等平台的余额与套餐额度。',
      }),
      el('div', { className: 'onboarding__actions' }, [addButton]),
      el('p', {
        className: 'onboarding__security',
        text: '仅本地存储 · DPAPI 加密保护 · 不上传任何数据',
      }),
    ]),
  ]);
  root.replaceChildren(view);
  addButton.focus();

  return {
    destroy() {},
  };
}
