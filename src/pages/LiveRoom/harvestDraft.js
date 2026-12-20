export const HARVEST_DRAFT_SCHEMA_VERSION = 1;
export const HARVEST_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const HARVEST_DRAFT_KIND = 'wn_harvest_draft';
const MAX_STUDENT_ROWS = 200;
const VALID_RECOMMENDED_LEVELS = new Set(['beginner', 'intermediate', 'advanced', 'ijazah']);
const RESTORABLE_ROW_FIELDS = [
  'attendanceStatus',
  'memorization',
  'tajweed',
  'surahRecited',
  'nextHomework',
];

function normalizeId(value) {
  return String(value ?? '').trim();
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // Storage access can throw in private or embedded contexts.
  }
  return null;
}

function removeKey(store, key) {
  try {
    store.removeItem(key);
  } catch {
    // Ignore storage cleanup failures.
  }
}

function readScore(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return undefined;
  return Math.min(5, Math.max(1, Math.round(numeric)));
}

function readText(value, maxLength) {
  if (typeof value !== 'string') return undefined;
  return value.slice(0, maxLength);
}

function readAyah(value) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /^\d{1,4}$/.test(trimmed) ? trimmed : undefined;
}

function sanitizeStudentRow(rawRow) {
  if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) return null;
  const studentId = normalizeId(rawRow.studentId);
  if (!studentId) return null;
  return {
    studentId,
    name: readText(rawRow.name, 120)?.trim() || 'Student',
    attendanceStatus: rawRow.attendanceStatus === 'attended' ? 'attended' : 'absent',
    memorization: readScore(rawRow.memorization) ?? 5,
    tajweed: readScore(rawRow.tajweed) ?? 5,
    surahRecited: readText(rawRow.surahRecited, 120) ?? '',
    nextHomework: readText(rawRow.nextHomework, 500) ?? '',
  };
}

export function sanitizeHarvestDraft(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const draft = {};

  const memorization = readScore(input.memorization);
  if (memorization !== undefined) draft.memorization = memorization;
  const tajweed = readScore(input.tajweed);
  if (tajweed !== undefined) draft.tajweed = tajweed;

  for (const [key, maxLength] of [
    ['surahRecited', 120],
    ['nextHomework', 1000],
    ['overallNotes', 4000],
  ]) {
    const value = readText(input[key], maxLength);
    if (value !== undefined) draft[key] = value;
  }

  for (const key of ['fromAyah', 'toAyah']) {
    const value = readAyah(input[key]);
    if (value !== undefined) draft[key] = value;
  }

  if (typeof input.recommendedLevel === 'string' && VALID_RECOMMENDED_LEVELS.has(input.recommendedLevel)) {
    draft.recommendedLevel = input.recommendedLevel;
  }
  if (typeof input.recommendedTrack === 'string' && input.recommendedTrack.trim()) {
    draft.recommendedTrack = input.recommendedTrack.trim().slice(0, 64);
  }

  if (Array.isArray(input.studentRows)) {
    const seen = new Set();
    const rows = [];
    for (const rawRow of input.studentRows) {
      if (rows.length >= MAX_STUDENT_ROWS) break;
      const row = sanitizeStudentRow(rawRow);
      if (!row || seen.has(row.studentId)) continue;
      seen.add(row.studentId);
      rows.push(row);
    }
    draft.studentRows = rows;
  }

  if (input.serverSaved === true) {
    draft.serverSaved = true;
  }

  return Object.keys(draft).some((key) => key !== 'serverSaved') ? draft : null;
}

export function buildHarvestDraftKey({ userId = '', sessionId = '', schemaVersion = HARVEST_DRAFT_SCHEMA_VERSION } = {}) {
  const cleanUser = normalizeId(userId);
  const cleanSession = normalizeId(sessionId);
  if (!cleanUser || !cleanSession) return '';
  const version = Number(schemaVersion) || HARVEST_DRAFT_SCHEMA_VERSION;
  return `wn_harvest_draft:v${version}:${encodeURIComponent(cleanUser)}:${encodeURIComponent(cleanSession)}`;
}

