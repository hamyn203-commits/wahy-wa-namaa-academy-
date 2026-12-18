import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveClientRoomProfile,
  resolveActiveStepInfo,
  getAllowedMenus,
} from './roomProfile.js';
import {
  MUSHAF_CACHE_STORAGE_KEY,
  clearMushafMemoryCacheForTests,
  getCachedMushafPage,
  setCachedMushafPage,
  fetchMushafPageWithCache,
  prefetchAdjacentMushafPages,
} from './mushafCache.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    dump() {
      return map.get(MUSHAF_CACHE_STORAGE_KEY) || '';
    },
  };
}

test('resolveClientRoomProfile adapts steps and features across all 6 plans and shared family devices', () => {
  const priv = resolveClientRoomProfile({ sessionType: 'regular', duration: 30 });
  assert.equal(priv.profileKey, 'private');
  assert.equal(priv.features.turnQueue, false);
  assert.equal(priv.features.handRaise, false);
  assert.equal(priv.features.listenerBell, false);

  const intensive = resolveClientRoomProfile({ sessionType: 'regular', duration: 60 });
  assert.equal(intensive.profileKey, 'private_intensive');
  assert.equal(intensive.steps.length, 5);

  const family = resolveClientRoomProfile(
    { sessionType: 'group_circle', roster: [{ userId: '1' }, { userId: '2' }] },
    { isSharedFamilyDevice: true }
  );
  assert.equal(family.profileKey, 'family_mini');
  assert.equal(family.features.siblingSwitcher, true);
  assert.equal(family.features.turnQueue, false);

  const group = resolveClientRoomProfile({
    sessionType: 'group_circle',
    planKey: 'focused',
    roster: [{ userId: '1' }, { userId: '2' }, { userId: '3' }],
  });
  assert.equal(group.profileKey, 'group_focused');
  assert.equal(group.features.turnQueue, true);
  assert.equal(group.features.listenerBell, true);

  const trial = resolveClientRoomProfile({ sessionType: 'trial' });
  assert.equal(trial.profileKey, 'trial');
  assert.equal(trial.features.trialPlacement, true);
  assert.equal(trial.features.hifzVeil, false);

  const training = resolveClientRoomProfile({}, { isTrainingRoom: true });
  assert.equal(training.profileKey, 'teacher_training');
  assert.equal(training.features.trainingControls, true);

  const stepInfo = resolveActiveStepInfo(family, {
    activeStepId: 'sibling_turns',
    completedStepIds: ['opening'],
  });
  assert.equal(stepInfo.activeIndex, 1);
  assert.equal(stepInfo.totalSteps, 5);
  assert.equal(stepInfo.prevStepId, 'opening');
  assert.equal(stepInfo.nextStepId, 'shared_coaching');

  assert.deepEqual(getAllowedMenus(family, { isHost: true, isObserver: false }), [
    { id: 'mushaf', variant: 'mushaf' },
    { id: 'tools', variant: 'tools' },
    { id: 'circle', variant: 'family' },
  ]);
  assert.deepEqual(getAllowedMenus(family, { isHost: false, isObserver: true }), [
    { id: 'mushaf', variant: 'comfort' },
  ]);
});

test('mushafCache provides instant 0ms lookup, bounded LRU eviction, and +/- 5 adjacent page prefetch', async () => {
  clearMushafMemoryCacheForTests();
  const storage = createMemoryStorage();

  // Built-in sample page 1 resolves without storage or network
  const sample = getCachedMushafPage(1, storage);
  assert.ok(sample && Array.isArray(sample.verses) && sample.verses.length > 0);

  // LRU eviction caps persisted pages cleanly
  for (let p = 10; p <= 14; p += 1) {
    setCachedMushafPage(
      p,
      { surahName: 'سورة البقرة', isBismillah: false, verses: [{ num: p, surahNum: 2, key: `2:${p}`, text: 'آية' }] },
      storage,
      3
    );
  }
  clearMushafMemoryCacheForTests();
  assert.equal(getCachedMushafPage(10, storage), null);
  assert.equal(getCachedMushafPage(11, storage), null);
  assert.ok(getCachedMushafPage(12, storage));
  assert.ok(getCachedMushafPage(14, storage));

  // Fetch with cache deduplicates network calls and persists normalized verses
  let fetchCalls = 0;
  const fakeFetch = async (url) => {
    fetchCalls += 1;
    const match = /\/page\/(\d+)\//.exec(url);
    const pageNum = Number(match?.[1] || 20);
    return {
      ok: true,
      async json() {
        return {
          data: {
            ayahs: [
              {
                numberInSurah: 1,
                text: `نص صفحة ${pageNum}`,
                surah: { number: 2, name: 'سورة البقرة' },
              },
            ],
          },
        };
      },
    };
  };

  const first = await fetchMushafPageWithCache(25, 2, { fetchImpl: fakeFetch, storage });
  const second = await fetchMushafPageWithCache(25, 2, { fetchImpl: fakeFetch, storage });
  assert.equal(fetchCalls, 1);
  assert.equal(first.verses[0].text, 'نص صفحة 25');
  assert.equal(second.verses[0].text, 'نص صفحة 25');

  // Prefetch caches up to 5 surrounding uncached pages quietly
  const cancel = prefetchAdjacentMushafPages(40, 2, {
    fetchImpl: fakeFetch,
    storage,
    delayMs: 5,
  });
  await new Promise((r) => setTimeout(r, 90));
  cancel();
  assert.ok(getCachedMushafPage(41, storage));
  assert.ok(getCachedMushafPage(42, storage));
  assert.ok(getCachedMushafPage(39, storage));
});
