/**
 * Ad-hoc i18n surfaces parity + fallback gate.
 *
 * Run either way:
 *   node scripts/adhoc-i18n-parity.test.mjs
 *   node --test scripts/adhoc-i18n-parity.test.mjs
 *
 * Covers the landing-page copy tables (`src/pages/NewLandingPage/landingI18n*.js`)
 * and the messenger labels (`src/components/messenger/messengerI18n.js`):
 *   1. Every locale copy table has the nine locales with identical key sets,
 *      array lengths, placeholder sets and non-blank values.
 *   2. `pickLocale` uses the shared core fallback `active → en → ar` (deep merge,
 *      blank/null stripped), for LTR and RTL locales alike.
 *   3. Messenger labels have native dictionaries for all nine locales (not
 *      aliases of Arabic or English) and resolve `active → en → ar`.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as landingPart1 from '../src/pages/NewLandingPage/landingI18n.js';
import * as landingPart2 from '../src/pages/NewLandingPage/landingI18nPart2.js';
import {
  MESSENGER_COPY,
  MESSENGER_LOCALES,
  getMessengerLabels,
} from '../src/components/messenger/messengerI18n.js';

const LOCALES = ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'];
const RTL_LOCALES = new Set(['ar', 'ur', 'ku']);
const PLACEHOLDER_PATTERN = /\{[^{}\s]+\}/g;
const EMOJI_PATTERN = /\p{Extended_Pictographic}\uFE0F?/gu;

// Existing Arabic `selectChatDesc` describes the media types without the literal
// "PDF" token; every other string that mentions PDF keeps that token.
const PDF_TOKEN_EXCEPTIONS = new Set(['ar.selectChatDesc']);

const LANDING_TABLE_NAMES = [
  'landingI18n.js#HERITAGE_COPY',
  'landingI18n.js#HERO_COPY',
  'landingI18n.js#IMMERSIVE_COPY',
  'landingI18n.js#PROGRAMS_COPY',
  'landingI18n.js#SHOWCASE_COPY',
  'landingI18n.js#WHY_COPY',
  'landingI18nPart2.js#AUDIENCES_COPY',
  'landingI18nPart2.js#CALCULATOR_COPY',
  'landingI18nPart2.js#CTA_COPY',
  'landingI18nPart2.js#FAQ_COPY',
  'landingI18nPart2.js#JOURNEY_COPY',
  'landingI18nPart2.js#TEACHERS_COPY',
  'landingI18nPart2.js#TRUST_COPY',
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function flatten(value, prefix = '', out = new Map()) {
  if (Array.isArray(value)) {
    if (value.length === 0) out.set(prefix, []);
    value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, out));
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else {
    out.set(prefix, value);
  }
  return out;
}

function placeholders(text) {
  return [...new Set(String(text).match(PLACEHOLDER_PATTERN) || [])].sort();
}

function emojiTokens(text) {
  return (String(text).match(EMOJI_PATTERN) || []).sort();
}

function sortedKeys(map) {
  return [...map.keys()].sort();
}

function assertUsableResolvedLeaves(leaves, label) {
  for (const [key, value] of leaves) {
    if (typeof value === 'string') {
      assert.ok(value.trim().length > 0, `${label} ${key} is not blank`);
    } else {
      assert.ok(
        typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value),
        `${label} ${key} is not null/undefined`,
      );
    }
  }
}

const landingTables = {};
for (const [source, module] of [['landingI18n.js', landingPart1], ['landingI18nPart2.js', landingPart2]]) {
  for (const [exportName, value] of Object.entries(module)) {
    if (isPlainObject(value) && LOCALES.every((code) => isPlainObject(value[code]))) {
      landingTables[`${source}#${exportName}`] = value;
    }
  }
}

test('landing source reuses the core fallback and re-exports stay compatible', async () => {
  assert.deepEqual(Object.keys(landingTables).sort(), [...LANDING_TABLE_NAMES].sort());
  assert.equal(landingPart2.pickLocale, landingPart1.pickLocale);
  assert.equal(landingPart2.handleRovingKeyDown, landingPart1.handleRovingKeyDown);

  const part1 = await readFile(new URL('../src/pages/NewLandingPage/landingI18n.js', import.meta.url), 'utf8');
  assert.match(part1, /import \{ deepFallback \} from '\.\.\/\.\.\/i18n\/fallback\.js';/);
  assert.match(part1, /return deepFallback\(active, dict\.en, dict\.ar\);/);
  assert.doesNotMatch(part1, /dict\[locale\] \|\| \(isRTL \? dict\.ar : dict\.en\)/, 'old locale fallback ternary is gone');
  assert.doesNotMatch(part1, /return dict\[locale\] \|\|/, 'active locale is no longer returned unmerged');

  const messenger = await readFile(new URL('../src/components/messenger/messengerI18n.js', import.meta.url), 'utf8');
  assert.match(messenger, /import \{ deepFallback \} from '\.\.\/\.\.\/i18n\/fallback\.js';/);
  assert.match(messenger, /return deepFallback\(active, MESSENGER_COPY\.en, MESSENGER_COPY\.ar\);/);
  assert.doesNotMatch(messenger, /DICT\.ar : DICT\.en/, 'messenger no longer maps locales to Arabic/English');
});

test('landing copy tables have full nine-locale key, shape and placeholder parity', () => {
  assert.equal(Object.keys(landingTables).length, 13);

  for (const [name, dict] of Object.entries(landingTables)) {
    assert.deepEqual(Object.keys(dict).sort(), [...LOCALES].sort(), `${name} declares exactly the nine locales`);
    const enLeaves = flatten(dict.en);
    assert.ok(enLeaves.size > 0, `${name}.en is not empty`);

    for (const [key, value] of enLeaves) {
      assert.notEqual(value, null, `${name}.en.${key} is not null`);
      assert.notEqual(value, undefined, `${name}.en.${key} is not undefined`);
      if (typeof value === 'string') {
        assert.ok(value.trim().length > 0, `${name}.en.${key} is not blank`);
      }
    }

    for (const code of LOCALES) {
      const localeLeaves = flatten(dict[code]);
      assert.deepEqual(sortedKeys(localeLeaves), sortedKeys(enLeaves), `${name}.${code} has the same key set as en`);

      for (const [key, expected] of enLeaves) {
        const actual = localeLeaves.get(key);
        assert.equal(typeof actual, typeof expected, `${name}.${code}.${key} keeps the English type`);
        if (typeof expected === 'string') {
          assert.ok(actual.trim().length > 0, `${name}.${code}.${key} is not blank`);
          assert.deepEqual(
            placeholders(actual),
            placeholders(expected),
            `${name}.${code}.${key} keeps the English placeholder set`,
          );
        } else {
          assert.deepEqual(actual, expected, `${name}.${code}.${key} mirrors the English non-string value`);
        }
      }
    }
  }
});

test('SKIP_TO_CONTENT is a flat nine-locale label map while CTA ku matches its siblings', () => {
  // Unlike the copy tables above, SKIP_TO_CONTENT maps each locale directly to a
  // string: its length varies by language and must not be read as missing keys.
  assert.deepEqual(Object.keys(landingPart1.SKIP_TO_CONTENT).sort(), [...LOCALES].sort());
  for (const code of LOCALES) {
    const label = landingPart1.SKIP_TO_CONTENT[code];
    assert.equal(typeof label, 'string', `SKIP_TO_CONTENT.${code} is a string`);
    assert.ok(label.trim().length > 0, `SKIP_TO_CONTENT.${code} is not blank`);
  }

  const kuKeys = Object.keys(landingPart2.CTA_COPY.ku);
  const enKeys = Object.keys(landingPart2.CTA_COPY.en);
  assert.deepEqual(kuKeys, enKeys, 'CTA_COPY.ku no longer carries the stray empty eyebrow key');
  assert.equal(Object.hasOwn(landingPart2.CTA_COPY.ku, 'eyebrow'), false);
});

test('SHOWCASE classroomTitle templates render without blank affixes or stray braces', () => {
  for (const code of LOCALES) {
    const showcase = landingPart1.SHOWCASE_COPY[code];
    assert.equal(Object.hasOwn(showcase, 'classroomTitlePrefix'), false, `${code} no longer relies on a blank prefix`);
    assert.equal(Object.hasOwn(showcase, 'classroomTitleSuffix'), false, `${code} no longer relies on a blank suffix`);
    assert.match(showcase.classroomTitle, /\{role\}/, `${code} classroomTitle carries the {role} placeholder`);
    assert.deepEqual(placeholders(showcase.classroomTitle), ['{role}']);

    for (const role of ['student', 'teacher', 'guardian']) {
      const label = showcase.classroomViews[role].label;
      const rendered = showcase.classroomTitle.replace('{role}', label);
      assert.ok(rendered.includes(label), `${code}/${role} keeps the localized classroom label`);
      assert.doesNotMatch(rendered, /[{}]|undefined/, `${code}/${role} renders cleanly`);
    }
  }
  assert.equal(landingPart1.SHOWCASE_COPY.en.classroomTitle, '{role} View');
  assert.equal(landingPart1.SHOWCASE_COPY.ar.classroomTitle, 'منظور {role}');
});

test('pickLocale deep-merges active → English → Arabic and strips blank/null values', () => {
  const en = {
    title: 'English title',
    nested: { save: 'Save', cancel: 'Cancel', deep: { enOnly: 'English deep', shared: 'English shared' } },
    shared: 'English shared',
    onlyEn: 'English only',
    array: ['en-1', 'en-2'],
  };
  const ar = {
    title: 'Arabic title',
    nested: { save: 'حفظ', cancel: 'إلغاء', deep: { arOnly: 'Arabic deep', shared: 'Arabic shared' } },
    shared: 'Arabic shared',
    onlyEn: 'Arabic onlyEn',
    onlyAr: 'Arabic only key',
    array: ['ar-1', 'ar-2'],
  };
  const fr = {
    title: 'Titre actif',
    shared: 'Partagé actif',
    onlyActive: 'Actif uniquement',
    nested: { save: '   ', cancel: null, deep: { enOnly: '', arOnly: undefined, shared: 'Partagé profond' } },
    blankTop: '   ',
    nullTop: null,
    undefinedTop: undefined,
    array: ['fr-1', 'fr-2'],
  };
  const dict = { ar, en, fr };
  const snapshot = JSON.stringify(dict);

  const resolved = landingPart1.pickLocale(dict, 'fr', false);

  assert.equal(resolved.title, 'Titre actif');
  assert.equal(resolved.shared, 'Partagé actif');
  assert.equal(resolved.onlyActive, 'Actif uniquement');
  assert.equal(resolved.nested.save, 'Save', 'blank active string falls back to English');
  assert.equal(resolved.nested.cancel, 'Cancel', 'null active value falls back to English');
  assert.equal(resolved.nested.deep.enOnly, 'English deep', 'blank nested active string falls back to English');
  assert.equal(resolved.nested.deep.arOnly, 'Arabic deep', 'missing in active and English falls back to Arabic');
  assert.equal(resolved.nested.deep.shared, 'Partagé profond');
  assert.equal(resolved.onlyEn, 'English only', 'English wins over Arabic');
  assert.equal(resolved.onlyAr, 'Arabic only key');
  assert.deepEqual(resolved.array, ['fr-1', 'fr-2'], 'active arrays replace fallback arrays');
  assert.equal(Object.hasOwn(resolved, 'blankTop'), false, 'blank-only leaves are stripped');
  assert.equal(Object.hasOwn(resolved, 'nullTop'), false, 'null-only leaves are stripped');
  assert.equal(Object.hasOwn(resolved, 'undefinedTop'), false, 'undefined-only leaves are stripped');
  assert.equal(JSON.stringify(dict), snapshot, 'inputs are not mutated');

  const arResolved = landingPart1.pickLocale(dict, 'ar', true);
  assert.equal(arResolved.title, 'Arabic title');
  assert.equal(arResolved.nested.save, 'حفظ');
  assert.equal(arResolved.onlyEn, 'Arabic onlyEn', 'Arabic active values win over English');
  assert.equal(arResolved.nested.deep.enOnly, 'English deep', 'keys missing from Arabic fall back to English');
  assert.equal(arResolved.nested.deep.shared, 'Arabic shared');
});

test('pickLocale keeps RTL active locales distinct and uses isRTL only for unsupported locales', () => {
  const partial = {
    en: { title: 'English title', keep: 'English keep', onlyEn: 'English only' },
    ar: { title: 'Arabic title', keep: 'Arabic keep', onlyAr: 'Arabic only' },
    ur: { title: 'Urdu title', keep: '   ' },
    ku: { title: 'Kurdish title' },
  };

  const urdu = landingPart1.pickLocale(partial, 'ur', true);
  assert.equal(urdu.title, 'Urdu title', 'Urdu keeps its own translation');
  assert.notEqual(urdu.title, partial.ar.title);
  assert.equal(urdu.keep, 'English keep', 'blank Urdu key falls back to English, not Arabic');
  assert.equal(urdu.onlyAr, 'Arabic only', 'key missing from Urdu and English reaches Arabic');

  const kurdish = landingPart1.pickLocale(partial, 'ku', true);
  assert.equal(kurdish.title, 'Kurdish title');
  assert.equal(kurdish.keep, 'English keep');

  // Unsupported locale: isRTL may pick the starting dictionary, but fallback
  // order stays active dictionary → English → Arabic.
  const unknownLtr = landingPart1.pickLocale(partial, 'xx', false);
  assert.equal(unknownLtr.title, 'English title');
  const unknownRtl = landingPart1.pickLocale(partial, 'xx', true);
  assert.equal(unknownRtl.title, 'Arabic title');
  assert.equal(unknownRtl.keep, 'Arabic keep');
  assert.equal(unknownRtl.onlyEn, 'English only', 'Arabic active still falls back to English');

  const withRegions = {
    ar: { title: 'Arabic' },
    en: { title: 'English' },
    fr: { title: 'Français' },
    ku: { title: 'کوردی' },
  };
  assert.equal(landingPart1.pickLocale(withRegions, 'fr-CA', false).title, 'Français');
  assert.equal(landingPart1.pickLocale(withRegions, 'FR', false).title, 'Français');
  assert.equal(landingPart1.pickLocale(withRegions, 'ckb-IQ', true).title, 'کوردی');
  assert.equal(landingPart1.pickLocale(withRegions, 'ar-EG', false).title, 'Arabic');
  assert.deepEqual(landingPart1.pickLocale(null, 'en', false), {});
});

test('real landing tables resolve active strings for every locale without Arabic/English bleed', () => {
  for (const [name, dict] of Object.entries(landingTables)) {
    for (const code of LOCALES) {
      const resolved = landingPart1.pickLocale(dict, code, RTL_LOCALES.has(code));
      const resolvedLeaves = flatten(resolved);
      const activeLeaves = flatten(dict[code]);
      const enLeaves = flatten(dict.en);

      assert.deepEqual(sortedKeys(resolvedLeaves), sortedKeys(enLeaves), `${name}.${code} resolves every key`);
      assertUsableResolvedLeaves(resolvedLeaves, `${name}.${code}`);

      for (const [key, activeValue] of activeLeaves) {
        assert.deepEqual(resolvedLeaves.get(key), activeValue, `${name}.${code}.${key} keeps the active-locale value`);
      }
    }
  }

  const urduTeachers = landingPart1.pickLocale(landingPart2.TEACHERS_COPY, 'ur', true);
  assert.equal(urduTeachers.eyebrow, landingPart2.TEACHERS_COPY.ur.eyebrow);
  assert.notEqual(urduTeachers.eyebrow, landingPart2.TEACHERS_COPY.ar.eyebrow);
  assert.notEqual(urduTeachers.eyebrow, landingPart2.TEACHERS_COPY.en.eyebrow);

  const kurdishFaq = landingPart1.pickLocale(landingPart2.FAQ_COPY, 'ku', true);
  assert.equal(kurdishFaq.eyebrow, landingPart2.FAQ_COPY.ku.eyebrow);
  assert.notEqual(kurdishFaq.eyebrow, landingPart2.FAQ_COPY.ar.eyebrow);

  const englishCta = landingPart1.pickLocale(landingPart2.CTA_COPY, 'en', false);
  assert.equal(englishCta.badge, landingPart2.CTA_COPY.en.badge);
  const arabicCta = landingPart1.pickLocale(landingPart2.CTA_COPY, 'ar', true);
  assert.equal(arabicCta.badge, landingPart2.CTA_COPY.ar.badge);
  assert.notEqual(arabicCta.badge, englishCta.badge);
});

test('messenger labels expose nine native dictionaries with parity and preserved tokens', () => {
  assert.deepEqual([...MESSENGER_LOCALES].sort(), [...LOCALES].sort());
  assert.deepEqual(Object.keys(MESSENGER_COPY).sort(), [...LOCALES].sort());

  const enLeaves = flatten(MESSENGER_COPY.en);
  const arLeaves = flatten(MESSENGER_COPY.ar);
  assert.ok(enLeaves.size >= 100, `messenger dictionary is substantial (${enLeaves.size} leaves)`);
  assert.deepEqual(sortedKeys(arLeaves), sortedKeys(enLeaves), 'Arabic and English keep the same key set');

  const locales = Object.fromEntries(LOCALES.map((code) => [code, flatten(MESSENGER_COPY[code])]));

  for (const code of LOCALES) {
    const leaves = locales[code];
    assert.deepEqual(sortedKeys(leaves), sortedKeys(enLeaves), `${code} has the same messenger key set as English`);

    for (const [key, expected] of enLeaves) {
      const actual = leaves.get(key);
      assert.equal(typeof actual, 'string', `${code}.${key} is a string`);
      assert.ok(actual.trim().length > 0, `${code}.${key} is not blank`);
      assert.deepEqual(
        placeholders(actual),
        placeholders(expected),
        `${code}.${key} keeps English placeholder tokens`,
      );
      assert.deepEqual(
        emojiTokens(actual),
        emojiTokens(expected),
        `${code}.${key} keeps the English emoji markers`,
      );
      if (expected.includes('Ctrl+V')) {
        assert.ok(actual.includes('Ctrl+V'), `${code}.${key} keeps the Ctrl+V shortcut`);
      }
      if (/[→←]/.test(expected)) {
        assert.match(actual, /[→←]/, `${code}.${key} keeps a navigation arrow`);
      }
      if (expected.includes('PDF') && !PDF_TOKEN_EXCEPTIONS.has(`${code}.${key}`)) {
        assert.ok(actual.includes('PDF'), `${code}.${key} keeps the PDF token`);
      }
    }
  }

  // Distinct locale coverage: no locale is an Arabic or English alias.
  const identicalLeaves = (left, right) => [...left].filter(([key, value]) => right.get(key) === value).length;
  for (const code of LOCALES) {
    if (code !== 'en') {
      assert.ok(identicalLeaves(locales[code], enLeaves) <= 5, `${code} is not an English copy`);
    }
    if (code !== 'ar') {
      assert.equal(identicalLeaves(locales[code], arLeaves), 0, `${code} shares no full messenger leaf with Arabic`);
    }
  }
  for (let i = 0; i < LOCALES.length; i += 1) {
    for (let j = i + 1; j < LOCALES.length; j += 1) {
      const left = LOCALES[i];
      const right = LOCALES[j];
      assert.ok(
        identicalLeaves(locales[left], locales[right]) < enLeaves.size / 2,
        `${left} and ${right} are distinct messenger dictionaries`,
      );
    }
  }
  const genuineNewLocales = ['fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'];
  for (const code of genuineNewLocales) {
    const differsFromEn = enLeaves.size - identicalLeaves(locales[code], enLeaves);
    const differsFromAr = arLeaves.size - identicalLeaves(locales[code], arLeaves);
    assert.ok(differsFromEn >= enLeaves.size - 5, `${code} has its own labels instead of English fallbacks`);
    assert.ok(differsFromAr >= arLeaves.size, `${code} has its own labels instead of Arabic fallbacks`);
  }
});

test('messenger resolves the active locale and falls back active → English → Arabic', () => {
  assert.equal(getMessengerLabels().hubTitle, MESSENGER_COPY.ar.hubTitle, 'default locale stays Arabic');
  assert.equal(getMessengerLabels(undefined).hubTitle, MESSENGER_COPY.ar.hubTitle);

  for (const code of LOCALES) {
    const resolved = getMessengerLabels(code);
    assert.equal(resolved.hubTitle, MESSENGER_COPY[code].hubTitle, `${code} keeps its own hub title`);
    assert.equal(resolved.folders.starred, MESSENGER_COPY[code].folders.starred);
    assert.equal(resolved.quickTeacher.length, MESSENGER_COPY.en.quickTeacher.length);
    assert.deepEqual(Object.keys(resolved).sort(), Object.keys(MESSENGER_COPY.en).sort());
    assert.ok(isPlainObject(resolved.actions) && Object.keys(resolved.actions).length === 13);
    assert.ok(isPlainObject(resolved.policyLabels) && Object.keys(resolved.policyLabels).length === 3);
    assert.ok(isPlainObject(resolved.sharedTabs) && Object.keys(resolved.sharedTabs).length === 4);
  }

  const newTitles = new Set();
  for (const code of ['fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']) {
    const resolved = getMessengerLabels(code);
    assert.notEqual(resolved.hubTitle, MESSENGER_COPY.ar.hubTitle, `${code} does not resolve to Arabic`);
    assert.notEqual(resolved.hubTitle, MESSENGER_COPY.en.hubTitle, `${code} does not resolve to English`);
    newTitles.add(resolved.hubTitle);
  }
  assert.equal(newTitles.size, 7, 'each newly supported locale has a distinct native hub title');

  assert.equal(getMessengerLabels('ur').hubTitle, MESSENGER_COPY.ur.hubTitle);
  assert.equal(getMessengerLabels('ku').hubTitle, MESSENGER_COPY.ku.hubTitle);
  assert.equal(getMessengerLabels('fr-CA').hubTitle, MESSENGER_COPY.fr.hubTitle);
  assert.equal(getMessengerLabels('FR').hubTitle, MESSENGER_COPY.fr.hubTitle);
  assert.equal(getMessengerLabels('ku-IR').hubTitle, MESSENGER_COPY.ku.hubTitle);
  assert.equal(getMessengerLabels('ckb-IQ').hubTitle, MESSENGER_COPY.ku.hubTitle);
  assert.equal(getMessengerLabels('pt-BR').hubTitle, MESSENGER_COPY.en.hubTitle, 'unknown locale resolves from English');
  assert.equal(getMessengerLabels('').hubTitle, MESSENGER_COPY.en.hubTitle);

  // Gap-filling order on the real dictionaries: blank/null active → English,
  // blank/null English → Arabic, and a leaf missing everywhere stays undefined.
  const backupFr = {
    send: MESSENGER_COPY.fr.send,
    cancel: MESSENGER_COPY.fr.cancel,
    today: MESSENGER_COPY.fr.today,
    copyAction: MESSENGER_COPY.fr.actions.copy,
  };
  const backupEn = {
    send: MESSENGER_COPY.en.send,
    cancel: MESSENGER_COPY.en.cancel,
    today: MESSENGER_COPY.en.today,
    copyAction: MESSENGER_COPY.en.actions.copy,
  };
  const backupAr = {
    send: MESSENGER_COPY.ar.send,
    cancel: MESSENGER_COPY.ar.cancel,
    today: MESSENGER_COPY.ar.today,
    copyAction: MESSENGER_COPY.ar.actions.copy,
  };

  try {
    MESSENGER_COPY.fr.send = '   ';
    assert.equal(getMessengerLabels('fr').send, backupEn.send, 'blank French string falls back to English');

    MESSENGER_COPY.en.send = '';
    assert.equal(getMessengerLabels('fr').send, backupAr.send, 'empty English fallback reaches Arabic');

    MESSENGER_COPY.fr.cancel = null;
    MESSENGER_COPY.en.cancel = null;
    assert.equal(getMessengerLabels('fr').cancel, backupAr.cancel, 'null values are skipped at every level');

    MESSENGER_COPY.fr.actions.copy = '';
    MESSENGER_COPY.en.actions.copy = undefined;
    assert.equal(getMessengerLabels('fr').actions.copy, backupAr.copyAction, 'nested gaps reach Arabic');

    MESSENGER_COPY.fr.today = '  ';
    MESSENGER_COPY.en.today = null;
    delete MESSENGER_COPY.ar.today;
    const resolved = getMessengerLabels('fr');
    assert.equal(resolved.today, undefined, 'missing everywhere stays undefined instead of leaking blanks');
    assert.equal(Object.hasOwn(resolved, 'today'), false);
  } finally {
    Object.assign(MESSENGER_COPY.fr, {
      send: backupFr.send,
      cancel: backupFr.cancel,
      today: backupFr.today,
    });
    MESSENGER_COPY.fr.actions.copy = backupFr.copyAction;
    Object.assign(MESSENGER_COPY.en, {
      send: backupEn.send,
      cancel: backupEn.cancel,
      today: backupEn.today,
    });
    MESSENGER_COPY.en.actions.copy = backupEn.copyAction;
    Object.assign(MESSENGER_COPY.ar, {
      send: backupAr.send,
      cancel: backupAr.cancel,
      today: backupAr.today,
    });
    MESSENGER_COPY.ar.actions.copy = backupAr.copyAction;
  }
});
