const JOURNEY_STORAGE_KEY = 'wn_trial_journey_v1';
const JOURNEY_TTL_MS = 6 * 60 * 60 * 1000;

const ALLOWED_KEYS = [
  'audience',
  'program',
  'plan',
  'sessions',
  'learners',
  'section',
  'country',
  'teacherPreference',
  'teacherName',
  'referralSlug',
  'slot',
  'mode',
];

function cleanRecord(input = {}) {
  const out = {};
  for (const key of ALLOWED_KEYS) {
    const val = input[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      out[key] = String(val).trim();
    }
  }
  return out;
}

export function readTrialJourney() {
  try {
    const raw = window.sessionStorage.getItem(JOURNEY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    if (Date.now() - Number(parsed._ts || 0) > JOURNEY_TTL_MS) {
      window.sessionStorage.removeItem(JOURNEY_STORAGE_KEY);
      return {};
    }
    return cleanRecord(parsed);
  } catch {
    return {};
  }
}

export function mergeTrialJourney(patch = {}) {
  try {
    const current = readTrialJourney();
    const next = { ...current };
    for (const key of ALLOWED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        const val = patch[key];
        if (val === '' || val === null || val === undefined) {
          delete next[key];
        } else {
          next[key] = String(val).trim();
        }
      }
    }
    window.sessionStorage.setItem(JOURNEY_STORAGE_KEY, JSON.stringify({ ...next, _ts: Date.now() }));
    return next;
  } catch {
    return cleanRecord(patch);
  }
}

export function clearTrialJourney() {
  try {
    window.sessionStorage.removeItem(JOURNEY_STORAGE_KEY);
  } catch { /* ignore */ }
}

/**
 * Merge persisted journey state with explicit URL search params (URL always wins).
 */
export function buildTrialUrlWithJourney(overrides = {}, basePath = '/free-trial') {
  const merged = { ...readTrialJourney() };
  for (const key of ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      const val = overrides[key];
      if (val === '' || val === null || val === undefined) {
        delete merged[key];
      } else {
        merged[key] = String(val).trim();
      }
    }
  }
  const params = new URLSearchParams();
  for (const key of ALLOWED_KEYS) {
    if (merged[key]) params.set(key, merged[key]);
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}
