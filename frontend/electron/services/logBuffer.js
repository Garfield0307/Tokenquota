'use strict';

const { sanitizeLogEntry } = require('./ipcValidation');

const DEFAULT_MAX_PENDING = 200;

class LogBuffer {
  constructor({ flush, maxPending }) {
    this._flush = flush;
    this._maxPending = maxPending || DEFAULT_MAX_PENDING;
    this._pending = [];
    this._ready = false;
  }

  setReady(ready) {
    const next = Boolean(ready);
    if (this._ready === next) {
      return;
    }
    this._ready = next;
    if (next && this._pending.length > 0) {
      const entries = this._pending.splice(0, this._pending.length);
      this._send(entries);
    }
  }

  isReady() {
    return this._ready;
  }

  push(entry) {
    const clean = sanitizeLogEntry(entry);
    if (!this._ready) {
      this._pending.push(clean);
      if (this._pending.length > this._maxPending) {
        this._pending.splice(0, this._pending.length - this._maxPending);
      }
      return;
    }
    this._send([clean]);
  }

  _send(entries) {
    let result;
    try {
      result = this._flush(entries);
    } catch {
      return;
    }
    if (result && typeof result.then === 'function') {
      result.catch(() => {});
    }
  }
}

module.exports = { LogBuffer, DEFAULT_MAX_PENDING };
