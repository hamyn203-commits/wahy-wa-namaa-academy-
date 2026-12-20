import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HARVEST_DRAFT_MAX_AGE_MS,
  HARVEST_DRAFT_SCHEMA_VERSION,
  buildHarvestDraftKey,
  buildHarvestDraftTombstoneKey,
  clearHarvestDraft,
  commitHarvestDraft,
  loadHarvestDraft,
  mergeHarvestRows,
  readHarvestDraftState,
  sanitizeHarvestDraft,
  saveHarvestDraft,
} from './harvestDraft.js';

function createStorage(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    getItem(key) { return entries.has(key) ? entries.get(key) : null; },
    setItem(key, value) { entries.set(key, String(value)); },
    removeItem(key) { entries.delete(key); },
    entries,
  };
}

const draft = {
  memorization: 4,
  tajweed: 3,
  surahRecited: 'Al-Baqarah',
  fromAyah: '1',
  toAyah: '5',
  nextHomework: 'Review 1-5',
  overallNotes: 'Steady improvement',
  recommendedLevel: 'intermediate',
  recommendedTrack: 'tajweed_ijazah',
  studentRows: [
    {
      studentId: 'alice',
      name: 'Alice',
      attendanceStatus: 'attended',
      memorization: 4,
      tajweed: 3,
      surahRecited: 'Al-Baqarah',
      nextHomework: 'Review 1-5',
    },
  ],
};

test('draft key is scoped by schema version, user, and session', () => {
  const key = buildHarvestDraftKey({ userId: 'teacher:1', sessionId: 'session/1' });
  assert.equal(key, 'wn_harvest_draft:v1:teacher%3A1:session%2F1');
  assert.match(key, new RegExp(`:v${HARVEST_DRAFT_SCHEMA_VERSION}:`));
  assert.notEqual(key, buildHarvestDraftKey({ userId: 'teacher:2', sessionId: 'session/1' }));
  assert.notEqual(key, buildHarvestDraftKey({ userId: 'teacher:1', sessionId: 'session/2' }));
  assert.notEqual(key, buildHarvestDraftKey({ userId: 'teacher:1', sessionId: 'session/1', schemaVersion: 2 }));
  assert.equal(buildHarvestDraftKey({ userId: '', sessionId: 'session/1' }), '');
  assert.equal(buildHarvestDraftKey({ userId: 'teacher:1', sessionId: '' }), '');
});

test('draft round-trips by key and clears only its own user/session entry', () => {
  const storage = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage };
  const otherScope = { userId: 'teacher-2', sessionId: 'session-1', storage };

  assert.equal(loadHarvestDraft(scope), null);
  assert.equal(saveHarvestDraft({ ...scope, draft }), true);
  assert.equal(saveHarvestDraft({ ...otherScope, draft: { ...draft, overallNotes: 'Other teacher' } }), true);

  const restored = loadHarvestDraft(scope);
  assert.deepEqual(restored.draft, draft);
  assert.ok(restored.savedAt > 0);

  assert.equal(clearHarvestDraft(scope), true);
  assert.equal(loadHarvestDraft(scope), null);
  assert.equal(loadHarvestDraft(otherScope).draft.overallNotes, 'Other teacher');
});

test('saves advance a monotonic revision and updatedAt while legacy entries load as revision 0', () => {
  const storage = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage };
  const key = buildHarvestDraftKey(scope);

  const legacy = {
    kind: 'wn_harvest_draft',
    schemaVersion: 1,
    userId: 'teacher-1',
    sessionId: 'session-1',
    savedAt: Date.now(),
    draft,
  };
  storage.setItem(key, JSON.stringify(legacy));
  const loadedLegacy = loadHarvestDraft(scope);
  assert.equal(loadedLegacy.revision, 0, 'legacy round-2 payloads stay readable without a revision');
  assert.equal(loadedLegacy.updatedAt, legacy.savedAt);

  const first = commitHarvestDraft({ ...scope, draft, expectedRevision: loadedLegacy.revision });
  assert.equal(first.ok, true);
  assert.equal(first.revision, 1);
  const firstRecord = JSON.parse(storage.getItem(key));
  assert.equal(firstRecord.revision, 1);
  assert.equal(typeof firstRecord.updatedAt, 'number');
  assert.ok(firstRecord.updatedAt >= firstRecord.savedAt);

  const second = commitHarvestDraft({
    ...scope,
    draft: { ...draft, overallNotes: 'Second edit' },
    expectedRevision: first.revision,
  });
  assert.equal(second.ok, true);
  assert.equal(second.revision, 2);
  const secondRecord = JSON.parse(storage.getItem(key));
  assert.equal(secondRecord.revision, 2);
  assert.ok(secondRecord.updatedAt >= firstRecord.updatedAt, 'updatedAt never goes backwards');
  assert.equal(loadHarvestDraft(scope).revision, 2);
});

