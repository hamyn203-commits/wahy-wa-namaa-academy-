# خطة فريق الوكلاء — فحص مشروع أكاديمية وَحْيٌ وَنَمَاء

تاريخ الفحص: 2026-12-15
المسار: `D:\my prject\wa-namaa-academy`

> ملاحظة عن طريقة الفحص: في هذه الجلسة لا يوجد وكيل متاح للكود إلا وكيل البحث في الويب، لذلك تم الفحص مباشرة بقراءة الملفات الأساسية وسطور الربط. الفحص أدناه هيكلي ومركّز على المداخل والربط، وليس مراجعة سطر بسطر لكل 67,000 سطر باك إند و158,000 سطر فرونت إند؛ توزيع الفريق في القسم 4 مصمم ليكمل هذا الفحص.

---

## 1. الخريطة العامة للمشروع

| الطبقة | المكان | الحجم | التقنية |
|---|---|---|---|
| واجهة الويب | `src/` | 309 ملف (150 صفحة، 81 مكوّن، 53 أكثر) | React 19 + Vite 8 + React Router 7 + Tailwind 4 + framer-motion |
| الـ API | `backend/` | 183 ملف JS (55 route، 63 model، 32 service) | Express 5 + Mongoose 6 + JWT + Zod |
| قواعد البيانات | MongoDB Atlas | — | معاملات تتطلب replica set |
| التخزين | `backend/services/objectStorage.js` | — | Vercel Blob أو S3-compatible |
| الجلسات المباشرة | LiveKit + `backend/routes/live.js` | — | `livekit-server-sdk` + `@livekit/components-react` |
| تطبيقات الموبايل | `mobile/student-app`, `mobile/teacher-app` | تطبيقان | Expo 52 + React Native 0.76 + expo-router |
| SEO والبناء | `src/seo/`, `vite.config.js`, `scripts/submit-indexnow.mjs` | — | توليد صفحات ثابتة لكل لغة + sitemap |
| الاختبارات | `backend/tests` + `backend/test` (98 ملف) + `e2e/` (8 specs) | — | node:test + Playwright |
| النشر | `vercel.json`, `.github/workflows/` (13 ملف) | — | Vercel Git Integration (فرونت + API) |
| قديم/مجمد | `platform/` (Next/Nest scaffold) | — | لا يُعدّل حسب `AGENTS.md` |
| مستقل عن البناء | `marketing/`, `promo-3d/` | مشاريع Remotion/فيديو | غير مرتبطة ببناء الموقع |
| مهارات وقواعد | `.agents/skills/` (53 مهارة)، `.agents/rules/`، `.cursor/rules/`، `AGENTS.md`، `ROADMAP.md`، `docs/` | — | تعليمات الوكلاء وسكربتات الفحص |

---

## 2. كيف ترتبط الأجزاء (خرائط التدفق)

### 2.1 مدخل الويب والتوجيه
- `src/main.jsx` → `src/App.jsx`.
- شجرة المزوّدات: `ErrorBoundary` → `I18nProvider` → `MarketProvider` → `AuthProvider` → `ToastProvider` → `Router`.
- كل الصفحات محمّلة كسولاً عبر `lazyPage(withChunkRetry(import))`.
- المسارات تحت مسارين: `/` و`/:locale` عبر `LocaleLayout` (9 لغات: ar, en, fr, de, tr, ur, id, ms, ku؛ RTL: ar, ur, ku).
- الحراسة:
  - `ProtectedRoute` يتحقق من `useAuth` والدور (`roles`) ويحوّل لصفحة الدخول مع `redirect`.
  - `StudentShell` / `StudentPublicRedirect` تغيّر تجربة الطالب المسجّل: صفحات التسويق تتحول للوحة، وصفحات مثل المعلمين والخطط تمرّ بسياسة `lockPolicy` المرتبطة بـ `useStudentTeacherLock` (قفل اختيار المعلم).
  - `DashboardRedirect` يحوّل مسارات الأدوار القديمة للوحات الجديدة.
