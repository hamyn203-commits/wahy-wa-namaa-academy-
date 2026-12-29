import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCommunityImpactMetrics,
  formatImpactCount,
  shouldShowLiveCommunityCounts,
} from './communityCounters.js';

test('communityCounters uses approved live database counts only', () => {
  const metrics = getCommunityImpactMetrics({
    liveCounts: { teachers: 18, subscribers: 42, sessions: 90, weeklyNewSubscribers: 3, countries: 6 },
  });

  assert.equal(metrics.teachers, 18);
  assert.equal(metrics.subscribers, 42);
  assert.equal(metrics.sessions, 90);
  assert.equal(metrics.weeklyNewSubscribers, 3);
  assert.equal(metrics.countries, 6);
});

test('communityCounters does not invent baseline marketing numbers when live counts are missing', () => {
  const metrics = getCommunityImpactMetrics();
  assert.equal(metrics.teachers, 0);
  assert.equal(metrics.subscribers, 0);
  assert.equal(metrics.sessions, 0);
  assert.equal(shouldShowLiveCommunityCounts(metrics), false);
});

test('communityCounters ignores invalid live counts and formats Western digits', () => {
  const metrics = getCommunityImpactMetrics({
    liveCounts: { teachers: -4, subscribers: 'nope', sessions: 2.8 },
  });
  assert.equal(metrics.teachers, 0);
  assert.equal(metrics.subscribers, 0);
  assert.equal(metrics.sessions, 2);
  assert.equal(formatImpactCount(1112), '1,112');
});
