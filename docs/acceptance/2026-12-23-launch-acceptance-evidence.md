# Launch acceptance evidence — 2026-12-23

This record captures real acceptance work for the public-launch closure goal. It contains no
credentials, OTP codes, tokens, raw inbox addresses, or personal data.

## Environment

- Production commit at email-flag verification: `a7159c3` (PR #216; master CI run
  `51425867214` all four jobs green). Earlier production code baseline was `7083d3b`
  (PR #213, CI `51402946813`), then `c6d51e3` (PR #215, CI `51422063079`, WhatsApp optional).
- Production readiness at capture: `/api/readiness` HTTP 200 `ready: true`,
  `databaseConnected: true`; at the 2026-12-24 morning capture `/api/launch-readiness` was
  HTTP 503 with manual-payment and livekit blockers; email was `e2eVerified: true` and
  requiredFeatures were `['email','manual-payment','livekit']`. After the owner confirmed
  manual payment later that day, `MANUAL_PAYMENT_E2E_VERIFIED=true` was set via Vercel API
  (run `51541349537`); this docs PR's deployment is expected to leave only livekit.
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

## LiveKit — local real-SFU proof passed; cloud acceptance pending

- Official open-source LiveKit server v1.14.1 on loopback, two isolated Chromium contexts,
  real login and actual LiveRoom UI, fake camera/microphone devices, real WebRTC media (RTP
  both ways, remote video attached/advancing, SFU reports one room with both participants).
- Teacher-first run: 19/19 checks — `reports/acceptance/livekit/local-proof-20261223-d/`.
- Concurrent-first-join regression: found `POST /api/live/token` returning HTTP 500
  `LIVE_SESSION_CHANGED` (optimistic `__v` conflict) when teacher and student joined a fresh
  room simultaneously. Fixed on `master` (`8106c44` within PR #213) by running token
  state work inside the per-room lock and reloading the latest session inside the lock;
  unexpected conflicts map to 409. Re-run with `LIVEKIT_ACCEPTANCE_CONCURRENT_JOIN=1`
  passed 19/19 — `reports/acceptance/livekit/local-20261223174615-de82/`.
- Local proof limitations: loopback SFU + dev keys + fake media only. It does **not** verify
  LiveKit Cloud credentials, TURN/NAT/firewalls, real devices, mobile WebViews, capacity, or
  long sessions, and does **not** justify `LIVEKIT_E2E_VERIFIED=true`.
- Production cloud acceptance still needs a real cloud join. Vercel access was restored on
  2026-12-24 (see below), but the project's `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and
  `LIVEKIT_URL` are `sensitive` env vars whose values are not readable through the Vercel
  API, so an approved test session/accounts or non-Production credentials are still needed.
  Historical context: earlier GitHub Actions attempts with the old `VERCEL_TOKEN` secret
  returned HTTP 403 on 2026-12-23 (runs 51407622226 and 51408044510; temporary workflow was
  removed).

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
  temporary workflow were removed. A new API deployment is required to expose the updated
  flag in `/api/launch-readiness`.

## WhatsApp — optional by owner decision

- Owner decision (2026-12-23): no WhatsApp provider key will be added; WhatsApp is removed
  from public-launch requirements (including when explicitly listed in
  `LAUNCH_REQUIRED_FEATURES` in public mode). Notifications still fail closed when unconfigured.
- Harness remains available (`scripts/acceptance/external/email-whatsapp-acceptance.mjs`); blocked run
  recorded in `reports/acceptance/email-whatsapp/` because no Meta/Twilio credentials or
  opted-in test number exist locally and production reports `whatsapp` unconfigured.
- No real message was sent. `WHATSAPP_E2E_VERIFIED` remains false. A free-form text send may
  also require an approved Meta template outside the 24-hour customer-service window.

## Device — unavailable

- `adb devices` returned no connected devices during this closure work. Prior round-4
  preview OTA QA verified screen loading over deep links on a Redmi Note 8, but interactive
  taps were blocked by MIUI (`INJECT_EVENTS`) and a real LiveKit call was not verified.
- Device-specific interactive acceptance remains pending.

## Blocking owner actions

1. Provide/approve a real production or staging LiveKit cloud two-party join (incl. guardian
   observer if required); local loopback proof is not sufficient.
2. Reconnect/unlock the Android device with UI automation input allowed for interactive QA.

WhatsApp is not a blocking action: the owner has declined to add a WhatsApp provider key.
Email and manual payment are no longer blocking actions: real delivery/owner-confirmed
acceptance evidence exists and both flags are live in Vercel Production.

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
  patched to `true` (target production; run `51541349537`).
- The temporary `env` block in `backend/vercel.json` was removed in a follow-up PR so the
  Vercel Project Settings value is the single source for the email evidence flag.
