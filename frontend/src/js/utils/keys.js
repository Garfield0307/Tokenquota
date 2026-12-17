function isPlainObject(value) {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function camelKey(key) {
  return String(key).replace(/_([a-z0-9])/g, (_match, letter) => letter.toUpperCase());
}

export function snakeKey(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

export function toCamel(value) {
  if (Array.isArray(value)) {
    return value.map((item) => toCamel(item));
  }
  if (isPlainObject(value)) {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[camelKey(key)] = toCamel(item);
    }
    return result;
  }
  return value;
}

export function toSnake(value) {
  if (Array.isArray(value)) {
    return value.map((item) => toSnake(item));
  }
  if (isPlainObject(value)) {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[snakeKey(key)] = toSnake(item);
    }
    return result;
  }
  return value;
}