- الاتجاه واللغة: `src/i18n/index.jsx` يحمّل قاموس اللغة كسلاً (عدا `ar`) ويدمج مع `ar`/`en` كاحتياطي عميق؛ `document.dir` و`lang` يُضبطان من `lib/locale.js`.

### 2.2 الاتصال بالـ API
- `src/lib/api.js`: عميل واحد (`api.get/post/put/patch/delete`) يستخدم `API_BASE_URL` من `src/config.js`.
- التوكن: `src/lib/authSession.js` يحفظ access token في الذاكرة فقط، ويجدّد عبر `POST /api/auth/refresh` بكوكي HttpOnly، مع قفل تبويبات (`navigator.locks`) ومزامنة عبر `BroadcastChannel` (`wn_auth_sync`).
- `useAuth.jsx` هو مصدر الحالة: `login`, `childLogin`, `googleLogin`, `register`, `logout`, `updateProfile`, `saveOnboarding`, `saveLearningTrack`, `authFetch`.
- يوجد 91 ملف واجهة يستخدم عميل الـ API، و28 استدعاء `fetch(` مباشر في `src/` (بعضها مقصود في تدفقات الدخول/التسجيل/التجديد).
- الموبايل يستخدم `mobile/*/src/lib/api.ts` ونفس مسارات `/api/*` مع `EXPO_PUBLIC_API_BASE_URL`؛ الجلسة تُمرَّر للويب داخل WebView عبر حدث `wwn:mobile-token` و`sessionStorage`.

### 2.3 مدخل الباك إند
- `backend/server.js` يشغّل `app.js`، يتصل بـ MongoDB، ويبدأ المجدول الداخلي (`scheduler.js`) إلا إذا `ENABLE_IN_PROCESS_SCHEDULER=false`.
- `backend/app.js` يركّب: helmet + CORS بقائمة أصول موثوقة + Rate limiting متعدد الطبقات + تطهير المدخلات (إزالة `$` و`.` و`__proto__` ووسوم script) + تحديد السوق (`detectMarket`) + مورجان بدون query + فحص جاهزية/إطلاق + 50+ مجموعة مسارات تحت `/api/*`.
- المصادقة في `backend/middleware/auth.js`: JWT HS256، access قصير (15m) وrefresh (7d)، إعادة استخدام/إبطال عبر `refreshTokenVersion` و`consumedRefreshJtis` و`revokedAccessJtis`، فحص مباشر من قاعدة البيانات لكل طلب (حالة الحساب، القفل، الدور، الإبطال)، بوابة قبول المعلم (`utils/teacherAccess`)، وسماح refresh token في body لتطبيقات الموبايل الأصلية فقط.
- الأدوار: `student`, `guardian`, `teacher`, `admin`, `supervisor`.
- فحوص الجاهزية: `/api/health`, `/api/readiness`, `/api/launch-readiness` (الأخير يعتمد `config/launchReadiness.js` وأعلام تحقق خارجية).

