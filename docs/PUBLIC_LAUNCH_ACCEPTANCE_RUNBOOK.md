# Public Launch Acceptance Runbook

This runbook closes the operational gap between `GET /api/readiness` (runtime healthy) and
`GET /api/launch-readiness` (commercial launch ready). `configured` is not `verified`: every
`*_E2E_VERIFIED` flag may be set to `true` only after the matching real-world acceptance is
recorded and a human confirms receipt outside the application.

## Current baseline (2026-12-24)

After the LiveKit Cloud acceptance and API redeploy on 2026-12-24,
`GET https://api.wahywanamaa.com/api/launch-readiness` returns HTTP 200 with `ready: true`
and `blockers: []`. Required features:

- `email`: configured (`resend`), `domainVerified: true`, `e2eVerified: true` (real OTP
  delivery to two external inboxes; flag stored in Vercel Production project env)
- `manual-payment`: configured, `e2eVerified: true` (owner-confirmed real acceptance, 2026-12-24;
  flag set in Vercel Production project env)
- `livekit`: configured, `e2eVerified: true` (production LiveKit Cloud acceptance passed 22/22
  on 2026-12-24; flag stored in Vercel Production project env)
- `whatsapp`: not configured (`provider: null`) — **optional for public launch** by owner decision
  (2026-12-23); it is reported for transparency but is not a launch blocker even if listed in
  `LAUNCH_REQUIRED_FEATURES`.

Production readiness is healthy: `/api/readiness` 200 with `ready: true`,
`databaseConnected: true`, and `missingConfiguration: []`. Do not confuse the two gates.

Verified after PR #221 (merge `2826a973`, master CI `51559659769` success): launch gate 200
`ready: true`, `blockers: []`; readiness 200 `ready: true`. Manual **Launch Readiness**
workflow passed on `2826a97` (run `51560945694`).

Local `.env` inspection (key names only, values never copied) shows LiveKit keys are empty
placeholders, and no Resend/SMTP/WhatsApp/Twilio credentials exist locally. On 2026-12-24
Vercel access was restored via a new 90-day token created through the owner-verified
browser flow and stored as the `VERCEL_TOKEN` GitHub secret. Vercel API access now works;
LiveKit credentials are marked `sensitive` and are not readable through the API.

## Evidence and flag policy

- Evidence files live under `reports/acceptance/<feature>/` and must contain only timestamps,
  commit, provider name, masked recipient, marker, result flags, and screenshot/console
  references. Never include tokens, raw API keys, full recipient addresses, or raw provider
  error bodies.
- Set Vercel env flags only after the evidence exists and the recipient confirmed receipt.
  Flags live in Vercel Project Settings → Environment Variables for the API project, then a
  new production deployment is required:
  `EMAIL_DOMAIN_VERIFIED`, `EMAIL_E2E_VERIFIED`, `MANUAL_PAYMENT_E2E_VERIFIED`,
  `LIVEKIT_E2E_VERIFIED`, `WHATSAPP_E2E_VERIFIED`.
- After changing flags, verify `GET /api/launch-readiness` returns HTTP 200 with `ready: true`
  and run the manual GitHub **Launch Readiness** workflow (`launch-readiness.yml`).
- Setting a flag without a recorded real acceptance is a release-policy violation.

## 1. Email (Resend or SMTP)

Current status (updated 2026-12-23): **real delivery proof obtained**. Production
`POST /api/auth/send-verification` delivered OTP emails to two separate external Guerrilla
Mail inboxes, both arrived, and `POST /api/auth/verify-code` returned HTTP 200 with
`success: true` and a verification token for both. Sanitized evidence is in
`reports/acceptance/email-real/otp-delivery-evidence.json` and summarized in
`docs/acceptance/2026-12-23-launch-acceptance-evidence.md`; repeatable script:
`ACCEPTANCE_ALLOW_PRODUCTION_EMAIL=1 node scripts/acceptance/external/email-otp-production-acceptance.mjs`
(it refuses to send without the explicit opt-in). **`EMAIL_E2E_VERIFIED=true` is live and
is now stored in Vercel Project Settings for Production.** It was initially applied through
backend deployment config `backend/vercel.json` (PR #216, merge `a7159c3`, master CI
`51425867214` green) when `VERCEL_TOKEN` was unavailable, then added to the Vercel project
env on 2026-12-24 after access was restored; the temporary config env block was removed so
Project Settings is the single source. Production `/api/launch-readiness` reports
`features.email.e2eVerified: true` and no email blocker.

