import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ar from '../../i18n/ar.js';
import en from '../../i18n/en.js';
import fr from '../../i18n/fr.js';
import de from '../../i18n/de.js';
import tr from '../../i18n/tr.js';
import ur from '../../i18n/ur.js';
import id from '../../i18n/id.js';
import ms from '../../i18n/ms.js';
import ku from '../../i18n/ku.js';

const dictionaries = { ar, en, fr, de, tr, ur, id, ms, ku };
const EXPECTED_KEYS = [
  'childFallbackName',
  'switcherAriaLabel',
  'header',
  'groupAriaLabel',
  'interactAs',
  'interactAsReciting',
  'recitingNow',
];

test('shared family device bar keys exist identically in all nine locales', () => {
  for (const [code, dictionary] of Object.entries(dictionaries)) {
    const keys = Object.keys(dictionary?.live?.sharedDevice || {}).sort();
    assert.deepEqual(keys, [...EXPECTED_KEYS].sort(), `${code} sharedDevice keys`);
    for (const key of EXPECTED_KEYS) {
      const value = dictionary.live.sharedDevice[key];
      assert.equal(typeof value, 'string', `${code}.${key} is a string`);
      assert.ok(value.trim().length > 0, `${code}.${key} is not empty`);
      assert.notEqual(value, en.live.workflow?.[`sharedDevice.${key}`], 'not nested under workflow');
    }
  }
});

test('localized interaction labels preserve the child-name placeholder', () => {
  for (const [code, dictionary] of Object.entries(dictionaries)) {
    assert.match(dictionary.live.sharedDevice.interactAs, /\{name\}/, `${code} interactAs placeholder`);
    assert.match(dictionary.live.sharedDevice.interactAsReciting, /\{name\}/, `${code} interactAsReciting placeholder`);
  }
});

test('FamilySharedDeviceBar resolves every user-facing string through i18n', async () => {
  const source = await readFile(new URL('./FamilySharedDeviceBar.jsx', import.meta.url), 'utf8');
  assert.match(source, /useI18n\(\)/);
  assert.doesNotMatch(source, /isRTL/);
  for (const key of EXPECTED_KEYS) {
    assert.match(source, new RegExp(`sd\\.${key}`), `component reads live.sharedDevice.${key}`);
  }
  assert.match(source, /aria-pressed=\{isSelected\}/);
  assert.match(source, /role="region"/);
  assert.match(source, /role="group"/);
});
