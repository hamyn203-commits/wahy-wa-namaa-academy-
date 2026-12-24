# Live circle redesign — stage-specific screens

Status: **research brief / design discussion draft** (2026-12-24). No production UI is changed yet.
Preliminary mobile visuals are in `docs/design/live-circle-wireframes.html`
(open in a browser; discussion wireframes only until Figma is linked).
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
  and «أرسل للسبورة» / «كبّر الكلمة» (existing whiteboard teleport / spotlight word).
  «اطلب إعادة» (returns to the learner's turn/raises their hand) is proposed and would
  need to be wired as a small workflow action. Student sees only their own marks and the
  corresponding verse, with «فهمت الملاحظة» as learner-facing status; never peers' notes
  or names. Mistake types in the existing backend are حفظ (`memorization`), تجويد
  (`tajweed`) and تشكيل (`tashkeel`).
- **Reuse:** `mushaf.pinnedMistakes`, `pinStudentMistake`, resolve/remove handlers,
  `SyncedMushaf` correction form behaviour (extract into a reusable panel),
  `onTeleportToWhiteboard` as a secondary action. Current privacy filtering must remain.
- **Sticky forward:** «ابدأ مسابقة الحلقة».

### Step 4 — مسابقة الحلقة (`circle_challenge`)

*Job:* a short, focused reinforcement game that makes the lesson memorable.

- **Workspace:** a game-show surface instead of a buried tab: pre-round setup (one of the
  six existing modes, level, timer) → live prompt with large options and countdown →
  reveal with correct answer and explanation → compact leaderboard/stars from
  `engagement.studentStars` and round submissions. Host controls are in the stage;
  no Mushaf edit chrome on top. The six existing modes are: رتّب كلمات الآية، الكلمة
  المفقودة، اكتشف الكلمة الدخيلة، سلسلة الآيات، صائد أحكام التجويد، سباق المتشابهات.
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
  stars, correction counts, attendance), per-student cards with the existing attendance
  toggle and scores/homework, a group summary note, and an auto-saved status. One student
  → one simplified card; group → a scannable list. After the report is saved, show the
  locked summary and the send/end result in place, with retry if needed.
- **Host buttons (as currently implemented):** per-student attendance toggle «حاضر /
  غائب» (the current harvest card has two states; the earlier session-card
  «معذور» option is separate), حفظ and تجويد star scores for attending learners,
  «الواجب القادم» per learner, «ملاحظة الحلقة» group summary, «اعتماد الحصاد وإنهاء
  الحصة» (submit), «البقاء في الغرفة», «تخطي وإنهاء» (end & evaluate later), and
  «إعادة محاولة التقارير وإنهاء الحصة» when reports fail. Headers show auto-save,
  saved-only, or pending-report status; edits lock after saving. Student: read-only
  summary, homework and attendance after submission.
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
5. **“Quran recordings” and “added sheikhs”:** current room has three static qari options
   and no in-room audio recording. Confirm whether the owner means listening/repeating the
   three sheikhs, recording learner recitations inside the room, or both. If recording is
   in scope, define consent, retention, storage and playback before drawing a record
   button; if adding sheikhs is in scope, define the approved sheikh list and audio source.

## 10. Deep room audit — the layers inside the room

The room is not one toolbar; it is **four stacked navigation/control layers** that all
compete for the same screen:

1. **Native mobile wrapper.** `mobile/teacher-app/app/live/[roomId].tsx` has its own top
   bar: live badge + session clock chip + step pill + observer chip, and buttons for
   `ملخص التحضير` (pre-class brief), `إنهاء` (end for all, when allowed) and `خروج`
   (temporary leave). It also shows a listener-bell alert strip and status feedback bar.
   The student wrapper `mobile/student-app/app/live/[roomId].tsx` has a live title,
   synced step label, stars chip, board-open pill, listener bell (`يقظ`) and leave, plus
   native game-answer controls and a post-session rating screen. `isEmbeddedMobile` hides
   some web end/leave controls because the wrapper already owns them.
2. **Web workflow bar (`ClassroomWorkflowBar`).** Room-lock/pointer chips; mobile
   previous/current-step/«الخطوة التالية»; desktop five step pills; audio-first, video
   minimize, «المصحف», «الأدوات», «الأدوار/الطلاب»; learner chat; first-step resume
   ribbon; optional sibling pills.
