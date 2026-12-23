# LiveKit local acceptance harness (time-boxed loopback proof)

This folder contains a repeatable, **local-only** proof that the app's real `LiveRoom` UI can connect two isolated browser participants to a real LiveKit SFU running on loopback, publish camera tracks, and render each other's video.

> **Scope warning**
> This is **not** production acceptance. It runs an official open-source LiveKit server with documented dev credentials, a disposable local test database seeded with fake accounts, and Chromium fake camera/microphone devices.
>
> A passing run does **not** justify setting `LIVEKIT_E2E_VERIFIED=true`, does not verify LiveKit Cloud, and does not use production credentials, production databases or production accounts.

## Files

| File | Purpose |
|---|---|
| `run-local.mjs` | Orchestrator: verifies the official LiveKit binary, builds/serves the frontend, seeds an isolated test DB, starts backend + SFU, creates the room, runs the browser proof, writes evidence, always cleans up. |
| `room-proof.mjs` | Playwright proof using two separate Chromium contexts, fake media devices and the actual login + `LiveRoom` UI. Writes `room-proof.json` and screenshots. |
| `no-dotenv.cjs` | Preload guard (`node -r`) that makes `dotenv.config()` a no-op inside the local backend process so `backend/.env` is never loaded. |
| `README.md` | This runbook. |

