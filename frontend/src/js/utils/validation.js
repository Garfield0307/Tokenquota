export function validateInterval(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) {
    return { ok: false, message: '刷新间隔必须是 1–60 的整数' };
  }
  const value = Number.parseInt(text, 10);
  if (value < 1 || value > 60) {
    return { ok: false, message: '刷新间隔必须是 1–60 的整数' };
  }
  return { ok: true, value };
}

export function normalizeThreshold(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    return { ok: true, value: '0.00' };
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    return { ok: false, message: '请输入不小于 0 且最多 2 位小数的金额' };
  }
  const [integerPart, fractionPart = ''] = text.split('.');
  const integer = integerPart.replace(/^0+(?=\d)/, '') || '0';
  const fraction = `${fractionPart}00`.slice(0, 2);
  return { ok: true, value: `${integer}.${fraction}` };
}

export function validateQuotaAlertPercent(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) {
    return { ok: false, message: '请输入 1–100 的整数' };
  }
  const value = Number.parseInt(text, 10);
  if (value < 1 || value > 100) {
    return { ok: false, message: '请输入 1–100 的整数' };
  }
  return { ok: true, value };
}

export function validateApiKey(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    return { ok: false, message: 'API Key 不能为空' };
  }
  if (text.length > 200) {
    return { ok: false, message: 'API Key 长度不能超过 200 个字符' };
  }
  return { ok: true, value: text };
}

export function validateAccountName(raw, { allowEmpty = true } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) {
    if (allowEmpty) {
      return { ok: true, value: '' };
    }
    return { ok: false, message: '备注名不能为空' };
  }
  if (text.length > 30) {
    return { ok: false, message: '备注名长度需为 1–30 个字符' };
  }
  return { ok: true, value: text };
}
