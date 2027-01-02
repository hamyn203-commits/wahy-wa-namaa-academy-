import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, ArrowRight, CalendarClock, CheckCircle, Clock, Copy, Download,
  ExternalLink, Loader2, MessageCircle, Phone, RefreshCw, Search, Sparkles, UserCheck, Users, XCircle,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AdminDashboardShell from '../AdminDashboard/AdminDashboardShell';
import AdminQuickDossierHost from '../AdminDashboard/AdminQuickDossierHost';
import ClosingRoiPanel from './ClosingRoiPanel';
import EmptyState from '../../components/shared/EmptyState';
import Modal from '../../components/shared/Modal';
import SEOHead from '../../components/SEOHead';
import Skeleton from '../../components/shared/Skeleton';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import api from '../../lib/api';

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.replaceAll(`{${key}}`, String(value ?? '')),
    String(template || '')
  );
}

const STATUS_STYLES = {
  pending: 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]',
  scheduled: 'bg-[var(--wn-status-info-bg)] text-[var(--wn-status-info-text)]',
  completed: 'bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]',
  no_show: 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]',
  cancelled: 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]',
};

function teacherName(teacher, fallback) {
  return teacher?.personalInfo?.fullName || teacher?.user?.name || fallback;
}

function formatDate(value, intlLocale, dash, withTime = false) {
  if (!value) return dash;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return dash;
  return withTime ? date.toLocaleString(intlLocale) : date.toLocaleDateString(intlLocale);
}

function toDatetimeLocalValue(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function normalizeWhatsAppDigits(raw = '') {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
  return digits;
}

const RELATION_LABELS = {
  ar: {
    self_male: 'لنفسي (رجل)',
    self_female: 'لنفسي (سيدة)',
    child: 'لطفلي',
    parent_gift: 'هدية بر الوالدين',
  },
  en: {
    self_male: 'Adult (man)',
    self_female: 'Adult (woman)',
    child: 'Child',
    parent_gift: 'Parents gift',
  },
};

const GOAL_LABELS = {
  ar: {
    assessment: 'تحديد المستوى',
    memorization: 'الحفظ والمراجعة',
    tajweed: 'التلاوة والتجويد',
    foundation: 'تأسيس القراءة',
    ijaza: 'الإجازة بالسند',
    tajweed_ijazah: 'التجويد والإجازة',
  },
  en: {
    assessment: 'Level assessment',
    memorization: 'Memorization',
    tajweed: 'Tajweed',
    foundation: 'Reading foundations',
    ijaza: 'Ijazah (Sanad)',
    tajweed_ijazah: 'Tajweed & Ijazah',
  },
};

const PLAN_LABELS = {
  ar: {
    focused: 'جماعية مركّزة',
    mini: 'الإخوة والثنائية',
    private: 'فردية (30د)',
    private_intensive: 'فردية مكثّفة / إجازة (60د)',
  },
  en: {
    focused: 'Focused group',
    mini: 'Siblings & dual',
    private: 'Private (30m)',
    private_intensive: 'Intensive / Ijazah (60m)',
  },
};

function teacherIsIjazahCertifiedClient(teacher) {
  if (!teacher || typeof teacher !== 'object') return false;
  if (teacher.documents?.ijazatAvailable === true) return true;
  if (teacher.quranInfo?.ijazatAvailable === true) return true;
  const specs = teacher.quranInfo?.specializations;
  return Array.isArray(specs) && specs.includes('ijaza');
}

function formatRelativeElapsed(isoValue, isRTL) {
  if (!isoValue) return '';
  const diffMs = Date.now() - new Date(isoValue).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return '';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return isRTL ? 'الآن' : 'just now';
  if (mins < 60) return isRTL ? `منذ ${mins} دقيقة` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return isRTL ? `منذ ${hrs} ساعة` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return isRTL ? `منذ ${days} يوم` : `${days}d ago`;
}

const CLOSING_STAGE_OPTIONS = [
  { id: '', ar: 'حالة الإغلاق…', en: 'Stage…' },
  { id: 'contacted', ar: 'تم التواصل الأول', en: 'Contacted' },
  { id: 'hesitant', ar: 'متردد / لديه اعتراض', en: 'Hesitant / Objection' },
  { id: 'negotiating', ar: 'في مرحلة التفاوض', en: 'Negotiating' },
  { id: 'promised_to_pay', ar: 'وعد بالاشتراك قريبًا', en: 'Promised to pay' },
  { id: 'lost', ar: 'صرف النظر حاليًا', en: 'Lost / Not now' },
];

const HESITATION_REASON_OPTIONS = [
  { id: '', ar: 'سبب التردد (اختياري)…', en: 'Hesitation reason…' },
  { id: 'price', ar: 'السعر / الميزانية', en: 'Price / Budget' },
  { id: 'schedule', ar: 'المواعيد / التوقيت', en: 'Schedule / Timezone' },
  { id: 'parent_approval', ar: 'انتظار موافقة ولي الأمر', en: 'Parent approval' },
  { id: 'change_teacher', ar: 'يرغب في تغيير المعلم', en: 'Wants different tutor' },
  { id: 'busy_now', ar: 'مشغول / مؤجّل حاليًا', en: 'Busy right now' },
  { id: 'no_response', ar: 'لا يرد على الرسائل', en: 'No response' },
  { id: 'other', ar: 'سبب آخر', en: 'Other' },
];

function buildObjectionPlaybookMessage(reason, { contactName, student, assignedName, trackingUrl, isRTL }) {
  const linkLineAr = trackingUrl ? `\nرابط التقرير والباقات المباشر: ${trackingUrl}` : '';
  const linkLineEn = trackingUrl ? `\nDirect report & plans link: ${trackingUrl}` : '';
  const greetAr = contactName ? `أهلاً بك يا ${contactName}` : 'أهلاً بكم';
  const greetEn = contactName ? `Hello ${contactName}` : 'Hello';

  if (reason === 'price') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nنقدّر تماماً حرصكم على أفضل قيمة مقابل الاشتراك ${student ? `لـ ${student}` : ''}. يتوفر لدينا في أكاديمية وَحْيٌ وَنَمَاء باقات اقتصادية مرنة تبدأ من 4 حصص شهرياً أو حلقة الإخوة والجماعية المركّزة بأقل تكلفة للحصة مع نفس جودة المعلمين المجازين.${linkLineAr}\nهل تفضّل نرشّح لك الباقة الأنسب لميزانيتك الآن؟`
      : `Assalamu Alaikum ${greetEn} 🌿\nWe completely understand wanting the best value${student ? ` for ${student}` : ''}. We offer flexible monthly packs starting from 4 sessions or small focused circles at a much lower per-session rate with certified tutors.${linkLineEn}\nShall we tailor the best-value plan for your budget?`;
  }
  if (reason === 'schedule') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nبخصوص مواعيد الحصص ${student ? `لـ ${student}` : ''} — جدولنا مرن جداً ونقدر ننسّق لكم مواعيد صباحية أو مسائية بتوقيت بلدكم مباشرة${assignedName ? ` مع ${assignedName}` : ''} أو مع معلم مجاز بديل متاح في الوقت الذي يناسبكم تماماً.${linkLineAr}\nما الأيام والأوقات الأنسب لكم هذا الأسبوع؟`
      : `Assalamu Alaikum ${greetEn} 🌿\nRegarding class timing${student ? ` for ${student}` : ''} — our schedule is super flexible across timezones${assignedName ? ` with ${assignedName}` : ''} or another certified tutor matching your exact preferred hours.${linkLineEn}\nWhich days and times work best for you?`;
  }
  if (reason === 'parent_approval') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nأرسلنا لكم ملخص تقييم المستوى وخطة الحفظ والتجويد ${student ? `لـ ${student}` : ''}${assignedName ? ` بإشراف ${assignedName}` : ''} لتسهيل مراجعتها مع الأسرة الكريمة، مع تقارير متابعة أسبوعية لولي الأمر وحساب مجاني لمتابعة التقدم.${linkLineAr}\nيسعدنا الإجابة عن أي استفسار لديكم.`
      : `Assalamu Alaikum ${greetEn} 🌿\nHere is the evaluation summary and structured Quran plan${student ? ` for ${student}` : ''} to review with the family, including weekly parent progress reports.${linkLineEn}\nHappy to answer any question!`;
  }
  if (reason === 'change_teacher') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nراحتكم وتوافقكم مع المعلّم هو أولويتنا الأولى في أكاديمية وَحْيٌ وَنَمَاء. يسعدنا ترتيب حصة تقييم مجانية إضافية مع معلّم/معلّمة أخرى مجازة تناسب أسلوبكم تماماً بدون أي التزام.${linkLineAr}\nهل تفضّلون أسلوباً معيناً أو توقيتاً محدداً لنرشّح لكم الأفضل؟`
      : `Assalamu Alaikum ${greetEn} 🌿\nFinding the right tutor match is our top priority. We'd be happy to arrange a complimentary evaluation with another certified scholar who better fits your style.${linkLineEn}\nLet us know your preferred style or schedule!`;
  }
  if (reason === 'busy_now') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nنقدّر انشغالكم حالياً، ويمكننا حجز مقعدكم مع نفس المعلّم لباقة مرنة (حصة أو حصتين أسبوعياً لمدة 30 دقيقة فقط) حتى لا ينقطع الورد القرآني.${linkLineAr}\nمتى يناسبكم نبدأ أول حصة؟`
      : `Assalamu Alaikum ${greetEn} 🌿\nWe understand things are busy! You can start lightly with just 1–2 short 30-min sessions per week to keep Quran momentum going.${linkLineEn}\nWhen would you like to start?`;
  }
  if (reason === 'no_response') {
    return isRTL
      ? `السلام عليكم ورحمة الله، ${greetAr} 🌿\nنطمئن عليكم من أكاديمية وَحْيٌ وَنَمَاء — تقرير الحصة التجريبية ${student ? `لـ ${student}` : ''} جاهز وما زال مقعدكم محجوزاً مع المعلّم. لو تحبون نكمل أو نعدّل أي تفصيلة ردّوا علينا برسالة قصيرة فقط.${linkLineAr}`
      : `Assalamu Alaikum ${greetEn} 🌿\nChecking in from Wahy Wa Namaa Academy — ${student ? `${student}'s` : 'your'} trial report is ready and your tutor slot is still open. Reply briefly if you'd like us to adjust anything!${linkLineEn}`;
  }
  return '';
}

