import {
  CircleQueueBoundDraft,
  CircleQueueRosterEntry,
  getCircleQueueDraftKey,
} from './contracts';

export type CircleQueueEvalEntry = CircleQueueRosterEntry;
export type CircleQueueDraftRecord = CircleQueueBoundDraft;

export interface CircleQueueDraftStorage {
  get<T>(key: string, maxAgeMs?: number): Promise<T | null>;
  set<T>(key: string, data: T): Promise<void>;
  clear(key: string): Promise<void>;
}

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const DRAFT_VERSION = 2 as const;

function cleanScope(
  sessionId: string,
  circleId: string,
  studentId?: string
): { sessionId: string; circleId: string; studentId: string } | null {
  const cleanSessionId = String(sessionId || '').trim();
  const cleanCircleId = String(circleId || '').trim();
  const cleanStudentId = String(studentId || '').trim();
  if (!cleanSessionId || !cleanCircleId) return null;
  if (studentId !== undefined && !cleanStudentId) return null;
  return { sessionId: cleanSessionId, circleId: cleanCircleId, studentId: cleanStudentId };
}

function draftStorageKey(sessionId: string, studentId: string): string {
  return getCircleQueueDraftKey(sessionId, studentId);
}

export function buildCircleQueueDraftRecord(
  sessionId: string,
  circleId: string,
  entry: CircleQueueEvalEntry,
  updatedAt = Date.now()
): CircleQueueBoundDraft | null {
  const scope = cleanScope(sessionId, circleId, entry?.studentId);
  if (!scope || !entry) return null;
  return {
    version: DRAFT_VERSION,
    sessionId: scope.sessionId,
    circleId: scope.circleId,
    studentId: scope.studentId,
    updatedAt,
    entry: { ...entry, studentId: scope.studentId },
  };
}

/**
 * Builds a storage-agnostic bound-draft store. Writes are strictly serialized
 * per storage key (promise chain), so overlapping stepper/note saves can never
 * land out of order and older payloads cannot overwrite newer ones. `saveAll`
 * and `flush` wait for all earlier queued writes on the affected keys.
 */
export function createCircleQueueDraftStore(storage: CircleQueueDraftStorage) {
  const pendingByKey = new Map<string, Promise<void>>();

  const enqueue = (key: string, task: () => Promise<void>): Promise<void> => {
    const previous = pendingByKey.get(key) || Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    pendingByKey.set(key, next);
    const cleanup = () => {
      if (pendingByKey.get(key) === next) pendingByKey.delete(key);
    };
    next.then(cleanup, cleanup);
    return next;
  };

  const awaitKey = async (key: string): Promise<void> => {
    for (;;) {
      const pending = pendingByKey.get(key);
      if (!pending) return;
      await pending.catch(() => undefined);
      // If a newer write chained after `pending`, wait for it too.
      if (pendingByKey.get(key) === pending) return;
    }
  };

  const saveCircleQueueDraftEntry = async (
    sessionId: string,
    circleId: string,
    entry: CircleQueueEvalEntry
  ): Promise<void> => {
    const record = buildCircleQueueDraftRecord(sessionId, circleId, entry);
    if (!record) return;
    const key = draftStorageKey(record.sessionId, record.studentId);
    if (!key) return;
    // Record snapshot is captured now; only the actual storage write is queued.
    await enqueue(key, () => storage.set(key, record));
  };

  const saveCircleQueueDraft = async (
    sessionId: string,
    circleId: string,
    entries: CircleQueueEvalEntry[]
  ): Promise<void> => {
    if (!cleanScope(sessionId, circleId)) return;
    await Promise.all(
      (entries || []).map((entry) => saveCircleQueueDraftEntry(sessionId, circleId, entry))
    );
  };

  const loadCircleQueueDraftRawMap = async (
    sessionId: string,
    studentIds: string[]
  ): Promise<Record<string, unknown>> => {
    const cleanSessionId = String(sessionId || '').trim();
    if (!cleanSessionId || !Array.isArray(studentIds) || studentIds.length === 0) return {};
    const uniqueStudentIds = Array.from(
      new Set(studentIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    const keyed = uniqueStudentIds
      .map((studentId) => ({ studentId, key: draftStorageKey(cleanSessionId, studentId) }))
      .filter((item) => Boolean(item.key));
    // Never read a stale value while a write for the same key is in flight.
    await Promise.all(keyed.map((item) => awaitKey(item.key)));
    const pairs = await Promise.all(
      keyed.map(async ({ key }) => {
        const raw = await storage.get<unknown>(key, MAX_AGE_MS);
        return raw === null || raw === undefined ? null : ([key, raw] as const);
      })
    );
    const result: Record<string, unknown> = {};
    for (const pair of pairs) {
      if (pair) result[pair[0]] = pair[1];
    }
    return result;
  };

  const clearCircleQueueDraft = async (
    sessionId: string,
    studentIds: string[]
  ): Promise<void> => {
    const cleanSessionId = String(sessionId || '').trim();
    if (!cleanSessionId || !Array.isArray(studentIds)) return;
    const uniqueStudentIds = Array.from(
      new Set(studentIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    await Promise.all(
      uniqueStudentIds.map(async (studentId) => {
        const key = draftStorageKey(cleanSessionId, studentId);
        if (!key) return;
        // Queue the clear after any pending write so an older write cannot
        // resurrect a draft that was just cleared.
        await enqueue(key, () => storage.clear(key));
      })
    );
  };

  const flushCircleQueueDraftWrites = async (): Promise<void> => {
    for (;;) {
      const snapshot = Array.from(pendingByKey.values());
      if (snapshot.length === 0) return;
      const snapshotSet = new Set(snapshot);
      await Promise.all(snapshot.map((pending) => pending.catch(() => undefined)));
      if (pendingByKey.size === 0) return;
      const remaining = Array.from(pendingByKey.values());
      if (remaining.every((pending) => snapshotSet.has(pending))) return;
    }
  };

  return {
    saveCircleQueueDraftEntry,
    saveCircleQueueDraft,
    loadCircleQueueDraftRawMap,
    clearCircleQueueDraft,
    flushCircleQueueDraftWrites,
  };
}