3. **Two worlds + a hidden sub-stage layer.** Web LiveRoom renders either the **stream
   sanctuary** (`SyncedMushaf` displayMode `stream`) or the **Samarkand manuscript**
   (`displayMode` `manuscript`, with gilded marginalia and a separate Compass modal).
   Independently, `activeTab` switches the visible sub-stage to `mushaf`, `whiteboard`,
   `games`, `circle` or `video` inside a `wn-substage-shell`. The five-step workflow is a
   **third, independent** navigation axis on top of these.
4. **Overlays and drawers.** `ClassroomActionDrawer` (Mushaf / Tools / Circle menus),
   `ClassroomChatDrawer`, `TeacherPermissionsModal`, `TajweedMakharijModal`,
   `InRoomHarvestCard` (dialog), `LiveEncouragementOverlay` (praise badges, listener
   alerts, opening/closing dua modal), plus native post-session rating.

This explains why the phone looked crowded: a step change only changes a label while all
four layers remain. A teacher can reach the same action from two or three different
places, and none of the step screens owns the action.

### Duplicate entry points found

| Action | Where it appears today |
|--------|------------------------|
| Timer pause / +1m / finish turn | Mushaf marginalia, `CrescentHalaqahDock`, `CircleTurnManager`, Action Drawer Circle section |
| Give/start a student's turn | Dock student seats, Action Drawer Circle rows, `CircleTurnManager` start button, Mushaf past-note row (`startReciter`) |
| Mark a mistake | Mushaf word gloss stamps (حفظ/تجويد/تشكيل + subtags), word popover, `InRoomHarvestCard` auto-summary |
| Chat | Workflow-bar learner chat, Dock chat seat/capsule, Mushaf mobile dock, substage/shell chat |
| Permissions | Dock Sheikh seat, Action Drawer Circle section, `TeacherPermissionsModal` (the actual settings) |
| Qari audio | Mushaf quick button/footer, Action Drawer Tools section, Compass modal |
| End/leave | Native wrapper top bar, Dock (desktop), Mushaf mobile dock, substage header, Compass modal |
| Whiteboard / games | Action Drawer Tools section, `ClassroomCompassModal` stage cards, Mushaf mobile dock (board), games modal/popover |

## 11. Complete control inventory (web room + native wrappers)

### 11.1 `ClassroomWorkflowBar`

- Room state chips: locked-room icon, student-pointer allowed (non-host), guardian/observer
  indicator in the dock.
- Host navigation: mobile previous icon, current step badge (`1/5` + label), generic
  «الخطوة التالية» or «حصاد الحصة» on last step; desktop full five-step pills, completed
  steps checked; tapping any pill jumps to that step; host only.
- Resume ribbon on step 1: last surah/page, last homework, open-mistakes count, actions to
  jump to last position or dismiss (host only).
- Quick controls: audio-first toggle (also warns with weak-network text), video
  show/minimize (if media and not audio-first), Mushaf menu, Tools menu (host), Circle /
  Siblings / Student menu (host), learner chat with unread badge.
- Plan chips: plan label (private, intensive, family, focused, trial, training), session
  elapsed time, stars; sibling pills only for `family_mini` with ≥2 learners.
- No step-specific CTA or step-specific action set today.

### 11.2 `SyncedMushaf` (both stream and manuscript worlds)

- Reading/navigation: surah/juz/page index (114 surahs, 30 juz, 604 pages), next/previous
  page and next/previous verse, select/highlight a word, word magnifier/spotlight, reading
  veil modes (`none`, `heads`, `alternating`, `full`), independent browsing lock for
  learners, font size, theme tone, page zoom/fullscreen where available.
- Teacher correction: select a word → stamp **حفظ / تجويد / تشكيل** mistake, optional
  tajweed subtag note, custom note; send verse/word to whiteboard (`Board breakdown`);
  mark a pinned or previous note as mastered/resolved; teacher can see current-session
  notes plus deduped open notes from earlier sessions (`studentOpenMistakes` from
  `GET /api/mushaf-progress/student/:id`).
- Learner helping: raise hand/request turn (depending on permissions), silently ring the
  «جرس المستمع اليقظ» (listener bell) to notify the teacher, pointer on a word when the
  teacher allows it, request turn from the marginalia/turn drawer; follow teacher veil/mode
  or read independently if allowed.
