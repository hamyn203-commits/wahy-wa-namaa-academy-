export interface TeacherRequestedChange {
  key: string;
  label: string;
  note?: string;
}

export interface TeacherUser {
  _id?: string;
  id?: string;
  name: string;
  username?: string;
  email: string;
  phone?: string;
  role: 'teacher' | 'student' | 'guardian' | 'admin';
  avatar?: string;
  bio?: string;
  passwordChangeLockedByAdmin?: boolean;
  passwordChangedAt?: string;
  passwordChangedBy?: string;
  teacherApproved?: boolean;
  teacherApprovalStatus?: 'pending' | 'under-review' | 'approved' | 'rejected' | 'suspended';
  teacherReviewNote?: string;
  teacherRequestedChanges?: TeacherRequestedChange[];
  onboarding?: {
    teacherApplicationReady?: boolean;
    profileCompleted?: boolean;
  };
  emailVerified?: boolean;
  isActive?: boolean;
}

export interface TeacherCareerExperience {
  _id?: string;
  role: string;
  institution: string;
  startYear?: number | null;
  endYear?: number | null;
  current?: boolean;
  highlights?: string;
}

export interface TeacherIjazahEntry {
  _id?: string;
  riwayah: string;
  sheikhName: string;
  year?: number | null;
  sanadSummary?: string;
  certificateUrl?: string;
  verifiedByAdmin?: boolean;
}

export interface TeacherEducationAward {
  _id?: string;
  kind: 'degree' | 'course' | 'award' | 'competition';
  title: string;
  issuer?: string;
  year?: number | null;
}

export interface TeacherCareerProfile {
  headline?: string;
  teachingPhilosophy?: string;
  experiences?: TeacherCareerExperience[];
  ijazahVault?: TeacherIjazahEntry[];
  educationAwards?: TeacherEducationAward[];
}

export interface TeacherProfileData {
  _id: string;
  slug?: string;
  status?: string;
  isVerified?: boolean;
  hourlyRate?: number;
  availabilityTimezone?: string;
  careerProfile?: TeacherCareerProfile;
  portfolioStats?: {
    viewsCount?: number;
    totalPlays?: number;
    totalLikes?: number;
    referralTrialsCount?: number;
  };
  portfolioCounts?: {
    approved?: number;
    pending?: number;
    rejected?: number;
  };
  user?: {
    _id?: string;
    name?: string;
    username?: string;
    email?: string;
    phone?: string;
    avatar?: string;
    bio?: string;
    passwordChangeLockedByAdmin?: boolean;
    passwordChangedAt?: string;
    passwordChangedBy?: string;
  };
  personalInfo?: {
    fullName?: string;
    phone?: string;
    country?: string;
    city?: string;
    gender?: string;
  };
  academicInfo?: {
    university?: string;
    faculty?: string;
    qualification?: string;
    specialization?: string;
    teachingExperience?: number;
    numberOfIjazat?: number;
    bio?: string;
    memorizationLevel?: string;
  };
  quranInfo?: {
    teachingExperience?: number;
    numberOfIjazat?: number;
    ijazaType?: string;
    memorizationLevel?: string;
    qiraat?: string[];
  };
  media?: {
    profilePhoto?: string;
    introductionVideo?: string;
    recitationVideo?: string;
    teachingMethodVideo?: string;
  };
  rating?: {
    average: number;
    count: number;
  };
  stats?: {
    totalStudents: number;
    totalHours: number;
    totalSessions: number;
  };
  availability?: AvailabilityDay[];
}

export interface TeacherStats {
  totalStudents: number;
  totalSessions: number;
  totalHours: number;
  pendingEarnings: number;
  availableEarnings?: number;
  totalEarnings: number;
  averageRating: number;
  sessionRate: number;
}

export interface GuardianLinkBrief {
  userId: string;
  name: string;
}

export interface SessionStudentRef {
  _id: string;
  name: string;
  avatar?: string;
  avatarPreset?: string;
  age?: number;
  isManagedChild?: boolean;
  currentLevel?: string;
  preferredTrack?: string;
  guardian?: GuardianLinkBrief | null;
}

export interface SessionAttendanceEntry {
  student?: SessionStudentRef | string;
  status: 'scheduled' | 'pending' | 'confirmed' | 'attended' | 'absent' | 'excused';
  eligibleForCompensation?: boolean;
  excuseReason?: string;
  markedAt?: string;
}

export interface SessionEvaluationData {
  attendance?: number;
  memorization?: number;
  tajweed?: number;
  behavior?: number;
  commitment?: number;
  surahRecited?: string;
  fromAyah?: number;
  toAyah?: number;
  nextHomework?: string;
  overallNotes?: string;
  recommendedLevel?: string;
  recommendedTrack?: string;
}

