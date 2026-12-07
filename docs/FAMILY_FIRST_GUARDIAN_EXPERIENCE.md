# Family-First Guardian Experience (T08)

> Scope: turn the guardian portal from a "silent observer screen" into the family
> command center: the guardian owns the account, children are managed profiles
> with no email/phone, and lessons can be attended **as the child** from the same
> device or from the child's own tablet.

Source of truth: root `src/` + `backend/`. `platform/` is untouched.

## The journey we designed for

1. A mother registers a guardian account (name + phone + password).
2. Immediately after registration she adds her first child (name, age 4–17,
   gender, track, avatar) — no child email, no child phone, no invite code.
3. The family dashboard shows one deterministic "next step" per child
   (trial → trial result → plan/payment → lesson), plus a live join button.
4. At lesson time she either:
   - starts the lesson **as the child** (mic/camera, full student rights) from
     the shared laptop, or
   - watches silently as a guardian from another phone.
5. For a 9–12-year-old with an iPad, she issues a family login code + 4–6 digit
   PIN (or a 5-minute one-time QR) from *Child settings & tablet access*.
6. She can record the child's homework recitation and upload the transfer receipt
   without leaving the dashboard.

## Backend surface

| Method | Route | Access | Notes |
|---|---|---|---|
| `POST` | `/api/guardian/children` | guardian + active profile | Creates `User` (`isManagedChild`) + `Student` + `Guardian.children`; synthetic internal email only. Max 10 children. |
| `PATCH` | `/api/guardian/children/:studentId` | owner guardian only | Basic profile edits; self-created adult accounts are rejected (`CHILD_PROFILE_NOT_OWNED`). |
| `GET` | `/api/guardian/children` | guardian | Adds `age`, `gender`, `isManagedChild`, `canManageChild`, `hasKidAccess`, `avatarPreset`, `nextAction`. Never returns the synthetic email. |
| `GET` | `/api/guardian/family-overview` | guardian | Per-child `nextAction`, trial and subscription summary for the family hub. |
| `GET` | `/api/guardian/children/:studentId/kid-access` | owner guardian only | Current login code / PIN state / lock state. |
| `POST` | `/api/guardian/children/:studentId/kid-access` | owner guardian only | Issues/rotates `WN-KID-XXXXXX` + PIN + optional 5-minute QR (`qrDataUrl`). Weak PINs (`0000`, `1234`, …) rejected. |
| `DELETE` | `/api/guardian/children/:studentId/kid-access` | owner guardian only | Revokes code, PIN and QR. |
| `POST` | `/api/guardian/children/:studentId/trial` | linked guardian + minor | Reuses the canonical `/api/trials` pipeline (direct-teacher flow included); seats the child on the created trial session. |
| `POST` | `/api/auth/child-login` | public, rate-limited | `{childLoginCode,pin}` or `{qrToken}`. 5 failed PINs → 15-minute PIN lock; QR is one-time; response never contains an email. |
| `POST` | `/api/live/token` | guardian | `mode: 'child_participant'` + `studentId` issues a **student** LiveKit identity (`student:<childId>`) with full publish rights. Default stays observer. |
| `POST` | `/api/live/sessions/:roomId/*` | guardian via `?asStudent=` | Hand raise, mushaf pointer, whiteboard, game answers, listener bell and chat are executed as the child. |
| `POST` | `/api/homework/:homeworkId/submit` | student or linked guardian of a minor | Guardian uploads are owner-checked against the guardian **and** the child; `studentId` required. |

`GET /api/subscriptions/:id`, `POST /api/subscriptions/:id/renew`,
`POST /api/payments/subscription/:id/manual` already authorize a linked guardian
with `approveEnrollments` — managed children are created with that permission.

## Security invariants

- **IDOR closed:** every per-child route proves the `Guardian.children` link;
  profile editing and kid-access additionally require `managedByGuardian === req.user.id`.
- **Adults are never impersonated:** `child_participant`, `asStudent` and
  on-behalf homework all require `isManagedChild === true` or `age < 18`.
- **No real inbox required, none leaked:** the synthetic address lives only in
  `@family.wahywanamaa.local`, is stripped by `User.toJSON`,
  `sanitizeUserResponse`, guardian child cards and `presentManagedChild`
  (`hasRealEmail: false`).
- **Brute-force resistance:** child login is IP rate-limited (25/15 min) and
  PIN-locked after 5 failures; QR tokens are hashed at rest and expire in 5 min.
- **Separate LiveKit identities:** guardian observer (`guardian:<id>`) and child
  participant (`student:<childId>`) never collide, so a silent observer cannot
  kick the child's session.
- **Deactivated guardians** cannot keep child accounts usable: the child-login
  route checks `Guardian.isActive`.

## Data model

`backend/models/User.js` additions: `managedByGuardian`, `isManagedChild`,
`childLoginCode` (unique sparse), `childPinHash`, `childPinUpdatedAt`,
`childPinFailedAttempts`, `childPinLockUntil`, `childQrTokenHash`,
`childQrTokenExpires` (all secrets `select: false`).

`backend/services/managedChildren.js` owns validation, creation, profile update,
kid access issuance and the deterministic `computeChildNextAction` compass.

## Frontend surface

- `src/pages/Register/GuardianFirstChildStep.jsx` — post-registration wizard step.
- `src/pages/Login/index.jsx` — "Children sign-in" tab, PIN flow, QR deep-link.
- `src/pages/GuardianDashboard/AddChildModal.jsx` — create child (primary) or
  link an older child's existing account (secondary).
- `src/pages/GuardianDashboard/ChildSmartJourneyBanner.jsx` — the smart compass.
- `src/pages/GuardianDashboard/KidAccessPanel.jsx` — profile edits, code/PIN/QR.
- `src/pages/GuardianDashboard/HomeworkRecorder.jsx` — guardian records the
  child's recitation and submits it to the teacher.
- `src/pages/LiveRoom/LiveRoom.jsx` + `src/components/classroom/useClassroomSync.js`
  — `?asStudent=<id>` dual-mode participation and return to the family dashboard.

## Verification gates

Run before merging:

```bash
cd backend && npm test
cd .. && npm run build
npx eslint src backend --ext .js,.jsx   # changed files at minimum
```

Automated coverage added:

- `backend/tests/familyFirstChildren.test.cjs` — validation, synthetic email,
  weak PIN, smart compass ordering.
- `backend/tests/familyFirstRoutes.integration.test.cjs` — managed-child
  creation, cross-guardian IDOR (profile + kid access), weak PIN rejection,
  child-login wrong credentials, 5-attempt PIN lockout, QR login, no email in
  the response, adult `child_participant` denial, linked-minor success.

Manual device gates still required before calling the feature "verified":

1. Real guardian + child flow on a phone in under 90 seconds.
2. LiveKit: teacher sees the child's real name; mic/camera work; a second device
   joining as silent observer does not disconnect the child.
3. Kid tablet: scan QR → PIN → student dashboard; wrong PIN 5× → lock message.
4. Manual payment: guardian uploads a receipt, admin approves, child is seated
   exactly once.

## Configuration

`PUBLIC_APP_URL` (fallback: `APP_URL` → `FRONTEND_URL` → `SITE_URL` →
`CLIENT_URL` → request `Origin`) is used to build the absolute QR login URL so
the child's tablet opens the academy domain, not the API origin.