- Recitation HUD in manuscript marginalia: live reciter rosette, countdown, «يتلو الآن» /
  «دورك الآن», supervising teacher, total stars; teacher shortcuts there duplicate
  pause/+1m/finish turn.
- «حاشية» (marginalia) sections: current recitation rosette; precision gloss + correction
  stamps + send to whiteboard + magnifier; «Recorded Recitation Notes» list (text notes
  only — see §13) with mastered action; mobile bottom dock (raise hand / margin drawer /
  board / chat / end or leave).
- Qari quick action: button labelled «الحصري» (see §12 for hard-coded-label findings) and
  footer «إسماع الشيخ الحصري (آية N)»; plays/stops current ayah; repeat-after-qari toast.
- Student-facing notes are filtered server-side: a learner sees only their own marked
  words, observers only their observed children; peer names are stripped.

### 11.3 `CrescentHalaqahDock` (the crescent bottom dock)

- Teacher seat: opens `TeacherPermissionsModal`; learner seat cards show current reciter,
  waiting rank, minutes spent, mic/turn state.
- Host queue shortcuts: tap student seat to give mic/turn (`startReciter`), tap active
  seat to mark the recitation complete, «التالي في الطابور» (`nextInQueue`); waiting count.
- Learner social actions: raise/lower hand, listener bell, open chat (unread badge).
- Media capsule: mic and camera `TrackToggle` (or a locked button showing
  reciter-only/locked state and explaining why), host-only **screen share** on wider
  layouts, mute/unmute active reciter on server, guardian-watching chip, room-locked chip,
  permissions shortcut, chat, end/leave on desktop (hidden when embedded).
- Host timer actions when there is an active reciter: pause/resume, +1m, mute reciter.

### 11.4 `ClassroomActionDrawer` (three mutually exclusive menus)

- **Mushaf & reading comfort:** display style (Living Ayah Stream / Samarkand Manuscript),
  surah-juz-page index, toggle independent browsing for learners, font size
  (normal/large/x-large), theme (auto/parchment/night), audio-first mode, local qari volume
  (100% / 40% / mute).
- **Teaching tools (host):** Quran whiteboard, Live Challenge Arena (shows live badge if a
  game is active), full Video Stage; Tajweed Lab chips (madd/ghunnah metronome, makharij
  mirror, Noorani Qaida slate); Hifz veil modes; synced «master qari» select, play current
  ayah, repeat 3×, repeat pause, stop; five instant-praise badges; opening/closing ritual
  shortcuts in the compass variant.