test('two store instances cannot overwrite a newer draft from a stale tab and newer-wins after refresh', () => {
  const backing = createStorage();
  const tabA = {
    getItem: (key) => backing.getItem(key),
    setItem: (key, value) => backing.setItem(key, value),
    removeItem: (key) => backing.removeItem(key),
  };
  const tabB = {
    getItem: (key) => backing.getItem(key),
    setItem: (key, value) => backing.setItem(key, value),
    removeItem: (key) => backing.removeItem(key),
  };
  const scopeA = { userId: 'teacher-1', sessionId: 'session-1', storage: tabA };
  const scopeB = { userId: 'teacher-1', sessionId: 'session-1', storage: tabB };
  const key = buildHarvestDraftKey(scopeA);

  assert.equal(commitHarvestDraft({ ...scopeA, draft, expectedRevision: 0 }).ok, true);
  const seenByA = loadHarvestDraft(scopeA);
  const seenByB = loadHarvestDraft(scopeB);
  assert.equal(seenByA.revision, 1);
  assert.equal(seenByB.revision, 1);
  assert.equal(seenByB.draft.overallNotes, draft.overallNotes);

  const newerByA = commitHarvestDraft({
    ...scopeA,
    draft: { ...draft, overallNotes: 'Tab A newer draft' },
    expectedRevision: seenByA.revision,
  });
  assert.equal(newerByA.ok, true);
  assert.equal(newerByA.revision, 2);

  const staleByB = commitHarvestDraft({
    ...scopeB,
    draft: { ...draft, overallNotes: 'Tab B stale overwrite' },
    expectedRevision: seenByB.revision,
  });
  assert.deepEqual(
    { ok: staleByB.ok, reason: staleByB.reason, status: staleByB.status, revision: staleByB.revision },
    { ok: false, reason: 'stale', status: 'draft', revision: 2 }
  );
  assert.equal(
    saveHarvestDraft({ ...scopeB, draft: { ...draft, overallNotes: 'Tab B stale overwrite' }, expectedRevision: seenByB.revision }),
    false
  );

  const storedAfterStale = loadHarvestDraft(scopeA);
  assert.equal(storedAfterStale.draft.overallNotes, 'Tab A newer draft', 'stale tab never overwrote the newer draft');
  assert.equal(storedAfterStale.revision, 2);
  assert.equal(JSON.parse(backing.getItem(key)).revision, 2);

  const refreshedByB = loadHarvestDraft(scopeB);
  assert.equal(refreshedByB.draft.overallNotes, 'Tab A newer draft', 'refresh reads the latest stored state');
  const nextByB = commitHarvestDraft({
    ...scopeB,
    draft: { ...draft, overallNotes: 'Tab B after refresh' },
    expectedRevision: refreshedByB.revision,
  });
  assert.equal(nextByB.ok, true);
  assert.equal(nextByB.revision, 3);
  assert.equal(loadHarvestDraft(scopeA).draft.overallNotes, 'Tab B after refresh', 'newer commit after refresh wins');
});

