import { el } from '../utils/dom.js';
import { createButton } from './button.js';
import { openModal } from './modal.js';

export function confirmDialog({
  title,
  message,
  detail = '',
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    let controller = null;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const cancelButton = createButton({
      label: cancelText,
      variant: 'secondary',
      onClick: () => {
        finish(false);
        controller.close('cancel');
      },
    });
    const confirmButton = createButton({
      label: confirmText,
      variant: danger ? 'danger' : 'primary',
      onClick: () => {
        finish(true);
        controller.close('confirm');
      },
    });
    const content = el('div', { className: 'confirm' }, [
      el('p', { className: 'confirm__message', text: message }),
      detail ? el('p', { className: 'confirm__detail', text: detail }) : null,
    ]);
    controller = openModal({
      title,
      content,
      footer: [cancelButton, confirmButton],
      size: 'sm',
      danger,
      onClose: () => finish(false),
    });
    confirmButton.focus();
  });
}
