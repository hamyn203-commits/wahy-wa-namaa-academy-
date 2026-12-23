import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveQariTarget } from './classroomQuranContent.js';

test('an explicitly selected ayah wins over page data', () => {
  assert.deepEqual(
    resolveQariTarget({
      ayahKey: '2:255',
      visibleAyah: { surahNum: 2, num: 1, key: '2:1' },
      pageData: { verses: [{ surahNum: 2, num: 1, key: '2:1' }] },
      page: 42,
    }),
    { surah: 2, ayah: 255, key: '2:255' }
  );
});

test('playback uses the loaded page first verse instead of falling back to ayah 1 (mid-surah page)', () => {
  const target = resolveQariTarget({
    page: 42,
    pageData: { page: 42, verses: [{ surahNum: 2, num: 253, key: '2:253', text: '…' }] },
  });
  assert.deepEqual(target, { surah: 2, ayah: 253, key: '2:253' });
});

test('page data first verse is used as-is even when a page spans multiple surahs', () => {
  const target = resolveQariTarget({
    page: 62,
    pageData: { page: 62, verses: [{ surahNum: 3, num: 92, key: '3:92', text: '…' }] },
  });
  assert.deepEqual(target, { surah: 3, ayah: 92, key: '3:92' });
});

test('the currently visible stream ayah is preferred over the first verse on the page', () => {
  const target = resolveQariTarget({
    page: 42,
    visibleAyah: { surahNum: 2, num: 255, key: '2:255', page: 42 },
    pageData: { verses: [{ surahNum: 2, num: 253, key: '2:253' }] },
  });
  assert.deepEqual(target, { surah: 2, ayah: 255, key: '2:255' });
});

test('an invalid key is ignored and falls back safely to the page surah start', () => {
  const target = resolveQariTarget({ ayahKey: 'bad', page: 62 });
  assert.deepEqual(target, { surah: 3, ayah: 1, key: '3:1' });
});

test('stale page data from the previous page is never used as the Qari target', () => {
  const target = resolveQariTarget({
    page: 62,
    pageData: { page: 1, verses: [{ surahNum: 1, num: 1, key: '1:1' }] },
  });
  assert.deepEqual(target, { surah: 3, ayah: 1, key: '3:1' });
});

test('a visible ayah stamped with another page is ignored', () => {
  const target = resolveQariTarget({
    page: 62,
    visibleAyah: { surahNum: 1, num: 1, key: '1:1', page: 1 },
    pageData: { page: 62, verses: [{ surahNum: 3, num: 92, key: '3:92' }] },
  });
  assert.deepEqual(target, { surah: 3, ayah: 92, key: '3:92' });
});
