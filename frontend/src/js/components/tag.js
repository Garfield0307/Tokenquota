import { el } from '../utils/dom.js';

const KNOWN_STATUS = new Set([
  'normal',
  'refreshing',
  'update_failed',
  'never_success',
  'balance_unavailable',
  'disabled',
  'credential_error',
]);

export function statusModifier(status) {
  return String(status || 'normal').replace(/_/g, '-');
}

export function createTag(text, variant = 'neutral') {
  return el('span', { className: `tag tag--${variant}`, text });
}

export function createStatusTag(account) {
  const status = account && KNOWN_STATUS.has(account.status) ? account.status : 'normal';
  const label = account && account.statusLabel ? account.statusLabel : status;
  return createTag(label, statusModifier(status));
}

export function createStaleHint(account) {
  if (!account || account.dataStale !== true) {
    return null;
  }
  return createTag('数据可能过期', 'stale');
}

export function createStatusBadges(account) {
  const wrapper = el('span', { className: 'tag-group' }, [createStatusTag(account)]);
  const stale = createStaleHint(account);
  if (stale) {
    wrapper.appendChild(stale);
  }
  return wrapper;
}

export function createAvailabilityTag(isAvailable) {
  return isAvailable
    ? createTag('可用', 'success')
    : createTag('余额不足', 'warning');
}
