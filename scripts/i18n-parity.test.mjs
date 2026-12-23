/**
 * i18n parity + fallback-order gate.
 *
 * Run: node scripts/i18n-parity.test.mjs
 *
 * Guarantees for the active 9-locale surface (ar, en, de, fr, tr, ur, id, ms, ku):
 *   1. Every locale module imports cleanly and exports a plain dictionary.
 *   2. Every locale has exactly the same flattened key set as English.
 *   3. Every key keeps the same placeholder set as English ({name}, {count}, …).
 *   4. Arrays/structured values mirror the English shape (including item counts
 *      and per-item placeholders), and no string leaf is empty/blank.
 *   5. Runtime fallback order is active → English → Arabic for nested lookups,
 *      blank/missing values never leak, and active strings always win.
 *   6. Family portal locale copy has full parity and the same fallback order.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deepFallback, mergeTwoDicts } from '../src/i18n/fallback.js';
import {
  FAMILY_PORTAL_LOCALES,
  getFamilyPortalCopy,
  resolveFamilyPortalCopy,
} from '../src/i18n/familyPortalLocales.js';

const LOCALE_CODES = ['ar', 'en', 'de', 'fr', 'tr', 'ur', 'id', 'ms', 'ku'];
const dictionaries = {};
for (const code of LOCALE_CODES) {
  const mod = await import(new URL(`../src/i18n/${code}.js`, import.meta.url));
  dictionaries[code] = mod.default;
}

const PLACEHOLDER_PATTERN = /\{[^{}\s]+\}/g;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function flatten(obj, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      flatten(value, path, out);
    } else {
      out.set(path, value);
    }
  }
  return out;
}

function placeholders(text) {
  return [...new Set(String(text).match(PLACEHOLDER_PATTERN) || [])].sort();
}

test('all nine locale modules export plain dictionaries with non-empty leaves', () => {
  assert.equal(LOCALE_CODES.length, 9);
  for (const code of LOCALE_CODES) {
    const dictionary = dictionaries[code];
    assert.ok(isPlainObject(dictionary), `${code} exports a plain object`);
    const leaves = flatten(dictionary);
    assert.ok(leaves.size > 1000, `${code} has a substantial key count (${leaves.size})`);
    for (const [key, value] of leaves) {
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) {
          assert.equal(typeof item, 'string', `${code}.${key}[${index}] is a string`);
          assert.ok(item.trim().length > 0, `${code}.${key}[${index}] is not blank`);
        }
      } else {
        assert.equal(typeof value, 'string', `${code}.${key} is a string`);
        assert.ok(value.trim().length > 0, `${code}.${key} is not blank`);
      }
    }
  }
});

test('every locale has exactly the same key set as English', () => {
  const enKeys = new Set(flatten(dictionaries.en).keys());
  for (const code of LOCALE_CODES) {
    const keys = new Set(flatten(dictionaries[code]).keys());
    const missing = [...enKeys].filter((key) => !keys.has(key));
    const extra = [...keys].filter((key) => !enKeys.has(key));
    assert.deepEqual(missing, [], `${code} is missing keys vs en`);
    assert.deepEqual(extra, [], `${code} has extra keys vs en`);
  }
});

test('every key keeps the English placeholder set and mirrors arrays/shapes', () => {
  const en = flatten(dictionaries.en);
  for (const code of LOCALE_CODES) {
    if (code === 'en') continue;
    const leaves = flatten(dictionaries[code]);
    for (const [key, expected] of en) {
      const actual = leaves.get(key);
      assert.notEqual(actual, undefined, `${code}.${key} exists`);
      const expectedIsArray = Array.isArray(expected);
      const actualIsArray = Array.isArray(actual);
      assert.equal(actualIsArray, expectedIsArray, `${code}.${key} mirrors array/string shape`);
      if (expectedIsArray) {
        assert.equal(actual.length, expected.length, `${code}.${key} keeps the English array length`);
        for (let index = 0; index < expected.length; index += 1) {
          assert.equal(typeof actual[index], 'string', `${code}.${key}[${index}] is a string`);
          assert.deepEqual(
            placeholders(actual[index]),
            placeholders(expected[index]),
            `${code}.${key}[${index}] keeps placeholder tokens`,
          );
        }
      } else {
        assert.equal(typeof actual, 'string', `${code}.${key} is a string`);
        assert.deepEqual(placeholders(actual), placeholders(expected), `${code}.${key} keeps placeholder tokens`);
      }
    }
  }
});

test('fallback order is active → English → Arabic for nested keys', () => {
  const en = {
    common: { save: 'Save', cancel: 'Cancel', nested: { deep: 'English deep' } },
    onlyEn: 'English only',
  };
  const ar = {
    common: { save: 'حفظ', cancel: 'إلغاء', nested: { deep: 'عربي عميق' } },
    onlyEn: 'عربي فقط',
    onlyAr: 'عربي',
  };
  const active = {
    common: { save: 'Active save' },
    onlyActive: 'Active only',
  };

  const resolved = deepFallback(active, en, ar);

  // Explicit active-locale strings win over both English and Arabic.
  assert.equal(resolved.common.save, 'Active save');
  assert.equal(resolved.onlyActive, 'Active only');
  // Missing in active → English, even though Arabic also has the key.
  assert.equal(resolved.common.cancel, 'Cancel');
  assert.equal(resolved.common.nested.deep, 'English deep');
  assert.equal(resolved.onlyEn, 'English only');
  // Missing in active and English → Arabic.
  assert.equal(resolved.onlyAr, 'عربي');
  // Missing everywhere stays undefined instead of rendering an empty string.
  assert.equal(resolved.common.missing, undefined);
});

test('RTL locales keep active strings and fall back to English before Arabic', () => {
  const en = dictionaries.en;
  const ar = dictionaries.ar;

  // Real Urdu content wins for its own keys.
  const urdu = deepFallback(dictionaries.ur, en, ar);
  assert.equal(urdu.live.room.whiteboardTab, dictionaries.ur.live.room.whiteboardTab);
  assert.equal(urdu.live.room.whiteboardTab, 'اسمارٹ وائٹ بورڈ');
  assert.notEqual(urdu.live.room.whiteboardTab, ar.live.room.whiteboardTab);
  assert.equal(urdu.adminPortal.sessionControl.actions.nudgeTeacher, dictionaries.ur.adminPortal.sessionControl.actions.nudgeTeacher);

  // Missing key in RTL active (ur) → English.
  const partialUrdu = {
    ...dictionaries.ur,
    live: { ...dictionaries.ur.live, room: { ...dictionaries.ur.live.room } },
  };
  delete partialUrdu.live.room.whiteboardTab;
  delete partialUrdu.live.room.rateTutorTitle;
  const withEnglish = deepFallback(partialUrdu, en, ar);
  assert.equal(withEnglish.live.room.whiteboardTab, en.live.room.whiteboardTab);
  assert.equal(withEnglish.live.room.rateTutorTitle, en.live.room.rateTutorTitle);

  // Missing in RTL active (ku) and in the supplied English fallback → Arabic.
  const partialKu = {
    ...dictionaries.ku,
    adminPortal: {
      ...dictionaries.ku.adminPortal,
      sessionControl: {
        ...dictionaries.ku.adminPortal.sessionControl,
        actions: { ...dictionaries.ku.adminPortal.sessionControl.actions },
      },
    },
  };
  delete partialKu.adminPortal.sessionControl.actions.copyRoomLink;
  const sparseEn = { adminPortal: { sessionControl: { actions: {} } } };
  const withArabic = deepFallback(partialKu, sparseEn, ar);
  assert.equal(
    withArabic.adminPortal.sessionControl.actions.copyRoomLink,
    ar.adminPortal.sessionControl.actions.copyRoomLink,
  );
  assert.equal(
    withArabic.adminPortal.sessionControl.actions.acceptPending,
    dictionaries.ku.adminPortal.sessionControl.actions.acceptPending,
  );
});

test('blank, null and undefined active values never hide fallbacks or leak', () => {
  const en = {
    a: 'English a',
    b: 'English b',
    c: 'English c',
    d: 'English d',
    nested: { keep: 'English keep', fallback: 'English fallback' },
    blankEverywhere: '',
  };
  const ar = {
    a: 'Arabic a',
    b: 'Arabic b',
    c: 'Arabic c',
    d: 'Arabic d',
    nested: { keep: 'Arabic keep', fallback: 'Arabic fallback' },
    blankEverywhere: '',
  };
  const active = {
    a: '',
    b: '   ',
    c: null,
    d: undefined,
    nested: { keep: 'Active keep', fallback: '' },
    activeOnly: '',
  };

  const resolved = deepFallback(active, en, ar);
  assert.equal(resolved.a, 'English a');
  assert.equal(resolved.b, 'English b');
  assert.equal(resolved.c, 'English c');
  assert.equal(resolved.d, 'English d');
  assert.equal(resolved.nested.keep, 'Active keep');
  assert.equal(resolved.nested.fallback, 'English fallback');
  assert.equal(resolved.activeOnly, undefined);
  assert.equal(resolved.blankEverywhere, undefined);
  for (const value of Object.values(resolved)) {
    assert.notEqual(value, '');
    assert.notEqual(value, null);
  }
});

test('merge helpers do not mutate their inputs', () => {
  const active = { nested: { a: 'Active a' } };
  const en = { nested: { a: 'English a', b: 'English b' }, top: 'English top' };
  const ar = { nested: { b: 'Arabic b' }, onlyAr: 'Arabic only' };
  const snapshot = JSON.stringify({ active, en, ar });

  const resolved = mergeTwoDicts(active, mergeTwoDicts(en, ar));
  assert.equal(resolved.nested.a, 'Active a');
  assert.equal(resolved.nested.b, 'English b');
  assert.equal(resolved.onlyAr, 'Arabic only');
  assert.equal(JSON.stringify({ active, en, ar }), snapshot);
});

test('I18nProvider uses the shared canonical fallback for RTL and LTR paths', async () => {
  const source = await readFile(new URL('../src/i18n/index.jsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ deepFallback, mergeTwoDicts \} from '\.\/fallback\.js';/);
  assert.doesNotMatch(source, /function mergeTwoDicts\s*\(/, 'merge logic lives in one shared module');
  assert.match(source, /return deepFallback\(active, fallbackEn, ar\);/, 'single active -> en -> ar call');
  assert.doesNotMatch(source, /deepFallback\(active, ar, fallbackEn\)/, 'RTL must not swap Arabic ahead of English');
  assert.match(source, /if \(locale !== 'en'\) ensureLoaded\('en'\)/, 'English fallback is loaded for non-English locales');
});

test('family portal copy has full parity across the nine locales', () => {
  assert.deepEqual(Object.keys(FAMILY_PORTAL_LOCALES).sort(), [...LOCALE_CODES].sort());
  const en = flatten(FAMILY_PORTAL_LOCALES.en);
  // Arabic intentionally carries one gender-specific variant used only for Arabic daughters.
  const AR_ONLY_KEYS = new Set(['smartBanner.allSetDescFemale']);

  for (const code of LOCALE_CODES) {
    const dictionary = FAMILY_PORTAL_LOCALES[code];
    assert.ok(isPlainObject(dictionary), `${code} family copy is a plain object`);
    const leaves = flatten(dictionary);
    for (const [key, value] of leaves) {
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${code} family copy ${key} is a non-empty string`);
    }
    const keys = new Set(leaves.keys());
    const missing = [...en.keys()].filter((key) => !keys.has(key));
    assert.deepEqual(missing, [], `${code} family copy is missing keys vs en`);
    const extra = [...keys].filter((key) => !en.has(key));
    if (code === 'ar') {
      assert.deepEqual(extra.filter((key) => !AR_ONLY_KEYS.has(key)), [], 'ar only has the documented female variant extra');
    } else {
      assert.deepEqual(extra, [], `${code} family copy has no extra keys vs en`);
    }
    for (const [key, expected] of en) {
      assert.deepEqual(placeholders(leaves.get(key)), placeholders(expected), `${code} family copy ${key} keeps placeholders`);
    }
  }
});

test('family portal copy keeps active strings and falls back active → en → ar', () => {
  // Real locale content still wins (Urdu, Kurdish) instead of falling back by isRTL.
  const urdu = getFamilyPortalCopy('ur');
  assert.equal(urdu.smartBanner.settingsCta, FAMILY_PORTAL_LOCALES.ur.smartBanner.settingsCta);
  const kurdish = getFamilyPortalCopy('ku-IR');
  assert.equal(kurdish.smartBanner.settingsCta, FAMILY_PORTAL_LOCALES.ku.smartBanner.settingsCta);
  const unknown = getFamilyPortalCopy('xx');
  assert.equal(unknown.avatars.star, FAMILY_PORTAL_LOCALES.en.avatars.star);

  const resolved = resolveFamilyPortalCopy(
    {
      smartBanner: {
        activeOnly: 'Active only',
        shared: 'Active shared',
        blank: '   ',
        emptyFallback: '',
      },
    },
    {
      smartBanner: {
        shared: 'English shared',
        englishOnly: 'English only',
        blank: 'English blank fallback',
      },
    },
    {
      smartBanner: {
        shared: 'Arabic shared',
        englishOnly: 'Arabic englishOnly',
        arabicOnly: 'Arabic only',
        blank: 'Arabic blank fallback',
      },
    },
  );
  assert.equal(resolved.smartBanner.activeOnly, 'Active only');
  assert.equal(resolved.smartBanner.shared, 'Active shared');
  assert.equal(resolved.smartBanner.englishOnly, 'English only');
  assert.equal(resolved.smartBanner.arabicOnly, 'Arabic only');
  assert.equal(resolved.smartBanner.blank, 'English blank fallback');
  assert.equal(resolved.smartBanner.emptyFallback, undefined);
});
