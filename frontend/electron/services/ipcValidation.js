'use strict';

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const API_PATH_RE = /^\/api\/[A-Za-z0-9._~%/-]+(?:\?[A-Za-z0-9._~%+&=:-]*)?$/;
const MAX_API_PATH_LENGTH = 2048;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;

const LOG_LEVELS = new Set(['ERROR', 'WARN', 'INFO', 'DEBUG']);
const LOG_MODULES = new Set(['notification', 'floating', 'window', 'system']);
const LOG_FIELDS = new Set([
  'account_id',
  'platform',
  'trigger_source',
  'duration_ms',
  'http_status',
  'error_type',
  'retry_count',
  'notification_id',
  'notification_type',
  'result',
  'reason',
  'state',
  'window',
  'stage',
]);
const LOG_EVENT_RE = /^[a-z][a-z0-9_]{0,63}$/;

const FLOATING_MIN_HEIGHT = 36;
const FLOATING_MAX_HEIGHT = 600;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

class IpcValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IpcValidationError';
  }
}

function validateApiRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new IpcValidationError('无效的 API 请求');
  }
  const method = typeof input.method === 'string' ? input.method.toUpperCase() : '';
  if (!ALLOWED_METHODS.has(method)) {
    throw new IpcValidationError('不支持的请求方法');
  }
  const pathValue = input.path;
  if (
    typeof pathValue !== 'string'
    || pathValue.length === 0
    || pathValue.length > MAX_API_PATH_LENGTH
    || !API_PATH_RE.test(pathValue)
    || pathValue.includes('..')
  ) {
    throw new IpcValidationError('无效的 API 路径');
  }
  const hasBody = input.body !== undefined;
  if (hasBody && (method === 'GET' || method === 'DELETE')) {
    throw new IpcValidationError('该请求方法不允许请求体');
  }
  if (hasBody) {
    let serialized;
    try {
      serialized = JSON.stringify(input.body);
    } catch {
      throw new IpcValidationError('请求体无法序列化');
    }
    if (serialized === undefined) {
      throw new IpcValidationError('请求体无法序列化');
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_REQUEST_BODY_BYTES) {
      throw new IpcValidationError('请求体过大');
    }
  }
  return { method, path: pathValue, body: input.body };
}

function validateSaveDialogOptions(options) {
  const input = options && typeof options === 'object' && !Array.isArray(options)
    ? options
    : {};
  let title = '保存文件';
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || CONTROL_CHAR_RE.test(input.title)) {
      throw new IpcValidationError('无效的对话框标题');
    }
    const trimmed = input.title.trim().slice(0, 100);
    if (trimmed) {
      title = trimmed;
    }
  }
  const result = { title };
  if (input.defaultPath !== undefined) {
    if (
      typeof input.defaultPath !== 'string'
      || input.defaultPath.length === 0
      || input.defaultPath.length > 260
      || CONTROL_CHAR_RE.test(input.defaultPath)
    ) {
      throw new IpcValidationError('无效的默认保存路径');
    }
    result.defaultPath = input.defaultPath;
  }
  if (input.filters !== undefined) {
    if (!Array.isArray(input.filters) || input.filters.length > 10) {
      throw new IpcValidationError('无效的文件类型过滤器');
    }
    result.filters = input.filters.map((filter) => {
      if (!filter || typeof filter !== 'object') {
        throw new IpcValidationError('无效的文件类型过滤器');
      }
      const name = typeof filter.name === 'string' ? filter.name.trim() : '';
      if (!name || name.length > 50 || CONTROL_CHAR_RE.test(name)) {
        throw new IpcValidationError('无效的过滤器名称');
      }
      if (!Array.isArray(filter.extensions) || filter.extensions.length === 0
        || filter.extensions.length > 10) {
        throw new IpcValidationError('无效的扩展名列表');
      }
      const extensions = filter.extensions.map((ext) => {
        if (typeof ext !== 'string' || !/^[A-Za-z0-9*]{1,20}$/.test(ext)) {
          throw new IpcValidationError('无效的扩展名');
        }
        return ext;
      });
      return { name, extensions };
    });
  }
  return result;
}

function validateFloatingHeight(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new IpcValidationError('无效的悬浮窗高度');
  }
  const height = Math.round(value);
  if (height < FLOATING_MIN_HEIGHT || height > FLOATING_MAX_HEIGHT) {
    throw new IpcValidationError('悬浮窗高度超出范围');
  }
  return height;
}

function sanitizeLogEntry(entry) {
  const input = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
  const level = LOG_LEVELS.has(input.level) ? input.level : 'INFO';
  const moduleName = LOG_MODULES.has(input.module) ? input.module : 'system';
  const event = typeof input.event === 'string' && LOG_EVENT_RE.test(input.event)
    ? input.event
    : 'desktop_event';
  let message = typeof input.message === 'string' ? input.message.slice(0, 500) : '';
  if (!message) {
    message = event;
  }
  const fields = {};
  if (input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields)) {
    for (const [key, value] of Object.entries(input.fields)) {
      if (!LOG_FIELDS.has(key) || value === undefined || value === null) {
        continue;
      }
      if (typeof value === 'string') {
        fields[key] = value.slice(0, 200);
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        fields[key] = value;
      }
    }
  }
  return { level, module: moduleName, event, message, fields };
}

function sanitizeRendererError(payload) {
  const input = payload && typeof payload === 'object' ? payload : {};
  const message = typeof input.message === 'string'
    ? input.message.replace(/[\r\n]+/g, ' ').slice(0, 400)
    : '';
  return {
    level: 'ERROR',
    module: 'window',
    event: 'renderer_error',
    message: message || '渲染进程发生错误',
    fields: {},
  };
}

module.exports = {
  IpcValidationError,
  ALLOWED_METHODS,
  FLOATING_MIN_HEIGHT,
  FLOATING_MAX_HEIGHT,
  validateApiRequest,
  validateSaveDialogOptions,
  validateFloatingHeight,
  sanitizeLogEntry,
  sanitizeRendererError,
};