### 2.4 المجالات الرئيسية وربطها
| المجال | مسارات الباك إند | خدمات/نماذج | صفحات/مكوّنات واجهة |
|---|---|---|---|
| الحساب والأدوار | `auth.js`, `verification.js`, `setup.js`, `adminPeople.js` | `User`, `VerificationCode`, `IdentityLink`, `TeacherInvite` | `Login`, `Register`, `ForgotPassword`, `ResetPassword`, `ProfileSetup`, `Settings` |
| الطالب والمعلم | `students.js`, `studentDashboard.js`, `teachers.js`, `teacherDashboard.js`, `teacherUpdates.js`, `reviews.js`, `teacherProfileChange.js` | `Student`, `Teacher`, `TeacherLedger`, `TeacherProfileChangeRequest`, `Review`, `StudentTutorPreference` | `StudentDashboard`, `TeacherDashboard`, `Teachers`, `TeacherProfile`, `TeacherRegistration` |
| ولي الأمر والعائلة | `guardians.js`, `guardian.js` | `Guardian`, `GuardianInvitation`, `GuardianDraft`, `User.isManagedChild/managedByGuardian` | `GuardianDashboard`, `components/kids`, `lib/childDisplay.js` |
| الدورات والتعلّم | `courses.js`, `lms.js`, `lessons`, `progress.js`, `quizzes.js`, `assignments.js`, `homework.js`, `certificates.js`, `mushafProgress.js`, `assessments.js`, `gamification.js` | `Course`, `Lesson`, `Enrollment`, `Progress`, `Quiz`, `Assessment`, `Assignment`, `HomeworkSubmission`, `Certificate`, `MushafProgress`, `Gamification` | `Courses`, `CourseDetail`, `CourseLearn`, `Library`, `Leaderboard`, `StudentJourney`, `components/lms`, `components/homework`, `components/games` |
| الاشتراكات والمال | `subscriptions.js`, `payments.js`, `finance.js`, `trials.js`, `referrals.js`, `donations.js`, `markets.js` | `Payment`, `PaymentWebhookEvent`, `StudentSubscription`, `SubscriptionUsage`, `TeacherLedger`, `WithdrawRequest`, `TrialRequest`, `Referral`, `Donation`, `CoursePricing`, `geoPricing`, `subscriptionPlans` | `Plans`, `FreeTrial`, `BookSession`, `ManualPayment`, `PaymentReturn`, `AdminPayments`, `AdminSubscriptions`, `AdminTrials`, `Donate` |
| الجلسات المباشرة | `live.js`, `sessions.js`, `meetings.js`, `sessionTranslate.js`, `circles.js` | `LiveSession`, `Session`, `SessionChatMessage`, `GroupCircle`, `classroomStateService`, `sessionAccess`, `sessionScheduling`, `meetingService`, `translateService` | `LiveSessions`, `LiveRoom`, `MeetingRoom`, `SessionRsvp`, `components/classroom/*`, `components/live/*`, `components/session/*` |
| التواصل والإشعارات | `notifications.js`, `chat.js`, `support.js`, `contact.js`, `blog.js`, `careers.js`, `seo.js` | `Notification`, `Conversation`, `ConversationMember`, `ChatMessage`, `SupportMessage`, `ContactMessage`, `Blog`, `JobApplication` | `Messages`, `Notifications`, `components/messenger`, `components/support`, `Blog`, `Contact`, `Careers` |
| الذكاء والترجمة | `ai.js`, `translate.js` | `aiService`, `translateService`, `quranPedagogyService` | `AIHub`, `QuranChatWidget`, `StudentDashboard` |
| الإدارة والتحليلات | `admin.js`, `adminGrowth.js`, `adminPeople.js`, `analytics.js`, `system.js`, `cron.js`, `videos.js`, `uploads.js` | `AdminAuditLog`, `SiteVisit`, `VisitorProfile`, `CampaignSpend`, `VideoAsset`, `Notification` | `AdminDashboard` (تبويبات)، `AdminPayments`, `AdminSubscriptions`, `AdminTrials` |
| الموبايل | `mobile.js` (3 endpoints فقط) + بقية الـ API | نفس النماذج | `mobile/student-app/app/*` و`mobile/teacher-app/app/*` |

### 2.5 الملفات المالية الحرجة (ربط دقيق)
- `payments.js` → `manualPaymentSettlement.js` (اعتماد تحويل يدوي)، `paymentSettlement.js` (تسوية Paymob الاختياري)، `paymentRefund.js` (الاسترداد)، `utils/paymentIntegrity.js` (حالات الدفع والحساب بالوحدات الصغرى).
- `subscriptions.js` → `subscriptionPlacement.js` (إسناد الطالب لمعلم/حلقة)، `subscriptionCircleLifecycle.js`، `subscriptionUsage.js` (خصم الجلسات).
- `sessions.js` → يخصم من `StudentSubscription` عند إكمال الجلسة ويقيّد أرباح المعلم في `TeacherLedger` (`teacherFinance.js`)، ويقيّد استردادات في `finance.js`.
- الفهارس الفريدة الجزئية في `Payment` و`StudentSubscription` هي خط الدفاع الأخير لمنع التكرار (pending مكرر، تسوية مزدوجة).

