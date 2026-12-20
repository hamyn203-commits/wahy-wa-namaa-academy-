import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildGuardianDashboardPath,
  resolveActiveChildId,
  selectExitChildId,
} from './activeChildContext.js';

const sharedChildren = [
  { id: 'local-student-1', name: 'Child One' },
  { id: 'local-student-2', name: 'Child Two' },
];

test('active child resolves explicit sibling selection, server child, first shared child, then URL fallback', () => {
  assert.equal(
    resolveActiveChildId({
      selectedChildId: 'local-student-2',
      permissions: { activeStudentId: 'local-student-1', sharedChildren },
      sharedChildren,
      asStudent: 'local-student-1',
    }),
    'local-student-2',
    'the child picked on the shared device wins over the server default and URL'
  );
  assert.equal(
    resolveActiveChildId({
      selectedChildId: 'not-a-sibling',
      permissions: { activeStudentId: 'local-student-2', sharedChildren },
      sharedChildren,
      asStudent: 'local-student-1',
    }),
    'local-student-2',
    'an unknown selection falls back to the server active child'
  );
  assert.equal(
    resolveActiveChildId({
      permissions: { sharedChildren },
      sharedChildren,
      asStudent: 'local-student-1',
    }),
    'local-student-1',
    'without server active child the first shared child is used'
  );
  assert.equal(
    resolveActiveChildId({ sharedChildren: [], asStudent: 'local-student-2' }),
    'local-student-2',
    'non-shared rooms fall back to the URL child'
  );
});

test('permissions snapshot alone can resolve the active child for ended/fallback exits', () => {
  assert.equal(
    resolveActiveChildId({
      permissions: { isChildParticipant: true, activeStudentId: 'local-student-2', sharedChildren },
      asStudent: 'local-student-1',
    }),
    'local-student-2',
    'fallback token responses use the active child from the fresh permissions'
  );
  assert.equal(
    resolveActiveChildId({
      permissions: { studentId: 'student:regular-1' },
      asStudent: 'student:url-default',
    }),
    'student:regular-1'
  );
  assert.equal(resolveActiveChildId(), '');
});

test('exit child selection prefers the active shared child over the stale URL asStudent', () => {
  assert.equal(selectExitChildId('local-student-2', 'local-student-1'), 'local-student-2');
  assert.equal(selectExitChildId('', 'local-student-1'), 'local-student-1');
  assert.equal(selectExitChildId('  ', '  local-student-2  '), 'local-student-2');
  assert.equal(selectExitChildId('', ''), '');
  assert.equal(selectExitChildId(undefined, null), '');
});

test('guardian dashboard exit path carries the active child and locale', () => {
  assert.equal(
    buildGuardianDashboardPath({ activeChildId: 'local-student-2', asStudent: 'local-student-1', locale: 'ar' }),
    '/ar/guardian/dashboard?child=local-student-2'
  );
  assert.equal(
    buildGuardianDashboardPath({ activeChildId: '', asStudent: 'student:child two', locale: 'en' }),
    '/en/guardian/dashboard?child=student%3Achild%20two'
  );
  assert.equal(
    buildGuardianDashboardPath({ activeChildId: '', asStudent: '', locale: 'fr' }),
    '/fr/guardian/dashboard?child='
  );
});

test('LiveRoom exit, end, and leave paths never route with the stale URL child', async () => {
  const source = await readFile(new URL('./LiveRoom.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /encodeURIComponent\(asStudent\)/, 'no exit path encodes the raw URL child');
  assert.doesNotMatch(source, /guardian\/dashboard\?child=\$\{encodeURIComponent\(/);
  assert.doesNotMatch(source, /stateParams\.set\('asStudent',\s*asStudent\)/);
  assert.match(source, /resolveActiveChildId\(\{[\s\S]*?selectedChildId: selectedSharedChildId/);

  const guardianCalls = [...source.matchAll(/buildGuardianDashboardPath\(\{([^}]*)\}\)/g)].map((match) => match[1]);
  assert.equal(guardianCalls.length, 4, 'all four guardian exits call buildGuardianDashboardPath');
  for (const args of guardianCalls) {
    assert.match(args, /activeChildId(?:\s*:|,)/, 'exit helper receives the active child: ' + args);
    assert.match(args, /\basStudent\b/, 'exit helper receives the URL fallback: ' + args);
    assert.match(args, /\blocale\b/, 'exit helper receives the locale: ' + args);
  }

  const navigateAfterLearnerExit = source.slice(
    source.indexOf('const navigateAfterLearnerExit = useCallback('),
    source.indexOf('const handleRemoteSessionEnded = useCallback(')
  );
  assert.match(
    navigateAfterLearnerExit,
    /if \(isChildParticipant\) \{\s*navigate\(\s*buildGuardianDashboardPath\(\{ activeChildId, asStudent, locale \}\),\s*\{ replace: true \}\s*\);/
  );
  assert.match(navigateAfterLearnerExit, /\[sessionContext, role, navigate, locale, isChildParticipant, isManagedKid, activeChildId, asStudent\]/);

  const remoteEndedStart = source.indexOf('const handleRemoteSessionEnded = useCallback(');
  const remoteEnded = source.slice(remoteEndedStart, source.indexOf('if (authLoading) return undefined;', remoteEndedStart));
  assert.match(
    remoteEnded,
    /if \(isChildParticipant\) \{\s*toast\.success\([^)]*\);\s*navigate\(\s*buildGuardianDashboardPath\(\{ activeChildId, asStudent, locale \}\),\s*\{ replace: true \}\s*\);/
  );
  assert.match(remoteEnded, /isManagedKid, isRTL, activeChildId, asStudent\]/);

  const fallbackStart = source.indexOf('if (fallbackState.sessionEnded ||');
  const fallback = source.slice(fallbackStart, source.indexOf('if (err?.status === 503)', fallbackStart));
  assert.match(fallback, /const fallbackChildId = resolveActiveChildId\(\{/);
  assert.match(fallback, /if \(fallbackState\.permissions\?\.isChildParticipant && fallbackChildId\)/);
  assert.match(fallback, /buildGuardianDashboardPath\(\{ activeChildId: fallbackChildId, asStudent, locale \}\)/);

  const standaloneExit = source.slice(
    source.indexOf('if (standalonePreview) {'),
    source.indexOf('if (error) {')
  );
  assert.match(
    standaloneExit,
    /else if \(isChildParticipant && selectExitChildId\(activeChildId, asStudent\)\) \{\s*navigate\(\s*buildGuardianDashboardPath\(\{ activeChildId, asStudent, locale \}\),\s*\{ replace: true \}\s*\);/
  );

  const disconnected = source.slice(source.indexOf('const handleLiveKitDisconnected = async () => {'));
  assert.match(
    disconnected,
    /const exitChildId = selectExitChildId\(activeChildId, asStudent\);\s*if \(exitChildId\) stateParams\.set\('asStudent', exitChildId\);/
  );
});
