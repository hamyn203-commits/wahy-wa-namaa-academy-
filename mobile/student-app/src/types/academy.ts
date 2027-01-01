export type AppRole = 'student' | 'guardian' | 'teacher' | 'admin' | 'supervisor';

export interface AcademyUser {
  _id?: string;
  id?: string;
  name: string;
  email?: string;
  phone?: string;
  role: AppRole;
  avatar?: string;
  avatarPreset?: string;
  age?: number;
  gender?: 'male' | 'female';
  currentLevel?: string;
  preferredTrack?: string;
  memorizedJuz?: number;
  guardianLinkCode?: string;
  isManagedChild?: boolean;
  managedByGuardian?: string | null;
  hasRealEmail?: boolean;
  emailVerified?: boolean;
  enrollmentSection?: string;
  onboarding?: {
    required?: boolean;
    completed?: boolean;
  };
}

export interface StudentDashboardStats {
  pendingTrials: number;
  upcomingSessions: number;
  completedSessions: number;
  homeworkPending: number;
  homeworkSubmitted: number;
  streakDays?: number;
  totalPoints?: number;
  trialAllowance?: {
    limit: number;
    used: number;
    remaining: number;
  };
}

export interface SessionTeacher {
  _id?: string;
  id?: string;
  name?: string;
  isDefaultName?: boolean;
  nameLocalized?: LocalizedText;
  avatar?: string | null;
  personalInfo?: {
    fullName?: string;
    country?: string;
    gender?: 'male' | 'female';
  };
  user?: {
    _id?: string;
    name?: string;
    avatar?: string;
  };
}

export interface SessionFeedbackEntry {
  rating?: number;
  comment?: string;
  wouldContinue?: boolean;
}

export interface SessionItem {
  _id: string;
  instanceKey?: string;
  type: 'trial' | 'regular' | 'group_circle';
  status: 'pending' | 'accepted' | 'scheduled' | 'completed' | 'cancelled' | 'rejected' | 'no-show';
  scheduledAt: string;
  duration?: number;
  timezone?: string;
  roomId?: string | null;
  meetingLink?: string | null;
  circleName?: string;
  isDefaultCircleName?: boolean;
  circleNameLocalized?: LocalizedText;
  notes?: string;
  teacher?: SessionTeacher;
  child?: {
    id?: string;
    _id?: string;
    name?: string;
    avatarPreset?: string;
    isManagedChild?: boolean;
    age?: number | null;
  };
  circle?: {
    _id?: string;
    name?: string;
  };
  myFeedback?: SessionFeedbackEntry | null;
  studentFeedback?: SessionFeedbackEntry;
}

export interface HomeworkItem {
  _id: string;
  sessionId?: string;
  circleName?: string;
  title?: string;
  description?: string;
  surah?: string;
  ayahFrom?: number;
  ayahTo?: number;
  dueDate?: string;
  status: 'pending' | 'submitted' | 'done' | 'reviewed' | 'overdue';
  type?: string;
  teacherFeedback?: string;
  hasTeacherFeedbackAudio?: boolean;
  teacherFeedbackDuration?: number;
  reviewedAt?: string;
  grade?: number | string;
  isTask?: boolean;
  createdAt?: string;
  teacher?: SessionTeacher;
}

export interface SubscriptionItem {
  _id: string;
  planKey: string;
  section?: string;
  status: string;
  sessionCount: number;
  sessionsUsed: number;
  sessionsRemaining: number;
  currency?: string;
  totalAmountMinor?: number;
  familyBundleId?: string | null;
  bundleSize?: number | null;
  pricingSnapshot?: {
    nameAr?: string;
    nameEn?: string;
    durationLabelAr?: string;
    durationLabelEn?: string;
  };
  circle?: {
    _id?: string;
    name?: string;
    status?: string;
  };
  preferredTeacher?: SessionTeacher;
}

export interface PlanCatalogItem {
  key: string;
  name?: { ar?: string; en?: string };
  description?: { ar?: string; en?: string };
  durationLabel?: { ar?: string; en?: string };
  minStudents?: number;
  maxStudents?: number;
  pricePerSession?: number;
  pricePerSessionMinor?: number;
  basePricePerSessionMinor?: number;
  maxSavingsPercent?: number;
  allowedSessionPacks?: number[];
  packPricesMinor?: Record<string, number> | null;
  currency?: string;
  features?: { ar?: string[]; en?: string[] } | string[];
  popular?: boolean;
  fromPrice?: boolean;
}