### 2.6 الجلسة المباشرة (Live)
- `LiveSession` يحمل `roomId` فريد، ويرتبط بـ `Session` اختيارياً، ونوعه `booked | demo | teacher_training`.
- `classroomStateService.js` (1834 سطر) هو مصدر حالة الغرفة (الوردية/الأدوار/المصحف/السبورة/الإشراف)، مع سجل تدقيق `classroomAuditLog`.
- `live.js` (4525 سطر) + `sessions.js` (3131 سطر) يمنحان توكن LiveKit بعد التحقق من عضوية الجلسة على السيرفر (`sessionAccess.js`) وليس من `isHost` القادم من العميل.
- الواجهة: `src/pages/LiveRoom/LiveRoom.jsx` (2619 سطر) + `src/components/classroom/*` (SyncedMushaf 2383 سطر، TrainingRoomControlBar، CrescentHalaqahDock، ClassroomCompassModal، useClassroomSync).
- تغييرات غير مرفوعة حالياً في المشروع (`git status`) تشمل `backend/routes/live.js`, `classroomStateService.js`, تطبيقي الموبايل، 6 ملفات في `components/classroom`, و3 ملفات i18n — يجب ألا يلمسها أي وكيل إلا بتكليف.

### 2.7 البناء والنشر وCI
- `npm run build` → Vite + ضغط gzip/br + `seoBuildPlugin` (sitemap وصفحات HTML لكل مسار ولغة) + `postbuild:submit-indexnow`.
- `vercel.json`: rewrites لـ `/api/*` و`/uploads/*` إلى `https://api.wahywanamaa.com`، وتحويل المسارات غير الملفّية إلى `/index`، ورؤوس أمان/CSP.
- `server.js` بالجذر: سيرفر Express ثابت لخدمة `dist` مع CSP و`X-Robots-Tag: noindex` للمسارات الخاصة.
- CI (`ci.yml`): سلامة الإنتاج → عقود المسارات → عدّاد تصميم → اختبار طابور رفع المعلم → بناء → lint؛ وe2e على MongoDB replica set؛ وفحص syntax + `test:security` + `npm test` للباك إند.
- بوابات النشر والجاهزية في `AGENTS.md` و`ROADMAP.md`: الإطلاق العام يحتاج `/api/readiness` و`/api/launch-readiness` معاً.

---

## 3. ملاحظات من الفحص (أولوية للمراجعة)

1. **انحراف في عناوين الإنتاج بين الوثائق والكود**
   - `README.md` و`docs/project_overview.md` يذكران `wahy-wa-namaa-academy.vercel.app` و`wahy-wa-namaa-api.vercel.app`، وأن الـ API يُمرَّر عبر الواجهة.
   - `vercel.json` و`src/config.js` و`backend/.env.example` يستخدمون الدومين المخصص `https://api.wahywanamaa.com` و`https://wahywanamaa.com`.
   - يلزم وكيل التوثيق/الإصدار تحديث الوثائق أو الكود بعد التأكد من الوضع الفعلي على Vercel.
2. **إعدادات المنفذ المحلي غير متسقة**
   - `backend/.env.example` يضع `PORT=5000` و`README.md` يقول `VITE_API_BASE_URL=http://localhost:5000`، لكن `vite.config.js` يوجّه `/api` إلى `127.0.0.1:4000`، و`backend/.env` المحلي `PORT=4000`، و`.env` الجذري `http://localhost:4000`. يعمل محلياً، لكنه مربك لأي وكيل يتبع README.
