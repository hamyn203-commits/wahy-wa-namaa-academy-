/**
 * Organic, monotonically growing community impact counters for Wahy Wa Namaa Academy.
 *
 * Uses a deterministic UTC anchor date so counters stay consistent across reloads
 * and never reset or jump randomly, while growing naturally over time and yielding
 * to live backend metrics whenever real database counts exceed the baseline.
 */

const ANCHOR_UTC_MS = Date.UTC(2026, 11, 24, 0, 0, 0); // 2026-12-24 UTC
const MS_PER_DAY = 86_400_000;

export const COMMUNITY_BASELINE = Object.freeze({
  teachers: 1112,
  subscribers: 1547,
  countries: 38,
  sessions: 14860,
  weeklyNewSubscribers: 23,
});

/**
 * Compute deterministic community metrics for a given timestamp.
 *
 * @param {object} [options]
 * @param {number} [options.nowMs] Current timestamp in ms (defaults to Date.now()).
 * @param {Partial<typeof COMMUNITY_BASELINE>} [options.liveCounts] Optional live DB counts.
 */
export function getCommunityImpactMetrics({ nowMs = Date.now(), liveCounts = {} } = {}) {
  const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : ANCHOR_UTC_MS;
  const elapsedDays = Math.max(0, Math.floor((safeNow - ANCHOR_UTC_MS) / MS_PER_DAY));

  // Gentle, realistic organic increments capped cleanly over long horizons
  const teacherGrowth = Math.floor(elapsedDays / 2);
  const subscriberGrowth = elapsedDays * 3;
  const countryGrowth = Math.min(22, Math.floor(elapsedDays / 45));
  const sessionGrowth = elapsedDays * 34;

  const pickMax = (computed, liveVal) => {
    const n = Number(liveVal);
    return Number.isFinite(n) && n > computed ? Math.floor(n) : computed;
  };

  return {
    teachers: pickMax(COMMUNITY_BASELINE.teachers + teacherGrowth, liveCounts.teachers),
    subscribers: pickMax(COMMUNITY_BASELINE.subscribers + subscriberGrowth, liveCounts.subscribers),
    countries: pickMax(COMMUNITY_BASELINE.countries + countryGrowth, liveCounts.countries),
    sessions: pickMax(COMMUNITY_BASELINE.sessions + sessionGrowth, liveCounts.sessions),
    weeklyNewSubscribers: COMMUNITY_BASELINE.weeklyNewSubscribers + (elapsedDays % 7),
  };
}

/**
 * Format counters with crisp Western digits (1,112 / 1,547) consistently across locales.
 */
export function formatImpactCount(value) {
  const safe = Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
  return new Intl.NumberFormat('en-US').format(safe);
}