An earlier independent DNS check found only a google-site-verification TXT on
`wahywanamaa.com`, DMARC `p=none`, no visible `resend._domainkey.wahywanamaa.com` record, and
`send.wahywanamaa.com` NXDOMAIN. Since real OTP delivery to two external inboxes succeeded,
this DNS snapshot was not proof of failure, but the Resend domain records should still be
reviewed in the dashboard for long-term deliverability.

Harness:

```powershell
# Never commit or echo the env file. Supply a controlled external test inbox.
$env:ACCEPTANCE_EMAIL_TO = 'your-test-inbox@example.com'
# Load credentials only in your operator shell (RESEND_API_KEY + EMAIL_FROM, or SMTP_*):
node scripts/acceptance/external/email-whatsapp-acceptance.mjs --channel email
```

The harness accepts only real `resend`/`smtp` provider results (`sent: true`); console/mock
fallback is reported as not verified and exits non-zero. It writes
`reports/acceptance/email-whatsapp/email-*.json` and prints a marker. Confirm the marker in
the test inbox, save the receipt evidence, then the owner may set `EMAIL_E2E_VERIFIED=true`.

Owner prerequisites: verify the sending domain in Resend (SPF/DKIM/DMARC records present),
provide a controlled external inbox, and run/authorize the send. Record two external inbox
deliveries if possible per T07.2 checklist.

## 2. WhatsApp (Meta Cloud API or Twilio)

Current status: **optional for public launch; no WhatsApp key will be added** (owner decision,
2026-12-23). The channel remains visible in `features.whatsapp` and delivery still fails closed
when unconfigured, but it does not block `/api/launch-readiness`. The harness below remains
available if the owner later chooses to add a provider.

Harness:

```powershell
$env:ACCEPTANCE_WHATSAPP_TO = '+20xxxxxxxxxx'   # controlled opted-in test number
# Standard provider credentials: WHATSAPP_CLOUD_TOKEN (or WHATSAPP_TOKEN)
# + WHATSAPP_PHONE_NUMBER_ID, or TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN +
# TWILIO_WHATSAPP_FROM.
node scripts/acceptance/external/email-whatsapp-acceptance.mjs --channel whatsapp
```

Only real `whatsapp-cloud`/`twilio-whatsapp` success counts; `console-wa-link` and
`not-configured` never qualify. The harness writes a sanitized evidence JSON with a marker.

Provider caveat: `backend/services/notificationDispatcher.js` currently sends free-form text.
Meta Cloud API normally requires an approved template for business-initiated messages outside
the 24-hour customer-service window. The owner must confirm the provider/template permits
this controlled send or approve adding a template-capable path before expecting delivery.

If a provider is added later and a real receipt is confirmed, record evidence and let the
owner set `WHATSAPP_E2E_VERIFIED=true`. This is not required for the current public launch.

## 3. LiveKit

Current status: **PASSED in production on 2026-12-24 — 22/22 checks**;
`LIVEKIT_E2E_VERIFIED=true` is set in Vercel Production project env (created via API in run
`51557044014`, HTTP 201, final value `true`) and production was redeployed. Full write-up:
`docs/acceptance/2026-12-24-livekit-cloud-proof.md`; sanitized proof JSON and screenshots:
`docs/acceptance/evidence/livekit-cloud-2026-12-24-*`.

The passing test used production `https://wahywanamaa.com` and
`https://api.wahywanamaa.com` with owner-provided teacher and student test accounts in two
isolated Chromium contexts, plus an admin-created temporary `group_circle` session. Both
participants logged in through the real UI, both token calls returned 200, both connected to
`wss://wahy-wa-namaa-academy-kw2tijek.livekit.cloud/rtc/v1`, and both rendered the other's
video with advancing, non-blank frames and bidirectional video/audio RTP. The run had no
room, page or `/api/live` errors.

Important classroom-flow note for future acceptance: in a `group_circle` room the student
camera and microphone are locked until the teacher grants a recitation turn. Have the
student request the turn, then have the teacher use the student's seat control
("تسليم المايك والدور") to grant it; the student's camera/microphone toggles then unlock and
both must be enabled before expecting student outbound RTP. The earlier loopback-SFU harness
under `scripts/acceptance/livekit/` remains local-only and is not the basis for the
production flag.

