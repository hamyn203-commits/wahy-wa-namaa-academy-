import api from './api';

const CACHE_TTL_MS = 60 * 1000;
const bundleCache = new Map();
const inflightRequests = new Map();

export function getCachedTeacherBundle(teacherKey) {
  const key = String(teacherKey || '').trim();
  if (!key) return null;
  const entry = bundleCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    bundleCache.delete(key);
    return null;
  }
  return entry.data;
}

export function invalidateTeacherBundle(teacherKey) {
  const key = String(teacherKey || '').trim();
  if (key) bundleCache.delete(key);
}

export async function fetchTeacherBundle(teacherKey, { force = false } = {}) {
  const key = String(teacherKey || '').trim();
  const emptyBundle = {
    teacher: null,
    reviews: [],
    availability: { configured: false, teacherTimezone: '', bookingPolicy: null, slots: [] },
    portfolio: { items: [], total: 0, page: 1, totalPages: 1, countsByType: { all: 0 } },
  };
  if (!key) return emptyBundle;

  if (!force) {
    const cached = getCachedTeacherBundle(key);
    if (cached) return cached;
  }

  if (inflightRequests.has(key)) {
    return inflightRequests.get(key);
  }

  const encodedKey = encodeURIComponent(key);
  const promise = (async () => {
    const teacherPayload = await api.get(`/api/teachers/${encodedKey}`)
      .then((res) => (res?._id ? res : null))
      .catch(() => null);

    if (!teacherPayload?._id) {
      return emptyBundle;
    }

    const canonicalId = encodeURIComponent(String(teacherPayload._id));
    const [reviewsRes, availabilityRes, portfolioRes] = await Promise.allSettled([
      api.get(`/api/reviews/teacher/${canonicalId}`),
      api.get(`/api/sessions/available-slots/${canonicalId}?days=14&duration=30`),
      api.get(`/api/teacher-portfolio/public/${canonicalId}?page=1&limit=12`),
    ]);

    const reviewsPayload = reviewsRes.status === 'fulfilled' && Array.isArray(reviewsRes.value?.reviews)
      ? reviewsRes.value.reviews
      : [];

    const availPayload = availabilityRes.status === 'fulfilled' && availabilityRes.value
      ? {
          configured: Boolean(availabilityRes.value.configured),
          teacherTimezone: availabilityRes.value.teacherTimezone || teacherPayload?.availabilityTimezone || '',
          bookingPolicy: availabilityRes.value.bookingPolicy || teacherPayload?.availabilityRules || null,
          slots: Array.isArray(availabilityRes.value.slots) ? availabilityRes.value.slots : [],
        }
      : { configured: false, teacherTimezone: '', bookingPolicy: teacherPayload?.availabilityRules || null, slots: [] };

    const portfolioPayload = portfolioRes.status === 'fulfilled' && portfolioRes.value
      ? {
          items: Array.isArray(portfolioRes.value.items) ? portfolioRes.value.items : [],
          total: Number(portfolioRes.value.total || 0),
          page: Number(portfolioRes.value.page || 1),
          totalPages: Number(portfolioRes.value.totalPages || 1),
          countsByType: portfolioRes.value.countsByType || { all: 0 },
        }
      : { items: [], total: 0, page: 1, totalPages: 1, countsByType: { all: 0 } };

    const bundle = {
      teacher: teacherPayload,
      reviews: reviewsPayload,
      availability: availPayload,
      portfolio: portfolioPayload,
    };

    const now = Date.now();
    bundleCache.set(key, { data: bundle, fetchedAt: now });
    bundleCache.set(String(teacherPayload._id), { data: bundle, fetchedAt: now });
    if (teacherPayload.slug) {
      bundleCache.set(String(teacherPayload.slug), { data: bundle, fetchedAt: now });
    }
    return bundle;
  })().finally(() => {
    inflightRequests.delete(key);
  });

  inflightRequests.set(key, promise);
  return promise;
}

export function prefetchTeacherBundle(teacherKey) {
  const key = String(teacherKey || '').trim();
  if (!key) return;
  fetchTeacherBundle(key).catch(() => {});
}