3. **ملفات عملاقة يصعب على وكيل واحد حملها**
   - باك إند: `live.js` 4525، `admin.js` 3501، `sessions.js` 3131، `teachers.js` 2773، `subscriptions.js` 2527، `adminPeople.js` 2407، `payments.js` 2184، `teacherDashboard.js` 2147، `auth.js` 2038، `chat.js` 2027 سطر.
   - واجهة: `StudentDashboard/index.jsx` 3971، `TeacherDashboard/index.jsx` 3932، `LiveRoom.jsx` 2619، `GuardianDashboard/index.jsx` 2432 سطر.
   - القاعدة: كل وكيل يقرأ شريحة/وظيفة محددة، لا الملف كاملاً.
4. **قواميس الترجمة كبيرة ومتكررة** (ar/en ~5518 سطر، والبقية ~5374 لكل لغة) — أي تغيير نصي يجب أن يمر عبر `react19-rtl-i18n` لتفادي كسر المفاتيح في 9 لغات.
5. **مسارات بلا إشارات حماية ظاهرة في العد الآلي** (`cron`, `mobile`, `markets`, `women`, `verification`, `setup`, `system`, `seo`) ومسارات قليلة الإشارات (`chat`, `adminPeople`, `support`, `teacherUpdates`) — قد تكون محمية بـ `router.use(protect)` واحد أو عامة بقصد (SEO/السوق). هذا **بند تحقق** لوكيل الأمان، وليس حكمًا بوجود ثغرة.
6. **العديد من المهارات المثبتة غير مستخدمة في قواعد التوجيه** — `.agents/rules/wahy-wa-namaa-guardrails.md` يوجّه 5 مهارات فقط؛ باقي 48 مهارة متاحة لكن لا يوجد ربط تلقائي بها.
7. **5 مهارات مخصصة غير مسجلة في ملف التركيب** `.agents/skills/.antigravity-install-manifest.json`: `express5-guardian-rbac`, `atomic-ledger-payments`, `react19-rtl-i18n`, `vercel-serverless-media`, `strict-regression-gate`. إعادة تركيب الحزمة من المانيفست قد تحذفها؛ الأفضل إضافتها للمانيفست.
8. **`platform/` و`marketing/` و`promo-3d/` خارج نطاق التطوير النشط** — لا يوزَّع عليها وكلاء الكود، إلا بتكليف منفصل للإعلانات.

---

## 4. توزيع الفريق (6 وكلاء + منسّق)

> التوزيع مبني على حدود ملفات حقيقية لتقليل تعارض التعديلات. كل وكيل يقرأ `AGENTS.md` و`ROADMAP.md` و`.agents/rules/wahy-wa-namaa-guardrails.md` أولاً، ويلتزم بألا يعتبر خدمة «مضبوطة» قبل اختبار حقيقي.

