'use strict';

const http = require('node:http');

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10000;

function unavailable() {
  return { code: 50001, message: '本地服务不可用', data: null };
}

function invalidResponse() {
  return { code: 50000, message: '本地服务响应异常', data: null };
}

class ApiClient {
  constructor({ getBaseUrl, getToken }) {
    this._getBaseUrl = getBaseUrl;
    this._getToken = getToken;
  }

  request(method, apiPath, body, options = {}) {
    const base = this._getBaseUrl();
    const token = this._getToken();
    if (!base || !token) {
      return Promise.resolve(unavailable());
    }
    let target;
    try {
      target = new URL(apiPath, base);
    } catch {
      return Promise.resolve(unavailable());
    }
    const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    let payload = null;
    if (body !== undefined) {
      try {
        payload = Buffer.from(JSON.stringify(body), 'utf8');
      } catch {
        return Promise.resolve(invalidResponse());
      }
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(payload.length);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(value);
      };

      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: `${target.pathname}${target.search}`,
          method,
          headers,
        },
        (res) => {
          const chunks = [];
          let received = 0;
          res.on('data', (chunk) => {
            received += chunk.length;
            if (received > MAX_RESPONSE_BYTES) {
              req.destroy();
              finish(invalidResponse());
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            try {
              const text = Buffer.concat(chunks).toString('utf8');
              const parsed = JSON.parse(text);
              if (!parsed || typeof parsed !== 'object' || typeof parsed.code !== 'number') {
                finish(invalidResponse());
                return;
              }
              finish(parsed);
            } catch {
              finish(invalidResponse());
            }
          });
          res.on('error', () => finish(unavailable()));
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish(unavailable());
      });
      req.on('error', () => finish(unavailable()));
      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  get(apiPath, options) {
    return this.request('GET', apiPath, undefined, options);
  }

  post(apiPath, body, options) {
    return this.request('POST', apiPath, body, options);
  }

  put(apiPath, body, options) {
    return this.request('PUT', apiPath, body, options);
  }

  patch(apiPath, body, options) {
    return this.request('PATCH', apiPath, body, options);
  }

  delete(apiPath, options) {
    return this.request('DELETE', apiPath, undefined, options);
  }
}

module.exports = { ApiClient, unavailable, invalidResponse };