export function loadHarvestDraft({ userId = '', sessionId = '', storage, now, maxAgeMs } = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  if (!key) return null;
  const store = resolveStorage(storage);
  if (!store) return null;

  let raw;
  try {
    raw = store.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeKey(store, key);
    return null;
  }

  const cleanUser = normalizeId(userId);
  const cleanSession = normalizeId(sessionId);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.kind !== HARVEST_DRAFT_KIND ||
    parsed.schemaVersion !== HARVEST_DRAFT_SCHEMA_VERSION ||
    normalizeId(parsed.userId) !== cleanUser ||
    normalizeId(parsed.sessionId) !== cleanSession
  ) {
    removeKey(store, key);
    return null;
  }

  const savedAt = parsed.savedAt;
  const resolvedMaxAge = Number.isFinite(Number(maxAgeMs)) && Number(maxAgeMs) > 0
    ? Number(maxAgeMs)
    : HARVEST_DRAFT_MAX_AGE_MS;
  const currentTime = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (
    typeof savedAt !== 'number' ||
    !Number.isFinite(savedAt) ||
    savedAt <= 0 ||
    currentTime - savedAt > resolvedMaxAge
  ) {
    removeKey(store, key);
    return null;
  }

  const draft = sanitizeHarvestDraft(parsed.draft);
  if (!draft) {
    removeKey(store, key);
    return null;
  }

  return { draft, savedAt };
}

export function saveHarvestDraft({ userId = '', sessionId = '', draft, storage } = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  if (!key) return false;
  const cleanDraft = sanitizeHarvestDraft(draft);
  if (!cleanDraft) return false;
  const store = resolveStorage(storage);
  if (!store) return false;

  const payload = {
    kind: HARVEST_DRAFT_KIND,
    schemaVersion: HARVEST_DRAFT_SCHEMA_VERSION,
    userId: normalizeId(userId),
    sessionId: normalizeId(sessionId),
    savedAt: Date.now(),
    draft: cleanDraft,
  };
  try {
    store.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    // Ignore quota and private-mode storage errors.
    return false;
  }
}

export function clearHarvestDraft({ userId = '', sessionId = '', storage } = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  if (!key) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Restore draft edits on top of freshly derived server rows. When a non-empty
 * server roster is known it is authoritative for which pupils still exist, so
 * draft rows for removed pupils are dropped. If the roster has not loaded yet
 * (empty), draft rows are kept until a roster becomes available.
 */
export function mergeHarvestRows(draftRows, serverRows) {
  const draftById = new Map();
  const cleanDraftRows = [];
  for (const row of Array.isArray(draftRows) ? draftRows : []) {
    if (!row || typeof row !== 'object') continue;
    const studentId = normalizeId(row.studentId);
    if (!studentId || draftById.has(studentId)) continue;
    const copy = { ...row, studentId };
    draftById.set(studentId, copy);
    cleanDraftRows.push(copy);
  }

  const serverIds = new Set();
  const cleanServerRows = [];
  for (const row of Array.isArray(serverRows) ? serverRows : []) {
    if (!row || typeof row !== 'object') continue;
    const studentId = normalizeId(row.studentId);
    if (!studentId || serverIds.has(studentId)) continue;
    serverIds.add(studentId);
    const copy = { ...row, studentId };
    cleanServerRows.push(copy);
  }

  if (cleanServerRows.length === 0) return cleanDraftRows;

  return cleanServerRows.map((serverRow) => {
    const draftRow = draftById.get(serverRow.studentId);
    if (!draftRow) return serverRow;
    const merged = { ...serverRow };
    for (const field of RESTORABLE_ROW_FIELDS) {
      if (draftRow[field] !== undefined) merged[field] = draftRow[field];
    }
    merged.name = serverRow.name || draftRow.name || 'Student';
    merged.studentId = serverRow.studentId;
    return merged;
  });
}
