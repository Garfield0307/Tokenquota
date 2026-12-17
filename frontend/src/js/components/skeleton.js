import { el } from '../utils/dom.js';

export function createSkeleton({ lines = 3, className = '' } = {}) {
  const wrapper = el('div', { className: `skeleton ${className}`.trim(), 'aria-hidden': 'true' });
  for (let index = 0; index < lines; index += 1) {
    wrapper.appendChild(el('span', {
      className: `skeleton__line${index === 0 ? ' skeleton__line--title' : ''}`,
    }));
  }
  return wrapper;
}
