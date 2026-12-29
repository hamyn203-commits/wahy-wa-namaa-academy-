import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const STORAGE_KEY = 'wn_guest_trials_v1';
const MAX_GUEST_TRIALS = 5;

const memoryFallback = new Map<string, string>();

export interface SavedGuestTrial {
  trialId: string;
  referenceNumber: string;
  trackingUrl: string;
  studentName: string;
  teacherName: string;
  scheduledAt: string;
  createdAt: string;
}

export function sanitizeSavedGuestTrial(entry: unknown): SavedGuestTrial | null {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry as Record<string, unknown>;
  const trialId = String(raw.trialId || '').trim().slice(0, 80);
  const referenceNumber = String(raw.referenceNumber || '').trim().slice(0, 48);
  if (!trialId && !referenceNumber) return null;

  const rawTrackingUrl = String(raw.trackingUrl || '').trim().slice(0, 500);
  const trackingUrl = /^https:\/\/(www\.)?wahywanamaa\.com\//i.test(rawTrackingUrl) ? rawTrackingUrl : '';

  return {
    trialId,
    referenceNumber,
    trackingUrl,
    studentName: String(raw.studentName || '').trim().slice(0, 80),
    teacherName: String(raw.teacherName || '').trim().slice(0, 80),
    scheduledAt: String(raw.scheduledAt || '').trim().slice(0, 64),
    createdAt: String(raw.createdAt || new Date().toISOString()).trim().slice(0, 64),
  };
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
      // Keep in-memory fallback active.
    }
  }
}

export async function loadSavedGuestTrials(): Promise<SavedGuestTrial[]> {
  try {
    const raw = await readRaw();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeSavedGuestTrial)
      .filter((item): item is SavedGuestTrial => item !== null)
      .slice(0, MAX_GUEST_TRIALS);
  } catch {
    return [];
  }
}

export async function saveGuestTrial(entry: unknown): Promise<SavedGuestTrial[]> {
  const safe = sanitizeSavedGuestTrial(entry);
  if (!safe) return loadSavedGuestTrials();
  const current = await loadSavedGuestTrials();
  const dedupeKey = safe.trialId || safe.referenceNumber;
  const next = [
    safe,
    ...current.filter((item) => (item.trialId || item.referenceNumber) !== dedupeKey),
  ].slice(0, MAX_GUEST_TRIALS);
  await writeRaw(JSON.stringify(next));
  return next;
}

export async function removeSavedGuestTrial(trialIdOrRef: string): Promise<SavedGuestTrial[]> {
  const key = String(trialIdOrRef || '').trim();
  const current = await loadSavedGuestTrials();
  const next = current.filter((item) => item.trialId !== key && item.referenceNumber !== key);
  await writeRaw(JSON.stringify(next));
  return next;
}
