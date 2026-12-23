/**
 * Pure dictionary fallback helpers for the 9-locale i18n surface.
 *
 * Resolution order is always: active locale → English → Arabic.
 * Undefined, null, and blank-string values in a higher-priority dictionary never
 * hide a usable translation from a lower-priority one.
 *
 * Kept free of React/JSX so the exact runtime merge used by `I18nProvider` can
 * be unit-tested in Node (`scripts/i18n-parity.test.mjs`).
 */

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isUsableValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  return true;
}

/**
 * Recursively overlay `primary` on top of `secondary`.
 * - Nested plain objects are merged key by key.
 * - Arrays and other non-plain values in `primary` replace the fallback value.
 * - Missing, null, undefined, or blank-string `primary` values keep `secondary`.
 * Inputs are never mutated.
 */
export function mergeTwoDicts(primary, secondary) {
  if (!isPlainObject(secondary)) {
    return isUsableValue(primary) ? primary : secondary;
  }
  const result = { ...secondary };
  if (!isPlainObject(primary)) {
    return result;
  }
  for (const [key, value] of Object.entries(primary)) {
    const fallbackValue = Object.prototype.hasOwnProperty.call(secondary, key)
      ? secondary[key]
      : undefined;
    if (isPlainObject(value)) {
      result[key] = mergeTwoDicts(value, fallbackValue);
    } else if (isUsableValue(value)) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Return a copy of a resolved dictionary without blank/null/undefined leaves,
 * so even a malformed fallback cannot surface an empty string to the UI.
 */
function stripUnusableLeaves(value) {
  if (isPlainObject(value)) {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      const cleaned = stripUnusableLeaves(child);
      if (cleaned !== undefined) result[key] = cleaned;
    }
    return result;
  }
  return isUsableValue(value) ? value : undefined;
}

/**
 * Resolve a dictionary with the canonical `active → en → ar` fallback chain.
 * Works for every locale (RTL and LTR) and for arbitrarily nested keys.
 */
export function deepFallback(activeDict, fallbackEn, fallbackAr) {
  return stripUnusableLeaves(mergeTwoDicts(activeDict, mergeTwoDicts(fallbackEn, fallbackAr)));
}
