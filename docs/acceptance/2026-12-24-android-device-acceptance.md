# Android real-device acceptance — Redmi Note 8 — 2026-12-24

Status: **PASSED — interactive acceptance exercised on a physical Android phone**. This completes
the real-device item that remained after the service launch gate closed.

## Device and connection

- Physical device: **Redmi Note 8**, Android **11** (SDK 30), 1080×2340, screen on and unlocked,
  Accessibility enabled.
- Controller: **DroidPod 0.14.0** MCP server over Tailscale funnel, `phone:read phone:control`.
  The owner supplied the six-digit phone pairing code and approved the OAuth consent in the
  owner's browser. The temporary OAuth token was stored only in the OS temp directory and
  deleted after acceptance; no credentials or pairing code are in this repository.
- App under test: production teacher app `com.wahywanamaa.teacher` ("معلم وحي ونماء"),
  already signed in as the owner-provided production teacher test account.

## Flows exercised on the phone (real taps, not screen-load only)

- **Home:** opened app; greeting, upcoming-session card, follow-up radar, completed sessions
  (2), rating 5.0, available balance 75 EGP, quick tools and bottom tabs rendered. Briefly
  empty tree during the splash, then fully loaded; no crash.
- **Sessions / join window:** completed count 2, requests 0 and empty requests state loaded.
  After creating an owner-authorized temporary `group_circle` session at 14:07 Africa/Cairo,
  the upcoming tab showed count 1 and the session card. Its "دخول القاعة" button was enabled
  inside the join window and opened the in-app LiveRoom WebView with a countdown.
- **LiveKit real-device call (see below):** entered the production LiveRoom from the phone,
  enabled real camera and microphone, saw the PC student's video tile and the teacher camera
  preview, and after tapping "بدء الدور تسميع حسام" the student was shown as the current
  reciter ("القارئ الآن", 04:00 timer) while the teacher camera/mic stayed enabled.
- **Messages:** chat centre rendered search, filters and conversation rows. Opened the circle
  conversation; history, private-teacher marker, quick-reply templates, verse/attachment
  actions and composer loaded.
- **Students:** circles count 1 and students count 1 after refresh; the student row showed
  one completed session and schedule/message actions. Opened the student profile: progress
  stats, Quran plan steps, weakness radar and weekly-report share action rendered.
- **Assignments:** search, status filters, new-assignment actions and empty-state message
  loaded.
- **Wallet / payout gating:** available EGP balance 75, total earnings 75, withdrawn 0,
  under-review 0, minimum-withdraw notice; withdraw button correctly disabled below the
  100 EGP minimum. Switching to USD re-rendered amounts in dollars and changed the minimum
  to 10 USD; withdraw stayed disabled.
- **Mushaf correction and Khatma map:** correction screen loaded student selector, six
  existing marks, surah/juz selectors and entry fields. Switching to "خريطة الختمة (0/30)"
  rendered all 30 juz buttons and 0% progress. No changes were saved.
- **Circle live recitation queue:** queue screen loaded circle/session selector; selecting
  the session linked the queue and showed the student, a 04:00 turn timer, "ابدأ التسميع"
  and quick-evaluation controls. No queue data was mutated.
- **Leave flow:** "خروج" opened the confirmation dialog "مغادرة مؤقتة للقاعة؟" with
  temporary-leave, end-for-all and stay actions; choosing temporary leave returned to the
  Sessions tab.

## Real LiveKit call — phone teacher ↔ PC student

- Temporary session `6b2d09a9b9e251175e588353` (scheduled 2026-12-24 14:07
  Africa/Cairo), room `session_ef9fdd2e0a6acc60e4427c932dd43474`, created with the
  owner-authorized admin account and opened from the teacher app on the phone.
- Teacher media on the **real phone camera and microphone**: camera and microphone toggles
  enabled; teacher video tile showed a live camera preview; camera/mic remained "checked"
  in the accessibility tree and green in the screenshot.
- PC participant: Chromium student logged in through the production UI, obtained
  `POST /api/live/token` HTTP 200, opened the same production LiveRoom and joined LiveKit Cloud
  (`wss://wahy-wa-namaa-academy-kw2tijek.livekit.cloud/rtc/v1`). The PC side used Chromium
  synthetic camera/microphone.
- PC receiver WebRTC stats over ~190 seconds: **3696 decoded inbound video frames** plus one
  inbound audio stream from the phone, and **5634 encoded outbound video frames** plus one
  outbound audio stream from the PC student. Both camera and microphone toggles were enabled
  on the student page. The phone showed the student's video tile (labelled "القارئ الآن" after
  the turn was granted) and the teacher camera preview; the participant badge showed 1.
- Observations: while a media toggle coincided with a concurrent room-state update, the
  phone surfaced the app's retry banner "تغيّرت حالة الغرفة قبل تنفيذ الإجراء — حدّثنا
  الحالة؛ راجعها ثم أعد الإجراء." Re-reading the screen and retrying the camera/mic toggles
  succeeded and the banner cleared. The adaptive "الشبكة ضعيفة — فعّل وضع الصوت الصافي"
  hint appeared on the mobile network while media continued. No app crash or blocking room
  error occurred.
- Cleanup: after evidence capture the temporary session was cancelled through the admin
  session-control endpoint (HTTP 200, `status: cancelled`). No temporary session remains
  active and the student's session credit was not consumed. DroidPod screen lease was not
  held at release.

## Scope and limits

- This pass verifies a physical Android phone (real display, touch input via Accessibility /
  coordinate gestures, real camera and microphone) against the production teacher app and
  production LiveKit Cloud. The student side used a PC Chromium synthetic camera/microphone.
- Direct `RTCPeerConnection.getStats()` inside the Android WebView was not available via
  DroidPod; device-side proof is the phone's rendered media tiles/camera preview and UI
  state, plus the PC receiver's WebRTC inbound frame/audio counters.
- The remaining More-menu entries (AI assistant, achievement card, weekly schedule, messages
  to students, stats, evaluations, notifications) were visible but not opened in this pass.
  No claim is made for those unexercised entries, long-session stability or poor-network
  quality beyond the adaptive hint observed.
- Raw screenshots and result files remain in the untracked local `reports/acceptance/device/`
  tree because some screenshots show the live camera preview; only this sanitized summary
  (no phone numbers, emails, tokens or camera imagery) is committed:
  [device acceptance JSON](evidence/android-device-2026-12-24-summary.json).
