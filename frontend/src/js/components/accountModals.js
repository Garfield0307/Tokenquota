import { el } from '../utils/dom.js';
import { createButton, setButtonLoading } from './button.js';
import { createField, createTextInput } from './field.js';
import { createIcon } from './icons.js';
import { openModal } from './modal.js';
import { showToast } from './toast.js';
import { api } from '../api.js';
import { errorMessage, fieldErrorsOf } from '../errorCodes.js';
import { store } from '../store.js';
import {
  validateAccountName,
  validateApiKey,
} from '../utils/validation.js';

const FALLBACK_PLATFORM = Object.freeze({
  platformId: 'deepseek',
  displayName: 'DeepSeek',
  dataMode: 'balance',
  modeLabel: '钱包余额',
  credentialLabel: 'API Key',
  credentialHint: '仅保存在本机，使用 Windows DPAPI 加密；保存前会先验证有效性。',
  credentialPlaceholder: 'sk-...',
  warning: null,
});

function setFieldText(field, { label, hint }) {
  if (label) {
    const labelNode = field.wrapper.querySelector('.field__label');
    if (labelNode) {
      labelNode.textContent = label;
    }
  }
  if (hint) {
    const hintNode = field.wrapper.querySelector('.field__hint');
    if (hintNode) {
      hintNode.textContent = hint;
    }
  }
}

function platformOptions() {
  const platforms = store.getState().platforms;
  if (Array.isArray(platforms) && platforms.length > 0) {
    return platforms;
  }
  return [FALLBACK_PLATFORM];
}

function attachPasswordToggle(field, input) {
  const group = el('div', { className: 'input-affix' });
  field.wrapper.insertBefore(group, input);
  group.appendChild(input);
  const toggle = el('button', {
    type: 'button',
    className: 'input-affix__button',
    'aria-label': '显示 API Key',
    on: {
      click: () => {
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        toggle.setAttribute('aria-label', reveal ? '隐藏 API Key' : '显示 API Key');
        toggle.replaceChildren(createIcon(reveal ? 'eyeOff' : 'eye', { size: 16 }));
        input.focus();
      },
    },
  }, [createIcon('eye', { size: 16 })]);
  group.appendChild(toggle);
}

function bindEnterSubmit(inputs, submit) {
  for (const input of inputs) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    });
  }
}

function showFieldErrors(error, fieldsMap, controller) {
  let mapped = false;
  for (const item of fieldErrorsOf(error)) {
    const field = fieldsMap[item.field];
    if (field && typeof field.setError === 'function') {
      field.setError(item.message);
      mapped = true;
    }
  }
  if (!mapped) {
    controller.setError(errorMessage(error));
  } else {
    controller.setError('');
  }
}

function clearErrors(fieldsMap, controller) {
  controller.setError('');
  for (const field of Object.values(fieldsMap)) {
    if (field && typeof field.clearError === 'function') {
      field.clearError();
    }
  }
}

function createKeyField(id, label, hint) {
  const input = createTextInput({
    id,
    type: 'password',
    placeholder: 'sk-...',
    maxLength: 200,
    autocomplete: 'new-password',
  });
  const field = createField({ id, label, hint, control: input });
  attachPasswordToggle(field, input);
  return { field, input };
}

