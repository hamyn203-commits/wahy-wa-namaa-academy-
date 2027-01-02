import { apiUrl } from '../config';
import { getAccessToken } from './authSession';

const VISITOR_KEY = 'wn_analytics_visitor_id';
const SESSION_KEY = 'wn_analytics_session_id';
const ATTR_KEY = 'wn_analytics_attribution';
const ATTR_FIRST_KEY = 'wn_analytics_attribution_first';
const TEACHER_FUNNEL_KEY = 'wn_teacher_funnel_session_id';
const WA_REF_KEY = 'wn_analytics_wa_ref';
const SELF_EXCLUDE_KEY = 'wn_analytics_exclude_self';

const ATTR_TTL_MS = 30 * 24 * 60 * 60 * 1000; // last-touch attribution lives 30 days
const CLICK_ID_PARAMS = ['gclid', 'fbclid', 'ttclid', 'msclkid'];

let lastTrackedPath = '';
let lastTrackedAt = 0;
let pageEnteredAt = 0;
let lastDwellReportedAt = 0;
let maxScrollForPath = 0;
let reportedScrollMilestones = new Set();

const INTERNAL_EXCLUDED_PATH_RE = /^\/(?:(?:ar|en|fr|de|tr|ur|id|ms|ku)\/)?(admin|live|meeting)(\/|$)/i;

/**
 * Admin/Staff self-exclusion toggle: when enabled in this browser, no
 * marketing/visitor beacons are sent even when reviewing public landing pages.
 */