Evidence is written to `reports/acceptance/livekit/<runId>/`; `reports/acceptance/livekit/latest.json` points at the most recent run. The downloaded SFU binary and raw service logs stay under the OS temp dir (`%TEMP%\wn-livekit-acceptance\`) which is untracked.

## Requirements

- Windows host with Node.js 22+ (the checkout's `engines.node` is 22.x; verified here with Node 24.21.0).
- Local MongoDB reachable at `127.0.0.1:27017` (only a throwaway database named `wn_livekit_<run>_test` is created, seeded and dropped).
- Playwright Chromium installed (`npx playwright install chromium`). If the separate headless-shell package is absent, the harness launches the resolved full Chromium binary in headless mode.
- Outbound HTTPS access to `github.com` / `api.github.com` **once** to download the official LiveKit server release and its `checksums.txt`. Later runs reuse the verified temp cache.
- Free loopback ports (defaults below). The harness refuses to start if any are in use.

## Run

From the repository root:

```powershell
node scripts/acceptance/livekit/run-local.mjs
```

Optional overrides (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `LIVEKIT_RUN_ID` | `local-<UTC timestamp>-<rand>` | Evidence folder name; `[a-z0-9_-]`, 3–49 chars. |
| `LIVEKIT_BACKEND_PORT` | `4317` | Local backend port (bound to loopback usage only). |
| `LIVEKIT_PREVIEW_PORT` | `3817` | `vite preview` port for the freshly built frontend. |
| `LIVEKIT_SFU_PORT` | `7889` | LiveKit HTTP/WebSocket port. |
| `LIVEKIT_RTC_TCP_PORT` | `7890` | LiveKit RTC over TCP port. |
| `LIVEKIT_SFU_UDP_PORT` | `7892` | LiveKit UDP mux port. |

Example with a deterministic run id:

```powershell
$env:LIVEKIT_RUN_ID = 'local-proof-20261223-d'
node scripts/acceptance/livekit/run-local.mjs
```

Expected wall time on this machine is roughly 2–3 minutes (most of it is `seed-playwright.cjs` building MongoDB indexes).

### Exit codes / result status

| Exit | `result.json.status` | Meaning |
|---|---|---|
| `0` | `passed` | All 19 room-proof checks passed and cleanup succeeded. |
| `2` | `blocked` | Environment/infrastructure blocker (download, checksum, ports, build, service startup, fixture timing, browser launch, time budget). Honest blocked state with `blockers[]`. |
| `1` | `failed` | Proof ran but an acceptance check failed, or cleanup could not be completed. |

A failing or blocked run still writes evidence and still attempts to stop every process it started and drop the throwaway database.

## What the harness does

1. **Preconditions** — checks loopback ports are free, Playwright Chromium exists, and that the platform is Windows (the release asset is `livekit_1.14.1_windows_amd64.zip`).
2. **Official SFU binary** — downloads `checksums.txt` and the LiveKit `v1.14.1` Windows archive (from `https://github.com/livekit/livekit/releases`) into `%TEMP%\wn-livekit-acceptance\cache\v1.14.1`, verifies the archive SHA-256 against the official checksums, extracts it, and checks `livekit-server --version`.
3. **Frontend build** — runs `vite build` with `VITE_API_BASE_URL=http://127.0.0.1:<backend-port>` (no npm `postbuild`/IndexNow submission). The build output is served by `vite preview` on the dedicated preview port.
4. **Seed** — runs `backend/scripts/seed-playwright.cjs` against `mongodb://127.0.0.1:27017/wn_livekit_<run>_test`. The seed performs its own safety check and resets only that isolated DB. Fixtures are fake (`e2e.teacher1@example.test`, `e2e.posttrial@example.test`, etc.).
5. **Fixture lookup** — resolves the seeded `accepted` trial `Session` owned by the seeded teacher, and checks that `now` is inside the join window (`-30 min` to `+duration+60 min`).
6. **Services** — starts:
   - LiveKit: `livekit-server.exe --dev --keys "devkey: devsecret" --bind 127.0.0.1 --node-ip 127.0.0.1 --port <sfu> --rtc.tcp_port <rtc> --udp-port <udp> --rtc.enable_loopback_candidate`
   - Backend: `node -r scripts/acceptance/livekit/no-dotenv.cjs backend/server.js` with a **clean, explicitly built environment**: `NODE_ENV=test`, `MONGODB_URI` = the throwaway test DB, `LIVEKIT_API_KEY/SECRET/URL` pointing at the local SFU, `LIVEKIT_E2E_VERIFIED=false`, scheduler disabled, local-only CORS/origin, fresh ephemeral JWT secrets. `backend/.env` is never loaded.
   - Frontend: `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port <preview> --strictPort`.
7. **Room** — logs in through the local API as the seeded teacher and calls `POST /api/live/sessions` with the seeded accepted session id, creating a real `LiveSession` via the app backend (HTTP 201).
8. **Browser proof** — launches Chromium headless with `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, autoplay allowed. Opens **two separate browser contexts** (teacher, student), logs in through `/ar/login` in each, then opens `/ar/live/<roomId>` in each. By default the teacher joins first and its WebSocket to the local SFU must open before the student joins. Set `LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN=1` (PowerShell: `$env:LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN='1'`) to start both joins at once and exercise the concurrent first-join token path (see findings below). Both enable the camera through the app's own `TrackToggle` (`button[data-lk-source="camera"]`). The script samples the DOM and WebRTC stats twice ~1.6s apart, queries the SFU admin API (`RoomServiceClient.listRooms/listParticipants`) while both are connected, and writes screenshots.
9. **Cleanup** — stops the browser proof, preview, backend and SFU processes (process tree on Windows), drops only the validated `wn_livekit_*_test` database and verifies it is gone, then confirms the harness ports are free. Cleanup failures turn a passing proof into `failed`.

## What is verified by a passing run

The proof's `checks` object (all 19 must be `true`) covers:

- two separate Chromium contexts;
- teacher and student UI login through `/ar/login`;
- room token issued by the local backend (`POST /api/live/token` → 200) for both roles;
- actual `LiveRoom` UI mounted (`.wn-lk-room-root`, participant tiles present);
- a WebSocket opened **to the local SFU only** (`ws://127.0.0.1:7889/rtc/v1`, recorded as origin + pathname only; query strings/JWTs are never persisted) and still open without error;
- SFU admin API shows exactly one room for this room id with two participants, one `teacher:*` and one `student:*`, each with published tracks;
- each page shows the remote participant's tile and a populated `<video>` element attached to a live video `MediaStream` track, not paused, currentTime advancing between two samples, with a non-blank frame sample (canvas luminance mean/std-dev);
- real WebRTC RTP on both sides: `inbound-rtp` video bytes/frames decoded > 0 and increasing between samples, `outbound-rtp` video bytes/frames encoded > 0 and increasing, plus observed audio RTP;
- no room-related console errors, page errors, failed `/api/live` requests, unexpected WebSocket closures, or visible `.live-room-error`.

See `reports/acceptance/livekit/local-proof-20261223-d/` (teacher-first) and `reports/acceptance/livekit/local-20261223174615-de82/` (concurrent first joins) for passing runs' sanitized `result.json`, `room-proof.json`, `SUMMARY.md`, `teacher.png` and `student.png`.

## What is NOT proven

- Production LiveKit Cloud (or any remote SFU), its credentials, DNS/TLS, quotas, region latency or uptime.
- TURN, NAT traversal, ICE over public interfaces, corporate firewalls, or networks with UDP blocked.
- Real cameras/microphones, real devices, mobile WebViews, iOS/Android hardware, or actual audio/video quality.
- Load, capacity, reconnection/resilience at scale, recording/egress, or long sessions.
- Real user accounts, guardians/minors, payments, or any production data.
- Anything that would justify `LIVEKIT_E2E_VERIFIED=true` on its own.

`result.json` records `scope.productionVerified=false`, `scope.productionAcceptance=false`, `scope.justifiesLivekitE2eVerified=false` and never sets the flag. The backend process received `LIVEKIT_E2E_VERIFIED=false`.

## Evidence and safety properties

- **No secrets in evidence:** access tokens, refresh cookies, API secrets, request/response bodies and WebSocket query strings are never written. Error strings are sanitized (`Bearer …`, JWT-shaped strings, `access_token=…`, `devsecret`, MongoDB URIs with credentials). The fake seed password is not written to reports either.
- **Loopback enforcement:** frontend, backend and SFU URLs must be `127.0.0.1`/`localhost`; otherwise the proof refuses to start. The DB URI is always `mongodb://127.0.0.1:27017/wn_livekit_<run>_test`.
- **Database safety:** the name must match `^wn_livekit_[a-z0-9_]+_test$`, contains `test`, and is rejected if it contains `wahy_playwright`/`prod`. Seed and cleanup both validate it; cleanup verifies the DB no longer exists.
- **`backend/.env` isolation:** the backend is launched with only a whitelisted OS environment (PATH, temp dirs, etc.) plus explicit harness values. The `no-dotenv.cjs` preload additionally turns `dotenv.config`/`configDotenv`/`populate` into no-ops in the backend process, so even though `server.js` and `app.js` call `dotenv.config({ path: backend/.env })`, the file cannot inject production DB/LiveKit/storage settings. If required local settings were missing the backend would fail closed instead of falling back to `.env`.
- **Untracked downloads:** the official binary lives under `%TEMP%\wn-livekit-acceptance\cache\v1.14.1\`, never inside the repository. Raw debug logs live under `%TEMP%\wn-livekit-acceptance\runs\<runId>\`.

## Known findings recorded during bring-up

These are kept in the evidence history so the proof's limitations are explicit.

1. **LiveKit 1.14.1 `--dev` placeholder secret changed.** With plain `--dev`, LiveKit 1.14.1 logs "no keys provided, using placeholder keys" with API key `devkey` and secret `secret` — not `devsecret`. A backend token signed with `devkey`/`devsecret` is rejected with HTTP 401 (`signature is invalid`) at `/rtc/v1`. Passing `--keys "devkey: devsecret"` together with `--dev` makes the SFU accept the backend's tokens. The harness does this explicitly. (Earlier blocked/failed runs: `local-proof-20261223-a` browser executable missing, `local-proof-20261223-b` SFU 401 due to this.)
2. **Concurrent first-join race in `POST /api/live/token` — FIXED.** When teacher and student opened the room at the same instant against the same fresh `LiveSession`, both token requests wrote classroom state optimistically (`persistClassroomState`, filter on `__v`); one write lost and returned HTTP 500 "Failed to generate token" (logged code `LIVE_SESSION_CHANGED`). Evidence is preserved at `reports/acceptance/livekit/local-proof-20261223-c/`. The route now runs its state-dependent token work inside the same per-room `withRoomStateLock` used by other classroom writers and re-reads the latest `LiveSession` inside the lock; unexpected version conflicts map to 409 `LIVE_SESSION_CHANGED` instead of 500. The harness's `LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN=1` mode opens both LiveRooms simultaneously and passed all 19 checks in `local-20261223174615-de82` (teacher-first mode also passes in `local-proof-20261223-d`).

## Troubleshooting / manual cleanup

- Read `reports/acceptance/livekit/<runId>/result.json` → `blockers[]` or `errors[]`, then `SUMMARY.md`. Raw logs are in `%TEMP%\wn-livekit-acceptance\runs\<runId>\`.
- If a port is busy, choose different ports via the `LIVEKIT_*_PORT` variables and rerun. Legacy probes from bring-up are not left running.
- To clear the cached SFU download: remove `%TEMP%\wn-livekit-acceptance\cache` and rerun.
- To remove raw temp logs: remove `%TEMP%\wn-livekit-acceptance\runs`.
- If the harness is killed mid-run, check for leftover `livekit-server.exe`, the local backend on `<backend-port>` and `vite preview` on `<preview-port>`; stop only those specific PIDs, and drop only a database matching `wn_livekit_<runId>_test` if it still exists. Never run `taskkill` or a DB drop against names you have not verified.
- If the SFU download is blocked by the network, the run ends `blocked` with a concrete message; the harness and this runbook remain usable once GitHub access is available. Do not substitute fake room state or a mocked SFU.