test('a cleared draft leaves a tombstone and cannot be resurrected by a stale or refreshed tab', () => {
  const backing = createStorage();
  const tabA = {
    getItem: (key) => backing.getItem(key),
    setItem: (key, value) => backing.setItem(key, value),
    removeItem: (key) => backing.removeItem(key),
  };
  const tabB = {
    getItem: (key) => backing.getItem(key),
    setItem: (key, value) => backing.setItem(key, value),
    removeItem: (key) => backing.removeItem(key),
  };
  const scopeA = { userId: 'teacher-1', sessionId: 'session-1', storage: tabA };
  const scopeB = { userId: 'teacher-1', sessionId: 'session-1', storage: tabB };
  const otherScope = { userId: 'teacher-2', sessionId: 'session-1', storage: tabA };
  const key = buildHarvestDraftKey(scopeA);
  const tombstoneKey = buildHarvestDraftTombstoneKey(scopeA);
  assert.equal(tombstoneKey, `${key}:cleared`);
  assert.equal(buildHarvestDraftTombstoneKey({ userId: '', sessionId: 'session-1' }), '');

  assert.equal(commitHarvestDraft({ ...scopeA, draft, expectedRevision: 0 }).ok, true);
  const staleSnapshot = loadHarvestDraft(scopeB);
  assert.equal(staleSnapshot.revision, 1);
  assert.equal(saveHarvestDraft({ ...otherScope, draft: { ...draft, overallNotes: 'Other teacher draft' } }), true);

  assert.equal(clearHarvestDraft({ ...scopeA, expectedRevision: staleSnapshot.revision }), true);
  assert.equal(backing.getItem(key), null, 'the draft entry is removed on clear');
  const tombstone = JSON.parse(backing.getItem(tombstoneKey));
  assert.equal(tombstone.revision, 2);
  assert.equal(tombstone.kind, 'wn_harvest_draft_cleared');
  assert.equal(loadHarvestDraft(scopeB), null);
  assert.deepEqual(
    { status: readHarvestDraftState(scopeB).status, revision: readHarvestDraftState(scopeB).revision },
    { status: 'cleared', revision: 2 }
  );

  const staleResurrect = commitHarvestDraft({
    ...scopeB,
    draft: { ...draft, overallNotes: 'Late autosave' },
    expectedRevision: staleSnapshot.revision,
  });
  assert.deepEqual(
    { ok: staleResurrect.ok, reason: staleResurrect.reason, status: staleResurrect.status, revision: staleResurrect.revision },
    { ok: false, reason: 'cleared', status: 'cleared', revision: 2 }
  );
  assert.equal(
    saveHarvestDraft({ ...scopeB, draft: { ...draft, overallNotes: 'Late autosave' }, expectedRevision: staleSnapshot.revision }),
    false
  );
  assert.equal(backing.getItem(key), null, 'stale tab did not recreate the cleared draft');

  const refreshedResurrect = commitHarvestDraft({
    ...scopeB,
    draft: { ...draft, overallNotes: 'Fresh tab baseline' },
    expectedRevision: readHarvestDraftState(scopeB).revision,
  });
  assert.equal(refreshedResurrect.ok, false);
  assert.equal(refreshedResurrect.reason, 'cleared');
  assert.equal(saveHarvestDraft({ ...scopeB, draft: { ...draft, overallNotes: 'Legacy unguarded call' } }), false);
  assert.equal(backing.getItem(key), null, 'no caller can resurrect a tombstoned draft');

  backing.setItem(key, JSON.stringify({
    kind: 'wn_harvest_draft',
    schemaVersion: 1,
    userId: 'teacher-1',
    sessionId: 'session-1',
    savedAt: Date.now(),
    updatedAt: Date.now(),
    revision: 99,
    draft,
  }));
  assert.equal(loadHarvestDraft(scopeB), null, 'a tampered leftover draft is rejected while a tombstone exists');
  assert.equal(backing.getItem(key), null, 'leftover draft beside a tombstone is removed');

  assert.equal(loadHarvestDraft(otherScope).draft.overallNotes, 'Other teacher draft', 'other scopes are untouched');
  assert.equal(saveHarvestDraft({ ...otherScope, draft: { ...draft, overallNotes: 'Still writable' }, expectedRevision: 1 }), true);
});

