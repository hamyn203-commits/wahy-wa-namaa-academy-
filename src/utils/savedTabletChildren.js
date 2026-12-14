export const SAVED_TABLET_CHILDREN_KEY = 'wwn_tablet_children_v1';
const MAX_SAVED_CHILDREN = 8;

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
}

/**
 * Strictly keep only non-sensitive display metadata `{ code, name, avatarPreset }`.
 * Never persist PIN, password, token, refreshToken, email, or qrToken.
 */
export function sanitizeTabletChildRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const code = String(raw.code || raw.childLoginCode || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!code || !/^[A-Z0-9-]{4,32}$/.test(code)) return null;
  return {
    code,
    name: String(raw.name || '').trim().slice(0, 80),
    avatarPreset: String(raw.avatarPreset || '').trim().toLowerCase().slice(0, 24),
  };
}

export function readSavedTabletChildren(storage) {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(SAVED_TABLET_CHILDREN_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const list = [];
    for (const item of parsed) {
      const clean = sanitizeTabletChildRecord(item);
      if (!clean || seen.has(clean.code)) continue;
      seen.add(clean.code);
      list.push(clean);
      if (list.length >= MAX_SAVED_CHILDREN) break;
    }
    return list;
  } catch {
    return [];
  }
}

export function saveTabletChild(record, storage) {
  const clean = sanitizeTabletChildRecord(record);
  const existing = readSavedTabletChildren(storage);
  if (!clean) return existing;
  const next = [clean, ...existing.filter((item) => item.code !== clean.code)].slice(0, MAX_SAVED_CHILDREN);
  const store = resolveStorage(storage);
  if (store) {
    try { store.setItem(SAVED_TABLET_CHILDREN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  return next;
}

export function removeSavedTabletChild(code, storage) {
  const normalized = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  const existing = readSavedTabletChildren(storage);
  if (!normalized) return existing;
  const next = existing.filter((item) => item.code !== normalized);
  const store = resolveStorage(storage);
  if (store) {
    try { store.setItem(SAVED_TABLET_CHILDREN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  return next;
}
