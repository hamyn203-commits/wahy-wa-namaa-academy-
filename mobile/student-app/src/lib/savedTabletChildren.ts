import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const STORAGE_KEY = 'wn_tablet_children_v1';
const MAX_SAVED_CHILDREN = 8;

const memoryFallback = new Map<string, string>();

export interface SavedTabletChild {
  code: string;
  name: string;
  avatarPreset: string;
}

/**
 * Strict allow-list sanitizer: keeps ONLY non-sensitive display metadata
 * ({ code, name, avatarPreset }) and strips pin, token, accessToken,
 * refreshToken, qrToken, email, password, or any other property.
 */
export function sanitizeSavedTabletChild(entry: unknown): SavedTabletChild | null {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry as Record<string, unknown>;
  const code = String(raw.code || '').trim().toUpperCase().slice(0, 32);
  if (!code) return null;
  const name = String(raw.name || '').trim().slice(0, 40);
  const avatarPreset = String(raw.avatarPreset || '').trim().toLowerCase().slice(0, 24);
  return { code, name, avatarPreset };
}

async function readRaw(): Promise<string | null> {
  if (Platform.OS === 'web') return memoryFallback.get(STORAGE_KEY) ?? null;
  try {
    const val = await SecureStore.getItemAsync(STORAGE_KEY);
    if (val !== null) {
      memoryFallback.set(STORAGE_KEY, val);
      return val;
    }
    return memoryFallback.get(STORAGE_KEY) ?? null;
  } catch {
    return memoryFallback.get(STORAGE_KEY) ?? null;
  }
}

async function writeRaw(value: string): Promise<void> {
  memoryFallback.set(STORAGE_KEY, value);
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
    });
  } catch {
    try {
      await SecureStore.setItemAsync(STORAGE_KEY, value);
    } catch {
      // Memory fallback preserves active list if keystore is unavailable.
    }
  }
}

export async function loadSavedTabletChildren(): Promise<SavedTabletChild[]> {
  try {
    const raw = await readRaw();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeSavedTabletChild)
      .filter((item): item is SavedTabletChild => item !== null)
      .slice(0, MAX_SAVED_CHILDREN);
  } catch {
    return [];
  }
}

export async function saveTabletChild(entry: unknown): Promise<SavedTabletChild[]> {
  const safe = sanitizeSavedTabletChild(entry);
  if (!safe) return loadSavedTabletChildren();
  const current = await loadSavedTabletChildren();
  const existing = current.find((item) => item.code === safe.code);
  const merged: SavedTabletChild = {
    code: safe.code,
    name: safe.name || existing?.name || '',
    avatarPreset: safe.avatarPreset || existing?.avatarPreset || '',
  };
  const next = [merged, ...current.filter((item) => item.code !== safe.code)].slice(0, MAX_SAVED_CHILDREN);
  await writeRaw(JSON.stringify(next));
  return next;
}

export async function removeSavedTabletChild(code: string): Promise<SavedTabletChild[]> {
  const normalized = String(code || '').trim().toUpperCase();
  const current = await loadSavedTabletChildren();
  const next = current.filter((item) => item.code !== normalized);
  await writeRaw(JSON.stringify(next));
  return next;
}
