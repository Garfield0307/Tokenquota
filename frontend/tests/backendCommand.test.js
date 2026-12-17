'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  isAutostartLaunch,
  resolveEnvMode,
  resolveDataDir,
  resolveBackendCommand,
  buildBackendEnv,
} = require('../electron/services/appConfig');

test('isAutostartLaunch detects the autostart flag', () => {
  assert.equal(isAutostartLaunch(['electron', '.', '--autostart']), true);
  assert.equal(isAutostartLaunch(['electron', '.']), false);
  assert.equal(isAutostartLaunch(null), false);
});

test('resolveEnvMode forces production for packaged builds', () => {
  assert.equal(resolveEnvMode({ isPackaged: true, env: { TQ_ENV: 'test' } }), 'production');
  assert.equal(resolveEnvMode({ isPackaged: false, env: { TQ_ENV: 'test' } }), 'test');
  assert.equal(resolveEnvMode({ isPackaged: false, env: {} }), 'development');
});

test('resolveDataDir keeps production fixed and allows dev/test overrides', () => {
  const env = { LOCALAPPDATA: 'C:\\LocalAppData', TQ_DATA_DIR: 'C:\\Temp\\tq' };
  const production = resolveDataDir({ envMode: 'production', env, homeDir: 'C:\\Users\\x' });
  assert.equal(production, path.join('C:\\LocalAppData', 'TokenQuota'));
  const development = resolveDataDir({ envMode: 'development', env, homeDir: 'C:\\Users\\x' });
  assert.equal(development, path.resolve('C:\\Temp\\tq'));
  const fallback = resolveDataDir({
    envMode: 'production',
    env: {},
    homeDir: 'C:\\Users\\x',
  });
  assert.equal(fallback, path.join('C:\\Users\\x', 'AppData', 'Local', 'TokenQuota'));
});

test('resolveBackendCommand selects packaged, venv and uv fallbacks', () => {
  const packaged = resolveBackendCommand({
    isPackaged: true,
    resourcesPath: 'C:\\App\\resources',
    appPath: 'C:\\App\\resources\\app.asar',
    existsSync: () => false,
  });
  assert.equal(packaged.command, path.join('C:\\App\\resources', 'backend', 'tokenquota-backend.exe'));
  assert.deepEqual(packaged.args, []);

  const venv = resolveBackendCommand({
    isPackaged: false,
    resourcesPath: '',
    appPath: 'D:\\tokenquota\\frontend',
    existsSync: (candidate) => candidate.endsWith(path.join('.venv', 'Scripts', 'python.exe')),
  });
  assert.equal(venv.cwd, path.resolve('D:\\tokenquota\\frontend', '..', 'backend'));
  assert.deepEqual(venv.args, ['-m', 'app.sidecar']);

  const uv = resolveBackendCommand({
    isPackaged: false,
    resourcesPath: '',
    appPath: 'D:\\tokenquota\\frontend',
    existsSync: () => false,
  });
  assert.equal(uv.command, 'uv');
  assert.deepEqual(uv.args, ['run', 'python', '-m', 'app.sidecar']);
});

test('resolveBackendCommand only enables mock sidecar in test env', () => {
  const venvExists = (candidate) => candidate.endsWith(path.join('.venv', 'Scripts', 'python.exe'));
  const mock = resolveBackendCommand({
    isPackaged: false,
    resourcesPath: '',
    appPath: 'D:\\tokenquota\\frontend',
    existsSync: venvExists,
    envMode: 'test',
    env: { TQ_MOCK_SIDECAR: '1' },
  });
  assert.deepEqual(mock.args, ['-m', 'app.testing.mock_sidecar']);

  const development = resolveBackendCommand({
    isPackaged: false,
    resourcesPath: '',
    appPath: 'D:\\tokenquota\\frontend',
    existsSync: venvExists,
    envMode: 'development',
    env: { TQ_MOCK_SIDECAR: '1' },
  });
  assert.deepEqual(development.args, ['-m', 'app.sidecar']);

  const packaged = resolveBackendCommand({
    isPackaged: true,
    resourcesPath: 'C:\\App\\resources',
    appPath: 'C:\\App\\resources\\app.asar',
    existsSync: venvExists,
    envMode: 'test',
    env: { TQ_MOCK_SIDECAR: '1' },
  });
  assert.equal(packaged.command, path.join('C:\\App\\resources', 'backend', 'tokenquota-backend.exe'));
});

test('buildBackendEnv passes TQ variables without exposing them elsewhere', () => {
  const env = buildBackendEnv({
    baseEnv: { PATH: 'bin' },
    port: 4321,
    sessionToken: 'token-value',
    dataDir: 'C:\\data',
    envMode: 'development',
    appVersion: '0.1.0',
  });
  assert.equal(env.PATH, 'bin');
  assert.equal(env.TQ_PORT, '4321');
  assert.equal(env.TQ_SESSION_TOKEN, 'token-value');
  assert.equal(env.TQ_DATA_DIR, 'C:\\data');
  assert.equal(env.TQ_ENV, 'development');
  assert.equal(env.TQ_APP_VERSION, '0.1.0');
});