export interface SessionStudentReport {
  student?: string | { _id?: string; name?: string };
  memorizationScore?: number;
  tajweedScore?: number;
  surahRecited?: string;
  fromAyah?: number;
  toAyah?: number;
  nextHomework?: string;
  notes?: string;
  sentToWhatsApp?: boolean;
}

export interface SessionLifecycle {
  serverNow?: string;
  started?: boolean;
  canComplete?: boolean;
  canMarkNoShow?: boolean;
  canReschedule?: boolean;
  joinPhase?: 'early' | 'open' | 'expired' | 'invalid';
  joinOpen?: boolean;
  opensAt?: string;
  closesAt?: string;
}

export interface TeacherSession {
  _id: string;
  type: 'trial' | 'regular' | 'group_circle';
  status: 'pending' | 'accepted' | 'completed' | 'rejected' | 'cancelled' | 'no-show' | 'reschedule_proposed';
  scheduledAt: string;
  duration?: number;
  timezone?: string;
  student?: SessionStudentRef;
  circle?: {
    _id: string;
    name: string;
    status?: string;
  };
  attendance?: SessionAttendanceEntry[];
  notes?: string;
  studentNotes?: string;
  meetingLink?: string;
  liveRoomId?: string;
  rescheduledFrom?: string;
  studentRsvp?: {
    status?: 'pending' | 'confirmed' | 'excused';
    excuseReason?: string;
    respondedAt?: string;
  };
  lifecycle?: SessionLifecycle;
  earnings?: {
    amount?: number;
    currency?: string;
  };
  teacherEvaluation?: SessionEvaluationData;
  evaluation?: SessionEvaluationData;
  studentReports?: SessionStudentReport[];
}

export interface ActiveStudent {
  _id: string;
  name: string;
  avatar?: string;
  avatarPreset?: string;
  age?: number;
  isManagedChild?: boolean;
  guardian?: GuardianLinkBrief | null;
  currentLevel?: string;
  preferredTrack?: string;
  sessionCount?: number;
  completedSessions?: number;
  upcomingSessions?: number;
  pendingTasks?: number;
  pendingHomework?: number;
  submittedHomework?: number;
  lastSessionAt?: string;
  nextSession?: {
    _id: string;
    scheduledAt: string;
    type?: string;
    circleName?: string;
  } | null;
  lastSession?: {
    _id: string;
    scheduledAt: string;
    type?: string;
  } | null;
  lastProgress?: {
    scheduledAt?: string;
    memorizationScore?: number;
    tajweedScore?: number;
    surahRecited?: string;
    nextHomework?: string;
    notes?: string;
  } | null;
  circles?: Array<{ _id: string; name: string }>;
}

export interface TeacherCircle {
  _id: string;
  name: string;
  status?: string;
  track?: string;
  level?: string;
  timezone?: string;
  maxStudents?: number;
  currentCount?: number;
  durationMinMinutes?: number;
  durationMaxMinutes?: number;
  students?: SessionStudentRef[];
}

export interface TeacherTaskItem {
  _id: string;
  student?: {
    _id: string;
    name: string;
    avatar?: string;
    isManagedChild?: boolean;
    guardian?: GuardianLinkBrief | null;
  };
  circle?: {
    _id: string;
    name: string;
  };
  type: 'memorization' | 'review-recent' | 'review-far' | 'audio' | 'test';
  title: string;
  description?: string;
  dueDate?: string;
  status: 'pending' | 'submitted' | 'done';
  submissionFile?: string;
  submissionNote?: string;
  submittedAt?: string;
  teacherFeedback?: string;
  hasTeacherFeedbackAudio?: boolean;
  teacherFeedbackDuration?: number;
  reviewedAt?: string;
  createdAt?: string;
}

export interface CurrencyBalance {
  available: number;
  pending: number;
  withdrawn: number;
  totalEarned: number;
}

export interface TeacherFinanceState {
  balances: {
    EGP: CurrencyBalance;
    USD: CurrencyBalance;
  };
  limits: {
    minPayoutEGP: number;
    minPayoutUSD: number;
  };
}

export interface FinanceTransaction {
  _id: string;
  type: 'session_earning' | 'payout' | 'bonus' | 'deduction' | 'adjustment';
  amount: number;
  currency: 'EGP' | 'USD';
  status: 'pending' | 'processing' | 'completed' | 'rejected' | 'cancelled';
  payoutMethod?: string;
  description?: string;
  notes?: string;
  referenceNumber?: string;
  createdAt: string;
}

export interface AvailabilitySlot {
  startTime: string;
  endTime: string;
  isBooked?: boolean;
}

export interface AvailabilityDay {
  day: 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday';
  slots: AvailabilitySlot[];
}

export interface TeacherVacationMode {
  enabled: boolean;
  from: string;
  to: string;
  reason: string;
}

