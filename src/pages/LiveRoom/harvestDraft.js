export const HARVEST_DRAFT_SCHEMA_VERSION = 1;
export const HARVEST_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const HARVEST_DRAFT_TOMBSTONE_KIND = 'wn_harvest_draft_cleared';

const HARVEST_DRAFT_KIND = 'wn_harvest_draft';
const MAX_STUDENT_ROWS = 200;
const VALID_RECOMMENDED_LEVELS = new Set(['beginner', 'intermediate', 'advanced', 'ijazah']);
const VALID_RECOMMENDED_PLANS = new Set(['focused', 'mini', 'private', 'private_intensive']);
const VALID_RECOMMENDED_PACKS = new Set([4, 8, 12, 24]);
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
  if (typeof input.recommendedPlanKey === 'string' && VALID_RECOMMENDED_PLANS.has(input.recommendedPlanKey)) {
    draft.recommendedPlanKey = input.recommendedPlanKey;
  }
  if (input.recommendedSessionsPerMonth !== undefined && input.recommendedSessionsPerMonth !== null) {
    const pack = Number(input.recommendedSessionsPerMonth);
    if (VALID_RECOMMENDED_PACKS.has(pack)) draft.recommendedSessionsPerMonth = pack;
  }
  const strengths = readText(input.strengths, 400);
  if (strengths !== undefined) draft.strengths = strengths;
  const nextMilestone = readText(input.nextMilestone, 300);
  if (nextMilestone !== undefined) draft.nextMilestone = nextMilestone;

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

export function buildHarvestDraftTombstoneKey({ userId = '', sessionId = '', schemaVersion = HARVEST_DRAFT_SCHEMA_VERSION } = {}) {
  const draftKey = buildHarvestDraftKey({ userId, sessionId, schemaVersion });
  return draftKey ? `${draftKey}:cleared` : '';
}

function readRevision(value) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : 0;
}

function readUpdatedAt(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function parseDraftEntry(raw, { store, key, cleanUser, cleanSession, now, maxAgeMs }) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeKey(store, key);
    return null;
  }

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

  return {
    draft,
    savedAt,
    revision: readRevision(parsed.revision),
    updatedAt: readUpdatedAt(parsed.updatedAt, savedAt),
  };
}

function parseTombstoneEntry(raw, { store, key, cleanUser, cleanSession }) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeKey(store, key);
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.kind !== HARVEST_DRAFT_TOMBSTONE_KIND ||
    parsed.schemaVersion !== HARVEST_DRAFT_SCHEMA_VERSION ||
    normalizeId(parsed.userId) !== cleanUser ||
    normalizeId(parsed.sessionId) !== cleanSession
  ) {
    removeKey(store, key);
    return null;
  }
  const revision = readRevision(parsed.revision);
  if (!revision) {
    removeKey(store, key);
    return null;
  }
  const clearedAt = readUpdatedAt(parsed.clearedAt ?? parsed.updatedAt, Date.now());
  return { revision, clearedAt, updatedAt: clearedAt };
}

/**
 * Re-read storage before every read/write so tabs see each other's latest
 * revision and tombstones. Legacy round-2 entries without a revision are
 * treated as revision 0 and remain readable.
 */
function inspectDraftState({ userId = '', sessionId = '', storage, now, maxAgeMs } = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId });
  const empty = {
    key,
    tombstoneKey,
    store: null,
    draft: null,
    tombstone: null,
    status: 'empty',
    revision: 0,
    updatedAt: 0,
  };
  if (!key || !tombstoneKey) return empty;
  const store = resolveStorage(storage);
  if (!store) return empty;
  const cleanUser = normalizeId(userId);
  const cleanSession = normalizeId(sessionId);

  let rawTombstone = null;
  try {
    rawTombstone = store.getItem(tombstoneKey);
  } catch {
    // Treat unreadable storage as empty; callers fail closed on writes.
  }
  const tombstone = rawTombstone
    ? parseTombstoneEntry(rawTombstone, { store, key: tombstoneKey, cleanUser, cleanSession })
    : null;

  let rawDraft = null;
  try {
    rawDraft = store.getItem(key);
  } catch {
    // Treat unreadable storage as empty; callers fail closed on writes.
  }
  let draft = rawDraft
    ? parseDraftEntry(rawDraft, { store, key, cleanUser, cleanSession, now, maxAgeMs })
    : null;

  // A clear tombstone is permanent for this user/session scope: once a harvest
  // is confirmed and cleared, no tab may resurrect it. Any draft left behind by
  // a crash, an older tab, or manual storage tampering is discarded.
  if (tombstone) {
    if (draft || rawDraft) removeKey(store, key);
    draft = null;
  }

  if (draft) {
    return {
      key,
      tombstoneKey,
      store,
      draft,
      tombstone,
      status: 'draft',
      revision: draft.revision,
      updatedAt: draft.updatedAt,
    };
  }
  if (tombstone) {
    return {
      key,
      tombstoneKey,
      store,
      draft: null,
      tombstone,
      status: 'cleared',
      revision: tombstone.revision,
      updatedAt: tombstone.updatedAt,
    };
  }
  return { ...empty, store };
}

export function loadHarvestDraft(options = {}) {
  const state = inspectDraftState(options);
  if (state.status !== 'draft') return null;
  const { draft, savedAt, revision, updatedAt } = state.draft;
  return { draft, savedAt, revision, updatedAt };
}

