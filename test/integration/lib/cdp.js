'use strict';

const http = require('node:http');

function fetchJson(port, path = '/json') {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTarget(port, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const targets = await fetchJson(port, '/json');
      const target = targets.find(predicate);
      if (target) {
        return target;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`等待 Electron 页面超时: ${lastError ? lastError.message : '未找到目标'}`);
}

async function connectTarget(port, predicate, timeoutMs = 20000) {
  const target = await waitForTarget(port, predicate, timeoutMs);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  let closed = false;
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((arg) => arg.value || arg.description || '').join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(msg.params.entry.text);
    }
  });
  ws.addEventListener('close', () => {
    closed = true;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('DevTools 连接已关闭'));
    }
    pending.clear();
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error('DevTools 连接已关闭'));
      return;
    }
    const id = ++sequence;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`DevTools 请求超时: ${method}`));
      }
    }, 20000);
    pending.set(id, { resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    }
  });
  await send('Runtime.enable');
  await send('Log.enable');
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.result && result.result.exceptionDetails) {
      const details = result.result.exceptionDetails;
      throw new Error(details.exception?.description || details.text || '页面脚本执行失败');
    }
    return result.result?.result?.value;
  }
  async function evaluateJson(expression) {
    const raw = await evaluate(expression);
    if (typeof raw !== 'string') {
      return raw;
    }
    return JSON.parse(raw);
  }
  return {
    target,
    ws,
    errors,
    send,
    evaluate,
    evaluateJson,
    close() {
      try {
        ws.close();
      } catch {
        // Ignore close failures.
      }
    },
  };
}

async function waitFor(client, expression, { timeoutMs = 15000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await client.evaluate(expression);
      if (last) {
        return last;
      }
    } catch {
      // Retry while page reloads.
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待条件超时: ${expression}`);
}

module.exports = {
  fetchJson,
  sleep,
  waitForTarget,
  connectTarget,
  waitFor,
};
