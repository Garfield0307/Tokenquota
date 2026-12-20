'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { connectTarget, waitFor, sleep } = require('./lib/cdp.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PYTHON = path.join(ROOT, 'backend', '.venv', 'Scripts', 'python.exe');
const SEED_SCRIPT = path.join(__dirname, 'lib', 'seedPackaged.py');
const WINDOW_PROBE = path.join(__dirname, 'lib', 'window_exists.ps1');
const DEFAULT_EXE = path.join(ROOT, 'desktop', 'src-tauri', 'target', 'release', 'tokenquota.exe');
const ACCOUNT_NAME = '打包测试账号';
const ACCOUNT_KEY = 'sk-packaged-smoke-dummy';
const EXPECTED_VERSION = '0.3.0';

function parseArgs() {
  const args = process.argv.slice(2);
  const result = { exe: DEFAULT_EXE };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--exe' && args[index + 1]) {
      result.exe = path.resolve(args[index + 1]);
      index += 1;
    }
  }
  return result;
}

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

function createWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-tauri-smoke-'));
  const localAppData = path.join(root, 'LocalAppData');
  const workspace = {
    root,
    localAppData,
    ignoredDataDir: path.join(root, 'ignored-data'),
    mockStateFile: path.join(root, 'mock-state.json'),
    exportDir: path.join(root, 'exports'),
    logFile: path.join(root, 'tauri.log'),
    dataDir: path.join(localAppData, 'TokenQuota'),
  };
  fs.mkdirSync(workspace.exportDir, { recursive: true });
  fs.writeFileSync(workspace.mockStateFile, JSON.stringify({ scenario_id: 'packaged-ignored' }));
  return workspace;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`断言失败: ${message}`);
  }
}

function seedAccount(dataDir) {
  const result = spawnSync(
    PYTHON,
    [
      SEED_SCRIPT,
      '--data-dir', dataDir,
      '--name', ACCOUNT_NAME,
      '--api-key', ACCOUNT_KEY,
    ],
    { cwd: ROOT, encoding: 'utf8', timeout: 30000 },
  );
  if (result.status !== 0) {
    throw new Error(`seedPackaged.py 失败: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout.trim());
}

function inspectZip(zipPath) {
  const script = [
    'import json, sys, zipfile',
    'z = zipfile.ZipFile(sys.argv[1])',
    'texts = {name: z.read(name).decode("utf-8", "ignore") for name in z.namelist()}',
    'env = json.loads(texts["environment.json"]) if "environment.json" in texts else None',
    'print(json.dumps({"names": z.namelist(), "environment": env, "texts": texts}, ensure_ascii=False))',
  ].join('\n');
  const result = spawnSync(PYTHON, ['-c', script, zipPath], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (result.status !== 0) {
    throw new Error(`诊断包检查失败: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout);
}

async function launchPackage(exe, workspace) {
  const port = await getFreePort();
  const logStream = fs.createWriteStream(workspace.logFile, { flags: 'a' });
  const env = {
    ...process.env,
    LOCALAPPDATA: workspace.localAppData,
    TQ_ENV: 'test',
    TQ_DATA_DIR: workspace.ignoredDataDir,
    TQ_MOCK_SIDECAR: '1',
    TQ_MOCK_STATE: workspace.mockStateFile,
    TQ_SMOKE_DEBUG_PORT: String(port),
  };
  const child = spawn(exe, [], {
    cwd: path.dirname(exe),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => logStream.write(chunk));
  child.stderr.on('data', (chunk) => logStream.write(chunk));
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const main = await connectTarget(
    port,
    (target) => typeof target.url === 'string' && target.url.includes('tauri.localhost'),
    45000,
  );
  return { child, main, port, exitPromise, logStream };
}

async function waitAppShell(main) {
  await waitFor(
    main,
    `Boolean(document.querySelector('.onboarding, .view--dashboard, .page-error'))`,
    { timeoutMs: 30000 },
  );
}

async function quitPackage(session) {
  if (!session) {
    return null;
  }
  const { child, main, exitPromise, logStream } = session;
  try {
    await Promise.race([
      main.evaluate('window.tqDesktop.app.confirmQuit()'),
      sleep(3000),
    ]);
  } catch {
    // 连接可能先于 IPC 返回关闭。
  }
  try {
    main.close();
  } catch {
    // 忽略。
  }
  let exited = await Promise.race([exitPromise, sleep(10000).then(() => null)]);
  if (!exited) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    exited = await Promise.race([exitPromise, sleep(3000).then(() => null)]);
  }
  if (logStream) {
    logStream.end();
  }
  return exited;
}

async function apiRequest(main, method, apiPath, body) {
  const args = [JSON.stringify(method), JSON.stringify(apiPath)];
  if (body !== undefined) {
    args.push(JSON.stringify(body));
  }
  const raw = await main.evaluate(
    `(async () => JSON.stringify(await window.tqDesktop.api.request(${args.join(', ')})))()`,
  );
  return JSON.parse(raw);
}

async function apiOk(main, method, apiPath, body) {
  const envelope = await apiRequest(main, method, apiPath, body);
  assert(envelope && envelope.code === 0, `${method} ${apiPath} 返回 ${JSON.stringify(envelope)}`);
  return envelope.data;
}

async function clickByText(main, selector, text) {
  const clicked = await main.evaluate(
    `(() => {
      const target = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
        .find((node) => (node.textContent || '').includes(${JSON.stringify(text)}));
      if (!target) return false;
      target.click();
      return true;
    })()`,
  );
  assert(clicked, `未找到可点击元素 ${selector} 包含 "${text}"`);
}

async function waitApiValue(main, apiPath, key, expected, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const value = await apiOk(main, 'GET', apiPath);
      last = value && value[key];
      if (last === expected) {
        return;
      }
    } catch {
      // 重试。
    }
    await sleep(200);
  }
  throw new Error(`等待 ${apiPath}.${key} = ${JSON.stringify(expected)} 超时，当前 ${JSON.stringify(last)}`);
}

