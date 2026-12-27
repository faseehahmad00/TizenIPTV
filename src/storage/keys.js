/** Storage key names — migrate from legacy tizen_iptv_* once. */

export function storageKey(name) {
  const next = `hometv_${name}`;
  const legacy = `tizen_iptv_${name}`;
  try {
    if (localStorage.getItem(next) == null) {
      const old = localStorage.getItem(legacy);
      if (old != null) {
        localStorage.setItem(next, old);
        localStorage.removeItem(legacy);
      }
    }
  } catch {
    /* ignore */
  }
  return next;
}

export function removeStorageKey(name) {
  try {
    localStorage.removeItem(`hometv_${name}`);
    localStorage.removeItem(`tizen_iptv_${name}`);
  } catch {
    /* ignore */
  }
}
