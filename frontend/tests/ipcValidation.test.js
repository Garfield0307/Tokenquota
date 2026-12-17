'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateApiRequest,
  validateSaveDialogOptions,
  validateFloatingHeight,
  sanitizeLogEntry,
  IpcValidationError,
} = require('../electron/services/ipcValidation');

test('validateApiRequest accepts allowed methods and API paths', () => {
  assert.deepEqual(validateApiRequest({ method: 'get', path: '/api/v1/accounts?x=1' }), {
    method: 'GET',
    path: '/api/v1/accounts?x=1',
    body: undefined,
  });
  const patch = validateApiRequest({
    method: 'PATCH',
    path: '/api/v1/settings',
    body: { theme: 'dark' },
  });
  assert.equal(patch.method, 'PATCH');
  assert.deepEqual(patch.body, { theme: 'dark' });
});

test('validateApiRequest rejects invalid methods, paths and oversized or misplaced bodies', () => {
  assert.throws(() => validateApiRequest(null), IpcValidationError);
  assert.throws(() => validateApiRequest({ method: 'TRACE', path: '/api/v1/settings' }));
  assert.throws(() => validateApiRequest({ method: 'GET', path: '/etc/passwd' }));
  assert.throws(() => validateApiRequest({ method: 'GET', path: '/api/v1/../secret' }));
  assert.throws(() => validateApiRequest({ method: 'GET', path: '/api/v1/accounts', body: {} }));
  assert.throws(() => validateApiRequest({
    method: 'POST',
    path: '/api/v1/accounts',
    body: { padding: 'x'.repeat(1024 * 1024 + 1) },
  }));
});

test('validateSaveDialogOptions sanitizes and validates options', () => {
  const options = validateSaveDialogOptions({
    title: ' 导出诊断包 ',
    defaultPath: 'TokenQuota-diagnostics.zip',
    filters: [{ name: 'ZIP', extensions: ['zip'] }],
  });
  assert.equal(options.title, '导出诊断包');
  assert.equal(options.defaultPath, 'TokenQuota-diagnostics.zip');
  assert.deepEqual(options.filters, [{ name: 'ZIP', extensions: ['zip'] }]);
  assert.deepEqual(validateSaveDialogOptions(undefined), { title: '保存文件' });
  assert.throws(() => validateSaveDialogOptions({ title: 'bad\u0000title' }));
  assert.throws(() => validateSaveDialogOptions({ defaultPath: 'x'.repeat(300) }));
  assert.throws(() => validateSaveDialogOptions({
    filters: [{ name: 'bad', extensions: ['zip', '../exe'] }],
  }));
});

test('validateFloatingHeight enforces numeric bounds', () => {
  assert.equal(validateFloatingHeight(36), 36);
  assert.equal(validateFloatingHeight(599.6), 600);
  assert.throws(() => validateFloatingHeight(35));
  assert.throws(() => validateFloatingHeight(601));
  assert.throws(() => validateFloatingHeight('100'));
  assert.throws(() => validateFloatingHeight(Number.NaN));
});

test('sanitizeLogEntry whitelists fields and clamps lengths', () => {
  const clean = sanitizeLogEntry({
    level: 'TRACE',
    module: 'unknown',
    event: 'Bad Event',
    message: '',
    fields: {
      account_id: 'acc_1',
      reason: 'r'.repeat(300),
      api_key: 'sk-secret',
      duration_ms: 3,
      nested: { a: 1 },
    },
  });
  assert.equal(clean.level, 'INFO');
  assert.equal(clean.module, 'system');
  assert.equal(clean.event, 'desktop_event');
  assert.equal(clean.message, 'desktop_event');
  assert.equal(clean.fields.account_id, 'acc_1');
  assert.equal(clean.fields.reason.length, 200);
  assert.equal(clean.fields.api_key, undefined);
  assert.equal(clean.fields.duration_ms, 3);
  assert.equal(clean.fields.nested, undefined);
});
