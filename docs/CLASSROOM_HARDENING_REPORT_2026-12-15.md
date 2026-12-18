# Classroom hardening report - 2026-12-15

Scope: the current root `src/` and `backend/` classroom implementation, reviewed against `Wahy_Wa_Namaa_Live_Classroom_Report.pdf`. Work is local on `codex/live-classroom-hardening`. Existing working-tree changes were preserved. Nothing was committed, pushed, merged or deployed during this hardening work.

## Engineering decision

Retain the current classroom architecture and improve it in measured iterations. The existing profile/workflow/cache implementation is useful; a wholesale rewrite would add risk before the confirmed integrity defects are closed. Correct attendance, recoverable report saving, ordered synchronization and safe room closure come before further visual redesign.

## Closed-loop fixes

- Attendance no longer assumes that a small roster attended. A shared `family:child-one+child-two` connection correctly contributes both user IDs. All-absent group attendance is saved honestly and cannot be changed into attendance just to complete a session.
- Harvest report failures leave the teacher in the room with an error and retry action. Completion progress and canonical attendance are retained, so retry does not repeat locked attendance/completion operations. Presence/page changes and reopening the dialog preserve the current draft.
- Canonical HTTP/SSE versions fence off old state; fast packets include a server base version and monotonic timestamps. Out-of-order PATCH responses cannot regress state. A rejected optimistic projection triggers recipient refresh and restores confirmed local state even if the reconciliation GET fails.
- SSE terminal 401/403/404 responses stop retrying. Transient failures schedule a single reconnect timer, which cleanup cancels.
- Room-ended broadcasts occur only after server confirmation. The teacher stays connected on failure and can retry. A ref prevents rapid duplicate end requests. Harvest stays available if the room itself fails to close.
- Font, surface-tone and repeat-pause selections consistently dismiss their drawer; selection state is exposed through `aria-pressed`. Harvest lazy loading has a visible status instead of an empty fallback.
- A family report cannot complete before its roster loads or with no attendee. Family mode is detected from the room profile even when the roster is temporarily empty. All nine web locales include translated roster, attendance, retry and partial-save messages.
- Harvest controls identify the pupil in their accessible names, report selected states, and lock edits while saving or after the report is saved. The room stage keeps the Harvest component mounted after first opening, so staying in the room and reopening it preserves a failed room-closure retry without duplicate reports.

## Verification

The second loop extended acceptance to the real `ClassroomStageCore`, rather than only mounting Drawer and Harvest separately. It exposed missing accessible names on compact phone menu buttons, now fixed using the existing localized names. Harvest also distinguishes a saved report from a failed room closure: retry closes the room without persisting the same assessment again. Its mounted draft and saved progress survive closing and reopening from the production stage.

The report endpoint validates recipients before data changes and saves each whole report batch before notification side effects. WhatsApp dispatch now has a persistent per-session/student/report-version delivery ledger with an atomic MongoDB claim, stable fingerprint, attempt/status, provider acknowledgment and message ID. Concurrent identical submissions claim once; acknowledged sends remain acknowledged even if writing the legacy Session marker fails. Explicit provider rejection may be retried; ambiguous network, timeout, and server-error outcomes remain `unknown` and are not automatically resent. This favors avoiding duplicate guardian messages over automatic recovery, so an unknown or stale `sending` record requires operational review and an explicit resend path is not yet implemented. Provider callbacks/delivery receipts and external exactly-once semantics are still unverified; do not promise exactly-once delivery.

| Suite | Latest successful result | Scope |
| --- | ---: | --- |
| Backend Node tests | 481/481 | Full backend suite, including report batch validation, persistent delivery claim concurrency/retries, ambiguous WhatsApp outcomes and classroom role/profile checks |
| Classroom client Node tests | 96/96 | Actual hook/handler/component logic with controlled hooks/API/channels; includes ordering, rejection, family roster timing, retries, attendance and visible WhatsApp delivery warnings |
| Teacher app contract tests | 17/17 | Run through the app's test script, including its required TypeScript compilation |
| Playwright browser tests | 39/39 | Real `ClassroomStageCore`, Drawer and Harvest across phone, tablet and desktop, including student, guardian and shared-family-device journeys with local controlled APIs |

The combined total is now 633 passing test cases across different layers, not 633 end-to-end journeys. Browser acceptance covers keyboard focus, Escape/restore, one active drawer, reachable controls, all-absent handling, report-failure retry, closure-only retry after reopening, attendance/rating controls with screen-reader names, student access, guardian read-only access, and changing the active child on a shared family device without disconnecting. The latest 39-case matrix passed on phone, tablet and desktop; its Playwright output was directed to the system temporary directory to keep generated artifacts out of the workspace. The earlier focused browser and Axe reports remain `reports/classroom-loop-2026-12-15/browser-final-report/index.html` and `reports/classroom-loop-2026-12-15/axe-final-report/index.html`; they predate the added role journeys. Axe 4.10.3 found no automated violations in the stage/drawer/Harvest scans; contrast evaluation remained inconclusive, so this is not a compliance certification. Local command logs are in `reports/classroom-loop-2026-12-15/`.

Earlier verification runs caught regressions while the next fix was in progress and an HMR module-identity issue in the local browser fixture. The fixture imports the same Vite-transformed I18n and ToastProvider module URLs as the rendered components. On December 16, 2026, the expanded browser matrix passed 39/39, the full backend suite passed 481/481, and classroom client tests passed 96/96. Route-level report tests verify concurrent submissions claim once, unknown outcomes do not auto-resend, explicit failed sends remain retryable, and acknowledged sends are not repeated after a legacy session-marker write failure. The existing release, safety, route, design and build checks are unchanged. WhatsApp service syntax checks pass. Earlier failed/superseded logs are retained beside the saved reports. A raw invocation of the native test file initially failed because its compiled temporary modules were absent; the supported `npm --prefix mobile/teacher-app test` command passes all 17 tests.

## PDF claims and practical limits

| Claim | Assessment |
| --- | --- |
| Six adaptive profiles | Present in client/server code and scoped tests |
| Cache of 25 pages, five adjacent prefetch pages | Supported; five pages total, not five per direction |
| Mushaf always exceeds 80% of the screen | Not demonstrated; drawers deliberately overlay content. Measure reading mode separately from editing/tools mode |
| Synchronization below 80 ms | Not measured against a live network; local fast-path tests do not establish a latency guarantee |
| Nine languages everywhere | Web workflow dictionaries exist for nine locales; audited native classroom strings/contracts are Arabic/English |
| Full device and LiveKit acceptance | Pending; local fixtures do not verify external services or physical devices |

## Remaining work

1. Exercise teacher/student/guardian/shared-device journeys in real LiveKit sessions on physical phones and tablets, with reconnects and measured latency.
2. Exercise the delivery ledger against a disposable MongoDB instance, add operator visibility and reconciliation for stale `sending` or `unknown` records, and verify provider receipts/idempotency behavior before making external exactly-once claims. Application-level claims suppress repeated delivery for the same session, student, report content and recipient, but they do not prove the provider delivered exactly once.
3. Decide whether drafts must survive full reload; current preservation covers the mounted room and dialog reopening.
4. Migrate legacy fast-packet clients to versioned packets and verify authenticated SSE recovery after credentials/access change.
5. Measure Mushaf space and native/web chrome on actual devices, then refine the compact layout using those measurements.

No external-service verification flag was set. This report does not close T07/T08 device/provider acceptance or declare public-launch readiness. Both production readiness gates and the documented real external-service evidence remain required.