export interface PlanCatalogResponse {
  currency?: string;
  region?: string;
  countryCode?: string;
  regionLabel?: { ar?: string; en?: string };
  localCurrencyHint?: {
    code: string;
    ratePerUsd: number;
    symbolAr?: string;
    symbolEn?: string;
  } | null;
  plans?: PlanCatalogItem[];
  sessionPacks?: number[];
  allowedSessionCounts?: number[];
}

export interface LocalizedText {
  ar?: string;
  en?: string;
  [key: string]: string | undefined;
}

export interface NotificationItem {
  _id: string;
  type?: string;
  title?: string | LocalizedText;
  message?: string | LocalizedText;
  isRead: boolean;
  createdAt: string;
  data?: {
    actionUrl?: string;
    meetingLink?: string;
    metadata?: {
      studentId?: string;
      sessionId?: string;
      taskId?: string;
      hasAudioFeedback?: boolean;
      [key: string]: unknown;
    };
  };
}

export interface GuardianChildSummary {
  studentId?: string;
  name?: string;
  age?: number;
  gender?: 'male' | 'female';
  avatarPreset?: string;
  isManagedChild?: boolean;
  canManageChild?: boolean;
  hasKidAccess?: boolean;
  childLoginCode?: string | null;
  preferredTrack?: string;
  currentLevel?: string;
  upcomingSessions?: number | null;
  pendingHomework?: number;
  submittedHomework?: number;
  subscription?: {
    _id: string;
    planKey?: string;
    status?: string;
    sessionsRemaining?: number;
    familyBundleId?: string | null;
    bundleSize?: number | null;
  } | null;
  nextAction?: {
    code: string;
    tone?: string;
  };
  student?: {
    _id: string;
    name?: string;
    email?: string;
    currentLevel?: string;
    memorizedJuz?: number;
    age?: number;
  };
  relationship?: string;
  stats?: {
    upcomingSessions?: number;
    completedSessions?: number;
    pendingHomework?: number;
  };
  nextSession?: SessionItem | null;
}

export interface GuardianFamilyOverview {
  children?: GuardianChildSummary[];
  summary?: {
    totalChildren?: number;
    upcomingSessions?: number;
    pendingHomework?: number;
  };
}

export interface GuardianInvitation {
  _id: string;
  status: string;
  relationship?: string;
  student?: {
    _id?: string;
    name?: string;
    email?: string;
  };
  createdAt?: string;
  expiresAt?: string;
}

export interface PublicTeacherCareerExperience {
  _id?: string;
  role: string;
  institution: string;
  startYear?: number | null;
  endYear?: number | null;
  current?: boolean;
  highlights?: string;
}

export interface PublicTeacherIjazahEntry {
  _id?: string;
  riwayah: string;
  sheikhName: string;
  year?: number | null;
  sanadSummary?: string;
  certificateUrl?: string;
  verifiedByAdmin?: boolean;
}

export interface PublicTeacherEducationAward {
  _id?: string;
  kind: 'degree' | 'course' | 'award' | 'competition';
  title: string;
  issuer?: string;
  year?: number | null;
}

export interface PublicTeacherCareerProfile {
  headline?: string;
  teachingPhilosophy?: string;
  experiences?: PublicTeacherCareerExperience[];
  ijazahVault?: PublicTeacherIjazahEntry[];
  educationAwards?: PublicTeacherEducationAward[];
}

export interface PublicTeacherPreviewClip {
  id: string;
  source?: 'portfolio' | 'legacy';
  slot?: string;
  mediaKind?: 'video' | 'audio';
  mediaUrl: string;
  title?: string;
  collectionName?: string;
  durationSeconds?: number;
  isPinned?: boolean;
}