export function isSelfTrackingExcluded() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage?.getItem(SELF_EXCLUDE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSelfTrackingExcluded(excluded) {
  if (typeof window === 'undefined') return false;
  try {
    if (excluded) window.localStorage?.setItem(SELF_EXCLUDE_KEY, '1');
    else window.localStorage?.removeItem(SELF_EXCLUDE_KEY);
    return Boolean(excluded);
  } catch {
    return false;
  }
}

function buildAnalyticsHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  try {
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch { /* ignore */ }
  if (isSelfTrackingExcluded()) {
    headers['X-Analytics-Exclude-Staff'] = '1';
  }
  return headers;
}

function consumeDwellDelta(now = Date.now()) {
  if (!lastDwellReportedAt) return 0;
  const delta = Math.max(0, Math.min(1800000, now - lastDwellReportedAt));
  lastDwellReportedAt = now;
  return delta;
}

export function pauseDwellClock() {
  lastDwellReportedAt = 0;
}

export function resumeDwellClock() {
  if (!lastDwellReportedAt) lastDwellReportedAt = Date.now();
}

/* -------------------------------------------------------------- event queue */

const MAX_BATCH = 20;
let queue = [];
let droppedCount = 0;
let flushTimer = null;
let flushing = false;

function generateId(prefix = 'wn') {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  } catch { /* fallback below */ }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function safeStorageGet(storage, key) {
  try {
    return storage?.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeStorageSet(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch { /* private mode / disabled storage */ }
}

export function getOrCreateVisitorId() {
  if (typeof window === 'undefined') return 'server';
  let id = safeStorageGet(window.localStorage, VISITOR_KEY);
  if (!id) {
    id = generateId('v');
    safeStorageSet(window.localStorage, VISITOR_KEY, id);
  }
  return id;
}

export function getOrCreateSessionId() {
  if (typeof window === 'undefined') return 'server';
  let id = safeStorageGet(window.sessionStorage, SESSION_KEY);
  if (!id) {
    id = generateId('s');
    safeStorageSet(window.sessionStorage, SESSION_KEY, id);
  }
  return id;
}

/** Identity payload for public lead forms — lets the backend link at confidence 1.0. */
export function getVisitorIdentity() {
  if (typeof window === 'undefined') return { visitorId: '', sessionId: '' };
  return { visitorId: getOrCreateVisitorId(), sessionId: getOrCreateSessionId() };
}

export function getOrCreateTeacherFunnelSessionId() {
  if (typeof window === 'undefined') return 'server';
  let id = safeStorageGet(window.sessionStorage, TEACHER_FUNNEL_KEY);
  if (!id) {
    id = generateId('tf');
    safeStorageSet(window.sessionStorage, TEACHER_FUNNEL_KEY, id);
  }
  return id;
}

export function resetTeacherFunnelSessionId() {
  if (typeof window === 'undefined') return '';
  const id = generateId('tf');
  safeStorageSet(window.sessionStorage, TEACHER_FUNNEL_KEY, id);
  return id;
}

/**
 * Mobile-app-ready platform detection:
 * - Capacitor / React Native / WebView bridges set Capacitor.getPlatform() or window.__WN_APP_PLATFORM__
 * - Installed PWA detected via display-mode: standalone
 * - Standard browser falls back to 'web'
 */
export function detectAppPlatform() {
  if (typeof window === 'undefined') return 'web';
  const explicit = String(
    window.__WN_APP_PLATFORM__
    || window.Capacitor?.getPlatform?.()
    || ''
  ).toLowerCase();
  if (explicit === 'android' || explicit === 'ios') return explicit;

  try {
    if (
      window.matchMedia?.('(display-mode: standalone)').matches
      || window.navigator?.standalone === true
    ) {
      return 'pwa';
    }
  } catch { /* ignore */ }
  return 'web';
}

export function detectAppVersion() {
  if (typeof window === 'undefined') return '';
  return String(window.__WN_APP_VERSION__ || '').trim().slice(0, 32);
}

export function detectDeviceType() {
  if (typeof window === 'undefined') return 'unknown';
  const platform = detectAppPlatform();
  if (platform === 'android' || platform === 'ios') return 'mobile';
  const ua = String(window.navigator?.userAgent || '').toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) return 'mobile';
  if (window.innerWidth && window.innerWidth <= 767) return 'mobile';
  if (window.innerWidth && window.innerWidth <= 1024) return 'tablet';
  return 'desktop';
}

/* ------------------------------------------------------------- attribution */

function readCachedAttribution(storage, key) {
  try {
    const parsed = JSON.parse(safeStorageGet(storage, key) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.at || Date.now() - Number(parsed.at) > ATTR_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Attribution resolution.
 * - A landing URL with any tracking parameter wins and is persisted (30 days).
 * - Click ids are kept client-side only and hashed again on the server.
 * - First-touch is stored separately from last-touch so we can show both.
 */
export function resolveAttribution(search = '') {
  const empty = {
    source: 'direct', medium: '', campaign: '', content: '', term: '',
    referrer: '', clickIdType: '', clickIdValue: '',
  };
  if (typeof window === 'undefined') return empty;

  const params = new URLSearchParams(search || window.location.search || '');
  const referrer = String(document.referrer || '').slice(0, 300);

  const paramSource = (
    params.get('src')
    || params.get('utm_source')
    || params.get('ref')
    || ''
  ).trim().toLowerCase().slice(0, 80);
  const paramMedium = (params.get('utm_medium') || '').trim().toLowerCase().slice(0, 60);
  const paramCampaign = (params.get('utm_campaign') || '').trim().slice(0, 80);
  const paramContent = (params.get('utm_content') || '').trim().slice(0, 80);
  const paramTerm = (params.get('utm_term') || '').trim().slice(0, 80);

  let clickIdType = '';
  let clickIdValue = '';
  for (const type of CLICK_ID_PARAMS) {
    const value = params.get(type);
    if (value) {
      clickIdType = type;
      clickIdValue = String(value).trim().slice(0, 512);
      break;
    }
  }

  const hasTrackingParams = Boolean(paramSource || paramMedium || paramCampaign || clickIdType);

  if (hasTrackingParams) {
    const next = {
      source: paramSource || (clickIdType === 'fbclid' ? 'facebook' : clickIdType === 'gclid' ? 'google' : ''),
      medium: paramMedium,
      campaign: paramCampaign,
      content: paramContent,
      term: paramTerm,
      referrer,
      clickIdType,
      clickIdValue,
      at: Date.now(),
    };
    safeStorageSet(window.localStorage, ATTR_KEY, JSON.stringify(next));
    if (!readCachedAttribution(window.localStorage, ATTR_FIRST_KEY)) {
      safeStorageSet(window.localStorage, ATTR_FIRST_KEY, JSON.stringify(next));
    }
    return next;
  }

  const cached = readCachedAttribution(window.localStorage, ATTR_KEY);
  if (cached) return { ...cached, referrer: cached.referrer || referrer };
  return { ...empty, referrer };
}

export function getStoredAttribution() {
  if (typeof window === 'undefined') return null;
  return readCachedAttribution(window.localStorage, ATTR_KEY);
}

/* --------------------------------------------------- WhatsApp attribution ref */

const WA_REF_RE = /^WA-[A-Z0-9]{6,8}$/;

function readStoredWaRef() {
  if (typeof window === 'undefined') return '';
  const value = String(safeStorageGet(window.localStorage, WA_REF_KEY) || '').toUpperCase();
  return WA_REF_RE.test(value) ? value : '';
}

function storeWaRef(value) {
  const ref = String(value || '').trim().toUpperCase();
  if (!WA_REF_RE.test(ref)) return '';
  if (typeof window === 'undefined') return ref;
  safeStorageSet(window.localStorage, WA_REF_KEY, ref);
  return ref;
}

/**
 * The visitor's WhatsApp reference, as issued by `POST /api/analytics/visit`.
 * It is the code that joins an ad click to the message the coordinator receives.
 */
export function getKnownWaRef() {
  return readStoredWaRef();
}

let waRefPending = null;

/** Resolves with the visitor's reference (or '' if it never arrives in time). */
export function waitForWaRef(timeoutMs = 1500) {
  const stored = readStoredWaRef();
  if (stored) return Promise.resolve(stored);
  if (!waRefPending) return Promise.resolve('');
  return Promise.race([
    waRefPending,
    new Promise((resolve) => {
      window.setTimeout(() => resolve(readStoredWaRef() || ''), Math.max(200, timeoutMs));
    }),
  ]).catch(() => readStoredWaRef() || '');
}

/**
 * The official WhatsApp-CTA event. Sent with `keepalive` because the click
 * navigates away from the SPA immediately after this call.
 */
export function trackWhatsAppCta({ surface = '', target = '', waRef = '', pathname } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  const rawPath = String(pathname || window.location.pathname || '/');
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;

  const ref = storeWaRef(waRef) || readStoredWaRef();
  const payload = {
    type: 'intent',
    intent: 'whatsapp_cta_click',
    targetId: String(target || '').slice(0, 64),
    waRef: ref,
    waSurface: String(surface || '').slice(0, 24),
    path: rawPath,
  };

  try {
    fetch(apiUrl('/api/analytics/event'), {
      method: 'POST',
      headers: buildAnalyticsHeaders(),
      body: JSON.stringify({ ...basePayload(), events: [payload] }),
      keepalive: true,
    }).catch(() => { /* never interrupt the hand-off to WhatsApp */ });
  } catch { /* never interrupt the hand-off to WhatsApp */ }
}

/* ----------------------------------------------------------------- transport */

function attributionPayload() {
  const attr = getStoredAttribution() || resolveAttribution('');
  const payload = {
    source: attr?.source || 'direct',
    medium: attr?.medium || '',
    campaign: attr?.campaign || '',
    utmContent: attr?.content || '',
    utmTerm: attr?.term || '',
    referrer: attr?.referrer || '',
  };
  if (attr?.clickIdType && attr?.clickIdValue) {
    payload[attr.clickIdType] = attr.clickIdValue;
  }
  return payload;
}

function basePayload() {
  return {
    visitorId: getOrCreateVisitorId(),
    sessionId: getOrCreateSessionId(),
    platform: detectAppPlatform(),
    appVersion: detectAppVersion(),
    deviceType: detectDeviceType(),
    locale: (typeof window !== 'undefined' && window.localStorage?.getItem('locale')) || 'ar',
    ...attributionPayload(),
  };
}

function flushQueue({ keepalive = false } = {}) {
  if (typeof window === 'undefined' || queue.length === 0 || flushing) return;
  const batch = queue.slice(0, MAX_BATCH);
  queue = queue.slice(batch.length);
  flushing = true;

  try {
    fetch(apiUrl('/api/analytics/event'), {
      method: 'POST',
      headers: buildAnalyticsHeaders(),
      body: JSON.stringify({ ...basePayload(), events: batch, dropped: droppedCount }),
      keepalive,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // The server acknowledged the batch (including the dropped counter) — reset it.
        droppedCount = 0;
      })
      .catch(() => {
        // Put the events back so the next flush retries; count what we could not keep.
        droppedCount += batch.length;
        if (queue.length < MAX_BATCH * 5) queue = batch.concat(queue);
      })
      .finally(() => {
        flushing = false;
        if (queue.length > 0) scheduleFlush(1200);
      });
  } catch {
    droppedCount += batch.length;
    flushing = false;
  }
}

function scheduleFlush(delay = 2500) {
  if (typeof window === 'undefined' || flushTimer) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flushQueue();
  }, delay);
}

function enqueue(event) {
  if (typeof window === 'undefined') return;
  queue.push(event);
  if (queue.length >= MAX_BATCH) {
    if (flushTimer) { window.clearTimeout(flushTimer); flushTimer = null; }
    flushQueue();
  } else {
    scheduleFlush();
  }
}

/** Flush pending beacons when the tab is hidden or closing. */
export function flushAnalytics() {
  if (flushTimer) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushQueue({ keepalive: true });
}

/* -------------------------------------------------------------------- public */

export function trackPageVisit({ pathname, search = '', locale = 'ar', currency = '' } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  const rawPath = String(pathname || window.location.pathname || '/');
  // Internal tracking is intentionally allowed on lead forms; only operational
  // surfaces (admin console, live classroom, meeting room) are excluded across all locales.
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;

  const now = Date.now();
  if (rawPath === lastTrackedPath && now - lastTrackedAt < 2500) return;
  // Report only the uncounted delta since the last heartbeat/pageview so $inc never double-counts.
  const dwellMs = pageEnteredAt ? consumeDwellDelta(now) : 0;
  lastTrackedPath = rawPath;
  lastTrackedAt = now;
  pageEnteredAt = now;
  lastDwellReportedAt = now;
  maxScrollForPath = 0;
  reportedScrollMilestones = new Set();

  const attr = resolveAttribution(search);
  const visitRequest = fetch(apiUrl('/api/analytics/visit'), {
    method: 'POST',
    headers: buildAnalyticsHeaders(),
    body: JSON.stringify({
      ...basePayload(),
      path: rawPath,
      locale,
      currency: String(currency || '').toUpperCase().slice(0, 6),
      source: attr.source || 'direct',
      medium: attr.medium,
      campaign: attr.campaign,
      utmContent: attr.content,
      utmTerm: attr.term,
      ...(attr.clickIdType && attr.clickIdValue ? { [attr.clickIdType]: attr.clickIdValue } : {}),
      referrer: attr.referrer,
      eventType: 'pageview',
      dwellMs,
    }),
    keepalive: true,
  })
    // The visit beacon is also the moment the server hands us the visitor's
    // WhatsApp reference — keep it so a CTA click can put it in the message.
    .then((res) => (res && res.ok ? res.json() : null))
    .then((payload) => storeWaRef(payload?.waRef) || readStoredWaRef())
    .catch(() => readStoredWaRef());

  waRefPending = visitRequest;
  visitRequest.catch(() => { /* never interrupt UX */ });
}

/** Heartbeat for "live now" accuracy. Cheap, batched, never blocks the UI. */
export function trackHeartbeat({ pathname, force = false } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const rawPath = String(pathname || window.location.pathname || '/');
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;
  const dwellMs = consumeDwellDelta(Date.now());
  enqueue({ type: 'heartbeat', path: rawPath, dwellMs });
}

/** Milestone scroll depth tracking (25 / 50 / 75 / 100%) — fires at most once per milestone per page. */
export function trackScrollDepth({ pathname, depth = 0 } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  const rawPath = String(pathname || window.location.pathname || '/');
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;
  const pct = Math.max(0, Math.min(100, Math.round(Number(depth) || 0)));
  if (pct > maxScrollForPath) maxScrollForPath = pct;
  const milestone = pct >= 95 ? 100 : pct >= 75 ? 75 : pct >= 50 ? 50 : pct >= 25 ? 25 : 0;
  if (!milestone || reportedScrollMilestones.has(milestone)) return;
  reportedScrollMilestones.add(milestone);
  enqueue({ type: 'scroll', path: rawPath, scrollDepth: milestone });
}

/** Page exit beacon — captures exact drop-off page and final scroll depth on leave. */
export function trackPageExit({ pathname } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  const rawPath = String(pathname || window.location.pathname || '/');
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;
  const dwellMs = consumeDwellDelta(Date.now());
  enqueue({
    type: 'exit',
    path: rawPath,
    dwellMs,
    scrollDepth: maxScrollForPath,
    isExit: true,
  });
}

/** Purchase-intent signal (WhatsApp click, trial CTA, plan view, teacher view…). */
export function trackIntent(intent, { targetId = '', pathname, currency = '' } = {}) {
  if (typeof window === 'undefined' || isSelfTrackingExcluded()) return;
  const rawPath = String(pathname || window.location.pathname || '/');
  if (INTERNAL_EXCLUDED_PATH_RE.test(rawPath)) return;
  enqueue({
    type: 'intent',
    intent,
    targetId: String(targetId || '').slice(0, 64),
    currency: String(currency || '').toUpperCase().slice(0, 6),
    path: rawPath,
  });
}

/** Build a tracked APK/app download link carrying visitor attribution to the server redirect logger. */
export function buildTrackedDownloadUrl(endpointPath, { source = 'apps_page' } = {}) {
  const base = apiUrl(endpointPath);
  if (typeof window === 'undefined') return base;
  try {
    const url = new URL(base, window.location.origin);
    const attr = getStoredAttribution() || resolveAttribution('');
    if (!url.searchParams.get('src')) url.searchParams.set('src', source);
    if (attr?.campaign && !url.searchParams.get('utm_campaign')) {
      url.searchParams.set('utm_campaign', attr.campaign);
    }
    const vid = getOrCreateVisitorId();
    if (vid) url.searchParams.set('vid', vid);
    return url.toString();
  } catch {
    return base;
  }
}

let draftTimer = null;
let lastDraftSignature = '';

/**
 * Light guardian draft capture for /free-trial and /start.
 * Sends only the ADULT contact — never the child's name, age or any free text.
 */
export function trackGuardianDraft({
  form = 'free-trial',
  phone = '',
  whatsapp = '',
  email = '',
  countryCode = '',
  step = 1,
  hasChildAge = false,
  hasName = false,
} = {}) {
  if (typeof window === 'undefined') return;
  const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
  const cleanWhatsapp = String(whatsapp || '').replace(/[^\d+]/g, '');
  const cleanEmail = String(email || '').trim();
  const digits = (cleanWhatsapp || cleanPhone).replace(/\D/g, '');
  // Nothing reachable yet → keep waiting. A draft with no contact is noise.
  if (digits.length < 8 && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return;

  const signature = [form, digits, cleanEmail, step, hasChildAge, hasName].join('|');
  if (signature === lastDraftSignature) return;

  if (draftTimer) window.clearTimeout(draftTimer);
  draftTimer = window.setTimeout(() => {
    draftTimer = null;
    lastDraftSignature = signature;
    try {
      fetch(apiUrl('/api/analytics/draft'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visitorId: getOrCreateVisitorId(),
          sessionId: getOrCreateSessionId(),
          form,
          path: window.location.pathname || '',
          locale: window.localStorage?.getItem('locale') || 'ar',
          phone: cleanPhone,
          whatsapp: cleanWhatsapp,
          email: cleanEmail,
          countryCode,
          step,
          hasChildAge: Boolean(hasChildAge),
          hasName: Boolean(hasName),
        }),
        keepalive: true,
      }).catch(() => { /* never interrupt UX */ });
    } catch { /* ignore */ }
  }, 1500);
}

export function trackTeacherFunnel({
  event = 'progress',
  step = 1,
  touchedFieldsCount = 0,
  filesSelectedCount = 0,
  emailVerified = false,
  fullName = '',
  email = '',
  phone = '',
  whatsapp = '',
  country = '',
  gender = '',
  locale = 'ar',
  lastError = '',
} = {}) {
  if (typeof window === 'undefined') return;
  const attr = resolveAttribution(window.location.search || '');
  try {
    fetch(apiUrl('/api/analytics/teacher-funnel'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-App-Platform': detectAppPlatform(),
      },
      body: JSON.stringify({
        platform: detectAppPlatform(),
        appVersion: detectAppVersion(),
        deviceType: detectDeviceType(),
        sessionId: getOrCreateTeacherFunnelSessionId(),
        visitorId: getOrCreateVisitorId(),
        event,
        step,
        touchedFieldsCount,
        filesSelectedCount,
        emailVerified: Boolean(emailVerified),
        fullName,
        email,
        phone,
        whatsapp,
        country,
        gender,
        locale,
        entryPath: window.location.pathname || '/register/teacher',
        source: attr.source,
        campaign: attr.campaign,
        referrer: attr.referrer,
        lastError,
      }),
      keepalive: true,
    }).catch(() => { /* never interrupt UX */ });
  } catch { /* never interrupt UX */ }
}
