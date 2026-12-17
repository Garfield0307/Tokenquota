import { el } from '../utils/dom.js';
import { createIcon } from './icons.js';

const MAX_TOASTS = 4;

function getContainer() {
  let container = document.querySelector('[data-toast-root]');
  if (!container) {
    container = el('div', {
      className: 'toast-stack',
      'data-toast-root': '',
      'aria-live': 'polite',
      'aria-atomic': 'false',
    });
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, { type = 'info', duration = 4500 } = {}) {
  if (typeof document === 'undefined') {
    return () => {};
  }
  const container = getContainer();
  while (container.children.length >= MAX_TOASTS) {
    container.removeChild(container.firstElementChild);
  }
  const text = String(message || '');
  const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  let removeTimer = null;
  let removed = false;
  const remove = () => {
    if (removed) {
      return;
    }
    removed = true;
    if (removeTimer) {
      clearTimeout(removeTimer);
      removeTimer = null;
    }
    if (node.parentNode) {
      node.parentNode.removeChild(node);
    }
  };
  const closeButton = el('button', {
    type: 'button',
    className: 'toast__close',
    'aria-label': '关闭提示',
    on: { click: remove },
  }, [createIcon('close', { size: 14 })]);
  const node = el('div', {
    className: `toast toast--${type}`,
    role: type === 'error' ? 'alert' : 'status',
  }, [
    createIcon(iconName, { size: 16 }),
    el('span', { className: 'toast__message', text }),
    closeButton,
  ]);
  container.appendChild(node);
  if (duration > 0) {
    removeTimer = setTimeout(remove, duration);
  }
  return remove;
}

export function clearToasts() {
  const container = document.querySelector('[data-toast-root]');
  if (container) {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }
}
