'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { connectTarget, waitFor, sleep } = require('./cdp.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const ELECTRON_EXE = path.join(FRONTEND_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const BACKEND_PYTHON = path.join(ROOT, 'backend', '.venv', 'Scripts', 'python.exe');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function runSeedHelper(args) {
  const helper = path.join(__dirname, 'seedDb.py');
  const result = spawnSync(BACKEND_PYTHON, [helper, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (result.status !== 0) {
    throw new Error(`seedDb.py ${args.join(' ')} 失败: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

class AppRunner {
  constructor(name) {
    this.name = name;
    this.tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `tq-${name}-`));
    this.dataDir = path.join(this.tempRoot, 'data');
    this.userDataDir = path.join(this.tempRoot, 'electron');
    this.stateFile = path.join(this.tempRoot, 'mock-state.json');
    this.logFile = path.join(this.tempRoot, 'electron.log');
    this.port = null;
    this.child = null;
    this.exitPromise = null;
    this.main = null;
    this.logStream = null;
  }

  writeMockState(state) {
    fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2), 'utf8');
  }

  async start({ mockState = {}, waitMain = true } = {}) {
    this.writeMockState({ scenario_id: '1', ...mockState });
    this.port = await getFreePort();
    this.logStream = fs.createWriteStream(this.logFile, { flags: 'a' });
    const env = {
      ...process.env,
      TQ_ENV: 'test',
      TQ_DATA_DIR: this.dataDir,
      TQ_MOCK_SIDECAR: '1',
      TQ_MOCK_STATE: this.stateFile,
      ELECTRON_ENABLE_LOGGING: '1',
    };
    this.child = spawn(
      ELECTRON_EXE,
      ['.', `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.userDataDir}`],
      {
        cwd: FRONTEND_DIR,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: false,
      },
    );
    this.child.stdout.on('data', (chunk) => this.logStream.write(chunk));
    this.child.stderr.on('data', (chunk) => this.logStream.write(chunk));
    this.exitPromise = new Promise((resolve) => {
      this.child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    if (waitMain) {
      this.main = await connectTarget(
        this.port,
        (target) => target.url.includes('/index.html'),
        20000,
      );
    }
  }

  async connectMain() {
    this.main = await connectTarget(
      this.port,
      (target) => target.url.includes('/index.html'),
      20000,
    );
    return this.main;
  }

  async connectFloating() {
    return connectTarget(this.port, (target) => target.url.includes('/floating.html'), 15000);
  }

  async waitForOnboarding(timeoutMs = 20000) {
    if (!this.main) {
      await this.connectMain();
    }
    await waitFor(this.main, `Boolean(document.querySelector('.onboarding'))`, {
      timeoutMs,
      intervalMs: 250,
    });
    await waitFor(this.main, `(async () => {
      const r = await window.tqDesktop.api.get('/api/v1/settings');
      return r && r.code === 0;
    })()`, { timeoutMs, intervalMs: 250 });
  }

  async waitForDashboard(timeoutMs = 20000) {
    if (!this.main) {
      await this.connectMain();
    }
    await waitFor(this.main, `Boolean(document.querySelector('.view--dashboard'))`, {
      timeoutMs,
      intervalMs: 250,
    });
  }

  async quit({ timeoutMs = 8000 } = {}) {
    if (!this.child) {
      return;
    }
    try {
      if (this.main) {
        await Promise.race([
          this.main.evaluate('window.tqDesktop.app.confirmQuit()'),
          sleep(3000).then(() => {
            throw new Error('quit evaluate timeout');
          }),
        ]);
      }
    } catch {
      // Fall through to waiting/killing.
    }
    try {
      if (this.main) {
        this.main.close();
      }
    } catch {
      // Ignore.
    }
    this.main = null;
    const exited = await Promise.race([
      this.exitPromise,
      sleep(timeoutMs).then(() => null),
    ]);
    if (!exited) {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          this.child.kill('SIGKILL');
        }
      } catch {
        // Ignore.
      }
      await Promise.race([this.exitPromise, sleep(3000)]);
    }
    this.child = null;
    this.exitPromise = null;
    if (this.logStream) {
      this.logStream.end();
      this.logStream = null;
    }
  }

  async forceClose() {
    if (!this.child) {
      return;
    }
    try {
      if (this.main) {
        this.main.close();
      }
    } catch {
      // Ignore.
    }
    this.main = null;
    try {
      spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // Ignore.
    }
    await Promise.race([this.exitPromise, sleep(3000)]);
    this.child = null;
    this.exitPromise = null;
    if (this.logStream) {
      this.logStream.end();
      this.logStream = null;
    }
  }

  cleanup() {
    if (process.env.TQ_KEEP_TMP === '1') {
      return;
    }
    try {
      fs.rmSync(this.tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures on Windows file locks.
    }
  }

  readBackendLogs() {
    const logDir = path.join(this.dataDir, 'logs');
    if (!fs.existsSync(logDir)) {
      return '';
    }
    return fs.readdirSync(logDir)
      .filter((name) => name.startsWith('tokenquota-') && name.endsWith('.log'))
      .sort()
      .map((name) => fs.readFileSync(path.join(logDir, name), 'utf8'))
      .join('\n');
  }

  seed(args) {
    return runSeedHelper(['--data-dir', this.dataDir, ...args]);
  }
}

module.exports = { AppRunner, runSeedHelper, ROOT, FRONTEND_DIR };
