export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) {
        continue;
      }
      if (key === 'className' || key === 'class') {
        node.className = String(value);
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dataKey, dataValue] of Object.entries(value)) {
          node.dataset[dataKey] = String(dataValue);
        }
      } else if (key === 'on' && typeof value === 'object') {
        for (const [eventName, handler] of Object.entries(value)) {
          if (typeof handler === 'function') {
            node.addEventListener(eventName, handler);
          }
        }
      } else if (key === 'value' || key === 'checked' || key === 'disabled'
        || key === 'hidden' || key === 'selected' || key === 'readOnly') {
        node[key] = value;
      } else if (key === 'htmlFor') {
        node.htmlFor = String(value);
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function appendChildren(parent, children) {
  if (children === undefined || children === null || children === false) {
    return parent;
  }
  if (Array.isArray(children)) {
    for (const child of children) {
      appendChildren(parent, child);
    }
    return parent;
  }
  if (children instanceof Node) {
    parent.appendChild(children);
  } else {
    parent.appendChild(document.createTextNode(String(children)));
  }
  return parent;
}

export function clear(node) {
  if (!node) {
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function setText(node, value) {
  if (node) {
    node.textContent = value === undefined || value === null ? '' : String(value);
  }
}

export function show(node, visible) {
  if (node) {
    node.hidden = !visible;
  }
}

export function replaceChildren(parent, children) {
  clear(parent);
  appendChildren(parent, children);
  return parent;
}

export function delegate(root, eventName, selector, handler) {
  if (!root) {
    return () => {};
  }
  const listener = (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (target && root.contains(target)) {
      handler(event, target);
    }
  };
  root.addEventListener(eventName, listener);
  return () => root.removeEventListener(eventName, listener);
}

export function focusFirst(root) {
  if (!root) {
    return;
  }
  const target = root.querySelector(
    '[autofocus], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  if (target && typeof target.focus === 'function') {
    target.focus();
  }
}
