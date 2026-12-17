'use strict';

const { sleep, waitFor } = require('./cdp.js');

async function waitText(client, selector, text, options = {}) {
  const expression = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some((node) => (node.textContent || '').includes(${JSON.stringify(text)}))`;
  return waitFor(client, expression, options);
}

async function waitSelector(client, selector, options = {}) {
  return waitFor(
    client,
    `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    options,
  );
}

async function waitGone(client, selector, options = {}) {
  return waitFor(
    client,
    `!document.querySelector(${JSON.stringify(selector)})`,
    options,
  );
}

async function waitToast(client, text, timeoutMs = 10000) {
  return waitFor(
    client,
    `Array.from(document.querySelectorAll('.toast__message')).some((node) => (node.textContent || '').includes(${JSON.stringify(text)}))`,
    { timeoutMs, intervalMs: 150 },
  );
}

async function clickText(client, selector, text, { exact = false } = {}) {
  const result = await client.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const target = nodes.find((node) => {
      const value = (node.textContent || '').trim();
      return ${exact ? `value === ${JSON.stringify(text)}` : `value.includes(${JSON.stringify(text)})`};
    });
    if (!target) return false;
    target.click();
    return true;
  })()`);
  if (!result) {
    throw new Error(`未找到可点击元素: ${selector} 包含 ${text}`);
  }
  await sleep(60);
  return result;
}

async function clickSelector(client, selector, index = 0) {
  const result = await client.evaluate(`(() => {
    const target = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!target) return false;
    target.click();
    return true;
  })()`);
  if (!result) {
    throw new Error(`未找到可点击选择器: ${selector}[${index}]`);
  }
  await sleep(60);
  return result;
}

async function setInputValue(client, selector, value, eventName = 'change') {
  const result = await client.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) return false;
    input.focus();
    input.value = ${JSON.stringify(String(value))};
    input.dispatchEvent(new Event(${JSON.stringify(eventName)}, { bubbles: true }));
    return true;
  })()`);
  if (!result) {
    throw new Error(`未找到输入框: ${selector}`);
  }
  await sleep(60);
  return result;
}

async function apiRaw(client, method, apiPath, body) {
  const bodyScript = body === undefined ? 'undefined' : JSON.stringify(body);
  return client.evaluateJson(`(async () => {
    const body = ${bodyScript};
    const result = await window.tqDesktop.api.request(${JSON.stringify(method)}, ${JSON.stringify(apiPath)}, body);
    return JSON.stringify(result);
  })()`);
}

async function apiOk(client, method, apiPath, body) {
  const envelope = await apiRaw(client, method, apiPath, body);
  if (!envelope || envelope.code !== 0) {
    throw new Error(`${method} ${apiPath} 失败: ${JSON.stringify(envelope)}`);
  }
  return envelope.data;
}

module.exports = {
  waitText,
  waitSelector,
  waitGone,
  waitToast,
  clickText,
  clickSelector,
  setInputValue,
  apiRaw,
  apiOk,
};
