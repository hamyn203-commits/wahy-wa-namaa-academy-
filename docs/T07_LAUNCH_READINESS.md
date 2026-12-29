# T07 — Launch Readiness

T07 is the final operational gate between a technically healthy deployment and a real public commercial launch.

## Why this phase exists

`/api/readiness` proves that the runtime, database, authentication, URLs, scheduler and object storage are operational. It must **not** be used as proof that an external service has completed a real end-to-end transaction.

Examples:

- A Resend API key can exist while the sending domain is still unverified.
- Paymob credentials can exist while no signed webhook and settlement has been verified.
- LiveKit credentials can exist while a real classroom join flow has never been tested.
- Twilio credentials can exist while a WhatsApp template/sender is not production-ready.

T07 therefore introduces a separate, fail-closed launch gate.

## T07.1 — Machine-readable launch gate

Status: COMPLETE ✅

Endpoint:

```
GET /api/launch-readiness
```

The endpoint exposes booleans and blocker codes only. It never returns credentials or secret values.

### Public-launch defaults

Public mode requires:

1. Core production readiness and database connectivity.
2. A HTTPS custom academy domain (not a `.vercel.app` hostname) for `SITE_URL` and `FRONTEND_URL`.
3. Email configured, sending domain verified and a real E2E delivery verified.
4. Manual payment configured and a real transfer → private proof → admin approval → exactly-once enrollment flow verified.
5. LiveKit configured and a real classroom E2E verified.

WhatsApp notifications are **optional** for public launch (owner decision, 2026-12-23).
The proof remains visible in `/api/launch-readiness` under `features.whatsapp`, and
notification delivery still fails closed without a provider, but no WhatsApp key is
required for the gate. Listing `whatsapp` explicitly in `LAUNCH_REQUIRED_FEATURES` does
not make it a public-mode blocker.

### Verification flags

Flags are operational evidence markers. They must be changed to `true` only after the named real-world test succeeds.

```env
LAUNCH_MODE=public
LAUNCH_REQUIRED_FEATURES=email,manual-payment,livekit

EMAIL_DOMAIN_VERIFIED=false
EMAIL_E2E_VERIFIED=false
MANUAL_PAYMENT_E2E_VERIFIED=false
LIVEKIT_E2E_VERIFIED=false
# Optional channel, not required for public launch:
WHATSAPP_E2E_VERIFIED=false
```

For a controlled beta, `LAUNCH_MODE=closed-beta` can be used with an explicit `LAUNCH_REQUIRED_FEATURES` list. This does not convert an unverified service into a verified one; it only narrows the beta scope.

### T07.1 production evidence

- GitHub PR #27 CI passed.
- Master commit `9e063af20f8cae2078aeee957c4004d6b748bd1f` deployed successfully.
- Frontend and API production deployments reached `READY`.
- `/api/readiness` returned HTTP 200 with `ready: true`.
- `/api/launch-readiness` correctly returned HTTP 503 with explicit launch blockers and no secret values.
- No frontend or API runtime errors were observed in the post-deploy verification window.

## T07.2 — Operational closure checklist

Status: IN PROGRESS

### T07.2a — runtime brand cleanup

Status: COMPLETE ✅

- Removed legacy Al-Athar meeting/email identities from active backend runtime paths.
- Added production safety regression checks so those identities cannot reappear.
- PR #28 passed frontend/backend CI and was merged.

### T07.2b — communication delivery truth

Status: COMPLETE ✅

- Production WhatsApp/Telegram/Push fallbacks never report simulated console output as real delivery.
- Notification records mark unavailable providers as failed rather than sent.
- Undelivered teacher OTP records are removed when the email provider rejects delivery.
- Regression tests cover the fail-closed behavior.
- PR #29 CI passed; master commit `0c96239fbb81b8e6942490597c315116ee0874f9` deployed with frontend and API both READY.

### T07.2c — WhatsApp provider alignment

Status: IN PROGRESS

- Launch readiness accepts either Meta WhatsApp Cloud API or Twilio WhatsApp.
- The selected configured provider is reported without exposing any credential values.
- Regression coverage verifies both provider paths and incomplete-config fail-closed behavior.

### T07.2d — manual payment launch decision

Status: IMPLEMENTED — awaiting merge/deploy/E2E 🟡

- Public launch defaults now require `manual-payment` instead of `paymob`.
- The student pays by configured InstaPay/mobile wallet/bank destination and uploads a private proof.
- The admin must independently verify receipt of funds before approving.
- Admin approval uses the same transactional enrollment settlement foundation as provider settlement.
- Admin approval and rejection write `AdminAuditLog` atomically inside the same database transaction and fail closed if audit logging fails (no settlement without an immutable audit trail).
- Paymob stays dormant as an optional future automatic provider.

### External-service closure checklist

Before a public GO decision:

- [ ] Custom domain purchased, connected, HTTPS active and production URLs changed.
- [ ] Resend sending domain verified.
- [ ] OTP delivered to at least two external test inboxes.
- [ ] InstaPay/mobile wallet (or approved bank transfer) destination configured.
- [ ] Real controlled transfer submitted with a private proof.
- [ ] Admin verifies the funds outside the academy, then approves the pending payment.
- [ ] Payment becomes succeeded only from the admin review endpoint.
- [ ] Enrollment/fulfillment is created exactly once.
- [ ] LiveKit teacher + student + guardian/observer flow verified.
- [ ] (Optional) WhatsApp reminder reaches a real opted-in test number. WhatsApp is not a public-launch requirement under the 2026-12-23 owner decision.
- [ ] Student registration/login/refresh/logout smoke test passes.
- [ ] Teacher onboarding/OTP/application/admin review smoke test passes.
- [ ] Guardian-child authorization and redaction smoke test passes.
- [ ] Upload/private-read/delete smoke test remains green.
- [ ] Backup/restore runbook reviewed and one restore drill recorded.
- [ ] Production runtime error scan is clean after the final deploy.
- [ ] Manual GitHub `Launch Readiness` workflow passes.

## Current known blockers

At creation of T07:

- Email transport is configured, but Resend is restricted to the account test address until a sending domain is verified.
- Paymob integration code remains available for a future automated gateway, but it is no longer a default launch requirement.
- Manual payment destinations and a real approval E2E proof are still required before public launch.
- WhatsApp is not configured, but it is optional for public launch (owner decision, 2026-12-23) and is no longer a launch blocker.
- LiveKit is not configured.
- The academy still uses the Vercel hostname instead of a custom public domain.

These are launch blockers, not code-health blockers.

## Closure update — 2026-12-24

- **Email:** real OTP delivery to two external inboxes passed; production provider and
  `EMAIL_E2E_VERIFIED=true` are live. Evidence:
  `docs/acceptance/2026-12-23-launch-acceptance-evidence.md`.
- **Manual payment:** owner tested the real flow and confirmed "الدفع اليدوي تمام" on
  2026-12-24; `MANUAL_PAYMENT_E2E_VERIFIED=true` is live and the production gate reports
  `manual-payment.e2eVerified: true`.
- **LiveKit:** production LiveKit Cloud two-participant acceptance passed **22/22** on
  2026-12-24 (teacher and student via real UI, production token issuance, bidirectional
  video/audio RTP over `wss://wahy-wa-namaa-academy-kw2tijek.livekit.cloud/rtc/v1`,
  including the recitation-turn grant flow). `LIVEKIT_E2E_VERIFIED=true` is live. Evidence:
  `docs/acceptance/2026-12-24-livekit-cloud-proof.md` and
  `docs/acceptance/evidence/livekit-cloud-2026-12-24-*`.
- **WhatsApp:** optional by owner decision (2026-12-23); not a public-launch blocker.
- **Custom domain:** production uses `https://wahywanamaa.com` and
  `https://api.wahywanamaa.com`.
- **Real Android device interactive acceptance: PASSED (2026-12-24).** Physical Redmi Note 8
  / Android 11 controlled through the owner-provided DroidPod MCP server with real taps:
  Home, Sessions/join window, Messages/circle chat, Students/profile, Assignments, Wallet
  gating and USD switch, Mushaf/Khatma map, circle recitation queue and leave flow.
  **Real LiveKit call** from the phone's real camera/microphone to a PC Chromium student via
  production LiveKit Cloud; the phone rendered the student tile and granted the recitation
  turn ("القارئ الآن", timer), while the PC received 3696 video frames plus audio from the
  phone and sent 5634 video frames plus audio. Evidence:
  `docs/acceptance/2026-12-24-android-device-acceptance.md`; temporary test session cancelled
  through admin after capture. Limits: PC side synthetic media; remaining More-menu entries
  not opened; no direct WebView WebRTC stats.
- **Gate verified and stabilized:** after PR #221 merged at `2826a973` (master CI
  `51559659769` success) and its API redeploy, `/api/launch-readiness` returned HTTP 200
  `ready: true` with `requiredFeatures: ['email','manual-payment','livekit']`, all three
  `e2eVerified: true` and `blockers: []`; `/api/readiness` returned HTTP 200 `ready: true`.
  After the PR #223 DB reconnect fix (`b36a534`, CI `51571698981`), 20/20 post-deploy gate
  probes and the first request after a 75-second idle period returned 200 (readiness 200);
  the final manual **Launch Readiness** workflow passed on `b36a534` (run `51573654250`).
- **Public launch acceptance: GO (2026-12-24).** The three service evidence flags are live
  and verified in production, and the physical Android interactive acceptance passed with
  its evidence recorded. Other operational checklist items above remain separately tracked
  and are not implied to be verified by this update.
