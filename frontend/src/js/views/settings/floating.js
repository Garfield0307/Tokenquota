import { clear, el } from '../../utils/dom.js';
import { errorMessage } from '../../errorCodes.js';
import { createField, createSwitchField } from '../../components/field.js';
import { createButton } from '../../components/button.js';
import { showToast } from '../../components/toast.js';

export function createFloatingSettingsSection({ controller }) {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '悬浮窗' }),
    el('p', { className: 'settings-section__description', text: '设置桌面极简悬浮窗的显示状态与账户。' }),
  ]);

  const visible = createSwitchField({
    id: 'setting-floating-visible',
    label: '显示悬浮窗',
    description: '悬浮窗显示余额或 MiniMax M Plan 套餐窗口剩余额度，始终置顶且不占用任务栏。',
    onChange: (checked) => {
      void controller.patchSetting('floatingVisible', checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '悬浮窗设置保存失败'), { type: 'error' });
        }
      });
    },
  });

  const accountSelect = el('select', { id: 'setting-floating-account', className: 'select' });
  const accountField = createField({
    id: 'setting-floating-account',
    label: '悬浮窗显示账户',
    hint: '自动模式优先选择创建时间最早、已启用、凭证正常且有余额数据的账号；没有余额账号时选择套餐账号。也可手动指定 M Plan 套餐账号。',
    control: accountSelect,
  });
  const autoOption = el('option', { value: 'auto', text: '自动选择' });
  accountSelect.appendChild(autoOption);
  accountSelect.addEventListener('change', () => {
    const value = accountSelect.value;
    void controller.patchSetting('floatingAccount', value).then((result) => {
      if (!result.ok && !result.stale) {
        const reverted = controller.getSettingsValue('floatingAccount');
        if (reverted !== undefined) {
          accountSelect.value = String(reverted);
        }
        showToast(errorMessage(result.error, '显示账户保存失败'), { type: 'error' });
      }
    });
  });

  const resetButton = createButton({
    label: '重置悬浮窗位置',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      void controller.patchSetting('floatingPosition', null).then((result) => {
        if (result.ok && !result.stale) {
          showToast('悬浮窗位置已重置', { type: 'success' });
        } else if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '重置悬浮窗位置失败'), { type: 'error' });
        }
      });
    },
  });
  const resetRow = el('div', { className: 'settings-action-row' }, [
    el('div', { className: 'settings-action-row__text' }, [
      el('span', { className: 'field__label', text: '位置' }),
      el('span', { className: 'field__hint', text: '重置到主显示器工作区右下角，距边缘约 24px。' }),
    ]),
    resetButton,
  ]);
  const hintBlock = el('div', { className: 'settings-notice settings-notice--plain' }, [
    el('p', { className: 'settings-notice__description', text: '操作说明：按住悬浮窗可拖动；双击悬浮窗打开主界面；右键悬浮窗可打开主界面或隐藏。' }),
  ]);

  function renderAccountOptions(state) {
    const settings = state.settings;
    if (!settings) {
      return;
    }
    const accounts = Array.isArray(state.accounts) ? state.accounts : [];
    const available = accounts.filter(
      (account) => account.enabled && account.credentialStatus === 'normal',
    );
    clear(accountSelect);
    accountSelect.appendChild(el('option', { value: 'auto', text: '自动选择' }));
    for (const account of available) {
      const platform = account.platformName || account.platform || 'DeepSeek';
      const mode = account.dataModeLabel || (account.dataMode === 'quota' ? '套餐配额' : '钱包余额');
      accountSelect.appendChild(el('option', {
        value: account.id,
        text: `${account.name}（${platform} · ${mode}）`,
      }));
    }
    const current = settings.floatingAccount || 'auto';
    if (current !== 'auto' && !available.some((account) => account.id === current)) {
      accountSelect.value = 'auto';
    } else {
      accountSelect.value = current;
    }
  }

  function update(state) {
    const settings = state.settings;
    if (!settings) {
      return;
    }
    if (!controller.isPending('floatingVisible')) {
      visible.setChecked(Boolean(settings.floatingVisible));
    }
    if (document.activeElement !== accountSelect) {
      renderAccountOptions(state);
    } else {
      const currentOptions = Array.from(accountSelect.options).map((option) => option.value);
      const needed = Array.isArray(state.accounts)
        ? state.accounts.filter((account) => account.enabled && account.credentialStatus === 'normal').map((account) => account.id)
        : [];
      if (needed.some((id) => !currentOptions.includes(id)) || currentOptions.length - 1 > needed.length) {
        renderAccountOptions(state);
      }
    }
    if (controller.isPending('floatingAccount')) {
      accountSelect.value = String(settings.floatingAccount || 'auto');
    }
  }

  section.append(
    heading,
    el('div', { className: 'settings-form' }, [
      visible.wrapper,
      el('div', { className: 'settings-divider' }),
      accountField.wrapper,
      el('div', { className: 'settings-divider' }),
      resetRow,
      hintBlock,
    ]),
  );

  return {
    element: section,
    update,
  };
}