- **Circle & turns (host):** family sibling switcher or circle roster (up to six rows;
  start/finish a learner's turn), «Next turn», «Full Turn Manager», reciter-only mic toggle;
  for private sessions a student word-pointer toggle; shared quick actions: chat,
  permissions, harvest/complete.
- Error handling: pending state, inline error, optional retry; no auto-replay after 409 or
  unknown outcomes; drawer remains open on failure for explicit re-apply.

### 11.5 `ClassroomCompassModal` (manuscript-world command center)

- Stage cards: stream Mushaf, manuscript Mushaf, whiteboard, games, circle, video; surah
  index; Tajweed Lab; permissions.
- Veil modes, independent browsing, qari select/play/repeat/pause/stop, five praise
  badges, opening/closing ritual, font size, tone, qari volume, audio-first, and
  end/leave actions.
- It duplicates many Action Drawer controls and is only reachable from the manuscript
  world — a maintenance and consistency risk for the redesign.

### 11.6 `TeacherPermissionsModal`

- Room lock/unlock; «follow teacher tab» lock/free toggle; learner mic policy (open /
  reciter-only / locked all); learner camera policy (open / reciter-only / locked all);
  chat mode (teacher only / everyone / locked); allow student word pointer; allow hand
  raises; per-student mute/unmute and remove/restore (with badges for muted/removed).

### 11.7 `ClassroomChatDrawer`

- Text messages only: teacher-editable pinned notice, quick replies (teacher/student
  chips such as audio-clear and recitation prompts), message history, input, send; input
  disabled when chat mode is locked. **No voice notes, attachments or recordings** in the
  live-room chat; those exist in the separate Messenger.

### 11.8 `LiveEncouragementOverlay`

- Five instant praise badges with stars (MashaAllah, masterful tajweed, solid hifz,
  excellent madd/ghunnah, excellence star); floating badge animation.
- Attentive-listener alerts from learner bell: host can click a student chip to award a
  star or clear all alerts; non-host alerts are redacted to their own.
- Opening/closing dua ritual dialog (session rituals: opening, closing) with close and
  «Amen — begin/close/follow» actions; the host can trigger the ritual from the tools.

### 11.9 `CircleTurnManager` (full turn manager, also embedded in sub-stage)

- Room lock, reciter-only mic toggle, learner hand raise/lower.
- Current reciter, countdown ring, turn presets (2/3/4/5 minutes), pause/resume, reset
  timer, end current turn & mark completed, next in queue.
- Queue list of waiting learners, completed and reciting badges, online/offline status,
  roster with start/finish actions; absent students handled via roster.

### 11.10 `LiveQuranGameArena`

- Six modes (`classroomGamesData.js`): رتّب كلمات الآية، الكلمة المفقودة، اكتشف الكلمة
  الدخيلة، سلسلة الآيات، صائد أحكام التجويد، سباق المتشابهات.
- Levels: all / beginner (Juz Amma) / intermediate (Tabarak) / advanced (long surahs);
  duration presets; launch round, reveal answer, new challenge/reset; page-based quick
  generators for order, missing word and next verse from the open Mushaf page.
- Student answers; round submissions capped at 25; first correct earns 3 stars, later
  correct 2, wrong 0; `activeGame.submissions`; engagement `studentStars` / `totalStars`.
  No team model in backend (confirmed).

### 11.11 `SmartQuranWhiteboard`

- Three modes: verse/tajweed analysis board; kids tracing and phonetic syllable cards;
  individual student mini-boards.
- Board permissions: teacher-only, allow student writing, delegate a student, per-student
  boards, freeze/unfreeze student boards, showcase a student's board, clear all student
  boards.
- Tools: pen/stamps/eraser, undo, clear, custom word/verse display, show/hide tashkeel,
  split syllable cards / merge word, compare mutashabihat, choose tracing letter, save
  current board as PNG.
- Review controls: award mastered (+2 stars), request retry, close student board.

### 11.12 `TajweedMakharijModal` (synced Tajweed Lab)

- Tabs: madd/ghunnah metronome (2/4/5/6 counts; tahqeeq/tadweer/hadr tempo; start/stop
  pulse), makharij mirror (five articulation zones and 28-letter drill), Noorani Qaida
  slate (letter + haraka selection). Teacher updates appear on learners' screens live.

### 11.13 `InRoomHarvestCard`

- Host-only save/approve flow with star pickers (1–5) for memorization and tajweed,
  per-student attendance toggle حاضر/غائب, homework, group summary note, surah/ayah range
  for single/trial modes, trial level/track recommendations, draft auto-save, locked
  state after save, report delivery, «البقاء في الغرفة», «تخطي وإنهاء», submit/approve,
  retry reports & end, and explicit saved-only/pending-report messages. Lazy-loaded with
  a loading state. These safety/idempotency behaviours must survive moving it into a
  stage workspace.

### 11.14 Role matrix (current)

| Capability | Host teacher | Student | Guardian observer |
|------------|--------------|---------|-------------------|
| Step navigation and forward CTA | ✓ | — | — |
| Give/next/finish turn, timer controls, mute reciter, room lock | ✓ | — | — |
| Raise hand, listener bell, request turn | — | ✓ (when allowed) | — |
| Mushaf navigation / display / veil | ✓ | follows teacher unless allowed | follows; watch-only |
| Add/resolve correction notes | ✓ | own notes read-only | observed child only |
| Qari select/play/repeat/stop | ✓ | receives synced audio, follows visuals | receives |
| Chat | reads/sends per chatMode, pins notice | only if chatMode allows | read-only/hidden per policy |
| Challenge launch/reveal/reset | ✓ | answers / sees result | watch-only |
| Whiteboard editing | ✓ | only when delegated/mini-boards allowed | watch-only |
| Harvest/report | ✓ | read-only after completion | sees permitted reports |
| Mic/camera/screen share | ✓ (screen share wider layouts) | only if policy allows | locked |

## 12. Quran audio, reciters and “the added sheikhs”

- The only reciter list is the static `QARI_OPTIONS` in
  `src/components/classroom/classroomGamesData.js`:
  **الشيخ الحصري (المصحف المعلّم)** (`Husary_Muallim_128kbps`), **الشيخ محمد صديق المنشاوي**
  (`Minshawy_Murattal_128kbps`) and **الشيخ مشاري العفاسي** (`Alafasy_128kbps`).
  There is no admin/database-managed sheikh directory, no upload/add-sheikh screen and no
  per-teacher preferred sheikh setting in the current repository.
- Playback is ayah-by-ayah from EveryAyah:
  `https://everyayah.com/data/{reciter}/{surah3}{ayah3}.mp3`. Each client downloads/plays
  the mp3 locally; there is no server-side audio proxy, playlist or caching layer here.
  Adding a new sheikh requires a code change (options + nine-locale labels), a valid
  EveryAyah folder and checking availability/CORS/quality; it is not a configuration-only
  action.
- Synced state is `classroomState.mushaf.qariAudio`: `{reciter, surah, ayah, repeat,
  pauseAfterEach, playing, nonce}`. Backend allows repeat 1–5, pauseBetween repeats
  waits roughly 3–8.5 s (clamped to the ayah duration) and shows a repeat prompt; host UI
  exposes play current ayah, repeat 3×, repeat pause, stop. Local volume options are
  100% / 40% / mute. Only the host can trigger play/stop; all clients follow from the
  synced state.
- **Found defects/labels to fix in the redesign:** the quick button and footer always say
  «الحصري» (`husaryShortBtn`, `playHusaryFooterBtn`), and the repeat toast always names
  «الشيخ الحصري» (`repeatAfterQariToast`) even if Minshawi or Alafasy is selected. Also
  `selectedReciter` is local initial state (`Husary_...`) and is not visibly re-hydrated
  from the synced `qariAudio.reciter` on join; verify before shipping so the selector
  reflects the actual sheikh.
- **Design placement:** reciter choice + listen/repeat is a teaching/modeling tool, not a
  global toolbar fixture. Proposal: surface it contextually in **الاستفتاح/التهيئة**
  (listen to today's ayah before recitation) and **التصحيح الجماعي** (listen then repeat
  the correct model); label every action with the current sheikh's name. Keep it behind
  the secondary sheet in turns if needed; never leave a stale «الحصري» label.

## 13. What “Quran recordings” means in this codebase

There is **no in-room audio/video recording feature** today:

- `LiveRoom.jsx`, `backend/routes/live.js`, `classroomStateService.js` and mobile live
  wrappers contain no recording/egress start, stop, storage or playback flow. LiveKit
  recording/egress is not wired for these rooms.
- `backend/models/Session.js` has a `recordingUrl` field, and `StudentDashboard` has a
  recordings tab that will show a session's `recordingUrl` if one exists, but no live
  route writes it; users normally see the empty state «لا تسجيلات بعد / لا تسجيل متاح».
- In the live room, the «Recorded Recitation Notes» section of the Mushaf marginalia is
  **textual**: current `pinnedMistakes` plus past open annotations from
  `/api/mushaf-progress/student/:id` (surah/ayah/word/type/note/student/time). It shows no
  audio play button.
- Real audio recording exists elsewhere, outside the live room:
  - Student homework: direct recitation recording and submit from the student mobile app
    (`تسجيل تلاوة الواجب`) and StudentDashboard's recitation tools; voice notes in
    `AcademyMessenger` (`MessengerComposer` with `MediaRecorder`).
  - Teacher feedback: `VoiceFeedbackRecorder` in the teacher mobile app (short voice note
    for feedback, max ~60 s) and teacher profile media recordings (`audioRecordings`).
  - `ClassroomChatDrawer` is text-only; it does not accept voice notes or attachments.

Implication: if the owner's phrase «تسجيلات القرآن» means **hearing the three sheikhs**
(mushaf audio), that exists and should be surfaced in the right stage. If it means
**recording student recitations inside the live circle**, that is a new feature requiring
consent/privacy rules, mic capture and storage, retention, permissions, admin/guardian
visibility, playback UI and tests. Do not draw a fake record button as if it already
works; decide the scope explicitly.

## 14. Additional risks and design findings from the deep audit

1. **Too many navigation paradigms:** 5-step workflow vs Mushaf display world vs sub-stage
   tabs vs drawers. A user can be on step 3 but in `whiteboard` sub-stage, inside a menu,
   in manuscript world, with a modal above it. The redesign should make `activeStepId`
   own the main workspace and collapse rare tabs into contextual tools.
2. **Mobile/web duplication:** the native wrapper already shows a step pill, clock, end
   and leave; the web workflow bar adds another complete header below it. Embedded mode
   must not render a second header/duplicate exit controls; coordinate native labels with
   the five stage workspaces.
3. **Control reachability vs discoverability:** host actions like starting a specific
   student's turn live in seats, roster rows, the Mushaf past-note list and the drawer;
   learners' main action (raise hand) appears in three places. Dedicated stages should
   centralize each action without removing accessibility shortcuts.
4. **State/observability:** `activeStepId`, `completedStepIds`, `stepStartedAtMs` already
   persist and host jump is server-validated. No server schema change is needed for
   routing the five screens. Timer, queue, game, pinned mistakes, stars and harvest state
   are already synced.
5. **Declarative labels:** replace generic next labels with step-specific labels in all
   nine locale dictionaries, plus narrator strings for the chosen sheikh and any new
   stage empty states.
6. **Do not claim built-in recitation recording:** see §13; if required, scope separately.

## 15. Updated screen composition after the deep audit

The five stage screens keep the same direction, with these concrete placements:

| Stage | Owns in the workspace | Moves to secondary «المزيد» |
|-------|-----------------------|------------------------------|
| 1. الاستفتاح والورد | Resume card, surah/page opening, opening dua (optional), qari listen/repeat with current-sheikh name, primary «ابدأ أدوار الحلقة» | Mushaf display/font/tone, whiteboard, settings |
| 2. أدوار الحلقة | Active reciter hero + video tile, countdown ring, queue, hand raises, room lock, reciter-only mic, +1m/pause/finish, next-turn | Qari modeling, chat, rare display settings |
| 3. تصحيح جماعي | Session correction board, selected word/verse, add stamp/note, resolve, open in Mushaf, spotlight/whiteboard teleport, qari model for the correction | Full whiteboard editor, Tajweed Lab, display settings |
| 4. مسابقة الحلقة | Full game arena: 6 modes, level/timer, page-generated rounds, launch/reveal/reset, submissions, leaderboard/stars | Chat, Mushaf/display settings, whiteboard |
| 5. حصاد الحصة | Full harvest form and saved/locked state; present/absent, Hifz/Tajweed stars, homework, group note; approve & end, stay, skip/end later, retry reports | Rare tools hidden while closing; native end is superseded by this screen |

Universal shell for all stages: compact step/progress header + a single essential media
cluster (mic, camera, host screen share on supported widths, leave/end) + one inline
status slot. On embedded mobile, rely on native wrapper for leave/end and step pill to
avoid duplicate chrome; keep the web stage header minimal. This is the biggest structural
change needed to deliver the owner's instruction.

## 16. Sources

- Nielsen Norman Group, *Progressive Disclosure* — https://www.nngroup.com/articles/progressive-disclosure/
- Nielsen Norman Group, *Wizards: Definition and Design Recommendations* —
  https://www.nngroup.com/articles/wizards/
- Repository audit (2026-12-24): `roomProfile.js`, `classroomProfileService.js`,
  `classroomStateService.js`, `LiveRoom.jsx`, `ClassroomWorkflowBar.jsx`,
  `CrescentHalaqahDock.jsx`, `CircleTurnManager.jsx`, `LiveQuranGameArena.jsx`,
  `InRoomHarvestCard.jsx`, `SyncedMushaf.jsx`.
- Real-device acceptance observations: `docs/acceptance/2026-12-24-android-device-acceptance.md`.
- Deep room audit (2026-12-24): `ClassroomActionDrawer.jsx`, `ClassroomCompassModal.jsx`,
  `ClassroomChatDrawer.jsx`, `TeacherPermissionsModal.jsx`, `LiveEncouragementOverlay.jsx`,
  `CircleTurnManager.jsx`, `LiveQuranGameArena.jsx`, `SmartQuranWhiteboard.jsx`,
  `TajweedMakharijModal.jsx`, `InRoomHarvestCard.jsx`, `HalaqahVideoStage.jsx`,
  `CrescentHalaqahDock.jsx`, `classroomGamesData.js`, `src/i18n/ar.js` live keys,
  `mobile/teacher-app/app/live/[roomId].tsx`, `mobile/student-app/app/live/[roomId].tsx`,
  `backend/models/Session.js`, `backend/models/Teacher.js`, `mobile/teacher-app/src/components/VoiceFeedbackRecorder.tsx`,
  `src/components/messenger/MessengerComposer.jsx`.
