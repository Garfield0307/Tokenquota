'use strict';

const fs = require('node:fs');
const path = require('node:path');

const APP_ID = 'com.tokenquota.desktop';
const APP_NAME = 'TokenQuota';
const AUTOSTART_FLAG = '--autostart';

function isAutostartLaunch(argv) {
  return Array.isArray(argv) && argv.includes(AUTOSTART_FLAG);
}

function resolveEnvMode({ isPackaged, env }) {
  if (isPackaged) {
    return 'production';
  }
  return env && env.TQ_ENV === 'test' ? 'test' : 'development';
}

function resolveLocalAppData(env, homeDir) {
  if (env && env.LOCALAPPDATA) {
    return env.LOCALAPPDATA;
  }
  return path.join(homeDir || '', 'AppData', 'Local');
}

function resolveDataDir({ envMode, env, homeDir }) {
  const safeEnv = env || {};
  if (envMode !== 'production' && safeEnv.TQ_DATA_DIR) {
    return path.resolve(safeEnv.TQ_DATA_DIR);
  }
  return path.join(resolveLocalAppData(safeEnv, homeDir), APP_NAME);
}

function resolveBackendCommand({
  isPackaged,
  resourcesPath,
  appPath,
  existsSync,
  envMode,
  env,
}) {
  const checkExists = existsSync || fs.existsSync;
  if (isPackaged) {
    const cwd = path.join(resourcesPath, 'backend');
    return {
      command: path.join(cwd, 'tokenquota-backend.exe'),
      args: [],
      cwd,
    };
  }
  const cwd = path.resolve(appPath, '..', 'backend');
  const useMockSidecar = envMode === 'test' && Boolean(env && env.TQ_MOCK_SIDECAR === '1');
  const moduleName = useMockSidecar ? 'app.testing.mock_sidecar' : 'app.sidecar';
  const venvPython = path.join(cwd, '.venv', 'Scripts', 'python.exe');
  if (checkExists(venvPython)) {
    return {
      command: venvPython,
      args: ['-m', moduleName],
      cwd,
    };
  }
  return {
    command: 'uv',
    args: ['run', 'python', '-m', moduleName],
    cwd,
  };
}

function buildBackendEnv({ baseEnv, port, sessionToken, dataDir, envMode, appVersion }) {
  return {
    ...(baseEnv || {}),
    TQ_PORT: String(port),
    TQ_SESSION_TOKEN: sessionToken,
    TQ_DATA_DIR: dataDir,
    TQ_ENV: envMode,
    TQ_APP_VERSION: appVersion,
    PYTHONUNBUFFERED: '1',
  };
}

function resolvePaths(dataDir) {
  return {
    dataDir,
    logDir: path.join(dataDir, 'logs'),
    backupDir: path.join(dataDir, 'backups'),
  };
}

module.exports = {
  APP_ID,
  APP_NAME,
  AUTOSTART_FLAG,
  isAutostartLaunch,
  resolveEnvMode,
  resolveDataDir,
  resolveBackendCommand,
  buildBackendEnv,
  resolvePaths,
};