test('clear outranks a concurrent newer draft and bumps the tombstone revision', () => {
  const storage = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage };
  const key = buildHarvestDraftKey(scope);
  const noTombstone = { userId: 'teacher-2', sessionId: 'session-1', storage };

  assert.equal(commitHarvestDraft({ ...scope, draft, expectedRevision: 0 }).revision, 1);
  assert.equal(commitHarvestDraft({ ...scope, draft: { ...draft, overallNotes: 'Concurrent newer' }, expectedRevision: 1 }).revision, 2);
  assert.equal(clearHarvestDraft({ ...scope, expectedRevision: 1 }), true);
  const cleared = readHarvestDraftState(scope);
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.revision, 3, 'clear advances past the newest draft revision it observed');
  assert.equal(loadHarvestDraft(scope), null);
  assert.equal(storage.getItem(key), null);
  assert.equal(clearHarvestDraft({ userId: '', sessionId: 'session-1', storage }), false);
  assert.equal(readHarvestDraftState(noTombstone).status, 'empty');
});

test('malformed or foreign tombstones are discarded and never block another scope', () => {
  const storage = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage };
  const tombstoneKey = buildHarvestDraftTombstoneKey(scope);
  for (const raw of [
    '{broken',
    'null',
    '[]',
    JSON.stringify({ kind: 'wn_harvest_draft_cleared', schemaVersion: 2, userId: 'teacher-1', sessionId: 'session-1', revision: 1 }),
    JSON.stringify({ kind: 'wn_harvest_draft_cleared', schemaVersion: 1, userId: 'teacher-2', sessionId: 'session-1', revision: 1 }),
    JSON.stringify({ kind: 'wn_harvest_draft_cleared', schemaVersion: 1, userId: 'teacher-1', sessionId: 'session-2', revision: 1 }),
    JSON.stringify({ kind: 'wn_harvest_draft_cleared', schemaVersion: 1, userId: 'teacher-1', sessionId: 'session-1', revision: 0 }),
  ]) {
    storage.setItem(tombstoneKey, raw);
    assert.equal(readHarvestDraftState(scope).status, 'empty', raw);
    assert.equal(storage.getItem(tombstoneKey), null, 'invalid tombstone removed: ' + raw);
  }
  assert.equal(saveHarvestDraft({ ...scope, draft, expectedRevision: 0 }), true);
});

test('guarded commit requires exact stored revision equality and rejects a lower stored revision after a wipe', () => {
  const backing = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage: backing };
  const key = buildHarvestDraftKey(scope);

  assert.equal(commitHarvestDraft({ ...scope, draft, expectedRevision: 0 }).revision, 1);
  assert.equal(
    commitHarvestDraft({ ...scope, draft: { ...draft, overallNotes: 'Revision 2 cached by stale tab' }, expectedRevision: 1 }).revision,
    2
  );

  // Stored revision 2: expecting 0 or 3 must both be rejected (exact equality only).
  for (const expectedRevision of [0, 1, 3, 99]) {
    const mismatch = commitHarvestDraft({
      ...scope,
      draft: { ...draft, overallNotes: 'Mismatched expected ' + expectedRevision },
      expectedRevision,
    });
    assert.equal(mismatch.ok, false, 'expected ' + expectedRevision);
    assert.equal(mismatch.reason, 'stale');
    assert.equal(mismatch.status, 'draft');
    assert.equal(mismatch.revision, 2);
    assert.equal(loadHarvestDraft(scope).draft.overallNotes, 'Revision 2 cached by stale tab');
  }

  // External wipe: a stale tab expecting revision 2 must not recreate the entry.
  backing.removeItem(key);
  const afterWipe = commitHarvestDraft({
    ...scope,
    draft: { ...draft, overallNotes: 'Stale tab after wipe' },
    expectedRevision: 2,
  });
  assert.deepEqual(
    { ok: afterWipe.ok, reason: afterWipe.reason, status: afterWipe.status, revision: afterWipe.revision },
    { ok: false, reason: 'stale', status: 'empty', revision: 0 }
  );
  assert.equal(backing.getItem(key), null, 'stale tab does not recreate a wiped draft');

  // Fresh tab legitimately starts a new revision 1.
  const fresh = commitHarvestDraft({ ...scope, draft: { ...draft, overallNotes: 'Fresh tab revision 1' }, expectedRevision: 0 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.revision, 1);

  // The stale tab cached revision 2, while storage now holds a LOWER revision 1.
  // It must reject instead of overwriting with revision 3.
  const lowerStored = commitHarvestDraft({
    ...scope,
    draft: { ...draft, overallNotes: 'Stale revision 2 overwrite' },
    expectedRevision: 2,
  });
  assert.deepEqual(
    { ok: lowerStored.ok, reason: lowerStored.reason, status: lowerStored.status, revision: lowerStored.revision },
    { ok: false, reason: 'stale', status: 'draft', revision: 1 }
  );
  const stored = loadHarvestDraft(scope);
  assert.equal(stored.revision, 1, 'fresh revision 1 was not replaced by the stale tab');
  assert.equal(stored.draft.overallNotes, 'Fresh tab revision 1');
  assert.equal(JSON.parse(backing.getItem(key)).revision, 1);

  // After refreshing/rebase the same tab commits with expected 1 -> revision 2.
  const rebased = commitHarvestDraft({
    ...scope,
    draft: { ...draft, overallNotes: 'Rebased tab revision 2' },
    expectedRevision: stored.revision,
  });
  assert.equal(rebased.ok, true);
  assert.equal(rebased.revision, 2);
  assert.equal(loadHarvestDraft(scope).draft.overallNotes, 'Rebased tab revision 2');
});

