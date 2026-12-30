import {
  AvailabilityDateOverride,
  AvailabilitySlot,
  FinanceTransaction,
  SessionAttendanceEntry,
  SessionEvaluationData,
  StudentPedagogyBrief,
  StudentSummaryResponse,
  TeacherCircle,
  TeacherProfileData,
  TeacherSession,
} from '../types/teacher';
import { getSurahByPage } from './surahs';

export type AppLocale = 'ar' | 'en';
export type CopilotTab = 'homework' | 'exam' | 'report' | 'assistant';

export const TRIAL_LEVEL_OPTIONS = [
  { value: 'beginner', ar: 'مبتدئ', en: 'Beginner' },
  { value: 'intermediate', ar: 'متوسط', en: 'Intermediate' },
  { value: 'advanced', ar: 'متقدم', en: 'Advanced' },
  { value: 'ijazah', ar: 'إجازة / إتقان', en: 'Ijazah' },
] as const;

export const TRIAL_TRACK_OPTIONS = [
  { value: 'memorization', ar: 'مسار الحفظ والمراجعة', en: 'Memorization' },
  { value: 'tajweed_ijazah', ar: 'مسار التجويد والإجازة', en: 'Tajweed & Ijazah' },
  { value: 'kids_foundation', ar: 'تأسيس الأطفال والقاعدة النورانية', en: 'Kids Foundation' },
] as const;

export type TrialLevelValue = (typeof TRIAL_LEVEL_OPTIONS)[number]['value'];
export type TrialTrackValue = (typeof TRIAL_TRACK_OPTIONS)[number]['value'];

export const COMMON_TIMEZONES = [
  { value: 'Africa/Cairo', ar: 'القاهرة (مصر)', en: 'Cairo (Egypt)' },
  { value: 'Asia/Riyadh', ar: 'الرياض (السعودية)', en: 'Riyadh (Saudi Arabia)' },
  { value: 'Asia/Dubai', ar: 'دبي (الإمارات)', en: 'Dubai (UAE)' },
  { value: 'Asia/Kuwait', ar: 'الكويت', en: 'Kuwait' },
  { value: 'Asia/Qatar', ar: 'الدوحة (قطر)', en: 'Doha (Qatar)' },
  { value: 'Asia/Amman', ar: 'عمّان (الأردن)', en: 'Amman (Jordan)' },
  { value: 'Africa/Casablanca', ar: 'الدار البيضاء (المغرب)', en: 'Casablanca (Morocco)' },
  { value: 'Europe/Istanbul', ar: 'إسطنبول (تركيا)', en: 'Istanbul (Turkey)' },
  { value: 'Europe/London', ar: 'لندن (بريطانيا)', en: 'London (UK)' },
  { value: 'Europe/Paris', ar: 'باريس (فرنسا)', en: 'Paris (France)' },
  { value: 'America/New_York', ar: 'نيويورك (شرق أمريكا)', en: 'New York (EST/EDT)' },
  { value: 'America/Toronto', ar: 'تورونتو (كندا)', en: 'Toronto (Canada)' },
] as const;

export function normalizeDigits(input: string): string {
  return String(input || '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeArabicSearch(input: string): string {
  return normalizeDigits(input)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .trim();
}

export function normalizeTrialLevel(raw?: string | null): TrialLevelValue {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'intermediate' || clean === 'advanced' || clean === 'ijazah') return clean;
  return 'beginner';
}

export function normalizeTrialTrack(raw?: string | null): TrialTrackValue {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'tajweed_ijazah' || clean === 'tajweed' || clean === 'ijazah') return 'tajweed_ijazah';
  if (clean === 'kids_foundation' || clean === 'kids' || clean === 'arabic') return 'kids_foundation';
  return 'memorization';
}

export function getTrialLevelLabel(raw: string | undefined, locale: AppLocale): string {
  const match = TRIAL_LEVEL_OPTIONS.find((item) => item.value === raw);
  if (match) return locale === 'ar' ? match.ar : match.en;
  return raw || (locale === 'ar' ? 'غير محدد' : 'Unspecified');
}

export function getTrialTrackLabel(raw: string | undefined, locale: AppLocale): string {
  const normalized = normalizeTrialTrack(raw);
  const match = TRIAL_TRACK_OPTIONS.find((item) => item.value === normalized);
  if (match) return locale === 'ar' ? match.ar : match.en;
  return raw || (locale === 'ar' ? 'غير محدد' : 'Unspecified');
}

export function getSessionEvaluation(session: TeacherSession | null | undefined): SessionEvaluationData | null {
  if (!session) return null;
  return session.teacherEvaluation || session.evaluation || null;
}

export interface TeacherProfileFormState {
  fullName: string;
  country?: string;
  city: string;
  university: string;
  faculty: string;
  qualification: string;
  experience: string;
  ijazat: string;
  ijazaType?: string;
  bio: string;
}

export function hydrateTeacherProfileForm(
  teacher: TeacherProfileData | undefined | null,
  fallbackUserName = '',
  fallbackBio = ''
): TeacherProfileFormState {
  const exp = teacher?.quranInfo?.teachingExperience ?? teacher?.academicInfo?.teachingExperience ?? 0;
  const ijazat = teacher?.quranInfo?.numberOfIjazat ?? teacher?.academicInfo?.numberOfIjazat ?? 0;
  const ijazaType = teacher?.quranInfo?.ijazaType ?? '';
  const bio = teacher?.user?.bio ?? teacher?.academicInfo?.bio ?? fallbackBio ?? '';

  return {
    fullName: teacher?.personalInfo?.fullName || teacher?.user?.name || fallbackUserName || '',
    country: teacher?.personalInfo?.country || 'مصر',
    city: teacher?.personalInfo?.city || '',
    university: teacher?.academicInfo?.university || '',
    faculty: teacher?.academicInfo?.faculty || '',
    qualification: teacher?.academicInfo?.qualification || '',
    experience: String(exp),
    ijazat: String(ijazat),
    ijazaType,
    bio,
  };
}

/**
 * Builds the exact nested payload expected by backend/services/teacherProfileChange.js
 */
export function buildProfileChangePayload(
  form: TeacherProfileFormState,
  media: Record<string, unknown> = {}
) {
  const parsedExp = Number.parseInt(normalizeDigits(form.experience).trim(), 10);
  const parsedIjazat = Number.parseInt(normalizeDigits(form.ijazat).trim(), 10);
  const cleanCountry = String(form.country || '').trim();
  const hasIjazaType = typeof form.ijazaType === 'string';

  return {
    changes: {
      personalInfo: {
        fullName: form.fullName.trim(),
        ...(cleanCountry ? { country: cleanCountry } : {}),
        city: form.city.trim(),
      },
      academicInfo: {
        university: form.university.trim(),
        faculty: form.faculty.trim(),
        qualification: form.qualification.trim(),
      },
      quranInfo: {
        teachingExperience: Number.isFinite(parsedExp) && parsedExp >= 0 ? Math.min(80, parsedExp) : 0,
        numberOfIjazat: Number.isFinite(parsedIjazat) && parsedIjazat >= 0 ? Math.min(100, parsedIjazat) : 0,
        ...(hasIjazaType ? { ijazaType: String(form.ijazaType || '').trim() } : {}),
      },
      user: {
        bio: form.bio.trim(),
      },
    },
    media,
  };
}

export interface NormalizedStudentSummary {
  student: StudentSummaryResponse['student'] | null;
  guardian: StudentSummaryResponse['guardian'];
  circles: NonNullable<StudentSummaryResponse['circles']>;
  completedSessions: number;
  upcomingSessions: number;
  pendingHomework: number;
  submittedHomework: number;
  avgMemorization: number | null;
  avgTajweed: number | null;
  recitedSurahs: string[];
  lastRecitation: NonNullable<StudentSummaryResponse['quranSummary']>['lastRecitation'];
  currentSurah: string;
  sessions: NonNullable<StudentSummaryResponse['sessions']>;
  tasks: NonNullable<StudentSummaryResponse['tasks']>;
}

export function normalizeStudentSummary(res: StudentSummaryResponse | null | undefined): NormalizedStudentSummary {
  const quran = res?.quranSummary;
  const summary = res?.summary;
  const legacy = res?.progress;
  const sessions = Array.isArray(res?.sessions)
    ? res.sessions
    : Array.isArray(res?.recentSessions)
      ? res.recentSessions
      : [];

  const completedSessions = summary?.completedSessions ?? legacy?.completedSessions ?? 0;
  const avgMemorization =
    quran?.avgMemorizationOutOf5 !== undefined
      ? quran.avgMemorizationOutOf5
      : legacy?.averageMemorization ?? null;
  const avgTajweed =
    quran?.avgTajweedOutOf5 !== undefined
      ? quran.avgTajweedOutOf5
      : legacy?.averageTajweed ?? null;
  const recitedSurahs = Array.isArray(quran?.recitedSurahs) ? quran.recitedSurahs : [];
  const currentSurah =
    quran?.lastRecitation?.surahRecited
    || recitedSurahs[0]
    || legacy?.currentSurah
    || '';

  return {
    student: res?.student || null,
    guardian: res?.guardian || null,
    circles: Array.isArray(res?.circles) ? res.circles : [],
    completedSessions,
    upcomingSessions: summary?.upcomingSessions ?? 0,
    pendingHomework: summary?.pendingHomework ?? 0,
    submittedHomework: summary?.submittedHomework ?? 0,
    avgMemorization,
    avgTajweed,
    recitedSurahs,
    lastRecitation: quran?.lastRecitation || null,
    currentSurah,
    sessions,
    tasks: Array.isArray(res?.tasks) ? res.tasks : [],
  };
}

function pickLocalizedString(val: unknown, locale: AppLocale): string {
  if (typeof val === 'string') return val.trim();
  if (val && typeof val === 'object') {
    const o = val as Record<string, unknown>;
    const preferred = locale === 'ar' ? o.ar ?? o.en : o.en ?? o.ar;
    if (typeof preferred === 'string') return preferred.trim();
    if (typeof o.text === 'string') return o.text.trim();
    if (o.text && typeof o.text === 'object') return pickLocalizedString(o.text, locale);
  }
  return '';
}

/**
 * Formats ALL 4 backend /api/ai/* response shapes into clean readable Arabic/English text.
 */
