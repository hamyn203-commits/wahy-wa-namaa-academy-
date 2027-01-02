'use strict';

const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const AppDownloadEvent = require('../models/AppDownloadEvent');
const { resolveClientIp } = require('../middleware/userRateLimit');
const { detectCountryFromRequest } = require('../config/geoPricing');
const { maskIp, uaFamily, cleanString } = require('../services/analyticsIntel');

const router = express.Router();

const ALLOWED_APPS = new Set(['learner', 'teacher']);
const ALLOWED_PLATFORMS = new Set(['android', 'ios']);
const DEFAULT_SITE_URL = (process.env.SITE_URL || 'https://wahywanamaa.com').replace(/\/+$/, '');
const DEFAULT_LEARNER_ANDROID_APK_URL =
  'https://github.com/hamyn203-commits/wahy-wa-namaa-academy-/releases/latest/download/Wahy-Wa-Namaa-Academy.apk';
const DEFAULT_TEACHER_ANDROID_APK_URL =
  'https://github.com/hamyn203-commits/wahy-wa-namaa-academy-/releases/latest/download/Wahy-Wa-Namaa-Al-Muallim.apk';

function detectDeviceFromUA(ua = '') {
  const lower = String(ua || '').toLowerCase();
  if (!lower) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(lower)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(lower)) return 'mobile';
  return 'desktop';
}

function getDateKey(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: process.env.ANALYTICS_TIMEZONE || 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Non-blocking download logger: records every APK / store redirect without
 * ever delaying or breaking the user's download.
 */
function recordAppDownload(req, { app = 'learner', platform = 'android' } = {}) {
  const canWrite = (
    (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
    || AppDownloadEvent.create !== mongoose.Model.create
  );
  if (!canWrite) return;

  const ip = resolveClientIp(req) || '';
  const salt = process.env.ANALYTICS_IP_SALT || process.env.JWT_SECRET || 'wn-analytics-salt';
  const ipHash = ip ? crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32) : '';
  const ref = cleanString(req.get('referer') || '', 300);
  let referrerHost = '';
  try {
    if (ref) referrerHost = new URL(ref).hostname.replace(/^www\./i, '').toLowerCase().slice(0, 120);
  } catch { /* ignore */ }

  const source = cleanString(
    String(req.query?.src || req.query?.source || req.query?.utm_source || ''),
    80
  ).toLowerCase() || (referrerHost && !referrerHost.includes('wahywanamaa.com') ? referrerHost : 'direct');
  const campaign = cleanString(String(req.query?.utm_campaign || req.query?.campaign || ''), 80);
  const visitorId = cleanString(String(req.query?.vid || ''), 80);
  const country = cleanString(detectCountryFromRequest(req), 2).toUpperCase();
  const ua = req.get('user-agent') || '';
  const family = uaFamily(ua);
  // Skip automated bots / link preview crawlers inflating download counts.
  if (family === 'bot' || family === 'headless') return;

  void AppDownloadEvent.create({
    app: app === 'teacher' ? 'teacher' : 'learner',
    platform: ['android', 'ios', 'pwa'].includes(platform) ? platform : 'android',
    source,
    campaign,
    country,
    deviceType: detectDeviceFromUA(ua),
    visitorId,
    ipHash,
    ipMasked: maskIp(ip),
    referrerHost,
    userAgentFamily: family,
    dateKey: getDateKey(),
    createdAt: new Date(),
  }).catch(() => {});
}

function sanitizeSemver(raw, fallback = '1.0.0') {
  const value = String(raw || '').trim();
  const match = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})/);
  if (!match) return fallback;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

function compareSemver(left, right) {
  const a = sanitizeSemver(left).split('.').map(Number);
  const b = sanitizeSemver(right).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function safeHttpsUrl(raw, fallback) {
  const candidate = String(raw || '').trim();
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    // Fall back to official HTTPS download page.
  }
  return fallback;
}

/**
 * GET /api/mobile/config?app=learner|teacher&platform=android|ios&version=1.0.0
 * Returns version policy, safe HTTPS download URL, and update flags (no secrets).
 */