| # | الدور | نطاق الملفات (ملكية) | المهمة | اقتراح النموذج |
|---|---|---|---|---|
| 0 | **المنسّق / قائد الفريق** | `docs/`, `AGENTS.md`, `ROADMAP.md`, `vercel.json`, `.github/workflows/` | يفكّك المهام، يمنع تعارض الملفات، يراجع الفروقات، يشغّل بوابة القبول النهائية، يحدّث الخريطة والوثائق | أقوى نموذج استدلال متاح (مثل Claude Opus / GPT-5-class) بسياق طويل |
| 1 | **وكيل الباك إند والأمان** | `backend/routes/{auth,students,teachers,guardians,guardian,adminPeople,admin,chat,support,contact,mobile,setup,verification,women,markets,seo,system}.js`, `backend/middleware/`, `backend/models/User.js` والصلاحيات | يراجع المصادقة، RBAC، عزل الأدوار، حماية الأطفال، الملكية على الموارد، وتوحيد الحماية | نموذج قوي في الأمان والاستدلال (Sonnet/Opus-class) |
| 2 | **وكيل المالية والاشتراكات** | `backend/routes/{payments,subscriptions,finance,trials,referrals,donations}.js`, `backend/services/{paymentSettlement,manualPaymentSettlement,paymentRefund,teacherFinance,subscriptionUsage,subscriptionPlacement,subscriptionCircleLifecycle}.js`, `backend/models/{Payment,PaymentWebhookEvent,StudentSubscription,SubscriptionUsage,TeacherLedger,WithdrawRequest,TrialRequest,Referral,Donation}.js` | يتحقق من صحة الحساب بالوحدات الصغرى، التسوية بمرة واحدة، الاسترداد، المعاملات الذرية، وفهارس المنع | نموذج قوي في الاستدلال (Opus/Sonnet-class) |
| 3 | **وكيل الفصول المباشرة والوقت الحقيقي** | `backend/routes/{live,sessions,meetings,circles,notifications,cron,sessionTranslate}.js`, `backend/services/{classroomStateService,sessionAccess,sessionScheduling,meetingService,scheduler,notificationDispatcher,whatsapp,classroomProfileService,teacherInviteService}.js`, `src/pages/LiveRoom/`, `src/components/classroom/`, `src/pages/Meeting/`, `src/components/live/`, `src/components/session/` | يراجع ربط الغرف، الأدوار، توكن LiveKit، مزامنة الحالة، الإشعارات، المجدول | نموذج قوي + مهارة `systematic-debugging` (يلمس الملفات المعدَّلة حالياً بحذر) |
| 4 | **وكيل الواجهة والتجربة وi18n** | `src/App.jsx`, `src/pages/` (عدا LiveRoom/Meeting)، `src/components/` (عدا classroom/live/session)، `src/context/`, `src/hooks/`, `src/lib/`, `src/i18n/`, `src/styles/`, `src/config.js` | يراجع التوجيه، الحُرّاس، عميل API، سلوك الطالب المسجّل، RTL/اللغات، الوصولية والأداء | نموذج قوي في الواجهة (Sonnet/GPT-5-class) + نموذج رؤية عند مراجعة اللقطات |
| 5 | **وكيل الموبايل والعقود** | `mobile/student-app/`, `mobile/teacher-app/`, `backend/routes/mobile.js` | يطابق شاشات الطالب/المعلم مع الـ API ويحدّث `contracts.ts` واختبارات العقد | نموذج متوسط/سريع بسياق جيد (Sonnet/Gemini Pro-class) |
| 6 | **وكيل الجودة والإصدار** | `backend/tests/`, `backend/test/`, `backend/scripts/`, `e2e/`, `scripts/`, `playwright*.config.js`, `server.js`, `src/seo/`, `.github/workflows/` | يشغّل الفحوص الموجودة، يراجع CI، عقود المسارات، SEO، بوابات الجاهزية، ويكتب تقرير الإصدار | نموذج سريع/رخيص للتنفيذ (Flash/mini-class) + مراجعة من المنسّق |

### قواعد العمل كفريق
- **خطوة 0 لكل وكيل:** قراءة `AGENTS.md` + `ROADMAP.md` + `.agents/rules/wahy-wa-namaa-guardrails.md` + هذا الملف.
- **صيغة التسليم:** ملف واحد لكل وكيل: `reports/team/agent-<n>-<domain>.md` يحتوي: ما قرأه، خريطة الربط، 5–10 مخاطر بالأدلة (ملف:سطر)، والتعديلات المقترحة. لا تعديل كود بدون تكليف من المنسّق.
- **ملكية الملفات صارمة:** لا يعدّل وكيل ملفاً خارج نطاقه؛ التغييرات المشتركة (`App.jsx`, `auth.js`, `i18n/*`) تمر عبر المنسّق.
- **قاعدة الفحص:** أي تعديل يتبعه الفحص المحدد للمجال (السكربتات في القسم 6)؛ لا يُغيّر أي `*_E2E_VERIFIED` بدون اختبار حقيقي.
- **الفروع:** كل وكيل يعمل على branch منفصل، والدمج عبر PR مع CI ناجح.
- **ملفات غير مرفوعة:** لا يلمسها أحد إلا بتكليف: `backend/routes/live.js`, `backend/services/classroomStateService.js`, `mobile/*/app/live/[roomId].tsx`, `mobile/teacher-app/src/lib/contracts.ts`, `mobile/teacher-app/tests/contracts.test.mjs`, `src/components/classroom/{ClassroomCompassModal,CrescentHalaqahDock,SyncedMushaf,TrainingRoomControlBar,useClassroomSync}.jsx|js`, `src/i18n/{ar,de,en}.js`.

