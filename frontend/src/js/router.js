export const SETTINGS_SECTIONS = Object.freeze([
  'general',
  'notifications',
  'appearance',
  'floating',
  'data',
  'diagnostics',
  'about',
]);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseRoute(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
  if (!raw) {
    return { name: 'dashboard', accountId: null, section: null };
  }
  const segments = raw.split('/').filter(Boolean);
  const head = segments[0];
  if (head === 'detail' && segments[1]) {
    return { name: 'detail', accountId: safeDecode(segments[1]), section: null };
  }
  if (head === 'accounts') {
    return { name: 'accounts', accountId: null, section: null };
  }
  if (head === 'settings') {
    const section = SETTINGS_SECTIONS.includes(segments[1]) ? segments[1] : 'general';
    return { name: 'settings', accountId: null, section };
  }
  if (head === 'onboarding') {
    return { name: 'onboarding', accountId: null, section: null };
  }
  return { name: 'dashboard', accountId: null, section: null };
}

export function buildHash(route) {
  const name = route && route.name ? route.name : 'dashboard';
  if (name === 'detail' && route.accountId) {
    return `#/detail/${encodeURIComponent(route.accountId)}`;
  }
  if (name === 'accounts') {
    return '#/accounts';
  }
  if (name === 'settings') {
    const section = SETTINGS_SECTIONS.includes(route.section) ? route.section : 'general';
    return `#/settings/${section}`;
  }
  if (name === 'onboarding') {
    return '#/onboarding';
  }
  return '#/dashboard';
}

export function sameRoute(first, second) {
  if (!first || !second) {
    return false;
  }
  return first.name === second.name
    && (first.accountId || null) === (second.accountId || null)
    && (first.section || null) === (second.section || null);
}

export function createRouter({ onChange, getHash, setHash }) {
  const readHash = getHash || (() => window.location.hash);
  const writeHash = setHash || ((value) => {
    window.location.hash = value;
  });
  let current = parseRoute(readHash());
  const handleHashChange = () => {
    const next = parseRoute(readHash());
    if (sameRoute(current, next)) {
      return;
    }
    current = next;
    if (typeof onChange === 'function') {
      onChange(next);
    }
  };
  return {
    start() {
      window.addEventListener('hashchange', handleHashChange);
    },
    stop() {
      window.removeEventListener('hashchange', handleHashChange);
    },
    getRoute() {
      return current;
    },
    navigate(route, { replace = false } = {}) {
      const next = {
        name: route.name || 'dashboard',
        accountId: route.accountId || null,
        section: route.section || null,
      };
      const hash = buildHash(next);
      const currentHash = readHash();
      current = next;
      if (currentHash !== hash) {
        if (replace) {
          window.history.replaceState(null, '', hash);
        } else {
          writeHash(hash);
        }
      }
      if (typeof onChange === 'function') {
        onChange(next);
      }
    },
  };
}