function readLogs(dataDir) {
  const logDir = path.join(dataDir, 'logs');
  if (!fs.existsSync(logDir)) {
    return '';
  }
  return fs.readdirSync(logDir)
    .filter((name) => name.startsWith('tokenquota-') && name.endsWith('.log'))
    .sort()
    .map((name) => fs.readFileSync(path.join(logDir, name), 'utf8'))
    .join('\n');
}

async function waitLogsContain(dataDir, needles, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    last = readLogs(dataDir);
    if (needles.every((needle) => last.includes(needle))) {
      return last;
    }
    await sleep(200);
  }
  throw new Error(`等待日志包含 ${needles.join(', ')} 超时\n当前日志末尾: ${last.slice(-1000)}`);
}

function assertPrivacy(text, label, workspace) {
  const forbidden = [
    ACCOUNT_KEY,
    ACCOUNT_NAME,
    '150.00',
    'Authorization',
    'Bearer ',
    'sk-smoke-secret',
    'smoke-token',
    workspace.root,
    workspace.localAppData,
    workspace.ignoredDataDir,
  ];
  const lower = text.toLowerCase();
  for (const item of forbidden) {
    assert(!lower.includes(item.toLowerCase()), `${label} 不应包含敏感内容: ${item}`);
  }
}

function floatingWindowExists() {
  const result = spawnSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOW_PROBE, '-ClassName', 'TokenQuotaFloatingNative'],
    { encoding: 'utf8', timeout: 10000 },
  );
  return result.status === 0 && (result.stdout || '').includes('found');
}

async function waitForFloatingWindow(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (floatingWindowExists()) {
      return true;
    }
    await sleep(300);
  }
  return false;
}

