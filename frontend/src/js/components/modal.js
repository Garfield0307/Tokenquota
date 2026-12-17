import { el } from '../utils/dom.js';
import { createIcon } from './icons.js';

const stack = [];
let sequence = 0;

function focusableIn(container) {
  return Array.from(container.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )).filter((node) => !node.hidden);
}

export function openModal({
  title,
  content,
  footer,
  size = 'md',
  danger = false,
  closeOnOverlay = true,
  onClose,
}) {
  const previousFocus = document.activeElement;
  const titleId = `modal-title-${++sequence}`;
  const closeButton = el('button', {
    type: 'button',
    className: 'modal__close',
    'aria-label': '关闭',
  }, [createIcon('close', { size: 16 })]);
  const body = el('div', { className: 'modal__body' });
  if (content !== undefined && content !== null) {
    if (content instanceof Node) {
      body.appendChild(content);
    } else {
      body.appendChild(document.createTextNode(String(content)));
    }
  }
  const errorNode = el('p', { className: 'form-error', role: 'alert', hidden: true });
  body.insertBefore(errorNode, body.firstChild);
  const footerNode = el('div', { className: 'modal__footer' });
  if (footer !== undefined && footer !== null) {
    if (Array.isArray(footer)) {
      footerNode.append(...footer);
    } else if (footer instanceof Node) {
      footerNode.appendChild(footer);
    }
  }
  const dialog = el('div', {
    className: `modal modal--${size}${danger ? ' modal--danger' : ''}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  }, [
    el('div', { className: 'modal__header' }, [
      el('h2', { className: 'modal__title', id: titleId, text: title }),
      closeButton,
    ]),
    body,
    footerNode.childNodes.length > 0 ? footerNode : null,
  ]);
  const overlay = el('div', { className: 'modal-overlay' }, [dialog]);
  let busy = false;
  let closed = false;

  const controller = {
    overlay,
    dialog,
    body,
    footer: footerNode,
    close(reason = 'close') {
      if (closed) {
        return;
      }
      closed = true;
      overlay.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      const index = stack.indexOf(controller);
      if (index >= 0) {
        stack.splice(index, 1);
      }
      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
      if (typeof onClose === 'function') {
        onClose(reason);
      }
    },
    setBusy(nextBusy) {
      busy = Boolean(nextBusy);
      dialog.classList.toggle('is-busy', busy);
      closeButton.disabled = busy;
    },
    setError(message) {
      if (!message) {
        errorNode.textContent = '';
        errorNode.hidden = true;
        return;
      }
      errorNode.textContent = String(message);
      errorNode.hidden = false;
    },
    isClosed() {
      return closed;
    },
  };

  function onKeyDown(event) {
    if (stack[stack.length - 1] !== controller) {
      return;
    }
    if (event.key === 'Escape') {
      if (!busy && closeOnOverlay) {
        event.preventDefault();
        controller.close('escape');
      }
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const focusable = focusableIn(dialog);
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  closeButton.addEventListener('click', () => {
    if (!busy) {
      controller.close('close-button');
    }
  });
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay && closeOnOverlay && !busy) {
      controller.close('overlay');
    }
  });
  overlay.addEventListener('keydown', onKeyDown);
  stack.push(controller);
  document.body.appendChild(overlay);

  const firstFocusable = focusableIn(dialog);
  if (firstFocusable.length > 0) {
    firstFocusable[0].focus();
  } else {
    dialog.focus();
  }
  return controller;
}

export function closeAllModals() {
  for (const controller of [...stack].reverse()) {
    controller.close('reset');
  }
}