Scope limits of this acceptance: Chromium fake camera/microphone devices and no physical
Android device. It proves production signaling, tokens, LiveKit Cloud SFU routing,
bidirectional WebRTC media and the classroom turn flow, not phone hardware/mobile WebViews,
carrier-network TURN/NAT, capacity or long-session stability. Physical-device interactive
acceptance is tracked separately in section 5.

## 4. Manual payment (real controlled transfer)

Current status: **owner-confirmed acceptance completed on 2026-12-24**; the owner tested the
manual-payment cycle directly and confirmed "الدفع اليدوي تمام". `MANUAL_PAYMENT_E2E_VERIFIED=true`
was then set in Vercel Production project env via Vercel API (GitHub Actions run `51541349537`,
PATCH HTTP 200, final value `true`). The transfer details and private proof are owner-held and
are not stored in the repository. No real money is moved by an agent; local mock/QA
destinations never qualify.

Required production acceptance (T07.2d):

1. Student opens a subscription/plan, chooses manual payment, and uploads a private proof of
   a small controlled transfer to the configured InstaPay/mobile-wallet/bank destination.
2. Confirm the payment stays pending until an admin independently verifies the funds outside
   the academy.
3. Admin approves from the review endpoint; payment becomes succeeded only through that
   action and exactly one enrollment/fulfillment is created (audit log present). Replaying
   approval must not create a second enrollment.
4. Keep evidence: transfer reference (redacted as needed), student/payment IDs, pending →
   approved statuses, enrollment count = 1, audit entry, no raw receipt image in shared logs.

The owner confirmed this real cycle on 2026-12-24. See `reports/acceptance/manual-payment/`
for the local code-path proof; local isolated-DB tests (11/11) remain useful code evidence
and were not the basis for the flag on their own.

## 5. Real Android device and teacher app

Current status: **PASSED on a physical Redmi Note 8 / Android 11 on 2026-12-24** using the
owner-provided DroidPod MCP server and real Accessibility/coordinate taps. Full write-up:
`docs/acceptance/2026-12-24-android-device-acceptance.md`; sanitized summary:
`docs/acceptance/evidence/android-device-2026-12-24-summary.json`.

Exercised: Home; Sessions (completed/requests/upcoming refresh); join-window entry; Messages
and circle chat; Students and profile; Assignments; Wallet (EGP below minimum disabled,
USD switch); Mushaf correction and 30-juz Khatma map; circle live recitation queue linked
to a session; leave confirmation. **Real LiveKit call:** the phone teacher published its
real camera/microphone to production LiveKit Cloud; a PC Chromium student joined the same
room and received thousands of video frames plus audio from the phone, while the phone
rendered the student's video tile and current-reciter state after the teacher granted the
turn. A stale-state retry banner appeared once during a concurrent toggle and cleared after
retry; the adaptive weak-network hint appeared while media continued; no crash.

The temporary session was cancelled via the admin endpoint after evidence capture so no test
session remains or consumes student credit. PC student media was synthetic; direct WebView
WebRTC stats were not available via DroidPod (device proof is rendered media tiles/camera
preview plus PC receiver stats). Remaining More-menu entries were visible but not opened in
this pass. No flags are set from screen-load-only QA.

## 6. Close and verify

Current closure (2026-12-24): email, manual payment and LiveKit have recorded evidence and
their flags are live in Vercel Production; the physical Android interactive pass is complete;
WhatsApp is optional and not a gate. Production verification after the LiveKit flag redeploy
returned both gates HTTP 200, and the manual **Launch Readiness** workflow passed on final
master `b36a534` (run `51573654250`). The closing checks below are recorded as completed:

1. Set the flags in Vercel (API project) and redeploy production.
2. `GET https://api.wahywanamaa.com/api/launch-readiness` must return 200 `ready: true` with
   `blockers: []`; `/api/readiness` must remain 200 `ready: true`.
3. Run the manual GitHub **Launch Readiness** workflow and keep its green run URL as
   closure evidence.
4. Update T07 docs and record the final GO decision. Until then the public launch status
   remains NO-GO even though code is deployed and runtime is healthy.
