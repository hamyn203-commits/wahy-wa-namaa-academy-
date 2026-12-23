import { SAMPLE_PAGE_VERSES } from './classroomQuranContent.js';

export const MUSHAF_CACHE_STORAGE_KEY = 'wn_mushaf_pages_lru_v1';
export const MAX_CACHED_MUSHAF_PAGES = 25;

const memoryPages = new Map();
const inflightFetches = new Map();

function clampPage(page) {
  const n = Number.parseInt(page, 10);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(604, n));
}

function resolveDefaultStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function readPersistedStore(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { order: [], pages: {} };
  try {
    const raw = storage.getItem(MUSHAF_CACHE_STORAGE_KEY);
    if (!raw) return { order: [], pages: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.pages !== 'object') {
      return { order: [], pages: {} };
    }
    const order = Array.isArray(parsed.order) ? parsed.order.map(String) : Object.keys(parsed.pages);
    return { order, pages: { ...parsed.pages } };
  } catch {
    return { order: [], pages: {} };
  }
}

function writePersistedStore(storage, store) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(MUSHAF_CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore Safari private mode / storage quota errors gracefully
  }
}

export function getCachedMushafPage(page, customStorage) {
  const safePage = clampPage(page);
  if (SAMPLE_PAGE_VERSES[safePage]) {
    return SAMPLE_PAGE_VERSES[safePage];
  }
  if (memoryPages.has(safePage)) {
    const val = memoryPages.get(safePage);
    memoryPages.delete(safePage);
    memoryPages.set(safePage, val);
    return val;
  }
  const storage = resolveDefaultStorage(customStorage);
  const store = readPersistedStore(storage);
  const key = String(safePage);
  const entry = store.pages[key];
  if (!entry || !Array.isArray(entry.verses) || entry.verses.length === 0) {
    return null;
  }
  store.order = [...store.order.filter((k) => k !== key), key];
  writePersistedStore(storage, store);
  memoryPages.set(safePage, entry);
  return entry;
}

export function setCachedMushafPage(page, pageData, customStorage, maxPages = MAX_CACHED_MUSHAF_PAGES) {
  const safePage = clampPage(page);
  if (!pageData || !Array.isArray(pageData.verses) || pageData.verses.length === 0) return;

  memoryPages.delete(safePage);
  memoryPages.set(safePage, pageData);
  while (memoryPages.size > maxPages) {
    const oldestMemKey = memoryPages.keys().next().value;
    memoryPages.delete(oldestMemKey);
  }

  const storage = resolveDefaultStorage(customStorage);
  if (!storage) return;
  const store = readPersistedStore(storage);
  const key = String(safePage);
  store.pages[key] = pageData;
  store.order = [...store.order.filter((k) => k !== key), key];
  while (store.order.length > maxPages) {
    const evicted = store.order.shift();
    if (evicted && evicted !== key) {
      delete store.pages[evicted];
    }
  }
  writePersistedStore(storage, store);
}

export function clearMushafMemoryCacheForTests() {
  memoryPages.clear();
  inflightFetches.clear();
}

export async function fetchMushafPageWithCache(
  page,
  fallbackSurahId = 1,
  { fetchImpl, storage, maxPages = MAX_CACHED_MUSHAF_PAGES } = {}
) {
  const safePage = clampPage(page);
  const cached = getCachedMushafPage(safePage, storage);
  if (cached) return cached;

  if (inflightFetches.has(safePage)) {
    return inflightFetches.get(safePage);
  }

  const fetcher = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetcher) {
    throw new Error('Fetch API unavailable');
  }

  const reqPromise = fetcher(`https://api.alquran.cloud/v1/page/${safePage}/quran-uthmani`)
    .then((res) => (res && res.ok ? res.json() : Promise.reject(new Error('Mushaf page fetch failed'))))
    .then((json) => {
      const ayahs = json?.data?.ayahs;
      if (!Array.isArray(ayahs) || ayahs.length === 0) {
        throw new Error('Empty Mushaf page payload');
      }
      const normalized = {
        surahName: ayahs[0]?.surah?.name || '',
        isBismillah: false,
        verses: ayahs.map((a) => ({
          num: a.numberInSurah,
          surahNum: a.surah?.number || fallbackSurahId,
          key: `${a.surah?.number || fallbackSurahId}:${a.numberInSurah}`,
          text: a.text,
        })),
      };
      setCachedMushafPage(safePage, normalized, storage, maxPages);
      return normalized;
    })
    .finally(() => {
      inflightFetches.delete(safePage);
    });

  inflightFetches.set(safePage, reqPromise);
  return reqPromise;
}

/**
 * Quietly prefetches +/- 5 adjacent Mushaf pages around `centerPage` so page
 * turns take 0ms even when a learner's mobile network briefly drops.
 */
export function prefetchAdjacentMushafPages(
  centerPage,
  fallbackSurahId = 1,
  { fetchImpl, storage, delayMs = 90 } = {}
) {
  const base = clampPage(centerPage);
  const offsets = [1, 2, -1, 3, -2, 4, -3];
  const targets = offsets
    .map((d) => base + d)
    .filter((p) => p >= 1 && p <= 604 && !getCachedMushafPage(p, storage))
    .slice(0, 5);

  let cancelled = false;
  let timerId = null;

  const runNext = (idx) => {
    if (cancelled || idx >= targets.length) return;
    const p = targets[idx];
    fetchMushafPageWithCache(p, fallbackSurahId, { fetchImpl, storage })
      .catch(() => null)
      .finally(() => {
        if (!cancelled && idx + 1 < targets.length) {
          timerId = setTimeout(() => runNext(idx + 1), delayMs);
        }
      });
  };

  if (targets.length > 0) {
    timerId = setTimeout(() => runNext(0), delayMs);
  }

  return () => {
    cancelled = true;
    if (timerId) clearTimeout(timerId);
  };
}
