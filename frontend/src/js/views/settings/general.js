import { el } from '../../utils/dom.js';
import { errorMessage } from '../../errorCodes.js';
import { validateInterval } from '../../utils/validation.js';
import { createField, createSwitchField, createTextInput } from '../../components/field.js';
import { showToast } from '../../components/toast.js';

export function createGeneralSection({ controller }) {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '常规' }),
    el('p', { className: 'settings-section__description', text: '调整刷新频率、开机自启与窗口关闭行为。' }),
  ]);

  const intervalInput = createTextInput({
    id: 'setting-refresh-interval',
    type: 'text',
    inputMode: 'numeric',
    maxLength: 2,
  });
  const intervalField = createField({
    id: 'setting-refresh-interval',
    label: '自动刷新间隔（分钟）',
    hint: '1–60 的整数，默认 30 分钟；修改后按新间隔重算下次刷新时间。',
    control: intervalInput,
  });

  const autoStart = createSwitchField({
    id: 'setting-auto-start',
    label: '开机自启',
    description: '登录 Windows 时自动启动 TokenQuota（仅当前用户）。',
    onChange: (checked) => {
      void controller.patchSetting('autoStart', checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '保存失败'), { type: 'error' });
        }
      });
    },
  });
  const startMinimized = createSwitchField({
    id: 'setting-start-minimized',
    label: '启动时最小化到托盘',
    description: '仅在开机自启启动时生效。',
    onChange: (checked) => {
      void controller.patchSetting('startMinimized', checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '保存失败'), { type: 'error' });
        }
      });
    },
  });
  const closeToTray = createSwitchField({
    id: 'setting-close-to-tray',
    label: '关闭主窗口时最小化到托盘',
    description: '关闭后应用继续在托盘运行，余额刷新与提醒不中断。',
    onChange: (checked) => {
      void controller.patchSetting('closeToTray', checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '保存失败'), { type: 'error' });
        }
      });
    },
  });

  const proxyRow = el('div', { className: 'settings-readonly' }, [
    el('span', { className: 'field__label', text: '网络代理' }),
    el('span', { className: 'settings-readonly__value', text: '跟随 Windows 系统代理（只读）' }),
    el('span', { className: 'field__hint', text: '应用不提供自定义代理，修改系统代理后在下一次查询生效。' }),
  ]);

  function update(state) {
    const settings = state.settings;
    if (!settings) {
      return;
    }
    if (!controller.isPending('refreshIntervalMinutes') && document.activeElement !== intervalInput) {
      intervalInput.value = String(settings.refreshIntervalMinutes ?? 30);
    }
    if (!controller.isPending('autoStart')) {
      autoStart.setChecked(Boolean(settings.autoStart));
    }
    if (!controller.isPending('startMinimized')) {
      startMinimized.setChecked(Boolean(settings.startMinimized));
    }
    const startDisabled = !settings.autoStart || controller.isPending('autoStart');
    startMinimized.setDisabled(startDisabled);
    startMinimized.setDescription(
      settings.autoStart
        ? '仅在开机自启启动时生效，手动启动始终显示主窗口。'
        : '需先开启「开机自启」后生效。',
    );
    if (!controller.isPending('closeToTray')) {
      closeToTray.setChecked(Boolean(settings.closeToTray));
    }
  }

  intervalInput.addEventListener('change', () => {
    intervalField.clearError();
    const result = validateInterval(intervalInput.value);
    if (!result.ok) {
      intervalField.setError(result.message);
      return;
    }
    const current = controller.getSettingsValue('refreshIntervalMinutes');
    if (current === result.value) {
      intervalInput.value = String(result.value);
      return;
    }
    intervalInput.value = String(result.value);
    void controller.patchSetting('refreshIntervalMinutes', result.value).then((patchResult) => {
      if (!patchResult.ok && !patchResult.stale) {
        intervalField.setError(errorMessage(patchResult.error, '刷新间隔保存失败'));
        showToast(errorMessage(patchResult.error, '刷新间隔保存失败'), { type: 'error' });
        const reverted = controller.getSettingsValue('refreshIntervalMinutes');
        if (reverted !== undefined) {
          intervalInput.value = String(reverted);
        }
      } else {
        intervalField.clearError();
      }
    });
  });

  section.append(
    heading,
    el('div', { className: 'settings-form' }, [
      intervalField.wrapper,
      el('div', { className: 'settings-divider' }),
      autoStart.wrapper,
      startMinimized.wrapper,
      closeToTray.wrapper,
      el('div', { className: 'settings-divider' }),
      proxyRow,
    ]),
  );

  return {
    element: section,
    update,
  };
}
