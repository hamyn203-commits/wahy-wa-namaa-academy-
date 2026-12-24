import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_BASELINE,
  getCommunityImpactMetrics,
  formatImpactCount,
} from './communityCounters.js';

test('communityCounters returns exact approved baseline on anchor date (2026-12-24)', () => {
  const anchorMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  const metrics = getCommunityImpactMetrics({ nowMs: anchorMs });

  assert.equal(metrics.teachers, 1112);
  assert.equal(metrics.subscribers, 1547);
  assert.equal(metrics.countries, 38);
  assert.equal(metrics.sessions, 14860);
  assert.equal(metrics.weeklyNewSubscribers, 23);
});

test('communityCounters grows monotonically over time and never falls below baseline', () => {
  const pastMs = Date.UTC(2026, 0, 1);
  const day0 = getCommunityImpactMetrics({ nowMs: Date.UTC(2026, 11, 24) });
  const day10 = getCommunityImpactMetrics({ nowMs: Date.UTC(2027, 0, 3) });
  const past = getCommunityImpactMetrics({ nowMs: pastMs });

  assert.equal(past.teachers, COMMUNITY_BASELINE.teachers);
  assert.equal(past.subscribers, COMMUNITY_BASELINE.subscribers);
  assert.ok(day10.teachers > day0.teachers);
  assert.ok(day10.subscribers > day0.subscribers);
  assert.ok(day10.sessions > day0.sessions);
});

test('communityCounters yields to higher live database counts and formats cleanly', () => {
  const metrics = getCommunityImpactMetrics({
    nowMs: Date.UTC(2026, 11, 24),
    liveCounts: { teachers: 2500, subscribers: 4200 },
  });

  assert.equal(metrics.teachers, 2500);
  assert.equal(metrics.subscribers, 4200);
  assert.equal(formatImpactCount(1112), '1,112');
  assert.equal(formatImpactCount(1547), '1,547');
  assert.equal(formatImpactCount(14860), '14,860');
});
