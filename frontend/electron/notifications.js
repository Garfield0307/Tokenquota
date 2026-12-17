'use strict';

const { Notification } = require('electron');

const CLOSE_HINT_TEXT = '应用已最小化到托盘，余额刷新与提醒将继续运行';

class NotificationManager {
  constructor({ logBuffer, onActivate }) {
    this._logBuffer = logBuffer;
    this._onActivate = onActivate;
    this._active = new Set();
  }

  isSupported() {
    try {
      return typeof Notification === 'function' && Notification.isSupported();
    } catch {
      return false;
    }
  }

  showBusiness(payload) {
    if (
      !payload
      || typeof payload !== 'object'
      || typeof payload.title !== 'string'
      || typeof payload.body !== 'string'
    ) {
      return;
    }
    if (!this.isSupported()) {
      this._logResult(payload, 'failed', 'unsupported');
      return;
    }
    try {
      const notification = new Notification({
        title: payload.title,
        body: payload.body,
      });
      this._active.add(notification);
      notification.on('click', () => {
        this._active.delete(notification);
        if (typeof this._onActivate === 'function') {
          this._onActivate(payload);
        }
      });
      notification.on('close', () => {
        this._active.delete(notification);
      });
      notification.on('failed', () => {
        this._active.delete(notification);
        this._logResult(payload, 'failed', 'notification_failed');
      });
      notification.show();
      this._logResult(payload, 'success', null);
    } catch {
      this._logResult(payload, 'failed', 'exception');
    }
  }

  showCloseHint() {
    if (!this.isSupported()) {
      this._logCloseHint(false, 'unsupported');
      return false;
    }
    try {
      const notification = new Notification({
        title: 'TokenQuota',
        body: CLOSE_HINT_TEXT,
      });
      this._active.add(notification);
      notification.on('click', () => {
        this._active.delete(notification);
        if (typeof this._onActivate === 'function') {
          this._onActivate({ kind: 'summary', target: { type: 'main', account_id: null } });
        }
      });
      notification.on('close', () => {
        this._active.delete(notification);
      });
      notification.show();
      this._logCloseHint(true, null);
      return true;
    } catch {
      this._logCloseHint(false, 'exception');
      return false;
    }
  }

  _logResult(payload, result, reason) {
    if (!this._logBuffer) {
      return;
    }
    const fields = { result };
    if (typeof payload.notification_id === 'string') {
      fields.notification_id = payload.notification_id;
    }
    if (typeof payload.notification_type === 'string') {
      fields.notification_type = payload.notification_type;
    } else if (payload.kind === 'summary') {
      fields.notification_type = 'summary';
    }
    if (reason) {
      fields.reason = reason;
    }
    this._logBuffer.push({
      level: result === 'success' ? 'INFO' : 'WARN',
      module: 'notification',
      event: 'notification_send_result',
      message: result === 'success' ? '系统通知已发送' : '系统通知发送失败',
      fields,
    });
  }

  _logCloseHint(success, reason) {
    if (!this._logBuffer) {
      return;
    }
    const fields = { result: success ? 'success' : 'failed' };
    if (reason) {
      fields.reason = reason;
    }
    this._logBuffer.push({
      level: success ? 'INFO' : 'WARN',
      module: 'notification',
      event: 'close_hint_result',
      message: success ? '关闭到托盘提示已发送' : '关闭到托盘提示发送失败',
      fields,
    });
  }
}

module.exports = { NotificationManager, CLOSE_HINT_TEXT };
