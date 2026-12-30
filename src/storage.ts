// Storage throws when it's blocked or full. The app then still works, it just forgets.
export function read<T>(key: string, fallback: T, storage: 'localStorage' | 'sessionStorage' = 'localStorage'): T {
  try {
    const value = window[storage].getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function write(key: string, value: unknown, storage: 'localStorage' | 'sessionStorage' = 'localStorage') {
  try {
    if (value === undefined) window[storage].removeItem(key);
    else window[storage].setItem(key, JSON.stringify(value));
  } catch {
    // not saved
  }
}