router.get('/config', (req, res) => {
  const rawApp = String(req.query.app || 'learner').trim().toLowerCase();
  const app = ALLOWED_APPS.has(rawApp) ? rawApp : 'learner';

  const rawPlatform = String(req.query.platform || 'android').trim().toLowerCase();
  const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : 'android';

  const currentVersion = sanitizeSemver(req.query.version || req.headers['x-app-version'], '1.0.0');
  const prefix = app === 'teacher' ? 'MOBILE_TEACHER' : 'MOBILE_LEARNER';

  const latestVersion = sanitizeSemver(process.env[`${prefix}_LATEST_VERSION`], '1.0.0');
  const minVersion = sanitizeSemver(process.env[`${prefix}_MIN_VERSION`], '1.0.0');

  const fallbackDownloadUrl = platform === 'android'
    ? (app === 'teacher' ? DEFAULT_TEACHER_ANDROID_APK_URL : DEFAULT_LEARNER_ANDROID_APK_URL)
    : `${DEFAULT_SITE_URL}/ar/app`;
  const envUrlKey = platform === 'ios'
    ? `${prefix}_IOS_STORE_URL`
    : `${prefix}_ANDROID_APK_URL`;
  const downloadUrl = safeHttpsUrl(process.env[envUrlKey], fallbackDownloadUrl);

  const forceUpdate = compareSemver(currentVersion, minVersion) < 0;
  const updateAvailable = forceUpdate || compareSemver(currentVersion, latestVersion) < 0;

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    app,
    platform,
    currentVersion,
    latestVersion,
    minVersion,
    updateAvailable,
    forceUpdate,
    downloadUrl,
    releaseNotes: {
      ar: String(process.env[`${prefix}_RELEASE_NOTES_AR`] || '').trim().slice(0, 300),
      en: String(process.env[`${prefix}_RELEASE_NOTES_EN`] || '').trim().slice(0, 300),
    },
  });
});

/**
 * GET /api/mobile/download/teacher (alias: /download/al-muallim)
 * Clean branded permanent download URL for the Teacher Android APK.
 */
router.get(['/download/teacher', '/download/al-muallim'], (req, res) => {
  recordAppDownload(req, { app: 'teacher', platform: 'android' });
  const targetUrl = safeHttpsUrl(
    process.env.MOBILE_TEACHER_ANDROID_APK_URL,
    DEFAULT_TEACHER_ANDROID_APK_URL
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.redirect(302, targetUrl);
});

/**
 * GET /api/mobile/download/:platform?app=learner|teacher
 * Branded permanent academy download link that redirects safely to the latest
 * official release file (e.g. Wahy-Wa-Namaa-Academy.apk).
 */
router.get('/download/:platform', (req, res) => {
  const rawApp = String(req.query.app || 'learner').trim().toLowerCase();
  const app = ALLOWED_APPS.has(rawApp) ? rawApp : 'learner';

  const rawPlatform = String(req.params.platform || 'android').trim().toLowerCase();
  const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : 'android';

  recordAppDownload(req, { app, platform });

  const prefix = app === 'teacher' ? 'MOBILE_TEACHER' : 'MOBILE_LEARNER';
  const fallbackDownloadUrl = platform === 'android'
    ? (app === 'teacher' ? DEFAULT_TEACHER_ANDROID_APK_URL : DEFAULT_LEARNER_ANDROID_APK_URL)
    : `${DEFAULT_SITE_URL}/ar/app`;
  const envUrlKey = platform === 'ios'
    ? `${prefix}_IOS_STORE_URL`
    : `${prefix}_ANDROID_APK_URL`;
  const targetUrl = safeHttpsUrl(process.env[envUrlKey], fallbackDownloadUrl);

  res.setHeader('Cache-Control', 'no-store');
  return res.redirect(302, targetUrl);
});

module.exports = router;
module.exports.compareSemver = compareSemver;
module.exports.sanitizeSemver = sanitizeSemver;
