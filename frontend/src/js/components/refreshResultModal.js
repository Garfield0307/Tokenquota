import { el } from '../utils/dom.js';
import { createButton } from './button.js';
import { openModal } from './modal.js';
import { formatLocalDateTime } from '../utils/time.js';

const SKIP_REASON_LABELS = Object.freeze({
  too_soon: '距离上次查询不足 30 秒',
});

function createDetailSection(title, count, items, renderItem) {
  const details = el('details', { className: 'result-details' }, [
    el('summary', { className: 'result-details__summary', text: `${title}（${count}）` }),
  ]);
  const list = el('ul', { className: 'result-details__list' });
  for (const item of items) {
    list.appendChild(el('li', { className: 'result-details__item', text: renderItem(item) }));
  }
  details.appendChild(list);
  return details;
}

export function openRefreshResultModal(result) {
  const success = Number(result.success) || 0;
  const failed = Number(result.failed) || 0;
  const skipped = Number(result.skipped) || 0;
  const content = el('div', { className: 'refresh-result' }, [
    el('div', { className: 'refresh-result__stats' }, [
      el('div', { className: 'refresh-result__stat refresh-result__stat--success' }, [
        el('span', { className: 'refresh-result__value', text: String(success) }),
        el('span', { className: 'refresh-result__label', text: '成功' }),
      ]),
      el('div', { className: 'refresh-result__stat refresh-result__stat--danger' }, [
        el('span', { className: 'refresh-result__value', text: String(failed) }),
        el('span', { className: 'refresh-result__label', text: '失败' }),
      ]),
      el('div', { className: 'refresh-result__stat' }, [
        el('span', { className: 'refresh-result__value', text: String(skipped) }),
        el('span', { className: 'refresh-result__label', text: '跳过' }),
      ]),
    ]),
    el('p', {
      className: 'refresh-result__meta',
      text: `开始于 ${formatLocalDateTime(result.startedAt, { seconds: true })} · 完成于 ${formatLocalDateTime(result.finishedAt, { seconds: true })}`,
    }),
  ]);
  if (failed > 0 && Array.isArray(result.failures) && result.failures.length > 0) {
    content.appendChild(createDetailSection(
      '失败明细',
      result.failures.length,
      result.failures,
      (item) => `${item.name || item.accountId}：${item.message || item.errorType || '查询失败'}`,
    ));
  }
  if (skipped > 0 && Array.isArray(result.skips) && result.skips.length > 0) {
    content.appendChild(createDetailSection(
      '跳过明细',
      result.skips.length,
      result.skips,
      (item) => `${item.name || item.accountId}：${SKIP_REASON_LABELS[item.reason] || item.reason || '已跳过'}`,
    ));
  }
  let controller = null;
  const confirmButton = createButton({
    label: '知道了',
    variant: 'primary',
    onClick: () => controller.close('confirm'),
  });
  controller = openModal({
    title: '刷新结果',
    content,
    footer: [confirmButton],
    size: 'md',
  });
  confirmButton.focus();
  return controller;
}