export function openAddAccountModal({ onCreated } = {}) {
  let controller = null;
  let busy = false;
  const platformList = platformOptions();
  const platformSelect = el('select', { id: 'add-account-platform', className: 'select' });
  for (const info of platformList) {
    platformSelect.appendChild(el('option', {
      value: `${info.platformId}:${info.dataMode}`,
      text: `${info.displayName} · ${info.modeLabel}`,
    }));
  }
  const defaultValue = `${FALLBACK_PLATFORM.platformId}:${FALLBACK_PLATFORM.dataMode}`;
  if (Array.from(platformSelect.options).some((option) => option.value === defaultValue)) {
    platformSelect.value = defaultValue;
  }
  const platformField = createField({
    id: 'add-account-platform',
    label: '平台与账户类型',
    hint: '选择要查询余额或套餐配额的服务平台；不同账户类型使用各自的凭据。',
    control: platformSelect,
  });
  const key = createKeyField(
    'add-account-key',
    'API Key',
    '仅保存在本机，使用 Windows DPAPI 加密；保存前会先验证有效性。',
  );
  const nameInput = createTextInput({
    id: 'add-account-name',
    placeholder: '留空将自动命名（例如：DeepSeek 账号 1）',
    maxLength: 30,
  });
  const nameField = createField({
    id: 'add-account-name',
    label: '备注名（选填）',
    hint: '1–30 个字符。',
    control: nameInput,
  });
  const warningNode = el('p', { className: 'form-note form-note--warning', hidden: true });
  const content = el('div', { className: 'form' }, [
    platformField.wrapper,
    key.field.wrapper,
    nameField.wrapper,
    warningNode,
    el('p', { className: 'form-note', text: '同一平台相同账户类型下，API Key 不可重复；所有凭据仅保存在本机。' }),
  ]);
  const cancelButton = createButton({
    label: '取消',
    variant: 'secondary',
    onClick: () => {
      if (!busy) {
        controller.close('cancel');
      }
    },
  });
  const submitButton = createButton({
    label: '保存',
    variant: 'primary',
    onClick: () => {
      void submit();
    },
  });
  controller = openModal({
    title: '添加账号',
    content,
    footer: [cancelButton, submitButton],
    size: 'md',
  });
  const fields = { apiKey: key.field, name: nameField, platform: platformField, dataMode: platformField };
  bindEnterSubmit([key.input, nameInput], submit);

  function selectedPlatform() {
    const value = platformSelect.value;
    return platformList.find((info) => `${info.platformId}:${info.dataMode}` === value)
      || platformList[0];
  }

  function applyPlatform() {
    const info = selectedPlatform();
    if (!info) {
      return;
    }
    setFieldText(key.field, {
      label: info.credentialLabel || 'API Key',
      hint: info.credentialHint || '仅保存在本机，使用 Windows DPAPI 加密；保存前会先验证有效性。',
    });
    key.input.placeholder = info.credentialPlaceholder || 'sk-...';
    nameInput.placeholder = `留空将自动命名（例如：${info.displayName} ${info.modeLabel} 账号 1）`;
    warningNode.textContent = info.warning || '';
    warningNode.hidden = !info.warning;
  }
  platformSelect.addEventListener('change', () => {
    applyPlatform();
  });
  applyPlatform();

  async function submit() {
    if (busy) {
      return;
    }
    clearErrors(fields, controller);
    const keyResult = validateApiKey(key.input.value);
    if (!keyResult.ok) {
      key.field.setError(keyResult.message);
      key.input.focus();
      return;
    }
    const nameResult = validateAccountName(nameInput.value, { allowEmpty: true });
    if (!nameResult.ok) {
      nameField.setError(nameResult.message);
      nameInput.focus();
      return;
    }
    const info = selectedPlatform();
    busy = true;
    controller.setBusy(true);
    setButtonLoading(submitButton, true, '验证并保存中...');
    cancelButton.disabled = true;
    try {
      const account = await api.createAccount({
        apiKey: keyResult.value,
        name: nameResult.value,
        platform: info.platformId,
        dataMode: info.dataMode,
      });
      showToast('账号添加成功', { type: 'success' });
      controller.close('created');
      if (typeof onCreated === 'function') {
        onCreated(account);
      }
    } catch (error) {
      showFieldErrors(error, fields, controller);
    } finally {
      busy = false;
      if (!controller.isClosed()) {
        setButtonLoading(submitButton, false);
        cancelButton.disabled = false;
        controller.setBusy(false);
      }
    }
  }

  platformSelect.focus();
  return controller;
}

export function openUpdateKeyModal({ account, onUpdated } = {}) {
  let controller = null;
  let busy = false;
  const isRecovery = account && account.credentialStatus === 'decrypt_failed';
  const key = createKeyField(
    'update-account-key',
    '新的 API Key',
    '校验通过后替换原 Key；校验失败时保留原 Key 不变。',
  );
  const content = el('div', { className: 'form' }, [
    account && account.name
      ? el('p', {
        className: 'form-note',
        text: `账号：${account.name}（${account.platformName || account.platform || ''} · ${account.dataModeLabel || ''}）`,
      })
      : null,
    key.field.wrapper,
    el('p', { className: 'form-note', text: '校验失败将保留原 Key，不会修改现有账号配置。' }),
  ]);
  const cancelButton = createButton({
    label: '取消',
    variant: 'secondary',
    onClick: () => {
      if (!busy) {
        controller.close('cancel');
      }
    },
  });
  const submitButton = createButton({
    label: isRecovery ? '重新录入' : '确认更新',
    variant: 'primary',
    onClick: () => {
      void submit();
    },
  });
  controller = openModal({
    title: isRecovery ? '重新录入 API Key' : '更新 API Key',
    content,
    footer: [cancelButton, submitButton],
    size: 'md',
  });
  const fields = { apiKey: key.field };
  bindEnterSubmit([key.input], submit);

  async function submit() {
    if (busy) {
      return;
    }
    clearErrors(fields, controller);
    const result = validateApiKey(key.input.value);
    if (!result.ok) {
      key.field.setError(result.message);
      key.input.focus();
      return;
    }
    busy = true;
    controller.setBusy(true);
    setButtonLoading(submitButton, true, '验证中...');
    cancelButton.disabled = true;
    try {
      const updated = await api.updateAccountKey(account.id, result.value);
      showToast('API Key 已更新', { type: 'success' });
      controller.close('updated');
      if (typeof onUpdated === 'function') {
        onUpdated(updated);
      }
    } catch (error) {
      showFieldErrors(error, fields, controller);
    } finally {
      busy = false;
      if (!controller.isClosed()) {
        setButtonLoading(submitButton, false);
        cancelButton.disabled = false;
        controller.setBusy(false);
      }
    }
  }

  key.input.focus();
  return controller;
}

