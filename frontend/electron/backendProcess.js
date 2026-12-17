'use strict';

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');
const { ApiClient } = require('./services/apiClient');
const { buildBackendEnv } = require('./services/appConfig');

const HEALTH_TIMEOUT_MS = 10000;
const HEALTH_INTERVAL_MS = 500;
const SHUTDOWN_TIMEOUT_MS = 3000;
const KILL_WAIT_MS = 1000;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : null;
      server.close((closeError) => {
        if (closeError) {
          reject(closeError);
          return;
        }
        if (!port) {
          reject(new Error('无法获取空闲端口'));
          return;
        }
        resolve(port);
      });
    });
  });
}

function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

async function waitForHealth(apiClient, { timeoutMs, intervalMs, isExited }) {
  const totalMs = typeof timeoutMs === 'number' ? timeoutMs : HEALTH_TIMEOUT_MS;
  const waitMs = typeof intervalMs === 'number' ? intervalMs : HEALTH_INTERVAL_MS;
  const deadline = Date.now() + totalMs;
  let lastResult = null;
  while (Date.now() < deadline) {
    if (typeof isExited === 'function' && isExited()) {
      const error = new Error('本地服务进程已退出');
      error.reason = 'exited';
      throw error;
    }
    const remaining = Math.max(200, Math.min(1000, deadline - Date.now()));
    const result = await apiClient.request('GET', '/api/health', undefined, {
      timeoutMs: remaining,
    });
    lastResult = result;
    if (result.code === 0 && result.data && typeof result.data.status === 'string') {
      return result.data;
    }
    const wait = Math.min(waitMs, Math.max(0, deadline - Date.now()));
    if (wait <= 0) {
      break;
    }
    await delay(wait);
  }
  const error = new Error('本地服务启动超时');
  error.reason = 'timeout';
  error.lastResult = lastResult;
  throw error;
}

class BackendProcess extends EventEmitter {
  constructor({ resolveCommand, envMode, dataDir, appVersion, logBuffer, baseEnv }) {
    super();
    this._resolveCommand = resolveCommand;
    this._envMode = envMode;
    this._dataDir = dataDir;
    this._appVersion = appVersion;
    this._baseEnv = baseEnv || process.env;
    this._logBuffer = logBuffer;
    this._child = null;
    this._port = null;
    this._sessionToken = null;
    this._baseUrl = null;
    this._active = false;
    this._exited = true;
    this._expectedExit = false;
    this._exitPromise = null;
    this._resolveExit = null;
    this._shutdownPromise = null;
    this._apiClient = new ApiClient({
      getBaseUrl: () => this._baseUrl,
      getToken: () => this._sessionToken,
    });
  }

  getApiClient() {
    return this._apiClient;
  }

  getDataDir() {
    return this._dataDir;
  }

  getBaseUrl() {
    return this._baseUrl;
  }

  getToken() {
    return this._sessionToken;
  }

  isRunning() {
    return this._child !== null;
  }