function buildTrialWhatsAppUrl(trial, session, isRTL, intlLocale, teacherFallback, overrideReason = '') {
  const digits = normalizeWhatsAppDigits(trial.whatsappPhone || trial.phone);
  if (!digits) return '';
  const student = trial.studentName || '';
  const contactName = trial.guardianName || student;
  const assignedName = trial.assignedTeacher ? teacherName(trial.assignedTeacher, teacherFallback) : '';
  const isGift = trial.beneficiaryRelation === 'parent_gift';
  const isFemale = trial.gender === 'female';
  const isIncomplete = trial.bookingStage === 'contact_captured' && trial.status === 'pending';
  const extraCount = Array.isArray(trial.additionalLearners) ? trial.additionalLearners.length : 0;
  const totalFamily = 1 + extraCount;
  const giftLabel = trial.giftRecipientRelation === 'mother' ? 'لوالدتكم الكريمة' : 'لوالدكم الكريم';
  const targetAr = extraCount > 0
    ? `لأسرتكم الكريمة (${totalFamily} متعلّمين)`
    : isGift
      ? `الهدية ${giftLabel} (${student})`
      : isFemale
        ? `للطالبة (${student})`
        : `للطالب (${student})`;
  const goalLabel = (isRTL ? GOAL_LABELS.ar : GOAL_LABELS.en)[trial.learningGoal]
    || (isRTL ? 'القرآن الكريم' : 'Quran learning');

  const activeReason = String(overrideReason || trial.hesitationReason || '').trim();
  const playbookText = activeReason && (trial.status === 'completed' || isIncomplete)
    ? buildObjectionPlaybookMessage(activeReason, {
        contactName,
        student,
        assignedName,
        trackingUrl: trial.trackingUrl || '',
        isRTL,
      })
    : '';

  let text;
  if (playbookText) {
    text = playbookText;
  } else if (isIncomplete) {
    text = isRTL
      ? `السلام عليكم ورحمة الله ${contactName ? `أهلاً بك يا ${contactName}` : 'أهلاً بكم'}، لاحظنا أنك بدأت طلب حصة تجريبية مجانية في مسار (${goalLabel}) ${targetAr} في أكاديمية وَحْيٌ وَنَمَاء وتوقفت قبل اختيار الموعد. يسعدنا تنسيق الموعد الأنسب لك اليوم أو غداً — ما الوقت المناسب لك؟`
      : `Assalamu Alaikum ${contactName || ''}! We noticed you started requesting a free trial for (${goalLabel}) at Wahy Wa Namaa Academy and paused before picking a time. Would you like us to arrange a convenient slot today or tomorrow?`;
  } else if (trial.status === 'scheduled' && session?.scheduledAt) {
    const when = formatDate(session.scheduledAt, intlLocale, '', true);
    text = isRTL
      ? `السلام عليكم ورحمة الله، أهلاً بكم من أكاديمية وَحْيٌ وَنَمَاء. تم تأكيد موعد الحصة التجريبية المجانية ${targetAr} يوم ${when}${assignedName ? ` مع ${assignedName}` : ''}. نسعد بحضوركم قبل الموعد بـ 5 دقائق.`
      : `Assalamu Alaikum from Wahy Wa Namaa Academy! The free trial class for ${student} is confirmed for ${when}${assignedName ? ` with ${assignedName}` : ''}.`;
  } else if (trial.status === 'completed') {
    const smartSummary = isRTL ? trial.closingWhatsAppMessage : trial.closingWhatsAppMessageEn;
    text = smartSummary || (isRTL
      ? `السلام عليكم ورحمة الله، سعدنا بحضور الحصة التجريبية ${targetAr} في أكاديمية وَحْيٌ وَنَمَاء. يسعدنا مساعدتكم في اختيار الباقة والحلقة الأنسب للبدء فوراً.`
      : `Assalamu Alaikum! Thank you for attending ${student}'s trial class at Wahy Wa Namaa Academy. Let us help you choose the best subscription package to get started.`);
  } else {
    text = isRTL
      ? `السلام عليكم ورحمة الله، أهلاً بكم من أكاديمية وَحْيٌ وَنَمَاء. نتواصل معكم لتنسيق وتأكيد الموعد الأنسب للحصة التجريبية المجانية ${targetAr}.`
      : `Assalamu Alaikum from Wahy Wa Namaa Academy! Reaching out to coordinate the best time for ${student}'s free trial class.`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function AssignPanel({ trial, teachers, onDone, onCancel }) {
  const toast = useToast();
  const { locale, isRTL, t } = useI18n();
  const intlLocale = resolveIntlLocale(locale);
  const pt = t.payments.trials;
  const ap = pt.assignPanel;
  const teacherSelectId = useId();
  const scheduledInputId = useId();
  const notesInputId = useId();
  const [teacherId, setTeacherId] = useState(trial.assignedTeacher?._id || '');
  const [scheduledAt, setScheduledAt] = useState(() => toDatetimeLocalValue(trial.requestedSlotIso || ''));
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsData, setSlotsData] = useState({ configured: false, slots: [], teacherTimezone: '' });
  const slotsReqRef = useRef(0);

  // Filter safeguarding-compatible teachers (18+ strict separation, 10-17 girls default female unless guardian consented, Ijazah certified for ijaza goal).
  const compatibleTeachers = useMemo(() => {
    const age = Number(trial.age || 0);
    const isFemale = trial.gender === 'female';
    const isMale = trial.gender === 'male';
    const requiresIjazah = trial.learningGoal === 'ijaza';
    const list = teachers.filter((tc) => {
      const tGender = tc.personalInfo?.gender;
      if (isFemale && age >= 18 && tGender && tGender !== 'female') return false;
      if (isMale && age >= 18 && tGender && tGender !== 'male') return false;
      if (isFemale && age >= 10 && age < 18 && !trial.guardianMaleTeacherConsent && tGender && tGender !== 'female') return false;
      if (requiresIjazah && !teacherIsIjazahCertifiedClient(tc)) return false;
      return true;
    });
    const wanted = trial.preferredTeacherGender;
    const prefId = String(trial.teacherPreference || '');
    return [...list].sort((a, b) => {
      if (prefId) {
        const aPref = String(a._id) === prefId ? 0 : 1;
        const bPref = String(b._id) === prefId ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      if (!wanted || wanted === 'any') return 0;
      const aMatch = a.personalInfo?.gender === wanted ? 0 : 1;
      const bMatch = b.personalInfo?.gender === wanted ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [teachers, trial.age, trial.gender, trial.preferredTeacherGender, trial.guardianMaleTeacherConsent, trial.learningGoal, trial.teacherPreference]);

  useEffect(() => {
    if (!teacherId && trial.teacherPreference) {
      const match = compatibleTeachers.find((tc) => String(tc._id) === String(trial.teacherPreference));
      if (match) setTeacherId(match._id);
    }
  }, [compatibleTeachers, teacherId, trial.teacherPreference]);

  useEffect(() => {
    if (!teacherId) {
      setSlotsData({ configured: false, slots: [], teacherTimezone: '' });
      setSlotsLoading(false);
      return;
    }
    const reqId = ++slotsReqRef.current;
    setSlotsLoading(true);
    api.get(`/api/sessions/available-slots/${encodeURIComponent(teacherId)}?days=10&duration=30`)
      .then((res) => {
        if (reqId !== slotsReqRef.current) return;
        setSlotsData({
          configured: Boolean(res?.configured),
          slots: Array.isArray(res?.slots) ? res.slots.slice(0, 12) : [],
          teacherTimezone: res?.teacherTimezone || '',
        });
      })
      .catch(() => {
        if (reqId !== slotsReqRef.current) return;
        setSlotsData({ configured: false, slots: [], teacherTimezone: '' });
      })
      .finally(() => {
        if (reqId === slotsReqRef.current) setSlotsLoading(false);
      });
  }, [teacherId]);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!teacherId || !scheduledAt) {
      toast.error(pt.toasts.selectTeacherAndTime);
      return;
    }
    setSaving(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo';
      const result = await api.put('/api/trials/' + trial._id + '/assign', {
        teacherId,
        scheduledAt,
        timezone,
        notes: notes.trim() || undefined,
      }, { auth: true });
      toast.success(result.studentLinked ? pt.toasts.scheduledLinked : pt.toasts.scheduledUnlinked);
      onDone();
    } catch (error) {
      toast.error(error.message || pt.toasts.scheduleFailed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-4 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="text-sm font-semibold space-y-1">
          <label htmlFor={teacherSelectId} className="block text-[var(--wn-heading)]">{ap.teacher}</label>
          <select
            id={teacherSelectId}
            value={teacherId}
            onChange={(event) => setTeacherId(event.target.value)}
            className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
            required
          >
            <option value="">{ap.selectTeacher}</option>
            {compatibleTeachers.map((teacher) => (
              <option key={teacher._id} value={teacher._id}>
                {teacherName(teacher, pt.card.teacherFallback)}
                {teacher.personalInfo?.gender ? (teacher.personalInfo.gender === 'female' ? ap.femaleSuffix : ap.maleSuffix) : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="text-sm font-semibold space-y-1">
          <label htmlFor={scheduledInputId} className="block text-[var(--wn-heading)]">{ap.scheduledAt}</label>
          <input
            id={scheduledInputId}
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
            className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
            required
          />
        </div>
      </div>

      {/* Smart 30-Minute Teacher Available Slots Picker */}
      {teacherId ? (
        <div className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
              <Sparkles size={13} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>
                {isRTL
                  ? 'أقرب مواعيد متاحة فعلياً لدى المعلم (30 دقيقة — اضغط للاختيار الفوري):'
                  : 'Nearest open 30-min teacher slots (click to autofill):'}
              </span>
            </span>
            {slotsLoading ? <Loader2 size={14} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" /> : null}
          </div>
          {slotsLoading ? null : slotsData.slots.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {slotsData.slots.map((slot) => {
                const localVal = toDatetimeLocalValue(slot.startsAt);
                const selected = localVal && scheduledAt === localVal;
                const label = new Date(slot.startsAt).toLocaleString(intlLocale, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <button
                    key={slot.startsAt}
                    type="button"
                    onClick={() => setScheduledAt(localVal)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition ${
                      selected
                        ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                        : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)] hover:border-[var(--wn-emerald)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {slotsData.configured
                ? (isRTL ? 'لا توجد نوافذ فراغ مسجلة خلال الـ 10 أيام القادمة — اختر معلمًا آخر أو نسّق الموعد.' : 'No open slots found in the next 10 days for this teacher.')
                : (isRTL ? 'جدول هذا المعلم مرن (غير مقيد بساعات محددة) — يمكنك اختيار أي موعد مستقبلي مناسب.' : 'This teacher has flexible availability — pick any suitable future time.')}
            </p>
          )}
        </div>
      ) : null}

      <div className="text-sm font-semibold space-y-1">
        <label htmlFor={notesInputId} className="block text-[var(--wn-heading)]">{ap.notes}</label>
        <textarea
          id={notesInputId}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={2}
          maxLength={500}
          className="w-full border border-[var(--wn-border)] rounded-lg px-3 py-2 bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
        />
      </div>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} disabled={saving} className="wn-btn wn-btn--secondary min-h-[44px]">
          {ap.cancel}
        </button>
        <button type="submit" disabled={saving} className="wn-btn wn-btn--primary min-h-[44px]">
          {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CalendarClock size={16} aria-hidden="true" />}
          {saving ? ap.saving : ap.submit}
        </button>
      </div>
    </form>
  );
}

export default function AdminTrials() {
  const { user, ready, logout } = useRequireAuth(['admin']);
  const navigate = useNavigate();
  const toast = useToast();
  const { locale, isRTL, t } = useI18n();
  const pt = t.payments.trials;
  const dash = t.adminPortal.common.dash;
  const intlLocale = resolveIntlLocale(locale);
  const cancelReasonId = useId();
  const dossierRef = useRef(null);
  const showLoadError = toast.error;
  const [filter, setFilter] = useState('all');
  const [stageFilter, setStageFilter] = useState('all');
  const [trackFilter, setTrackFilter] = useState('all');
  const [genderFilter, setGenderFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [summary, setSummary] = useState(null);
  const [trials, setTrials] = useState([]);

  /* OPS-11 — convert a trial request into a real student account + subscription. */
  const [convertModal, setConvertModal] = useState(null);
  const [converting, setConverting] = useState(false);
  const [convertResult, setConvertResult] = useState(null);
  const [convertPlan, setConvertPlan] = useState('focused');
  const [convertPack, setConvertPack] = useState(8);
  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeId, setActiveId] = useState('');
  const [working, setWorking] = useState('');
  const [adminNegDrafts, setAdminNegDrafts] = useState({});
  const [crmDrafts, setCrmDrafts] = useState({});
  const [savingCrmId, setSavingCrmId] = useState('');
  const [showRoiPanel, setShowRoiPanel] = useState(true);
  const [roiRefreshNonce, setRoiRefreshNonce] = useState(0);
  const [cancelModal, setCancelModal] = useState(null);
  const [noShowModal, setNoShowModal] = useState(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '50',
      });
      if (filter !== 'all') params.set('status', filter);
      if (stageFilter !== 'all') params.set('stage', stageFilter);
      if (trackFilter !== 'all') params.set('track', trackFilter);
      if (genderFilter !== 'all') params.set('gender', genderFilter);
      if (searchQuery) params.set('q', searchQuery);

      const [trialResult, teacherResult] = await Promise.all([
        api.get(`/api/trials?${params.toString()}`, { auth: true }),
        api.get('/api/admin/teachers/approved', { auth: true }).catch(() => []),
      ]);
      setTrials(trialResult.trials || []);
      if (trialResult.summary) setSummary(trialResult.summary);
      if (trialResult.pagination) setPagination(trialResult.pagination);
      setTeachers(Array.isArray(teacherResult) ? teacherResult : (teacherResult?.teachers || []));
    } catch (error) {
      const message = error.message || pt.loadError;
      setLoadError(message);
      setTrials([]);
      showLoadError(message);
    } finally {
      setLoading(false);
    }
  }, [filter, stageFilter, trackFilter, genderFilter, searchQuery, page, showLoadError, pt.loadError]);

  useEffect(() => {
    if (ready) load();
  }, [ready, load]);

  const openConvert = (trial) => {
    setConvertResult(null);
    const validPlans = ['focused', 'mini', 'private', 'private_intensive'];
    const recommendedPlan = trial.assessment?.recommendedPlanKey || trial.closingOffer?.recommendedPlan?.planKey || '';
    const nextPlan = validPlans.includes(recommendedPlan)
      ? recommendedPlan
      : (validPlans.includes(trial.interestedPlanId) ? trial.interestedPlanId : 'private');
    const allowedPacks = nextPlan.startsWith('private') ? [4, 8, 12, 24] : [8, 12, 24];
    const requestedPack = Number(
      trial.assessment?.recommendedSessionsPerMonth
      || trial.closingOffer?.recommendedPlan?.sessionCount
      || trial.interestedSessionCount
    );
    const nextPack = allowedPacks.includes(requestedPack) ? requestedPack : (nextPlan.startsWith('private') ? 8 : 8);
    setConvertPlan(nextPlan);
    setConvertPack(nextPack);
    setConvertModal({ trial });
  };

  const submitConvert = async () => {
    if (!convertModal || converting) return;
    const trial = convertModal.trial;
    setConverting(true);
    try {
      const result = await api.post(
        `/api/trials/admin/${trial._id}/convert-to-student`,
        {
          planKey: convertPlan,
          sessionCount: Number(convertPack),
          createSubscription: true,
        },
        { auth: true }
      );
      setConvertResult(result);
      toast.success(result?.createdAccount
        ? (isRTL ? 'تم إنشاء حساب الطالب وربطه بالطلب التجريبي' : 'Student account created and linked')
        : (isRTL ? 'تم ربط الطلب بحساب الطالب الموجود' : 'Trial linked to the existing student account'));
      await load();
    } catch (error) {
      if (error?.code === 'TRIAL_ALREADY_CONVERTED') {
        toast.error(isRTL ? 'هذا الطلب مرتبط بحساب بالفعل' : 'This trial is already linked to an account');
        await load();
      } else {
        toast.error(error?.message || (isRTL ? 'تعذر تحويل الطلب إلى طالب' : 'Conversion failed'));
      }
    } finally {
      setConverting(false);
    }
  };

  const buildPaymentWhatsAppHref = () => {
    const result = convertResult;
    if (!result?.paymentPath && !result?.passwordSetupPath) return '';
    const rawPhone = String(result?.student?.phone || convertModal?.trial?.whatsappPhone || '').replace(/\D/g, '');
    if (rawPhone.length < 8) return '';
    const digits = rawPhone.startsWith('0') && rawPhone.length === 11 ? `2${rawPhone}` : rawPhone;
    // The backend returns plain paths; localize them and keep query/hash intact.
    const [pathPart, queryPart] = String(result.paymentPath || '').split('?');
    const localizedPaymentPath = pathPart ? localizedPath(pathPart, locale) : '';
    const paymentUrl = localizedPaymentPath
      ? `${window.location.origin}${localizedPaymentPath}${queryPart ? `?${queryPart}` : ''}`
      : '';

    const planNoteAr = convertModal?.trial?.assessment?.nextMilestone
      ? `\n🎯 هدف الشهر الأول: ${convertModal.trial.assessment.nextMilestone}`
      : '';
    const planNoteEn = convertModal?.trial?.assessment?.nextMilestone
      ? `\n🎯 First 30-Day Goal: ${convertModal.trial.assessment.nextMilestone}`
      : '';

    if (result.createdAccount && result.passwordSetupPath) {
      const [setupPathPart, setupHashPart] = String(result.passwordSetupPath).split('#');
      let finalHash = setupHashPart || '';
      if (finalHash && localizedPaymentPath) {
        const hashParams = new URLSearchParams(finalHash);
        hashParams.set('next', `${localizedPaymentPath}${queryPart ? `?${queryPart}` : ''}`);
        finalHash = hashParams.toString();
      }
      const setupUrl = `${window.location.origin}${localizedPath(setupPathPart || '/reset-password', locale)}${finalHash ? `#${finalHash}` : ''}`;
      const text = isRTL
        ? `السلام عليكم ${result.student?.name || ''}، تم تجهيز حسابك وخطة اشتراكك في أكاديمية وَحْيٌ وَنَمَاء بعد الحصة التجريبية.${planNoteAr}\n١) اضغط الرابط التالي لتعيين كلمة مرور حسابك وتفعيله مباشرة:\n${setupUrl}${paymentUrl ? `\n٢) ثم إتمام الاشتراك ورفع إيصال التحويل من هنا:\n${paymentUrl}` : ''}`
        : `Hello ${result.student?.name || ''}, your Wahy Wa Namaa Academy account & plan are ready.${planNoteEn}\n1) Set your password here:\n${setupUrl}${paymentUrl ? `\n2) Complete your subscription here:\n${paymentUrl}` : ''}`;
      return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    }

    const text = isRTL
      ? `السلام عليكم ${result.student?.name || ''}، تم تجهيز اشتراكك في أكاديمية وَحْيٌ وَنَمَاء.${planNoteAr}\nلإتمام السداد والبدء فوراً مع نفس المعلّم افتح الرابط التالي:\n${paymentUrl}`
      : `Hello ${result.student?.name || ''}, your Wahy Wa Namaa Academy subscription is ready.${planNoteEn}\nOpen this link to complete payment and start immediately:\n${paymentUrl}`;
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  };

  const exportTrialsCsv = () => {
    if (!trials.length) {
      toast.error(isRTL ? 'لا توجد طلبات تجريبية لتصديرها في الفلتر الحالي' : 'No trial requests to export');
      return;
    }
    const csvEscape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      isRTL ? 'اسم الطالب' : 'Student',
      isRTL ? 'العمر' : 'Age',
      isRTL ? 'الجنس' : 'Gender',
      isRTL ? 'ولي الأمر' : 'Guardian',
      isRTL ? 'واتساب' : 'WhatsApp',
      isRTL ? 'المسار' : 'Track',
      isRTL ? 'الحالة' : 'Status',
      isRTL ? 'المعلم المعين' : 'Assigned Teacher',
      isRTL ? 'موعد الحصة' : 'Scheduled At',
      isRTL ? 'نتيجة التقييم' : 'Assessment Level',
      isRTL ? 'تاريخ الطلب' : 'Created At',
    ];
    const rows = trials.map((tr) => [
      tr.studentName || '',
      tr.age ?? '',
      tr.gender || '',
      tr.guardianName || '',
      tr.whatsappPhone || tr.phone || '',
      pt.tracks[tr.preferredTrack] || tr.preferredTrack || '',
      pt.statuses[tr.status] || tr.status || '',
      tr.assignedTeacher ? teacherName(tr.assignedTeacher, '') : '',
      tr.scheduledSession?.scheduledAt ? new Date(tr.scheduledSession.scheduledAt).toISOString() : '',
      tr.assessment?.level || '',
      tr.createdAt ? new Date(tr.createdAt).toISOString() : '',
    ].map(csvEscape).join(','));
    const csv = `\uFEFF${headers.map(csvEscape).join(',')}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `admin-trials-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const updateStatus = async (trial, status, reason = '') => {
    if (working) return false;
    setWorking(trial._id);
    try {
      await api.put('/api/trials/' + trial._id + '/status', { status, reason }, { auth: true });
      toast.success(status === 'cancelled' ? pt.toasts.cancelled : pt.toasts.updated);
      await load();
      return true;
    } catch (error) {
      toast.error(error.message || pt.toasts.updateFailed);
      return false;
    } finally {
      setWorking('');
    }
  };

  const splitFamilyTrial = async (trial) => {
    if (working) return;
    setWorking(trial._id);
    try {
      const res = await api.post(`/api/trials/admin/${trial._id}/split-family`, {}, { auth: true });
      toast.success(isRTL
        ? `تم إنشاء ${res?.createdCount || 0} طلب مستقل لبقية أفراد الأسرة بنجاح`
        : `Created ${res?.createdCount || 0} individual trial requests for the family`);
      await load();
    } catch (error) {
      toast.error(error?.message || (isRTL ? 'تعذّر فصل طلبات الأسرة الآن' : 'Could not split family trial'));
    } finally {
      setWorking('');
    }
  };

  const getCrmDraft = (trial) => {
    const existing = crmDrafts[trial._id];
    if (existing) return existing;
    return {
      closingStage: trial.closingStage || '',
      hesitationReason: trial.hesitationReason || '',
      note: trial.closingFollowUpNote || '',
      nextFollowUpAt: trial.nextFollowUpAt || '',
    };
  };

  const patchCrmDraft = (trial, patch) => {
    setCrmDrafts((prev) => ({
      ...prev,
      [trial._id]: {
        ...getCrmDraft(trial),
        ...patch,
      },
    }));
  };

  const saveClosingCrm = async (trial, overrides = {}, { silent = false, logContact = true } = {}) => {
    if (!trial?._id) return;
    const draft = { ...getCrmDraft(trial), ...overrides };
    setSavingCrmId(trial._id);
    try {
      const res = await api.post(
        `/api/trials/admin/${trial._id}/closing-followup`,
        {
          closingStage: draft.closingStage,
          hesitationReason: draft.hesitationReason,
          note: draft.note,
          nextFollowUpAt: draft.nextFollowUpAt || null,
          logContact,
        },
        { auth: true }
      );
      setTrials((prev) =>
        prev.map((row) =>
          row._id === trial._id
            ? {
                ...row,
                closingFollowUpCount: res?.closingFollowUpCount ?? row.closingFollowUpCount,
                lastClosingFollowUpAt: res?.lastClosingFollowUpAt || row.lastClosingFollowUpAt,
                closingFollowUpNote: res?.closingFollowUpNote ?? draft.note,
                closingStage: res?.closingStage ?? draft.closingStage,
                hesitationReason: res?.hesitationReason ?? draft.hesitationReason,
                nextFollowUpAt: res?.nextFollowUpAt ?? (draft.nextFollowUpAt || null),
              }
            : row
        )
      );
      setRoiRefreshNonce((n) => n + 1);
      if (!silent) {
        toast.success(isRTL ? 'تم حفظ متابعة الإغلاق وتصنيف العميل ✓' : 'Closing CRM updated ✓');
      }
    } catch (error) {
      if (!silent) {
        toast.error(error?.message || (isRTL ? 'تعذّر حفظ بيانات المتابعة' : 'Could not save CRM update'));
      }
    } finally {
      setSavingCrmId('');
    }
  };

  const logClosingFollowUp = async (trial, silent = false) => {
    await saveClosingCrm(trial, {}, { silent, logContact: true });
  };

  const toggleMarkPaid = async (trial, nextPaid) => {
    if (!trial?._id || working) return;
    setWorking(trial._id);
    try {
      await api.post(`/api/trials/admin/${trial._id}/mark-paid`, { paid: nextPaid }, { auth: true });
      toast.success(
        nextPaid
          ? (isRTL ? 'تم تأكيد تحويل الطالب لاشتراك مدفوع ✓' : 'Marked as paid subscriber ✓')
          : (isRTL ? 'تم إلغاء علامة الاشتراك المدفوع' : 'Unmarked paid status')
      );
      setRoiRefreshNonce((n) => n + 1);
      await load();
    } catch (error) {
      toast.error(error?.message || (isRTL ? 'تعذّر تحديث حالة الاشتراك' : 'Could not update paid status'));
    } finally {
      setWorking('');
    }
  };

  const sendAdminNegotiationReply = async (trialId) => {
    const text = String(adminNegDrafts[trialId] || '').trim();
    if (!text || working) return;
    setWorking(trialId);
    try {
      await api.post(`/api/trials/${trialId}/negotiate`, { text }, { auth: true });
      setAdminNegDrafts((prev) => ({ ...prev, [trialId]: '' }));
      toast.success(isRTL ? 'تمت إضافة رسالة التنسيق على الطلب' : 'Coordination reply added');
      await load();
    } catch (error) {
      toast.error(error?.message || (isRTL ? 'تعذّر إرسال الرسالة' : 'Could not send reply'));
    } finally {
      setWorking('');
    }
  };

  if (!ready) return null;

  const isCancelling = Boolean(cancelModal && working === cancelModal.trial._id);
  const isMarkingNoShow = Boolean(noShowModal && working === noShowModal._id);

  const handleTabChange = (nextTab) => {
    navigate(`${localizedPath('/admin', locale)}?tab=${encodeURIComponent(nextTab)}`);
  };
  const handleAdminRoute = (route) => {
    if (route === 'trials') return;
    navigate(localizedPath(`/admin/${route}`, locale));
  };

  const kpiCards = [
    {
      id: 'incomplete',
      stage: 'incomplete',
      label: isRTL ? 'توقّف قبل الموعد (استرداد)' : 'Incomplete Leads (Recover)',
      value: summary
        ? Number(summary.incompleteLeads || 0)
        : trials.filter((r) => r.bookingStage === 'contact_captured' && r.status === 'pending').length,
      icon: MessageCircle,
      tone: 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]',
    },
    {
      id: 'closing_rescue',
      stage: 'closing_rescue',
      label: isRTL ? 'إنقاذ ما بعد التقييم (لم يشتركوا)' : 'Post-Trial Rescue (Unpaid)',
      value: summary
        ? Number(summary.closingRescue || 0)
        : trials.filter((r) => r.status === 'completed' && !r.paidConvertedAt).length,
      sub: summary
        ? (isRTL
          ? `مدفوع: ${Number(summary.convertedPaid || 0)} (${Number(summary.trialToPaidRate || 0)}%)`
          : `Paid: ${Number(summary.convertedPaid || 0)} (${Number(summary.trialToPaidRate || 0)}%)`)
        : '',
      icon: Sparkles,
      tone: 'border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]',
    },
    {
      id: 'pending',
      stage: 'all',
      label: isRTL ? 'بانتظار تعيين معلم' : 'Awaiting Teacher',
      value: summary ? summary.pending : trials.filter((r) => r.status === 'pending').length,
      icon: Clock,
      tone: 'border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]',
    },
    {
      id: 'scheduled',
      stage: 'all',
      label: isRTL ? 'مجدولة وقادمة' : 'Scheduled',
      value: summary ? summary.scheduled : trials.filter((r) => r.status === 'scheduled').length,
      icon: CalendarClock,
      tone: 'border-[var(--wn-status-info-border)] bg-[var(--wn-status-info-bg)] text-[var(--wn-status-info-text)]',
    },
    {
      id: 'completed',
      stage: 'all',
      label: isRTL ? 'مكتملة ومقيّمة' : 'Completed & Assessed',
      value: summary ? summary.completed : trials.filter((r) => r.status === 'completed').length,
      icon: CheckCircle,
      tone: 'border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]',
    },
    {
      id: 'no_show',
      stage: 'all',
      label: isRTL ? 'غياب للطالب' : 'Student No-Show',
      value: summary ? summary.no_show : trials.filter((r) => r.status === 'no_show').length,
      icon: AlertTriangle,
      tone: 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]',
    },
  ];

  return (
    <AdminDashboardShell
      user={user}
      active="trials"
      pageTitle={pt.title}
      onChange={handleTabChange}
      onNavigate={handleAdminRoute}
      onLogout={logout}
      search={<AdminQuickDossierHost ref={dossierRef} approvedTeachers={teachers} onChanged={load} />}
    >
      <SEOHead page={{ title: pt.seoTitle, description: pt.seoDesc, noindex: true, canonical: false }} />

      {/* Top Navigation & Export Row */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <button type="button" onClick={() => navigate('..', { relative: 'path' })} className="wn-btn wn-btn--secondary min-h-[44px]">
          {isRTL ? <ArrowRight size={16} aria-hidden="true" /> : <ArrowLeft size={16} aria-hidden="true" />} {pt.backToAdmin}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRoiPanel((v) => !v)}
            className={`wn-btn min-h-[44px] inline-flex items-center gap-1.5 ${showRoiPanel ? 'wn-btn--primary' : 'wn-btn--secondary'}`}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>{isRTL ? (showRoiPanel ? 'إخفاء ذكاء الإغلاق ROI' : 'عرض ذكاء الإغلاق ROI') : (showRoiPanel ? 'Hide Closing ROI' : 'Show Closing ROI')}</span>
          </button>
          <button
            type="button"
            onClick={exportTrialsCsv}
            disabled={loading || trials.length === 0}
            className="wn-btn wn-btn--secondary min-h-[44px] inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download size={15} aria-hidden="true" />
            <span>{isRTL ? 'تصدير CSV' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="wn-btn wn-btn--secondary min-h-[44px] min-w-[44px]"
            disabled={loading}
            aria-label={pt.refreshAria}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {showRoiPanel ? (
        <div className="mb-5">
          <ClosingRoiPanel isRTL={isRTL} refreshNonce={roiRefreshNonce} />
        </div>
      ) : null}

      {/* 6 KPI Pulse Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const selected = card.stage !== 'all'
            ? stageFilter === card.stage
            : (stageFilter === 'all' && filter === card.id);
          return (
            <button
              key={card.id + card.label}
              type="button"
              onClick={() => {
                setPage(1);
                if (card.stage === 'incomplete') {
                  setStageFilter('incomplete');
                  setFilter('pending');
                } else if (card.stage === 'closing_rescue') {
                  setStageFilter('closing_rescue');
                  setFilter('completed');
                } else {
                  setStageFilter('all');
                  setFilter(card.id);
                }
              }}
              className={`rounded-2xl border p-3.5 text-start transition ${
                selected
                  ? 'ring-2 ring-[var(--wn-emerald)] border-[var(--wn-emerald)] bg-[var(--wn-surface)]'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] hover:border-[var(--wn-border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--wn-text-secondary)]">{card.label}</span>
                <span className={`p-1.5 rounded-lg border ${card.tone}`}>
                  <Icon size={14} aria-hidden="true" />
                </span>
              </div>
              <strong className="text-2xl font-extrabold text-[var(--wn-heading)] mt-1.5 block">
                {card.value}
              </strong>
              {card.sub ? (
                <span className="text-xs font-semibold text-[var(--wn-text-secondary)] mt-0.5 block">
                  {card.sub}
                </span>
              ) : null}
            </button>
          );
        })}
      </section>

      {/* Search & Multi-Filter Bar */}
      <section className="wn-dashboard-surface mb-5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute top-1/2 -translate-y-1/2 start-3 text-[var(--wn-text-tertiary)]" aria-hidden="true" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isRTL ? 'بحث باسم الطالب، ولي الأمر، رقم الواتساب، المرجع...' : 'Search student, guardian, WhatsApp, ref...'}
            className="w-full min-h-[44px] ps-9 pe-3 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-sm text-[var(--wn-text-primary)]"
          />
        </div>

        <select
          value={filter}
          onChange={(event) => { setPage(1); setFilter(event.target.value); }}
          className="min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg px-3 py-2 text-sm"
          aria-label={pt.filterAria}
        >
          <option value="all">{pt.statuses.all}</option>
          <option value="pending">{pt.statuses.pending}</option>
          <option value="scheduled">{pt.statuses.scheduled}</option>
          <option value="completed">{pt.statuses.completed}</option>
          <option value="no_show">{pt.statuses.no_show}</option>
          <option value="cancelled">{pt.statuses.cancelled}</option>
        </select>

        <select
          value={stageFilter}
          onChange={(event) => { setPage(1); setStageFilter(event.target.value); }}
          aria-label={isRTL ? 'تصفية حسب اكتمال الخطوات' : 'Filter by funnel stage'}
          className="min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg px-3 py-2 text-sm"
        >
          <option value="all">{isRTL ? 'كل مراحل الحجز' : 'All funnel stages'}</option>
          <option value="incomplete">{isRTL ? 'توقّف قبل الموعد (استرداد)' : 'Incomplete (needs follow-up)'}</option>
          <option value="closing_rescue">{isRTL ? 'إنقاذ ما بعد التقييم (لم يشتركوا بعد)' : 'Post-Trial Closing Rescue (Unpaid)'}</option>
          <option value="completed">{isRTL ? 'مكتمل بالموعد' : 'Completed schedule'}</option>
        </select>

        <select
          value={trackFilter}
          onChange={(event) => { setPage(1); setTrackFilter(event.target.value); }}
          aria-label={isRTL ? 'تصفية حسب المسار' : 'Filter by track'}
          className="min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg px-3 py-2 text-sm"
        >
          <option value="all">{isRTL ? 'كل المسارات' : 'All tracks'}</option>
          <option value="memorization">{pt.tracks.memorization || (isRTL ? 'التحفيظ' : 'Memorization')}</option>
          <option value="tajweed_ijazah">{pt.tracks.tajweed_ijazah || (isRTL ? 'التجويد والإجازة' : 'Tajweed & Ijazah')}</option>
          <option value="kids_foundation">{pt.tracks.kids_foundation || (isRTL ? 'تأسيس الأطفال' : 'Kids Foundation')}</option>
        </select>

        <select
          value={genderFilter}
          onChange={(event) => { setPage(1); setGenderFilter(event.target.value); }}
          aria-label={isRTL ? 'تصفية حسب جنس الطالب' : 'Filter by student gender'}
          className="min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg px-3 py-2 text-sm"
        >
          <option value="all">{isRTL ? 'كل الطلاب' : 'All genders'}</option>
          <option value="male">{pt.card.male}</option>
          <option value="female">{pt.card.female}</option>
        </select>
      </section>

      {!loading && !loadError && teachers.length === 0 ? (
        <div className="mb-4 rounded-lg border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] p-3 text-sm text-[var(--wn-status-warn-text)]">
          {pt.noTeachersWarning}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-4" role="status" aria-label={t.adminPortal.common.loading}>
          {[1, 2, 3].map((row) => (
            <div key={row} className="wn-dashboard-surface space-y-3">
              <Skeleton className="h-5 w-52" />
              <Skeleton className="h-4 w-72" />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div role="alert" className="wn-dashboard-surface border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} aria-hidden="true" />
            <span className="font-semibold">{loadError}</span>
          </div>
          <button type="button" onClick={load} className="wn-btn wn-btn--secondary min-h-[44px]">
            {pt.retry}
          </button>
        </div>
      ) : trials.length === 0 ? (
        <div className="wn-dashboard-surface">
          <EmptyState title={pt.empty} />
        </div>
      ) : (
        <div className="space-y-4">
          {trials.map((trial) => {
            const session = trial.scheduledSession && typeof trial.scheduledSession === 'object' ? trial.scheduledSession : null;
            const canSchedule = ['pending', 'scheduled', 'no_show'].includes(trial.status);
            const isBusy = working === trial._id;
            const isIncompleteLead = trial.bookingStage === 'contact_captured' && trial.status === 'pending';
            const isClosingRescue = trial.status === 'completed' && !trial.paidConvertedAt;
            const isClosingUrgent = Boolean(trial.closingRescue?.urgent);
            const waFollowUpUrl = buildTrialWhatsAppUrl(trial, session, isRTL, intlLocale, pt.card.teacherFallback);

            return (
              <div key={trial._id} className="wn-dashboard-surface">
                <div className="flex flex-wrap justify-between gap-4">
                  <div className="space-y-1">
                    {isIncompleteLead ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] px-2.5 py-0.5 text-xs font-bold mb-1">
                        <AlertTriangle size={12} aria-hidden="true" />
                        <span>
                          {isRTL ? 'توقّف قبل اختيار الموعد — جاهز لمتابعة واتساب' : 'Stopped before schedule — ready for WhatsApp follow-up'}
                          {trial.createdAt ? ` · ${formatRelativeElapsed(trial.createdAt, isRTL)}` : ''}
                        </span>
                      </div>
                    ) : isClosingRescue ? (
                      <div className={`inline-flex flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold mb-1 ${
                        isClosingUrgent
                          ? 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                          : 'border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                      }`}>
                        <Sparkles size={12} aria-hidden="true" />
                        <span>
                          {isClosingUrgent
                            ? (isRTL
                              ? `إنقاذ إغلاق عاجل — أتمّ التقييم منذ ${Math.round(Number(trial.closingRescue?.hoursSinceCompleted || 24))} ساعة ولم يشترك`
                              : `Urgent closing rescue — evaluated ${Math.round(Number(trial.closingRescue?.hoursSinceCompleted || 24))}h ago, unpaid`)
                            : (isRTL
                              ? 'بانتظار الاشتراك بعد التقييم — أرسل رابط التقرير والباقة'
                              : 'Awaiting subscription after evaluation — send report & plan')}
                          {Number(trial.closingFollowUpCount || 0) > 0
                            ? (isRTL ? ` · متابعة ×${trial.closingFollowUpCount}` : ` · Follow-up ×${trial.closingFollowUpCount}`)
                            : ''}
                        </span>
                      </div>
                    ) : trial.paidConvertedAt ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] px-2.5 py-0.5 text-xs font-bold mb-1">
                        <CheckCircle size={12} aria-hidden="true" />
                        <span>
                          {isRTL ? 'تم الاشتراك والدفع بنجاح ✓' : 'Converted to Paid Subscription ✓'}
                          {trial.paidAmountMinor
                            ? ` · ${(Number(trial.paidAmountMinor) / 100).toFixed(0)} ${trial.paidCurrency || ''}`
                            : ''}
                        </span>
                      </div>
                    ) : null}
                    <h3 className="font-bold text-lg text-[var(--wn-heading)]">
                      {trial.studentName}
                      <span className="text-sm font-normal text-[var(--wn-text-secondary)]">
                        {' '}— {trial.age} {pt.card.yearsSuffix}، {trial.gender === 'female' ? pt.card.female : pt.card.male}
                      </span>
                    </h3>
                    {trial.guardianName ? <p className="text-sm text-[var(--wn-text-primary)]">{pt.card.guardian}: <strong>{trial.guardianName}</strong></p> : null}
                    <p className="text-sm flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <Phone size={14} aria-hidden="true" />
                        <a href={'https://wa.me/' + String(trial.whatsappPhone || '').replace(/\D/g, '')} target="_blank" rel="noopener noreferrer" className="text-[var(--wn-link)] underline" dir="ltr">
                          {trial.whatsappPhone}
                        </a>
                      </span>
                      {waFollowUpUrl ? (
                        <a
                          href={waFollowUpUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            if (isClosingRescue) {
                              void logClosingFollowUp(trial, true);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border border-[var(--wn-border-mint)] hover:opacity-90"
                        >
                          <MessageCircle size={12} aria-hidden="true" />
                          <span>
                            {isIncompleteLead
                              ? (isRTL ? 'رسالة استرداد ومتابعة واتساب' : 'WhatsApp recovery follow-up')
                              : isClosingRescue
                                ? (isRTL ? 'إرسال تقرير المستوى ورابط الباقة (واتساب)' : 'Send report & plan offer (WhatsApp)')
                                : (isRTL ? 'رسالة تنسيق واتساب جاهزة' : 'Quick WhatsApp template')}
                          </span>
                          <ExternalLink size={10} aria-hidden="true" />
                        </a>
                      ) : null}
                      {isClosingRescue ? (
                        <button
                          type="button"
                          disabled={Boolean(working)}
                          onClick={() => toggleMarkPaid(trial, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] hover:opacity-90 disabled:opacity-50"
                        >
                          <CheckCircle size={12} aria-hidden="true" />
                          <span>{isRTL ? 'تأكيد الاشتراك المدفوع' : 'Mark Paid'}</span>
                        </button>
                      ) : null}
                    </p>
                    <p className="text-sm text-[var(--wn-text-primary)]">
                      {pt.card.track}: <strong>{(isRTL ? GOAL_LABELS.ar : GOAL_LABELS.en)[trial.learningGoal] || pt.tracks[trial.preferredTrack] || trial.preferredTrack || (isRTL ? 'تحديد المستوى' : 'Assessment')}</strong>
                      {trial.currentLevel ? <> · {pt.card.level}: <strong>{trial.currentLevel}</strong></> : null}
                    </p>
                    {(trial.beneficiaryRelation || trial.interestedPlanId || trial.teacherPreference || trial.guardianMaleTeacherConsent) ? (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                        {trial.beneficiaryRelation ? (
                          <span className="inline-flex items-center rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] text-[var(--wn-heading)] px-2.5 py-0.5 font-semibold">
                            {(isRTL ? RELATION_LABELS.ar : RELATION_LABELS.en)[trial.beneficiaryRelation] || trial.beneficiaryRelation}
                            {trial.beneficiaryRelation === 'parent_gift' && trial.giftRecipientRelation
                              ? (isRTL ? (trial.giftRecipientRelation === 'mother' ? ' · للوالدة' : ' · للوالد') : ` · ${trial.giftRecipientRelation}`)
                              : ''}
                            {trial.beneficiaryRelation === 'parent_gift' && trial.wantsGiftCard
                              ? (isRTL ? ' · بطاقة إهداء' : ' · Gift card')
                              : ''}
                          </span>
                        ) : null}
                        {trial.interestedPlanId ? (
                          <span className="inline-flex items-center rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] px-2.5 py-0.5 font-semibold">
                            {(isRTL ? PLAN_LABELS.ar : PLAN_LABELS.en)[trial.interestedPlanId] || trial.interestedPlanId}
                            {trial.interestedSessionCount ? ` · ${trial.interestedSessionCount} ${isRTL ? 'حصة' : 'sessions'}` : ''}
                            {trial.interestedLearners > 1 ? ` · ×${trial.interestedLearners}` : ''}
                            {trial.interestedCountryCode ? ` · ${trial.interestedCountryCode}` : ''}
                          </span>
                        ) : null}
                        {trial.teacherPreference ? (
                          <span className="inline-flex items-center rounded-full border border-[var(--wn-status-info-border)] bg-[var(--wn-status-info-bg)] text-[var(--wn-status-info-text)] px-2.5 py-0.5 font-semibold">
                            {isRTL ? 'تفضيل معلم: ' : 'Preferred tutor: '}
                            <span dir="ltr">{teacherName(teachers.find((tc) => String(tc._id) === String(trial.teacherPreference)), trial.teacherPreference)}</span>
                          </span>
                        ) : null}
                        {trial.guardianMaleTeacherConsent ? (
                          <span className="inline-flex items-center rounded-full border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] px-2.5 py-0.5 font-semibold">
                            {isRTL ? 'موافقة ولي الأمر الصريحة لمعلم رجل' : 'Explicit guardian consent for male teacher'}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {Array.isArray(trial.additionalLearners) && trial.additionalLearners.length > 0 ? (
                      <div className="mt-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-2.5 space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                            <Users size={13} aria-hidden="true" />
                            <span>
                              {isRTL
                                ? `طلب عائلي (${1 + trial.additionalLearners.length} متعلّمين)`
                                : `Family request (${1 + trial.additionalLearners.length} learners)`}
                              {trial.familyStudyMode === 'shared_siblings'
                                ? (isRTL ? ' · حلقة إخوة مشتركة إن أمكن' : ' · Shared siblings preferred')
                                : (isRTL ? ' · تقييم مستقل لكل فرد' : ' · Separate evaluations')}
                              {trial.familyGroupId ? ` · ${trial.familyGroupId}` : ''}
                            </span>
                          </span>
                          {!trial.familySplitDone ? (
                            <button
                              type="button"
                              disabled={Boolean(working)}
                              onClick={() => splitFamilyTrial(trial)}
                              className="min-h-[32px] px-2.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              {isBusy ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Users size={12} aria-hidden="true" />}
                              <span>
                                {isRTL
                                  ? `فصل ${trial.additionalLearners.length} متعلّم كطلبات مستقلة`
                                  : `Split ${trial.additionalLearners.length} into separate trials`}
                              </span>
                            </button>
                          ) : (
                            <span className="rounded-full bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] px-2 py-0.5 font-semibold">
                              {isRTL ? 'تم الفصل لطلبات مستقلة ✓' : 'Split into separate trials ✓'}
                            </span>
                          )}
                        </div>
                        <ul className="space-y-1 m-0 ps-4 list-disc text-[var(--wn-text-primary)]">
                          {trial.additionalLearners.map((member, mIdx) => (
                            <li key={`${trial._id}-m-${mIdx}`}>
                              <strong>{member.name || (isRTL ? `متعلّم ${mIdx + 2}` : `Learner #${mIdx + 2}`)}</strong>
                              {' — '}
                              {member.age} {pt.card.yearsSuffix}، {member.gender === 'female' ? pt.card.female : pt.card.male}
                              {' · '}
                              {(isRTL ? GOAL_LABELS.ar : GOAL_LABELS.en)[member.learningGoal] || member.learningGoal}
                              {member.guardianMaleTeacherConsent
                                ? (isRTL ? ' · موافقة ولي الأمر لمعلم رجل' : ' · Guardian consent for male tutor')
                                : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : trial.familyGroupId ? (
                      <div className="pt-0.5 text-xs">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] text-[var(--wn-heading)] px-2.5 py-0.5 font-semibold">
                          <Users size={11} aria-hidden="true" />
                          <span>{isRTL ? `مجموعة عائلية: ${trial.familyGroupId}` : `Family group: ${trial.familyGroupId}`}</span>
                        </span>
                      </div>
                    ) : null}
                    <p className="text-sm text-[var(--wn-text-primary)]">
                      {pt.card.preference}: <strong>{pt.slots[trial.preferredTimeSlot] || trial.preferredTimeSlot || dash}</strong>
                      {trial.preferredTimeExact ? <> · <strong dir="ltr">{trial.preferredTimeExact}</strong></> : null}
                      {trial.preferredDate ? <> · {formatDate(trial.preferredDate, intlLocale, dash)}</> : null}
                      {trial.preferredTimezone ? <> · <span className="text-xs text-[var(--wn-text-secondary)]" dir="ltr">{trial.preferredTimezone}</span></> : null}
                      {trial.preferredTeacherGender && trial.preferredTeacherGender !== 'any'
                        ? <> · {trial.preferredTeacherGender === 'female' ? pt.card.prefersFemaleTeacher : pt.card.prefersMaleTeacher}</>
                        : null}
                    </p>
                    <p className="text-xs text-[var(--wn-text-secondary)]">
                      {trial.studentUser ? (
                        <button
                          type="button"
                          onClick={() => dossierRef.current?.openStudent(trial.studentUser._id || trial.studentUser)}
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] px-2 py-0.5 font-semibold hover:underline"
                        >
                          <UserCheck size={12} aria-hidden="true" />
                          {isRTL
                            ? `مرتبط بحساب طالب ✓ (${trial.studentUser.name || trial.studentUser.email || pt.card.studentFallback})`
                            : `Linked to student ✓ (${trial.studentUser.name || trial.studentUser.email || pt.card.studentFallback})`}
                        </button>
                      ) : (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] px-2 py-0.5 font-bold">
                            <AlertTriangle size={12} aria-hidden="true" />
                            {isRTL ? 'غير مرتبط بحساب ⚠' : 'No student account ⚠'}
                          </span>
                          <button
                            type="button"
                            onClick={() => openConvert(trial)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Sparkles size={12} aria-hidden="true" />
                            {isRTL ? 'تحويل إلى طالب وبدء الاشتراك' : 'Convert to student & start'}
                          </button>
                        </span>
                      )}
                      {trial.referenceNumber ? <> · {pt.card.refPrefix} <span dir="ltr">{trial.referenceNumber}</span></> : null}
                      {' · '}{formatDate(trial.createdAt, intlLocale, dash, true)}
                    </p>
                    {trial.notes ? <p className="text-xs text-[var(--wn-text-secondary)] whitespace-pre-line">{pt.card.notes}: {trial.notes}</p> : null}
                    {Array.isArray(trial.negotiationMessages) && trial.negotiationMessages.length > 0 ? (
                      <div className="mt-2 rounded-xl border border-[var(--wn-status-info-border)] bg-[var(--wn-status-info-bg)] p-2.5 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-[var(--wn-status-info-text)] inline-flex items-center gap-1.5">
                            <MessageCircle size={13} aria-hidden="true" />
                            <span>{isRTL ? 'محادثة اقتراح موعد بديل مع المعلّم' : 'Schedule negotiation thread'}</span>
                          </strong>
                          {trial.negotiationSla?.overdue ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-status-danger-bg)] border border-[var(--wn-status-danger-border)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--wn-status-danger-text)]">
                              <Clock size={11} aria-hidden="true" />
                              {isRTL
                                ? `تأخر رد المعلّم (+${Math.floor((trial.negotiationSla.waitingMinutes || 120) / 60)} ساعة) — يُنصح بتعيين بديل`
                                : 'Tutor reply overdue (2h+) — consider alternate tutor'}
                            </span>
                          ) : null}
                        </div>
                        <div className="space-y-1">
                          {trial.negotiationMessages.map((msg, mIdx) => (
                            <div key={msg._id || mIdx} className="rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-border)] px-2.5 py-1.5 text-[var(--wn-text-primary)]">
                              <strong>{msg.senderName || msg.sender}: </strong>
                              <span>{msg.text}</span>
                              {msg.proposedDay ? <span className="font-bold text-[var(--wn-emerald)]"> ({msg.proposedDay}{msg.proposedTime ? ` · ${msg.proposedTime}` : ''})</span> : null}
                            </div>
                          ))}
                        </div>
                        {(() => {
                          const digits = normalizeWhatsAppDigits(trial.whatsappPhone || trial.phone);
                          if (!digits || !trial.trackingUrl) return null;
                          const latestTutorMsg = [...trial.negotiationMessages].reverse().find((m) => m.sender === 'teacher' || m.sender === 'admin');
                          const greetingName = trial.guardianName || trial.studentName || '';
                          const waBody = latestTutorMsg
                            ? (isRTL
                                ? `السلام عليكم ${greetingName} 🌿\nبخصوص الحصة التجريبية للطالب (${trial.studentName}) في أكاديمية وَحْيٌ وَنَمَاء:\n\nردّ ${latestTutorMsg.senderName || 'المعلّم'}:\n"${latestTutorMsg.text}"${latestTutorMsg.proposedDay ? `\nالموعد المقترح: ${latestTutorMsg.proposedDay}${latestTutorMsg.proposedTime ? ` الساعة ${latestTutorMsg.proposedTime}` : ''}` : ''}\n\nاضغط على الرابط التالي لقراءة الرد وقبول الموعد بضغطة واحدة:\n${trial.trackingUrl}`
                                : `Assalamu alaikum ${greetingName},\nRegarding ${trial.studentName}'s free trial at Wahy Wa Namaa:\n\n${latestTutorMsg.senderName || 'Tutor'} replied:\n"${latestTutorMsg.text}"\n\nOpen this link to reply or confirm your slot in one tap:\n${trial.trackingUrl}`)
                            : (isRTL
                                ? `السلام عليكم ${greetingName} 🌿\nيمكنك متابعة طلب الحصة التجريبية وردّ المعلّم مباشرة من هذا الرابط:\n${trial.trackingUrl}`
                                : `Assalamu alaikum ${greetingName}, track your trial scheduling thread here:\n${trial.trackingUrl}`);
                          const waHref = `https://wa.me/${digits}?text=${encodeURIComponent(waBody)}`;
                          return (
                            <div className="flex flex-wrap gap-1.5">
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] font-bold no-underline hover:opacity-90"
                              >
                                <MessageCircle size={13} aria-hidden="true" />
                                <span>
                                  {latestTutorMsg
                                    ? (isRTL ? 'إرسال رد المعلّم + رابط المتابعة لولي الأمر على واتساب' : 'Send tutor reply + tracker link on WhatsApp')
                                    : (isRTL ? 'إرسال رابط المتابعة لولي الأمر على واتساب' : 'Send tracker link on WhatsApp')}
                                </span>
                              </a>
                            </div>
                          );
                        })()}
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={adminNegDrafts[trial._id] || ''}
                            onChange={(e) => setAdminNegDrafts((prev) => ({ ...prev, [trial._id]: e.target.value }))}
                            placeholder={isRTL ? 'أضف ملاحظة تنسيق إداري...' : 'Add coordinator note...'}
                            className="flex-1 min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={Boolean(working) || !(adminNegDrafts[trial._id] || '').trim()}
                            onClick={() => sendAdminNegotiationReply(trial._id)}
                            className="min-h-[36px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] font-bold disabled:opacity-50"
                          >
                            {isRTL ? 'إرسال' : 'Send'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {trial.assignedTeacher ? (
                      <div className="space-y-1">
                        <p className="text-sm text-[var(--wn-text-primary)]">
                          {pt.card.teacher}:{' '}
                          {trial.assignedTeacher._id ? (
                            <button
                              type="button"
                              onClick={() => dossierRef.current?.openTeacher(trial.assignedTeacher._id)}
                              className="font-bold text-[var(--wn-heading)] hover:text-[var(--wn-emerald)] underline decoration-dotted underline-offset-4"
                            >
                              {teacherName(trial.assignedTeacher, pt.card.teacherFallback)}
                            </button>
                          ) : (
                            <strong>{teacherName(trial.assignedTeacher, pt.card.teacherFallback)}</strong>
                          )}
                          {session?.scheduledAt ? <> · {pt.card.scheduledAt}: <strong>{formatDate(session.scheduledAt, intlLocale, dash, true)}</strong></> : null}
                        </p>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] px-2.5 py-0.5 text-xs font-semibold">
                          <UserCheck size={12} aria-hidden="true" />
                          {isRTL
                            ? `مُسندة للمعلم مباشرة (${session?.status === 'pending' ? 'بانتظار قبول المعلم' : 'مؤكدة'}) — للعلم والمتابعة`
                            : `Assigned to teacher (${session?.status === 'pending' ? 'awaiting teacher acceptance' : 'confirmed'}) — FYI`}
                        </span>
                      </div>
                    ) : null}
                    {(trial.assessment?.level || trial.status === 'completed') ? (
                      <div className="mt-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm text-[var(--wn-heading)]">
                            {trial.assessment?.level ? (
                              <>
                                {pt.card.assessment}: {pt.card.level} <strong>{trial.assessment.level}</strong> · {pt.card.recommendedTrack} <strong>{pt.tracks[trial.assessment.recommendedTrack] || trial.assessment.recommendedTrack}</strong>
                              </>
                            ) : (
                              <strong>{isRTL ? 'الحصة التجريبية مكتملة — جاهز للإغلاق والاشتراك' : 'Trial completed — ready to close'}</strong>
                            )}
                            {trial.assessment?.assignedCircle?.name ? (
                              <> · {isRTL ? 'الحلقة المرشحة:' : 'Recommended circle:'} <strong>{trial.assessment.assignedCircle.name}</strong></>
                            ) : null}
                          </p>
                          {trial.closingOffer?.recommendedPlan ? (() => {
                            const rec = trial.closingOffer.recommendedPlan;
                            const totalMajor = Number(rec.totalAmountMinor || 0) / 100;
                            const priceStr = rec.currency === 'EGP'
                              ? `${Number.isInteger(totalMajor) ? totalMajor : totalMajor.toFixed(2)} ج.م`
                              : `$${Number.isInteger(totalMajor) ? totalMajor : totalMajor.toFixed(2)} ${rec.currency}`;
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] px-2.5 py-0.5 font-extrabold text-[var(--wn-badge-gold-text)]">
                                <Sparkles size={12} aria-hidden="true" />
                                <span>
                                  {isRTL
                                    ? `${rec.name?.ar || rec.planKey} (${rec.sessionCount} حصص) · ${priceStr}`
                                    : `${rec.name?.en || rec.planKey} (${rec.sessionCount} sessions) · ${priceStr}`}
                                </span>
                              </span>
                            );
                          })() : null}
                        </div>

                        {(trial.assessment?.strengths || trial.assessment?.nextMilestone) ? (
                          <div className="text-[var(--wn-text-secondary)] space-y-0.5">
                            {trial.assessment?.strengths ? (
                              <p><strong>{isRTL ? 'نقاط التميّز:' : 'Strengths:'}</strong> {trial.assessment.strengths}</p>
                            ) : null}
                            {trial.assessment?.nextMilestone ? (
                              <p><strong>{isRTL ? 'هدف الشهر الأول:' : '30-Day Goal:'}</strong> {trial.assessment.nextMilestone}</p>
                            ) : null}
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {trial.trackingUrl ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                                  navigator.clipboard.writeText(trial.trackingUrl).then(() => {
                                    toast.success(isRTL ? 'تم نسخ رابط التقرير والاشتراك الفوري' : 'Direct report & checkout link copied');
                                  }).catch(() => {});
                                }
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                            >
                              <Copy size={13} aria-hidden="true" />
                              <span>{isRTL ? 'نسخ رابط التقرير والاشتراك المباشر' : 'Copy Report & Checkout Link'}</span>
                            </button>
                          ) : null}

                          {(() => {
                            const waHref = buildTrialWhatsAppUrl(trial, session, isRTL, intlLocale, pt.card.teacherFallback);
                            if (!waHref) return null;
                            return (
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--wn-emerald)] px-3 font-bold text-[var(--wn-text-inverse)] no-underline hover:opacity-90"
                              >
                                <MessageCircle size={13} aria-hidden="true" />
                                <span>{isRTL ? 'إرسال رسالة الإغلاق بالتقييم والسعر على واتساب' : 'Send Closing Offer on WhatsApp'}</span>
                              </a>
                            );
                          })()}

                          {!trial.studentUser ? (
                            <button
                              type="button"
                              onClick={() => openConvert(trial)}
                              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-2.5 font-bold text-[var(--wn-badge-emerald-text)] hover:bg-[var(--wn-surface-mint)]"
                            >
                              <Sparkles size={13} aria-hidden="true" />
                              <span>{isRTL ? 'توليد فاتورة اشتراك فورية' : 'Create Payment Link'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigate(localizedPath('/admin/subscriptions', locale))}
                              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-2.5 font-bold text-[var(--wn-emerald)] hover:opacity-90"
                            >
                              {isRTL ? 'متابعة الاشتراك والتسكين' : 'Open Subscriptions'}
                            </button>
                          )}
                        </div>
                      </div>
                    ) : null}

                    {/* Structured Closing CRM & Objection-Specific WhatsApp Playbook */}
                    {(isClosingRescue || isIncompleteLead) && !trial.paidConvertedAt ? (() => {
                      const crm = getCrmDraft(trial);
                      const isOverdue = Boolean(crm.nextFollowUpAt && new Date(crm.nextFollowUpAt).getTime() <= Date.now());
                      const playbookWaHref = buildTrialWhatsAppUrl(
                        trial,
                        session,
                        isRTL,
                        intlLocale,
                        pt.card.teacherFallback,
                        crm.hesitationReason
                      );
                      const setQuickNextHours = (hrs) => {
                        const targetIso = new Date(Date.now() + hrs * 3600000).toISOString();
                        patchCrmDraft(trial, { nextFollowUpAt: targetIso });
                      };
                      return (
                        <div className="mt-3 rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)]/30 p-3 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-extrabold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                              <Sparkles size={13} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                              <span>{isRTL ? 'متابعة إغلاق الاشتراك (Closing CRM)' : 'Closing CRM & Objection Playbook'}</span>
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {crm.nextFollowUpAt ? (
                                <span className={`rounded-full px-2 py-0.5 font-bold ${
                                  isOverdue
                                    ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
                                }`}>
                                  {isOverdue ? (isRTL ? 'متابعة مستحقة الآن! ' : 'Overdue! ') : (isRTL ? 'المتابعة القادمة: ' : 'Next: ')}
                                  {formatDate(crm.nextFollowUpAt, intlLocale, dash, true)}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            <select
                              aria-label={isRTL ? 'حالة الإغلاق' : 'Closing stage'}
                              value={crm.closingStage}
                              onChange={(e) => patchCrmDraft(trial, { closingStage: e.target.value })}
                              className="min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs font-semibold text-[var(--wn-heading)]"
                            >
                              {CLOSING_STAGE_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>{isRTL ? opt.ar : opt.en}</option>
                              ))}
                            </select>

                            <select
                              aria-label={isRTL ? 'سبب التردد' : 'Hesitation reason'}
                              value={crm.hesitationReason}
                              onChange={(e) => patchCrmDraft(trial, { hesitationReason: e.target.value })}
                              className="min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs font-semibold text-[var(--wn-heading)]"
                            >
                              {HESITATION_REASON_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>{isRTL ? opt.ar : opt.en}</option>
                              ))}
                            </select>

                            <input
                              type="text"
                              value={crm.note}
                              onChange={(e) => patchCrmDraft(trial, { note: e.target.value })}
                              placeholder={isRTL ? 'ملاحظة سريعة للمتابعة…' : 'Quick CRM note…'}
                              className="min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-heading)]"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-bold text-[var(--wn-text-secondary)]">
                                {isRTL ? 'تذكير متابعة:' : 'Remind:'}
                              </span>
                              {[
                                { hrs: 6, ar: '+6 ساعات', en: '+6h' },
                                { hrs: 24, ar: 'غدًا', en: 'Tomorrow' },
                                { hrs: 72, ar: '+3 أيام', en: '+3d' },
                              ].map((q) => (
                                <button
                                  key={q.hrs}
                                  type="button"
                                  onClick={() => setQuickNextHours(q.hrs)}
                                  className="min-h-[28px] rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-[11px] font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                                >
                                  {isRTL ? q.ar : q.en}
                                </button>
                              ))}
                              {crm.nextFollowUpAt ? (
                                <button
                                  type="button"
                                  onClick={() => patchCrmDraft(trial, { nextFollowUpAt: '' })}
                                  className="text-[11px] font-bold text-[var(--wn-status-danger-text)] underline px-1"
                                >
                                  {isRTL ? 'مسح' : 'Clear'}
                                </button>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {playbookWaHref ? (
                                <a
                                  href={playbookWaHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => void saveClosingCrm(trial, {}, { silent: true, logContact: true })}
                                  className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--wn-emerald)] px-3 font-extrabold text-white no-underline hover:opacity-90"
                                >
                                  <MessageCircle size={13} aria-hidden="true" />
                                  <span>
                                    {crm.hesitationReason
                                      ? (isRTL
                                        ? `واتساب مخصّص (${HESITATION_REASON_OPTIONS.find((o) => o.id === crm.hesitationReason)?.ar || ''})`
                                        : `Tailored WhatsApp (${crm.hesitationReason})`)
                                      : (isRTL ? 'متابعة واتساب وتسجيلها' : 'Send & Log WhatsApp')}
                                  </span>
                                </a>
                              ) : null}

                              <button
                                type="button"
                                disabled={savingCrmId === trial._id}
                                onClick={() => void saveClosingCrm(trial, {}, { silent: false, logContact: false })}
                                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3 font-extrabold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] disabled:opacity-50"
                              >
                                {savingCrmId === trial._id ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <CheckCircle size={13} aria-hidden="true" />}
                                <span>{isRTL ? 'حفظ التصنيف' : 'Save CRM'}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })() : null}
                  </div>

                  <div className="flex flex-col items-end gap-2">
                    <span className={'text-xs px-3 py-1 rounded-full font-semibold ' + (STATUS_STYLES[trial.status] || 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]')}>
                      {pt.statuses[trial.status] || trial.status}
                    </span>
                    {canSchedule ? (
                      <button
                        type="button"
                        onClick={() => setActiveId(activeId === trial._id ? '' : trial._id)}
                        className="wn-btn wn-btn--primary min-h-[44px]"
                        disabled={Boolean(working)}
                      >
                        <CalendarClock size={16} aria-hidden="true" /> {trial.status === 'pending' ? pt.card.assignBtn : pt.card.rescheduleBtn}
                      </button>
                    ) : null}
                    {trial.status === 'scheduled' ? (
                      <button
                        type="button"
                        onClick={() => setNoShowModal(trial)}
                        disabled={Boolean(working)}
                        className="wn-btn wn-btn--secondary min-h-[44px]"
                      >
                        {isBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CheckCircle size={16} aria-hidden="true" />}
                        {pt.card.noShowBtn}
                      </button>
                    ) : null}
                    {['pending', 'scheduled'].includes(trial.status) ? (
                      <button
                        type="button"
                        onClick={() => setCancelModal({ trial, reason: '' })}
                        disabled={Boolean(working)}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-[var(--wn-danger)] text-[var(--wn-text-inverse)] text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                      >
                        <XCircle size={16} aria-hidden="true" /> {pt.card.cancelBtn}
                      </button>
                    ) : null}
                  </div>
                </div>

                {activeId === trial._id ? (
                  <AssignPanel
                    trial={trial}
                    teachers={teachers}
                    onCancel={() => setActiveId('')}
                    onDone={() => { setActiveId(''); load(); }}
                  />
                ) : null}
              </div>
            );
          })}

          {pagination.pages > 1 ? (
            <div className="wn-dashboard-surface flex items-center justify-between gap-3 text-sm">
              <span className="text-[var(--wn-text-secondary)]">
                {isRTL
                  ? `صفحة ${pagination.page} من ${pagination.pages} (${pagination.total} طلب)`
                  : `Page ${pagination.page} of ${pagination.pages} (${pagination.total} requests)`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="wn-btn wn-btn--secondary min-h-[40px] disabled:opacity-40"
                >
                  {isRTL ? 'السابق' : 'Previous'}
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.pages || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="wn-btn wn-btn--secondary min-h-[40px] disabled:opacity-40"
                >
                  {isRTL ? 'التالي' : 'Next'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <Modal
        isOpen={Boolean(noShowModal)}
        onClose={() => { if (!isMarkingNoShow) setNoShowModal(null); }}
        title={pt.noShowModal.title}
        disableClose={isMarkingNoShow}
      >
        {noShowModal ? (
          <div className="space-y-4 text-sm text-[var(--wn-text-secondary)]">
            <p>{formatMsg(pt.noShowModal.body, { name: noShowModal.studentName || pt.card.studentFallback })}</p>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
              <button
                type="button"
                disabled={isMarkingNoShow}
                onClick={() => setNoShowModal(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-secondary)] border border-[var(--wn-border)] rounded-lg disabled:opacity-50"
              >
                {pt.noShowModal.cancel}
              </button>
              <button
                type="button"
                disabled={isMarkingNoShow}
                onClick={async () => {
                  const ok = await updateStatus(noShowModal, 'no_show');
                  if (ok) setNoShowModal(null);
                }}
                className="wn-btn wn-btn--primary min-h-[44px] disabled:opacity-50"
              >
                {isMarkingNoShow ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                {pt.noShowModal.confirm}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        isOpen={Boolean(cancelModal)}
        onClose={() => { if (!isCancelling) setCancelModal(null); }}
        title={pt.cancelModal.title}
        disableClose={isCancelling}
      >
        {cancelModal ? (
          <div className="space-y-4 text-sm text-[var(--wn-text-secondary)]">
            <p>{pt.cancelModal.student} <strong>{cancelModal.trial.studentName || dash}</strong></p>
            <div>
              <label htmlFor={cancelReasonId} className="block text-xs font-semibold text-[var(--wn-heading)] mb-1">
                {pt.cancelModal.reasonLabel}
              </label>
              <textarea
                id={cancelReasonId}
                rows={3}
                value={cancelModal.reason}
                disabled={isCancelling}
                onChange={(e) => setCancelModal({ ...cancelModal, reason: e.target.value })}
                className="w-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] rounded-lg p-2.5 text-sm"
                placeholder={pt.cancelModal.reasonPlaceholder}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => setCancelModal(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-secondary)] border border-[var(--wn-border)] rounded-lg disabled:opacity-50"
              >
                {pt.cancelModal.back}
              </button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={async () => {
                  const targetTrial = cancelModal.trial;
                  const reason = cancelModal.reason.trim();
                  const ok = await updateStatus(targetTrial, 'cancelled', reason);
                  if (ok) setCancelModal(null);
                }}
                className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-inverse)] font-medium rounded-lg bg-[var(--wn-danger)] inline-flex items-center gap-2 disabled:opacity-50"
              >
                {isCancelling ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                {isCancelling ? pt.cancelModal.confirming : pt.cancelModal.confirm}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* OPS-11 — convert a trial request into a student account + pending subscription */}
      <Modal
        isOpen={Boolean(convertModal)}
        onClose={() => { if (!converting) { setConvertModal(null); setConvertResult(null); } }}
        title={isRTL ? 'تحويل طلب تجريبي إلى طالب' : 'Convert trial to student'}
        disableClose={converting}
      >
        {convertModal ? (
          <div className="space-y-4 text-sm text-[var(--wn-text-secondary)]">
            {convertResult ? (
              <>
                <div className="rounded-xl border border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] p-3 text-xs space-y-1">
                  <p className="font-bold">
                    {convertResult.createdAccount
                      ? (isRTL ? 'تم إنشاء حساب الطالب بنجاح' : 'Student account created')
                      : (isRTL ? 'تم ربط الطلب بحساب موجود' : 'Linked to an existing account')}
                  </p>
                  <p>{isRTL ? 'الاسم: ' : 'Name: '}{convertResult.student?.name}</p>
                  <p>{isRTL ? 'البريد: ' : 'Email: '}<span dir="ltr">{convertResult.student?.email}</span></p>
                  {convertResult.subscriptionId ? (
                    <p>{isRTL ? 'اشتراك مبدئي بانتظار الدفع: ' : 'Pending subscription: '}<span className="font-mono" dir="ltr">{convertResult.subscriptionId}</span></p>
                  ) : null}
                  {convertResult.guardianUserId ? (
                    <p className="font-semibold">
                      {isRTL ? '✓ تم إنشاء وربط حساب وليّ الأمر بالطفل تلقائياً لمتابعة لوحة الأسرة.' : '✓ Guardian account automatically linked to the child.'}
                    </p>
                  ) : null}
                  <p className="font-semibold">
                    {convertResult.createdAccount
                      ? (isRTL
                        ? 'ملاحظة: رابط واتساب يتضمن رابطاً لمرة واحدة لتعيين كلمة المرور ثم التوجيه لإتمام الاشتراك.'
                        : 'Note: the WhatsApp message includes a single-use password setup link followed by checkout.')
                      : (isRTL
                        ? 'ملاحظة: الطالب يملك حساباً مسبقاً ويمكنه الدخول بكلمة مروره الحالية.'
                        : 'Note: the student already has an account and can sign in with their existing password.')}
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
                  {buildPaymentWhatsAppHref() ? (
                    <a
                      href={buildPaymentWhatsAppHref()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <MessageCircle size={14} aria-hidden="true" />
                      {isRTL ? 'إرسال رابط إتمام الاشتراك عبر واتساب' : 'Send payment link via WhatsApp'}
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => { setConvertModal(null); setConvertResult(null); }}
                    className="min-h-[44px] px-4 rounded-lg border border-[var(--wn-border)] text-xs font-bold"
                  >
                    {isRTL ? 'إغلاق' : 'Close'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  {isRTL
                    ? `سيتم تحويل طلب «${convertModal.trial.studentName}» إلى حساب طالب، مع اشتراك مبدئي بانتظار الدفع.`
                    : `This will convert "${convertModal.trial.studentName}" into a student account with a pending subscription.`}
                </p>

                {convertModal.trial.assessment?.level ? (
                  <div className="rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-3 text-xs space-y-1 text-[var(--wn-heading)]">
                    <strong>{isRTL ? 'توصية تقييم المعلّم بعد الحصة التجريبية:' : 'Teacher assessment recommendation:'}</strong>
                    <p className="m-0">
                      {pt.card.level}: <strong>{convertModal.trial.assessment.level}</strong>
                      {' · '}
                      {pt.card.recommendedTrack}: <strong>{pt.tracks[convertModal.trial.assessment.recommendedTrack] || convertModal.trial.assessment.recommendedTrack}</strong>
                    </p>
                    {convertModal.trial.assessment.notes ? <p className="m-0 text-[var(--wn-text-secondary)]">{convertModal.trial.assessment.notes}</p> : null}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-bold text-[var(--wn-heading)] space-y-1">
                    <span>{isRTL ? 'الباقة' : 'Plan'}</span>
                    <select
                      value={convertPlan}
                      disabled={converting}
                      onChange={(e) => {
                        setConvertPlan(e.target.value);
                        setConvertPack(e.target.value.startsWith('private') ? 4 : 8);
                      }}
                      className="w-full min-h-[44px] rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3 py-2 text-sm"
                    >
                      <option value="focused">{isRTL ? 'الحلقة الجماعية المركّزة' : 'Focused group'}</option>
                      <option value="mini">{isRTL ? 'حلقة الإخوة والثنائية' : 'Siblings & dual'}</option>
                      <option value="private">{isRTL ? 'الفردية (1-on-1)' : 'Private 1-on-1'}</option>
                      <option value="private_intensive">{isRTL ? 'الفردية المكثّفة / الإجازة' : 'Intensive / Ijazah'}</option>
                    </select>
                  </label>
                  <label className="block text-xs font-bold text-[var(--wn-heading)] space-y-1">
                    <span>{isRTL ? 'عدد الحصص' : 'Sessions'}</span>
                    <select
                      value={convertPack}
                      disabled={converting}
                      onChange={(e) => setConvertPack(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3 py-2 text-sm"
                    >
                      {(convertPlan.startsWith('private') ? [4, 8, 12, 24] : [8, 12, 24]).map((pack) => (
                        <option key={pack} value={pack}>{pack}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
                  <button
                    type="button"
                    disabled={converting}
                    onClick={() => setConvertModal(null)}
                    className="min-h-[44px] px-4 rounded-lg border border-[var(--wn-border)] text-xs font-bold disabled:opacity-50"
                  >
                    {isRTL ? 'تراجع' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={converting}
                    onClick={submitConvert}
                    className="min-h-[44px] px-4 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {converting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
                    {isRTL ? 'تحويل الآن' : 'Convert now'}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </Modal>
    </AdminDashboardShell>
  );
}
