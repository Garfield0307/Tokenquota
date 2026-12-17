import { el } from '../utils/dom.js';
import { createIcon } from './icons.js';

export function createButton({
  label,
  variant = 'secondary',
  size = 'md',
  type = 'button',
  onClick,
  disabled = false,
  icon = null,
  ariaLabel,
  title,
  className = '',
  dataset = null,
}) {
  const classes = ['btn', `btn--${variant}`];
  if (size === 'sm') {
    classes.push('btn--sm');
  }
  if (className) {
    classes.push(className);
  }
  const mergedDataset = { defaultLabel: label, ...(dataset || {}) };
  const button = el('button', {
    type,
    className: classes.join(' '),
    disabled,
    'aria-label': ariaLabel || undefined,
    title: title || undefined,
    dataset: mergedDataset,
  });
  if (icon) {
    button.appendChild(createIcon(icon, { size: size === 'sm' ? 14 : 16 }));
  }
  button.appendChild(el('span', { className: 'btn__label', text: label }));
  if (typeof onClick === 'function') {
    button.addEventListener('click', onClick);
  }
  return button;
}

export function setButtonLoading(button, loading, loadingLabel = '处理中...') {
  if (!button) {
    return;
  }
  const labelNode = button.querySelector('.btn__label');
  const defaultLabel = button.dataset.defaultLabel || (labelNode ? labelNode.textContent : '');
  button.classList.toggle('is-loading', Boolean(loading));
  button.disabled = Boolean(loading);
  button.setAttribute('aria-busy', loading ? 'true' : 'false');
  if (labelNode) {
    labelNode.textContent = loading ? loadingLabel : defaultLabel;
  }
}

export function setButtonDisabled(button, disabled) {
  if (button) {
    button.disabled = Boolean(disabled);
  }
}