export function formatAiCopilotOutput(
  tab: CopilotTab,
  raw: unknown,
  locale: AppLocale = 'ar',
  studentName = ''
): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw !== 'object') return String(raw);

  const obj = raw as Record<string, unknown>;

  // 1. Parent Academic Report (/api/ai/reports-generate)
  if (tab === 'report' || (obj.summary && typeof obj.summary === 'object' && obj.counts && typeof obj.counts === 'object')) {
    const counts = (obj.counts || {}) as Record<string, unknown>;
    const summary = (obj.summary || {}) as Record<string, unknown>;
    const days = Number(obj.windowDays) || (obj.period === 'weekly' ? 7 : 30);
    const attendance = Number(summary.attendance ?? 0);
    const homeworkCompletion = Number(summary.homeworkCompletion ?? 0);
    const averageScore = Number(summary.averageScore ?? 0);
    const progressPct = Number(summary.progress ?? 0);
    const sessionsAttended = Number(counts.sessionsAttended ?? 0);
    const sessionsEvaluated = Number(counts.sessionsEvaluated ?? 0);
    const tasksCompleted = Number(counts.tasksCompleted ?? 0);
    const tasksAssigned = Number(counts.tasksAssigned ?? 0);
    const noteText = typeof obj.note === 'string' ? obj.note : '';

    if (locale === 'ar') {
      const lines = [
        `📋 تقرير المتابعة القرآنية${studentName ? ` — الطالب/ة: ${studentName}` : ''}`,
        `🗓️ الفترة: آخر ${days} يوماً`,
        '',
        `• نسبة الحضور والانضباط: ${attendance}% (${sessionsAttended} من ${sessionsEvaluated} حصة)`,
        `• إتمام الواجبات والتسميع: ${homeworkCompletion}% (${tasksCompleted} من ${tasksAssigned} واجب)`,
        `• متوسط تقييم الحفظ والتجويد: ${averageScore}%`,
        ...(progressPct > 0 ? [`• التقدم الإجمالي في المقرر: ${progressPct}%`] : []),
      ];
      if (noteText) lines.push('', `✨ ${noteText}`);
      return lines.join('\n');
    }

    const lines = [
      `📋 Quran Progress Report${studentName ? ` — Student: ${studentName}` : ''}`,
      `🗓️ Period: Last ${days} days`,
      '',
      `• Attendance: ${attendance}% (${sessionsAttended}/${sessionsEvaluated} sessions)`,
      `• Homework Completion: ${homeworkCompletion}% (${tasksCompleted}/${tasksAssigned} tasks)`,
      `• Average Evaluation Score: ${averageScore}%`,
      ...(progressPct > 0 ? [`• Course Progress: ${progressPct}%`] : []),
    ];
    if (noteText) lines.push('', `✨ ${noteText}`);
    return lines.join('\n');
  }

  // 2. Homework Generator (/api/ai/homework-generate returns { assignments: [...] })
  const homeworkList = Array.isArray(obj.assignments)
    ? obj.assignments
    : Array.isArray(obj.homework)
      ? obj.homework
      : null;
  if (homeworkList) {
    return homeworkList
      .map((item, idx) => {
        if (typeof item === 'string') return `${idx + 1}. ${item}`;
        if (item && typeof item === 'object') {
          const o = item as Record<string, unknown>;
          const title = pickLocalizedString(o.title || o.question || o.task, locale);
          const desc = pickLocalizedString(o.description, locale);
          const kind = typeof o.type === 'string' ? o.type : '';
          const kindTag =
            kind === 'recitation'
              ? (locale === 'ar' ? ' [تلاوة]' : ' [Recitation]')
              : kind === 'written'
                ? (locale === 'ar' ? ' [كتابي]' : ' [Written]')
                : '';
          return `${idx + 1}. ${title}${kindTag}${desc ? `\n   ${desc}` : ''}`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  }

  // 3. Exam Generator (/api/ai/exam-generate returns { questions: [{ question: {ar,en}, options: [{text:{ar,en}, isCorrect}] }] })
  if (Array.isArray(obj.questions)) {
    return obj.questions
      .map((q, idx) => {
        if (typeof q === 'string') return `${idx + 1}. ${q}`;
        if (q && typeof q === 'object') {
          const o = q as Record<string, unknown>;
          const prompt = pickLocalizedString(o.question || o.prompt || o.text, locale);
          let optionsBlock = '';
          if (Array.isArray(o.options) && o.options.length > 0) {
            const labels = o.options
              .map((opt) => {
                if (typeof opt === 'string') return opt;
                if (opt && typeof opt === 'object') {
                  const optObj = opt as Record<string, unknown>;
                  const text = pickLocalizedString(optObj.text ?? optObj.label ?? optObj, locale);
                  const mark = optObj.isCorrect ? ' ✓' : '';
                  return text ? `${text}${mark}` : '';
                }
                return '';
              })
              .filter(Boolean);
            if (labels.length > 0) {
              optionsBlock = `\n   • ${labels.join('  |  ')}`;
            }
          }
          return `${idx + 1}. ${prompt}${optionsBlock}`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  }

  // 4. Teacher Assistant (/api/ai/teacher-assistant)
  if (typeof obj.lessonPlan === 'string' && obj.lessonPlan.trim()) return obj.lessonPlan.trim();
  if (typeof obj.report === 'string' && obj.report.trim()) return obj.report.trim();
  if (typeof obj.summary === 'string' && obj.summary.trim()) return obj.summary.trim();
  if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
  if (Array.isArray(obj.suggestions)) {
    return obj.suggestions.map((s) => pickLocalizedString(s, locale) || String(s)).filter(Boolean).join('\n');
  }

  return locale === 'ar'
    ? 'تم توليد المحتوى بنجاح — يمكنك إعادة الصياغة بتفاصيل أكثر.'
    : 'Generated successfully — try adding more details for richer output.';
}

export interface PayoutValidationInput {
  rawAmount: string;
  currency: 'EGP' | 'USD';
  available: number;
  minPayout: number;
  payoutMethod: 'vodafone_cash' | 'instapay' | 'bank_transfer' | 'paypal';
  phone: string;
  ipaAddress: string;
  bankName: string;
  bankAccountNumber: string;
  paypalEmail: string;
  locale: AppLocale;
}

export function validatePayoutSubmission(input: PayoutValidationInput): {
  valid: boolean;
  error?: string;
  amount?: number;
  payoutDetails?: Record<string, string>;
} {
  const ar = input.locale === 'ar';
  const cleanNumStr = normalizeDigits(input.rawAmount).replace(/,/g, '.').trim();
  const numAmount = Number(cleanNumStr);

  if (!cleanNumStr || !Number.isFinite(numAmount) || numAmount <= 0) {
    return { valid: false, error: ar ? 'أدخل مبلغاً صحيحاً للسحب.' : 'Enter a valid payout amount.' };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(cleanNumStr)) {
    return { valid: false, error: ar ? 'يُسمح بحد أقصى رقمين بعد الفاصلة العشرية.' : 'Maximum 2 decimal places allowed.' };
  }
  if (numAmount < input.minPayout) {
    return {
      valid: false,
      error: ar
        ? `الحد الأدنى للسحب هو ${input.minPayout} ${input.currency === 'USD' ? '$' : 'ج.م'}.`
        : `Minimum payout is ${input.minPayout} ${input.currency}.`,
    };
  }
  if (numAmount > input.available) {
    return {
      valid: false,
      error: ar
        ? 'المبلغ المطلوب يتجاوز الرصيد المتاح للسحب حالياً.'
        : 'Requested amount exceeds your available balance.',
    };
  }

  const payoutDetails: Record<string, string> = {};
  const cleanPhone = normalizeDigits(input.phone).replace(/\s+/g, '').trim();

  if (input.payoutMethod === 'vodafone_cash') {
    if (cleanPhone.length < 10) {
      return { valid: false, error: ar ? 'أدخل رقم محفظة فودافون كاش صحيحاً.' : 'Enter a valid Vodafone Cash number.' };
    }
    payoutDetails.phone = cleanPhone;
  } else if (input.payoutMethod === 'instapay') {
    const cleanIpa = input.ipaAddress.trim();
    if (!cleanIpa && cleanPhone.length < 10) {
      return {
        valid: false,
        error: ar ? 'أدخل عنوان InstaPay (IPA) أو رقم الهاتف المرتبط.' : 'Enter your InstaPay IPA address or linked phone.',
      };
    }
    if (cleanIpa) payoutDetails.ipaAddress = cleanIpa;
    if (cleanPhone) payoutDetails.phone = cleanPhone;
  } else if (input.payoutMethod === 'bank_transfer') {
    const cleanBank = input.bankName.trim();
    const cleanAcc = normalizeDigits(input.bankAccountNumber).trim();
    if (!cleanBank || cleanAcc.length < 6) {
      return { valid: false, error: ar ? 'أدخل اسم البنك ورقم الحساب / IBAN.' : 'Enter bank name and account number / IBAN.' };
    }
    payoutDetails.bankName = cleanBank;
    payoutDetails.bankAccountNumber = cleanAcc;
  } else if (input.payoutMethod === 'paypal') {
    const cleanEmail = input.paypalEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { valid: false, error: ar ? 'أدخل بريد PayPal إلكتروني صحيح.' : 'Enter a valid PayPal email address.' };
    }
    payoutDetails.paypalEmail = cleanEmail;
  }

  return { valid: true, amount: numAmount, payoutDetails };
}

export function getFinanceStatusLabel(status: FinanceTransaction['status'] | string, locale: AppLocale): string {
  const map: Record<string, { ar: string; en: string }> = {
    pending: { ar: 'قيد المراجعة', en: 'Pending' },
    processing: { ar: 'جاري التحويل', en: 'Processing' },
    completed: { ar: 'مكتمل', en: 'Completed' },
    rejected: { ar: 'مرفوض', en: 'Rejected' },
    cancelled: { ar: 'ملغى', en: 'Cancelled' },
  };
  const found = map[String(status || '').toLowerCase()];
  return found ? found[locale] : String(status || '');
}

export type FinanceTransactionFlow = 'in' | 'out' | 'pending' | 'neutral';
export type FinanceTransactionTone = 'positive' | 'negative' | 'pending' | 'neutral';

export interface FinanceTransactionDisplay {
  flow: FinanceTransactionFlow;
  isDeducted: boolean;
  sign: '+' | '-' | '';
  amountTone: FinanceTransactionTone;
  typeLabel: string;
  statusLabel: string;
  label: string;
}

/**
 * A wallet row's sign, color tone, and label must reflect type + status.
 * Only completed payouts/deductions reduce the teacher's balance. Pending
 * payouts are reserved (no minus sign yet), while rejected/cancelled payouts
 * were returned to the available balance and must render as neutral, not as
 * deductions.
 */
export function getFinanceTransactionDisplay(
  tx: Pick<FinanceTransaction, 'type' | 'status'> | { type?: string; status?: string } | null | undefined,
  locale: AppLocale
): FinanceTransactionDisplay {
  const ar = locale === 'ar';
  const type = String(tx?.type || '').toLowerCase();
  const status = String(tx?.status || '').toLowerCase();
  const isOutType = type === 'payout' || type === 'deduction';

  const typeMap: Record<string, { ar: string; en: string }> = {
    session_earning: { ar: 'أرباح حصة', en: 'Session Earning' },
    payout: { ar: 'سحب أرباح', en: 'Payout' },
    bonus: { ar: 'مكافأة', en: 'Bonus' },
    deduction: { ar: 'خصم', en: 'Deduction' },
  };
  const adjustment = { ar: 'تسوية مالية', en: 'Adjustment' };
  const typeLabel = (typeMap[type] || adjustment)[locale];
  const statusLabel = getFinanceStatusLabel(status, locale);

  let flow: FinanceTransactionFlow = 'neutral';
  let sign: '+' | '-' | '' = '';
  let amountTone: FinanceTransactionTone = 'neutral';
  let label = typeLabel;

  if (status === 'completed') {
    if (isOutType) {
      flow = 'out';
      sign = '-';
      amountTone = 'negative';
    } else {
      flow = 'in';
      sign = '+';
      amountTone = 'positive';
    }

    if (type === 'payout') {
      label = ar ? 'سحب أرباح مكتمل' : 'Completed payout';
    } else if (type === 'deduction') {
      label = ar ? 'خصم مطبّق' : 'Deduction applied';
    } else {
      label = typeLabel;
    }
  } else if (status === 'pending' || status === 'processing') {
    flow = 'pending';
    amountTone = 'pending';
    if (type === 'payout') {
      label = status === 'processing'
        ? (ar ? 'سحب أرباح قيد التحويل' : 'Payout processing')
        : (ar ? 'طلب سحب قيد المراجعة' : 'Payout pending review');
    } else if (type === 'deduction') {
      label = ar ? 'خصم قيد المراجعة — لم يُطبّق بعد' : 'Deduction pending — not applied yet';
    } else {
      label = ar ? `${typeLabel} ${statusLabel}` : `${typeLabel} ${statusLabel.toLowerCase()}`;
    }
  } else if (status === 'rejected' || status === 'cancelled') {
    flow = 'neutral';
    amountTone = 'neutral';
    if (type === 'payout') {
      label = status === 'rejected'
        ? (ar ? 'طلب سحب مرفوض — لم يُخصم' : 'Payout rejected — not deducted')
        : (ar ? 'طلب سحب ملغى — لم يُخصم' : 'Payout cancelled — not deducted');
    } else if (type === 'deduction') {
      label = status === 'rejected'
        ? (ar ? 'خصم مرفوض — لم يُطبّق' : 'Deduction rejected — not applied')
        : (ar ? 'خصم ملغى — لم يُطبّق' : 'Deduction cancelled — not applied');
    } else if (type === 'session_earning' || type === 'bonus' || type === 'adjustment') {
      label = status === 'rejected'
        ? (ar ? `${typeLabel} — مرفوض وغير محتسب` : `${typeLabel} — rejected, not credited`)
        : (ar ? `${typeLabel} — ملغى وغير محتسب` : `${typeLabel} — cancelled, not credited`);
    } else {
      label = ar ? `${typeLabel} — ${statusLabel}` : `${typeLabel} — ${statusLabel.toLowerCase()}`;
    }
  } else {
    flow = 'neutral';
    amountTone = 'neutral';
    label = ar ? `${typeLabel} • ${statusLabel}` : `${typeLabel} • ${statusLabel}`;
  }

  return {
    flow,
    isDeducted: status === 'completed' && isOutType,
    sign,
    amountTone,
    typeLabel,
    statusLabel,
    label,
  };
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function suggestNextSlot(existing: AvailabilitySlot[]): AvailabilitySlot {
  if (!existing.length) return { startTime: '16:00', endTime: '20:00' };
  const validEnds = existing
    .map((s) => normalizeDigits(s.endTime).trim())
    .filter((t) => HHMM_REGEX.test(t))
    .map(hhmmToMinutes)
    .sort((a, b) => a - b);

  const lastEnd = validEnds.length ? validEnds[validEnds.length - 1] : 16 * 60;
  const nextStart = Math.min(22 * 60, Math.max(6 * 60, lastEnd));
  const nextEnd = Math.min(23 * 60 + 30, nextStart + 120);
  const fmt = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  if (nextEnd <= nextStart) {
    return { startTime: '09:00', endTime: '11:00' };
  }
  return { startTime: fmt(nextStart), endTime: fmt(nextEnd) };
}

export function validateAvailabilitySlots(
  slotsByDay: Record<string, AvailabilitySlot[]>,
  locale: AppLocale = 'ar'
): { valid: boolean; error?: string; normalized?: Record<string, AvailabilitySlot[]> } {
  const ar = locale === 'ar';
  const normalized: Record<string, AvailabilitySlot[]> = {};

  for (const [day, rawSlots] of Object.entries(slotsByDay)) {
    const cleanSlots: Array<{ startTime: string; endTime: string; startMin: number; endMin: number }> = [];
    for (const slot of rawSlots || []) {
      const startTime = normalizeDigits(slot.startTime).trim();
      const endTime = normalizeDigits(slot.endTime).trim();
      if (!HHMM_REGEX.test(startTime) || !HHMM_REGEX.test(endTime)) {
        return {
          valid: false,
          error: ar
            ? 'صيغة الوقت يجب أن تكون HH:MM بنظام 24 ساعة (مثل 16:00 إلى 20:00).'
            : 'Times must follow 24-hour HH:MM format (e.g. 16:00 to 20:00).',
        };
      }
      const startMin = hhmmToMinutes(startTime);
      const endMin = hhmmToMinutes(endTime);
      if (endMin <= startMin) {
        return {
          valid: false,
          error: ar
            ? `وقت النهاية (${endTime}) يجب أن يكون بعد وقت البداية (${startTime}).`
            : `End time (${endTime}) must be after start time (${startTime}).`,
        };
      }
      cleanSlots.push({ startTime, endTime, startMin, endMin });
    }

    cleanSlots.sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < cleanSlots.length; i += 1) {
      if (cleanSlots[i].startMin < cleanSlots[i - 1].endMin) {
        return {
          valid: false,
          error: ar
            ? `يوجد تداخل بين فترتين (${cleanSlots[i - 1].startTime}-${cleanSlots[i - 1].endTime}) و(${cleanSlots[i].startTime}-${cleanSlots[i].endTime}).`
            : `Overlapping slots detected (${cleanSlots[i - 1].startTime}-${cleanSlots[i - 1].endTime} and ${cleanSlots[i].startTime}-${cleanSlots[i].endTime}).`,
        };
      }
    }

    normalized[day] = cleanSlots.map(({ startTime, endTime }) => ({ startTime, endTime }));
  }

  return { valid: true, normalized };
}

export interface ClassroomHarvestSummary {
  surahRecited: string;
  overallNotes: string;
  nextHomework: string;
  totalStars: number;
  visitedPagesCount: number;
}

export function extractLiveHarvestForEval(classroomState: unknown): ClassroomHarvestSummary | null {
  if (!classroomState || typeof classroomState !== 'object') return null;
  const state = classroomState as Record<string, unknown>;
  const mushaf = (state.mushaf || {}) as Record<string, unknown>;
  const engagement = (state.engagement || {}) as Record<string, unknown>;

  const rawVisited = Array.isArray(engagement.visitedPages) ? engagement.visitedPages : [];
  const activePage = Number(mushaf.page) || 1;
  const meaningfulPages =
    rawVisited.length > 1 && activePage !== 1
      ? rawVisited.filter((p) => Number(p) !== 1)
      : rawVisited.length > 0
        ? rawVisited
        : activePage > 1
          ? [activePage]
          : [];

  if (meaningfulPages.length === 0 && !Number(engagement.totalStars)) {
    return null;
  }

  const surahSet = new Set<string>();
  for (const p of meaningfulPages) {
    const meta = getSurahByPage(Number(p) || 1);
    surahSet.add(`سورة ${meta.nameAr}`);
  }
  const studiedSurahs = [...surahSet];
  const pinnedMistakes = Array.isArray(mushaf.pinnedMistakes) ? mushaf.pinnedMistakes : [];
  const totalStars = Number(engagement.totalStars) || 0;
  const resolvedMistakesCount = Number(engagement.resolvedMistakesCount) || 0;
  const openMistakeWords = Array.from(
    new Set(
      pinnedMistakes
        .map((m) => (m && typeof m === 'object' ? String((m as Record<string, unknown>).wordText || '').trim() : ''))
        .filter(Boolean)
    )
  ).slice(0, 6);

  const notesParts: string[] = [];
  if (totalStars > 0) notesParts.push(`نجوم التميز في الحصة: ${totalStars}`);
  if (resolvedMistakesCount > 0) notesParts.push(`تنبيهات أتقنها الطالب أثناء المجلس: ${resolvedMistakesCount}`);
  if (openMistakeWords.length > 0) {
    notesParts.push(`مفردات تحتاج تثبيتاً: ${openMistakeWords.map((w) => `«${w}»`).join('، ')}`);
  }

  return {
    surahRecited: studiedSurahs.slice(0, 3).join('، '),
    overallNotes: notesParts.join(' — '),
    nextHomework:
      openMistakeWords.length > 0
        ? `تثبيت ومراجعة الكلمات المنبّه عليها في ${studiedSurahs[0] || 'المقرر'}: ${openMistakeWords.map((w) => `«${w}»`).join('، ')}`
        : studiedSurahs.length > 0
          ? `مراجعة وتثبيت ما تيسر من ${studiedSurahs.slice(0, 2).join(' و')}`
          : '',
    totalStars,
    visitedPagesCount: meaningfulPages.length,
  };
}

export function resolveAudioFileExtension(contentType?: string | null, fallbackUrl?: string | null): string {
  const mime = String(contentType || '').toLowerCase();
  const url = String(fallbackUrl || '').toLowerCase();
  if (mime.includes('mpeg') || url.endsWith('.mp3')) return '.mp3';
  if (mime.includes('wav') || url.endsWith('.wav')) return '.wav';
  if (mime.includes('ogg') || url.endsWith('.ogg')) return '.ogg';
  if (mime.includes('webm') || url.endsWith('.webm')) return '.webm';
  if (mime.includes('aac') || url.endsWith('.aac')) return '.aac';
  return '.m4a';
}

/**
 * Server-compatible close of the participant join window:
 * `scheduledAt + max(15, duration || 60) + 60` minutes, mirroring
 * backend/services/sessionAccess.js (JOIN_EARLY_MINUTES=30, JOIN_LATE_MINUTES=60).
 * When the server already exposes `lifecycle.closesAt`, that value is authoritative.
 */
export function resolveSessionJoinClosesAtMs(
  session: Pick<TeacherSession, 'scheduledAt' | 'duration' | 'lifecycle'> | null | undefined
): number | null {
  if (!session || typeof session !== 'object') return null;
  const startMs = Date.parse(String(session.scheduledAt || ''));
  if (!Number.isFinite(startMs)) return null;
  const lifecycleClosesAt = normalizeJoinInstant(session.lifecycle?.closesAt);
  if (lifecycleClosesAt) return Date.parse(lifecycleClosesAt);
  const rawDuration = Number(session.duration || 60);
  const durationMinutes = Number.isFinite(rawDuration) ? Math.max(15, rawDuration) : 60;
  return startMs + (durationMinutes + 60) * 60 * 1000;
}

export function getNextUpcomingSession(sessions: TeacherSession[], nowMs = Date.now()): TeacherSession | null {
  const candidates = (sessions || [])
    .filter((s) => s && s.status === 'accepted' && s.scheduledAt)
    .map((s) => {
      const startMs = new Date(s.scheduledAt).getTime();
      const closesAtMs = resolveSessionJoinClosesAtMs(s);
      // Keep a session on Home for its whole server join window (until closesAt)
      // or whenever the server says it is joinable, never just +30m of extra grace.
      const stillJoinable = s.lifecycle?.joinOpen === true || (closesAtMs !== null && closesAtMs >= nowMs);
      return { session: s, startMs, stillJoinable };
    })
    .filter((item) => Number.isFinite(item.startMs) && item.stillJoinable)
    .sort((a, b) => a.startMs - b.startMs);

  return candidates[0]?.session || null;
}

/**
 * Resolves any push payload, local reminder payload, or in-app notification to a concrete Expo Router path.
 */
export function resolveTeacherNotificationRoute(payload: {
  type?: string;
  data?: Record<string, unknown>;
}): string | null {
  const data = payload?.data || {};
  const meta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;
  const type = String(payload?.type || data.type || '').toLowerCase();

  const convId = String(meta.conversationId || data.conversationId || '').trim();
  if (convId) {
    return `/chat/${encodeURIComponent(convId)}`;
  }

  const roomId = String(meta.roomId || data.roomId || '').trim();
  const invite = String(meta.invite || data.invite || '').trim();
  if (roomId) {
    return `/live/${encodeURIComponent(roomId)}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;
  }

  const rawActionUrl = String(data.actionUrl || meta.actionUrl || '').trim();
  const parsedFromAction = parseLiveRoomInviteInput(rawActionUrl);
  if (parsedFromAction) {
    return `/live/${encodeURIComponent(parsedFromAction.roomId)}${parsedFromAction.invite ? `?invite=${encodeURIComponent(parsedFromAction.invite)}` : ''}`;
  }

  const sessionId = String(meta.sessionId || data.sessionId || data.session || '').trim();
  const actionUrl = rawActionUrl.toLowerCase();

  if (
    type.includes('homework')
    || type.includes('task')
    || actionUrl.includes('tab=homework')
    || Boolean(meta.taskId || data.taskId)
  ) {
    return '/(tabs)/homework';
  }

  if (
    type.includes('payout')
    || type.includes('withdraw')
    || type.includes('earning')
    || type.includes('payment')
    || actionUrl.includes('tab=wallet')
    || actionUrl.includes('tab=finance')
  ) {
    return '/wallet';
  }

  if (type.includes('review') || actionUrl.includes('tab=reviews')) {
    return '/reviews';
  }

  if (type.includes('profile') || actionUrl.includes('tab=profile')) {
    return '/profile';
  }

  if (
    sessionId
    || type.includes('session')
    || type.includes('trial')
    || type.includes('booking')
    || actionUrl.includes('tab=trials')
    || actionUrl.includes('tab=sessions')
  ) {
    return '/(tabs)/sessions';
  }

  if (type.includes('chat') || type.includes('message') || actionUrl.includes('messenger')) {
    return '/(tabs)/messages';
  }

  return null;
}

/**
 * Parses a web URL, custom scheme deep link (`wahywanamaateacher://live/...`),
 * relative `/live/...` path, or raw `training_*` room ID into `{ roomId, invite }`.
 */
export function parseLiveRoomInviteInput(raw: string): { roomId: string; invite?: string } | null {
  const text = String(raw || '').trim();
  if (!text) return null;

  // Support pasting an entire multi-line WhatsApp greeting message containing the link
  const embeddedUrl = text.match(/(?:https?:\/\/|wahywanamaateacher:\/\/)\S+/i);
  const clean = embeddedUrl ? embeddedUrl[0].replace(/[).,،؛!?]+$/, '') : text;

  const normalized = clean
    .replace(/^wahywanamaateacher:\/\/live\//i, 'https://wahywanamaa.com/live/')
    .replace(/^wahywanamaateacher:\/\//i, 'https://wahywanamaa.com/');

  try {
    const asUrl = /^https?:\/\//i.test(normalized)
      ? new URL(normalized)
      : new URL(normalized.startsWith('/') ? `https://wahywanamaa.com${normalized}` : `https://wahywanamaa.com/${normalized}`);
    const match = asUrl.pathname.match(/\/live\/([a-zA-Z0-9_-]{4,120})/);
    if (match?.[1]) {
      const invite = String(asUrl.searchParams.get('invite') || '').trim();
      return {
        roomId: match[1],
        ...(invite ? { invite } : {}),
      };
    }
  } catch {
    // Fall through to raw room ID check
  }

  const rawMatch = clean.match(/\b(training_[a-zA-Z0-9_-]{4,100})\b/);
  if (rawMatch?.[1]) {
    return { roomId: rawMatch[1] };
  }

  return null;
}

const DATE_YYYYMMDD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Reference Salah guide windows per timezone so teachers avoid opening slots overlapping prayers.
 */
export function getEstimatedPrayerWindows(timezone: string): Array<{ key: string; ar: string; en: string; time: string }> {
  const tz = String(timezone || 'Africa/Cairo');
  const map: Record<string, [string, string, string, string, string]> = {
    'Africa/Cairo': ['04:45', '12:00', '15:25', '18:05', '19:25'],
    'Asia/Riyadh': ['04:40', '12:00', '15:25', '18:00', '19:30'],
    'Asia/Dubai': ['04:55', '12:20', '15:45', '18:20', '19:40'],
    'Asia/Kuwait': ['04:30', '11:50', '15:15', '17:50', '19:15'],
    'Asia/Qatar': ['04:35', '11:55', '15:20', '17:55', '19:20'],
    'Asia/Amman': ['04:50', '12:30', '15:55', '18:35', '19:55'],
    'Africa/Casablanca': ['05:25', '13:20', '16:50', '19:30', '20:50'],
    'Europe/Istanbul': ['05:10', '13:05', '16:35', '19:15', '20:40'],
    'Europe/London': ['04:50', '13:00', '16:40', '19:45', '21:15'],
    'Europe/Paris': ['05:25', '13:45', '17:20', '20:20', '21:50'],
    'America/New_York': ['05:15', '12:55', '16:30', '19:20', '20:45'],
    'America/Toronto': ['05:10', '13:15', '16:50', '19:45', '21:15'],
  };
  const times = map[tz] || map['Africa/Cairo'];
  return [
    { key: 'fajr', ar: 'الفجر', en: 'Fajr', time: times[0] },
    { key: 'dhuhr', ar: 'الظهر', en: 'Dhuhr', time: times[1] },
    { key: 'asr', ar: 'العصر', en: 'Asr', time: times[2] },
    { key: 'maghrib', ar: 'المغرب', en: 'Maghrib', time: times[3] },
    { key: 'isha', ar: 'العشاء', en: 'Isha', time: times[4] },
  ];
}

export function validateDateOverrides(
  overrides: AvailabilityDateOverride[],
  locale: AppLocale = 'ar'
): { valid: boolean; error?: string; normalized?: AvailabilityDateOverride[] } {
  const ar = locale === 'ar';
  const normalized: AvailabilityDateOverride[] = [];

  for (const item of overrides || []) {
    const cleanDate = normalizeDigits(item.date).trim();
    if (!DATE_YYYYMMDD_REGEX.test(cleanDate)) {
      return {
        valid: false,
        error: ar
          ? 'صيغة تاريخ الاستثناء يجب أن تكون YYYY-MM-DD (مثل 2026-12-20).'
          : 'Override date must follow YYYY-MM-DD format.',
      };
    }
    const unavailable = Boolean(item.unavailable) || !item.slots?.length;
    let cleanSlots: AvailabilitySlot[] = [];
    if (!unavailable) {
      const check = validateAvailabilitySlots({ [cleanDate]: item.slots }, locale);
      if (!check.valid) return { valid: false, error: check.error };
      cleanSlots = check.normalized?.[cleanDate] || [];
    }
    normalized.push({
      date: cleanDate,
      unavailable,
      note: String(item.note || '').trim().slice(0, 160),
      slots: cleanSlots,
    });
  }

  return { valid: true, normalized };
}

/**
 * Trial-to-Paid Conversion Kit: generates a polished parent-ready level report & recommended plan.
 */
export function buildTrialConversionReport(input: {
  studentName: string;
  teacherName: string;
  recommendedLevel: string;
  recommendedTrack: string;
  surahRecited?: string;
  overallNotes?: string;
  nextHomework?: string;
  locale: AppLocale;
}): string {
  const ar = input.locale === 'ar';
  const levelLabel = getTrialLevelLabel(input.recommendedLevel, input.locale);
  const trackLabel = getTrialTrackLabel(input.recommendedTrack, input.locale);
  const student = input.studentName || (ar ? 'الطالب' : 'Student');
  const teacher = input.teacherName || (ar ? 'معلم الأكاديمية' : 'Academy Teacher');

  if (ar) {
    return [
      '🌿 تقرير تقييم الحصة التجريبية وخطة الختمة المقترحة — أكاديمية وحي ونماء',
      '',
      `🌟 الطالب/ة: ${student}`,
      `🎓 المستوى المبدئي: ${levelLabel}`,
      `🧭 المسار الأنسب: ${trackLabel}`,
      ...(input.surahRecited ? [`📖 ما تم تقييمه في الحصة: ${input.surahRecited}`] : []),
      ...(input.overallNotes ? [`💬 ملاحظات المعلم (${teacher}): ${input.overallNotes}`] : []),
      '',
      '📋 الخطة المقترحة للانطلاق:',
      '• حصتان إلى 3 حصص أسبوعياً لبناء عادة الحفظ والمراجعة المنتظمة.',
      ...(input.nextHomework ? [`• نقطة البداية المقترحة: ${input.nextHomework}`] : []),
      '',
      '✨ يسعدنا انضمامكم لباقات الأكاديمية لبدء رحلة الإتقان معاً:',
      'https://wahywanamaa.com/ar/plans',
    ].join('\n');
  }

  return [
    '🌿 Trial Assessment & Proposed Quran Plan — Wahy Wa Namaa Academy',
    '',
    `🌟 Student: ${student}`,
    `🎓 Assessed Level: ${levelLabel}`,
    `🧭 Recommended Track: ${trackLabel}`,
    ...(input.surahRecited ? [`📖 Evaluated Passage: ${input.surahRecited}`] : []),
    ...(input.overallNotes ? [`💬 Teacher Notes (${teacher}): ${input.overallNotes}`] : []),
    '',
    '📋 Recommended Next Step:',
    '• 2–3 sessions per week to build consistent memorization & Tajweed habits.',
    ...(input.nextHomework ? [`• Starting point: ${input.nextHomework}`] : []),
    '',
    '✨ Join our academy plans to begin this journey together:',
    'https://wahywanamaa.com/en/plans',
  ].join('\n');
}

/**
 * 1-Tap Weekly Family Digest generator (T08 Family-First).
 */
export function resolveRescheduleTimezone(
  teacherSlotTimezone?: string | null,
  sessionTimezone?: string | null,
  fallback = 'Africa/Cairo'
): string {
  const cleanTeacher = String(teacherSlotTimezone || '').trim();
  if (cleanTeacher) return cleanTeacher;
  const cleanSession = String(sessionTimezone || '').trim();
  if (cleanSession) return cleanSession;
  return fallback;
}

export interface CircleQueueMergeInput {
  studentId: string;
  name?: string;
  memorizationScore: number;
  tajweedScore: number;
  surah?: string;
  fromAyah?: number;
  toAyah?: number;
  notes?: string;
  skipped?: boolean;
}

export interface MergedCircleEvalRow {
  studentId: string;
  name: string;
  memorizationScore: number;
  tajweedScore: number;
  surahRecited: string;
  fromAyah: string;
  toAyah: string;
  notes: string;
  needsAttendanceSync: boolean;
}

/**
 * Ensures students graded inside Circle Queue are NEVER silently dropped
 * even if the teacher didn't pre-tap "Attended" in sessions.tsx.
 */
export function mergeCircleQueueWithAttendance(
  attendance: Array<{ student?: string | { _id?: string; name?: string }; status?: string }>,
  queueEntries: CircleQueueMergeInput[],
  fallbackName = 'Student'
): MergedCircleEvalRow[] {
  const rowsById = new Map<string, MergedCircleEvalRow>();
  const attendanceStatusById = new Map<string, string>();

  for (const entry of attendance || []) {
    const sid = typeof entry.student === 'string' ? entry.student : entry.student?._id;
    if (!sid) continue;
    const status = String(entry.status || 'pending');
    attendanceStatusById.set(sid, status);
    if (status === 'attended') {
      const name = typeof entry.student === 'object' ? entry.student?.name || fallbackName : fallbackName;
      rowsById.set(sid, {
        studentId: sid,
        name,
        memorizationScore: 4,
        tajweedScore: 4,
        surahRecited: '',
        fromAyah: '',
        toAyah: '',
        notes: '',
        needsAttendanceSync: false,
      });
    }
  }

  for (const q of queueEntries || []) {
    if (!q.studentId || q.skipped) continue;
    const currentStatus = attendanceStatusById.get(q.studentId);
    const existing = rowsById.get(q.studentId);
    rowsById.set(q.studentId, {
      studentId: q.studentId,
      name: existing?.name || q.name || fallbackName,
      memorizationScore: Math.max(1, Math.min(5, Math.round(q.memorizationScore || 4))),
      tajweedScore: Math.max(1, Math.min(5, Math.round(q.tajweedScore || 4))),
      surahRecited: q.surah || existing?.surahRecited || '',
      fromAyah: q.fromAyah ? String(q.fromAyah) : existing?.fromAyah || '',
      toAyah: q.toAyah ? String(q.toAyah) : existing?.toAyah || '',
      notes: q.notes || existing?.notes || '',
      needsAttendanceSync: currentStatus !== 'attended',
    });
  }

  return Array.from(rowsById.values());
}

export interface CircleQueueRosterEntry {
  studentId: string;
  name: string;
  done: boolean;
  skipped?: boolean;
  memorization: number;
  tajweed: number;
  surah: string;
  note: string;
}

export interface CircleQueueBoundDraft {
  version: 2;
  sessionId: string;
  circleId: string;
  studentId: string;
  updatedAt: number;
  entry: CircleQueueRosterEntry;
}

type CircleQueueSessionLike = Pick<TeacherSession, '_id' | 'type' | 'status' | 'circle' | 'attendance'>;

export function isAcceptedGroupCircleSession(
  session: Pick<TeacherSession, 'type' | 'status'> | null | undefined
): boolean {
  return Boolean(session && session.type === 'group_circle' && session.status === 'accepted');
}

/**
 * Injective, filename-safe encoding for one key part. Every Unicode code point
 * becomes exactly 4 base-36 digits (36^4 > 0x10FFFF), so underscores remain
 * unambiguous separators and characters that the cache filename sanitizer
 * would replace (including `_`, `%`, `/`, spaces) can never collide. A 24-char
 * ObjectId encodes to 96 chars, keeping the full cache filename under 255.
 */
function encodeCircleQueueKeyPart(value: string): string {
  let encoded = '';
  for (const char of Array.from(value)) {
    const codePoint = char.codePointAt(0);
    encoded += (codePoint === undefined ? 0 : codePoint).toString(36).padStart(4, '0');
  }
  return encoded;
}

/**
 * Bound draft storage key. Both the session and the student are part of the
 * key, encoded injectively so drafts can never collide across two sessions of
 * the same circle or across students (e.g. ('a_b','c') vs ('a','b_c')).
 * Legacy `circle_queue_draft_<circleId>` keys are never read.
 */
export function getCircleQueueDraftKey(sessionId: string, studentId: string): string {
  const cleanSessionId = String(sessionId || '').trim();
  const cleanStudentId = String(studentId || '').trim();
  if (!cleanSessionId || !cleanStudentId) return '';
  return `circle_queue_draft_v2_${encodeCircleQueueKeyPart(cleanSessionId)}_${encodeCircleQueueKeyPart(cleanStudentId)}`;
}

/**
 * Picks the most relevant accepted group-circle session for a circle:
 * currently running session first, otherwise the nearest upcoming one,
 * otherwise the most recently ended one (never the oldest by default).
 */
export function pickPreferredCircleQueueSession<
  T extends {
    type?: string;
    status?: string;
    circle?: { _id?: string };
    scheduledAt?: string;
    duration?: number;
  }
>(sessions: T[] | null | undefined, circleId: string, nowMs = Date.now()): T | null {
  const cleanCircleId = String(circleId || '').trim();
  if (!cleanCircleId || !Array.isArray(sessions)) return null;
  const candidates = sessions
    .filter((session) => isAcceptedGroupCircleSession(session as Pick<TeacherSession, 'type' | 'status'>))
    .filter((session) => String(session.circle?._id || '') === cleanCircleId)
    .map((session) => {
      const startMs = session.scheduledAt ? Date.parse(session.scheduledAt) : NaN;
      if (!Number.isFinite(startMs)) return null;
      const durationMinutes = Number(session.duration) > 0 ? Number(session.duration) : 60;
      return { session, startMs, endMs: startMs + durationMinutes * 60 * 1000 };
    })
    .filter((item): item is { session: T; startMs: number; endMs: number } => Boolean(item));
  if (candidates.length === 0) return null;

  const current = candidates
    .filter((item) => item.startMs <= nowMs && nowMs < item.endMs)
    .sort((a, b) => b.startMs - a.startMs)[0];
  if (current) return current.session;

  const upcoming = candidates
    .filter((item) => item.startMs > nowMs)
    .sort((a, b) => a.startMs - b.startMs)[0];
  if (upcoming) return upcoming.session;

  const past = candidates
    .filter((item) => item.startMs <= nowMs)
    .sort((a, b) => b.startMs - a.startMs)[0];
  return past ? past.session : null;
}

export interface CircleQueueInitialBinding {
  circleId: string;
  sessionId: string;
  activeSession: TeacherSession | null;
}

/**
 * Resolves the initial queue binding. Only an explicit, accepted, matching
 * `sessionId` may bind a session; without it the queue stays unbound so the
 * teacher explicitly chooses from the session picker (Home/More shortcuts
 * must not silently attach to an arbitrary old session).
 */
export function resolveInitialCircleQueueBinding(input: {
  sessions?: TeacherSession[] | null;
  circles?: Array<Pick<TeacherCircle, '_id'>> | null;
  requestedSessionId?: string | null;
  requestedCircleId?: string | null;
}): CircleQueueInitialBinding {
  const accepted = (input?.sessions || []).filter(isAcceptedGroupCircleSession);
  const requestedSessionId = String(input?.requestedSessionId || '').trim();
  const requestedCircleId = String(input?.requestedCircleId || '').trim();
  const requestedSession = requestedSessionId
    ? accepted.find(
        (session) =>
          session._id === requestedSessionId &&
          (!requestedCircleId || session.circle?._id === requestedCircleId)
      ) || null
    : null;

  if (requestedSession) {
    return {
      circleId: requestedSession.circle?._id || '',
      sessionId: requestedSession._id,
      activeSession: requestedSession,
    };
  }

  const circleOptions = (input?.circles || [])
    .map((circle) => String(circle?._id || ''))
    .filter(Boolean);
  const firstCircleWithSession =
    accepted.find((session) => session.circle?._id)?.circle?._id || '';
  const fallbackCircleId =
    requestedCircleId || firstCircleWithSession || circleOptions[0] || '';
  return {
    circleId: fallbackCircleId,
    sessionId: '',
    activeSession: null,
  };
}

/**
 * Produces the handoff snapshot for a queue action. Marking the last student
 * done must be reflected in the snapshot passed to completion/handoff rather
 * than relying on a stale render closure.
 */
export function buildCircleQueueHandoffSnapshot(
  queue: CircleQueueRosterEntry[] | null | undefined,
  completedStudentId?: string | null
): CircleQueueRosterEntry[] {
  const cleanCompletedId = String(completedStudentId || '').trim();
  return (queue || []).map((row) =>
    cleanCompletedId && row.studentId === cleanCompletedId
      ? { ...row, done: true, skipped: false }
      : { ...row }
  );
}

/**
 * The live queue roster comes strictly from the bound session's attendance,
 * never from the circle's full student list. Excused students are not called.
 */
export function buildCircleQueueRoster(
  session: CircleQueueSessionLike | null | undefined,
  fallbackName = 'Student'
): CircleQueueRosterEntry[] {
  if (!session?._id) return [];
  const rows: CircleQueueRosterEntry[] = [];
  const seen = new Set<string>();
  for (const entry of session.attendance || []) {
    const studentId = resolveAttendanceStudentId(entry);
    if (!studentId || seen.has(studentId)) continue;
    if (String(entry.status || 'pending') === 'excused') continue;
    seen.add(studentId);
    const name =
      typeof entry.student === 'object' && entry.student?.name ? entry.student.name : fallbackName;
    rows.push({
      studentId,
      name,
      done: false,
      skipped: false,
      memorization: 5,
      tajweed: 5,
      surah: '',
      note: '',
    });
  }
  return rows;
}

/**
 * Validates a persisted draft against its exact binding. Unbound/legacy
 * payloads, drafts from another session, another circle, or another student
 * are rejected.
 */
export function normalizeCircleQueueBoundDraft(
  payload: unknown,
  expected: { sessionId: string; circleId?: string; studentId: string }
): CircleQueueRosterEntry | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const record = payload as Partial<CircleQueueBoundDraft> & { entry?: unknown };
  const expectedSessionId = String(expected?.sessionId || '').trim();
  const expectedStudentId = String(expected?.studentId || '').trim();
  const expectedCircleId = String(expected?.circleId || '').trim();
  if (!expectedSessionId || !expectedStudentId) return null;
  if (record.version !== 2) return null;
  if (String(record.sessionId || '').trim() !== expectedSessionId) return null;
  if (String(record.studentId || '').trim() !== expectedStudentId) return null;
  if (expectedCircleId && String(record.circleId || '').trim() !== expectedCircleId) return null;
  if (!record.entry || typeof record.entry !== 'object' || Array.isArray(record.entry)) return null;

  const entry = record.entry as Partial<CircleQueueRosterEntry>;
  if (String(entry.studentId || '').trim() !== expectedStudentId) return null;
  const memorization = Number(entry.memorization);
  const tajweed = Number(entry.tajweed);
  if (!Number.isFinite(memorization) || !Number.isFinite(tajweed)) return null;

  return {
    studentId: expectedStudentId,
    name: typeof entry.name === 'string' ? entry.name : '',
    done: Boolean(entry.done),
    skipped: Boolean(entry.skipped),
    memorization: Math.max(1, Math.min(5, Math.round(memorization))),
    tajweed: Math.max(1, Math.min(5, Math.round(tajweed))),
    surah: typeof entry.surah === 'string' ? entry.surah : '',
    note: typeof entry.note === 'string' ? entry.note : '',
  };
}

/**
 * Orchestrates bound draft lookup: roster (from session attendance) ->
 * per-(session, student) key -> validated merge. Drafts stored under any
 * other key or bound to another session are never mixed into the result.
 */
export function resolveCircleQueueDraftEntries(input: {
  session: CircleQueueSessionLike | null | undefined;
  storedByKey: Record<string, unknown> | null | undefined;
  fallbackName?: string;
}): CircleQueueRosterEntry[] {
  const session = input?.session;
  if (!session?._id) return [];
  const fallbackName = input.fallbackName || 'Student';
  const roster = buildCircleQueueRoster(session, fallbackName);
  const sessionId = String(session._id);
  const circleId = String(session.circle?._id || '');
  const stored = input.storedByKey || {};
  if (!circleId) return roster;

  return roster.map((row) => {
    const key = getCircleQueueDraftKey(sessionId, row.studentId);
    const entry =
      key && Object.prototype.hasOwnProperty.call(stored, key)
        ? normalizeCircleQueueBoundDraft(stored[key], { sessionId, circleId, studentId: row.studentId })
        : null;
    if (!entry) return row;
    return {
      studentId: row.studentId,
      name: row.name || entry.name || fallbackName,
      done: entry.done,
      skipped: entry.skipped,
      memorization: entry.memorization,
      tajweed: entry.tajweed,
      surah: entry.surah,
      note: entry.note,
    };
  });
}

export type LiveClockPhase = 'normal' | 'wrapup' | 'overrun';

export interface LiveSessionClock {
  elapsedSec: number;
  remainingSec: number;
  overrunSec: number;
  phase: LiveClockPhase;
  elapsedLabel: string;
  remainingLabel: string;
}

function formatMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes live session elapsed/remaining/overrun clock with a 5-minute wrap-up phase.
 */
export function computeLiveSessionClock(input: {
  scheduledAt?: string | null;
  durationMinutes?: number | null;
  enteredAtMs: number;
  nowMs: number;
}): LiveSessionClock {
  const durationSec = Math.max(15, Number(input.durationMinutes || 60)) * 60;
  const scheduledMs = input.scheduledAt ? Date.parse(input.scheduledAt) : NaN;
  const startMs =
    Number.isFinite(scheduledMs) && scheduledMs <= input.nowMs
      ? scheduledMs
      : input.enteredAtMs;
  const elapsedSec = Math.max(0, Math.floor((input.nowMs - startMs) / 1000));
  const remainingSec = durationSec - elapsedSec;
  const overrunSec = remainingSec < 0 ? Math.abs(remainingSec) : 0;
  const phase: LiveClockPhase =
    remainingSec < 0 ? 'overrun' : remainingSec <= 300 ? 'wrapup' : 'normal';

  return {
    elapsedSec,
    remainingSec,
    overrunSec,
    phase,
    elapsedLabel: formatMmSs(elapsedSec),
    remainingLabel: remainingSec < 0 ? `+${formatMmSs(overrunSec)}` : formatMmSs(remainingSec),
  };
}

export type HifzVeilMode = 'none' | 'heads' | 'alternating' | 'full';

export function nextHifzVeilMode(current: HifzVeilMode | undefined): HifzVeilMode {
  if (current === 'none' || !current) return 'heads';
  if (current === 'heads') return 'alternating';
  if (current === 'alternating') return 'full';
  return 'none';
}

export function parseAyahFromKey(ayahKey?: string | null, fallback = 1): number {
  const raw = String(ayahKey || '').trim();
  const parts = raw.split(':');
  const parsed = Number.parseInt(parts.length >= 2 ? parts[1] : parts[0], 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

export function buildQuickMistakePinPatch(input: {
  surahNumber: number;
  surahName: string;
  ayahNumber: number;
  maxAyahs?: number;
  type: 'memorization' | 'tajweed' | 'tashkeel';
  wordText?: string;
  note?: string;
  studentId?: string;
  studentName?: string;
}): {
  pinnedMistake: {
    surahNumber: number;
    surahName: string;
    ayahNumber: number;
    type: 'memorization' | 'tajweed' | 'tashkeel';
    wordText: string;
    note: string;
    studentId: string;
    studentName: string;
  };
} {
  const clampedSurah = Math.max(1, Math.min(114, Math.floor(input.surahNumber || 1)));
  const maxAyah = Math.max(1, Math.min(286, Math.floor(input.maxAyahs || 286)));
  const clampedAyah = Math.max(1, Math.min(maxAyah, Math.floor(input.ayahNumber || 1)));
  return {
    pinnedMistake: {
      surahNumber: clampedSurah,
      surahName: String(input.surahName || '').trim().slice(0, 80),
      ayahNumber: clampedAyah,
      type: input.type,
      wordText: String(input.wordText || '').trim().slice(0, 100),
      note: String(input.note || '').trim().slice(0, 140),
      studentId: String(input.studentId || '').trim().slice(0, 64),
      studentName: String(input.studentName || '').trim().slice(0, 80),
    },
  };
}

export function buildQariAudioPatch(input: {
  playing: boolean;
  surah: number;
  ayah: number;
  repeat?: number;
  pauseAfterEach?: boolean;
}) {
  return {
    mushaf: {
      qariAudio: {
        reciter: 'Husary_Muallim_128kbps',
        surah: Math.max(1, Math.min(114, Math.floor(input.surah || 1))),
        ayah: Math.max(1, Math.min(286, Math.floor(input.ayah || 1))),
        repeat: Math.max(1, Math.min(5, Math.floor(input.repeat || 2))),
        pauseAfterEach: input.pauseAfterEach !== false,
        playing: Boolean(input.playing),
      },
    },
  };
}

export const WEEKDAY_IDS = [
  'saturday',
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
] as const;

/**
 * Copies one day's validated time slots across all 7 days (or selected target days).
 */
export function copyDaySlotsToWeek(
  sourceSlots: Array<{ startTime: string; endTime: string }>,
  targetDays: readonly string[] = WEEKDAY_IDS
): Record<string, Array<{ startTime: string; endTime: string }>> {
  const clean = (sourceSlots || []).map((s) => ({
    startTime: String(s.startTime || '').trim(),
    endTime: String(s.endTime || '').trim(),
  }));
  const result: Record<string, Array<{ startTime: string; endTime: string }>> = {};
  for (const day of targetDays) {
    result[day] = clean.map((s) => ({ ...s }));
  }
  return result;
}

/**
 * Ramadan-friendly teaching preset: post-Fajr (05:00-07:00) & post-Taraweeh (21:30-23:30)
 * across Sat–Thu, leaving Friday light (21:30-23:30).
 */
export function buildRamadanSchedulePreset(): Record<string, Array<{ startTime: string; endTime: string }>> {
  const out: Record<string, Array<{ startTime: string; endTime: string }>> = {};
  for (const day of WEEKDAY_IDS) {
    out[day] =
      day === 'friday'
        ? [{ startTime: '21:30', endTime: '23:30' }]
        : [
            { startTime: '05:00', endTime: '07:00' },
            { startTime: '21:30', endTime: '23:30' },
          ];
  }
  return out;
}

export interface ProfileCompletenessResult {
  score: number;
  completedCount: number;
  totalCount: number;
  missingTips: Array<{ key: string; ar: string; en: string; weight: number }>;
}

/**
 * Evaluates teacher profile conversion readiness (photo, 3 videos, bio, credentials)
 * to coach teachers on maximizing trial bookings.
 */
export function computeProfileCompleteness(
  teacher: {
    personalInfo?: { fullName?: string; city?: string };
    academicInfo?: { university?: string; qualification?: string };
    quranInfo?: { teachingExperience?: number; numberOfIjazat?: number };
    media?: {
      profilePhoto?: string;
      introductionVideo?: string;
      recitationVideo?: string;
      teachingMethodVideo?: string;
    };
    user?: { bio?: string };
  } | null | undefined,
  fallbackBio = ''
): ProfileCompletenessResult {
  const checks: Array<{ key: string; passed: boolean; weight: number; ar: string; en: string }> = [
    {
      key: 'photo',
      passed: Boolean(teacher?.media?.profilePhoto && teacher.media.profilePhoto !== 'not-provided'),
      weight: 20,
      ar: 'أضف صورة شخصية واضحة لرفع ثقة أولياء الأمور بنسبة كبيرة',
      en: 'Add a clear profile photo to boost parent trust',
    },
    {
      key: 'introVideo',
      passed: Boolean(teacher?.media?.introductionVideo && teacher.media.introductionVideo !== 'not-provided'),
      weight: 25,
      ar: 'ارفع فيديو تعريفي قصير (60 ثانية) لمضاعفة حجوزات التجريبي',
      en: 'Upload a 60-second intro video to double trial bookings',
    },
    {
      key: 'recitationVideo',
      passed: Boolean(teacher?.media?.recitationVideo && teacher.media.recitationVideo !== 'not-provided'),
      weight: 20,
      ar: 'أضف مقطع تلاوة خاشعة لإبراز إتقانك للتجويد والمخارج',
      en: 'Add a recitation sample showcasing your Tajweed mastery',
    },
    {
      key: 'teachingVideo',
      passed: Boolean(teacher?.media?.teachingMethodVideo && teacher.media.teachingMethodVideo !== 'not-provided'),
      weight: 10,
      ar: 'أضف فيديو يشرح أسلوبك في التحفيظ والتعامل مع الطلاب',
      en: 'Add a teaching-method video explaining your lesson style',
    },
    {
      key: 'bio',
      passed: String(teacher?.user?.bio || fallbackBio || '').trim().length >= 50,
      weight: 15,
      ar: 'اكتب نبذة تعريفية ثرية (50 حرفاً فأكثر) عن منهجك وخبراتك',
      en: 'Write a detailed bio (50+ chars) about your teaching approach',
    },
    {
      key: 'credentials',
      passed: Boolean(
        teacher?.academicInfo?.university
        || teacher?.academicInfo?.qualification
        || (teacher?.quranInfo?.numberOfIjazat || 0) > 0
      ),
      weight: 10,
      ar: 'أكمل بيانات المؤهل العلمي أو الإجازات لتمييز ملفك',
      en: 'Add academic credentials or Ijazat count to stand out',
    },
  ];

  let score = 0;
  let completedCount = 0;
  const missingTips: Array<{ key: string; ar: string; en: string; weight: number }> = [];
  for (const item of checks) {
    if (item.passed) {
      score += item.weight;
      completedCount += 1;
    } else {
      missingTips.push({ key: item.key, ar: item.ar, en: item.en, weight: item.weight });
    }
  }
  missingTips.sort((a, b) => b.weight - a.weight);

  return {
    score: Math.min(100, score),
    completedCount,
    totalCount: checks.length,
    missingTips,
  };
}

export interface ReviewCategoryAverages {
  teaching: number;
  patience: number;
  communication: number;
  punctuality: number;
}

export function computeReviewCategoryAverages(
  reviews: Array<{
    categories?: { teaching?: number; patience?: number; communication?: number; punctuality?: number };
  }>
): ReviewCategoryAverages {
  const keys = ['teaching', 'patience', 'communication', 'punctuality'] as const;
  const sums = { teaching: 0, patience: 0, communication: 0, punctuality: 0 };
  const counts = { teaching: 0, patience: 0, communication: 0, punctuality: 0 };

  for (const r of reviews || []) {
    if (!r?.categories) continue;
    for (const k of keys) {
      const v = Number(r.categories[k]);
      if (Number.isFinite(v) && v >= 1 && v <= 5) {
        sums[k] += v;
        counts[k] += 1;
      }
    }
  }

  return {
    teaching: counts.teaching > 0 ? Math.round((sums.teaching / counts.teaching) * 10) / 10 : 0,
    patience: counts.patience > 0 ? Math.round((sums.patience / counts.patience) * 10) / 10 : 0,
    communication: counts.communication > 0 ? Math.round((sums.communication / counts.communication) * 10) / 10 : 0,
    punctuality: counts.punctuality > 0 ? Math.round((sums.punctuality / counts.punctuality) * 10) / 10 : 0,
  };
}

export function computeReviewRatingBreakdown(
  reviews: Array<{ rating?: number }>
): Record<number, number> {
  const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const r of reviews || []) {
    const star = Math.max(1, Math.min(5, Math.round(Number(r?.rating) || 5)));
    counts[star] = (counts[star] || 0) + 1;
  }
  return counts;
}

export interface TeacherReviewSummary {
  averageRating: number;
  totalReviews: number;
  ratingBreakdown: Record<number, number>;
  categoryAverages: ReviewCategoryAverages;
  usedServerBreakdown: boolean;
  usedServerCategoryAverages: boolean;
}

/**
 * Resolves review stats from the server's all-time aggregates whenever they
 * are present. The reviews array is paged (latest 50), so it is only a legacy
 * fallback and must never override server truth for breakdown/categories.
 */
export function resolveTeacherReviewSummary(input: {
  reviews?: Array<{
    rating?: number;
    categories?: { teaching?: number; patience?: number; communication?: number; punctuality?: number };
  }>;
  averageRating?: number;
  totalReviews?: number;
  ratingBreakdown?: Record<string | number, number> | null;
  categoryAverages?: Partial<ReviewCategoryAverages> | null;
}): TeacherReviewSummary {
  const reviews = Array.isArray(input?.reviews) ? input.reviews : [];
  const fallbackBreakdown = computeReviewRatingBreakdown(reviews);
  const fallbackCategories = computeReviewCategoryAverages(reviews);

  let ratingBreakdown = fallbackBreakdown;
  let usedServerBreakdown = false;
  const rawBreakdown = input?.ratingBreakdown;
  if (rawBreakdown && typeof rawBreakdown === 'object' && !Array.isArray(rawBreakdown)) {
    const candidate: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let hasAnyValid = false;
    for (const star of [5, 4, 3, 2, 1]) {
      const raw = (rawBreakdown as Record<string, unknown>)[String(star)];
      if (raw === undefined || raw === null || raw === '') continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) {
        candidate[star] = Math.round(n);
        hasAnyValid = true;
      }
    }
    if (hasAnyValid) {
      ratingBreakdown = candidate;
      usedServerBreakdown = true;
    }
  }
  const breakdownSum = [5, 4, 3, 2, 1].reduce((sum, star) => sum + (ratingBreakdown[star] || 0), 0);

  const rawTotal = Number(input?.totalReviews);
  let totalReviews =
    Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.round(rawTotal) : breakdownSum > 0 ? breakdownSum : reviews.length;
  if (totalReviews === 0 && (breakdownSum > 0 || reviews.length > 0)) {
    totalReviews = breakdownSum > 0 ? breakdownSum : reviews.length;
  }

  const rawAverage = Number(input?.averageRating);
  let averageRating = Number.isFinite(rawAverage) && rawAverage > 0 ? rawAverage : 0;
  if (averageRating <= 0) {
    if (breakdownSum > 0) {
      averageRating =
        [5, 4, 3, 2, 1].reduce((sum, star) => sum + star * (ratingBreakdown[star] || 0), 0) / breakdownSum;
    } else if (reviews.length > 0) {
      averageRating =
        reviews.reduce((sum, r) => {
          const n = Number(r?.rating);
          return sum + (Number.isFinite(n) && n >= 1 && n <= 5 ? n : 5);
        }, 0) / reviews.length;
    }
  }
  averageRating = Math.round(averageRating * 10) / 10;

  const categoryAverages: ReviewCategoryAverages = { ...fallbackCategories };
  let usedServerCategoryAverages = false;
  const rawCategories = input?.categoryAverages;
  if (rawCategories && typeof rawCategories === 'object' && !Array.isArray(rawCategories)) {
    for (const key of ['teaching', 'patience', 'communication', 'punctuality'] as const) {
      const raw = rawCategories[key];
      if (raw === undefined || raw === null) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 5) {
        categoryAverages[key] = Math.round(n * 10) / 10;
        usedServerCategoryAverages = true;
      }
    }
  }

  return {
    averageRating,
    totalReviews,
    ratingBreakdown,
    categoryAverages,
    usedServerBreakdown,
    usedServerCategoryAverages,
  };
}

export function buildWeeklyFamilyDigest(input: {
  studentName: string;
  teacherName: string;
  brief: StudentPedagogyBrief;
  locale: AppLocale;
}): string {
  const ar = input.locale === 'ar';
  const d = input.brief.weeklyDigest;
  const student = input.studentName || (ar ? 'الطالب' : 'Student');
  const teacher = input.teacherName || (ar ? 'المعلم' : 'Teacher');

  if (ar) {
    const lines = [
      `🌿 النشرة الأسبوعية لولي الأمر — ${student}`,
      `من المعلم/ة: ${teacher}`,
      '',
      `• الحصص المكتملة هذا الأسبوع: ${d.sessionsCompleted}`,
      ...(d.surahsCovered.length ? [`• السور المتلوّة: ${d.surahsCovered.join('، ')}`] : []),
      ...(d.avgScoreOutOf5 != null ? [`• متوسط الأداء الأسبوعي: ${d.avgScoreOutOf5} / 5`] : []),
      ...(d.resolvedMistakesCount > 0 ? [`• تنبيهات مصحف أتقنها الطالب: ${d.resolvedMistakesCount} ✅`] : []),
      ...(d.completedTasksCount > 0 ? [`• واجبات أتمّها الطالب: ${d.completedTasksCount}`] : []),
      '',
      `📖 الورد المقترح للأسبوع القادم:`,
      `- جديد: ${input.brief.suggestedWird.newHifz.ar}`,
      `- مراجعة: ${input.brief.suggestedWird.farReview.ar}`,
      '',
      '🤲 بارك الله في همّتكم وحرصكم على كتاب الله.',
    ];
    return lines.join('\n');
  }

  const lines = [
    `🌿 Weekly Family Quran Digest — ${student}`,
    `From: ${teacher}`,
    '',
    `• Sessions completed this week: ${d.sessionsCompleted}`,
    ...(d.surahsCovered.length ? [`• Surahs covered: ${d.surahsCovered.join(', ')}`] : []),
    ...(d.avgScoreOutOf5 != null ? [`• Weekly average score: ${d.avgScoreOutOf5} / 5`] : []),
    ...(d.resolvedMistakesCount > 0 ? [`• Mushaf notes mastered: ${d.resolvedMistakesCount} ✅`] : []),
    ...(d.completedTasksCount > 0 ? [`• Homework completed: ${d.completedTasksCount}`] : []),
    '',
    '📖 Suggested plan for next week:',
    `- New Hifz: ${input.brief.suggestedWird.newHifz.en}`,
    `- Review: ${input.brief.suggestedWird.farReview.en}`,
    '',
    '🤲 May Allah bless your family’s Quran journey.',
  ];
  return lines.join('\n');
}

export async function withSafeTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), Math.max(100, timeoutMs));
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function resolveTrustedWebViewOrigins(siteUrl: string): string[] {
  const origins = new Set<string>([
    'https://wahywanamaa.com',
    'https://www.wahywanamaa.com',
  ]);
  try {
    const parsed = new URL(siteUrl);
    if (parsed.origin && parsed.origin !== 'null') {
      origins.add(parsed.origin);
      if (parsed.hostname && !parsed.hostname.startsWith('www.') && parsed.protocol === 'https:') {
        origins.add(`https://www.${parsed.hostname}`);
      }
    }
  } catch {
    // Keep canonical Wahy Wa Namaa origins
  }
  return Array.from(origins);
}

export function buildMobileWebViewTokenInjectionScript(
  token: string | null | undefined,
  siteUrl: string,
  dispatchEvent = false
): string {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean) return 'true;';
  const trustedOrigins = resolveTrustedWebViewOrigins(siteUrl);
  const escapedToken = JSON.stringify(clean);
  const escapedOrigins = JSON.stringify(trustedOrigins);
  const eventCode = dispatchEvent
    ? `window.dispatchEvent(new CustomEvent('wwn:mobile-token', { detail: { token: ${escapedToken} } }));`
    : '';
  return `try { var __o = window.location && window.location.origin; var __allowed = ${escapedOrigins}; if (__allowed.indexOf(__o) !== -1) { window.sessionStorage.setItem('wwn_mobile_token', ${escapedToken}); ${eventCode} } } catch (e) {} true;`;
}

export interface WorkflowStateContract {
  profileKey?: string;
  activeStepId?: string;
  completedStepIds?: string[];
  stepStartedAtMs?: number;
}

export interface RoomProfileContract {
  profileKey?: string;
  planKey?: string;
  steps?: string[];
  features?: {
    turnQueue?: boolean;
    siblingSwitcher?: boolean;
    handRaise?: boolean;
    listenerBell?: boolean;
    games?: boolean;
    hifzVeil?: boolean;
    trialPlacement?: boolean;
    trainingControls?: boolean;
  };
}

const MOBILE_WORKFLOW_STEP_LABELS: Record<string, { ar: string; en: string }> = {
  opening: { ar: 'الاستفتاح', en: 'Opening' },
  recitation: { ar: 'التسميع', en: 'Recitation' },
  coaching: { ar: 'التصحيح', en: 'Coaching' },
  harvest: { ar: 'الحصاد', en: 'Harvest' },
  major_review: { ar: 'المراجعة الكبرى', en: 'Major Review' },
  new_recitation: { ar: 'الورد الجديد', en: 'New Portion' },
  tajweed_stop: { ar: 'وقفة التجويد', en: 'Tajweed' },
  sibling_turns: { ar: 'تسميع الإخوة', en: 'Siblings' },
  shared_coaching: { ar: 'تصحيح مشترك', en: 'Coaching' },
  family_challenge: { ar: 'تحدي الأسرة', en: 'Challenge' },
  circle_turns: { ar: 'أدوار الحلقة', en: 'Turns' },
  group_coaching: { ar: 'تصحيح جماعي', en: 'Coaching' },
  circle_challenge: { ar: 'مسابقة الحلقة', en: 'Quiz' },
  welcome: { ar: 'ترحيب', en: 'Welcome' },
  reading_check: { ar: 'فحص التلاوة', en: 'Reading' },
  hifz_tajweed_check: { ar: 'الحفظ والتجويد', en: 'Hifz & Tajweed' },
  placement: { ar: 'تحديد المستوى', en: 'Placement' },
  summon_welcome: { ar: 'استقبال', en: 'Welcome' },
  tools_walkthrough: { ar: 'جولة الأدوات', en: 'Tools' },
  practice_handoff: { ar: 'دور المعلم', en: 'Practice' },
  readiness_signoff: { ar: 'الجاهزية', en: 'Readiness' },
};

const DEFAULT_STEPS_BY_PROFILE: Record<string, string[]> = {
  private: ['opening', 'recitation', 'coaching', 'harvest'],
  private_intensive: ['opening', 'major_review', 'new_recitation', 'tajweed_stop', 'harvest'],
  family_mini: ['opening', 'sibling_turns', 'shared_coaching', 'family_challenge', 'harvest'],
  group_focused: ['opening', 'circle_turns', 'group_coaching', 'circle_challenge', 'harvest'],
  trial: ['welcome', 'reading_check', 'hifz_tajweed_check', 'placement'],
  teacher_training: ['summon_welcome', 'tools_walkthrough', 'practice_handoff', 'readiness_signoff'],
};

export function resolveMobileWorkflowStepLabel(
  workflow: WorkflowStateContract | null | undefined,
  roomProfile: RoomProfileContract | null | undefined,
  locale: AppLocale = 'ar'
): string {
  const profileKey = String(
    roomProfile?.profileKey || workflow?.profileKey || 'private'
  ).trim();
  const steps =
    Array.isArray(roomProfile?.steps) && roomProfile.steps.length > 0
      ? roomProfile.steps
      : DEFAULT_STEPS_BY_PROFILE[profileKey] || DEFAULT_STEPS_BY_PROFILE.private;
  const rawStep = String(workflow?.activeStepId || '').trim();
  const idx = steps.indexOf(rawStep);
  const safeIdx = idx >= 0 ? idx : 0;
  const stepId = steps[safeIdx] || 'opening';
  const entry = MOBILE_WORKFLOW_STEP_LABELS[stepId];
  const title = entry ? (locale === 'ar' ? entry.ar : entry.en) : stepId;
  return `${safeIdx + 1}/${steps.length} • ${title}`;
}

/**
 * End the live room using the canonical endpoint first and the legacy PATCH as
 * a fallback. Only a confirmed success may move the teacher out of the room.
 */
export async function endLiveRoomWithFallback(
  primary: () => Promise<unknown>,
  fallback: () => Promise<unknown>
): Promise<boolean> {
  try {
    await primary();
    return true;
  } catch {
    try {
      await fallback();
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Homework submission media changes after a revision request. Cache versions
 * must therefore include the submission timestamp (or file reference), not
 * only the immutable task id, or the OS cache would replay the old recording.
 */
export function submissionAudioCacheKey(task: {
  _id: string;
  submittedAt?: string;
  submissionFile?: string;
}): string {
  // The uploaded file reference changes on every new upload and is the
  // authoritative content version. Fall back to the timestamp only if a
  // future/legacy API response omits the file reference.
  const version = String(task.submissionFile || task.submittedAt || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-24);
  return `sub_${task._id}${version ? `_${version}` : ''}`;
}

export type NotificationPreferenceKey = 'email' | 'push' | 'telegram' | 'sms';
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

export const NOTIFICATION_PREFERENCE_KEYS: readonly NotificationPreferenceKey[] = [
  'email',
  'push',
  'telegram',
  'sms',
];

/** Mirrors the backend User schema defaults (backend/models/User.js). */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  email: true,
  push: true,
  telegram: true,
  sms: false,
};

export type NotificationPreferencesLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NotificationPreferencesState {
  open: boolean;
  status: NotificationPreferencesLoadStatus;
  requestId: number;
  values: NotificationPreferences;
  editedKeys: NotificationPreferenceKey[];
  error: string;
}

export const INITIAL_NOTIFICATION_PREFERENCES_STATE: NotificationPreferencesState = {
  open: false,
  status: 'idle',
  requestId: 0,
  values: DEFAULT_NOTIFICATION_PREFERENCES,
  editedKeys: [],
  error: '',
};

export type NotificationPreferencesAction =
  | { type: 'open'; requestId: number }
  | { type: 'load_start'; requestId: number }
  | { type: 'load_success'; requestId: number; preferences: NotificationPreferences | null | undefined }
  | { type: 'load_error'; requestId: number; message: string }
  | { type: 'edit'; key: NotificationPreferenceKey; value: boolean }
  | { type: 'close' };

/**
 * Validates a notification-preferences GET payload. All four canonical boolean
 * keys (email, push, telegram, sms — the backend schema defaults and GET
 * fallback) are required: a partial or malformed body must never be treated as
 * "ready" or padded with client defaults that could then overwrite real server
 * preferences on PUT.
 */
export function normalizeNotificationPreferences(raw: unknown): NotificationPreferences | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const normalized = {} as NotificationPreferences;
  for (const key of NOTIFICATION_PREFERENCE_KEYS) {
    if (typeof source[key] !== 'boolean') return null;
    normalized[key] = source[key] as boolean;
  }
  return normalized;
}

/**
 * Backend PUT /api/notifications/preferences expects `{ preferences: {...} }`
 * with the canonical keys (email, push, telegram, sms) — never a flat body.
 */
export function buildNotificationPreferencesPutBody(
  preferences: NotificationPreferences
): { preferences: NotificationPreferences } {
  return { preferences: { ...preferences } };
}

/**
 * A PUT result may only close/alert the modal session that started it. Closing
 * or reopening the modal, or starting another save, advances one of these
 * counters so stale success/error responses are ignored.
 */
export function isNotificationPreferencesSaveCurrent(input: {
  saveGeneration: number;
  currentSaveGeneration: number;
  requestId: number;
  currentRequestId: number;
}): boolean {
  return (
    input.saveGeneration === input.currentSaveGeneration
    && input.requestId === input.currentRequestId
  );
}

/**
 * Modal state for notification preferences.
 * - `status` is only `ready` after a matching GET succeeds, so Save can be gated on it.
 * - Responses whose `requestId` no longer matches (closed modal, retry, reopen) are ignored.
 * - Keys edited by the teacher while the GET is in flight are never overwritten by it.
 */
export function notificationPreferencesReducer(
  state: NotificationPreferencesState,
  action: NotificationPreferencesAction
): NotificationPreferencesState {
  switch (action.type) {
    case 'open':
      return {
        open: true,
        status: 'loading',
        requestId: action.requestId,
        values: { ...DEFAULT_NOTIFICATION_PREFERENCES },
        editedKeys: [],
        error: '',
      };
    case 'load_start':
      if (!state.open) return state;
      return { ...state, status: 'loading', requestId: action.requestId, error: '' };
    case 'load_success': {
      if (!state.open || action.requestId !== state.requestId) return state;
      // Callers normalize first; re-validate here so a partial/malformed payload
      // can never flip the reducer to `ready` or fill omitted keys with defaults.
      const server = normalizeNotificationPreferences(action.preferences);
      if (!server) return state;
      const nextValues: NotificationPreferences = { ...state.values };
      for (const key of NOTIFICATION_PREFERENCE_KEYS) {
        if (state.editedKeys.includes(key)) continue;
        nextValues[key] = server[key];
      }
      return { ...state, status: 'ready', values: nextValues, error: '' };
    }
    case 'load_error':
      if (!state.open || action.requestId !== state.requestId) return state;
      return { ...state, status: 'error', error: action.message };
    case 'edit': {
      if (!state.open || state.values[action.key] === action.value) return state;
      return {
        ...state,
        values: { ...state.values, [action.key]: action.value },
        editedKeys: state.editedKeys.includes(action.key)
          ? state.editedKeys
          : [...state.editedKeys, action.key],
      };
    }
    case 'close':
      return {
        ...state,
        open: false,
        status: 'idle',
        error: '',
        requestId: state.requestId + 1,
      };
    default:
      return state;
  }
}

export interface ChatMergeMessage {
  _id: string;
  seq?: number | null;
  clientId?: string | null;
  _optimistic?: boolean;
}

/**
 * Merges chat pages/live updates without duplicates:
 * - incoming messages win over older copies of the same `_id` (edits, reactions, deletion);
 * - a confirmed server message supersedes a pending optimistic copy with the same `clientId`;
 * - messages missing from `incoming` are preserved (older loaded pages, in-flight optimistic rows)
 *   unless `replace` is true, which resets to a fresh page while keeping pending optimistic rows.
 */
export function mergeChatMessages<T extends ChatMergeMessage>(
  existing: readonly T[],
  incoming: readonly T[],
  options: { replace?: boolean } = {}
): T[] {
  const replace = Boolean(options.replace);
  const merged = new Map<string, T>();
  const incomingServerClientIds = new Set<string>();
  for (const message of incoming) {
    if (message?.clientId && !message._optimistic) {
      incomingServerClientIds.add(String(message.clientId));
    }
  }

  for (const message of existing) {
    if (!message?._id) continue;
    if (!message._optimistic && replace) continue;
    if (message._optimistic && message.clientId && incomingServerClientIds.has(String(message.clientId))) continue;
    merged.set(String(message._id), message);
  }

  for (const message of incoming) {
    if (!message?._id) continue;
    merged.set(String(message._id), message);
  }

  const confirmedClientIds = new Set<string>();
  for (const message of merged.values()) {
    if (message.clientId && !message._optimistic) confirmedClientIds.add(String(message.clientId));
  }

  return Array.from(merged.values())
    .filter((message) => !(message._optimistic && message.clientId && confirmedClientIds.has(String(message.clientId))))
    .sort((a, b) => {
      const seqA = Number(a.seq);
      const seqB = Number(b.seq);
      return (Number.isFinite(seqA) ? seqA : 0) - (Number.isFinite(seqB) ? seqB : 0);
    });
}

/**
 * Turns an initial/older-page response into the cursor for the next `beforeSeq`
 * request. Stops on `hasMore: false`, empty pages, or a cursor that would not move
 * backwards (which would otherwise re-request the same window forever).
 */
export function resolveOlderChatPageMeta(input: {
  hasMore?: boolean | null;
  nextBeforeSeq?: number | null;
  messages?: ReadonlyArray<{ seq?: number | null } | null | undefined> | null;
  requestedBeforeSeq?: number | null;
}): { hasMore: boolean; nextBeforeSeq: number | null } {
  const messages = Array.isArray(input.messages) ? input.messages : [];
  if (!input.hasMore || messages.length === 0) {
    return { hasMore: false, nextBeforeSeq: null };
  }

  const seqs = messages
    .map((message) => Number(message?.seq))
    .filter((seq) => Number.isFinite(seq) && seq > 0);
  const oldestInPage = seqs.length > 0 ? Math.min(...seqs) : NaN;
  const serverCursor = Number(input.nextBeforeSeq);
  let cursor: number | null = null;
  if (Number.isFinite(serverCursor) && serverCursor > 0) {
    cursor = serverCursor;
  } else if (Number.isFinite(oldestInPage)) {
    cursor = oldestInPage;
  }
  if (cursor === null) return { hasMore: false, nextBeforeSeq: null };

  const requested = Number(input.requestedBeforeSeq);
  if (Number.isFinite(requested) && requested > 0 && cursor >= requested) {
    return { hasMore: false, nextBeforeSeq: null };
  }
  return { hasMore: true, nextBeforeSeq: cursor };
}

/**
 * While an older page is being fetched or its prepend is waiting for layout,
 * live polling merges are deferred (the next delta poll re-fetches from the
 * unchanged `lastSeqRef`) so appended rows cannot inflate the scroll-anchor
 * height delta.
 */
export function shouldDeferChatMergeForOlderPage(input: {
  mode: 'initial' | 'delta' | 'syncWindow';
  loadingOlder: boolean;
  pendingScrollAnchor: boolean;
}): boolean {
  return input.mode !== 'initial' && (input.loadingOlder || input.pendingScrollAnchor);
}

/**
 * Programmatic scroll-to-bottom must not yank the reader while an older page is
 * loading or its anchor correction is still pending.
 */
export function canAutoScrollChatToLatest(input: {
  loadingOlder: boolean;
  pendingScrollAnchor: boolean;
}): boolean {
  return !input.loadingOlder && !input.pendingScrollAnchor;
}

/**
 * Computes the offset correction after content height changes while an older
 * page anchor is pending. `null` means no pending anchor (e.g. appended rows,
 * which must not move the viewport). An unchanged/shrunk/zero height clears the
 * anchor without scrolling.
 */
export function resolveChatScrollAnchor(input: {
  anchorHeight: number | null;
  nextContentHeight: number;
  currentOffset: number;
}): { offset: number | null; clearAnchor: boolean } {
  if (input.anchorHeight === null) return { offset: null, clearAnchor: false };
  if (input.anchorHeight <= 0 || input.nextContentHeight <= input.anchorHeight) {
    return { offset: null, clearAnchor: true };
  }
  const delta = input.nextContentHeight - input.anchorHeight;
  return {
    offset: Math.max(0, input.currentOffset) + delta,
    clearAnchor: true,
  };
}

export type GroupAttendanceMark = 'attended' | 'absent';

export interface GroupAttendanceRosterRow {
  studentId: string;
  name: string;
  status: string;
  editable: boolean;
}

export function resolveAttendanceStudentId(entry: SessionAttendanceEntry | null | undefined): string {
  const student = entry?.student;
  if (!student) return '';
  if (typeof student === 'string') return student;
  return String(student._id || '');
}

/**
 * Roster view for a group session. `excused` is always locked and can never be
 * overridden from the completion modal; every other student shows the teacher's
 * local pick (if any) or the server state.
 */
export function buildGroupAttendanceRoster(
  attendance: SessionAttendanceEntry[] | null | undefined,
  overrides: Record<string, GroupAttendanceMark> = {},
  fallbackName = 'Student'
): GroupAttendanceRosterRow[] {
  const rows: GroupAttendanceRosterRow[] = [];
  for (const entry of attendance || []) {
    const studentId = resolveAttendanceStudentId(entry);
    if (!studentId) continue;
    const rawStatus = String(entry.status || 'pending');
    const excused = rawStatus === 'excused';
    const name = typeof entry.student === 'object' && entry.student?.name ? entry.student.name : fallbackName;
    rows.push({
      studentId,
      name,
      status: excused ? 'excused' : overrides[studentId] || rawStatus,
      editable: !excused,
    });
  }
  return rows;
}

/**
 * Circle Queue rows that were graded are treated as attended and skipped queue
 * rows as absent, matching the previous auto-sync behavior — but only for
 * non-excused roster members. `excused` students are never seeded.
 */
export function buildInitialGroupAttendanceOverrides(
  attendance: SessionAttendanceEntry[] | null | undefined,
  seeds: { attendedStudentIds?: string[]; skippedStudentIds?: string[] } = {}
): Record<string, GroupAttendanceMark> {
  const lockedExcusedIds = new Set<string>();
  const rosterIds = new Set<string>();
  for (const entry of attendance || []) {
    const studentId = resolveAttendanceStudentId(entry);
    if (!studentId) continue;
    rosterIds.add(studentId);
    if (String(entry.status || 'pending') === 'excused') lockedExcusedIds.add(studentId);
  }
  const allowed = (studentId: string) => Boolean(studentId) && rosterIds.has(studentId) && !lockedExcusedIds.has(studentId);
  const overrides: Record<string, GroupAttendanceMark> = {};
  for (const studentId of seeds.attendedStudentIds || []) {
    if (allowed(studentId)) overrides[studentId] = 'attended';
  }
  for (const studentId of seeds.skippedStudentIds || []) {
    if (allowed(studentId) && !overrides[studentId]) overrides[studentId] = 'absent';
  }
  return overrides;
}

export type GroupAttendanceSubmissionCheck =
  | {
      ok: true;
      records: Array<{ studentId: string; status: GroupAttendanceMark }>;
      attendedCount: number;
    }
  | {
      ok: false;
      code: 'unresolved_attendance' | 'no_attendance';
      unresolvedStudentIds?: string[];
      unresolvedNames?: string[];
    };

/**
 * Mirrors the backend completion gate locally so the modal never sends a
 * completion request that is guaranteed to fail:
 * - every non-excused student needs a final status (not pending/confirmed);
 * - at least one student must be attended;
 * - excused students are never included in attendance records;
 * - only students whose final state differs from the snapshot are written.
 */
export function prepareGroupAttendanceSubmission(
  session: Pick<TeacherSession, 'attendance'> | null | undefined,
  overrides: Record<string, GroupAttendanceMark> = {},
  fallbackName = 'Student'
): GroupAttendanceSubmissionCheck {
  const attendance = session?.attendance || [];
  const rows = buildGroupAttendanceRoster(attendance, overrides, fallbackName);
  const unresolved = rows.filter(
    (row) => row.status !== 'attended' && row.status !== 'absent' && row.status !== 'excused'
  );
  if (unresolved.length > 0) {
    return {
      ok: false,
      code: 'unresolved_attendance',
      unresolvedStudentIds: unresolved.map((row) => row.studentId),
      unresolvedNames: unresolved.map((row) => row.name),
    };
  }

  const attendedCount = rows.filter((row) => row.status === 'attended').length;
  if (attendedCount === 0) {
    return { ok: false, code: 'no_attendance' };
  }

  const rawStatusByStudent = new Map<string, string>();
  for (const entry of attendance) {
    const studentId = resolveAttendanceStudentId(entry);
    if (studentId && !rawStatusByStudent.has(studentId)) {
      rawStatusByStudent.set(studentId, String(entry.status || 'pending'));
    }
  }

  const records: Array<{ studentId: string; status: GroupAttendanceMark }> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.editable || seen.has(row.studentId)) continue;
    const rawStatus = rawStatusByStudent.get(row.studentId);
    if (rawStatus === 'excused') continue;
    if ((row.status === 'attended' || row.status === 'absent') && row.status !== rawStatus) {
      seen.add(row.studentId);
      records.push({ studentId: row.studentId, status: row.status });
    }
  }
  return { ok: true, records, attendedCount };
}

export interface GroupEvaluationScoreRow {
  studentId: string;
  name: string;
  memorization: number;
  tajweed: number;
  note: string;
}

export interface GroupStudentReportPayload {
  student: string;
  memorizationScore: number;
  tajweedScore: number;
  surahRecited: string;
  fromAyah?: number;
  toAyah?: number;
  nextHomework: string;
  notes: string;
}

/**
 * Derives the effective per-student evaluation roster from the live attendance
 * state (raw attendance + teacher overrides):
 * - every effectively attended, non-excused roster student gets a row — queue
 *   scores are joined by resolved student ID, otherwise a default 4/4 row is
 *   created so the student is included in averages and reports;
 * - effectively absent, excused, or still-unresolved students are excluded;
 * - queue entries outside the session roster are ignored.
 * `scoredRows` doubles as the score bank, so toggling a student absent and back
 * to attended preserves the teacher's entered scores/notes.
 */
export function buildEffectiveGroupEvalRows(
  attendance: SessionAttendanceEntry[] | null | undefined,
  overrides: Record<string, GroupAttendanceMark> = {},
  scoredRows: ReadonlyArray<GroupEvaluationScoreRow> = [],
  options: { fallbackName?: string; defaultMemorization?: number; defaultTajweed?: number } = {}
): GroupEvaluationScoreRow[] {
  const fallbackName = options.fallbackName || 'Student';
  const defaultMemorization = options.defaultMemorization ?? 4;
  const defaultTajweed = options.defaultTajweed ?? 4;
  const roster = buildGroupAttendanceRoster(attendance, overrides, fallbackName);
  const scoreByStudent = new Map<string, GroupEvaluationScoreRow>();
  for (const row of scoredRows || []) {
    if (row?.studentId) scoreByStudent.set(String(row.studentId), row);
  }

  const effective: GroupEvaluationScoreRow[] = [];
  const seen = new Set<string>();
  for (const member of roster) {
    if (!member.studentId || member.status !== 'attended' || seen.has(member.studentId)) continue;
    seen.add(member.studentId);
    const existing = scoreByStudent.get(member.studentId);
    const rosterHasName = Boolean(member.name) && member.name !== fallbackName;
    effective.push({
      studentId: member.studentId,
      name: rosterHasName ? member.name : existing?.name || member.name || fallbackName,
      memorization: existing ? existing.memorization : defaultMemorization,
      tajweed: existing ? existing.tajweed : defaultTajweed,
      note: existing?.note || '',
    });
  }
  return effective;
}

/**
 * Builds the `/api/sessions/:id/report` student rows from the effective
 * evaluation roster only (attended, non-excused, in-roster students).
 */
export function buildGroupStudentReportPayloads(
  rows: ReadonlyArray<GroupEvaluationScoreRow>,
  common: {
    surahRecited?: string;
    fromAyah?: number;
    toAyah?: number;
    nextHomework?: string;
    overallNotes?: string;
  } = {}
): GroupStudentReportPayload[] {
  const surahRecited = String(common.surahRecited || '').trim();
  const nextHomework = String(common.nextHomework || '').trim();
  const overallNotes = String(common.overallNotes || '').trim();
  const toTen = (score: number) => Math.min(10, Math.max(0, Number(score) * 2));
  return (rows || []).map((row) => ({
    student: row.studentId,
    memorizationScore: toTen(row.memorization),
    tajweedScore: toTen(row.tajweed),
    surahRecited,
    ...(common.fromAyah !== undefined ? { fromAyah: common.fromAyah } : {}),
    ...(common.toAyah !== undefined ? { toAyah: common.toAyah } : {}),
    nextHomework,
    notes: String(row.note || '').trim() || overallNotes,
  }));
}

export interface GroupAttendanceSyncMarker {
  sessionId: string;
  signature: string;
}

export function buildGroupAttendanceSignature(
  records: ReadonlyArray<{ studentId: string; status: GroupAttendanceMark }>
): string {
  return (records || [])
    .map((record) => ({ studentId: String(record.studentId || ''), status: record.status }))
    .sort((a, b) => a.studentId.localeCompare(b.studentId))
    .map((record) => `${record.studentId}:${record.status}`)
    .join('|');
}

/** Backend PATCH /api/sessions/:id/attendance returns 409 GROUP_ATTENDANCE_LOCKED once completed. */
export function isGroupAttendanceLockedConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { status?: unknown; code?: unknown; data?: { code?: unknown } | null };
  const status = Number(candidate.status);
  const code = String(candidate.code || candidate.data?.code || '');
  return status === 409 && code === 'GROUP_ATTENDANCE_LOCKED';
}