export interface TeacherAvailabilityRules {
  bufferMinutes: number;
  minNoticeHours: number;
  maxDailySessions: number;
  autoAcceptReturning: boolean;
  vacationMode: TeacherVacationMode;
}

export interface AvailabilityDateOverride {
  date: string; // YYYY-MM-DD
  unavailable: boolean;
  note?: string;
  slots: AvailabilitySlot[];
}

export interface VacationConflictItem {
  _id: string;
  studentName?: string;
  type: 'trial' | 'regular' | 'group_circle';
  status: string;
  scheduledAt: string;
  duration: number;
  localDate: string;
}

export interface AlternativeSlotItem {
  startsAt: string;
  duration: number;
  teacherTimeZone: string;
  teacherLocalDate: string;
  teacherLocalTime: string;
}

export interface StudentPedagogyBrief {
  lastRecitation?: {
    surahRecited?: string;
    fromAyah?: number | null;
    toAyah?: number | null;
    nextHomework?: string;
    scheduledAt?: string;
  } | null;
  staleSurahs: Array<{
    surahName: string;
    daysSince: number;
    lastReviewedAt: string;
    urgency: 'medium' | 'high';
  }>;
  tajweedRadar: {
    totalNotes: number;
    openNotesCount: number;
    breakdown: {
      memorization: { count: number; pct: number };
      tajweed: { count: number; pct: number };
      tashkeel: { count: number; pct: number };
    };
    dominantWeakSpot?: {
      key: 'memorization' | 'tajweed' | 'tashkeel';
      count: number;
      pct: number;
      ar: string;
      en: string;
    } | null;
    topOpenNotes: Array<{
      _id: string;
      surahNumber: number;
      surahName: string;
      ayahNumber: number;
      wordText?: string;
      type: 'memorization' | 'tajweed' | 'tashkeel';
      note?: string;
    }>;
  };
  homeworkSnapshot: {
    pendingCount: number;
    submittedCount: number;
    overdueCount: number;
  };
  suggestedWird: {
    newHifz: { ar: string; en: string };
    nearReview: { ar: string; en: string };
    farReview: { ar: string; en: string };
  };
  churnRisk: {
    level: 'low' | 'medium' | 'high';
    score: number;
    consecutiveAbsences: number;
    overdueTasksCount: number;
    daysSinceLastCompleted: number | null;
    reasonsAr: string[];
    reasonsEn: string[];
  };
  weeklyDigest: {
    sessionsCompleted: number;
    surahsCovered: string[];
    resolvedMistakesCount: number;
    completedTasksCount: number;
    avgScoreOutOf5: number | null;
  };
}

export interface PreClassBriefResponse {
  session: {
    _id: string;
    type: TeacherSession['type'];
    scheduledAt: string;
    duration: number;
    circle?: { _id: string; name: string; currentSurah?: string } | null;
  };
  learners: Array<{
    student: {
      _id: string;
      name: string;
      avatarPreset?: string;
      age?: number;
      isManagedChild?: boolean;
      currentLevel?: string;
      preferredTrack?: string;
    };
    guardian?: GuardianLinkBrief | null;
    brief: StudentPedagogyBrief;
  }>;
}

export interface RetentionRadarResponse {
  atRiskStudents: Array<{
    studentId: string;
    name: string;
    isManagedChild?: boolean;
    guardian?: GuardianLinkBrief | null;
    churnRisk: StudentPedagogyBrief['churnRisk'];
  }>;
  unevaluatedSessions: {
    count: number;
    estimatedPendingEgp: number;
    items: Array<{
      _id: string;
      type: TeacherSession['type'];
      scheduledAt: string;
      title: string;
      estimatedEgp: number;
    }>;
  };
  earningsForecast: {
    realizedThisMonthEgp: number;
    projectedUpcomingThisMonthEgp: number;
    unevaluatedPendingEgp: number;
    totalForecastThisMonthEgp: number;
    remainingSessionsThisMonth: number;
    sessionRate: number;
  };
  earningsForecastByCurrency?: {
    EGP: { realized: number; projectedUpcoming: number; unevaluatedPending: number; totalForecast: number };
    USD: { realized: number; projectedUpcoming: number; unevaluatedPending: number; totalForecast: number };
  };
}

export interface TeacherUpdateItem {
  _id: string;
  title: string;
  message?: string;
  publishedAt?: string;
  createdAt?: string;
  audience?: {
    mode: 'all-active' | 'selected';
    students?: Array<{ _id: string; name: string; avatar?: string }>;
  };
  videos?: Array<{
    name?: string;
    size?: number;
    contentType?: string;
  }>;
}

