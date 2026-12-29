# Launch acceptance evidence — 2026-12-23 (updated 2026-12-24)

This record captures real acceptance work for the public-launch closure goal. It contains no
credentials, OTP codes, tokens, raw inbox addresses, or personal data.

## Environment

- Production commit at email-flag verification: `a7159c3` (PR #216; master CI run
  `51425867214` all four jobs green). Earlier production code baseline was `7083d3b`
  (PR #213, CI `51402946813`), then `c6d51e3` (PR #215, CI `51422063079`, WhatsApp optional).
- Production readiness at capture: `/api/readiness` HTTP 200 `ready: true`,
  `databaseConnected: true`. At the 2026-12-24 morning capture `/api/launch-readiness` was
  HTTP 503 with manual-payment and livekit blockers; email was already `e2eVerified: true`
  and requiredFeatures were `['email','manual-payment','livekit']`. The owner then confirmed
  manual payment; `MANUAL_PAYMENT_E2E_VERIFIED=true` was set via Vercel API (run
  `51541349537`). LiveKit Cloud acceptance passed later that day (22/22) and
  `LIVEKIT_E2E_VERIFIED=true` was set via Vercel API (run `51557044014`, HTTP 201).
  PR #221 then merged at `2826a973` (master CI `51559659769` success); after its API
  redeploy `/api/launch-readiness` returned HTTP 200 `ready: true` with all three required
  features `e2eVerified: true` and `blockers: []`. `/api/readiness` returned HTTP 200
  `ready: true`, and the manual **Launch Readiness** workflow passed on `2826a97` (run
  `51560945694`).
- Policy update (owner decision, 2026-12-23): WhatsApp is **optional** for public launch and
  will not be configured with a provider key. Manual payment acceptance will be performed by
  the owner directly. The public gate therefore requires email, manual-payment and livekit.
- Local branch for code work: `codex/public-launch-acceptance` (PR #213).
- Evidence artifacts under `reports/acceptance/` are untracked runtime output.

## Email — REAL E2E PASSED (2026-12-23 18:42 UTC)

- Endpoint: production `https://api.wahywanamaa.com/api/auth/send-verification`.
- Two separate disposable external inboxes (Guerrilla Mail) were created.
- For each inbox: send endpoint returned HTTP 200 with `success: true`; the OTP email arrived
  in the external inbox; the 6-digit code extracted from the received email was accepted by
  production `POST /api/auth/verify-code` with HTTP 200, `success: true`, and a verification
  token issued. Neither code nor token was stored.
- Sanitized evidence: `reports/acceptance/email-real/otp-delivery-evidence.json`
  (`passed: true`, `twoExternalInboxesVerified: true`, masked recipients only).
- Repeatable script: `scripts/acceptance/external/email-otp-production-acceptance.mjs`
  (requires explicit `ACCEPTANCE_ALLOW_PRODUCTION_EMAIL=1`).
- This satisfies the T07 checklist item "OTP delivered to at least two external test inboxes"
  and real delivery through the configured production provider. DNS records (SPF/DKIM) still
  had no visible apex/send-subdomain records in an independent check earlier that day; review
  them in Resend for deliverability, but actual delivery was proven.
- **Flag status — APPLIED AND VERIFIED:** `EMAIL_E2E_VERIFIED=true` was initially applied
  through `backend/vercel.json` `env` (PR #216, merge `a7159c3`, master CI `51425867214`
  success) when `VERCEL_TOKEN` was unavailable. On 2026-12-24 Vercel access was restored,
  the flag was added to the API project's Production environment in Vercel Project Settings,
  and the temporary config `env` block was removed so Project Settings is the single source.
  Production `/api/launch-readiness` reports `features.email.e2eVerified: true` and no
  email blocker. The flag is backed by the two-inbox OTP evidence above.

## First-user audit — local isolated preview (2026-12-23)

- Target: built preview at `http://127.0.0.1:3500` backed by seeded isolated
  `wahy_playwright` database; no production data.
- Four persona passes executed sequentially by one agent using direct Playwright automation:
  impatient (landing → primary CTA → `/ar/start`), skeptic (`/ar/plans`, `/ar/faq`,
  `/ar/privacy`, `/ar/terms`), mobile (375×812 landing/menu/plans), breaker (invalid/empty
  login, back navigation, unknown route).
- Summary: 4 personas run, 4 reached first success, 0 issues (0 high). No horizontal overflow
  at 1440, 375 desktop/mobile or plans page; mobile menu opens; policy/pricing routes HTTP
  200 with substantial content; invalid login stays on `/ar/login`; unknown route renders the
  localized 404 UI. All console errors were expected unauthenticated `/api/auth/refresh`
  401s (plus the intentionally invalid `/api/auth/login` 401 in the breaker pass); no
  unexpected page errors or failed requests.
- Evidence: `reports/acceptance/first-user/audit.json` and screenshots under
  `reports/acceptance/first-user/evidence/`.
- Limitations: direct Playwright (no Playwright MCP connector); single agent, not four
  independent subagents; slow-3G throttling not tested; first-success reached at the
  start/pricing/legal surfaces, not at completing a new registration.

## LiveKit — production Cloud acceptance PASSED (2026-12-24)

- **PASSED 22/22 checks** on production (`cloud-20261224-turn2`, 36.4 s). Two isolated
  Chromium contexts logged in through the real production UI as teacher and student; both
  production `POST /api/live/token` calls returned HTTP 200; both browsed the real production
  LiveRoom for session `6b2ce1cfa7d52cedcd02c800` / room
  `session_9b92c2598553de5269f97c3b8de64677` on the production LiveKit Cloud WebSocket
  `wss://wahy-wa-namaa-academy-kw2tijek.livekit.cloud/rtc/v1`.
- Bidirectional media verified: both participants saw the other participant's video tile
  attached, non-blank and advancing (teacher's view advanced 1.85 s; student's view
  advanced 1.84 s across the sampling interval); inbound decoded-video frame deltas were 35
  and 38, outbound encoded-video frame deltas 74 and 37; audio RTP streams were present in
  both directions for both participants. Final run had no room errors, failed `/api/live`
  calls, page errors or LiveKit console errors.
- Real classroom flow: the owner authorized a temporary `group_circle` session created via
  the admin account for 2026-12-24 11:17 Africa/Cairo; teacher opened the LiveRoom and the
  student joined. The student's camera/microphone are gated until a recitation turn is
  granted: the student requested the turn and the teacher granted it through the real seat
  control ("تسليم المايك والدور"), after which the student's camera and microphone toggles
  unlocked and both were enabled. Initial runs that did not grant the turn correctly are
  preserved as diagnostic evidence under `reports/acceptance/livekit/cloud-20261224091142/`.
- Durable proof: [LiveKit Cloud proof note](2026-12-24-livekit-cloud-proof.md),
  [sanitized result JSON](evidence/livekit-cloud-2026-12-24-proof.json) and teacher/student
  screenshots under `docs/acceptance/evidence/`. Raw run output remains under
  `reports/acceptance/livekit/cloud-20261224-turn2/`.
- Scope limit: Chromium fake camera/microphone devices. This verifies production Cloud
  signaling, token issuance, SFU routing, bidirectional WebRTC RTP and the actual classroom
  turn flow, but not physical Android devices, real camera/microphone hardware, mobile
  WebViews, carrier-network TURN/NAT, capacity or long-session stability. Interactive
  acceptance on a real Android device remains a separate pending task.
- **Flag status — APPLIED AND VERIFIED AGAINST EVIDENCE:** `LIVEKIT_E2E_VERIFIED=true` was
  created for target `production` (type `plain`) in the Vercel project env on 2026-12-24 via
  GitHub Actions run `51557044014` (create HTTP 201; final value `true`). The temporary
  workflow branch was removed. The docs PR merge triggers the API redeploy; after redeploy
  the gate should return 200 `ready: true`.
- Historical local proof (not the basis for the production flag): official open-source
  LiveKit server v1.14.1 on loopback, two isolated Chromium contexts, real login and actual
  LiveRoom UI, fake camera/microphone devices, real WebRTC media (RTP both ways, remote
  video attached/advancing, SFU reports one room with both participants). Teacher-first run:
  19/19 checks — `reports/acceptance/livekit/local-proof-20261223-d/`. Concurrent-first-join
  regression: found `POST /api/live/token` returning HTTP 500 `LIVE_SESSION_CHANGED`
  (optimistic `__v` conflict) when teacher and student joined a fresh room simultaneously;
  fixed on `master` (`8106c44` within PR #213) by running token state work inside the
  per-room lock and reloading the latest session inside the lock; unexpected conflicts map
  to 409. Concurrent re-run passed 19/19 —
  `reports/acceptance/livekit/local-20261223174615-de82/`.
- Local proof limitations remain: loopback SFU + dev keys + fake media only, and it does
  **not** justify the production flag on its own.

## Manual payment — owner-confirmed acceptance (2026-12-24)

- `node --test backend/tests/manualPayments.test.cjs backend/tests/manualPaymentSettlement.integration.test.cjs`
  passed 11/11. Record: `reports/acceptance/manual-payment/local-code-proof.json`.
- The owner tested the real manual-payment cycle directly and confirmed on 2026-12-24:
  "الدفع اليدوي تمام". The agent did not move funds and does not hold the private transfer
  proof; the owner holds any receipts. This human confirmation plus the earlier code-path
  tests is the accepted basis for the production evidence flag.
- `MANUAL_PAYMENT_E2E_VERIFIED=true` was set in Vercel Production project env for
  `wahy-wa-namaa-api` via Vercel API on 2026-12-24 (temporary GitHub Actions workflow run
  `51541349537`, PATCH HTTP 200, final value `true`, target production). The backup branch and
  temporary workflow were removed. PR #220 (merge `094e583`, master CI `51542314936`)
  redeployed the API; production `/api/launch-readiness` then reported manual-payment
  `e2eVerified: true` and the manual-payment blocker disappeared.

## WhatsApp — optional by owner decision

- Owner decision (2026-12-23): no WhatsApp provider key will be added; WhatsApp is removed
  from public-launch requirements (including when explicitly listed in
  `LAUNCH_REQUIRED_FEATURES` in public mode). Notifications still fail closed when unconfigured.
- Harness remains available (`scripts/acceptance/external/email-whatsapp-acceptance.mjs`); blocked run
  recorded in `reports/acceptance/email-whatsapp/` because no Meta/Twilio credentials or
  opted-in test number exist locally and production reports `whatsapp` unconfigured.
- No real message was sent. `WHATSAPP_E2E_VERIFIED` remains false. A free-form text send may
  also require an approved Meta template outside the 24-hour customer-service window.

## Android real device — interactive acceptance PASSED (2026-12-24)

- A physical **Redmi Note 8 / Android 11 (SDK 30)** was connected through the owner-provided
  **DroidPod 0.14.0 MCP** server (OAuth device flow + owner phone pairing code; token kept
  only in OS temp storage and deleted afterward). The production teacher app
  `com.wahywanamaa.teacher` was driven with real Accessibility/coordinate taps and
  screenshots, not screen-load-only QA.
- Flows passed: Home; Sessions (completed 2, requests 0, upcoming refreshed to 1 after
  admin-created test session); join-window entry; Messages and circle conversation;
  Students + student profile; Assignments; Wallet (EGP 75 below 100 EGP minimum, withdraw
  disabled; USD switch worked with $10 minimum); Mushaf correction + Khatamah map (30 juz);
  circle live recitation queue linked to the session; leave confirmation dialog.
- **Real LiveKit call:** the teacher app on the phone published real camera/microphone to
  production LiveKit Cloud while a PC Chromium student joined the same room. The student PC
  received 3696 inbound decoded video frames plus an audio stream from the phone camera/mic
  and sent 5634 outbound video frames plus audio over ~190 s; the phone displayed the
  remote student video tile and teacher camera preview. After the teacher tapped
  "بدء الدور تسميع حسام", the phone showed the student as "القارئ الآن" with a 04:00 timer.
  No app crash occurred.
- Observations: a concurrent room-state update during a media toggle surfaced the app's
  retry banner ("تغيّرت حالة الغرفة قبل تنفيذ الإجراء…"); re-reading and retrying the
  toggles succeeded and the banner cleared. The adaptive weak-network hint appeared while
  media continued. No blocking defect.
- Cleanup: temporary session `6b2d09a9b9e251175e588353` was cancelled through the admin
  session-control endpoint (HTTP 200, status cancelled); student credit was not consumed.
- Detailed write-up: `docs/acceptance/2026-12-24-android-device-acceptance.md`; sanitized
  summary: `docs/acceptance/evidence/android-device-2026-12-24-summary.json`. Raw screenshots
  remain untracked in `reports/acceptance/device/` because they include live camera preview.
- Scope limits: PC student used Chromium synthetic camera/microphone; direct WebRTC stats
  inside the Android WebView were unavailable via DroidPod (device proof is rendered media
  tiles/camera preview plus PC receiver stats). Remaining More-menu entries were visible but
  not opened in this pass; no claim is made for those unexercised entries, long-session
  stability or carrier-network quality.

## Blocking owner actions

None remaining for the public-launch acceptance objective. WhatsApp is optional by owner
decision; email, manual payment and LiveKit have recorded real evidence and live flags; the
physical Android interactive pass is complete as recorded above.

## CI flake hardening — 2026-12-24

- CI run `51569810067` (PR #223) failed once in the Playwright job's "Renewal approval/refund
  seat race proof" with `E11000 duplicate key ... groupcircles index: code_1` for random
  code `CIR-M-8078` while creating test circles. Rerunning the failed job passed all four
  jobs. The race test's `createCircle` factory now assigns deterministic unique
  `CIR-M-####` codes (sequence-based within its disposable database), eliminating that
  collision flake; this is included in the follow-up test PR.

## Readiness DB reconnect hardening — 2026-12-24

- During final gate verification, `/api/launch-readiness` intermittently returned HTTP 503
  `DATABASE_NOT_CONNECTED` for a single request even though `/api/readiness` returned 200
  and the next request recovered. Vercel request logs showed 3 of 60 launch-readiness
  requests returned 503 on the same deployment; the corresponding runtime logs contained no
  MongoDB connection error, only the normal morgan request record.
- Root cause: `backend/config/database.js` kept `connectionPromise` as a **fulfilled**
  promise after a successful initial connect. If the connection later dropped, `connectDB()`
  skipped calling `mongoose.connect()` (because the old resolved promise was still stored),
  awaited it and returned `false`, producing a false `DATABASE_NOT_CONNECTED` readiness
  result instead of reconnecting.
- Fix: clear `connectionPromise` when the in-flight attempt settles, while concurrent
  callers still share one in-flight attempt. Regression coverage:
  `backend/tests/databaseConnection.test.cjs` (connection drop triggers a fresh attempt,
  concurrent callers dedupe, a settled success does not suppress a later reconnect);
  backend suite passed 612/612.
- The fix is deployed via its code PR; post-deploy verification is tracked in Timeline and
  the launch-readiness gate must remain HTTP 200 `ready: true` with `blockers: []`.

## Vercel access restored — 2026-12-24

- On the owner's instruction, the agent used the signed-in Chrome window to open Vercel
  and create a new access token. Vercel requested additional account verification; the owner
  completed it. Token name `dsh-launch-acceptance-2026-12-24`, scope
  `hamyn203-commits' projects`, expiration 90 days. The token value was copied to the
  clipboard, stored only as the GitHub Actions secret `VERCEL_TOKEN` (updated
  2026-12-24T07:03:35Z), and the clipboard was cleared. No token is stored in the repo or in
  this record.
- Vercel API verification: `GET /v2/user` HTTP 200 for `hamyn203-commits`; team
  `hamyn203-commits-projects` (`team_6MUOMVrrmgYd2ZJnu7WwxWv5`) lists projects
  `wahy-wa-namaa-api` (`prj_8FoLuOhmkxHY4NTfKhP2P13G0Lsg`) and `wahy-wa-namaa-academy`.
- Vercel API project env created: `EMAIL_E2E_VERIFIED=true` for target `production`, type
  `plain` (HTTP 201). At initial inspection `MANUAL_PAYMENT_E2E_VERIFIED=false` (plain,
  production) and `LIVEKIT_E2E_VERIFIED` was absent; `LIVEKIT_API_KEY/SECRET/URL` were type
  `sensitive`. After the owner confirmed manual payment, `MANUAL_PAYMENT_E2E_VERIFIED` was
  patched to `true` (target production; run `51541349537`). After the production LiveKit
  Cloud proof passed, `LIVEKIT_E2E_VERIFIED=true` was created for target production (run
  `51557044014`, HTTP 201; final value true).
- The temporary `env` block in `backend/vercel.json` was removed in a follow-up PR so the
  Vercel Project Settings value is the single source for the email evidence flag.
