import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HARVEST_DRAFT_MAX_AGE_MS,
  HARVEST_DRAFT_SCHEMA_VERSION,
  buildHarvestDraftKey,
  clearHarvestDraft,
  loadHarvestDraft,
  mergeHarvestRows,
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