export interface TeacherAnalytics {
  monthlySessions: Array<{ month: string; count: number }>;
  totalCompleted: number;
  lifetimeCompleted?: number;
  averageRating: number;
  totalStudents: number;
  trialConversion?: {
    completedTrials: number;
    converted: number;
    rate: number;
  };
  homework?: {
    total: number;
    completed: number;
    completionRate: number;
  };
  upcomingSevenDays?: number;
  earnings?: {
    daily: number;
    weekly: number;
    monthly: number;
    available?: number;
    pendingPayouts?: number;
  };
  earningsByCurrency?: {
    EGP: { daily: number; weekly: number; monthly: number; available: number; pendingPayouts: number };
    USD: { daily: number; weekly: number; monthly: number; available: number; pendingPayouts: number };
  };
  monthlyRevenueByCurrency?: {
    EGP: Array<{ month: string; amount: number }>;
    USD: Array<{ month: string; amount: number }>;
  };
  portfolioInsights?: {
    slug?: string;
    viewsCount: number;
    totalPlays: number;
    totalLikes: number;
    referralTrialsCount: number;
    publishedCount: number;
    pendingCount: number;
    topItems: Array<{
      _id: string;
      type: string;
      title: string;
      surah?: string;
      playsCount: number;
      likesCount: number;
      isPinned?: boolean;
    }>;
  };
}

export interface TeacherReviewItem {
  _id: string;
  rating: number;
  comment?: string;
  categories?: {
    teaching?: number;
    patience?: number;
    communication?: number;
    punctuality?: number;
  };
  teacherReply?: {
    text?: string;
    repliedAt?: string;
  };
  isAnonymous?: boolean;
  student?: {
    name?: string;
    avatar?: string;
  };
  createdAt: string;
}

export interface TeacherProfileChangeRequest {
  _id: string;
  status: 'pending' | 'approved' | 'rejected';
  changedFields?: string[];
  proposed?: {
    personalInfo?: {
      fullName?: string;
      country?: string;
      city?: string;
    };
    academicInfo?: {
      university?: string;
      faculty?: string;
      qualification?: string;
    };
    quranInfo?: {
      teachingExperience?: number;
      numberOfIjazat?: number;
      ijazaType?: string;
    };
    user?: {
      bio?: string;
    };
    media?: {
      profilePhoto?: string;
      introductionVideo?: string;
      recitationVideo?: string;
      teachingMethodVideo?: string;
    };
    careerProfile?: TeacherCareerProfile;
  };
  adminNote?: string;
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
}

export interface NotificationItem {
  _id: string;
  type?: string;
  title?: string | { ar?: string; en?: string };
  message?: string | { ar?: string; en?: string };
  read?: boolean;
  isRead?: boolean;
  createdAt: string;
  data?: {
    actionUrl?: string;
    session?: string;
    sessionId?: string;
    conversationId?: string;
    taskId?: string;
    metadata?: Record<string, unknown>;
  };
}

export interface SessionChatMessage {
  _id: string;
  senderRole?: string;
  senderName?: string;
  userName?: string;
  isMe?: boolean;
  originalText?: string;
  translatedText?: string;
  translation?: string;
  text?: string;
  audioUrl?: string;
  audioDuration?: number;
  audioDurationSeconds?: number;
  audioContentType?: string;
  createdAt: string;
}

export interface StudentSummaryResponse {
  student?: {
    _id: string;
    name: string;
    avatar?: string;
    avatarPreset?: string;
    currentLevel?: string;
    preferredTrack?: string;
    age?: number;
    gender?: string;
    isManagedChild?: boolean;
  };
  guardian?: GuardianLinkBrief | null;
  circles?: Array<{ _id: string; name: string; status?: string; track?: string; level?: string }>;
  quranSummary?: {
    recitedSurahs?: string[];
    lastRecitation?: {
      surahRecited?: string;
      fromAyah?: number | null;
      toAyah?: number | null;
      nextHomework?: string;
      notes?: string;
      scheduledAt?: string;
    } | null;
    avgMemorizationOutOf5?: number | null;
    avgTajweedOutOf5?: number | null;
  };
  pedagogyBrief?: StudentPedagogyBrief | null;
  summary?: {
    totalSessions?: number;
    completedSessions?: number;
    upcomingSessions?: number;
    pendingHomework?: number;
    submittedHomework?: number;
  };
  sessions?: Array<
    TeacherSession & {
      attendanceStatus?: string | null;
      progressReport?: SessionStudentReport | null;
    }
  >;
  tasks?: TeacherTaskItem[];
  // Legacy optional fields kept for defensive fallback only
  progress?: {
    completedSessions?: number;
    totalMemorizedAyahs?: number;
    memorizedSurahs?: number;
    averageMemorization?: number;
    averageTajweed?: number;
    currentSurah?: string;
    streakDays?: number;
  };
  recentSessions?: TeacherSession[];
}