### البرومبتات الجاهزة (انسخ لكل وكيل)
- **المنسّق:** «اقرأ docs/AGENT_TEAM_PLAN.md وAGENTS.md. وزّع المهام وفق الجداول، راجع تسليمات الوكلاء في reports/team/، وحّل التعارضات. شغّل `.agents/skills/strict-regression-gate/scripts/run-release-gate.mjs .` قبل إغلاق أي دفعة. لا تدمج تغييراً بدون CI ناجح.»
- **الباك إند والأمان:** «راجع مساراتك في القسم 4 بأسلوب فحص الربط والصلاحيات: لكل مجموعة مسارات، من يستدعيها، وأي middleware تحميها، وهل العزل بين student/teacher/guardian/admin محكم. استخدم مهارة express5-guardian-rbac وشغّل سكربت الفحص. اكتب التقرير في reports/team/agent-1-backend.md.»
- **المالية:** «راجع كل مسار يمس المال: إنشاء، تسوية، استرداد، خصم جلسة، رصيد معلم، سحب. ابحث عن أي مسار يسمح بتسوية مزدوجة أو خصم مزدوج. استخدم atomic-ledger-payments وشغّل سكربت الفحص. التقرير: reports/team/agent-2-finance.md.»
- **الفصول المباشرة:** «ارسم تدفق الغرفة من الواجهة إلى LiveKit: إنشاء/انضمام/توكن/حالة/إغلاق، وربط الموبايل. راعِ وجود تغييرات غير مرفوعة ولا تعدّلها. التقرير: reports/team/agent-3-live.md.»
- **الواجهة:** «راجع التوجيه والحراسة وعميل API وسلوك المستخدم المسجّل والترجمة RTL. استخدم react19-rtl-i18n وشغّل سكربت الفحص. التقرير: reports/team/agent-4-frontend.md.»
- **الموبايل:** «طابق كل نداء API في تطبيقي الموبايل مع مسارات الباك إند واختبر عقد teacher-app. التقرير: reports/team/agent-5-mobile.md.»
- **الجودة:** «شغّل الفحوص الموجودة (build، lint، test:routes، test:security، backend npm test) دون تعديل كود، وسجّل النتائج والأخطاء بدقة. التقرير: reports/team/agent-6-qa.md.»

---

## 5. المهارات المطلوبة

### 5.1 مهارات موجودة فعلاً في `.agents/skills/` (53 مهارة — جاهزة)
المطلوب تفعيلها فقط (بالإشارة إليها في برومبت الوكيل أو عبر `/اسم-المهارة`):

| الوكيل | المهارات |
|---|---|
| المنسّق | `strict-regression-gate`, `systematic-debugging`, `github-actions-templates` |
| الباك إند والأمان | `express5-guardian-rbac`, `api-security-best-practices`, `api-design-principles`, `auth-implementation-patterns`, `broken-authentication`, `idor-testing`, `nodejs-backend-patterns`, `nodejs-best-practices`, `database-design` |
| المالية | `atomic-ledger-payments`, `payment-integration`, `database-design` |
| الفصول المباشرة | `vercel-serverless-media`, `whatsapp-cloud-api`, `systematic-debugging`, `playwright-skill` |
| الواجهة | `react19-rtl-i18n`, `react-best-practices`, `react-patterns`, `react-ui-patterns`, `react-component-performance`, `tailwind-design-system`, `tailwind-patterns`, `i18n-localization`, `ui-a11y`, `wcag-audit-patterns`, `ui-review`, `ux-audit`, `design-taste-frontend`, `progressive-web-app`, `web-design-guidelines` |
| الموبايل | `mobile-design`, `react-patterns` |
| الجودة والإصدار | `strict-regression-gate`, `e2e-testing-patterns`, `playwright-skill`, `vitest-skill`, `github-actions-templates`, `vercel-deployment`, `seo-audit`, `schema-markup`, `frontend-lighthouse`, `pagespeed-enhancer`, `windows-shell-reliability` |

