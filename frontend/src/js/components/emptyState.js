import { el } from '../utils/dom.js';

export function createEmptyState({ title, description, action, className = '' }) {
  return el('div', { className: `empty-state ${className}`.trim() }, [
    el('div', { className: 'empty-state__icon', 'aria-hidden': 'true', text: '◇' }),
    el('h3', { className: 'empty-state__title', text: title }),
    description ? el('p', { className: 'empty-state__description', text: description }) : null,
    action ? el('div', { className: 'empty-state__action' }, [action]) : null,
  ]);
}
