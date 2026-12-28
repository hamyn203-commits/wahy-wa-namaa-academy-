import { useEffect, useState } from 'react';
import api from '../lib/api';
import { getCommunityImpactMetrics } from '../lib/communityCounters';

const CACHE_TTL_MS = 30_000;

let cachedLiveCounts = null;
let cachedAtMs = 0;
let inFlightPromise = null;

function fetchSharedCommunityCounts() {
  const now = Date.now();
  if (cachedLiveCounts && now - cachedAtMs < CACHE_TTL_MS) {
    return Promise.resolve(cachedLiveCounts);
  }
  if (inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = api
    .get('/api/system/community-stats')
    .then((res) => {
      const counts = res?.liveCounts && typeof res.liveCounts === 'object' ? res.liveCounts : null;
      if (counts) {
        cachedLiveCounts = counts;
        cachedAtMs = Date.now();
      }
      return counts;
    })
    .catch(() => cachedLiveCounts)
    .finally(() => {
      inFlightPromise = null;
    });

  return inFlightPromise;
}

/**
 * Shared hook returning approved live database community impact metrics.
 * Deduplicates the public GET /api/system/community-stats call across HeroSection
 * and GlobalImpactSection so the landing page makes a single lightweight request.
 */
export function useCommunityImpact() {
  const [liveCounts, setLiveCounts] = useState(() => cachedLiveCounts || {});

  useEffect(() => {
    let cancelled = false;
    fetchSharedCommunityCounts().then((counts) => {
      if (!cancelled && counts) {
        setLiveCounts(counts);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return getCommunityImpactMetrics({ liveCounts });
}

export default useCommunityImpact;
