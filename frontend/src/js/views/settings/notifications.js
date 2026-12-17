import { el } from '../../utils/dom.js';
import { errorMessage } from '../../errorCodes.js';
import { normalizeThreshold, validateQuotaAlertPercent } from '../../utils/validation.js';
import { createField, createSwitchField, createTextInput } from '../../components/field.js';
import { createButton } from '../../components/button.js';
import { showToast } from '../../components/toast.js';
import { desktop } from '../../desktop.js';

export function createNotificationsSection({ controller }) {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '通知' }),
    el('p', {
      className: 'settings-section__description',
      text: '仅在自动刷新或凭证异常时发送 Windows 系统通知；手动刷新不发送通知。',
    }),
  ]);

  const makeSwitch = (key, id, label, description) => createSwitchField({
    id,
    label,
    description,
    onChange: (checked) => {
      void controller.patchSetting(key, checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '保存失败'), { type: 'error' });
        }
      });
    },
  });

  const master = makeSwitch('notifMaster', 'setting-notif-master', '通知总开关', '关闭后不再发送任何余额提醒。');
  const lowBalance = makeSwitch('notifLowBalance', 'setting-notif-low', '低余额提醒', '余额跌破对应币种阈值时提醒。');
  const unavailable = makeSwitch(
    'notifBalanceUnavailable',
    'setting-notif-unavailable',
    '余额不足提醒',
    '账户余额不足、暂不可调用 API 时提醒。',
  );
  const queryFailure = makeSwitch(
    'notifQueryFailure',
    'setting-notif-failure',
    '查询失败提醒',
    '网络错误、上游异常或连续自动刷新失败时提醒。',
  );
  const credentialError = makeSwitch(
    'notifCredentialError',
    'setting-notif-credential',
    '凭证异常提醒',
    '本地 API Key 无法解密时立即提醒。',
  );
  const quotaAlert = makeSwitch(
    'quotaAlertEnabled',
    'setting-quota-alert-enabled',
    '套餐额度提醒',
    'M Plan 等套餐窗口的剩余额度低于阈值时提醒，24 小时冷却。',
  );
  const quotaPercentInput = createTextInput({
    id: 'setting-quota-alert-percent',
    inputMode: 'numeric',
    maxLength: 3,
    placeholder: '20',
  });
  const quotaPercentField = createField({
    id: 'setting-quota-alert-percent',
    label: '套餐剩余额度提醒阈值（%）',
    hint: '1–100 的整数；剩余比例 ≤ 阈值时提醒（默认 20%）。',
    control: quotaPercentInput,
  });

  const cnyInput = createTextInput({
    id: 'setting-threshold-cny',
    inputMode: 'decimal',
    maxLength: 16,
    placeholder: '0.00',
  });
  const cnyField = createField({
    id: 'setting-threshold-cny',
    label: 'CNY 低余额阈值（元）',
    hint: '≥ 0 且最多 2 位小数；填 0 或留空表示关闭该币种的低余额提醒。',
    control: cnyInput,
  });
  const usdInput = createTextInput({
    id: 'setting-threshold-usd',
    inputMode: 'decimal',
    maxLength: 16,
    placeholder: '0.00',
  });
  const usdField = createField({
    id: 'setting-threshold-usd',
    label: 'USD 低余额阈值（美元）',
    hint: '≥ 0 且最多 2 位小数；填 0 或留空表示关闭该币种的低余额提醒。',
    control: usdInput,
  });

  function bindThreshold(key, input, field) {
    input.addEventListener('change', () => {
      field.clearError();
      const result = normalizeThreshold(input.value);
      if (!result.ok) {
        field.setError(result.message);
        return;
      }
      input.value = result.value;
      const current = controller.getSettingsValue(key);
      if (String(current ?? '') === result.value) {
        return;
      }
      void controller.patchSetting(key, result.value).then((patchResult) => {
        if (!patchResult.ok && !patchResult.stale) {
          field.setError(errorMessage(patchResult.error, '阈值保存失败'));
          const reverted = controller.getSettingsValue(key);
          if (reverted !== undefined) {
            input.value = String(reverted);
          }
          showToast(errorMessage(patchResult.error, '阈值保存失败'), { type: 'error' });
        } else if (patchResult.ok && !patchResult.stale) {
          const saved = controller.getSettingsValue(key);
          if (saved !== undefined) {
            input.value = String(saved);
          }
        }
      });
    });
  }
  bindThreshold('thresholdCny', cnyInput, cnyField);
  bindThreshold('thresholdUsd', usdInput, usdField);

  quotaPercentInput.addEventListener('change', () => {
    quotaPercentField.clearError();
    const result = validateQuotaAlertPercent(quotaPercentInput.value);
    if (!result.ok) {
      quotaPercentField.setError(result.message);
      return;
    }
    quotaPercentInput.value = String(result.value);
    const current = controller.getSettingsValue('quotaAlertRemainingPercent');
    if (Number(current) === result.value) {
      return;
    }
    void controller.patchSetting('quotaAlertRemainingPercent', result.value).then((patchResult) => {
      if (!patchResult.ok && !patchResult.stale) {
        quotaPercentField.setError(errorMessage(patchResult.error, '阈值保存失败'));
        const reverted = controller.getSettingsValue('quotaAlertRemainingPercent');
        if (reverted !== undefined) {
          quotaPercentInput.value = String(reverted);
        }
      }
    });
  });

  const permissionBlock = el('div', { className: 'settings-notice' }, [
    el('div', { className: 'settings-notice__text' }, [
      el('p', {
        className: 'settings-notice__title',
        text: '系统通知权限',
      }),
      el('p', {
        className: 'settings-notice__description',
        text: 'Windows 通知权限关闭或勿扰模式开启时，应用不会绕过系统限制；可在系统设置中调整。',
      }),
    ]),
    createButton({
      label: '打开系统通知设置',
      variant: 'secondary',
      size: 'sm',
      icon: 'external',
      onClick: () => {
        void desktop.shell.openNotificationSettings().then((result) => {
          if (!result) {
            showToast('桌面能力不可用', { type: 'error' });
          } else if (!result.ok) {
            showToast(result.message || '无法打开 Windows 通知设置', { type: 'error' });
          }
        });
      },
    }),
  ]);

  function update(state) {
    const settings = state.settings;
    if (!settings) {
      return;
    }
    const pairs = [
      ['notifMaster', master],
      ['notifLowBalance', lowBalance],
      ['notifBalanceUnavailable', unavailable],
      ['notifQueryFailure', queryFailure],
      ['notifCredentialError', credentialError],
      ['quotaAlertEnabled', quotaAlert],
    ];
    for (const [key, field] of pairs) {
      if (!controller.isPending(key)) {
        field.setChecked(Boolean(settings[key]));
      }
    }
    if (!controller.isPending('thresholdCny') && document.activeElement !== cnyInput) {
      cnyInput.value = String(settings.thresholdCny ?? '0.00');
    }
    if (!controller.isPending('thresholdUsd') && document.activeElement !== usdInput) {
      usdInput.value = String(settings.thresholdUsd ?? '0.00');
    }
    if (!controller.isPending('quotaAlertRemainingPercent')
      && document.activeElement !== quotaPercentInput) {
      quotaPercentInput.value = String(settings.quotaAlertRemainingPercent ?? 20);
    }
  }

  section.append(
    heading,
    el('div', { className: 'settings-form' }, [
      master.wrapper,
      el('div', { className: 'settings-divider' }),
      lowBalance.wrapper,
      unavailable.wrapper,
      queryFailure.wrapper,
      credentialError.wrapper,
      el('div', { className: 'settings-divider' }),
      el('div', { className: 'settings-grid-2' }, [cnyField.wrapper, usdField.wrapper]),
      quotaAlert.wrapper,
      quotaPercentField.wrapper,
      el('div', { className: 'settings-divider' }),
      permissionBlock,
    ]),
  );

  return {
    element: section,
    update,
  };
}