مهارات أخرى متاحة غير أساسية للفريق: `design-taste-frontend`, `form-cro`, `onboarding-cro`, `page-cro`, `signup-flow-cro`, `paywall-upgrade-cro`, `social-proof-architect`, `trust-calibrator`, `ux-copy`, `ux-feedback`, `ui-ux-pro-max`, `file-uploads`, `whatsapp-cloud-api`, `api-security-best-practices`.

### 5.2 مهارات ناقصة — نزّلها وأضفها للفريق

| الأولوية | اقتراح اسم المهارة | لماذا مطلوبة | لمن |
|---|---|---|---|
| 1 | `multi-agent-team-orchestrator` | قواعد توزيع المهام، ملكية الملفات، صيغة التسليم، حل التعارض بين الوكلاء (المشروع لا يملك مهارة تنسيق فريق؛ القاعدة الحالية سطر واحد في `guardrails.md`) | المنسّق + الجميع |
| 2 | `codebase-architecture-mapper` | توليد/تحديث خريطة الربط آلياً (route ↔ صفحة ↔ model) بدل الفحص اليدوي | المنسّق |
| 3 | `livekit-realtime-classroom` | مراجعة توكن LiveKit، أدوار الغرفة، مزامنة `classroomStateService` والحالة الحية | وكيل الفصول المباشرة |
| 4 | `expo-react-native-app` | بناء/فحص Expo 52 + expo-router + WebView token bridge ومطابقة العقود مع الويب | وكيل الموبايل |
| 5 | `mongodb-transactions-e2e` | تشغيل replica set محلي (rs0) وكتابة فحوص تزامن/تراجع للمعاملات كما في `.github/workflows/ci.yml` | وكيل المالية + الجودة |
| 6 | `remotion-promo-video` (اختياري) | مشروع `marketing/` و`promo-3d/` لإعلانات الدعاية (طلب سابق) — غير مرتبط بالمنتج | وكيل الإعلانات (اختياري) |

### 5.3 طريقة تركيب أي مهارة جديدة (نفس نمط المشروع)
1. أنشئ المجلد `.agents/skills/<skill-name>/` وضع فيه `SKILL.md` يبدأ بـ:
   ```md
   ---
   name: <skill-name>
   description: متى يستخدمها الوكيل وماذا تفعل (سطر إلى ثلاثة).
   ---
   ```
   ثم الخطوات والأمثلة، ومجلد `scripts/` إن وُجد سكربت فحص.
2. أضف الاسم إلى قائمة `entries` في `.agents/skills/.antigravity-install-manifest.json`.
3. أضف سطر توجيه في `.agents/rules/wahy-wa-namaa-guardrails.md` (قسم Automatic Skill Routing) وربطه بالوكيل المسؤول.
4. استدعائها: تلقائياً بقراءة `description`، أو يدوياً بـ `/<skill-name>`.

### 5.4 سكربتات الفحص الجاهزة (تستخدمها الوكلاء)
```bash
node .agents/skills/express5-guardian-rbac/scripts/audit-express5-rbac.mjs backend
node .agents/skills/atomic-ledger-payments/scripts/audit-ledger-safety.mjs backend
node .agents/skills/react19-rtl-i18n/scripts/audit-react-rtl-i18n.mjs src
node .agents/skills/vercel-serverless-media/scripts/audit-serverless-ops.mjs .
node .agents/skills/strict-regression-gate/scripts/run-release-gate.mjs .
```
