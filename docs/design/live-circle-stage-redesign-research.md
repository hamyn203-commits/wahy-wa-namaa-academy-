# Live circle redesign — stage-specific screens

Status: **research brief / design discussion draft** (2026-12-24). No production UI is changed yet.
Scope of the first pass: the five-step **group-focused circle** flow (`group_focused`);
the same workspace families can then be mapped to other room profiles.

## 1. Direction in one sentence

Stop using one Mushaf-centric classroom with a changing step label. Make each of the five
steps its own purposeful screen, with its own central workspace, its own large primary action,
and only the secondary actions that belong to that step. Keep only a thin persistent strip
for live-session essentials (progress, mic, camera, leave/end, connectivity).

## 2. What the code does today (evidence from the repository)

### 2.1 The five steps already exist as data

`src/components/classroom/roomProfile.js` and `backend/services/classroomProfileService.js`
define the group-focused profile as:

| # | `activeStepId` | Arabic label | Pedagogical job |
|---|----------------|--------------|-----------------|
| 1 | `opening` | الاستفتاح والورد | Open the session, connect to the last stopping point and the day's portion |
| 2 | `circle_turns` | أدوار الحلقة | Run the recitation queue one learner at a time with a timer |
| 3 | `group_coaching` | تصحيح جماعي | Work through recitation mistakes with the group |
| 4 | `circle_challenge` | مسابقة الحلقة | Reinforce the lesson with a quick interactive challenge and stars |
| 5 | `harvest` | حصاد الحصة | Record attendance, scores, notes, homework and send reports |

The same file also defines `private_intensive` with five different step IDs
(`opening`, `major_review`, `new_recitation`, `tajweed_stop`, `harvest`) and shorter
profiles (`private`, `family_mini`, `trial`, `teacher_training`). Step lists are validated
server-side in `backend/services/classroomStateService.js`.

### 2.2 Changing the step currently changes almost nothing on screen

- `ClassroomWorkflowBar.jsx` resolves the current step with `resolveActiveStepInfo()` and
  renders: previous icon, current step badge (`1/5`), a **generic** «الخطوة التالية» button,
  and the same action row for every step: audio-first, Mushaf, Tools, Circle/Students,
  and (for learners) chat.
- `LiveRoom.jsx` renders the **same sanctuary layout** for every step:
  `ClassroomWorkflowBar → floating video → SyncedMushaf → CrescentHalaqahDock`.
- The step ID is otherwise used mainly for labels, marking previous steps complete, and the
  first-step resume ribbon. There is no step-specific workspace in `LiveRoom.jsx`.
- Specialized tools already exist, but are parked behind the «الأدوار»/«الأدوات» menus or a
  modal:
  - `CircleTurnManager.jsx` (queue, timer, hand raise, room lock, reciter-only mic policy)
  - `LiveQuranGameArena.jsx` (individual game modes, launch/reveal/reset, answer submission)
  - `InRoomHarvestCard.jsx` (per-student attendance, scores, notes, homework, report; a
    `role="dialog"` modal triggered at the end)
  - `SyncedMushaf.jsx` correction marks + `SmartQuranWhiteboard.jsx` + `TajweedMakharijModal.jsx`
- `CrescentHalaqahDock.jsx` keeps the circle queue, mic/camera, chat, permissions and
  end/leave controls visible in the same place in every step.

So today the five steps are **screens in name only**: the teacher gets one dense classroom
screen and must know which drawer/modal contains the action for the current teaching moment.

### 2.3 State and actions that already exist (reuse first)

| Area | Existing state / action | Where |
|------|--------------------------|-------|
| Workflow | `workflow.activeStepId`, `completedStepIds`, `stepStartedAtMs`; host may set any valid step or advance/previous | `classroomStateService.js`, `applyHostStatePatch` |
| Turn queue | `circleQueue.queue`, active reciter, timer duration/pause/reset/end/next, room lock, mic policy, hand raise | `CircleTurnManager.jsx`, `useTurnState`, `LiveRoom.jsx` handlers |
| Correction marks | `mushaf.pinnedMistakes[]` with `surahNumber`, `surahName`, `ayahNumber`, `wordText`, `type` (`memorization` / `tajweed` / …), `note`, `studentId`, `studentName`, `annotationId`, `timestamp`; add/resolve/remove actions | `classroomStateService.js`, `SyncedMushaf.jsx` |
| Learner privacy | Non-host `pinnedMistakes` are filtered to the student's own notes (or observed children for guardians) and peer names are stripped | `redactStateForViewer` in `classroomStateService.js` |
| Challenge | `activeGame` (`mode`, `prompt`, options, correct answer, duration, status, submissions, stars) + `engagement.studentStars/totalStars`; launch/reveal/reset/submit | `LiveQuranGameArena.jsx`, `classroomStateService.js` |
| Harvest | `InRoomHarvestCard` fields and persistence; pinned mistakes, visited pages and stars feed the summary | `InRoomHarvestCard.jsx` |