test('clear does not remove the draft when writing the tombstone fails and retries cleanly', () => {
  const backing = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage: backing };
  const key = buildHarvestDraftKey(scope);
  const tombstoneKey = buildHarvestDraftTombstoneKey(scope);
  let failTombstone = true;
  const flakyStorage = {
    getItem: (itemKey) => backing.getItem(itemKey),
    setItem(itemKey, value) {
      if (itemKey === tombstoneKey && failTombstone) throw new Error('tombstone quota exceeded');
      backing.setItem(itemKey, value);
    },
    removeItem: (itemKey) => backing.removeItem(itemKey),
  };

  assert.equal(saveHarvestDraft({ ...scope, draft, expectedRevision: 0 }), true);
  const failedClear = clearHarvestDraft({ ...scope, storage: flakyStorage });
  assert.equal(failedClear, false, 'clear reports failure truthfully');
  assert.ok(backing.getItem(key), 'draft entry stays when the tombstone write fails');
  assert.equal(backing.getItem(tombstoneKey), null, 'no false tombstone exists');
  const retained = readHarvestDraftState({ ...scope, storage: flakyStorage });
  assert.equal(retained.status, 'draft');
  assert.equal(retained.revision, 1);
  assert.equal(retained.draft.overallNotes, draft.overallNotes);
  assert.equal(
    commitHarvestDraft({ ...scope, storage: flakyStorage, draft: { ...draft, overallNotes: 'Edited after failed clear' }, expectedRevision: 1 }).revision,
    2,
    'slot remains a live guarded draft after the failed clear'
  );

  failTombstone = false;
  assert.equal(clearHarvestDraft({ ...scope, storage: flakyStorage, expectedRevision: 2 }), true);
  assert.equal(backing.getItem(key), null, 'retry removes the draft once the tombstone is durable');
  const cleared = readHarvestDraftState({ ...scope, storage: flakyStorage });
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.revision, 3);
});

test('draft persistence refuses unscoped writes and missing storage', () => {
  const storage = createStorage();
  assert.equal(saveHarvestDraft({ userId: '', sessionId: 'session-1', draft, storage }), false);
  assert.equal(saveHarvestDraft({ userId: 'teacher-1', sessionId: '', draft, storage }), false);
  assert.equal(storage.entries.size, 0);
  assert.equal(saveHarvestDraft({ userId: 'teacher-1', sessionId: 'session-1', draft, storage: null }), false);
  assert.equal(loadHarvestDraft({ userId: 'teacher-1', sessionId: 'session-1', storage: null }), null);
  assert.equal(clearHarvestDraft({ userId: 'teacher-1', sessionId: 'session-1', storage: null }), false);
});