async function run() {
  const { exe } = parseArgs();
  assert(fs.existsSync(exe), `找不到打包产物: ${exe}`);
  assert(fs.existsSync(PYTHON), `找不到后端 Python 环境: ${PYTHON}`);
  assert(fs.existsSync(WINDOW_PROBE), `找不到窗口探测脚本: ${WINDOW_PROBE}`);
  const checks = [];
  const check = (name) => {
    checks.push(name);
    console.log(`  [通过] ${name}`);
  };
  const workspace = createWorkspace();
  const startedAt = Date.now();
  let session = null;
  try {
    // 1. 首次启动：生产隔离、桥接与安全边界、日志脱敏、诊断包
    session = await launchPackage(exe, workspace);
    await waitAppShell(session.main);
    await waitFor(session.main, `Boolean(document.querySelector('.onboarding'))`, {
      timeoutMs: 20000,
    });
    const shellState = JSON.parse(await session.main.evaluate(`JSON.stringify({
      title: document.title,
      onboarding: Boolean(document.querySelector('.onboarding')),
      hasTq: Boolean(window.tqDesktop),
      bridgeKeys: window.tqDesktop ? Object.keys(window.tqDesktop).sort() : [],
      requireType: typeof window.require,
      processType: typeof window.process,
      csp: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '',
      url: location.href
    })`));
    assert(shellState.title === 'TokenQuota', '窗口标题应为 TokenQuota');
    assert(shellState.onboarding, '全新临时数据目录应显示首次引导');
    assert(shellState.hasTq, '应存在 window.tqDesktop 桥接');
    assert(
      JSON.stringify(shellState.bridgeKeys) === JSON.stringify([
        'api', 'app', 'dialog', 'events', 'floating', 'runtime', 'shell', 'theme', 'window',
      ]),
      `桥接键不完整: ${JSON.stringify(shellState.bridgeKeys)}`,
    );
    assert(shellState.requireType === 'undefined', '渲染进程不应存在 require');
    assert(shellState.processType === 'undefined', '渲染进程不应存在 process');
    assert(shellState.csp.includes("default-src 'self'"), 'CSP 应限制默认来源为 self');
    assert(
      shellState.csp.includes("connect-src ipc: http://ipc.localhost"),
      'CSP 应仅允许 Tauri IPC，禁止渲染进程直连外部网络',
    );
    assert(shellState.url.startsWith('http://tauri.localhost'), `主页面应加载自 tauri.localhost，实际 ${shellState.url}`);
    check('打包启动、引导加载、Tauri 桥接与渲染进程安全边界');

    const info = await apiOk(session.main, 'GET', '/api/v1/system/info');
    assert(info.app_version === EXPECTED_VERSION, `system/info 版本应为 ${EXPECTED_VERSION}`);
    assert(info.db_schema_version === '0002_multi_platform_quota', '新库迁移版本应为 0002_multi_platform_quota');
    assert(info.language === 'zh-CN', '应用语言应为 zh-CN');
    assert(info.os_arch && info.os_arch.length > 0, '应返回系统架构');
    assert(
      path.resolve(info.data_dir).toLowerCase() === path.resolve(workspace.dataDir).toLowerCase(),
      `生产数据目录应位于隔离 LOCALAPPDATA，实际 ${info.data_dir}`,
    );
    assert(!fs.existsSync(workspace.ignoredDataDir), '打包版不应读取 TQ_DATA_DIR');
    assert(fs.existsSync(path.join(workspace.dataDir, 'tokenquota.db')), '应创建真实 SQLite 数据库');
    assert(fs.existsSync(path.join(workspace.dataDir, 'logs')), '应创建日志目录');
    assert(!fs.existsSync(path.join(workspace.dataDir, 'desktop.log')), '数据根目录不应残留 desktop.log');
    const startLogs = await waitLogsContain(workspace.dataDir, ['sidecar_ready', 'app_started']);
    assert(startLogs.includes('"module":"internal"'), '桌面启动日志应转发到后端 internal 日志');
    check('生产模式固定数据目录、忽略测试环境变量、日志进入后端 logs');

    await session.main.evaluate(
      `window.tqDesktop.app.reportError('smoke sk-smoke-secret Bearer smoke-token\\n第二行')`,
    );
    const redactedLogs = await waitLogsContain(workspace.dataDir, ['renderer_error']);
    assert(redactedLogs.includes('[redacted]'), 'renderer_error 应包含脱敏标记');
    assert(!redactedLogs.includes('sk-smoke-secret'), '日志不应包含明文 API Key');
    assert(!redactedLogs.includes('smoke-token'), '日志不应包含明文 Bearer token');
    check('渲染错误日志转发与敏感信息脱敏');

    const freshZip = path.join(workspace.exportDir, 'fresh-diagnostics.zip');
    const exportedFresh = await apiOk(session.main, 'POST', '/api/v1/diagnostics/export', {
      path: freshZip,
    });
    assert(exportedFresh.file_name === 'fresh-diagnostics.zip', '诊断导出文件名不符');
    assert(fs.existsSync(freshZip), '诊断包应实际生成');
    const freshInfo = inspectZip(freshZip);
    assert(freshInfo.environment.app_version === EXPECTED_VERSION, '诊断包版本应一致');
    assert(freshInfo.environment.db_schema_version === '0002_multi_platform_quota', '诊断包 schema 版本应一致');
    assert(freshInfo.environment.app_language === 'zh-CN', '诊断包应包含应用语言');
    assert(freshInfo.environment.os_version, '诊断包应包含 Windows 版本');
    assert(freshInfo.environment.os_arch, '诊断包应包含架构');
    assert(freshInfo.environment.exported_at, '诊断包应包含导出时间');
    assert(Number.isFinite(freshInfo.environment.display_scale), '诊断包应包含缩放比例');
    assert(
      freshInfo.names.some((name) => name.startsWith('logs/tokenquota-') && name.endsWith('.log')),
      '诊断包应包含日志文件',
    );
    assert(
      !freshInfo.names.some((name) => /tokenquota\.db|backups|accounts/i.test(name)),
      '诊断包不应包含数据库或账号文件',
    );
    assert(!Object.prototype.hasOwnProperty.call(freshInfo.environment, 'data_dir'), '诊断包环境信息不应含数据目录');
    assertPrivacy(Object.values(freshInfo.texts).join('\n'), '诊断包', workspace);
    check('全新启动诊断包内容、版本一致与隐私检查');

    let exited = await quitPackage(session);
    session = null;
    assert(exited && exited.code === 0, `首次退出应正常结束，实际 ${JSON.stringify(exited)}`);
    await sleep(300);
    assert(!fs.existsSync(path.join(workspace.dataDir, '.running')), '正常退出后应清理 .running');

    // 2. 预置账号与快照后重启：总览、详情/趋势、设置、原生悬浮窗、主题、诊断、隐私
    const seeded = seedAccount(workspace.dataDir);
    assert(seeded.account_id === 'acc_PKGSMOKE0001', '预置账号失败');

    session = await launchPackage(exe, workspace);
    await waitAppShell(session.main);
    await waitFor(session.main, `Boolean(document.querySelector('.view--dashboard'))`, {
      timeoutMs: 20000,
    });
    await waitFor(session.main, `document.querySelectorAll('.account-card').length === 1`, {
      timeoutMs: 15000,
    });
    const dashboard = JSON.parse(await session.main.evaluate(`JSON.stringify({
      card: document.querySelector('.account-card').textContent,
      summary: document.querySelector('.summary').textContent
    })`));
    assert(dashboard.card.includes(ACCOUNT_NAME), '总览卡片应显示预置账号');
    assert(dashboard.card.includes('150.00'), '总览卡片应显示最新余额 150.00');
    assert(dashboard.summary.includes('150.00'), '汇总应显示 CNY 150.00');
    check('重启后数据保留、总览与汇总显示');

    await session.main.evaluate(`document.querySelector('.account-card').click()`);
    await waitFor(session.main, `Boolean(document.querySelector('.view--detail'))`, {
      timeoutMs: 10000,
    });
    await waitFor(
      session.main,
      `(document.querySelector('.detail-header__name') || {}).textContent === ${JSON.stringify(ACCOUNT_NAME)}`,
      { timeoutMs: 10000 },
    );
    await waitFor(session.main, `Boolean(document.querySelector('.trend-chart__svg'))`, {
      timeoutMs: 10000,
    });
    const trendLines = await session.main.evaluate(`document.querySelectorAll('.trend-chart__line').length`);
    assert(trendLines >= 1, '详情趋势图应有折线');
    await session.main.evaluate(`document.querySelector('.detail-header__back').click()`);
    await waitFor(session.main, `Boolean(document.querySelector('.view--dashboard'))`, {
      timeoutMs: 10000,
    });
    check('详情与 7 天趋势图渲染');

    await session.main.evaluate(`document.querySelector('[data-route="settings"]').click()`);
    await waitFor(session.main, `document.querySelectorAll('.settings-nav__item').length === 7`, {
      timeoutMs: 10000,
    });
    await clickByText(session.main, '.settings-nav__item', '关于');
    await waitFor(
      session.main,
      `(document.querySelector('.about-list') || {}).textContent.includes('v${EXPECTED_VERSION}')`,
      { timeoutMs: 10000 },
    );
    const aboutText = await session.main.evaluate(`document.querySelector('.about-list').textContent`);
    assert(aboutText.includes('0002_multi_platform_quota'), '关于页应显示数据库结构版本');
    assert(
      aboutText.toLowerCase().includes(path.resolve(workspace.dataDir).toLowerCase()),
      '关于页应显示隔离数据目录',
    );
    check('关于页应用版本、数据库结构版本与数据位置');

    await clickByText(session.main, '.settings-nav__item', '悬浮窗');
    await waitFor(session.main, `Boolean(document.querySelector('#setting-floating-visible'))`, {
      timeoutMs: 10000,
    });
    await session.main.evaluate(`document.querySelector('#setting-floating-visible').click()`);
    await waitApiValue(session.main, '/api/v1/settings', 'floating_visible', true);
    const floatingData = await apiOk(session.main, 'GET', '/api/v1/floating');
    assert(
      floatingData && floatingData.resolved_account_id === 'acc_PKGSMOKE0001',
      '悬浮窗应解析到预置账号',
    );
    assert(JSON.stringify(floatingData).includes('150.00'), '悬浮窗数据应包含最新余额 150.00');
    const floatingShown = await waitForFloatingWindow();
    assert(floatingShown, '应显示原生 TokenQuotaFloatingNative 窗口');

    await clickByText(session.main, '.settings-nav__item', '外观');
    await waitFor(session.main, `Boolean(document.querySelector('#setting-theme-dark'))`, {
      timeoutMs: 10000,
    });
    await session.main.evaluate(`document.querySelector('#setting-theme-dark').click()`);
    await waitFor(session.main, `document.documentElement.getAttribute('data-theme') === 'dark'`, {
      timeoutMs: 10000,
    });
    await waitApiValue(session.main, '/api/v1/settings', 'theme', 'dark');
    check('设置即时保存、原生悬浮窗显示与主题切换');

    const seededZip = path.join(workspace.exportDir, 'seeded-diagnostics.zip');
    await apiOk(session.main, 'POST', '/api/v1/diagnostics/export', { path: seededZip });
    const seededInfo = inspectZip(seededZip);
    assert(seededInfo.environment.app_version === EXPECTED_VERSION, '预置数据诊断包版本应一致');
    assert(seededInfo.environment.db_schema_version === '0002_multi_platform_quota', '预置数据诊断包 schema 版本应一致');
    assertPrivacy(Object.values(seededInfo.texts).join('\n'), '预置数据诊断包', workspace);
    const logsText = readLogs(workspace.dataDir);
    assert(logsText.length > 0, '应生成后端日志');
    assertPrivacy(logsText, '后端日志', workspace);
    check('含账号数据时诊断包与日志不含 Key/账号名/余额/路径');

    exited = await quitPackage(session);
    session = null;
    assert(exited && exited.code === 0, `第二次退出应正常结束，实际 ${JSON.stringify(exited)}`);
    await sleep(300);
    assert(!fs.existsSync(path.join(workspace.dataDir, '.running')), '退出后应清理 .running');

    console.log(`\nTauri 打包产物冒烟通过：${checks.length} 项，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    console.log(`产物: ${exe}`);
  } catch (error) {
    console.error(`\nTauri 打包产物冒烟失败: ${error.message}`);
    if (session) {
      await quitPackage(session);
      session = null;
    }
    try {
      const rows = fs.readFileSync(workspace.logFile, 'utf8');
      console.error('--- Tauri 输出（末尾）---');
      console.error(rows.slice(-2000));
    } catch {
      // 无输出文件。
    }
    try {
      const logs = readLogs(workspace.dataDir);
      console.error('--- 后端日志（末尾）---');
      console.error(logs.slice(-2000));
    } catch {
      // 无后端日志。
    }
    process.exitCode = 1;
    return;
  } finally {
    try {
      if (process.env.TQ_KEEP_TMP !== '1') {
        fs.rmSync(workspace.root, { recursive: true, force: true });
      }
    } catch {
      // Windows 文件锁可能延迟释放，保留临时目录不影响结果。
    }
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
