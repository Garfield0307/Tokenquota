import { formatMoney } from './money.js';

export function parsePercent(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const text = value.trim().replace(/%$/, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
    return null;
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function remainingPercent(window) {
  if (!window || typeof window !== 'object') {
    return null;
  }
  const direct = parsePercent(window.remainingPercent);
  if (direct !== null) {
    return Math.min(100, Math.max(0, direct));
  }
  const used = parsePercent(window.usedPercent);
  if (used === null) {
    return null;
  }
  return Math.min(100, Math.max(0, 100 - used));
}

export function formatPercentNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--';
  }
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return String(rounded).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatPercent(value) {
  const text = formatPercentNumber(value);
  return text === '--' ? text : `${text}%`;
}

export function quotaWindowLabel(window) {
  if (!window || typeof window !== 'object') {
    return '--';
  }
  return window.windowLabel || window.windowKey || '--';
}

export function quotaStatusLabel(status) {
  if (status === 'exhausted') {
    return '已用尽';
  }
  if (status === 'no_limit') {
    return '不限';
  }
  if (status === 'unknown') {
    return '未知';
  }
  return '正常';
}

export function floatingQuotaLabel(window) {
  const key = String(window && window.windowKey ? window.windowKey : '').toLowerCase();
  if (key === '5h') {
    return '5H';
  }
  if (key === 'weekly') {
    return '7D';
  }
  if (key === 'monthly_tools') {
    return 'MCP';
  }
  return quotaWindowLabel(window).slice(0, 4);
}

export function floatingQuotaText(window) {
  if (window && typeof window.remainingValue === 'string' && window.remainingValue.trim()) {
    return formatMoney(window.remainingValue, { minFraction: 0 });
  }
  return formatPercent(remainingPercent(window));
}