test('draft expires after the maximum age and expired entries are removed on load', () => {
  const storage = createStorage();
  const scope = { userId: 'teacher-1', sessionId: 'session-1', storage };
  const key = buildHarvestDraftKey(scope);
  assert.equal(saveHarvestDraft({ ...scope, draft }), true);
  const saved = JSON.parse(storage.getItem(key));
  assert.equal(typeof saved.savedAt, 'number');

  const atLimit = loadHarvestDraft({ ...scope, now: saved.savedAt + HARVEST_DRAFT_MAX_AGE_MS });
  assert.deepEqual(atLimit.draft, draft);
  assert.equal(atLimit.savedAt, saved.savedAt);

  const expired = loadHarvestDraft({ ...scope, now: saved.savedAt + HARVEST_DRAFT_MAX_AGE_MS + 1 });
  assert.equal(expired, null);
  assert.equal(storage.getItem(key), null, 'expired draft is cleared');

  assert.equal(saveHarvestDraft({ ...scope, draft }), true);
  const customExpired = loadHarvestDraft({ ...scope, now: Date.now() + 60_001, maxAgeMs: 60_000 });
  assert.equal(customExpired, null);
  assert.equal(storage.getItem(key), null);
});

test('drafts with missing or malformed savedAt are rejected and removed', () => {
  const scope = { userId: 'teacher-1', sessionId: 'session-1' };
  const key = buildHarvestDraftKey(scope);
  const base = {
    kind: 'wn_harvest_draft',
    schemaVersion: 1,
    userId: 'teacher-1',
    sessionId: 'session-1',
    draft,
  };
  for (const savedAt of [undefined, null, '1700000000000', 0, -1, true, {}]) {
    const payload = { ...base, savedAt };
    if (savedAt === undefined) delete payload.savedAt;
    const storage = createStorage({ [key]: JSON.stringify(payload) });
    assert.equal(loadHarvestDraft({ ...scope, storage }), null, String(savedAt));
    assert.equal(storage.getItem(key), null, 'malformed timestamp is cleared: ' + String(savedAt));
  }
});

test('malformed JSON, wrong schema, mismatched identity, and malformed shape are rejected and discarded', () => {
  const scope = { userId: 'teacher-1', sessionId: 'session-1' };
  const key = buildHarvestDraftKey(scope);

  for (const raw of [
    '{broken json',
    'null',
    '[]',
    JSON.stringify({ kind: 'wn_harvest_draft', schemaVersion: 2, userId: 'teacher-1', sessionId: 'session-1', draft }),
    JSON.stringify({ kind: 'wn_harvest_draft', schemaVersion: 1, userId: 'teacher-2', sessionId: 'session-1', draft }),
    JSON.stringify({ kind: 'wn_harvest_draft', schemaVersion: 1, userId: 'teacher-1', sessionId: 'session-2', draft }),
    JSON.stringify({ kind: 'wn_harvest_draft', schemaVersion: 1, userId: 'teacher-1', sessionId: 'session-1', draft: { memorization: 'bad', overallNotes: 12, studentRows: 'broken' } }),
  ]) {
    const storage = createStorage({ [key]: raw });
    assert.equal(loadHarvestDraft({ ...scope, storage }), null, raw);
    assert.equal(storage.getItem(key), null, 'invalid draft is removed: ' + raw);
  }
});

