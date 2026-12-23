/**
 * Local-only LiveKit acceptance harness (time-boxed proof, NOT production acceptance).
 *
 * What it does
 *   1. Downloads the official open-source LiveKit server release into an
 *      untracked OS temp directory and verifies its SHA-256 against the
 *      release checksums.txt.
 *   2. Starts a disposable SFU on 127.0.0.1 with LiveKit's --dev credentials.
 *   3. Seeds a throwaway local MongoDB database whose name contains "test"
 *      using backend/scripts/seed-playwright.cjs (fake accounts only).
 *   4. Starts the local backend with an explicit allow-listed environment and
 *      a preload guard that blocks backend/.env from loading.
 *   5. Builds the frontend against the local backend URL and serves the built
 *      bundle with vite preview on a dedicated loopback port.
 *   6. Creates a live room for the seeded accepted trial session (inside its
 *      join window) and runs room-proof.mjs: two isolated Chromium contexts,
 *      fake camera/microphone devices, real login UI, real LiveRoom UI.
 *   7. Writes sanitized evidence JSON, screenshots and a summary under
 *      reports/acceptance/livekit/<runId>/ and always cleans up processes + DB.
 *
 * This harness never reads or prints backend/.env, never contacts a production
 * service, and never sets LIVEKIT_E2E_VERIFIED=true. A passing run only proves
 * a local loopback SFU + fake-media flow; it does not justify that flag.
 */
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const REPORT_ROOT = path.join(REPO_ROOT, 'reports', 'acceptance', 'livekit');
const TEMP_ROOT = path.join(os.tmpdir(), 'wn-livekit-acceptance');

const LIVEKIT_VERSION = '1.14.1';
const SFU_ASSET = `livekit_${LIVEKIT_VERSION}_windows_amd64.zip`;
const SFU_RELEASE_URL = `https://github.com/livekit/livekit/releases/download/v${LIVEKIT_VERSION}`;
const SFU_SOURCE_PAGE = 'https://github.com/livekit/livekit/releases';
// Documented defaults for `livekit-server --dev`. Not production credentials.
const SFU_DEV_KEY = 'devkey';
const SFU_DEV_SECRET = 'devsecret';
const FIXTURE_PASSWORD = 'Playwright123!';
const FIXTURE_TEACHER_EMAIL = 'e2e.teacher1@example.test';
const FIXTURE_STUDENT_EMAIL = 'e2e.posttrial@example.test';
const ROOM_TITLE = 'Local LiveKit acceptance (fake media)';

const RUN_ID = String(process.env.LIVEKIT_RUN_ID || `local-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`).toLowerCase();
if (!/^[a-z0-9][a-z0-9_-]{2,48}$/.test(RUN_ID)) {
  throw new Error('LIVEKIT_RUN_ID must be 3-49 chars of lowercase letters, digits, "-" or "_".');
}
const DB_NAME = `wn_livekit_${RUN_ID.replace(/-/g, '_')}_test`.slice(0, 60);
if (!/(test)/i.test(DB_NAME) || /wahy_playwright|production|prod/i.test(DB_NAME) || !/^wn_livekit_[a-z0-9_]+_test$/.test(DB_NAME)) {
  throw new Error(`Refusing unsafe local test database name: ${DB_NAME}`);
}
const MONGODB_URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;

const PORTS = {
  backend: Number(process.env.LIVEKIT_BACKEND_PORT || 4317),
  preview: Number(process.env.LIVEKIT_PREVIEW_PORT || 3817),
  sfu: Number(process.env.LIVEKIT_SFU_PORT || 7889),
  rtcTcp: Number(process.env.LIVEKIT_RTC_TCP_PORT || 7890),
  sfuUdp: Number(process.env.LIVEKIT_SFU_UDP_PORT || 7892),
};
for (const [name, port] of Object.entries(PORTS)) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`Invalid port for ${name}: ${port}`);
}
if (new Set(Object.values(PORTS)).size !== Object.values(PORTS).length) throw new Error('All harness ports must be distinct.');
if (Object.values(PORTS).includes(27017)) throw new Error('The harness will not use the MongoDB server port as an application port.');

const REPORT_DIR = path.join(REPORT_ROOT, RUN_ID);
const RUN_TEMP_DIR = path.join(TEMP_ROOT, 'runs', RUN_ID);
const CACHE_DIR = path.join(TEMP_ROOT, 'cache', `v${LIVEKIT_VERSION}`);
const ZIP_PATH = path.join(CACHE_DIR, SFU_ASSET);
const CHECKSUMS_PATH = path.join(CACHE_DIR, 'checksums.txt');
const SFU_EXE = path.join(CACHE_DIR, 'livekit-server.exe');
const BACKEND_URL = `http://127.0.0.1:${PORTS.backend}`;
const FRONTEND_URL = `http://127.0.0.1:${PORTS.preview}`;
const SFU_HTTP_URL = `http://127.0.0.1:${PORTS.sfu}`;
const SFU_WS_URL = `ws://127.0.0.1:${PORTS.sfu}`;

const startedAt = new Date().toISOString();
const startedMs = Date.now();
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

