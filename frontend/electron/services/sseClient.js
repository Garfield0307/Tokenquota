'use strict';

const http = require('node:http');
const { parseSseChunk, parseSseEvent } = require('./sseParser');

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30000;

class SseClient {
  constructor({ getBaseUrl, getToken, onEvent, onReconnect, onStateChange, random }) {
    this._getBaseUrl = getBaseUrl;
    this._getToken = getToken;
    this._onEvent = onEvent;
    this._onReconnect = onReconnect;
    this._onStateChange = onStateChange;
    this._random = random || Math.random;
    this._stopped = true;
    this._connected = false;
    this._everConnected = false;
    this._attempt = 0;
    this._timer = null;
    this._request = null;
    this._generation = 0;
  }

  start() {
    if (!this._stopped) {
      return;
    }
    this._stopped = false;
    this._attempt = 0;
    this._everConnected = false;
    this._connect();
  }

  stop() {
    this._stopped = true;
    this._generation += 1;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._request) {
      this._request.destroy();
      this._request = null;
    }
    this._setConnected(false);
  }

  isConnected() {
    return this._connected;
  }

  _setConnected(value) {
    if (this._connected === value) {
      return;
    }
    this._connected = value;
    if (typeof this._onStateChange === 'function') {
      this._onStateChange(value);
    }
  }

  _connect() {
    if (this._stopped) {
      return;
    }
    const base = this._getBaseUrl();
    const token = this._getToken();
    if (!base || !token) {
      this._scheduleReconnect();
      return;
    }
    let target;
    try {
      target = new URL('/api/v1/events', base);
    } catch {
      this._scheduleReconnect();
      return;
    }
    const generation = ++this._generation;
    let pending = '';
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
      },
      (res) => {
        if (generation !== this._generation || this._stopped) {
          res.resume();
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          this._handleDisconnect(generation);
          return;
        }
        this._attempt = 0;
        this._setConnected(true);
        const isReconnect = this._everConnected;
        this._everConnected = true;
        if (isReconnect && typeof this._onReconnect === 'function') {
          this._onReconnect();
        }
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (generation !== this._generation || this._stopped) {
            return;
          }
          const parsedChunk = parseSseChunk(pending, chunk);
          pending = parsedChunk.rest;
          for (const rawEvent of parsedChunk.events) {
            const payload = parseSseEvent(rawEvent);
            if (payload && typeof this._onEvent === 'function') {
              this._onEvent(payload);
            }
          }
        });
        res.on('end', () => this._handleDisconnect(generation));
        res.on('error', () => this._handleDisconnect(generation));
      },
    );
    req.on('error', () => this._handleDisconnect(generation));
    this._request = req;
    req.end();
  }

  _handleDisconnect(generation) {
    if (generation !== this._generation) {
      return;
    }
    this._generation += 1;
    const request = this._request;
    this._request = null;
    if (request) {
      request.destroy();
    }
    this._setConnected(false);
    if (!this._stopped) {
      this._scheduleReconnect();
    }
  }

  _scheduleReconnect() {
    if (this._stopped || this._timer) {
      return;
    }
    const exponent = Math.min(this._attempt, 6);
    const baseDelay = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * (2 ** exponent));
    const jitter = 0.8 + this._random() * 0.4;
    const delay = Math.max(INITIAL_BACKOFF_MS, Math.round(baseDelay * jitter));
    this._attempt += 1;
    this._timer = setTimeout(() => {
      this._timer = null;
      this._connect();
    }, delay);
  }
}

module.exports = { SseClient, INITIAL_BACKOFF_MS, MAX_BACKOFF_MS };