test('draft sanitizer keeps valid fields, clamps scores, and drops malformed pupil rows', () => {
  const sanitized = sanitizeHarvestDraft({
    memorization: 99,
    tajweed: -3,
    surahRecited: 'x'.repeat(200),
    fromAyah: '12',
    toAyah: 'not-a-number',
    overallNotes: 'ok',
    recommendedLevel: 'admin',
    recommendedTrack: ' tajweed_ijazah ',
    studentRows: [
      { studentId: 'alice', name: 'Alice', attendanceStatus: 'attended', memorization: 4, tajweed: 3, surahRecited: 'Al-Fatiha', nextHomework: 'HW' },
      { studentId: 'alice', name: 'Duplicate', attendanceStatus: 'absent' },
      { studentId: '', name: 'No id' },
      { studentId: 'bob', attendanceStatus: 'unknown', memorization: 'seven' },
      null,
    ],
  });
  assert.equal(sanitized.memorization, 5);
  assert.equal(sanitized.tajweed, 1);
  assert.equal(sanitized.surahRecited.length, 120);
  assert.equal(sanitized.fromAyah, '12');
  assert.equal(sanitized.toAyah, undefined);
  assert.equal(sanitized.recommendedLevel, undefined);
  assert.equal(sanitized.recommendedTrack, 'tajweed_ijazah');
  assert.equal(sanitized.studentRows.length, 2);
  assert.equal(sanitized.studentRows[0].nextHomework, 'HW');
  assert.equal(sanitized.studentRows[1].attendanceStatus, 'absent');
  assert.equal(sanitized.studentRows[1].memorization, 5);
  assert.equal(sanitizeHarvestDraft({ unknown: true }), null);
  assert.equal(sanitizeHarvestDraft(null), null);
  assert.equal(sanitizeHarvestDraft({ ...draft, serverSaved: true }).serverSaved, true);
  assert.equal(sanitizeHarvestDraft({ ...draft, serverSaved: 'yes' }).serverSaved, undefined);
  assert.equal(sanitizeHarvestDraft({ serverSaved: true }), null, 'marker alone is not a draft');
});

test('storage errors are contained on read, write, and clear', () => {
  const scope = { userId: 'teacher-1', sessionId: 'session-1' };
  const throwingStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  assert.equal(loadHarvestDraft({ ...scope, storage: throwingStorage }), null);
  assert.equal(saveHarvestDraft({ ...scope, draft, storage: throwingStorage }), false);
  assert.equal(clearHarvestDraft({ ...scope, storage: throwingStorage }), false);
});

test('row merge keeps draft edits for current pupils, refreshes names, appends new rows, and drops removed pupils', () => {
  const merged = mergeHarvestRows(
    [draft.studentRows[0], { studentId: 'bob', name: 'Bob', attendanceStatus: 'absent', memorization: 5, tajweed: 5, surahRecited: '', nextHomework: '' }],
    [
      { studentId: 'alice', name: 'Alice Updated', attendanceStatus: 'absent', memorization: 2, tajweed: 2, surahRecited: 'x', nextHomework: 'y' },
      { studentId: 'carol', name: 'Carol', attendanceStatus: 'attended', memorization: 5, tajweed: 4, surahRecited: 'Al-Fatiha', nextHomework: 'HW C' },
    ]
  );
  assert.deepEqual(merged.map((row) => row.studentId), ['alice', 'carol']);
  assert.equal(merged[0].name, 'Alice Updated');
  assert.equal(merged[0].attendanceStatus, 'attended');
  assert.equal(merged[0].memorization, 4);
  assert.equal(merged[1].nextHomework, 'HW C');
  assert.equal(merged[1].attendanceStatus, 'attended');
});

test('row merge drops every draft row when the non-empty server roster has only new pupils', () => {
  const merged = mergeHarvestRows(
    [draft.studentRows[0], { studentId: 'bob', attendanceStatus: 'attended' }],
    [{ studentId: 'carol', name: 'Carol', attendanceStatus: 'absent', memorization: 4, tajweed: 4, surahRecited: '', nextHomework: '' }]
  );
  assert.deepEqual(merged.map((row) => row.studentId), ['carol']);
  assert.equal(merged[0].attendanceStatus, 'absent');
});

test('row merge falls back to draft rows when the server roster is empty or unavailable', () => {
  for (const serverRows of [[], null, undefined]) {
    const merged = mergeHarvestRows([
      draft.studentRows[0],
      draft.studentRows[0],
      { studentId: 'bob', name: 'Bob', attendanceStatus: 'absent', memorization: 5, tajweed: 5, surahRecited: '', nextHomework: '' },
      { studentId: '', attendanceStatus: 'attended' },
    ], serverRows);
    assert.deepEqual(merged.map((row) => row.studentId), ['alice', 'bob']);
    assert.equal(merged[0].attendanceStatus, 'attended');
    assert.equal(merged[1].attendanceStatus, 'absent');
  }
});
