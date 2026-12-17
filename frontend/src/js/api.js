import { toCamel, toSnake } from './utils/keys.js';
import { ERROR_CODES } from './errorCodes.js';

export class ApiError extends Error {
  constructor(code, message, data = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.data = data;
  }
}

function getBridge() {
  return typeof window !== 'undefined' && window.tqDesktop ? window.tqDesktop : null;
}

async function request(method, path, body) {
  const bridge = getBridge();
  if (!bridge || !bridge.api) {
    throw new ApiError(ERROR_CODES.LOCAL_UNAVAILABLE, '本地服务不可用', null);
  }
  const payload = body === undefined ? undefined : toSnake(body);
  let envelope;
  try {
    envelope = await bridge.api.request(method, path, payload);
  } catch {
    throw new ApiError(ERROR_CODES.LOCAL_UNAVAILABLE, '本地服务不可用', null);
  }
  if (!envelope || typeof envelope.code !== 'number') {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '本地服务响应异常', null);
  }
  if (envelope.code !== 0) {
    throw new ApiError(
      envelope.code,
      typeof envelope.message === 'string' && envelope.message ? envelope.message : '操作失败',
      envelope.data == null ? null : toCamel(envelope.data),
    );
  }
  return envelope.data == null ? null : toCamel(envelope.data);
}

function encodeId(value) {
  return encodeURIComponent(String(value ?? ''));
}

export const api = {
  request,

  getSettings() {
    return request('GET', '/api/v1/settings');
  },
  patchSettings(patch) {
    return request('PATCH', '/api/v1/settings', patch);
  },
  resetSettings() {
    return request('POST', '/api/v1/settings/reset');
  },

  getPlatforms() {
    return request('GET', '/api/v1/platforms');
  },

  getAccounts() {
    return request('GET', '/api/v1/accounts');
  },
  getAccount(accountId) {
    return request('GET', `/api/v1/accounts/${encodeId(accountId)}`);
  },
  createAccount({ apiKey, name, platform, dataMode } = {}) {
    const body = { apiKey };
    if (typeof name === 'string' && name.trim()) {
      body.name = name.trim();
    }
    if (typeof platform === 'string' && platform) {
      body.platform = platform;
    }
    if (typeof dataMode === 'string' && dataMode) {
      body.dataMode = dataMode;
    }
    return request('POST', '/api/v1/accounts', body);
  },
  updateAccount(accountId, patch) {
    return request('PATCH', `/api/v1/accounts/${encodeId(accountId)}`, patch);
  },
  updateAccountKey(accountId, apiKey) {
    return request('PUT', `/api/v1/accounts/${encodeId(accountId)}/key`, { apiKey });
  },
  deleteAccount(accountId) {
    return request('DELETE', `/api/v1/accounts/${encodeId(accountId)}`);
  },

  getSummary() {
    return request('GET', '/api/v1/summary');
  },
  getTrend(accountId, { currency, range, tzOffsetMinutes }) {
    const query = new URLSearchParams();
    query.set('currency', String(currency ?? ''));
    if (range) {
      query.set('range', String(range));
    }
    if (Number.isInteger(tzOffsetMinutes)) {
      query.set('tz_offset_minutes', String(tzOffsetMinutes));
    }
    return request(
      'GET',
      `/api/v1/accounts/${encodeId(accountId)}/trend?${query.toString()}`,
    );
  },
  getQuotaLatest(accountId) {
    return request('GET', `/api/v1/accounts/${encodeId(accountId)}/quota/latest`);
  },
  getQuotaTrend(accountId, { window: windowKey, range, tzOffsetMinutes }) {
    const query = new URLSearchParams();
    query.set('window', String(windowKey ?? ''));
    if (range) {
      query.set('range', String(range));
    }
    if (Number.isInteger(tzOffsetMinutes)) {
      query.set('tz_offset_minutes', String(tzOffsetMinutes));
    }
    return request(
      'GET',
      `/api/v1/accounts/${encodeId(accountId)}/quota/trend?${query.toString()}`,
    );
  },

  refreshAll() {
    return request('POST', '/api/v1/refresh');
  },
  refreshAccount(accountId) {
    return request('POST', `/api/v1/accounts/${encodeId(accountId)}/refresh`);
  },
  getRefreshStatus() {
    return request('GET', '/api/v1/refresh/status');
  },
  getRefreshLast() {
    return request('GET', '/api/v1/refresh/last');
  },

  getFloating() {
    return request('GET', '/api/v1/floating');
  },
  getSystemInfo() {
    return request('GET', '/api/v1/system/info');
  },
  clearData() {
    return request('POST', '/api/v1/data/clear', { confirm: true });
  },
  exportDiagnostics(path) {
    return request('POST', '/api/v1/diagnostics/export', { path });
  },
};
