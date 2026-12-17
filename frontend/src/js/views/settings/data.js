import { clear, el } from '../../utils/dom.js';
import { api } from '../../api.js';
import { errorMessage } from '../../errorCodes.js';
import { store } from '../../store.js';
import { createField, createTextInput } from '../../components/field.js';
import { createButton, setButtonLoading } from '../../components/button.js';
import { confirmDialog } from '../../components/confirm.js';
import { showToast } from '../../components/toast.js';
import { desktop } from '../../desktop.js';

const STAGE_LABELS = Object.freeze({
  stop_services: '停止后台服务',
  stop_logging: '停止日志写入',
  delete_database: '删除数据库文件',
  delete_backups: '删除备份目录',
  delete_logs: '删除日志目录',
});

export function createDataSection() {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '数据' }),
    el('p', { className: 'settings-section__description', text: '管理本地数据目录、恢复默认设置与清除本地数据。' }),
  ]);

  let clearBusy = false;

  const dirInput = createTextInput({ id: 'setting-data-dir' });
  dirInput.readOnly = true;
  const dirField = createField({
    id: 'setting-data-dir',
    label: '数据目录',
    hint: 'V1 数据固定保存在 %LOCALAPPDATA%\\TokenQuota\\，不支持自定义路径。',
    control: dirInput,
  });
  const openDataButton = createButton({
    label: '打开数据目录',
    variant: 'secondary',
    size: 'sm',
    icon: 'folder',
    onClick: () => {
      void desktop.shell.openDataDir().then((result) => {
        if (!result) {
          showToast('桌面能力不可用', { type: 'error' });
        } else if (!result.ok) {
          showToast(result.message || '无法打开数据目录', { type: 'error' });
        }
      });
    },
  });
  const dirRow = el('div', { className: 'settings-inline-action' }, [
    dirField.wrapper,
    el('div', { className: 'settings-inline-action__button' }, [openDataButton]),
  ]);

  const restoreButton = createButton({
    label: '恢复默认设置',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      void restoreDefaults();
    },
  });
  const restoreRow = el('div', { className: 'settings-action-row settings-action-row--danger-zone' }, [
    el('div', { className: 'settings-action-row__text' }, [
      el('span', { className: 'field__label', text: '恢复默认设置' }),
      el('span', {
        className: 'field__hint',
        text: '重置刷新间隔、通知、外观等配置项；不影响账号、余额历史、悬浮窗位置与窗口状态。',
      }),
    ]),
    restoreButton,
  ]);

  const clearButton = createButton({
    label: '清除本地数据',
    variant: 'danger',
    size: 'sm',
    icon: 'trash',
    onClick: () => {
      void confirmClearData();
    },
  });
  const clearRow = el('div', { className: 'settings-action-row settings-action-row--danger-zone' }, [
    el('div', { className: 'settings-action-row__text' }, [
      el('span', { className: 'field__label', text: '清除本地数据' }),
      el('span', {
        className: 'field__hint',
        text: '删除全部账号、余额历史、设置、备份与日志；需要连续两次确认，完成后应用自动重启。',
      }),
    ]),
    clearButton,
  ]);

  const failureNode = el('div', { className: 'settings-failure', role: 'alert', hidden: true });
  const content = el('div', { className: 'settings-form' }, [
    dirRow,
    el('div', { className: 'settings-divider' }),
    restoreRow,
    clearRow,
    failureNode,
  ]);

  function renderFailure(state) {
    const failure = state.ui.clearFailure;
    clear(failureNode);
    if (!failure) {
      failureNode.hidden = true;
      return;
    }
    failureNode.hidden = false;
    const stageLabel = STAGE_LABELS[failure.stage] || '未知阶段';
    const retryButton = createButton({
      label: '重试',
      variant: 'danger',
      size: 'sm',
      disabled: clearBusy,
      onClick: () => {
        void runClearData();
      },
    });
    const openButton = createButton({
      label: '打开数据目录',
      variant: 'secondary',
      size: 'sm',
      icon: 'folder',
      onClick: () => {
        void desktop.shell.openDataDir().then((result) => {
          if (!result || !result.ok) {
            showToast((result && result.message) || '无法打开数据目录', { type: 'error' });
          }
        });
      },
    });
    failureNode.append(
      el('p', {
        className: 'settings-failure__title',
        text: `清除本地数据失败（阶段：${stageLabel}）`,
      }),
      el('p', { className: 'settings-failure__message', text: failure.message || '请重试或先排查文件占用问题。' }),
      el('div', { className: 'settings-failure__actions' }, [retryButton, openButton]),
    );
  }

  async function restoreDefaults() {
    const confirmed = await confirmDialog({
      title: '恢复默认设置',
      message: '确定要将设置恢复为默认值吗？',
      detail: '仅重置常规、通知、外观、悬浮窗等可配置项；不会删除账号与余额历史，也不会重置窗口状态。',
      confirmText: '恢复默认',
    });
    if (!confirmed) {
      return;
    }
    try {
      const settings = await api.resetSettings();
      store.patch({ settings });
      showToast('已恢复默认设置', { type: 'success' });
    } catch (error) {
      showToast(errorMessage(error, '恢复默认设置失败'), { type: 'error' });
    }
  }

  async function confirmClearData() {
    if (clearBusy) {
      return;
    }
    const first = await confirmDialog({
      title: '清除本地数据',
      message: '此操作将删除全部账号、API Key、余额历史、设置、备份与日志。',
      detail: '清除后应用会自动重启并进入初始引导，数据无法恢复。',
      confirmText: '继续',
      danger: true,
    });
    if (!first) {
      return;
    }
    const second = await confirmDialog({
      title: '确认清除本地数据',
      message: '再次确认：将永久删除本机上的全部 TokenQuota 数据。',
      detail: '清除过程中请勿关闭应用；确认后将立即开始清除。',
      confirmText: '确认清除',
      danger: true,
    });
    if (!second) {
      return;
    }
    await runClearData();
  }

  async function runClearData() {
    if (clearBusy) {
      return;
    }
    clearBusy = true;
    const state = store.getState();
    if (state.ui.clearFailure) {
      store.patch({ ui: { ...state.ui, clearFailure: null } });
    }
    setButtonLoading(clearButton, true, '清除中...');
    renderFailure(store.getState());
    try {
      await api.clearData();
      showToast('本地数据已清除，应用即将重启', { type: 'success', duration: 2000 });
      await desktop.app.restart();
    } catch (error) {
      clearBusy = false;
      if (error && error.code === 16003) {
        const current = store.getState();
        store.patch({
          ui: {
            ...current.ui,
            clearFailure: {
              stage: error.data && error.data.stage ? error.data.stage : 'unknown',
              message: errorMessage(error, '清除本地数据失败'),
            },
          },
        });
      } else {
        setButtonLoading(clearButton, false);
        showToast(errorMessage(error, '清除本地数据失败'), { type: 'error' });
      }
    }
  }

  function update(state) {
    const info = state.systemInfo;
    if (document.activeElement !== dirInput) {
      dirInput.value = info && info.dataDir ? info.dataDir : '';
    }
    if (!clearBusy) {
      setButtonLoading(clearButton, false);
    }
    clearButton.disabled = clearBusy;
    restoreButton.disabled = clearBusy;
    renderFailure(state);
  }

  section.append(heading, content);

  return {
    element: section,
    update,
  };
}