/**
 * Sends the group attendance PATCH at most once per attendance plan for the
 * current modal session:
 * - retries after a lost `/complete` response skip the already-accepted PATCH
 *   (otherwise the completed session returns 409 GROUP_ATTENDANCE_LOCKED);
 * - a 409 GROUP_ATTENDANCE_LOCKED is treated as "session already completed" so
 *   the caller still invokes the idempotent PUT /complete;
 * - changing the attendance plan produces a new signature and re-syncs;
 * - any other error is rethrown so completion is not attempted blindly.
 */
export async function syncGroupAttendanceBeforeComplete(input: {
  sessionId: string;
  records: ReadonlyArray<{ studentId: string; status: GroupAttendanceMark }>;
  synced: GroupAttendanceSyncMarker | null;
  patchAttendance: (records: Array<{ studentId: string; status: GroupAttendanceMark }>) => Promise<unknown>;
}): Promise<{ synced: GroupAttendanceSyncMarker | null; skipped: boolean; lockedConflict: boolean }> {
  const records = (input.records || []).map((record) => ({
    studentId: record.studentId,
    status: record.status,
  }));
  if (records.length === 0) {
    return { synced: input.synced, skipped: true, lockedConflict: false };
  }
  const signature = buildGroupAttendanceSignature(records);
  if (
    input.synced
    && input.synced.sessionId === input.sessionId
    && input.synced.signature === signature
  ) {
    return { synced: input.synced, skipped: true, lockedConflict: false };
  }
  const marker: GroupAttendanceSyncMarker = { sessionId: input.sessionId, signature };
  try {
    await input.patchAttendance(records);
    return { synced: marker, skipped: false, lockedConflict: false };
  } catch (error) {
    if (isGroupAttendanceLockedConflict(error)) {
      return { synced: marker, skipped: false, lockedConflict: true };
    }
    throw error;
  }
}