/**
 * Snapshot of the shared draft slot for cross-tab sync. `status` is one of
 * 'draft' (restorable edits), 'cleared' (confirmed completion tombstone), or
 * 'empty'. `revision` is monotonic for the user/session scope.
 */
export function readHarvestDraftState(options = {}) {
  const state = inspectDraftState(options);
  if (state.status === 'draft') {
    return {
      status: 'draft',
      draft: state.draft.draft,
      savedAt: state.draft.savedAt,
      revision: state.draft.revision,
      updatedAt: state.draft.updatedAt,
      clearedAt: null,
    };
  }
  if (state.status === 'cleared') {
    return {
      status: 'cleared',
      draft: null,
      savedAt: null,
      revision: state.tombstone.revision,
      updatedAt: state.tombstone.updatedAt,
      clearedAt: state.tombstone.clearedAt,
    };
  }
  return { status: 'empty', draft: null, savedAt: null, revision: 0, updatedAt: 0, clearedAt: null };
}

/**
 * Guarded write. When `expectedRevision` is provided, the write only succeeds
 * if storage still holds that exact latest state: an older tab cannot overwrite
 * a newer draft or resurrect a cleared one. Re-reading happens synchronously
 * immediately before setItem. Omitting expectedRevision keeps the legacy
 * round-2 write semantics for live drafts while still advancing the monotonic
 * revision; a tombstoned (cleared) scope always rejects new drafts.
 */
export function commitHarvestDraft({
  userId = '',
  sessionId = '',
  draft,
  storage,
  expectedRevision,
  now,
} = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId });
  if (!key || !tombstoneKey) return { ok: false, reason: 'invalid-scope', status: 'empty', revision: 0 };
  const cleanDraft = sanitizeHarvestDraft(draft);
  if (!cleanDraft) return { ok: false, reason: 'empty-draft', status: 'empty', revision: 0 };
  const store = resolveStorage(storage);
  if (!store) return { ok: false, reason: 'no-storage', status: 'empty', revision: 0 };

  const state = inspectDraftState({ userId, sessionId, storage: store, now });
  const currentRevision = state.revision;
  const guarded = expectedRevision !== undefined && expectedRevision !== null;
  const expected = guarded ? readRevision(expectedRevision) : 0;
  if (state.tombstone) {
    return { ok: false, reason: 'cleared', status: 'cleared', revision: currentRevision, updatedAt: state.updatedAt };
  }
  if (guarded) {
    const draftRevision = state.draft?.revision ?? 0;
    // Guarded writes require exact equality with the currently stored
    // revision (0 only when no draft exists). A lower stored revision means
    // storage was wiped/reset and another tab started a fresh draft; the stale
    // tab must rebase instead of overwriting that fresh draft.
    if (draftRevision !== expected) {
      if (state.draft) {
        return { ok: false, reason: 'stale', status: 'draft', revision: draftRevision, updatedAt: state.updatedAt };
      }
      return { ok: false, reason: 'stale', status: 'empty', revision: 0, updatedAt: 0 };
    }
  }

  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const updatedAt = Math.max(nowMs, state.updatedAt || 0);
  const revision = Math.max(currentRevision, expected) + 1;
  const payload = {
    kind: HARVEST_DRAFT_KIND,
    schemaVersion: HARVEST_DRAFT_SCHEMA_VERSION,
    userId: normalizeId(userId),
    sessionId: normalizeId(sessionId),
    savedAt: nowMs,
    updatedAt,
    revision,
    draft: cleanDraft,
  };
  try {
    store.setItem(key, JSON.stringify(payload));
    return { ok: true, reason: '', status: 'draft', revision, updatedAt, savedAt: nowMs };
  } catch {
    // Ignore quota and private-mode storage errors.
    return { ok: false, reason: 'write-failed', status: state.status, revision: currentRevision, updatedAt: state.updatedAt };
  }
}

export function saveHarvestDraft(options = {}) {
  return commitHarvestDraft(options).ok;
}

export function clearHarvestDraft({
  userId = '',
  sessionId = '',
  storage,
  expectedRevision,
  now,
} = {}) {
  const key = buildHarvestDraftKey({ userId, sessionId });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId });
  if (!key || !tombstoneKey) return false;
  const store = resolveStorage(storage);
  if (!store) return false;

  const state = inspectDraftState({ userId, sessionId, storage: store, now });
  const expected = readRevision(expectedRevision);
  const revision = Math.max(state.revision, expected) + 1;
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const clearedAt = Math.max(nowMs, state.updatedAt || 0);
  const tombstone = {
    kind: HARVEST_DRAFT_TOMBSTONE_KIND,
    schemaVersion: HARVEST_DRAFT_SCHEMA_VERSION,
    userId: normalizeId(userId),
    sessionId: normalizeId(sessionId),
    revision,
    clearedAt,
    updatedAt: clearedAt,
  };

  try {
    store.setItem(tombstoneKey, JSON.stringify(tombstone));
  } catch {
    // Without a durable tombstone the draft must stay in place: removing it
    // would let stale tabs resurrect it and would hide the failed clear.
    return false;
  }
  try {
    store.removeItem(key);
  } catch {
    return false;
  }
  return true;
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
