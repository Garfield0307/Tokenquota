function parsePointTime(point) {
  const date = new Date(point.fetchedAt);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

export function buildTrendSegments(points, gapSeconds) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const gapMs = Math.max(0, Number(gapSeconds) || 0) * 1000;
  const segments = [];
  let current = [];
  let previousTime = null;
  for (const point of points) {
    const time = parsePointTime(point);
    if (time === null) {
      continue;
    }
    if (previousTime !== null && gapMs > 0 && time - previousTime > gapMs) {
      if (current.length > 0) {
        segments.push(current);
      }
      current = [];
    }
    current.push(point);
    previousTime = time;
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

function decimalToScaled(value, digits) {
  if (typeof value !== 'string') {
    return 0n;
  }
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) {
    return 0n;
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const fraction = `${match[3] || ''}`.padEnd(digits, '0').slice(0, digits);
  const combined = `${match[2]}${fraction}`.replace(/^0+(?=\d)/, '') || '0';
  return sign * BigInt(combined);
}

export function decimalPlaces(value) {
  if (typeof value !== 'string') {
    return 0;
  }
  const index = value.indexOf('.');
  return index === -1 ? 0 : Math.min(18, value.length - index - 1);
}

export function scaleDecimalPoints(points) {
  const values = (points || []).map((point) => point.totalBalance);
  const maxFraction = values.reduce((max, value) => Math.max(max, decimalPlaces(value)), 0);
  const scaled = values.map((value) => decimalToScaled(value, maxFraction));
  let min = scaled.length > 0 ? scaled[0] : 0n;
  let max = scaled.length > 0 ? scaled[0] : 0n;
  for (const value of scaled) {
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  return { scaled, min, max, maxFraction };
}

export function scaledToDecimalString(value, fractionDigits) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const text = absolute.toString().padStart(fractionDigits + 1, '0');
  if (fractionDigits === 0) {
    return `${negative ? '-' : ''}${text}`;
  }
  const integer = text.slice(0, text.length - fractionDigits);
  const fraction = text.slice(text.length - fractionDigits);
  return `${negative ? '-' : ''}${integer}.${fraction}`;
}

export function findNearestIndex(positions, target) {
  if (!Array.isArray(positions) || positions.length === 0) {
    return -1;
  }
  let low = 0;
  let high = positions.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (positions[mid] < target) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  if (low > 0 && Math.abs(positions[low - 1] - target) <= Math.abs(positions[low] - target)) {
    return low - 1;
  }
  return low;
}
