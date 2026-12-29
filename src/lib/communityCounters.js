/**
 * Homepage community counters use approved live database counts only.
 * Marketing baselines are not added on top of real academy numbers.
 */

function safeNonNegInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function getCommunityImpactMetrics({ liveCounts = {} } = {}) {
  const counts = liveCounts && typeof liveCounts === 'object' ? liveCounts : {};

  return {
    teachers: safeNonNegInt(counts.teachers),
    subscribers: safeNonNegInt(counts.subscribers),
    countries: safeNonNegInt(counts.countries),
    sessions: safeNonNegInt(counts.sessions),
    weeklyNewSubscribers: safeNonNegInt(counts.weeklyNewSubscribers),
  };
}

export function shouldShowLiveCommunityCounts(metrics = {}) {
  return safeNonNegInt(metrics.teachers) > 0 || safeNonNegInt(metrics.subscribers) > 0;
}

export function formatImpactCount(value) {
  const safe = Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
  return new Intl.NumberFormat('en-US').format(safe);
}