export type SessionJoinGateState =
  | 'open'
  | 'closed_before'
  | 'closed_after'
  | 'ended'
  | 'unavailable'
  | 'missing_lifecycle';

export interface SessionJoinGate {
  state: SessionJoinGateState;
  canJoin: boolean;
  opensAt: string | null;
  closesAt: string | null;
  label: string;
  hint: string;
}

export interface SessionJoinGateInput {
  status?: string | null;
  lifecycle?: {
    joinOpen?: unknown;
    joinPhase?: unknown;
    opensAt?: unknown;
    closesAt?: unknown;
  } | null;
  scheduledAt?: string | null;
  duration?: number | null;
}

function normalizeJoinInstant(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function formatJoinClockTime(iso: string | null, locale: AppLocale): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  try {
    return date.toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(11, 16);
  }
}

/**
 * Resolves the teacher "enter room" gate strictly from the server-computed
 * `lifecycle.joinOpen` flag. Scheduled time and status are never used to
 * guess that a room is open: legacy/cached sessions without lifecycle data
 * fail closed and ask the teacher to refresh.
 */
export function getSessionJoinGate(
  session: SessionJoinGateInput | null | undefined,
  locale: AppLocale = 'ar',
  options: { nowMs?: number; openLabel?: string } = {}
): SessionJoinGate {
  const ar = locale === 'ar';
  const nowMs = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();
  const missing: SessionJoinGate = {
    state: 'missing_lifecycle',
    canJoin: false,
    opensAt: null,
    closesAt: null,
    label: ar ? 'نافذة الدخول غير متاحة' : 'Join window unavailable',
    hint: ar ? 'حدّث الصفحة لمعرفة موعد فتح القاعة.' : 'Refresh the page to check when the room opens.',
  };
  if (!session || typeof session !== 'object') return missing;

  const lifecycle = session.lifecycle && typeof session.lifecycle === 'object' ? session.lifecycle : null;
  const opensAt = normalizeJoinInstant(lifecycle?.opensAt);
  const closesAt = normalizeJoinInstant(lifecycle?.closesAt);
  if (!lifecycle || typeof lifecycle.joinOpen !== 'boolean') {
    return { ...missing, opensAt, closesAt };
  }

  const opensTime = formatJoinClockTime(opensAt, locale);
  const beforeOpenHint = opensTime
    ? (ar
        ? `لم تُفتح القاعة بعد — يُفتح الدخول الساعة ${opensTime} (قبل الموعد بنصف ساعة).`
        : `The room is not open yet — joining opens at ${opensTime} (30 minutes before the session).`)
    : (ar
        ? 'لم تُفتح القاعة بعد — يُفتح الدخول قبل الموعد بنصف ساعة.'
        : 'The room is not open yet — joining opens 30 minutes before the session.');

  // Server truth wins over any local clock/status heuristic.
  if (lifecycle.joinOpen === true) {
    return {
      state: 'open',
      canJoin: true,
      opensAt,
      closesAt,
      label: options.openLabel || (ar ? 'دخول القاعة' : 'Join Room'),
      hint: ar ? 'القاعة مفتوحة الآن — يمكنك الدخول.' : 'The room is open now — you can join.',
    };
  }

  const status = String(session.status || '').trim().toLowerCase();
  if (status !== 'accepted') {
    if (status === 'completed') {
      return {
        state: 'ended',
        canJoin: false,
        opensAt,
        closesAt,
        label: ar ? 'انتهت الحصة' : 'Session ended',
        hint: opensTime
          ? (ar
              ? `انتهت الحصة — كانت القاعة تُفتح الساعة ${opensTime}.`
              : `This session has ended — the room opened at ${opensTime}.`)
          : (ar ? 'انتهت الحصة ولم يعد الدخول إلى القاعة متاحاً.' : 'This session has ended and the room is no longer available.'),
      };
    }
    if (status === 'pending') {
      return {
        state: 'unavailable',
        canJoin: false,
        opensAt,
        closesAt,
        label: ar ? 'بانتظار قبول الحصة' : 'Awaiting acceptance',
        hint: ar ? 'يُفتح الدخول إلى القاعة بعد قبول الحصة.' : 'The room opens after the session is accepted.',
      };
    }
    if (status === 'reschedule_proposed') {
      return {
        state: 'unavailable',
        canJoin: false,
        opensAt,
        closesAt,
        label: ar ? 'بانتظار تأكيد الموعد الجديد' : 'Awaiting new time confirmation',
        hint: ar ? 'يُفتح الدخول بعد تأكيد الموعد الجديد.' : 'The room opens after the new time is confirmed.',
      };
    }
    return {
      state: 'ended',
      canJoin: false,
      opensAt,
      closesAt,
      label: ar ? 'الحصة غير متاحة للدخول' : 'Session not open for joining',
      hint: ar ? 'لا يمكن الدخول إلى قاعة هذه الحصة.' : 'This session cannot be joined.',
    };
  }

  // Accepted session with joinOpen=false: the join window is closed.
  const phase = typeof lifecycle.joinPhase === 'string' ? lifecycle.joinPhase : '';
  const opensAtMs = opensAt ? Date.parse(opensAt) : NaN;
  const closesAtMs = closesAt ? Date.parse(closesAt) : NaN;
  const isBeforeOpen =
    phase === 'early'
    || (phase !== 'expired' && Number.isFinite(opensAtMs) && nowMs < opensAtMs);
  if (isBeforeOpen) {
    return {
      state: 'closed_before',
      canJoin: false,
      opensAt,
      closesAt,
      label: opensTime
        ? (ar ? `يفتح الدخول ${opensTime}` : `Opens at ${opensTime}`)
        : (ar ? 'لم تُفتح القاعة بعد' : 'Room not open yet'),
      hint: beforeOpenHint,
    };
  }

  const isAfterClose = phase === 'expired' || (Number.isFinite(closesAtMs) && nowMs > closesAtMs);
  return {
    state: 'closed_after',
    canJoin: false,
    opensAt,
    closesAt,
    label: ar ? 'انتهت نافذة الدخول' : 'Join window closed',
    hint: isAfterClose
      ? (opensTime
          ? (ar
              ? `انتهت نافذة الدخول — فُتحت القاعة الساعة ${opensTime}.`
              : `The join window has ended — the room opened at ${opensTime}.`)
          : (ar ? 'انتهت نافذة الدخول لهذه الحصة.' : 'The join window for this session has ended.'))
      : (ar
          ? 'نافذة الدخول مغلقة حالياً — لا يمكن دخول القاعة الآن.'
          : 'The join window is currently closed — the room cannot be joined right now.'),
  };
}