Challenge scoring today is **individual stars** (`studentStars`); there is no team model.
Correction marks are **per student**; a teacher-only class board can aggregate them, while a
student screen must keep the existing own-notes privacy rule.

### 2.4 What the real-phone acceptance exposed

Evidence: `docs/acceptance/2026-12-24-android-device-acceptance.md`.

- Two stacked headers (app header + room workflow bar) consumed a large part of the phone screen.
- Bottom tiles, chat badge, names and «الصلاحيات» overlapped; names truncated to «حسا…».
- A state-change toast covered the «3/5 تصحيح جماعي» step pill and next-step region.
- After starting a recitation turn, five controls shared one row (mute reader, +1 min, pause,
  camera, mic) while the stage content was still the Mushaf.
- A generic «الخطوة التالية» button gave no clue what the next screen would ask the teacher to do.
- The adaptive weak-network hint replaced the audio-first label with a long sentence.

## 3. UX research: what applies and what does not

Two Nielsen Norman Group references frame the heuristic:

- **[Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/)**:
  initially show only the most important options, expose specialized options on request,
  and make the transition obvious. Properly split disclosure improves learnability,
  efficiency and error rate; staged disclosure is useful for distinct steps with little
  interaction and is problematic when steps are interdependent.
- **[Wizards: Definition and Design Recommendations](https://www.nngroup.com/articles/wizards/)**:
  a wizard shows less per screen and reduces load; communicate a clear mental model
  (list of steps + current step), label next actions descriptively rather than generic
  «Next», make steps self-sufficient, save/resume state, and keep help adjacent rather than
  covering the workspace.

**Application to a live halaqah:** this is a repeated expert-led lesson, not a one-time
configuration wizard. A rigid wizard that locks the teacher to a linear order would be
hostile to live teaching: the teacher may need to jump back to correction, bring a learner
to the mic, or open the Mushaf mid-step. So the design should use **stage-specific
workspaces with host-controlled, resumable navigation**:

1. The five steps form a clear, persistent progress model, but the host can still jump to
   any valid step from the step rail (and previous steps remain reachable).
2. Each step shows only its own tools as primary actions; rare/advanced tools move to a
   single secondary «المزيد» sheet, not the main screen.
3. A thin persistent strip keeps live-session essentials available on every workspace:
   mic, camera, participants/raise-hand count, connectivity, and leave/end session.
   These are session-level controls, not pedagogy-specific controls.
4. The primary forward button names the destination and the action, e.g.
   «إلى أدوار الحلقة» ، «انتقل إلى التصحيح الجماعي» ، «ابدأ مسابقة الحلقة» ،
   «إلى حصاد الحصة». The final action is explicitly «إنهاء الحصة وإرسال التقرير».
5. Each workspace shows its own loading/empty/active/reconnecting state and keeps
   save/resume feedback in place. Toasts use one reserved inline slot that never covers
   the step rail or the primary action.

## 4. Proposed five screens (group-focused first pass)

### Shared shell

- **Compact top bar** (one row): back/secondary sheet, `الخطوة N من 5` + five-segment
  progress rail with current label, session clock, and a compact connectivity indicator.
- **Persistent essentials**: mic toggle, camera toggle, leave/end (with confirmation).
  These three stay thumb-reachable; no second toolbar row.
- **Stage header**: short title + one sentence "what this step is for".
- **Stage workspace**: the unique surface for that step (below).
- **Sticky bottom primary action**: one full-width action naming the next step/action;
  secondary actions are compact chips above it or in the stage content.
- **Secondary sheet**: rare tools (whiteboard, full roster, permissions, audio settings,
  chat, mushaf settings) live behind one «المزيد» trigger. No default «المصحف/الأدوات/الأدوار»
  menu row on every stage.
- **Notifications**: a single inline status slot near the stage header/above the primary
  action; no floating overlays over controls.

### Step 1 — الاستفتاح والورد (`opening`)

*Job:* settle the circle, recall where the learner stopped, open the today's portion.

- **Workspace:** a calm opening panel: today's circle + lesson goal; a prominent
  «آخر موقف» resume card (surah/page, last homework, open notes count — data already in
  `activeResume`); a Mushaf cover/preview with the current page; optional audio-first hint.
  No recitation timer, no game, no giant queue list here.
- **Host buttons:** «فتح الورد / اختيار السورة» (opens surah index), «متابعة من آخر موقف»,
  «تشغيل تلاوة الشيخ» (audio-first/ qari audio if available), and sticky forward
  «ابدأ أدوار الحلقة».
- **Student:** sees the same opening card read-only with «استعد للورد» / last-stop context;
  no host-only controls. Dismissing the resume card remains possible.
- **Reuse:** `activeResume`, `onJumpToResume`, `onDismissResume`, `onOpenSurahIndex`,
  `SyncedMushaf` page data; new surface only.

### Step 2 — أدوار الحلقة (`circle_turns`)

*Job:* run the recitation queue with a timer and minimal distraction.

- **Workspace:** current reciter hero tile (video/avatar, name, «القارئ الآن» badge),
  large countdown ring/numbers, pause state, upcoming queue rail, raised-hand count and
  completed count. If nobody is reciting: a large empty state «اختر أول قارئ» with the
  queue and «ابدأ الدور».
- **Host buttons:** «ابدأ الدور» / «الدور التالي»، «إنهاء الدور»، «+١ د»،
  «إيقاف/استئناف المؤقت»، «إعادة المؤقت»، «قفل المايكات للقارئ فقط»، «قفل الغرفة»،
  «اختيار مدة الدور». Student: «ارفع يدك / طلب الدور» (or lower hand), waiting position,
  and a clear message when the turn reaches them.
- **Reuse:** `CircleTurnManager`, `useTurnState`, `handleHostQueueAction`,
  `onToggleHandRaise`, `onToggleRoomLock`, `onToggleMicPolicy`, moderation state.
- **Sticky forward:** «إلى التصحيح الجماعي».

### Step 3 — تصحيح جماعي (`group_coaching`)

*Job:* turn the recitation mistakes into a short, shared correction moment.

- **Workspace:** a correction board, not a generic Mushaf page. A focused word/verse card
  at the top (surah/ayah, highlighted word, tajweed/memorization colour), a student
  selector/grouped list for the host, and a list of this session's marks:
  type chip (حفظ / تجويد / تشكيل), student label (host view), short note, resolved state.
  Selecting a mark opens its verse in the Mushaf at that word; adding a mark opens a
  compact correction form (word/ayah/type/note) or enters verse-selection mode.
- **Host buttons:** «أضف موضع تصحيح» (enter verse/word selection), «ثبّت على مصحف
  الطالب» (save mark), «تم التصحيح» (resolve/remove mark), «افتح المصحف على الموضع»,
  and optionally «اطلب إعادة» (returns to the learner's turn/raises their hand; to be
  confirmed as a small workflow action). Student sees only their own marks and the
  corresponding verse, with «فهمت الملاحظة» / «أعد المحاولة» as learner-facing status;
  never peers' notes or names.
- **Reuse:** `mushaf.pinnedMistakes`, `pinStudentMistake`, resolve/remove handlers,
  `SyncedMushaf` correction form behaviour (extract into a reusable panel),
  `onTeleportToWhiteboard` as a secondary action. Current privacy filtering must remain.
- **Sticky forward:** «ابدأ مسابقة الحلقة».

### Step 4 — مسابقة الحلقة (`circle_challenge`)

*Job:* a short, focused reinforcement game that makes the lesson memorable.

- **Workspace:** a game-show surface instead of a buried tab: pre-round setup (mode:
  ترتيب آية / أكمل الكلمة / الآية التالية, level, timer) → live prompt with large options
  and countdown → reveal with correct answer and explanation → compact leaderboard/stars
  from `engagement.studentStars` and round submissions. Host controls are in the stage;
  no Mushaf edit chrome on top.
- **Host buttons:** «ابدأ التحدي»، «تحدي من الصفحة الحالية» (if current page data exists),
  «كشف الإجابة»، «جولة جديدة»، «إعادة الضبط»، «إنهاء المسابقة». Student: answer options
  (existing `submitGameAnswer`), result after reveal, stars earned.
- **Reuse:** `LiveQuranGameArena` moved out of the «الأدوات» menu into the stage; existing
  launch/reveal/reset/submit actions; leaderboard uses existing stars, **individual**
  scoring in v1. Team scoring is not in the current backend and would be a separate
  approved enhancement.
- **Sticky forward:** «إلى حصاد الحصة».

### Step 5 — حصاد الحصة (`harvest`)

*Job:* close the lesson with an accurate, low-effort summary and next assignment.

- **Workspace:** a full harvest page, not a modal: session summary header (visited pages,
  stars, correction counts, attendance), per-student cards with attendance chips and
  scores/notes/homework, and a clear save/send status. One student → one simplified card;
  group → a scannable list. After the report is saved, show the locked summary and the
  send/end result in place, with retry if needed.
- **Host buttons:** «اعتماد الحضور» (per-student حاضر/غائب/معذور), «حفظ الحصاد»،
  «إنهاء الحصة وإرسال التقرير»، and a secondary «تخطي وإنهاء» only where the existing flow
  allows it. Student: read-only summary, homework and attendance after submission.
- **Reuse:** `InRoomHarvestCard` fields, persistence, saved/locked states and retry logic;
  refactor presentation from `role="dialog"` overlay into the stage workspace while
  preserving every save/idempotency/safety behaviour and its existing tests.
- **Completion:** this is the terminal step; do not show a generic "next" button.

## 5. Other room profiles

Keep one workspace registry keyed by step ID, so other profiles reuse the same components:

| Workspace family | Step IDs |
|------------------|----------|
| Opening | `opening`, `welcome`, `summon_welcome` |
| Turns / recitation | `circle_turns`, `recitation`, `new_recitation`, `major_review`, `sibling_turns`, `reading_check`, `hifz_tajweed_check` |
| Correction / coaching | `group_coaching`, `coaching`, `shared_coaching`, `tajweed_stop`, `tools_walkthrough` |
| Challenge | `circle_challenge`, `family_challenge` |
| Harvest / close | `harvest`, `placement`, `readiness_signoff` |

First pass implements and validates the five `group_focused` steps; mapping the remaining
step IDs keeps existing profiles functional and gives them the matching screen family.
`practice_handoff` (teacher training) can map to the current shared workspace until a
training-specific design is approved.

## 6. Implementation constraints and likely touch points

- `src/pages/LiveRoom/LiveRoom.jsx`: derive the active stage; render `StageWorkspace`
  components; keep LiveKit media, token/state sync, permissions, chat, harvest, end/leave
  behaviour intact. Remove/relocate default per-stage menu row from the visible chrome.
- `ClassroomWorkflowBar.jsx`: slim persistent shell (progress, essential controls,
  stage-specific forward label); keep desktop full step rail and mobile compact stepper,
  with host jump preserved. Generic `nextStep` label becomes a per-step descriptor in i18n.
- `CrescentHalaqahDock.jsx`: move pedagogy-specific controls (queue, hand raise, room
  lock) into the turns stage; keep only universal media/leave controls in the shell.
- `CircleTurnManager.jsx`, `LiveQuranGameArena.jsx`, `InRoomHarvestCard.jsx`: embed as
  first-class stage views rather than hidden tabs/modal; extract shared pieces where useful.
- `SyncedMushaf.jsx`: extract correction mark creation form/selection for coaching; keep
  in-stage select/teleport access; do not duplicate pin logic or break privacy redaction.
- Add stage-specific i18n keys to all nine locale dictionaries; never rely only on Arabic
  literals. New strings include stage purpose lines, descriptive transition labels, empty
  states and action labels.
- Tests to update/add: `roomProfile.test.mjs`, workflow/state backend tests, component
  tests for each workspace, Playwright teacher/student journeys, mobile viewport snapshots.
  Existing harvest hardening (save state, error/retry, idempotency) must remain green.

## 7. Figma deliverable plan (after owner links the file)

For each of the five stages, create/refresh:

- Teacher mobile (390×844 / RTL), teacher desktop (1440×900), student mobile.
- Key states: default, empty, active/in-progress, disabled/not-allowed, error/retry; for
  challenge also setup/live/revealed/leaderboard; for harvest also editing/saved/locked.
- Reusable components/variables: stage header, five-segment progress rail, primary CTA,
  media control cluster, correction note, queue card, answer option, harvest score row.
- Annotations: exact action → existing handler/state, touch target ≥44 CSS px, safe-area
  and RTL mirroring, toast/status slot, no overlays over the step rail/CTA.

## 8. Open product decisions (defaults proposed)

1. **Challenge scoring:** keep individual stars from the existing model for v1 (no teams
   unless separately approved; team UI would need new state/API).
2. **Correction visibility:** teacher sees all class marks; each student sees only their
   own notes and names are not exposed to peers (existing privacy rule). A public projected
   board can later show anonymous words only.
3. **Scope order:** group-focused five screens first; other profiles reuse the registry
   mappings above and can receive bespoke polish after the first pass.
4. **Host navigation:** steps remain freely jumpable by the host (not a locked wizard),
   so a live teacher can adapt; primary CTA is still a single descriptive forward action.

## 9. Sources

- Nielsen Norman Group, *Progressive Disclosure* — https://www.nngroup.com/articles/progressive-disclosure/
- Nielsen Norman Group, *Wizards: Definition and Design Recommendations* —
  https://www.nngroup.com/articles/wizards/
- Repository audit (2026-12-24): `roomProfile.js`, `classroomProfileService.js`,
  `classroomStateService.js`, `LiveRoom.jsx`, `ClassroomWorkflowBar.jsx`,
  `CrescentHalaqahDock.jsx`, `CircleTurnManager.jsx`, `LiveQuranGameArena.jsx`,
  `InRoomHarvestCard.jsx`, `SyncedMushaf.jsx`.
- Real-device acceptance observations: `docs/acceptance/2026-12-24-android-device-acceptance.md`.