export interface PublicTeacher {
  _id: string;
  isFeatured?: boolean;
  isVerified?: boolean;
  hourlyRate?: number;
  languages?: string[];
  portfolioApprovedCount?: number;
  previewClips?: PublicTeacherPreviewClip[];
  careerProfile?: PublicTeacherCareerProfile;
  publicIjazahImages?: string[];
  personalInfo?: {
    fullName?: string;
    country?: string;
    gender?: 'male' | 'female';
  };
  academicInfo?: {
    specialization?: string;
    qualification?: string;
    degree?: string;
    university?: string;
  };
  quranInfo?: {
    specializations?: string[];
    teachingExperience?: number;
    ijazah?: boolean;
    numberOfIjazat?: number;
    ijazaType?: string;
    sheikhName?: string;
    sanad?: string;
    memorizedParts?: number;
    bio?: string;
    memorizationStatus?: string;
  };
  rating?: {
    average?: number;
    count?: number;
  };
  stats?: {
    totalStudents?: number;
    completedSessions?: number;
  };
  user?: {
    _id?: string;
    name?: string;
    avatar?: string;
    bio?: string;
  };
  media?: {
    profilePhoto?: string;
    introductionVideo?: string;
    recitationVideo?: string;
    teachingMethodVideo?: string;
    additionalVideos?: string[];
  };
}

export interface TrialRequestItem {
  _id: string;
  studentName: string;
  preferredTrack?: string;
  status: string;
  createdAt?: string;
  scheduledAt?: string;
  preferredTimeSlot?: string;
  assignedTeacher?: SessionTeacher;
  scheduledSession?: {
    _id?: string;
    scheduledAt?: string;
    status?: string;
  };
}

export interface CourseItem {
  _id: string;
  slug?: string;
  title?: string | LocalizedText;
  description?: string | LocalizedText;
  category?: string;
  level?: string;
  price?: number;
  currency?: string;
  duration?: string;
  regionalPricing?: {
    region?: string;
    price?: number;
    currency?: string;
    amountMinor?: number;
    isFree?: boolean;
    compareAtPrice?: number | null;
    discountPercent?: number;
    hasRegionalOverride?: boolean;
    localCurrencyHint?: {
      code: string;
      ratePerUsd: number;
      symbolAr?: string;
      symbolEn?: string;
    } | null;
  };
  image?: string;
  stats?: {
    enrolled?: number;
    lessonsCount?: number;
    rating?: { average?: number; count?: number };
  };
  instructor?: {
    name?: string;
  };
}

export interface CourseEnrollment {
  _id: string;
  status?: string;
  progress?: number;
  course?: CourseItem;
}

export interface CourseLesson {
  _id: string;
  title?: string | LocalizedText;
  description?: string | LocalizedText;
  content?: {
    text?: string | LocalizedText;
    body?: string | LocalizedText;
    summary?: string | LocalizedText;
  };
  type?: string;
  duration?: number;
  order?: number;
  completed?: boolean;
}

export interface EvaluationItem {
  _id: string;
  scheduledAt?: string;
  teacher?: SessionTeacher;
  teacherEvaluation?: {
    memorizationScore?: number;
    tajweedScore?: number;
    attendanceScore?: number;
    overallRating?: number;
    notes?: string;
    surah?: string;
    ayahRange?: string;
  };
}

export interface BadgeEntry {
  _id: string;
  isUnlocked?: boolean;
  unlockedAt?: string;
  badge?: {
    _id?: string;
    name?: string | LocalizedText;
    description?: string | LocalizedText;
    category?: string;
    rarity?: string;
    points?: number;
  };
}

export interface AchievementItem {
  _id: string;
  title?: string | LocalizedText;
  description?: string | LocalizedText;
  points?: number;
  achievedAt?: string;
}

export interface CertificateItem {
  _id: string;
  certificateId?: string;
  title?: string | LocalizedText;
  course?: { title?: string | LocalizedText };
  issuedAt?: string;
  grade?: string;
}

export interface SupportMessage {
  _id: string;
  senderRole: 'student' | 'admin';
  text: string;
  createdAt: string;
  readAt?: string | null;
  hasAudio?: boolean;
  audioDuration?: number;
  hasAttachment?: boolean;
  attachmentType?: 'image' | 'video' | '';
  attachmentMimeType?: string;
  attachmentName?: string;
  _optimistic?: boolean;
}

export interface SurahMeta {
  number: number;
  nameAr: string;
  nameEn: string;
  ayahs: number;
  revelation: 'meccan' | 'medinan';
  juz: number;
}
