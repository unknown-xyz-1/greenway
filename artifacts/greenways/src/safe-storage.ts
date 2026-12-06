/**
 * Web Storage access that cannot take the page down.
 *
 * Anti-detect browsers (Dolphin Anty, Multilogin, ...) and hardened privacy
 * profiles routinely deny Web Storage. `window.localStorage` is an accessor
 * property: merely reading it throws `SecurityError` when storage is blocked,
 * it does not return null.
 *
 * Our age gate reads storage inside a `useState` initializer, which React
 * runs during render, so a single throw unmounts the whole tree and the user
 * gets a blank page. Every storage touch in the app goes through this module
 * instead: it probes once, falls back to an in-memory map, and never throws.
 *
 * The memory fallback deliberately survives for the tab's lifetime, so the
 * age gate does not reappear on every render when storage is unavailable.
 */

const memory = new Map<string, string>();

let probed: Storage | null | undefined;

function resolve(): Storage | null {
  if (probed !== undefined) return probed;

  try {
    const store = window.localStorage;
    const probe = "__greenway_storage_probe__";
    // Safari private mode and quota-exhausted profiles expose the object but
    // throw on write, so a read-only probe is not enough.
    store.setItem(probe, "1");
    store.removeItem(probe);
    probed = store;
  } catch {
    probed = null;
  }

  return probed;
}

export function readKey(key: string): string | null {
  const store = resolve();
  if (!store) return memory.get(key) ?? null;

  try {
    const value = store.getItem(key);
    if (value !== null) memory.set(key, value);
    return value;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeKey(key: string, value: string): void {
  memory.set(key, value);

  const store = resolve();
  if (!store) return;

  try {
    store.setItem(key, value);
  } catch {
    // Quota exceeded or a late denial — the in-memory copy still holds it.
  }
}

export function removeKey(key: string): void {
  memory.delete(key);

  const store = resolve();
  if (!store) return;

  try {
    store.removeItem(key);
  } catch {
    // Nothing actionable: the value is already gone from the fallback.
  }
}

/** True when durable storage is usable (diagnostics / feature flags). */
export function hasStorage(): boolean {
  return resolve() !== null;
}
