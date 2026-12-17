const CURRENCY_SYMBOLS = Object.freeze({
  CNY: '¥',
  USD: '$',
});

export function splitDecimal(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const text = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    return null;
  }
  const sign = match[1] === '-' ? '-' : '';
  const integerPart = match[2].replace(/^0+(?=\d)/, '') || '0';
  const fractionPart = match[3] || '';
  return { sign, integerPart, fractionPart };
}

export function formatMoney(value, { minFraction = 2 } = {}) {
  const parts = splitDecimal(value);
  if (!parts) {
    return typeof value === 'string' && value.trim() ? value.trim() : '--';
  }
  let fraction = parts.fractionPart;
  if (fraction.length < minFraction) {
    fraction = fraction.padEnd(minFraction, '0');
  }
  const grouped = parts.integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = parts.sign && !(parts.integerPart === '0' && /^0*$/.test(fraction))
    ? '-'
    : '';
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}

export function currencySymbol(currency) {
  if (typeof currency !== 'string' || !currency) {
    return '';
  }
  const normalized = currency.toUpperCase();
  return CURRENCY_SYMBOLS[normalized] || currency;
}

export function formatCurrencyAmount(currency, amount) {
  const symbol = currencySymbol(currency);
  const formatted = formatMoney(amount);
  return symbol ? `${symbol} ${formatted}` : formatted;
}

export function floatingSizeClass(text) {
  const length = String(text || '').length;
  if (length >= 17) {
    return 'is-micro';
  }
  if (length >= 15) {
    return 'is-tiny';
  }
  if (length >= 13) {
    return 'is-xxlong';
  }
  if (length >= 11) {
    return 'is-xlong';
  }
  if (length >= 9) {
    return 'is-long';
  }
  return '';
}

export function formatAxisAmount(amount) {
  const formatted = formatMoney(amount);
  if (formatted === '--') {
    return formatted;
  }
  const negative = formatted.startsWith('-');
  const unsigned = negative ? formatted.slice(1) : formatted;
  const [integer, fraction = ''] = unsigned.split('.');
  const digits = integer.replace(/,/g, '');
  const prefix = negative ? '-' : '';
  if (digits.length > 8) {
    return `${prefix}${digits.slice(0, digits.length - 8)}.${digits.slice(digits.length - 8, digits.length - 7)}亿`;
  }
  if (digits.length > 4) {
    return `${prefix}${digits.slice(0, -4)}.${digits.slice(-4, -3)}万`;
  }
  const trimmedFraction = fraction.length > 2 ? fraction.slice(0, 2) : fraction;
  return `${prefix}${formatMoney(`${digits}${trimmedFraction ? `.${trimmedFraction}` : ''}`)}`;
}
