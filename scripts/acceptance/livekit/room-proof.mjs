/**
 * Two-context browser proof for the local LiveKit acceptance harness.
 *
 * The orchestrator (run-local.mjs) seeds an isolated local test database, starts
 * a disposable loopback LiveKit SFU, the local backend and the built frontend,
 * creates a live room for a seeded booked session inside its join window, and
 * then runs this file. Everything here is local: fake accounts from
 * backend/scripts/seed-playwright.cjs and Chromium fake media devices.
 *
 * No access tokens, refresh cookies, API secrets or request/response bodies are
 * written to disk. WebSocket URLs are reduced to origin + pathname before being
 * recorded because LiveKit puts its JWT in the query string.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);

const FRONTEND_URL = String(process.env.LIVEKIT_E2E_FRONTEND_URL || '').replace(/\/$/, '');
const BACKEND_URL = String(process.env.LIVEKIT_E2E_BACKEND_URL || '').replace(/\/$/, '');
const SFU_WS_URL = String(process.env.LIVEKIT_E2E_SFU_URL || '').replace(/\/$/, '');
const SFU_HTTP_URL = String(process.env.LIVEKIT_E2E_SFU_HTTP_URL || '').replace(/\/$/, '');
const REPORT_DIR = process.env.LIVEKIT_E2E_REPORT_DIR || '';
const RUN_ID = process.env.LIVEKIT_E2E_RUN_ID || 'local';
const REPO_ROOT = process.env.LIVEKIT_E2E_REPO_ROOT || process.cwd();
const ROOM_ID = process.env.LIVEKIT_E2E_ROOM_ID || '';
const ROOM_TITLE = process.env.LIVEKIT_E2E_ROOM_TITLE || '';
const FIXTURE_PASSWORD = 'Playwright123!';

const ACTORS = {
  teacher: {
    role: 'teacher',
    email: process.env.LIVEKIT_E2E_TEACHER_EMAIL || 'e2e.teacher1@example.test',
    name: process.env.LIVEKIT_E2E_TEACHER_NAME || 'E2E Teacher One',
    dashboardPattern: /\/teacher\/dashboard/,
  },
  student: {
    role: 'student',
    email: process.env.LIVEKIT_E2E_STUDENT_EMAIL || 'e2e.posttrial@example.test',
    name: process.env.LIVEKIT_E2E_STUDENT_NAME || 'E2E Post Trial Student',
    dashboardPattern: /\/student\/dashboard/,
  },
};

const REQUIRED_ENV = {
  LIVEKIT_E2E_FRONTEND_URL: FRONTEND_URL,
  LIVEKIT_E2E_BACKEND_URL: BACKEND_URL,
  LIVEKIT_E2E_SFU_URL: SFU_WS_URL,
  LIVEKIT_E2E_SFU_HTTP_URL: SFU_HTTP_URL,
  LIVEKIT_E2E_REPORT_DIR: REPORT_DIR,
  LIVEKIT_E2E_ROOM_ID: ROOM_ID,
  LIVEKIT_E2E_SFU_API_KEY: process.env.LIVEKIT_E2E_SFU_API_KEY,
  LIVEKIT_E2E_SFU_API_SECRET: process.env.LIVEKIT_E2E_SFU_API_SECRET,
};

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const ROOM_ERROR_RE = /livekit|websocket|\bwss?:\/\/|\brtc\b|iceconnection|ice candidate|dtls|srtp|peer ?connection|\/api\/live|\/rtc\b|signal connection|room connection|failed to (?:connect|publish|subscribe)|track.*(?:fail|error)|publish.*(?:fail|error)|subscribe.*(?:fail|error)/i;
const ROOM_TOKEN_PATH = '/api/live/token';

function sanitizeText(value, max = 400) {
  return String(value ?? '')
    .replace(/([?&](?:access_token|token|invite|ticket|authorization)=)[^&\s"']+/gi, '$1[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(JWT_RE, '[redacted-jwt]')
    .replace(/devsecret/gi, '[local-dev-secret]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function writeJsonAtomicSync(filePath, data) {
  const tmp = `${filePath}.tmp-${process.pid}`;
  // Synchronous write is used only from the final "finally" path so evidence
  // survives even if an earlier await rejects.
  const fsSync = require('node:fs');
  fsSync.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fsSync.renameSync(tmp, filePath);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasNonEmptyEnv() {
  return Object.entries(REQUIRED_ENV).filter(([, value]) => !value).map(([key]) => key);
}

/* ------------------------------------------------------------------ */
/* Browser-side instrumentation installed before every page script.   */
/* ------------------------------------------------------------------ */
function installAcceptanceTracker() {
  const state = { ws: [], pcs: [], installedAt: Date.now(), trackerError: null };
  try {
    Object.defineProperty(window, '__wnAcceptance', {
      value: state,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch {
    window.__wnAcceptance = state;
  }
  try {
    const NativeWS = window.WebSocket;
    class TrackedWebSocket extends NativeWS {
      constructor(url, protocols) {
        let origin = 'invalid';
        let pathname = 'invalid';
        try {
          const parsed = new URL(String(url));
          origin = parsed.origin;
          pathname = parsed.pathname;
        } catch { /* keep placeholders, never record the raw URL */ }
        const record = { origin, pathname, opened: false, error: false, closed: false, closeCode: null, closeWasClean: null };
        state.ws.push(record);
        if (protocols === undefined) super(url);
        else super(url, protocols);
        this.addEventListener('open', () => { record.opened = true; });
        this.addEventListener('error', () => { record.error = true; });
        this.addEventListener('close', (event) => {
          record.closed = true;
          record.closeCode = typeof event?.code === 'number' ? event.code : null;
          record.closeWasClean = typeof event?.wasClean === 'boolean' ? event.wasClean : null;
        });
      }
    }
    window.WebSocket = TrackedWebSocket;
  } catch (error) {
    state.trackerError = `ws:${String(error?.message || error).slice(0, 160)}`;
  }
  try {
    const NativePC = window.RTCPeerConnection;
    if (typeof NativePC === 'function') {
      class TrackedRTCPeerConnection extends NativePC {
        constructor(...args) {
          super(...args);
          state.pcs.push(this);
        }
      }
      window.RTCPeerConnection = TrackedRTCPeerConnection;
    }
  } catch (error) {
    state.trackerError = `${state.trackerError || ''} pc:${String(error?.message || error).slice(0, 160)}`;
  }
}

/* ------------------------------------------------------------------ */
/* In-page evidence collector. Must stay self-contained.              */
/* ------------------------------------------------------------------ */
async function collectInPage() {
  const tracker = window.__wnAcceptance || { ws: [], pcs: [] };
  const clean = (value, max = 120) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const tiles = Array.from(document.querySelectorAll('.halaqah-video-tile')).map((tile) => ({
    name: clean(tile.querySelector('.halaqah-name-bar')?.textContent),
    hasVideoElement: Boolean(tile.querySelector('video')),
    hasPlaceholder: Boolean(tile.querySelector('.halaqah-video-placeholder')),
  }));

  const videos = [];
  for (const video of Array.from(document.querySelectorAll('video'))) {
    const tile = video.closest('.halaqah-video-tile');
    const tileName = clean(tile?.querySelector('.halaqah-name-bar')?.textContent);
    const stream = video.srcObject;
    const srcTracks = [];
    try {
      if (stream && typeof stream.getVideoTracks === 'function') {
        for (const track of stream.getVideoTracks()) {
          let settings = null;
          try {
            const raw = track.getSettings();
            settings = {
              width: Number.isFinite(raw.width) ? raw.width : null,
              height: Number.isFinite(raw.height) ? raw.height : null,
              frameRate: Number.isFinite(raw.frameRate) ? Number(raw.frameRate.toFixed(2)) : null,
            };
          } catch { /* optional */ }
          srcTracks.push({
            kind: track.kind,
            readyState: track.readyState,
            enabled: Boolean(track.enabled),
            muted: Boolean(track.muted),
            settings,
          });
        }
      }
    } catch { /* optional */ }

    let frameSample = null;
    try {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const width = 48;
        const height = 27;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        let sum = 0;
        let sumSq = 0;
        let nonBlack = 0;
        const count = width * height;
        for (let i = 0; i < pixels.length; i += 4) {
          const luma = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
          sum += luma;
          sumSq += luma * luma;
          if (luma > 12) nonBlack += 1;
        }
        const mean = sum / count;
        const variance = Math.max(0, sumSq / count - mean * mean);
        frameSample = {
          width,
          height,
          meanLuma: Number(mean.toFixed(2)),
          stdDevLuma: Number(Math.sqrt(variance).toFixed(2)),
          nonBlackRatio: Number((nonBlack / count).toFixed(3)),
        };
      }
    } catch (error) {
      frameSample = { error: clean(error?.message || error, 160) };
    }

    videos.push({
      inTile: Boolean(tile),
      tileName,
      className: clean(video.className, 100),
      videoWidth: Number(video.videoWidth || 0),
      videoHeight: Number(video.videoHeight || 0),
      readyState: Number(video.readyState || 0),
      paused: Boolean(video.paused),
      ended: Boolean(video.ended),
      muted: Boolean(video.muted),
      currentTime: Number(Number(video.currentTime || 0).toFixed(3)),
      hasSrcObject: Boolean(stream),
      srcTrackCount: srcTracks.length,
      srcTracks,
      frameSample,
    });
  }

  const numericFields = [
    'bytesReceived', 'packetsReceived', 'jitter', 'packetsLost', 'framesDecoded',
    'keyFramesDecoded', 'framesDropped', 'framesPerSecond', 'totalDecodeTime',
    'bytesSent', 'packetsSent', 'framesEncoded', 'keyFramesEncoded',
    'totalEncodeTime', 'qualityLimitationDroppedFrames', 'retransmittedPacketsSent',
  ];
  const pick = (stat) => {
    const out = { kind: stat.kind || stat.mediaType || '', codecId: stat.codecId || null };
    for (const field of numericFields) {
      if (typeof stat[field] === 'number' && Number.isFinite(stat[field])) {
        out[field] = Number(stat[field].toFixed(3));
      }
    }
    if (stat.qualityLimitationReason) out.qualityLimitationReason = String(stat.qualityLimitationReason);
    return out;
  };
  const webrtc = { inboundVideo: [], outboundVideo: [], inboundAudio: [], outboundAudio: [], peerConnections: [] };
  for (const pc of tracker.pcs || []) {
    const summary = {
      connectionState: String(pc.connectionState || ''),
      iceConnectionState: String(pc.iceConnectionState || ''),
      signalingState: String(pc.signalingState || ''),
    };
    try {
      const report = await pc.getStats();
      let streams = 0;
      report.forEach((stat) => {
        const kind = stat.kind || stat.mediaType || '';
        if (stat.type === 'inbound-rtp' && kind === 'video') { webrtc.inboundVideo.push(pick(stat)); streams += 1; }
        else if (stat.type === 'inbound-rtp' && kind === 'audio') { webrtc.inboundAudio.push(pick(stat)); streams += 1; }
        else if (stat.type === 'outbound-rtp' && kind === 'video') { webrtc.outboundVideo.push(pick(stat)); streams += 1; }
        else if (stat.type === 'outbound-rtp' && kind === 'audio') { webrtc.outboundAudio.push(pick(stat)); streams += 1; }
      });
      summary.rtpStreams = streams;
    } catch (error) {
      summary.error = clean(error?.message || error, 160);
    }
    webrtc.peerConnections.push(summary);
  }

  const errorElement = document.querySelector('.live-room-error');
  return {
    collectedAt: new Date().toISOString(),
    urlPath: window.location.pathname,
    documentTitle: clean(document.title, 160),
    dom: {
      liveRoomRootPresent: Boolean(document.querySelector('.wn-lk-room-root')),
      liveRoomErrorVisible: Boolean(errorElement && errorElement.offsetParent !== null),
      liveRoomErrorText: clean(errorElement?.textContent, 240),
      mediaCapsulePresent: Boolean(document.querySelector('.wn-arc-media-capsule')),
      cameraTogglePresent: Boolean(document.querySelector('button[data-lk-source="camera"]')),
      cameraTogglePressed: document.querySelector('button[data-lk-source="camera"]')?.getAttribute('aria-pressed') || null,
    },
    tiles,
    videos,
    ws: (tracker.ws || []).map((record) => ({ ...record })),
    webrtc,
    trackerError: tracker.trackerError || null,
  };
}

/* ------------------------------------------------------------------ */
/* Derived helpers.                                                   */
/* ------------------------------------------------------------------ */
function sumField(list, field) {
  return (list || []).reduce((total, entry) => {
    const value = Number(entry?.[field]);
    return total + (Number.isFinite(value) ? value : 0);
  }, 0);
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
}

function findRemoteVideo(snapshot, remoteName) {
  if (!snapshot) return null;
  const matches = (snapshot.videos || []).filter((video) => video.inTile && video.tileName && video.tileName.includes(remoteName));
  // Prefer a populated video element when multiple stages are mounted.
  return matches.find((video) => video.videoWidth > 0 && video.readyState >= 2)
    || matches.find((video) => video.hasSrcObject)
    || matches[0]
    || null;
}

function deriveActorEvidence(snapshotA, snapshotB, { remoteName, sfuOrigin, sfuPathPrefix = '/rtc' }) {
  const pick = snapshotB || snapshotA || { ws: [], tiles: [], videos: [], webrtc: {} };
  const videoA = findRemoteVideo(snapshotA, remoteName);
  const videoB = findRemoteVideo(snapshotB, remoteName);
  const remoteVideo = videoB || videoA;
  const sfuSockets = (pick.ws || []).filter((entry) => entry.origin === sfuOrigin && entry.pathname.startsWith(sfuPathPrefix));
  const inboundVideo = pick.webrtc?.inboundVideo || [];
  const outboundVideo = pick.webrtc?.outboundVideo || [];
  const attrA = snapshotA?.webrtc || {};
  const attrB = pick.webrtc || {};

  const currentTimeDelta = videoA && videoB ? round(Number(videoB.currentTime) - Number(videoA.currentTime), 3) : null;
  const inboundFramesDelta = round(sumField(attrB.inboundVideo, 'framesDecoded') - sumField(attrA.inboundVideo, 'framesDecoded'), 2);
  const inboundBytesDelta = round(sumField(attrB.inboundVideo, 'bytesReceived') - sumField(attrA.inboundVideo, 'bytesReceived'), 2);
  const outboundFramesDelta = round(sumField(attrB.outboundVideo, 'framesEncoded') - sumField(attrA.outboundVideo, 'framesEncoded'), 2);
  const outboundBytesDelta = round(sumField(attrB.outboundVideo, 'bytesSent') - sumField(attrA.outboundVideo, 'bytesSent'), 2);

  return {
    sfuWebSocketCount: sfuSockets.length,
    sfuWebSocketRecords: sfuSockets,
    sfuWebSocketOpen: sfuSockets.some((entry) => entry.opened && !entry.error && !entry.closed),
    remoteTileVisible: (pick.tiles || []).some((tile) => tile.name && tile.name.includes(remoteName)),
    remoteTileNames: (pick.tiles || []).map((tile) => tile.name),
    remoteVideo: remoteVideo ? {
      tileName: remoteVideo.tileName,
      videoWidth: remoteVideo.videoWidth,
      videoHeight: remoteVideo.videoHeight,
      readyState: remoteVideo.readyState,
      paused: remoteVideo.paused,
      muted: remoteVideo.muted,
      currentTime: remoteVideo.currentTime,
      hasSrcObject: remoteVideo.hasSrcObject,
      srcTrackCount: remoteVideo.srcTrackCount,
      srcTracks: remoteVideo.srcTracks,
      frameSample: remoteVideo.frameSample,
    } : null,
    remoteVideoAttachedAndPopulated: Boolean(
      remoteVideo
      && remoteVideo.videoWidth > 0
      && remoteVideo.videoHeight > 0
      && remoteVideo.readyState >= 2
      && remoteVideo.hasSrcObject
      && remoteVideo.srcTrackCount > 0
      && !remoteVideo.paused
    ),
    remoteVideoFrameSampleNonBlank: Boolean(
      remoteVideo?.frameSample
      && !remoteVideo.frameSample.error
      && (remoteVideo.frameSample.stdDevLuma > 0.5 || remoteVideo.frameSample.nonBlackRatio > 0.02)
    ),
    remoteVideoCurrentTimeDelta: currentTimeDelta,
    remoteVideoAdvancing: typeof currentTimeDelta === 'number' && currentTimeDelta > 0,
    inboundVideoRtp: {
      streams: inboundVideo.length,
      bytesReceived: round(sumField(inboundVideo, 'bytesReceived')),
      packetsReceived: round(sumField(inboundVideo, 'packetsReceived')),
      framesDecoded: round(sumField(inboundVideo, 'framesDecoded')),
      keyFramesDecoded: round(sumField(inboundVideo, 'keyFramesDecoded')),
      bytesReceivedDelta: inboundBytesDelta,
      framesDecodedDelta: inboundFramesDelta,
    },
    outboundVideoRtp: {
      streams: outboundVideo.length,
      bytesSent: round(sumField(outboundVideo, 'bytesSent')),
      packetsSent: round(sumField(outboundVideo, 'packetsSent')),
      framesEncoded: round(sumField(outboundVideo, 'framesEncoded')),
      keyFramesEncoded: round(sumField(outboundVideo, 'keyFramesEncoded')),
      bytesSentDelta: outboundBytesDelta,
      framesEncodedDelta: outboundFramesDelta,
    },
    inboundAudioRtp: {
      streams: (attrB.inboundAudio || []).length,
      bytesReceived: round(sumField(attrB.inboundAudio, 'bytesReceived')),
      packetsReceived: round(sumField(attrB.inboundAudio, 'packetsReceived')),
    },
    outboundAudioRtp: {
      streams: (attrB.outboundAudio || []).length,
      bytesSent: round(sumField(attrB.outboundAudio, 'bytesSent')),
      packetsSent: round(sumField(attrB.outboundAudio, 'packetsSent')),
    },
    peerConnections: attrB.peerConnections || [],
  };
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

function safeEnum(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'bigint') return Number(value);
  return String(value);
}

/* ------------------------------------------------------------------ */
/* Main.                                                              */
/* ------------------------------------------------------------------ */
const startedAt = new Date().toISOString();
const startedMs = Date.now();
const result = {
  schema: 'livekit-local-room-proof/v1',
  runId: RUN_ID,
  status: 'failed',
  failureClass: 'acceptance',
  startedAt,
  finishedAt: null,
  durationMs: null,
  scope: {
    environment: 'local-loopback',
    productionVerified: false,
    productionAcceptance: false,
    justifiesLivekitE2eVerified: false,
    media: 'Chromium fake camera/microphone devices (synthetic media, not real devices)',
    note: 'This is a time-boxed local proof against a disposable open-source LiveKit server using dev credentials. It is not production acceptance and does not justify LIVEKIT_E2E_VERIFIED=true.',
  },
  room: { roomId: ROOM_ID || null, title: sanitizeText(ROOM_TITLE, 160) },
  actors: {
    teacher: { role: 'teacher', fixtureEmail: ACTORS.teacher.email, displayName: ACTORS.teacher.name, fakeAccount: true },
    student: { role: 'student', fixtureEmail: ACTORS.student.email, displayName: ACTORS.student.name, fakeAccount: true },
  },
  checks: {},
  summary: { passed: 0, total: 0, failed: [] },
  evidence: {},
  notes: [
    'Fake media: Chromium was launched with --use-fake-device-for-media-stream and --use-fake-ui-for-media-stream, so camera video and microphone audio are synthetic test patterns/signals.',
    'Local SFU: the LiveKit server binary runs on 127.0.0.1 with --dev (documented devkey/devsecret) and no external network dependency for room traffic.',
    'Fixtures: accounts come from backend/scripts/seed-playwright.cjs inside a throwaway database whose name contains "test"; the seed password is a fake fixture credential.',
  ],
  errors: [],
};

async function run() {
  const missing = hasNonEmptyEnv();
  if (missing.length) {
    result.failureClass = 'blocked';
    result.errors.push(`Missing required local proof configuration: ${missing.join(', ')}`);
    return;
  }
  await fs.mkdir(REPORT_DIR, { recursive: true });
  const frontendOrigin = new URL(FRONTEND_URL).origin;
  const sfuOrigin = new URL(SFU_WS_URL).origin;
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(frontendOrigin) || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(new URL(BACKEND_URL).origin) || !/^wss?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(sfuOrigin)) {
    result.failureClass = 'blocked';
    result.errors.push('Refusing to run: frontend, backend and SFU URLs must all point at loopback hosts.');
    return;
  }

  let browser = null;
  const contexts = {};
  const pages = {};
  const diagnostics = {
    teacher: { consoleErrors: [], pageErrors: [], apiResponses: [], failedRequests: [] },
    student: { consoleErrors: [], pageErrors: [], apiResponses: [], failedRequests: [] },
  };
  const phases = { teacher: 'init', student: 'init' };

  try {
    browser = await chromium.launch({
      headless: true,
      // Playwright may prefer a separately downloaded headless-shell binary. If
      // that package is absent while the full Chromium build exists, using the
      // resolved executable keeps the proof runnable (new headless mode).
      executablePath: process.env.LIVEKIT_E2E_BROWSER_EXECUTABLE || undefined,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--no-first-run',
      ],
    });
    result.evidence.browser = { name: 'chromium', version: browser.version(), headless: true, separateContexts: 0 };

    for (const role of ['teacher', 'student']) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'ar-EG',
        timezoneId: 'Africa/Cairo',
        permissions: ['camera', 'microphone'],
      });
      await context.grantPermissions(['camera', 'microphone'], { origin: frontendOrigin });
      await context.addInitScript(installAcceptanceTracker);
      contexts[role] = context;
      const page = await context.newPage();
      pages[role] = page;

      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        diagnostics[role].consoleErrors.push({
          phase: phases[role],
          path: sanitizeText(new URL(page.url()).pathname, 160),
          text: sanitizeText(message.text()),
        });
      });
      page.on('pageerror', (error) => {
        diagnostics[role].pageErrors.push({
          phase: phases[role],
          path: sanitizeText(new URL(page.url()).pathname, 160),
          text: sanitizeText(error?.message || error),
        });
      });
      page.on('response', (response) => {
        try {
          const parsed = new URL(response.url());
          if (!parsed.pathname.startsWith('/api/')) return;
          // Only path, method and status. Never response bodies, headers or query strings.
          diagnostics[role].apiResponses.push({
            phase: phases[role],
            method: response.request().method(),
            path: parsed.pathname,
            status: response.status(),
          });
        } catch { /* ignore */ }
      });
      page.on('requestfailed', (request) => {
        try {
          const parsed = new URL(request.url());
          if (!parsed.pathname.startsWith('/api/') && !parsed.pathname.startsWith('/rtc')) return;
          diagnostics[role].failedRequests.push({
            phase: phases[role],
            method: request.method(),
            path: parsed.pathname,
            error: sanitizeText(request.failure()?.errorText || 'request failed', 160),
          });
        } catch { /* ignore */ }
      });
    }
    result.evidence.browser.separateContexts = contexts.teacher !== contexts.student ? 2 : 0;

    // 1) Log in through the real login UI in each isolated browser context.
    await Promise.all(['teacher', 'student'].map(async (role) => {
      const actor = ACTORS[role];
      const page = pages[role];
      phases[role] = 'login';
      await page.goto(`${FRONTEND_URL}/ar/login`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.locator('#login-email').waitFor({ state: 'visible', timeout: 30000 });
      await page.locator('#login-email').fill(actor.email);
      await page.locator('#login-password').fill(FIXTURE_PASSWORD);
      await page.locator('form button[type="submit"]').click();
      await page.waitForURL(actor.dashboardPattern, { timeout: 45000 });
      result.evidence[`${role}Login`] = {
        uiLoginSucceeded: true,
        finalPath: new URL(page.url()).pathname,
        expectedRole: actor.role,
      };
    }));

    // 2) Open the actual LiveRoom route for the created room. The default flow
    //    joins teacher first, then student. Set
    //    LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN=1 to start both navigations at the
    //    same time and exercise the concurrent first-join token race (fixed in
    //    POST /api/live/token with the per-room state lock).
    const openLiveRoom = async (role) => {
      const page = pages[role];
      phases[role] = 'room';
      await page.goto(`${FRONTEND_URL}/ar/live/${encodeURIComponent(ROOM_ID)}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForFunction(() => Boolean(window.__wnAcceptance), null, { timeout: 15000 });
      await page.locator('.wn-lk-room-root').first().waitFor({ state: 'visible', timeout: 60000 });
      await page.locator('button[data-lk-source="camera"]').first().waitFor({ state: 'visible', timeout: 30000 });
      // 3) Wait for the real LiveKit WebSocket to the local SFU before the next actor joins.
      await page.waitForFunction(({ origin, prefix }) => {
        const sockets = window.__wnAcceptance?.ws || [];
        return sockets.some((entry) => entry.origin === origin && entry.pathname.startsWith(prefix) && entry.opened && !entry.error && !entry.closed);
      }, { origin: sfuOrigin, prefix: '/rtc' }, { timeout: 45000 });
      await sleep(1500);
    };
    if (process.env.LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN === '1') {
      await Promise.all(['teacher', 'student'].map(openLiveRoom));
    } else {
      for (const role of ['teacher', 'student']) {
        await openLiveRoom(role);
      }
    }

    // 4) Publish camera from both participants through the app's own TrackToggle control.
    for (const role of ['teacher', 'student']) {
      const toggle = pages[role].locator('button[data-lk-source="camera"]').first();
      const pressed = await toggle.getAttribute('aria-pressed');
      if (pressed !== 'true') {
        await toggle.click({ timeout: 10000 });
      }
    }

    // 5) Wait until each page shows a populated video element for the remote participant's tile.
    await Promise.all(['teacher', 'student'].map(async (role) => {
      const remoteName = role === 'teacher' ? ACTORS.student.name : ACTORS.teacher.name;
      await pages[role].waitForFunction((name) => {
        const tiles = Array.from(document.querySelectorAll('.halaqah-video-tile'));
        return tiles.some((tile) => {
          const label = String(tile.querySelector('.halaqah-name-bar')?.textContent || '').trim();
          if (!label.includes(name)) return false;
          return Array.from(tile.querySelectorAll('video')).some((video) => video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2 && Boolean(video.srcObject));
        });
      }, remoteName, { timeout: 60000 });
    }));

    // Give WebRTC stats and frames time to accumulate before sampling twice.
    await sleep(2500);

    const snapshotA = {};
    const snapshotB = {};
    for (const role of ['teacher', 'student']) {
      snapshotA[role] = await pages[role].evaluate(collectInPage);
    }
    await sleep(1600);
    for (const role of ['teacher', 'student']) {
      snapshotB[role] = await pages[role].evaluate(collectInPage);
    }

    // 6) Query the local SFU over its admin API while both browsers are still connected.
    let sfuEvidence = null;
    let sfuError = null;
    try {
      const sdkPath = path.join(REPO_ROOT, 'backend', 'node_modules', 'livekit-server-sdk');
      const { RoomServiceClient } = require(sdkPath);
      const roomService = new RoomServiceClient(SFU_HTTP_URL, process.env.LIVEKIT_E2E_SFU_API_KEY, process.env.LIVEKIT_E2E_SFU_API_SECRET);
      const rooms = await roomService.listRooms();
      const rawRoom = (rooms || []).find((room) => String(room?.name) === String(ROOM_ID)) || null;
      const rawParticipants = rawRoom ? await roomService.listParticipants(ROOM_ID) : [];
      const participants = (rawParticipants || []).map((participant) => {
        const identity = String(participant?.identity || '');
        const rolePrefix = identity.includes(':') ? identity.split(':')[0] : 'unknown';
        return {
          identityRole: rolePrefix,
          identityDigest: digest(identity),
          displayName: sanitizeText(participant?.name || '', 120),
          state: safeEnum(participant?.state),
          kind: safeEnum(participant?.kind),
          tracks: (participant?.tracks || []).map((track) => ({
            type: safeEnum(track?.type),
            source: safeEnum(track?.source),
            muted: Boolean(track?.muted),
            name: sanitizeText(track?.name || '', 80),
            simulcast: Boolean(track?.simulcast),
          })),
          permissions: participant?.permission ? {
            canPublish: Boolean(participant.permission.canPublish),
            canSubscribe: Boolean(participant.permission.canSubscribe),
            canPublishData: Boolean(participant.permission.canPublishData),
            hidden: Boolean(participant.permission.hidden),
          } : null,
        };
      });
      const otherRooms = (rooms || []).filter((room) => String(room?.name) !== String(ROOM_ID));
      sfuEvidence = {
        roomFoundInSfu: Boolean(rawRoom),
        roomNameMatchesRequestedRoom: Boolean(rawRoom),
        numParticipantsReportedBySfu: rawRoom ? Number(rawRoom.numParticipants || 0) : 0,
        otherRoomsVisibleToSfu: otherRooms.length,
        participants,
      };
    } catch (error) {
      sfuError = sanitizeText(error?.message || error);
      sfuEvidence = { error: sfuError };
    }

    // 7) Screenshots while both feeds are live.
    const screenshots = {};
    for (const role of ['teacher', 'student']) {
      const filename = `${role}.png`;
      await pages[role].screenshot({ path: path.join(REPORT_DIR, filename), fullPage: false });
      screenshots[role] = filename;
    }

    // 8) Derive checks.
    const derived = {
      teacher: deriveActorEvidence(snapshotA.teacher, snapshotB.teacher, { remoteName: ACTORS.student.name, sfuOrigin }),
      student: deriveActorEvidence(snapshotA.student, snapshotB.student, { remoteName: ACTORS.teacher.name, sfuOrigin }),
    };

    const roomErrors = {};
    for (const role of ['teacher', 'student']) {
      const server = sfuOrigin;
      const roomSockets = (snapshotB[role].ws || []).filter((entry) => entry.origin === server);
      const liveApiErrors = diagnostics[role].apiResponses.filter((entry) => entry.path.startsWith('/api/live') && entry.status >= 400);
      const tokenFailures = diagnostics[role].apiResponses.filter((entry) => entry.path === ROOM_TOKEN_PATH && entry.status !== 200);
      const consoleRoomErrors = diagnostics[role].consoleErrors.filter((entry) => entry.phase === 'room' || ROOM_ERROR_RE.test(entry.text));
      const pageErrors = diagnostics[role].pageErrors.filter((entry) => ROOM_ERROR_RE.test(entry.text) || entry.phase === 'room');
      roomErrors[role] = {
        tokenFailures,
        liveApiErrors,
        socketErrorsOrUnexpectedClosures: roomSockets.filter((entry) => entry.error || (entry.closed && entry.closeCode !== 1000)),
        consoleRoomErrors,
        pageErrors,
        liveRoomErrorVisible: Boolean(snapshotB[role].dom?.liveRoomErrorVisible),
      };
    }
    const hasRoomErrors = Object.values(roomErrors).some((entry) => (
      entry.tokenFailures.length > 0
      || entry.liveApiErrors.length > 0
      || entry.socketErrorsOrUnexpectedClosures.length > 0
      || entry.consoleRoomErrors.length > 0
      || entry.pageErrors.length > 0
      || entry.liveRoomErrorVisible
    ));

    const tokenOk = (role) => diagnostics[role].apiResponses.some((entry) => entry.phase === 'room' && entry.path === ROOM_TOKEN_PATH && entry.method === 'POST' && entry.status === 200);
    const participantRoles = new Set((sfuEvidence?.participants || []).map((participant) => participant.identityRole));
    const sfuParticipantsCount = (sfuEvidence?.participants || []).length;

    const checks = {
      twoSeparateChromiumContexts: result.evidence.browser.separateContexts === 2 && Boolean(contexts.teacher) && Boolean(contexts.student),
      teacherLoggedInViaUi: Boolean(result.evidence.teacherLogin?.uiLoginSucceeded),
      studentLoggedInViaUi: Boolean(result.evidence.studentLogin?.uiLoginSucceeded),
      teacherRoomTokenIssuedByLocalBackend: tokenOk('teacher'),
      studentRoomTokenIssuedByLocalBackend: tokenOk('student'),
      teacherLiveRoomUiMounted: Boolean(snapshotB.teacher.dom?.liveRoomRootPresent) && (snapshotB.teacher.tiles || []).length > 0,
      studentLiveRoomUiMounted: Boolean(snapshotB.student.dom?.liveRoomRootPresent) && (snapshotB.student.tiles || []).length > 0,
      teacherWebSocketOpenToLocalSfu: derived.teacher.sfuWebSocketOpen,
      studentWebSocketOpenToLocalSfu: derived.student.sfuWebSocketOpen,
      sfuReportsOneRoomWithTeacherAndStudent: Boolean(sfuEvidence?.roomFoundInSfu)
        && sfuParticipantsCount === 2
        && participantRoles.has('teacher')
        && participantRoles.has('student')
        && sfuEvidence.participants.every((participant) => participant.tracks.length > 0),
      teacherSeesRemoteStudentInRoom: derived.teacher.remoteTileVisible,
      studentSeesRemoteTeacherInRoom: derived.student.remoteTileVisible,
      teacherRemoteVideoAttachedAndAdvancing: derived.teacher.remoteVideoAttachedAndPopulated && derived.teacher.remoteVideoFrameSampleNonBlank && derived.teacher.remoteVideoAdvancing,
      studentRemoteVideoAttachedAndAdvancing: derived.student.remoteVideoAttachedAndPopulated && derived.student.remoteVideoFrameSampleNonBlank && derived.student.remoteVideoAdvancing,
      teacherReceivesRemoteVideoRtp: derived.teacher.inboundVideoRtp.streams > 0 && derived.teacher.inboundVideoRtp.bytesReceived > 0 && derived.teacher.inboundVideoRtp.framesDecoded > 0,
      studentReceivesRemoteVideoRtp: derived.student.inboundVideoRtp.streams > 0 && derived.student.inboundVideoRtp.bytesReceived > 0 && derived.student.inboundVideoRtp.framesDecoded > 0,
      teacherPublishesCameraRtp: derived.teacher.outboundVideoRtp.streams > 0 && derived.teacher.outboundVideoRtp.bytesSent > 0 && derived.teacher.outboundVideoRtp.framesEncoded > 0,
      studentPublishesCameraRtp: derived.student.outboundVideoRtp.streams > 0 && derived.student.outboundVideoRtp.bytesSent > 0 && derived.student.outboundVideoRtp.framesEncoded > 0,
      noRoomErrors: !hasRoomErrors,
    };

    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
    result.checks = checks;
    result.summary = { passed: Object.values(checks).filter(Boolean).length, total: Object.keys(checks).length, failed };
    result.evidence.teacher = {
      snapshots: { a: snapshotA.teacher, b: snapshotB.teacher },
      derived: derived.teacher,
      roomErrors: roomErrors.teacher,
      apiResponses: diagnostics.teacher.apiResponses,
      failedRequests: diagnostics.teacher.failedRequests,
      consoleErrors: diagnostics.teacher.consoleErrors,
      pageErrors: diagnostics.teacher.pageErrors,
    };
    result.evidence.student = {
      snapshots: { a: snapshotA.student, b: snapshotB.student },
      derived: derived.student,
      roomErrors: roomErrors.student,
      apiResponses: diagnostics.student.apiResponses,
      failedRequests: diagnostics.student.failedRequests,
      consoleErrors: diagnostics.student.consoleErrors,
      pageErrors: diagnostics.student.pageErrors,
    };
    result.evidence.sfu = sfuEvidence;
    result.evidence.screenshots = screenshots;
    result.status = failed.length === 0 ? 'passed' : 'failed';
    result.failureClass = failed.length === 0 ? null : 'acceptance';
    if (failed.length) result.errors.push(`Failed checks: ${failed.join(', ')}`);
  } catch (error) {
    result.status = 'failed';
    const message = sanitizeText(error?.message || error);
    const isEnvironmentLevel = /Executable doesn't exist|browserType\.launch|net::ERR_CONNECTION_REFUSED|Timeout \d+ms exceeded while waiting for event "load"/i.test(message);
    result.failureClass = isEnvironmentLevel ? 'blocked' : 'acceptance';
    result.errors.push(`Browser proof failed: ${message}`);
    result.evidence.diagnostics = diagnostics;
    try {
      const partial = {};
      for (const role of ['teacher', 'student']) {
        if (pages[role]) {
          partial[role] = await pages[role].evaluate(collectInPage);
        }
      }
      result.evidence.partialSnapshots = partial;
      if (pages.teacher) { await pages.teacher.screenshot({ path: path.join(REPORT_DIR, 'teacher-failed.png') }).catch(() => {}); result.evidence.screenshots = { ...(result.evidence.screenshots || {}), teacherFailure: 'teacher-failed.png' }; }
      if (pages.student) { await pages.student.screenshot({ path: path.join(REPORT_DIR, 'student-failed.png') }).catch(() => {}); result.evidence.screenshots = { ...(result.evidence.screenshots || {}), studentFailure: 'student-failed.png' }; }
    } catch { /* diagnostics are best-effort */ }
  } finally {
    for (const role of ['teacher', 'student']) {
      try { if (contexts[role]) await contexts[role].close(); } catch { /* ignore */ }
    }
    try { if (browser) await browser.close(); } catch { /* ignore */ }
    result.finishedAt = new Date().toISOString();
    result.durationMs = Date.now() - startedMs;
    try {
      writeJsonAtomicSync(path.join(REPORT_DIR, 'room-proof.json'), result);
    } catch (error) {
      process.stderr.write(`Could not write room-proof.json: ${error?.message || error}\n`);
    }
  }
}

await run();
process.stdout.write(`${JSON.stringify({ status: result.status, failureClass: result.failureClass, checks: result.checks, failed: result.summary?.failed || [] })}\n`);
process.exitCode = result.status === 'passed' ? 0 : (result.failureClass === 'blocked' ? 2 : 1);
