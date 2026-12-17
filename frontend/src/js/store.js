export function createInitialState() {
  return {
    initialized: false,
    bootstrapError: null,
    settings: null,
    platforms: [],
    platformsLoaded: false,
    accounts: [],
    accountsLoaded: false,
    summary: null,
    summaryLoaded: false,
    floating: null,
    systemInfo: null,
    refresh: {
      rounds: {},
      lastResult: null,
      lastCompletedRoundId: null,
    },
    ui: {
      route: { name: 'dashboard', accountId: null, section: null },
      clearFailure: null,
      focusAccountId: null,
      resyncError: null,
      lastAccountEvent: null,
    },
  };
}

export function sortAccounts(accounts) {
  return [...(accounts || [])].sort((first, second) => {
    const left = String(first.createdAt || '');
    const right = String(second.createdAt || '');
    if (left !== right) {
      return right.localeCompare(left);
    }
    return String(first.id || '').localeCompare(String(second.id || ''));
  });
}

export function upsertAccount(accounts, account) {
  if (!account || !account.id) {
    return accounts || [];
  }
  const list = accounts || [];
  const exists = list.some((item) => item.id === account.id);
  const next = exists
    ? list.map((item) => (item.id === account.id ? { ...item, ...account } : item))
    : [...list, account];
  return sortAccounts(next);
}

export function applyAccountEvent(accounts, event) {
  if (!event || typeof event !== 'object') {
    return accounts || [];
  }
  const list = accounts || [];
  if (event.action === 'deleted') {
    return list.filter((item) => item.id !== event.accountId);
  }
  if (event.account && event.account.id) {
    return upsertAccount(list, event.account);
  }
  return list;
}

export function applyRefreshProgress(refresh, round) {
  if (!round || typeof round !== 'object' || !round.roundId) {
    return refresh;
  }
  const rounds = { ...refresh.rounds };
  let lastCompletedRoundId = refresh.lastCompletedRoundId;
  if (round.status === 'running') {
    rounds[round.roundId] = round;
  } else {
    delete rounds[round.roundId];
    lastCompletedRoundId = round.roundId;
  }
  return { ...refresh, rounds, lastCompletedRoundId };
}

export function applyRefreshResult(refresh, result) {
  if (!result || typeof result !== 'object' || !result.roundId) {
    return refresh;
  }
  const rounds = { ...refresh.rounds };
  delete rounds[result.roundId];
  return {
    ...refresh,
    rounds,
    lastResult: result,
    lastCompletedRoundId: result.roundId,
  };
}

export function normalizeRefreshStatus(status) {
  const rounds = {};
  if (status && Array.isArray(status.rounds)) {
    for (const round of status.rounds) {
      if (round && round.roundId && round.status === 'running') {
        rounds[round.roundId] = round;
      }
    }
  }
  return rounds;
}

export function selectManualGlobalRound(refresh) {
  if (!refresh || !refresh.rounds) {
    return null;
  }
  const rounds = Object.values(refresh.rounds).filter(
    (round) => round && round.triggerSource === 'manual_global' && round.status === 'running',
  );
  if (rounds.length === 0) {
    return null;
  }
  rounds.sort((first, second) => String(second.startedAt || '').localeCompare(String(first.startedAt || '')));
  return rounds[0];
}

export function createStore(initialState = createInitialState()) {
  let state = initialState;
  const listeners = new Set();
  const notify = (changedKeys) => {
    for (const listener of Array.from(listeners)) {
      try {
        listener(state, changedKeys);
      } catch {
        // A broken subscriber must not stop other views from updating.
      }
    }
  };
  return {
    getState() {
      return state;
    },
    patch(partial) {
      if (!partial || typeof partial !== 'object') {
        return;
      }
      const keys = Object.keys(partial);
      if (keys.length === 0) {
        return;
      }
      const changed = [];
      for (const key of keys) {
        if (state[key] !== partial[key]) {
          changed.push(key);
        }
      }
      if (changed.length === 0) {
        return;
      }
      state = { ...state, ...partial };
      notify(changed);
    },
    subscribe(listener) {
      if (typeof listener !== 'function') {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const store = createStore();
