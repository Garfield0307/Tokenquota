'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _electron: electron } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const ELECTRON_EXE = path.join(FRONTEND_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const BACKEND_PYTHON = path.join(ROOT, 'backend', '.venv', 'Scripts', 'python.exe');
const SEED_SCRIPT = path.join(ROOT, 'test', 'integration', 'lib', 'seedDb.py');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWorkspace(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `tq-e2e-${name}-`));
  const workspace = {
    root,
    dataDir: path.join(root, 'data'),
    userDataDir: path.join(root, 'electron'),
    stateFile: path.join(root, 'mock-state.json'),
    logFile: path.join(root, 'electron.log'),
    writeMockState(state) {
      fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2), 'utf8');
    },
    seed(args) {
      const result = spawnSync(BACKEND_PYTHON, [SEED_SCRIPT, '--data-dir', this.dataDir, ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 30000,
      });
      if (result.status !== 0) {
        throw new Error(`seed helper failed: ${result.stderr || result.stdout}`);
      }
      return result.stdout.trim();
    },
    readLogs() {
      const logDir = path.join(this.dataDir, 'logs');
      if (!fs.existsSync(logDir)) {
        return '';
      }
      return fs.readdirSync(logDir)
        .filter((file) => file.startsWith('tokenquota-') && file.endsWith('.log'))
        .sort()
        .map((file) => fs.readFileSync(path.join(logDir, file), 'utf8'))
        .join('\n');
    },
    cleanup() {
      if (process.env.TQ_KEEP_TMP === '1') {
        return;
      }
      try {
        fs.rmSync(this.root, { recursive: true, force: true });
      } catch {
        // Ignore Windows file lock cleanup failures.
      }
    },
  };
  return workspace;
}

async function launchApp(workspace, { mockState } = {}) {
  workspace.writeMockState({ scenario_id: 'e2e-1', ...(mockState || {}) });
  const env = {
    ...process.env,
    TQ_ENV: 'test',
    TQ_DATA_DIR: workspace.dataDir,
    TQ_MOCK_SIDECAR: '1',
    TQ_MOCK_STATE: workspace.stateFile,
    ELECTRON_ENABLE_LOGGING: '1',
  };
  const app = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: ['.', `--user-data-dir=${workspace.userDataDir}`],
    cwd: FRONTEND_DIR,
    env,
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await waitReady(page);
  return { app, page };
}

async function waitReady(page, timeout = 20000) {
  await page.locator('.onboarding, .view, .page-error').first().waitFor({ state: 'visible', timeout });
}

async function waitOnboarding(page) {
  await page.locator('.onboarding').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(async () => {
    const result = await window.tqDesktop.api.get('/api/v1/settings');
    return Boolean(result && result.code === 0);
  }, null, { timeout: 20000 });
}

async function api(page, method, apiPath, body) {
  return page.evaluate(async ({ method, path, body }) => {
    return window.tqDesktop.api.request(method, path, body);
  }, { method, path: apiPath, body });
}

async function apiOk(page, method, apiPath, body) {
  const envelope = await api(page, method, apiPath, body);
  if (!envelope || envelope.code !== 0) {
    throw new Error(`${method} ${apiPath} failed: ${JSON.stringify(envelope)}`);
  }
  return envelope.data;
}

async function closeApp(app) {
  if (!app) {
    return;
  }
  try {
    const pages = app.windows().filter((page) => !page.isClosed());
    if (pages.length > 0) {
      await Promise.race([
        pages[0].evaluate(() => window.tqDesktop.app.confirmQuit()),
        sleep(3000),
      ]);
    }
  } catch {
    // Fall through to close/kill.
  }
  await sleep(600);
  try {
    await Promise.race([app.close(), sleep(4000)]);
  } catch {
    // Ignore close errors after process exit.
  }
  try {
    const proc = app.process();
    if (proc && !proc.killed && proc.exitCode === null) {
      proc.kill();
    }
  } catch {
    // Ignore kill errors.
  }
}

module.exports = {
  ROOT,
  FRONTEND_DIR,
  ELECTRON_EXE,
  sleep,
  createWorkspace,
  launchApp,
  waitReady,
  waitOnboarding,
  api,
  apiOk,
  closeApp,
};