export interface SessionJoinErrorFeedback {
  code: string;
  isOutsideJoinWindow: boolean;
  opensAt: string | null;
  closesAt: string | null;
  message: string;
}

/**
 * Maps room-entry failures to a clear bilingual message. The backend emits
 * `MEETING_OUTSIDE_JOIN_WINDOW` (403) from both `/api/live/sessions` and
 * `/api/meetings/session/:id`, with `opensAt`/`closesAt` either on the error
 * (raw response) or under `ApiError.data`. Any other failure keeps its own
 * message and never gets mislabeled as a closed join window.
 */
export function resolveSessionJoinError(
  err: unknown,
  locale: AppLocale = 'ar',
  nowMs: number = Date.now()
): SessionJoinErrorFeedback {
  const ar = locale === 'ar';
  const record = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const nested =
    record?.data && typeof record.data === 'object' && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;
  const code =
    (typeof record?.code === 'string' && record.code.trim())
    || (typeof nested?.code === 'string' && nested.code.trim())
    || '';
  const opensAt = normalizeJoinInstant(record?.opensAt ?? nested?.opensAt);
  const closesAt = normalizeJoinInstant(record?.closesAt ?? nested?.closesAt);
  const rawMessage = typeof record?.message === 'string' ? record.message.trim() : '';

  if (code === 'MEETING_OUTSIDE_JOIN_WINDOW') {
    const opensTime = formatJoinClockTime(opensAt, locale);
    const opensAtMs = opensAt ? Date.parse(opensAt) : NaN;
    const closesAtMs = closesAt ? Date.parse(closesAt) : NaN;
    let message: string;
    if (Number.isFinite(closesAtMs) && nowMs > closesAtMs) {
      message = ar
        ? 'انتهت نافذة الدخول لهذه الحصة — لم يعد الدخول إلى القاعة متاحاً.'
        : 'The join window for this session has closed — the room is no longer available.';
    } else if (Number.isFinite(opensAtMs) && nowMs < opensAtMs) {
      message = opensTime
        ? (ar
            ? `لم تُفتح القاعة بعد — يُفتح الدخول الساعة ${opensTime} (قبل الموعد بنصف ساعة).`
            : `The room is not open yet — joining opens at ${opensTime} (30 minutes before the session).`)
        : (ar
            ? 'لم تُفتح القاعة بعد — يُفتح الدخول قبل الموعد بنصف ساعة.'
            : 'The room is not open yet — joining opens 30 minutes before the session.');
    } else {
      message = opensTime
        ? (ar
            ? `الدخول متاح فقط خلال نافذة الحصة — تُفتح القاعة الساعة ${opensTime}.`
            : `Joining is only available during the session window — the room opens at ${opensTime}.`)
        : (ar
            ? 'الدخول متاح فقط خلال نافذة الحصة — من نصف ساعة قبل الموعد وحتى ساعة بعد انتهائها.'
            : 'Joining is only available during the session window — from 30 minutes before it starts until one hour after it ends.');
    }
    return { code, isOutsideJoinWindow: true, opensAt, closesAt, message };
  }

  const fallback = ar
    ? 'تعذر فتح القاعة — تحقق من اتصالك وحاول مجدداً.'
    : 'Could not open the room — check your connection and try again.';
  return {
    code,
    isOutsideJoinWindow: false,
    opensAt,
    closesAt,
    message: rawMessage || fallback,
  };
}
