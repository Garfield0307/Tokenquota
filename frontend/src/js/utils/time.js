function pad(value) {
  return String(value).padStart(2, '0');
}

export function parseDate(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getTimezoneOffsetMinutes() {
  return -new Date().getTimezoneOffset();
}

export function formatLocalDateTime(value, { seconds = false } = {}) {
  const date = parseDate(value);
  if (!date) {
    return '--';
  }
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return seconds ? `${base}:${pad(date.getSeconds())}` : base;
}

export function formatLocalDate(value) {
  const date = parseDate(value);
  if (!date) {
    return '--';
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatLocalTime(value, { seconds = false } = {}) {
  const date = parseDate(value);
  if (!date) {
    return '--';
  }
  const base = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return seconds ? `${base}:${pad(date.getSeconds())}` : base;
}

export function formatShortDateTime(value, { dateOnly = false } = {}) {
  const date = parseDate(value);
  if (!date) {
    return '--';
  }
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  if (dateOnly) {
    return day;
  }
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatRelativeTime(value, nowMs = Date.now()) {
  const date = parseDate(value);
  if (!date) {
    return '--';
  }
  const diffMs = nowMs - date.getTime();
  if (diffMs < 0) {
    return formatLocalDateTime(value);
  }
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) {
    return '刚刚';
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}小时前`;
  }
  return formatLocalDateTime(value);
}

export function formatLastUpdated(value) {
  if (!value) {
    return '暂无';
  }
  return formatRelativeTime(value);
}
