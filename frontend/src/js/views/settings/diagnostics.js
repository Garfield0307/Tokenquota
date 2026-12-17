import { el } from '../../utils/dom.js';
import { api } from '../../api.js';
import { errorMessage } from '../../errorCodes.js';
import { formatLocalDateTime } from '../../utils/time.js';
import { createSwitchField } from '../../components/field.js';
import { createButton, setButtonLoading } from '../../components/button.js';
import { confirmDialog } from '../../components/confirm.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { desktop } from '../../desktop.js';

function formatSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '--';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

export function createDiagnosticsSection({ controller }) {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '诊断' }),
    el('p', { className: 'settings-section__description', text: '管理运行日志与导出诊断包，便于排查问题。' }),
  ]);

  let exporting = false;

  const detailedLog = createSwitchField({
    id: 'setting-detailed-log',
    label: '详细日志',
    description: '开启后记录 DEBUG 级别日志；日志自动脱敏，不包含 API Key、账号名、余额或响应体。',
    onChange: (checked) => {
      void controller.patchSetting('detailedLog', checked).then((result) => {
        if (!result.ok && !result.stale) {
          showToast(errorMessage(result.error, '保存失败'), { type: 'error' });
        }
      });
    },
  });

  const openLogButton = createButton({
    label: '打开日志目录',
    variant: 'secondary',
    size: 'sm',
    icon: 'folder',
    onClick: () => {
      void desktop.shell.openLogDir().then((result) => {
        if (!result || !result.ok) {
          showToast((result && result.message) || '无法打开日志目录', { type: 'error' });
        }
      });
    },
  });

  const exportButton = createButton({
    label: '导出诊断包',
    variant: 'secondary',
    size: 'sm',
    icon: 'external',
    onClick: () => {
      void exportDiagnostics();
    },
  });

  function showExportResult(result) {
    let controller = null;
    const content = el('div', { className: 'diagnostics-result' }, [
      el('p', { className: 'diagnostics-result__title', text: '诊断包已导出' }),
      el('dl', { className: 'diagnostics-result__rows' }, [
        el('dt', { text: '文件名' }),
        el('dd', { text: result.fileName || result.path }),
        el('dt', { text: '大小' }),
        el('dd', { text: formatSize(result.sizeBytes) }),
        el('dt', { text: '导出时间' }),
        el('dd', { text: formatLocalDateTime(result.exportedAt, { seconds: true }) }),
      ]),
    ]);
    const closeButton = createButton({
      label: '关闭',
      variant: 'secondary',
      onClick: () => controller.close('close'),
    });
    const showButton = createButton({
      label: '在文件夹中显示',
      variant: 'primary',
      icon: 'folder',
      onClick: () => {
        void desktop.shell.showInFolder(result.path).then((showResult) => {
          if (!showResult || !showResult.ok) {
            showToast((showResult && showResult.message) || '无法在资源管理器中显示诊断包', { type: 'error' });
          }
        });
      },
    });
    controller = openModal({
      title: '导出诊断包',
      content,
      footer: [closeButton, showButton],
      size: 'sm',
    });
  }

  async function exportDiagnostics() {
    if (exporting) {
      return;
    }
    const confirmed = await confirmDialog({
      title: '导出诊断包',
      message: '诊断包将包含最近运行日志与环境信息（应用版本、Windows 版本与架构、数据库结构版本、语言与显示缩放、导出时间）。',
      detail: '不包含账号、余额、API Key、凭证、数据库文件或环境变量。',
      confirmText: '选择保存位置',
    });
    if (!confirmed) {
      return;
    }
    const targetPath = await desktop.dialog.saveFile({
      title: '导出诊断包',
      defaultPath: 'TokenQuota-diagnostics.zip',
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    });
    if (!targetPath) {
      return;
    }
    exporting = true;
    setButtonLoading(exportButton, true, '导出中...');
    try {
      const result = await api.exportDiagnostics(targetPath);
      showExportResult(result);
    } catch (error) {
      showToast(errorMessage(error, '诊断包导出失败'), { type: 'error', duration: 6000 });
    } finally {
      exporting = false;
      setButtonLoading(exportButton, false);
    }
  }

  function update(state) {
    const settings = state.settings;
    if (!settings) {
      return;
    }
    if (!controller.isPending('detailedLog')) {
      detailedLog.setChecked(Boolean(settings.detailedLog));
    }
    exportButton.disabled = exporting;
    openLogButton.disabled = exporting;
  }

  section.append(
    heading,
    el('div', { className: 'settings-form' }, [
      detailedLog.wrapper,
      el('div', { className: 'settings-divider' }),
      el('div', { className: 'settings-inline-actions' }, [openLogButton, exportButton]),
      el('p', {
        className: 'form-note',
        text: '日志单文件最大 10MB，保留 14 天且总容量约 50MB；导出诊断包不包含数据库文件。',
      }),
    ]),
  );

  return {
    element: section,
    update,
  };
}