export function openRenameModal({ account, onUpdated } = {}) {
  let controller = null;
  let busy = false;
  const nameInput = createTextInput({
    id: 'rename-account-name',
    value: account ? account.name : '',
    maxLength: 30,
    placeholder: '请输入备注名',
  });
  const nameField = createField({
    id: 'rename-account-name',
    label: '备注名',
    hint: '1–30 个字符。',
    control: nameInput,
  });
  const content = el('div', { className: 'form' }, [nameField.wrapper]);
  const cancelButton = createButton({
    label: '取消',
    variant: 'secondary',
    onClick: () => {
      if (!busy) {
        controller.close('cancel');
      }
    },
  });
  const submitButton = createButton({
    label: '保存',
    variant: 'primary',
    onClick: () => {
      void submit();
    },
  });
  controller = openModal({
    title: '修改备注名',
    content,
    footer: [cancelButton, submitButton],
    size: 'sm',
  });
  const fields = { name: nameField };
  bindEnterSubmit([nameInput], submit);

  async function submit() {
    if (busy) {
      return;
    }
    clearErrors(fields, controller);
    const result = validateAccountName(nameInput.value, { allowEmpty: false });
    if (!result.ok) {
      nameField.setError(result.message);
      nameInput.focus();
      return;
    }
    busy = true;
    controller.setBusy(true);
    setButtonLoading(submitButton, true, '保存中...');
    cancelButton.disabled = true;
    try {
      const updated = await api.updateAccount(account.id, { name: result.value });
      showToast('备注名已更新', { type: 'success' });
      controller.close('updated');
      if (typeof onUpdated === 'function') {
        onUpdated(updated);
      }
    } catch (error) {
      showFieldErrors(error, fields, controller);
    } finally {
      busy = false;
      if (!controller.isClosed()) {
        setButtonLoading(submitButton, false);
        cancelButton.disabled = false;
        controller.setBusy(false);
      }
    }
  }

  nameInput.focus();
  nameInput.select();
  return controller;
}

export function openDeleteAccountModal({ account, onDeleted } = {}) {
  let controller = null;
  let busy = false;
  const content = el('div', { className: 'confirm' }, [
    el('p', {
      className: 'confirm__message',
      text: `确定要删除账号「${account ? account.name : ''}」吗？`,
    }),
    el('p', {
      className: 'confirm__detail',
      text: '删除后该账号的余额或配额历史将一并删除，且不可恢复。',
    }),
  ]);
  const cancelButton = createButton({
    label: '取消',
    variant: 'secondary',
    onClick: () => {
      if (!busy) {
        controller.close('cancel');
      }
    },
  });
  const submitButton = createButton({
    label: '确认删除',
    variant: 'danger',
    onClick: () => {
      void submit();
    },
  });
  controller = openModal({
    title: '删除账号',
    content,
    footer: [cancelButton, submitButton],
    size: 'sm',
    danger: true,
  });

  async function submit() {
    if (busy) {
      return;
    }
    busy = true;
    controller.setBusy(true);
    controller.setError('');
    setButtonLoading(submitButton, true, '删除中...');
    cancelButton.disabled = true;
    try {
      await api.deleteAccount(account.id);
      showToast('账号已删除', { type: 'success' });
      controller.close('deleted');
      if (typeof onDeleted === 'function') {
        onDeleted(account);
      }
    } catch (error) {
      controller.setError(errorMessage(error));
    } finally {
      busy = false;
      if (!controller.isClosed()) {
        setButtonLoading(submitButton, false);
        cancelButton.disabled = false;
        controller.setBusy(false);
      }
    }
  }

  cancelButton.focus();
  return controller;
}