  async start() {
    if (this._child) {
      throw new Error('本地服务已在运行');
    }
    const port = await findFreePort();
    const sessionToken = generateSessionToken();
    const commandInfo = this._resolveCommand();
    const env = buildBackendEnv({
      baseEnv: this._baseEnv,
      port,
      sessionToken,
      dataDir: this._dataDir,
      envMode: this._envMode,
      appVersion: this._appVersion,
    });

    this._port = port;
    this._sessionToken = sessionToken;
    this._baseUrl = `http://127.0.0.1:${port}`;
    this._exited = false;
    this._expectedExit = false;
    this._active = false;
    this._exitPromise = new Promise((resolve) => {
      this._resolveExit = resolve;
    });

    let child;
    try {
      child = spawn(commandInfo.command, commandInfo.args, {
        cwd: commandInfo.cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      this._clearRuntimeState();
      this._exited = true;
      const wrapped = new Error('本地服务启动失败');
      wrapped.reason = 'spawn_failed';
      wrapped.cause = error;
      throw wrapped;
    }
    this._child = child;
    this._attachOutput(child.stdout, 'stdout');
    this._attachOutput(child.stderr, 'stderr');
    child.once('error', (error) => {
      this._pushLog('ERROR', 'sidecar_spawn_failed', '本地服务进程启动失败', {
        reason: error.code || 'spawn_error',
      });
      this._exited = true;
      this._handleChildExit(child, null, null);
    });
    child.once('exit', (code, signal) => {
      this._exited = true;
      this._handleChildExit(child, code, signal);
    });

    try {
      const health = await waitForHealth(this._apiClient, {
        timeoutMs: HEALTH_TIMEOUT_MS,
        intervalMs: HEALTH_INTERVAL_MS,
        isExited: () => this._exited || this._child !== child,
      });
      this._active = true;
      return { health, apiClient: this._apiClient };
    } catch (error) {
      this._expectedExit = true;
      await this._killChild(child);
      throw error;
    }
  }

  async shutdown({ timeoutMs } = {}) {
    if (this._shutdownPromise) {
      return this._shutdownPromise;
    }
    const waitMs = typeof timeoutMs === 'number' ? timeoutMs : SHUTDOWN_TIMEOUT_MS;
    this._shutdownPromise = this._doShutdown(waitMs).finally(() => {
      this._shutdownPromise = null;
    });
    return this._shutdownPromise;
  }

  async _doShutdown(waitMs) {
    const child = this._child;
    if (!child) {
      return;
    }
    this._expectedExit = true;
    this._active = false;
    const hadBaseUrl = Boolean(this._baseUrl);
    if (hadBaseUrl) {
      await this._apiClient.post('/api/v1/system/shutdown', undefined, { timeoutMs: 800 });
    }
    await Promise.race([this._exitPromise || Promise.resolve(), delay(waitMs)]);
    if (this._child === child) {
      this._pushLog(
        'WARN',
        'sidecar_force_kill',
        '本地服务未在超时内退出，已强制结束',
        {},
      );
      try {
        child.kill();
      } catch {
        // Process already gone.
      }
      await Promise.race([this._exitPromise || Promise.resolve(), delay(KILL_WAIT_MS)]);
      if (this._child === child) {
        this._clearRuntimeState();
      }
    }
  }

  async restart() {
    await this.shutdown();
    return this.start();
  }

  async _killChild(child) {
    if (this._child !== child) {
      return;
    }
    try {
      child.kill();
    } catch {
      // Ignore kill failures for an already-exited child.
    }
    await Promise.race([this._exitPromise || Promise.resolve(), delay(KILL_WAIT_MS)]);
    if (this._child === child) {
      this._clearRuntimeState();
    }
  }

  _clearRuntimeState() {
    this._child = null;
    this._port = null;
    this._sessionToken = null;
    this._baseUrl = null;
    this._exited = true;
  }

  _handleChildExit(child, code, signal) {
    if (this._child !== child) {
      return;
    }
    const expected = this._expectedExit;
    const wasActive = this._active;
    this._active = false;
    this._clearRuntimeState();
    const resolveExit = this._resolveExit;
    this._resolveExit = null;
    if (resolveExit) {
      resolveExit();
    }
    if (!expected && wasActive) {
      this._pushLog('ERROR', 'sidecar_exited', '本地服务异常退出', {
        reason: signal || (code === null ? 'unknown' : `exit_${code}`),
      });
      this.emit('unexpected-exit', { code, signal });
    }
  }

  _attachOutput(stream, name) {
    if (!stream) {
      return;
    }
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        this._logOutputLine(name, line);
      }
      if (pending.length > 2000) {
        pending = pending.slice(-2000);
      }
    });
    stream.on('end', () => {
      if (pending) {
        this._logOutputLine(name, pending);
      }
      pending = '';
    });
  }

  _logOutputLine(streamName, line) {
    const text = String(line || '').trim();
    if (!text) {
      return;
    }
    this._pushLog(
      streamName === 'stderr' ? 'WARN' : 'DEBUG',
      'sidecar_output',
      text.slice(0, 400),
      {},
    );
  }

  _pushLog(level, event, message, fields) {
    if (this._logBuffer) {
      this._logBuffer.push({
        level,
        module: 'system',
        event,
        message,
        fields,
      });
    }
  }
}

module.exports = {
  BackendProcess,
  findFreePort,
  generateSessionToken,
  waitForHealth,
  HEALTH_TIMEOUT_MS,
  SHUTDOWN_TIMEOUT_MS,
};
