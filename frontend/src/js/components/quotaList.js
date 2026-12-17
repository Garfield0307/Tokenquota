import { el } from '../utils/dom.js';
import { formatLocalDateTime } from '../utils/time.js';
import {
  formatPercent,
  quotaStatusLabel,
  quotaWindowLabel,
  remainingPercent,
} from '../utils/quota.js';

export function createQuotaList(quota, { variant = 'card' } = {}) {
  const list = el('div', { className: `quota-list quota-list--${variant}` });
  if (!quota || typeof quota !== 'object') {
    list.appendChild(el('p', { className: 'quota-list__empty', text: '暂无配额数据' }));
    return list;
  }
  const windows = Array.isArray(quota.windows) ? quota.windows : [];
  if (variant === 'detail' && (quota.planName || quota.planLevel)) {
    const planParts = [quota.planName, quota.planLevel].filter(Boolean);
    list.appendChild(el('p', { className: 'quota-list__plan', text: planParts.join(' · ') }));
  }
  if (windows.length === 0) {
    list.appendChild(el('p', { className: 'quota-list__empty', text: '暂无套餐窗口数据' }));
    return list;
  }
  for (const window of windows) {
    const remaining = remainingPercent(window);
    const width = remaining === null ? 0 : Math.min(100, Math.max(0, remaining));
    const exhausted = window.status === 'exhausted';
    const row = el('div', {
      className: `quota-window${exhausted ? ' is-exhausted' : ''}`,
      dataset: { windowKey: window.windowKey || '' },
    }, [
      el('div', { className: 'quota-window__head' }, [
        el('span', { className: 'quota-window__label', text: quotaWindowLabel(window) }),
        el('span', { className: 'quota-window__value', text: `剩余 ${formatPercent(remaining)}` }),
      ]),
      el('div', { className: 'quota-window__bar', role: 'presentation' }, [
        el('span', {
          className: 'quota-window__fill',
          style: `width:${width}%`,
        }),
      ]),
      el('div', { className: 'quota-window__meta' }, [
        el('span', { text: `已用 ${formatPercent(window.usedPercent)}` }),
        window.remainingValue
          ? el('span', { text: `剩余额度 ${window.remainingValue}` })
          : null,
        el('span', { text: `状态 ${quotaStatusLabel(window.status)}` }),
        window.resetAt
          ? el('span', {
            text: `重置 ${formatLocalDateTime(window.resetAt, { seconds: false })}`,
            title: formatLocalDateTime(window.resetAt, { seconds: true }),
          })
          : null,
      ]),
    ]);
    list.appendChild(row);
  }
  return list;
}