function sanitize(value, max = 700) {
  return String(value ?? '')
    .replace(/([?&](?:access_token|token|invite|ticket|authorization)=)[^&\s"']+/gi, '$1[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(JWT_RE, '[redacted-jwt]')
    .replace(/devsecret/gi, '[local-dev-secret]')
    .replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, 'mongodb://[redacted-uri]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function log(message) {
  process.stdout.write(`[livekit-local ${new Date().toISOString().slice(11, 19)}] ${message}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class BlockedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BlockedError';
  }
}

/* ------------------------------------------------------------------ */
/* Result document (sanitized; no tokens, cookies or secret values).  */
/* ------------------------------------------------------------------ */
const result = {
  schema: 'livekit-local-acceptance/v1',
  runId: RUN_ID,
  status: 'running',
  failureClass: null,
  failureKind: null,
  startedAt,
  finishedAt: null,
  durationMs: null,
  scope: {
    type: 'time-boxed local loopback proof',
    environment: 'local-only',
    productionVerified: false,
    productionAcceptance: false,
    livekitE2eVerifiedFlagSet: false,
    justifiesLivekitE2eVerified: false,
    media: 'Chromium fake camera/microphone devices (synthetic test pattern and tone)',
    warning: 'Passing this local proof does NOT justify setting LIVEKIT_E2E_VERIFIED=true. Production LiveKit Cloud credentials and production acceptance were not used and were not approved in this run.',
  },
  git: {},
  environment: {
    platform: process.platform,
    node: process.version,
    loopbackOnly: true,
    services: {
      sfu: { httpUrl: SFU_HTTP_URL, wsUrl: 'ws://127.0.0.1:<sfu-port>', rtcTcpPort: PORTS.rtcTcp, udpPort: PORTS.sfuUdp, bindsToLoopback: true },
      backend: { url: BACKEND_URL },
      frontend: { url: FRONTEND_URL, servedAs: 'fresh vite build via vite preview' },
    },
    database: { engine: 'local MongoDB', host: '127.0.0.1:27017', name: DB_NAME, containsTest: true },
  },
  sfu: {
    source: 'official open-source LiveKit server release (GitHub)',
    releasePage: SFU_SOURCE_PAGE,
    version: LIVEKIT_VERSION,
    asset: SFU_ASSET,
    releaseUrl: `${SFU_RELEASE_URL}/${SFU_ASSET}`,
    checksumsUrl: `${SFU_RELEASE_URL}/checksums.txt`,
    credentials: 'LiveKit documented --dev defaults; not production credentials',
    sha256VerifiedAgainstOfficialChecksums: false,
    archiveSha256: null,
    binarySha256: null,
    binaryVersionOutput: null,
    tempCacheDir: 'OS temp dir (untracked)',
  },
  fixtures: {
    seedScript: 'backend/scripts/seed-playwright.cjs',
    seedResetsIsolatedTestDatabase: true,
    teacher: { email: FIXTURE_TEACHER_EMAIL, fakeAccount: true },
    student: { email: FIXTURE_STUDENT_EMAIL, fakeAccount: true },
    password: 'fake fixture password from seed-playwright.cjs (not recorded here)',
    bookedSession: null,
    joinWindow: null,
  },
  room: null,
  stages: [],
  checks: {},
  proofPassed: false,
  blockers: [],
  errors: [],
  cleanup: {
    servicesStopped: { roomProof: null, frontend: null, backend: null, sfu: null },
    databaseDropped: null,
    portsReleased: null,
    cleanupErrors: [],
  },
  roomProofFile: 'room-proof.json',
  screenshots: [],
  summaryFile: 'SUMMARY.md',
  resultFile: 'result.json',
};

/* ------------------------------------------------------------------ */
/* Small utilities.                                                    */
/* ------------------------------------------------------------------ */
const ENV_PASSTHROUGH = new Set([
  'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  'SYSTEMDRIVE', 'PROGRAMFILES', 'PROGRAMW6432', 'PROGRAMFILES(X86)',
]);

/** Build a clean environment: only OS essentials plus caller-provided keys. */
function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase();
    if (value !== undefined && ENV_PASSTHROUGH.has(upper) && env[upper] === undefined) env[upper] = value;
  }
  return { ...env, ...extra };
}

async function stage(name, fn) {
  const started = Date.now();
  log(`stage: ${name}`);
  try {
    const detail = await fn();
    result.stages.push({ name, status: 'ok', durationMs: Date.now() - started, ...(detail !== undefined ? { detail } : {}) });
    log(`stage ok: ${name} (${Date.now() - started}ms)`);
    return detail;
  } catch (error) {
    result.stages.push({ name, status: 'failed', durationMs: Date.now() - started, error: sanitize(error?.message || error) });
    log(`stage failed: ${name}: ${sanitize(error?.message || error, 300)}`);
    throw error;
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readTail(filePath, maxChars = 1500) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return sanitize(content.slice(-8000), maxChars);
  } catch {
    return '';
  }
}

function writeJson(filePath, data) {
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

function gitInfo() {
  try {
    const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 8000 }).stdout.trim();
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 8000 }).stdout.trim();
    return { branch, head };
  } catch {
    return { branch: null, head: null };
  }
}

/* ------------------------------------------------------------------ */
/* Port checks.                                                        */
/* ------------------------------------------------------------------ */
function tcpPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (free) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(800);
    socket.once('connect', () => finish(false));
    socket.once('timeout', () => finish(true));
    socket.once('error', () => finish(true));
  });
}

function udpPortBindable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { socket.close(); } catch { /* ignore */ }
      resolve(ok);
    };
    socket.once('error', () => finish(false));
    socket.once('listening', () => finish(true));
    try { socket.bind({ address: host, port, exclusive: true }); } catch { finish(false); }
  });
}

async function collectPortStatus() {
  const tcp = {};
  for (const [name, port] of [['backend', PORTS.backend], ['preview', PORTS.preview], ['sfuHttp', PORTS.sfu], ['sfuRtcTcp', PORTS.rtcTcp]]) {
    tcp[`${name}:${port}`] = (await tcpPortFree(port)) ? 'free' : 'in_use';
  }
  const udp = { [`sfuUdp:${PORTS.sfuUdp}`]: (await udpPortBindable(PORTS.sfuUdp)) ? 'free' : 'in_use' };
  return { ...tcp, ...udp };
}

/* ------------------------------------------------------------------ */
/* HTTP readiness + small API helper.                                  */
/* ------------------------------------------------------------------ */
async function waitForHttp(url, { timeoutMs = 45000, check, label }) {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' });
      if (await check(response)) return true;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error?.cause?.code || error?.name || 'fetch failed';
    }
    await sleep(450);
  }
  throw new BlockedError(`${label} did not become ready at ${url} within ${Math.round(timeoutMs / 1000)}s (${last}).`);
}

async function apiRequest(url, { method = 'GET', body, token } = {}) {
  const headers = { Origin: FRONTEND_URL, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, json };
}

/* ------------------------------------------------------------------ */
/* Process management.                                                 */
/* ------------------------------------------------------------------ */
function startService(name, command, args, { cwd, env, logPath }) {
  const fd = fs.openSync(logPath, 'a');
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true });
  fs.closeSync(fd);
  const proc = { name, child, pid: child.pid, logPath, exitCode: null, signal: null, spawnError: null };
  child.on('exit', (code, signal) => { proc.exitCode = code; proc.signal = signal; });
  child.on('error', (error) => { proc.spawnError = error.message; });
  return proc;
}

async function stopService(proc) {
  if (!proc) return true;
  if (proc.exitCode !== null) return true;
  if (!proc.pid) return true;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  } else {
    try { proc.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline && proc.exitCode === null) await sleep(150);
  if (proc.exitCode === null && process.platform !== 'win32') {
    try { proc.child.kill('SIGKILL'); } catch { /* ignore */ }
    await sleep(500);
  }
  return proc.exitCode !== null;
}

async function waitForExit(proc, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && proc.exitCode === null) await sleep(250);
  return proc.exitCode !== null;
}

const runningProcesses = new Map();

async function stopAllServices(reason) {
  const order = ['roomProof', 'frontend', 'backend', 'sfu'];
  for (const key of order) {
    const proc = runningProcesses.get(key);
    if (!proc) { result.cleanup.servicesStopped[key] = null; continue; }
    const stopped = await stopService(proc);
    result.cleanup.servicesStopped[key] = stopped;
    if (!stopped) {
      result.cleanup.cleanupErrors.push(`Could not confirm ${key} (pid ${proc.pid}) stopped during ${reason}.`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Database cleanup (only the validated throwaway test database).      */
/* ------------------------------------------------------------------ */
function dropTestDatabase() {
  const code = `
    const path = require('node:path');
    const mongoose = require(path.join(process.env.BACKEND_DIR, 'node_modules', 'mongoose'));
    (async () => {
      const uri = process.env.MONGODB_URI;
      const parsed = new URL(uri);
      const dbName = decodeURIComponent(parsed.pathname.replace(/^\\//, ''));
      const allowedHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      if (!allowedHost || !/^wn_livekit_[a-z0-9_]+_test$/.test(dbName) || !/test/i.test(dbName) || /wahy_playwright|prod/i.test(dbName)) {
        throw new Error('Refusing to drop an unexpected database name');
      }
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
      if (mongoose.connection.name !== dbName) throw new Error('Connected database name mismatch');
      await mongoose.connection.dropDatabase();
      const listed = await mongoose.connection.db.admin().listDatabases();
      const stillExists = listed.databases.some((entry) => entry.name === dbName);
      await mongoose.disconnect();
      if (stillExists) throw new Error('Database still exists after drop');
      console.log('DROPPED_TEST_DATABASE ' + dbName);
    })().catch(async (error) => {
      try { await mongoose.disconnect(); } catch {}
      console.error(String(error && error.message ? error.message : error));
      process.exit(1);
    });
  `;
  const run = spawnSync(process.execPath, ['-e', code], {
    cwd: REPO_ROOT,
    env: cleanEnv({ BACKEND_DIR, MONGODB_URI }),
    encoding: 'utf8',
    timeout: 40000,
    windowsHide: true,
  });
  return {
    ok: run.status === 0 && String(run.stdout || '').includes('DROPPED_TEST_DATABASE'),
    output: sanitize(`${run.stdout || ''} ${run.stderr || ''}`, 300),
  };
}

/* ------------------------------------------------------------------ */
/* Download + verify + extract LiveKit server.                         */
/* ------------------------------------------------------------------ */
async function fetchToFile(url, dest, timeoutMs) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'wn-livekit-local-acceptance/1.0' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 16) throw new Error('downloaded file unexpectedly small');
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.part-${process.pid}`;
      await fsp.writeFile(tmp, buffer);
      await fsp.rename(tmp, dest);
      return buffer.length;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(1200);
    }
  }
  throw new BlockedError(`Could not download ${url}: ${sanitize(lastError?.message || lastError, 200)}`);
}

async function ensureOfficialSfuBinary() {
  await fsp.mkdir(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(CHECKSUMS_PATH)) {
    log('downloading official LiveKit checksums.txt');
    await fetchToFile(`${SFU_RELEASE_URL}/checksums.txt`, CHECKSUMS_PATH, 60000);
  }
  const checksumsText = await fsp.readFile(CHECKSUMS_PATH, 'utf8');
  const expectedLine = checksumsText.split(/\r?\n/).find((line) => line.trim().endsWith(` ${SFU_ASSET}`));
  const expectedSha = expectedLine ? expectedLine.trim().split(/\s+/)[0].toLowerCase() : null;
  if (!expectedSha || !/^[a-f0-9]{64}$/.test(expectedSha)) {
    throw new BlockedError('Official checksums.txt did not contain an entry for the expected LiveKit Windows asset.');
  }
  if (!fs.existsSync(ZIP_PATH)) {
    log(`downloading official LiveKit server ${LIVEKIT_VERSION} (${SFU_ASSET})`);
    await fetchToFile(`${SFU_RELEASE_URL}/${SFU_ASSET}`, ZIP_PATH, 180000);
  }
  const actualSha = sha256File(ZIP_PATH);
  if (actualSha !== expectedSha) {
    throw new BlockedError(`LiveKit archive SHA-256 mismatch (expected ${expectedSha.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…); refusing to execute it.`);
  }
  result.sfu.sha256VerifiedAgainstOfficialChecksums = true;
  result.sfu.archiveSha256 = actualSha;

  if (!fs.existsSync(SFU_EXE)) {
    log('extracting LiveKit server into untracked temp cache');
    const tar = spawnSync('tar.exe', ['-xf', ZIP_PATH, '-C', CACHE_DIR], { windowsHide: true, encoding: 'utf8', timeout: 60000 });
    if (tar.status !== 0 || !fs.existsSync(SFU_EXE)) {
      const ps = spawnSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Expand-Archive -LiteralPath '${ZIP_PATH.replace(/'/g, "''")}' -DestinationPath '${CACHE_DIR.replace(/'/g, "''")}' -Force`,
      ], { windowsHide: true, encoding: 'utf8', timeout: 90000 });
      if (ps.status !== 0 || !fs.existsSync(SFU_EXE)) {
        throw new BlockedError('Could not extract the LiveKit server archive into the temp cache.');
      }
    }
  }
  const versionRun = spawnSync(SFU_EXE, ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  const versionOutput = sanitize(`${versionRun.stdout || ''}${versionRun.stderr || ''}`, 120);
  if (versionRun.status !== 0 || !versionOutput.includes(LIVEKIT_VERSION)) {
    throw new BlockedError(`Downloaded LiveKit binary did not report expected version ${LIVEKIT_VERSION}: ${versionOutput || versionRun.error?.message || 'no output'}`);
  }
  result.sfu.binaryVersionOutput = versionOutput;
  result.sfu.binarySha256 = sha256File(SFU_EXE);
  return { exePath: SFU_EXE, versionOutput };
}

/* ------------------------------------------------------------------ */
/* Fixture lookup in the isolated test DB (IDs are not persisted).     */
/* ------------------------------------------------------------------ */
function resolveFixtureSession() {
  const code = `
    const path = require('node:path');
    const mongoose = require(path.join(process.env.BACKEND_DIR, 'node_modules', 'mongoose'));
    (async () => {
      await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
      const dbName = mongoose.connection.name;
      if (!/^wn_livekit_[a-z0-9_]+_test$/.test(dbName)) throw new Error('Unexpected fixture database');
      const User = require(path.join(process.env.BACKEND_DIR, 'models', 'User'));
      const Teacher = require(path.join(process.env.BACKEND_DIR, 'models', 'Teacher'));
      const Session = require(path.join(process.env.BACKEND_DIR, 'models', 'Session'));
      const teacherUser = await User.findOne({ email: process.env.FIXTURE_TEACHER_EMAIL }).lean();
      const studentUser = await User.findOne({ email: process.env.FIXTURE_STUDENT_EMAIL }).lean();
      if (!teacherUser || !studentUser) throw new Error('Seeded teacher/student fixtures not found');
      const teacherProfile = await Teacher.findOne({ user: teacherUser._id }).lean();
      if (!teacherProfile) throw new Error('Seeded teacher profile not found');
      const session = await Session.findOne({ student: studentUser._id, teacher: teacherProfile._id, status: 'accepted', type: 'trial' })
        .sort({ scheduledAt: -1 }).lean();
      if (!session) throw new Error('Seeded accepted trial session not found');
      const output = {
        bookedSessionId: String(session._id),
        sessionStatus: session.status,
        sessionType: session.type,
        scheduledAt: new Date(session.scheduledAt).toISOString(),
        durationMinutes: Number(session.duration || 60),
        teacherOwnsSession: true,
        teacherUserId: String(teacherUser._id),
        studentUserId: String(studentUser._id),
        teacherName: teacherUser.name,
        studentName: studentUser.name,
        teacherRole: teacherUser.role,
        studentRole: studentUser.role,
      };
      await mongoose.disconnect();
      console.log(JSON.stringify(output));
    })().catch(async (error) => {
      try { await mongoose.disconnect(); } catch {}
      console.error(String(error && error.message ? error.message : error));
      process.exit(1);
    });
  `;
  const run = spawnSync(process.execPath, ['-e', code], {
    cwd: REPO_ROOT,
    env: cleanEnv({
      BACKEND_DIR,
      MONGODB_URI,
      FIXTURE_TEACHER_EMAIL,
      FIXTURE_STUDENT_EMAIL,
    }),
    encoding: 'utf8',
    timeout: 40000,
    windowsHide: true,
  });
  if (run.status !== 0) {
    throw new BlockedError(`Could not resolve seeded session fixture: ${sanitize(run.stderr || run.stdout || 'unknown error', 300)}`);
  }
  try {
    return JSON.parse(String(run.stdout).trim().split(/\r?\n/).filter(Boolean).pop());
  } catch {
    throw new BlockedError('Fixture resolver returned unreadable output.');
  }
}

/* ------------------------------------------------------------------ */
/* Summary writer.                                                     */
/* ------------------------------------------------------------------ */
function writeSummary() {
  const proof = result.roomProof || null;
  const checks = proof?.checks || result.checks || {};
  const lines = [];
  lines.push(`# LiveKit local proof — ${RUN_ID}`);
  lines.push('');
  lines.push(`- Status: **${String(result.status).toUpperCase()}**${result.failureKind ? ` (${result.failureKind})` : ''}`);
  lines.push(`- Started: ${result.startedAt}`);
  lines.push(`- Finished: ${result.finishedAt || 'n/a'}`);
  lines.push(`- Branch/HEAD: \`${result.git.branch || 'n/a'}\` / \`${result.git.head || 'n/a'}\``);
  lines.push('');
  lines.push('## Scope warning');
  lines.push('');
  lines.push('This is a **time-boxed local loopback proof only**: an official open-source LiveKit server run with `--dev` credentials, a throwaway local test database seeded with fake accounts, and Chromium fake camera/microphone devices. It does **not** verify LiveKit Cloud, production credentials, TURN/NAT traversal, real devices, bandwidth, capacity, mobile apps or production accounts.');
  lines.push('');
  lines.push('> Passing this run does **not** justify setting `LIVEKIT_E2E_VERIFIED=true`.');
  lines.push('');
  lines.push('## Services');
  lines.push('');
  lines.push(`- SFU: LiveKit server ${LIVEKIT_VERSION} at \`${SFU_HTTP_URL}\`, RTC TCP \`${PORTS.rtcTcp}\`, UDP \`${PORTS.sfuUdp}\`, bind \`127.0.0.1\` (verified SHA-256: ${result.sfu.sha256VerifiedAgainstOfficialChecksums ? 'yes' : 'no'})`);
  lines.push(`- Backend: \`${BACKEND_URL}\` (fresh local process, explicit env, \`backend/.env\` blocked by preload guard)`);
  lines.push(`- Frontend: \`${FRONTEND_URL}\` (fresh \`vite build\` served by \`vite preview\`)`);
  lines.push(`- Database: \`${DB_NAME}\` on \`127.0.0.1:27017\` (dropped after run: ${result.cleanup.databaseDropped === true ? 'yes' : result.cleanup.databaseDropped === false ? 'NO' : 'unknown'})`);
  if (result.room) lines.push(`- Room: \`${result.room.roomId}\` — ${result.room.title}`);
  lines.push('');
  lines.push('## Checks');
  lines.push('');
  lines.push('| Check | Result |');
  lines.push('|---|---|');
  for (const [name, value] of Object.entries(checks)) lines.push(`| ${name} | ${value ? 'PASS' : 'FAIL'} |`);
  if (!Object.keys(checks).length) lines.push('| (no room proof checks recorded) | FAIL |');
  lines.push('');
  lines.push('## Evidence');
  lines.push('');
  lines.push('- [result.json](result.json) — sanitized run summary + embedded room proof');
  lines.push('- [room-proof.json](room-proof.json) — raw sanitized browser/SFU evidence (WebRTC stats, DOM video state, WebSocket origin/path only)');
  for (const shot of result.screenshots) lines.push(`- [${shot}](${shot}) — screenshot (fake accounts + synthetic media)`);
  lines.push('');
  if (result.errors?.length || result.blockers?.length) {
    lines.push('## Errors / blockers');
    lines.push('');
    for (const entry of [...(result.blockers || []), ...(result.errors || [])]) lines.push(`- ${entry}`);
    lines.push('');
  }
  if (proof?.summary) {
    lines.push(`Room proof checks passed: **${proof.summary.passed}/${proof.summary.total}**${proof.summary.failed?.length ? ` — failed: ${proof.summary.failed.join(', ')}` : ''}`);
    lines.push('');
  }
  const md = `${lines.join('\n')}\n`;
  fs.writeFileSync(path.join(REPORT_DIR, 'SUMMARY.md'), md, 'utf8');
}

/* ------------------------------------------------------------------ */
/* Main run.                                                           */
/* ------------------------------------------------------------------ */
let backendProc = null;
let previewProc = null;
let sfuProc = null;
let proofProc = null;
let browserExecutable = null;
let exitCode;

async function main() {
  await fsp.rm(REPORT_DIR, { recursive: true, force: true });
  await fsp.mkdir(REPORT_DIR, { recursive: true });
  await fsp.rm(RUN_TEMP_DIR, { recursive: true, force: true });
  await fsp.mkdir(RUN_TEMP_DIR, { recursive: true });
  result.git = gitInfo();
  result.cleanup.portsBeforeStart = await collectPortStatus();
  result.cleanup.portsBeforeStartDetail = JSON.stringify(result.cleanup.portsBeforeStart);

  // --- Preconditions -----------------------------------------------------------------
  await stage('preconditions', async () => {
    const busy = Object.entries(result.cleanup.portsBeforeStart).filter(([, state]) => state !== 'free').map(([key]) => key);
    if (busy.length) throw new BlockedError(`Required loopback ports are already in use: ${busy.join(', ')}. Choose different ports via LIVEKIT_*_PORT env vars.`);
    const browserProbe = spawnSync(process.execPath, ['-e', "const fs=require('node:fs');const p=require('playwright').chromium.executablePath();if(!fs.existsSync(p)){process.exit(3)}console.log(p)"], {
      cwd: REPO_ROOT, encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
    if (browserProbe.status !== 0) throw new BlockedError('Playwright Chromium executable is not installed; run "npx playwright install chromium" and retry.');
    browserExecutable = String(browserProbe.stdout || '').trim();
    if (process.platform !== 'win32') throw new BlockedError(`This harness currently supports Windows only (platform=${process.platform}); official LiveKit ${SFU_ASSET} is the Windows asset.`);
    return 'loopback ports free; Playwright Chromium present';
  });

  // --- Download + verify SFU ---------------------------------------------------------
  const sfuBinary = await stage('download-and-verify-livekit', async () => ensureOfficialSfuBinary());

  // --- Fresh frontend build ----------------------------------------------------------
  await stage('build-frontend', async () => {
    const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const run = spawnSync(process.execPath, [viteBin, 'build'], {
      cwd: REPO_ROOT,
      env: cleanEnv({ VITE_API_BASE_URL: BACKEND_URL }),
      encoding: 'utf8',
      timeout: 300000,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    });
    await fsp.writeFile(path.join(RUN_TEMP_DIR, 'frontend-build.log'), `${run.stdout || ''}\n${run.stderr || ''}`, 'utf8');
    if (run.status !== 0) {
      throw new BlockedError(`Frontend build failed (exit ${run.status}): ${sanitize((run.stderr || run.stdout || run.error?.message || '').slice(-900), 500)}`);
    }
    const builtIndex = path.join(REPO_ROOT, 'dist', 'index.html');
    if (!fs.existsSync(builtIndex)) throw new BlockedError('Frontend build completed without dist/index.html.');
    return { exitCode: 0, builtAgainstBackendUrl: BACKEND_URL, bundleEntryMtime: fs.statSync(builtIndex).mtime.toISOString() };
  });

  // --- Seed isolated test DB ---------------------------------------------------------
  await stage('seed-isolated-test-database', async () => {
    const seed = spawnSync(process.execPath, [path.join('scripts', 'seed-playwright.cjs')], {
      cwd: BACKEND_DIR,
      env: cleanEnv({ NODE_ENV: 'test', MONGODB_URI }),
      encoding: 'utf8',
      timeout: 180000,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
    await fsp.writeFile(path.join(RUN_TEMP_DIR, 'seed.log'), `${seed.stdout || ''}\n${seed.stderr || ''}`, 'utf8');
    if (seed.status !== 0) {
      throw new BlockedError(`Seed failed (exit ${seed.status}): ${sanitize((seed.stderr || seed.stdout || seed.error?.message || '').slice(-900), 500)}`);
    }
    return { exitCode: 0, database: DB_NAME };
  });

  // --- Resolve booked session + verify join window -----------------------------------
  const fixture = await stage('resolve-booked-session', async () => {
    const resolved = resolveFixtureSession();
    const now = Date.now();
    const scheduledMs = new Date(resolved.scheduledAt).getTime();
    const opensAtMs = scheduledMs - 30 * 60 * 1000;
    const closesAtMs = scheduledMs + (resolved.durationMinutes + 60) * 60 * 1000;
    const within = now >= opensAtMs && now <= closesAtMs;
    if (!within) throw new BlockedError('Seeded accepted trial session is outside its LiveKit join window.');
    result.fixtures.bookedSession = {
      role: 'seeded accepted trial session',
      status: resolved.sessionStatus,
      type: resolved.sessionType,
      scheduledAt: resolved.scheduledAt,
      durationMinutes: resolved.durationMinutes,
      teacherOwnsSession: resolved.teacherOwnsSession,
      sessionIdDigest: crypto.createHash('sha256').update(resolved.bookedSessionId).digest('hex').slice(0, 12),
    };
    result.fixtures.joinWindow = {
      opensAt: new Date(opensAtMs).toISOString(),
      closesAt: new Date(closesAtMs).toISOString(),
      checkedAt: new Date(now).toISOString(),
      within: true,
    };
    return resolved;
  });

  // --- Start SFU ---------------------------------------------------------------------
  sfuProc = startService('sfu', sfuBinary.exePath, [
    '--dev',
    // LiveKit 1.14's --dev placeholder secret is not "devsecret" anymore, so
    // pass the documented devkey/devsecret pair explicitly to keep the SFU and
    // backend token issuer in sync. Node's argv passing preserves the space.
    '--keys', `${SFU_DEV_KEY}: ${SFU_DEV_SECRET}`,
    '--bind', '127.0.0.1',
    '--node-ip', '127.0.0.1',
    '--port', String(PORTS.sfu),
    '--rtc.tcp_port', String(PORTS.rtcTcp),
    '--udp-port', String(PORTS.sfuUdp),
    '--rtc.enable_loopback_candidate',
  ], {
    cwd: CACHE_DIR,
    env: cleanEnv({}),
    logPath: path.join(RUN_TEMP_DIR, 'sfu.log'),
  });
  runningProcesses.set('sfu', sfuProc);
  await stage('start-livekit-sfu', async () => {
    await waitForHttp(`${SFU_HTTP_URL}/`, {
      timeoutMs: 30000,
      label: 'LiveKit SFU',
      check: async (response) => response.status === 200 && (await response.text()).includes('OK'),
    });
    return { httpOk: true, port: PORTS.sfu, rtcTcpPort: PORTS.rtcTcp, udpPort: PORTS.sfuUdp, boundTo: '127.0.0.1' };
  });

  // --- Start backend -----------------------------------------------------------------
  const backendEnv = cleanEnv({
    NODE_ENV: 'test',
    PORT: String(PORTS.backend),
    MONGODB_URI,
    FRONTEND_URL,
    SITE_URL: FRONTEND_URL,
    ALLOWED_ORIGINS: `${FRONTEND_URL},http://localhost:${PORTS.preview}`,
    JWT_SECRET: crypto.randomBytes(48).toString('hex'),
    JWT_REFRESH_SECRET: crypto.randomBytes(48).toString('hex'),
    JWT_EXPIRES_IN: '30m',
    JWT_REFRESH_EXPIRES_IN: '1d',
    LIVEKIT_API_KEY: SFU_DEV_KEY,
    LIVEKIT_API_SECRET: SFU_DEV_SECRET,
    LIVEKIT_URL: SFU_WS_URL,
    LIVEKIT_E2E_VERIFIED: 'false',
    ENABLE_IN_PROCESS_SCHEDULER: 'false',
    ALLOW_VERCEL_PREVIEW_ORIGINS: 'false',
    LIVEKIT_ACCEPTANCE_BLOCK_DOTENV: '1',
    LIVEKIT_ACCEPTANCE_BACKEND_DIR: BACKEND_DIR,
    FILE_STORAGE_DRIVER: 'local',
    MANUAL_PAYMENT_ENABLED: 'false',
    PAYMOB_ENABLED: 'false',
  });
  backendProc = startService('backend', process.execPath, [
    '-r', path.join(SCRIPT_DIR, 'no-dotenv.cjs'),
    path.join('server.js'),
  ], {
    cwd: BACKEND_DIR,
    env: backendEnv,
    logPath: path.join(RUN_TEMP_DIR, 'backend.log'),
  });
  runningProcesses.set('backend', backendProc);
  await stage('start-backend', async () => {
    await waitForHttp(`${BACKEND_URL}/api/health`, {
      timeoutMs: 60000,
      label: 'local backend',
      check: async (response) => response.status === 200,
    });
    const liveStatus = await apiRequest(`${BACKEND_URL}/api/live/status`);
    if (liveStatus.status !== 200 || liveStatus.json?.configured !== true) {
      throw new BlockedError(`Local backend does not report LiveKit configured at ${SFU_WS_URL} (status ${liveStatus.status}).`);
    }
    return { healthOk: true, livekitConfiguredInBackend: true, dotenvBlocked: true, port: PORTS.backend };
  });

  // --- Start built frontend preview --------------------------------------------------
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  previewProc = startService('frontend', process.execPath, [
    viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORTS.preview), '--strictPort',
  ], {
    cwd: REPO_ROOT,
    env: cleanEnv({}),
    logPath: path.join(RUN_TEMP_DIR, 'frontend-preview.log'),
  });
  runningProcesses.set('frontend', previewProc);
  await stage('start-built-frontend', async () => {
    await waitForHttp(`${FRONTEND_URL}/ar/login`, {
      timeoutMs: 45000,
      label: 'built frontend preview',
      check: async (response) => {
        if (response.status !== 200) return false;
        const html = await response.text();
        return html.includes('<div id="root">');
      },
    });
    return { httpOk: true, port: PORTS.preview, apiBaseBakedAtBuild: BACKEND_URL };
  });

  // --- Create a live room for the seeded booked session via the local API -------------
  const room = await stage('create-live-room-via-local-api', async () => {
    const login = await apiRequest(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      body: { email: FIXTURE_TEACHER_EMAIL, password: FIXTURE_PASSWORD },
    });
    if (login.status !== 200 || !login.json?.accessToken) {
      throw new BlockedError(`Local fixture teacher API login failed (HTTP ${login.status}).`);
    }
    const created = await apiRequest(`${BACKEND_URL}/api/live/sessions`, {
      method: 'POST',
      token: login.json.accessToken,
      body: {
        title: ROOM_TITLE,
        description: 'Local-only loopback proof with fake accounts and fake media; not production acceptance.',
        subject: 'quran',
        sessionId: fixture.bookedSessionId,
      },
    });
    if ((created.status !== 201 && created.status !== 200) || !created.json?.roomId) {
      throw new BlockedError(`Could not create live room for seeded booked session (HTTP ${created.status}: ${sanitize(created.json?.message || created.json?.error || 'no roomId', 200)}).`);
    }
    result.room = {
      roomId: String(created.json.roomId),
      title: ROOM_TITLE,
      createdVia: 'POST /api/live/sessions by authenticated seeded teacher for the seeded accepted trial session',
      httpStatus: created.status,
      canManage: created.json.canManage === true,
      usesFakeFixtures: true,
    };
    return result.room;
  });

  // --- Two-context browser proof -----------------------------------------------------
  const proofLogPath = path.join(RUN_TEMP_DIR, 'room-proof.log');
  proofProc = startService('roomProof', process.execPath, [path.join(SCRIPT_DIR, 'room-proof.mjs')], {
    cwd: REPO_ROOT,
    env: cleanEnv({
      LIVEKIT_E2E_FRONTEND_URL: FRONTEND_URL,
      LIVEKIT_E2E_BACKEND_URL: BACKEND_URL,
      LIVEKIT_E2E_SFU_URL: SFU_WS_URL,
      LIVEKIT_E2E_SFU_HTTP_URL: SFU_HTTP_URL,
      LIVEKIT_E2E_REPORT_DIR: REPORT_DIR,
      LIVEKIT_E2E_RUN_ID: RUN_ID,
      LIVEKIT_E2E_REPO_ROOT: REPO_ROOT,
      LIVEKIT_E2E_ROOM_ID: room.roomId,
      LIVEKIT_E2E_ROOM_TITLE: ROOM_TITLE,
      LIVEKIT_E2E_TEACHER_EMAIL: FIXTURE_TEACHER_EMAIL,
      LIVEKIT_E2E_TEACHER_NAME: fixture.teacherName,
      LIVEKIT_E2E_STUDENT_EMAIL: FIXTURE_STUDENT_EMAIL,
      LIVEKIT_E2E_STUDENT_NAME: fixture.studentName,
      LIVEKIT_E2E_SFU_API_KEY: SFU_DEV_KEY,
      LIVEKIT_E2E_SFU_API_SECRET: SFU_DEV_SECRET,
      LIVEKIT_E2E_BROWSER_EXECUTABLE: browserExecutable,
      LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN: process.env.LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN === '1' ? '1' : '',
      TEMP: RUN_TEMP_DIR,
      TMP: RUN_TEMP_DIR,
      LOCALAPPDATA: process.env.LOCALAPPDATA || '',
      USERPROFILE: process.env.USERPROFILE || '',
    }),
    logPath: proofLogPath,
  });
  runningProcesses.set('roomProof', proofProc);

  await stage('two-context-browser-proof', async () => {
    const finished = await waitForExit(proofProc, 300000);
    if (!finished) {
      await stopService(proofProc);
      throw new BlockedError('The two-context browser proof exceeded its 300s time budget and was stopped.');
    }
    result.stages.push({ name: 'room-proof-exit', exitCode: proofProc.exitCode, logTail: proofProc.exitCode === 0 ? undefined : readTail(proofLogPath, 500) });
    const proofPath = path.join(REPORT_DIR, 'room-proof.json');
    if (!fs.existsSync(proofPath)) {
      throw new BlockedError(`Browser proof exited (${proofProc.exitCode}) without writing room-proof.json: ${readTail(proofLogPath, 400)}`);
    }
    const proof = JSON.parse(await fsp.readFile(proofPath, 'utf8'));
    result.roomProof = proof;
    result.checks = proof.checks || {};
    result.screenshots = Object.values(proof.evidence?.screenshots || {}).filter((name) => typeof name === 'string' && fs.existsSync(path.join(REPORT_DIR, name)));
    if (proof.status === 'passed' && proofProc.exitCode === 0) {
      result.proofPassed = true;
      return { status: 'passed', checks: proof.summary };
    }
    const error = new Error(`Two-context browser proof did not pass: ${(proof.summary?.failed || []).join(', ') || proof.errors?.join('; ') || 'unknown failure'}`);
    error.name = proof.failureClass === 'blocked' ? 'BlockedError' : 'AcceptanceError';
    throw error;
  });
}

try {
  await main();
  result.status = 'passed';
  result.failureClass = null;
} catch (error) {
  const message = sanitize(error?.message || error);
  const blocked = error instanceof BlockedError || error?.name === 'BlockedError';
  result.status = blocked ? 'blocked' : 'failed';
  result.failureClass = blocked ? 'infrastructure' : 'acceptance';
  result.failureKind = error?.name || 'error';
  if (blocked) result.blockers.push(message); else result.errors.push(message);
  if (proofProc && proofProc.exitCode === null) result.blockers.push('Browser proof process did not exit cleanly.');
  if (!blocked) {
    result.serviceLogTails = {
      backend: readTail(path.join(RUN_TEMP_DIR, 'backend.log'), 500),
      frontend: readTail(path.join(RUN_TEMP_DIR, 'frontend-preview.log'), 500),
      sfu: readTail(path.join(RUN_TEMP_DIR, 'sfu.log'), 500),
      roomProof: readTail(path.join(RUN_TEMP_DIR, 'room-proof.log'), 500),
    };
  }
} finally {
  log('cleaning up: stopping child processes');
  await stopAllServices('final cleanup');
  runningProcesses.clear();
  log('cleaning up: dropping isolated test database');
  const dropped = dropTestDatabase();
  result.cleanup.databaseDropped = dropped.ok;
  if (!dropped.ok) result.cleanup.cleanupErrors.push(`Test database cleanup failed: ${dropped.output || 'unknown error'}`);
  await sleep(600);
  result.cleanup.portsAfterCleanup = await collectPortStatus();
  result.cleanup.portsAfterCleanupDetail = JSON.stringify(result.cleanup.portsAfterCleanup);
  const busyAfter = Object.entries(result.cleanup.portsAfterCleanup).filter(([, state]) => state !== 'free').map(([key]) => key);
  result.cleanup.portsReleased = busyAfter.length === 0;
  if (busyAfter.length) result.cleanup.cleanupErrors.push(`Ports still in use after cleanup: ${busyAfter.join(', ')}`);

  const cleanupFailed = result.cleanup.cleanupErrors.length > 0;
  if (result.status === 'passed' && cleanupFailed) {
    result.status = 'failed';
    result.failureClass = 'infrastructure';
    result.failureKind = 'cleanup_failed';
    result.errors.push(...result.cleanup.cleanupErrors);
  } else if (result.status === 'passed' && !result.cleanup.databaseDropped) {
    result.status = 'failed';
    result.failureClass = 'infrastructure';
    result.failureKind = 'cleanup_failed';
    result.errors.push('Test database was not confirmed dropped after the run.');
  }

  result.finishedAt = new Date().toISOString();
  result.durationMs = Date.now() - startedMs;
  result.cleanup.tempRunLogs = 'kept under OS temp dir (untracked)';
  try {
    writeJson(path.join(REPORT_DIR, 'result.json'), result);
    writeJson(path.join(REPORT_ROOT, 'latest.json'), {
      runId: RUN_ID,
      status: result.status,
      proofPassed: result.proofPassed,
      failureClass: result.failureClass,
      failureKind: result.failureKind,
      finishedAt: result.finishedAt,
      resultPath: `reports/acceptance/livekit/${RUN_ID}/result.json`,
      summaryPath: `reports/acceptance/livekit/${RUN_ID}/SUMMARY.md`,
      note: 'Local loopback proof only. Never justifies LIVEKIT_E2E_VERIFIED=true.',
    });
    writeSummary();
  } catch (error) {
    process.stderr.write(`Could not write evidence files: ${error?.message || error}\n`);
    if (result.status === 'passed') result.status = 'failed';
  }
  exitCode = result.status === 'passed' ? 0 : (result.status === 'blocked' ? 2 : 1);
  log(`done: status=${result.status} proofPassed=${result.proofPassed} evidence=reports/acceptance/livekit/${RUN_ID}/result.json`);
}

process.exit(exitCode);
