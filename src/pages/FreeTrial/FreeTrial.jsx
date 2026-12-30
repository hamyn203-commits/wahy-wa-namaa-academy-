import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Baby,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Gift,
  Globe,
  HeartHandshake,
  Loader2,
  MessageCircle,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import LocalizedLink from '../../components/LocalizedLink';
import SEOHead from '../../components/SEOHead';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import TeacherPortfolioModal from './TeacherPortfolioModal';
import { useI18n } from '../../i18n';
import { useMarket } from '../../context/MarketProvider';
import { formatRegionalMoney } from '../../lib/regionalPricing';
import { intentPayload, readTrialIntent } from './trialIntent';
import { clearTrialJourney, mergeTrialJourney, readTrialJourney } from '../../lib/trialJourney';
import { getStoredAttribution, getVisitorIdentity, trackIntent } from '../../lib/analytics';
import { openWhatsAppCta } from '../../lib/whatsapp';
import { dialCodeForCountry } from '../../lib/countryDialCodes';
import { createMetaEventId, readMetaBrowserIds, trackMetaEvent } from '../../lib/metaPixel';
import { resolveIntlLocale } from '../../lib/locale';
import { teacherPublicImage } from '../../lib/teacherMedia';
import { prefetchTeacherBundle } from '../../lib/teacherProfileCache';
import api from '../../lib/api';
import '../../styles/public-experience.css';
import './free-trial.css';

const RESUME_STORAGE_KEY = 'wn_trial_resume_v1';
const RESUME_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CHILDREN_IN_REQUEST = 5;

const RELATIONS = [
  {
    id: 'self_male',
    icon: UserRound,
    ar: 'لنفسي (رجل)',
    en: 'For myself (man)',
    subAr: 'تلاوة أو حفظ مع معلّم متقن (ويمكن إضافة أطفالك)',
    subEn: 'Study with a male tutor (optional children too)',
  },
  {
    id: 'self_female',
    icon: HeartHandshake,
    ar: 'لنفسي (سيدة)',
    en: 'For myself (woman)',
    subAr: 'قسم السيدات — معلمات فقط (ويمكن إضافة أطفالك)',
    subEn: 'Women’s section — female tutors (optional children too)',
  },
  {
    id: 'child',
    icon: Baby,
    ar: 'لطفلي / لأطفالي',
    en: 'For my child / children',
    subAr: 'طفل واحد أو عدة إخوة (ويمكن إضافة نفسك معهم)',
    subEn: '1 or more children (optional parent lesson too)',
  },
  {
    id: 'parent_gift',
    icon: Gift,
    ar: 'هدية برّ الوالدين',
    en: 'Parents gift',
    subAr: 'ننسّق معك ويدخل الوالدان بضغطة واحدة',
    subEn: 'We coordinate with you; 1-tap entry for parents',
  },
];

const TRACKS = [
  { id: 'assessment', ar: 'أحتاج إلى تحديد المستوى (الأنسب للبداية)', en: 'Help me find my level (recommended)' },
  { id: 'memorization', ar: 'الحفظ والمراجعة', en: 'Memorization & revision' },
  { id: 'tajweed', ar: 'التلاوة والتجويد', en: 'Recitation & Tajweed' },
  { id: 'foundation', ar: 'تأسيس القراءة', en: 'Reading foundations' },
  { id: 'ijaza', ar: 'الإجازة بالسند', en: 'Sanad Ijazah' },
];

const CHILD_TRACK_SHORT = [
  { id: '', ar: 'نفس المسار العام', en: 'Same main track' },
  { id: 'foundation', ar: 'تأسيس القراءة', en: 'Reading foundations' },
  { id: 'memorization', ar: 'الحفظ والمراجعة', en: 'Memorization' },
  { id: 'tajweed', ar: 'التلاوة والتجويد', en: 'Tajweed' },
  { id: 'assessment', ar: 'تحديد المستوى', en: 'Assessment' },
];

const TIME_PERIODS = [
  { id: 'morning', ar: 'صباحاً', en: 'Morning', rangeAr: '9 ص – 12 م', rangeEn: '9am–12pm', hours: ['09:00', '10:00', '11:00'] },
  { id: 'noon', ar: 'ظهراً', en: 'Midday', rangeAr: '12 م – 3 م', rangeEn: '12pm–3pm', hours: ['12:00', '13:00', '14:00'] },
  { id: 'afternoon', ar: 'عصراً', en: 'Afternoon', rangeAr: '3 م – 6 م', rangeEn: '3pm–6pm', hours: ['15:00', '16:00', '17:00'] },
  { id: 'evening', ar: 'مساءً', en: 'Evening', rangeAr: '6 م – 9 م', rangeEn: '6pm–9pm', hours: ['18:00', '19:00', '20:00'] },
  { id: 'night', ar: 'ليلاً', en: 'Night', rangeAr: '9 م – 11 م', rangeEn: '9pm–11pm', hours: ['21:00', '22:00'] },
  { id: 'flexible', ar: 'وقت مرن', en: 'Flexible', rangeAr: 'حسب التوافر', rangeEn: 'Any open time', hours: [] },
];

const AUDIENCE_TO_RELATION = {
  men: 'self_male',
  women: 'self_female',
  kids: 'child',
  gift: 'parent_gift',
  parents: 'parent_gift',
};

let childSeq = 1;
function createChildEntry() {
  childSeq += 1;
  return {
    uid: `child-${childSeq}`,
    name: '',
    age: '',
    gender: '',
    track: '',
    preferredTeacherGender: 'any',
    guardianMaleTeacherConsent: false,
  };
}

function resolveChildTeacherGender(child) {
  const ageNum = Number(child.age);
  const girlTenPlus = child.gender === 'female' && Number.isInteger(ageNum) && ageNum >= 10;
  if (girlTenPlus) {
    return child.guardianMaleTeacherConsent ? 'male' : 'female';
  }
  return child.preferredTeacherGender || (child.gender === 'female' ? 'female' : 'any');
}

function makeTrialReference() {
  return `WAHY-TR-${Math.floor(100000 + Math.random() * 900000)}`;
}

function dateKeyInZone(value, zone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(value));
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return '';
  }
}

function buildUpcomingDays(intlLocale, isRTL) {
  const days = [];
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const weekday = d.toLocaleDateString(intlLocale, { weekday: 'long' });
    const shortDate = d.toLocaleDateString(intlLocale, { day: 'numeric', month: 'short' });
    const label = i === 0
      ? (isRTL ? 'اليوم' : 'Today')
      : i === 1
        ? (isRTL ? 'غداً' : 'Tomorrow')
        : weekday;
    days.push({ iso, label, shortDate, weekday });
  }
  return days;
}

function formatHourLabel(hour24, isRTL) {
  const [hStr, mStr = '00'] = String(hour24 || '').split(':');
  const h = Number(hStr);
  if (!Number.isFinite(h)) return hour24;
  const suffix = isRTL ? (h >= 12 ? 'م' : 'ص') : (h >= 12 ? 'PM' : 'AM');
  const h12 = h % 12 || 12;
  return `${h12}:${mStr} ${suffix}`;
}

function resolveTeacherGender(teacher) {
  const raw = String(
    teacher?.personalInfo?.gender
    || teacher?.user?.gender
    || teacher?.gender
    || '',
  ).toLowerCase();
  if (raw === 'female' || raw === 'women') return 'female';
  if (raw === 'male' || raw === 'men') return 'male';
  const specs = teacher?.quranInfo?.specializations;
  if (Array.isArray(specs) && specs.includes('women')) return 'female';
  return 'unknown';
}

function teacherIsIjazahCertified(teacher) {
  if (!teacher || typeof teacher !== 'object') return false;
  if (teacher.documents?.ijazatAvailable === true) return true;
  if (teacher.quranInfo?.ijazatAvailable === true) return true;
  const specs = teacher.quranInfo?.specializations;
  return Array.isArray(specs) && specs.includes('ijaza');
}

function scoreTeacherRelevance(teacher, { relation, track }) {
  const specs = Array.isArray(teacher?.quranInfo?.specializations) ? teacher.quranInfo.specializations : [];
  let score = 0;
  if (relation === 'child' && specs.includes('children')) score += 4;
  if (relation === 'self_female' && specs.includes('women')) score += 4;
  if (relation === 'self_male' && specs.includes('adults')) score += 3;
  if (track === 'ijaza' && teacherIsIjazahCertified(teacher)) score += 6;
  if (track === 'tajweed' && specs.includes('tajweed')) score += 4;
  if (track === 'foundation' && specs.includes('children')) score += 3;
  score += Number(teacher?.rating?.average || 0) * 0.4;
  return score;
}

function readResumeSession() {
  try {
    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.trialId || !parsed?.completionToken || !parsed?.referenceNumber) return null;
    if (Date.now() - Number(parsed.savedAt || 0) > RESUME_TTL_MS) {
      window.sessionStorage.removeItem(RESUME_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeResumeSession(payload) {
  try {
    if (!payload) {
      window.sessionStorage.removeItem(RESUME_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify({
      trialId: payload.trialId,
      completionToken: payload.completionToken,
      referenceNumber: payload.referenceNumber,
      beneficiaryRelation: payload.beneficiaryRelation || '',
      track: payload.track || 'assessment',
      savedAt: Date.now(),
    }));
  } catch { /* ignore storage errors */ }
}

export default function FreeTrial() {
  const [searchParams] = useSearchParams();
  return <TrialFlow key={searchParams.toString()} searchParams={searchParams} />;
}

function TrialFlow({ searchParams }) {
  const { locale, isRTL } = useI18n();
  const intlLocale = resolveIntlLocale(locale);
  const { regionalPricing } = useMarket();

  // Merge persisted journey context with explicit URL search params (URL always wins)
  const mergedParams = useMemo(() => {
    const saved = readTrialJourney();
    const combined = new URLSearchParams();
    Object.entries(saved).forEach(([k, v]) => {
      if (v) combined.set(k, v);
    });
    searchParams.forEach((v, k) => {
      if (v) combined.set(k, v);
    });
    return combined;
  }, [searchParams]);

  const intent = readTrialIntent(mergedParams, regionalPricing);
  const [skipPlan, setSkipPlan] = useState(false);
  const [skipTeacher, setSkipTeacher] = useState(false);
  const plan = skipPlan ? null : intent.plan;
  const initialTeacherPref = skipTeacher ? '' : (intent.teacherPreference || '');

  const presetRelation = AUDIENCE_TO_RELATION[String(mergedParams.get('audience') || '').toLowerCase()]
    || (['self_male', 'self_female', 'child', 'parent_gift'].includes(mergedParams.get('relation'))
      ? mergedParams.get('relation')
      : intent.plan?.id === 'mini'
        ? 'child'
        : intent.plan?.section === 'ladies' ? 'self_female' : '');
  const rawTrackParam = String(mergedParams.get('program') || mergedParams.get('track') || '').trim();
  const normalizedTrackParam = rawTrackParam === 'ijazah' ? 'ijaza' : rawTrackParam;
  const presetSlotIso = String(mergedParams.get('slot') || '').trim();
  const presetModeParam = String(mergedParams.get('mode') || '').trim();
  const presetLearnersCount = Math.min(MAX_CHILDREN_IN_REQUEST, Math.max(1, Number(mergedParams.get('learners') || intent.plan?.learners || 1) || 1));

  const localTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo';
    } catch {
      return 'Africa/Cairo';
    }
  }, []);

  const upcomingDays = useMemo(() => buildUpcomingDays(intlLocale, isRTL), [intlLocale, isRTL]);
  const ArrowNext = isRTL ? ArrowLeft : ArrowRight;
  const ArrowBack = isRTL ? ArrowRight : ArrowLeft;
  const formTopRef = useRef(null);

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [capturedLead, setCapturedLead] = useState(null);
  const [resumeCandidate, setResumeCandidate] = useState(() => readResumeSession());
  const [completedSchedule, setCompletedSchedule] = useState(false);
  const [directTeacherAssigned, setDirectTeacherAssigned] = useState(false);

  // Step 3 compatible tutors, portfolio modal, real teacher slots & negotiation chat
  const [tutors, setTutors] = useState([]);
  const [tutorsLoading, setTutorsLoading] = useState(false);
  const [selectedTeacherId, setSelectedTeacherId] = useState(initialTeacherPref);
  const [portfolioTeacher, setPortfolioTeacher] = useState(null);
  const [teacherSlots, setTeacherSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlotDay, setSelectedSlotDay] = useState('');
  const [selectedSlotIso, setSelectedSlotIso] = useState(presetSlotIso);
  const [scheduleMode, setScheduleMode] = useState(() => {
    if (presetModeParam === 'negotiate') return 'negotiate_with_teacher';
    if (presetSlotIso && initialTeacherPref) return 'teacher_slot';
    return 'academy_match';
  });
  const [negotiationMessage, setNegotiationMessage] = useState('');
  const [negotiationThread, setNegotiationThread] = useState([]);
  const [followUpText, setFollowUpText] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);

  // Multi-child & Parent+Children state — auto-initialized from calculator/plans learners count!
  const [children, setChildren] = useState(() => {
    const initialCount = (presetRelation === 'child' || intent.plan?.id === 'mini') && presetLearnersCount > 1
      ? presetLearnersCount
      : 1;
    return Array.from({ length: initialCount }, () => createChildEntry());
  });
  const [includeChildrenWithSelf, setIncludeChildrenWithSelf] = useState(false);
  const [includeParentWithChild, setIncludeParentWithChild] = useState(false);
  const [parentSelfGender, setParentSelfGender] = useState('male');
  const [parentSelfTrack, setParentSelfTrack] = useState('');
  const [familyStudyMode, setFamilyStudyMode] = useState(intent.plan?.id === 'mini' ? 'shared_siblings' : 'separate');

  const [form, setForm] = useState({
    beneficiaryRelation: presetRelation,
    track: TRACKS.some((item) => item.id === normalizedTrackParam) ? normalizedTrackParam : 'assessment',
    giftRecipientRelation: intent.plan?.section === 'ladies' ? 'mother' : 'father',
    wantsGiftCard: true,
    studentName: '',
    guardianName: '',
    dialEdited: false,
    countryCode: '+20',
    whatsapp: '',
    companyWebsite: '',
    preferredDay: presetSlotIso ? dateKeyInZone(presetSlotIso, localTimezone) : (upcomingDays[1]?.iso || ''),
    preferredPeriod: 'evening',
    preferredTimeExact: '',
    learnerNote: '',
  });

  const isChild = form.beneficiaryRelation === 'child';
  const isGift = form.beneficiaryRelation === 'parent_gift';
  const isSelf = form.beneficiaryRelation === 'self_male' || form.beneficiaryRelation === 'self_female';
  const hasChildrenList = isChild || (isSelf && includeChildrenWithSelf);
  const hasParentAlso = isChild && includeParentWithChild;
  const activeChildren = useMemo(
    () => (hasChildrenList ? children : []),
    [hasChildrenList, children],
  );

  const totalLearners = isChild
    ? activeChildren.length + (hasParentAlso ? 1 : 0)
    : isSelf
      ? 1 + (includeChildrenWithSelf ? activeChildren.length : 0)
      : 1;
  const isFamilyBooking = totalLearners > 1;

  const primaryTeacherGender = useMemo(() => {
    if (form.beneficiaryRelation === 'self_female' || (isGift && form.giftRecipientRelation === 'mother')) {
      return 'female';
    }
    if (form.beneficiaryRelation === 'self_male' || (isGift && form.giftRecipientRelation === 'father')) {
      return 'male';
    }
    if (isChild && activeChildren[0]) {
      return resolveChildTeacherGender(activeChildren[0]);
    }
    return 'any';
  }, [form.beneficiaryRelation, form.giftRecipientRelation, isGift, isChild, activeChildren]);

  const needsMultipleTutors = useMemo(() => {
    if (!isFamilyBooking) return false;
    if (familyStudyMode === 'separate' || hasParentAlso || includeChildrenWithSelf) return true;
    const reqGenders = new Set(
      activeChildren.map((ch) => resolveChildTeacherGender(ch)).filter((g) => g !== 'any')
    );
    return reqGenders.size > 1;
  }, [isFamilyBooking, familyStudyMode, hasParentAlso, includeChildrenWithSelf, activeChildren]);

  useEffect(() => {
    let active = true;
    api.get('/api/system/geo')
      .then((geo) => {
        if (!active) return;
        const dial = geo?.dialCode || dialCodeForCountry(geo?.countryCode);
        setForm((current) => current.dialEdited ? current : { ...current, countryCode: dial || current.countryCode });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // Load safeguarding-compatible & track-ranked tutors when entering Step 3
  useEffect(() => {
    if (step !== 3) return undefined;
    let active = true;
    setTutorsLoading(true);
    const genderQuery = primaryTeacherGender === 'female'
      ? 'gender=female&'
      : primaryTeacherGender === 'male'
        ? 'gender=male&'
        : '';
    const ijazahQuery = form.track === 'ijaza' ? 'ijazahOnly=true&' : '';
    fetch(`/api/teachers?${genderQuery}${ijazahQuery}limit=12&sortBy=rating&sortOrder=desc`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        const rawList = Array.isArray(data?.teachers) ? data.teachers : [];
        const filtered = rawList.filter((tc) => {
          const tGender = resolveTeacherGender(tc);
          if (primaryTeacherGender === 'female' && tGender && tGender !== 'female') return false;
          if (primaryTeacherGender === 'male' && tGender && tGender !== 'male') return false;
          if (form.track === 'ijaza' && !teacherIsIjazahCertified(tc)) return false;
          return true;
        });
        filtered.sort((a, b) => {
          if (selectedTeacherId) {
            if (String(a._id) === selectedTeacherId) return -1;
            if (String(b._id) === selectedTeacherId) return 1;
          }
          return scoreTeacherRelevance(b, { relation: form.beneficiaryRelation, track: form.track })
            - scoreTeacherRelevance(a, { relation: form.beneficiaryRelation, track: form.track });
        });
        setTutors(filtered.slice(0, 4));
      })
      .catch(() => {
        if (active) setTutors([]);
      })
      .finally(() => {
        if (active) setTutorsLoading(false);
      });
    return () => { active = false; };
  }, [step, primaryTeacherGender, form.beneficiaryRelation, form.track, selectedTeacherId]);

  // Load real open slots from teacher's schedule whenever a tutor is selected in Step 3
  useEffect(() => {
    if (step !== 3 || !selectedTeacherId) {
      setTeacherSlots([]);
      setSlotsLoading(false);
      return undefined;
    }
    let active = true;
    setSlotsLoading(true);
    api.get(`/api/sessions/available-slots/${encodeURIComponent(selectedTeacherId)}?days=14&duration=30`)
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.slots) ? res.slots : [];
        setTeacherSlots(list);
      })
      .catch(() => {
        if (active) setTeacherSlots([]);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => { active = false; };
  }, [step, selectedTeacherId]);

  // Group real teacher slots by local calendar day
  const groupedTeacherDays = useMemo(() => {
    if (!teacherSlots.length) return [];
    const map = new Map();
    for (const slot of teacherSlots) {
      const key = dateKeyInZone(slot.startsAt, localTimezone);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(slot);
    }
    return Array.from(map.entries()).slice(0, 6).map(([dayKey, slots]) => ({
      dayKey,
      slots: slots.slice(0, 10),
    }));
  }, [teacherSlots, localTimezone]);

  const activeTeacherDayKey = groupedTeacherDays.some((item) => item.dayKey === selectedSlotDay)
    ? selectedSlotDay
    : (selectedSlotIso ? dateKeyInZone(selectedSlotIso, localTimezone) : (groupedTeacherDays[0]?.dayKey || ''));
  const activeTeacherDaySlots = groupedTeacherDays.find((item) => item.dayKey === activeTeacherDayKey)?.slots || [];

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));

  const updateChild = (uid, patch) => {
    setChildren((list) => list.map((ch) => (ch.uid === uid ? { ...ch, ...patch } : ch)));
  };

  const addChild = () => {
    if (children.length >= MAX_CHILDREN_IN_REQUEST) return;
    setChildren((list) => [...list, createChildEntry()]);
  };

  const removeChild = (uid) => {
    setChildren((list) => (list.length <= 1 ? list : list.filter((ch) => ch.uid !== uid)));
  };

  const scrollToFormTop = () => {
    formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleChooseTutor = (tid) => {
    if (String(selectedTeacherId) === String(tid)) {
      setSelectedTeacherId('');
      setSelectedSlotIso('');
      setScheduleMode('academy_match');
      return;
    }
    setSelectedTeacherId(String(tid));
    setSelectedSlotIso('');
    setSelectedSlotDay('');
    setScheduleMode('teacher_slot');
  };

  const handleChooseTutorAndSlot = (tid, slotIso) => {
    setSelectedTeacherId(String(tid));
    setSelectedSlotIso(slotIso);
    const dayKey = dateKeyInZone(slotIso, localTimezone);
    setSelectedSlotDay(dayKey);
    const dt = new Date(slotIso);
    const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    update({ preferredDay: dayKey, preferredTimeExact: hhmm });
    setScheduleMode('teacher_slot');
  };

  const handleStartNegotiation = (tid) => {
    if (tid) setSelectedTeacherId(String(tid));
    setSelectedSlotIso('');
    setScheduleMode('negotiate_with_teacher');
  };

  const learnerRoster = useMemo(() => {
    const items = [];
    if (isSelf) {
      items.push({
        key: 'self-adult',
        label: form.studentName.trim() || (form.beneficiaryRelation === 'self_female' ? (isRTL ? 'لنفسي (سيدة)' : 'Myself (woman)') : (isRTL ? 'لنفسي (رجل)' : 'Myself (man)')),
        meta: TRACKS.find((tr) => tr.id === form.track)?.[isRTL ? 'ar' : 'en'] || '',
      });
    }
    if (hasChildrenList) {
      activeChildren.forEach((ch, idx) => {
        const gLabel = ch.gender === 'female' ? (isRTL ? 'بنت' : 'Girl') : ch.gender === 'male' ? (isRTL ? 'ولد' : 'Boy') : '';
        const ageLabel = ch.age ? (isRTL ? `${ch.age} سنة` : `${ch.age} yrs`) : '';
        const trId = ch.track || form.track;
        const trLabel = TRACKS.find((tr) => tr.id === trId)?.[isRTL ? 'ar' : 'en'] || '';
        items.push({
          key: ch.uid,
          label: ch.name.trim() || (isRTL ? `الطفل ${idx + 1}` : `Child ${idx + 1}`),
          meta: [gLabel, ageLabel, trLabel].filter(Boolean).join(' · '),
        });
      });
    }
    if (hasParentAlso) {
      const pTrackId = parentSelfTrack || form.track;
      const pTrack = TRACKS.find((tr) => tr.id === pTrackId)?.[isRTL ? 'ar' : 'en'] || '';
      items.push({
        key: 'parent-extra',
        label: form.guardianName.trim() || (parentSelfGender === 'female' ? (isRTL ? 'الأم (سيدة)' : 'Mother') : (isRTL ? 'الأب (رجل)' : 'Father')),
        meta: [parentSelfGender === 'female' ? (isRTL ? 'قسم السيدات' : 'Women') : (isRTL ? 'قسم الرجال' : 'Men'), pTrack].filter(Boolean).join(' · '),
      });
    }
    if (isGift) {
      items.push({
        key: 'gift-parent',
        label: form.studentName.trim() || (form.giftRecipientRelation === 'mother' ? (isRTL ? 'الوالدة الكريمة' : 'Mother') : (isRTL ? 'الوالد الكريم' : 'Father')),
        meta: TRACKS.find((tr) => tr.id === form.track)?.[isRTL ? 'ar' : 'en'] || '',
      });
    }
    return items;
  }, [isSelf, hasChildrenList, hasParentAlso, isGift, form.studentName, form.guardianName, form.beneficiaryRelation, form.giftRecipientRelation, form.track, activeChildren, parentSelfGender, parentSelfTrack, isRTL]);

  const handleStep1Next = (event) => {
    event.preventDefault();
    setError('');
    if (!form.beneficiaryRelation) {
      setError(isRTL ? 'اختر لمن الحصّة أولاً' : 'Choose who the lesson is for first');
      return;
    }
    if (hasChildrenList) {
      for (let i = 0; i < activeChildren.length; i += 1) {
        const ch = activeChildren[i];
        const ageNum = Number(ch.age);
        const childLabel = activeChildren.length > 1
          ? (isRTL ? `الطفل ${i + 1}` : `child #${i + 1}`)
          : (isRTL ? 'الطفل' : 'the child');
        if (!(Number.isInteger(ageNum) && ageNum >= 4 && ageNum <= 17)) {
          setError(isRTL ? `أدخل عمر ${childLabel} بين 4 و 17 سنة` : `Enter age between 4 and 17 for ${childLabel}`);
          return;
        }
        if (!ch.gender) {
          setError(isRTL ? `حدّد جنس ${childLabel} لاختيار الحلقة المناسبة` : `Select gender for ${childLabel}`);
          return;
        }
      }
    }
    mergeTrialJourney({
      audience: form.beneficiaryRelation === 'self_female' ? 'women' : form.beneficiaryRelation === 'self_male' ? 'men' : form.beneficiaryRelation === 'child' ? 'kids' : 'gift',
      program: form.track,
      learners: totalLearners,
    });
    trackIntent('trial_step1_completed', {
      relation: form.beneficiaryRelation,
      track: form.track,
      learnersCount: totalLearners,
    });
    setStep(2);
    scrollToFormTop();
  };

  // Step 2: Guaranteed DB capture (saves contact_captured lead immediately)
  const handleStep2Capture = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');

    if ((isSelf || isGift) && form.studentName.trim().length < 2) {
      setError(isRTL ? 'أدخل الاسم بشكل واضح' : 'Please enter the learner’s name');
      return;
    }
    if (isGift && form.guardianName.trim().length < 2) {
      setError(isRTL ? 'أدخل اسم مُقدّم الهدية بشكل مستقل' : 'Please enter the gift giver’s name');
      return;
    }
    if (isChild && form.guardianName.trim().length < 2) {
      setError(isRTL ? 'أدخل اسم وليّ الأمر' : 'Please enter the guardian’s name');
      return;
    }
    if (hasChildrenList) {
      for (let i = 0; i < activeChildren.length; i += 1) {
        const ch = activeChildren[i];
        if (ch.name.trim().length < 2) {
          const label = activeChildren.length > 1
            ? (isRTL ? `اسم الطفل ${i + 1}` : `name for child #${i + 1}`)
            : (isRTL ? 'اسم الطفل' : 'the child’s name');
          setError(isRTL ? `أدخل ${label}` : `Please enter ${label}`);
          return;
        }
      }
    }
    if (!/^\+?\d{1,4}$/.test(form.countryCode.trim()) || form.whatsapp.replace(/\D/g, '').length < 6) {
      setError(isRTL ? 'راجع مفتاح الدولة ورقم الواتساب' : 'Please check your country code and WhatsApp number');
      return;
    }

    let primaryPayload;
    const additionalLearners = [];

    if (isChild) {
      const first = activeChildren[0];
      const firstAge = Number(first.age);
      const firstGirl10 = first.gender === 'female' && firstAge >= 10;
      primaryPayload = {
        studentName: first.name.trim(),
        guardianName: form.guardianName.trim(),
        beneficiaryRelation: 'child',
        age: firstAge,
        gender: first.gender,
        track: first.track || form.track,
        preferredTrack: first.track || form.track,
        preferredTeacherGender: resolveChildTeacherGender(first),
        guardianMaleTeacherConsent: firstGirl10 ? Boolean(first.guardianMaleTeacherConsent) : false,
      };
      activeChildren.slice(1).forEach((ch) => {
        const cAge = Number(ch.age);
        const cGirl10 = ch.gender === 'female' && cAge >= 10;
        additionalLearners.push({
          name: ch.name.trim(),
          relation: 'child',
          age: cAge,
          gender: ch.gender,
          learningGoal: ch.track || form.track,
          preferredTeacherGender: resolveChildTeacherGender(ch),
          guardianMaleTeacherConsent: cGirl10 ? Boolean(ch.guardianMaleTeacherConsent) : false,
        });
      });
      if (hasParentAlso) {
        additionalLearners.push({
          name: form.guardianName.trim(),
          relation: parentSelfGender === 'female' ? 'self_female' : 'self_male',
          age: 30,
          gender: parentSelfGender,
          learningGoal: parentSelfTrack || form.track,
          preferredTeacherGender: parentSelfGender,
          guardianMaleTeacherConsent: false,
        });
      }
    } else if (isSelf) {
      primaryPayload = {
        studentName: form.studentName.trim(),
        guardianName: includeChildrenWithSelf ? form.studentName.trim() : undefined,
        beneficiaryRelation: form.beneficiaryRelation,
        gender: form.beneficiaryRelation === 'self_female' ? 'female' : 'male',
        track: form.track,
        preferredTrack: form.track,
        preferredTeacherGender: form.beneficiaryRelation === 'self_female' ? 'female' : 'male',
        guardianMaleTeacherConsent: false,
      };
      if (includeChildrenWithSelf) {
        activeChildren.forEach((ch) => {
          const cAge = Number(ch.age);
          const cGirl10 = ch.gender === 'female' && cAge >= 10;
          additionalLearners.push({
            name: ch.name.trim(),
            relation: 'child',
            age: cAge,
            gender: ch.gender,
            learningGoal: ch.track || form.track,
            preferredTeacherGender: resolveChildTeacherGender(ch),
            guardianMaleTeacherConsent: cGirl10 ? Boolean(ch.guardianMaleTeacherConsent) : false,
          });
        });
      }
    } else {
      primaryPayload = {
        studentName: form.studentName.trim(),
        guardianName: form.guardianName.trim(),
        beneficiaryRelation: 'parent_gift',
        giftRecipientRelation: form.giftRecipientRelation,
        wantsGiftCard: form.wantsGiftCard,
        gender: form.giftRecipientRelation === 'mother' ? 'female' : 'male',
        track: form.track,
        preferredTrack: form.track,
        preferredTeacherGender: form.giftRecipientRelation === 'mother' ? 'female' : 'male',
        guardianMaleTeacherConsent: false,
      };
    }

    setSubmitting(true);
    const attribution = getStoredAttribution() || {};
    const eventId = createMetaEventId();
    const browserIds = readMetaBrowserIds();

    try {
      const response = await api.post('/api/trials', {
        bookingStage: 'contact_captured',
        ...primaryPayload,
        additionalLearners,
        familyStudyMode: additionalLearners.length > 0 ? familyStudyMode : '',
        whatsapp: `+${form.countryCode.replace(/\D/g, '')}${form.whatsapp.replace(/\D/g, '').replace(/^0+/, '')}`,
        countryCode: form.countryCode,
        preferredTimezone: localTimezone,
        ...intentPayload(plan, selectedTeacherId || initialTeacherPref || null),
        referralSlug: String(mergedParams.get('referralSlug') || mergedParams.get('ref') || '').trim().toLowerCase(),
        referralCode: String(mergedParams.get('ref') || mergedParams.get('referralCode') || '').trim().toUpperCase(),
        companyWebsite: form.companyWebsite,
        utm_source: attribution.source || '',
        utm_medium: attribution.medium || '',
        utm_campaign: attribution.campaign || '',
        utm_content: attribution.content || '',
        fbclid: attribution.clickIdType === 'fbclid' ? attribution.clickIdValue : '',
        ttclid: attribution.clickIdType === 'ttclid' ? attribution.clickIdValue : '',
        gclid: attribution.clickIdType === 'gclid' ? attribution.clickIdValue : '',
        metaEventId: eventId,
        eventSourceUrl: window.location.href,
        fbp: browserIds.fbp,
        fbc: browserIds.fbc,
        locale,
        ...getVisitorIdentity(),
      });

      const lead = {
        trialId: response?.trialId || response?.trial?._id || '',
        referenceNumber: response?.referenceNumber || response?.trial?.referenceNumber || makeTrialReference(),
        completionToken: response?.completionToken || '',
      };

      if (!capturedLead?.trialId && !response?.resumed) {
        trackMetaEvent('Lead', { content_name: form.track }, eventId);
      }

      setCapturedLead(lead);
      setResumeCandidate(null);
      writeResumeSession({
        ...lead,
        beneficiaryRelation: form.beneficiaryRelation,
        track: form.track,
      });
      setStep(3);
      scrollToFormTop();
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذّر حفظ بياناتك الآن، حاول مرة أخرى' : 'Could not save your request right now'));
    } finally {
      setSubmitting(false);
    }
  };

  // Step 3: Complete schedule (Direct Teacher Slot OR Negotiation Chat OR Academy Match)
  const handleStep3Complete = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');

    const effectiveMode = selectedTeacherId
      ? (scheduleMode === 'negotiate_with_teacher'
          ? 'negotiate_with_teacher'
          : (selectedSlotIso && !needsMultipleTutors ? 'teacher_slot' : 'academy_match'))
      : 'academy_match';

    if (effectiveMode === 'negotiate_with_teacher' && negotiationMessage.trim().length < 3) {
      setError(isRTL ? 'اكتب رسالة قصيرة للمعلّم بالموعد البديل المناسب لك' : 'Please write a short message with your proposed time for the tutor');
      return;
    }

    if (!capturedLead?.trialId || !capturedLead?.completionToken) {
      setCompletedSchedule(false);
      setStep('success');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.patch(`/api/trials/${encodeURIComponent(capturedLead.trialId)}/preferences`, {
        completionToken: capturedLead.completionToken,
        scheduleMode: effectiveMode,
        requestedSlotIso: effectiveMode === 'teacher_slot' ? selectedSlotIso : undefined,
        preferredDay: form.preferredDay || 'flexible',
        preferredPeriod: form.preferredPeriod,
        preferredTimeExact: form.preferredTimeExact,
        preferredTimezone: localTimezone,
        teacherPreference: selectedTeacherId || '',
        learnerNote: form.learnerNote.trim(),
        negotiationMessage: effectiveMode === 'negotiate_with_teacher' ? negotiationMessage.trim() : '',
      });
      writeResumeSession(null);
      clearTrialJourney();
      setDirectTeacherAssigned(Boolean(res?.directTeacherAssigned));
      setNegotiationThread(Array.isArray(res?.trial?.negotiationMessages) ? res.trial.negotiationMessages : []);
      setScheduleMode(effectiveMode);
      setCompletedSchedule(true);
      setStep('success');
      scrollToFormTop();
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذّر حفظ الموعد المختار الآن' : 'Could not save your schedule preference'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendFollowUpMessage = async (event) => {
    event.preventDefault();
    if (sendingFollowUp || !capturedLead?.trialId || !capturedLead?.completionToken) return;
    const text = followUpText.trim();
    if (text.length < 2) return;
    setSendingFollowUp(true);
    setError('');
    try {
      const res = await api.post(`/api/trials/${encodeURIComponent(capturedLead.trialId)}/negotiate`, {
        completionToken: capturedLead.completionToken,
        text,
        proposedDay: form.preferredDay,
        proposedTime: form.preferredTimeExact || form.preferredPeriod,
      });
      if (Array.isArray(res?.negotiationMessages)) {
        setNegotiationThread(res.negotiationMessages);
      }
      setFollowUpText('');
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذّر إرسال الرسالة الآن' : 'Could not send message'));
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handleSkipStep3 = () => {
    writeResumeSession(null);
    clearTrialJourney();
    setCompletedSchedule(false);
    setStep('success');
    scrollToFormTop();
  };

  const handleResumePrevious = () => {
    if (!resumeCandidate) return;
    setCapturedLead({
      trialId: resumeCandidate.trialId,
      referenceNumber: resumeCandidate.referenceNumber,
      completionToken: resumeCandidate.completionToken,
    });
    if (resumeCandidate.beneficiaryRelation && !form.beneficiaryRelation) {
      update({
        beneficiaryRelation: resumeCandidate.beneficiaryRelation,
        track: resumeCandidate.track || form.track,
      });
    }
    setResumeCandidate(null);
    setStep(3);
  };

  const handleAddAnotherBooking = () => {
    setError('');
    setCopied(false);
    setCapturedLead(null);
    setCompletedSchedule(false);
    setDirectTeacherAssigned(false);
    setNegotiationThread([]);
    setNegotiationMessage('');
    setSelectedTeacherId('');
    setSelectedSlotIso('');
    setScheduleMode('academy_match');
    setChildren([createChildEntry()]);
    setIncludeParentWithChild(false);
    setIncludeChildrenWithSelf(false);
    writeResumeSession(null);
    clearTrialJourney();
    setForm((current) => ({
      ...current,
      beneficiaryRelation: 'child',
      studentName: '',
      preferredTimeExact: '',
      learnerNote: '',
    }));
    setStep(1);
    scrollToFormTop();
  };

  const selectedRelationObj = RELATIONS.find((r) => r.id === form.beneficiaryRelation);
  const selectedTrackObj = TRACKS.find((item) => item.id === form.track);
  const selectedPeriodObj = TIME_PERIODS.find((p) => p.id === form.preferredPeriod) || TIME_PERIODS[3];
  const selectedDayObj = upcomingDays.find((d) => d.iso === form.preferredDay);
  const selectedTutorObj = tutors.find((tc) => String(tc._id) === String(selectedTeacherId));
  const selectedTutorName = selectedTutorObj
    ? (selectedTutorObj.personalInfo?.fullName || selectedTutorObj.user?.name || '')
    : (selectedTeacherId && selectedTeacherId === intent.teacherPreference ? (intent.teacherName || '') : '');

  const copy = useMemo(() => (isRTL ? {
    title: form.track === 'ijaza' ? 'اطلب جلسة تقييم للإجازة' : 'اطلب حصّة تجريبية مجانية',
    subtitle: 'اختر الفئة والمسار (لفرد أو لأسرة كاملة)، سجّل واتسابك، ثم تصفّح بورتفوليو المعلّمين ومواعيدهم الحقيقية أو اقترح موعدك.',
    steps: ['المتعلّم والمسار', 'بيانات التواصل', 'المعلّم والموعد'],
    notePlaceholder: isFamilyBooking
      ? 'اختياري: مثال (مستوى كل طفل أو رغبة في أوقات متتالية للإخوة)'
      : isChild
        ? 'اختياري: مثال (عمره 7 سنوات ويبدأ من الحروف / حافظ جزء عمّ)'
        : isGift
          ? 'اختياري: مثال (يقرأ بالتشكيل ويفضّل وتيرة هادئة)'
          : 'اختياري: مثال (أريد مراجعة آخر 5 أجزاء أو تحسين المخارج)',
  } : {
    title: form.track === 'ijaza' ? 'Request a free Ijazah assessment' : 'Request your free trial lesson',
    subtitle: 'Choose learner & track (individual or family), save your WhatsApp, then inspect tutor portfolios & real slots or propose a time.',
    steps: ['Learner & track', 'Contact info', 'Tutor & schedule'],
    notePlaceholder: 'Optional note for the tutor (e.g. beginner, revising Juz Amma, back-to-back slots for siblings)',
  }), [form.track, isFamilyBooking, isChild, isGift, isRTL]);

  const scheduleSummaryText = useMemo(() => {
    if (selectedSlotIso) {
      const dt = new Date(selectedSlotIso);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toLocaleString(intlLocale, {
          timeZone: localTimezone,
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        });
      }
    }
    const dayPart = selectedDayObj
      ? `${selectedDayObj.label} (${selectedDayObj.shortDate})`
      : (isRTL ? 'أي يوم قريب' : 'Any upcoming day');
    const timePart = form.preferredTimeExact
      ? formatHourLabel(form.preferredTimeExact, isRTL)
      : (isRTL ? selectedPeriodObj.ar : selectedPeriodObj.en);
    return `${dayPart} · ${timePart}`;
  }, [selectedSlotIso, intlLocale, localTimezone, selectedDayObj, form.preferredTimeExact, selectedPeriodObj, isRTL]);

  const intentSummaryContent = (plan || initialTeacherPref) ? (
    <div className="space-y-2.5 text-sm leading-6">
      {plan && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>
              {isRTL ? plan.ar : plan.en}
              {plan.count ? (isRTL ? ` · ${plan.count} حصة` : ` · ${plan.count} lessons`) : ''}
            </strong>
            <button type="button" className="wn-ft-link-btn" onClick={() => setSkipPlan(true)}>
              {isRTL ? 'إلغاء الباقة' : 'Remove'}
            </button>
          </div>
          {plan.total ? (
            <p className="m-0 text-[var(--wn-text-secondary)]">
              {isRTL ? 'التكلفة التقديرية: ' : 'Estimated total: '}
              <strong><bdi>{formatRegionalMoney(plan.total, regionalPricing.currency, locale)}</bdi></strong>
            </p>
          ) : null}
          <p className="m-0 text-xs text-[var(--wn-text-secondary)]">
            {isRTL ? 'هذا الطلب لحصّة تجريبية مجانية تماماً ولا يُلزمك بالاشتراك.' : 'This free trial carries zero subscription commitment.'}
          </p>
        </div>
      )}
      {initialTeacherPref && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{isRTL ? 'المعلّم المختار: ' : 'Selected tutor: '}<bdi>{selectedTutorName || intent.teacherName || (isRTL ? 'من الدليل' : 'From directory')}</bdi></strong>
            <button type="button" className="wn-ft-link-btn" onClick={() => { setSkipTeacher(true); setSelectedTeacherId(''); setSelectedSlotIso(''); setScheduleMode('academy_match'); }}>
              {isRTL ? 'أفضّل ترشيحاً' : 'Auto-match'}
            </button>
          </div>
          {selectedSlotIso && (
            <p className="m-0 text-xs text-[var(--wn-emerald-dark)] font-semibold">
              {isRTL ? `الموعد المختار من جدوله: ${scheduleSummaryText}` : `Selected slot: ${scheduleSummaryText}`}
            </p>
          )}
        </div>
      )}
    </div>
  ) : null;

  const renderChildrenBuilder = () => (
    <div className="wn-ft-subpanel">
      <div className="wn-ft-child-list">
        {children.map((ch, idx) => {
          const cAge = Number(ch.age);
          const cGirl10 = ch.gender === 'female' && Number.isInteger(cAge) && cAge >= 10;
          const showHeader = children.length > 1 || includeChildrenWithSelf;
          return (
            <div key={ch.uid} className="wn-ft-child-box">
              {showHeader && (
                <div className="wn-ft-child-box__head">
                  <span>{isRTL ? `بيانات الطفل ${idx + 1}` : `Child #${idx + 1}`}</span>
                  {children.length > 1 && (
                    <button type="button" className="wn-ft-remove-btn" onClick={() => removeChild(ch.uid)}>
                      <Trash2 size={12} aria-hidden="true" />
                      <span>{isRTL ? 'حذف' : 'Remove'}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="wn-ft-inline-grid">
                <div className="wn-ft-field">
                  <label className="wn-ft-label" htmlFor={`child-age-${ch.uid}`}>
                    {isRTL ? 'عمر الطفل (4 – 17)' : 'Child’s age (4–17)'}
                  </label>
                  <input
                    id={`child-age-${ch.uid}`}
                    className="wn-ft-input"
                    type="number"
                    min="4"
                    max="17"
                    placeholder={isRTL ? 'مثال: 9' : 'e.g. 9'}
                    value={ch.age}
                    onChange={(e) => {
                      const nextAge = e.target.value;
                      const nextNum = Number(nextAge);
                      const patch = { age: nextAge };
                      if (ch.gender === 'female' && Number.isInteger(nextNum) && nextNum >= 10 && !ch.guardianMaleTeacherConsent) {
                        patch.preferredTeacherGender = 'female';
                      }
                      updateChild(ch.uid, patch);
                    }}
                  />
                </div>

                <fieldset className="wn-ft-fieldset">
                  <legend className="wn-ft-label mb-1.5">{isRTL ? 'جنس الطفل' : 'Gender'}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {['male', 'female'].map((gender) => (
                      <button
                        key={gender}
                        type="button"
                        aria-pressed={ch.gender === gender}
                        className="wn-ft-chip"
                        onClick={() => updateChild(
                          ch.uid,
                          gender === 'female'
                            ? { gender: 'female', preferredTeacherGender: 'female', guardianMaleTeacherConsent: false }
                            : { gender: 'male', guardianMaleTeacherConsent: false }
                        )}
                      >
                        {gender === 'male' ? (isRTL ? 'ولد' : 'Boy') : (isRTL ? 'بنت' : 'Girl')}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>

              {cGirl10 ? (
                <div className="space-y-2 pt-0.5">
                  <p className="wn-ft-privacy-note font-semibold">
                    <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {isRTL
                        ? 'للفتيات من 10 سنوات فأكثر: نرشّح معلمة بشكل افتراضي حفظًا للخصوصية.'
                        : 'For girls aged 10+, we match a female teacher by default for privacy.'}
                    </span>
                  </p>
                  <label className="flex items-start gap-2 cursor-pointer text-xs text-[var(--wn-text-secondary)]">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={ch.guardianMaleTeacherConsent}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateChild(ch.uid, {
                          guardianMaleTeacherConsent: checked,
                          preferredTeacherGender: checked ? 'male' : 'female',
                        });
                      }}
                    />
                    <span>
                      {isRTL
                        ? 'رغبة صريحة من وليّ الأمر: أفضّل معلّماً رجلاً لحلقة أبنائي (مثل حلقة إخوة مشتركة أو معلم مختار)'
                        : 'Explicit guardian preference: I request a male teacher (e.g. shared siblings circle)'}
                    </span>
                  </label>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <span className="wn-ft-label">{isRTL ? 'تفضيل المعلّم' : 'Tutor preference'}</span>
                  <div className="wn-ft-pill-row">
                    {[
                      ['female', isRTL ? 'معلمة' : 'Female teacher'],
                      ['male', isRTL ? 'معلم' : 'Male teacher'],
                      ['any', isRTL ? 'الأنسب' : 'Best match'],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={ch.preferredTeacherGender === id}
                        className="wn-ft-chip"
                        onClick={() => updateChild(ch.uid, { preferredTeacherGender: id })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {children.length > 1 && (
                <div className="wn-ft-field">
                  <label className="wn-ft-label" htmlFor={`child-track-${ch.uid}`}>
                    {isRTL ? 'مسار هذا الطفل (اختياري)' : 'Track for this child (optional)'}
                  </label>
                  <select
                    id={`child-track-${ch.uid}`}
                    className="wn-ft-input"
                    value={ch.track}
                    onChange={(e) => updateChild(ch.uid, { track: e.target.value })}
                  >
                    {CHILD_TRACK_SHORT.map((opt) => (
                      <option key={opt.id} value={opt.id}>{isRTL ? opt.ar : opt.en}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {children.length < MAX_CHILDREN_IN_REQUEST && (
        <button type="button" className="wn-ft-add-btn" onClick={addChild}>
          <Plus size={16} aria-hidden="true" />
          <span>
            {isRTL
              ? `إضافة طفل آخر (${children.length}/${MAX_CHILDREN_IN_REQUEST})`
              : `Add another child (${children.length}/${MAX_CHILDREN_IN_REQUEST})`}
          </span>
        </button>
      )}

      {children.length >= 2 && (
        <fieldset className="wn-ft-fieldset pt-1">
          <legend className="wn-ft-label mb-1.5">{isRTL ? 'كيف تفضّل تقييم الأبناء؟' : 'How would you like the children assessed?'}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={familyStudyMode === 'separate'}
              className="wn-ft-chip"
              onClick={() => setFamilyStudyMode('separate')}
            >
              {isRTL ? 'حصة تقييم مستقلة لكل طفل (موصى به)' : 'Separate evaluation per child (recommended)'}
            </button>
            <button
              type="button"
              aria-pressed={familyStudyMode === 'shared_siblings'}
              className="wn-ft-chip"
              onClick={() => setFamilyStudyMode('shared_siblings')}
            >
              {isRTL ? 'حلقة إخوة مشتركة معاً إن أمكن' : 'Shared siblings circle if suitable'}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );

  // Reusable 7-day + local timezone + period/hour selector (used for academy_match AND negotiate_with_teacher)
  const renderGeneralTimePicker = (headingText) => (
    <>
      <fieldset className="wn-ft-fieldset">
        <legend className="wn-ft-legend">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays size={16} aria-hidden="true" />
            <span>{headingText}</span>
          </span>
        </legend>
        <div className="wn-ft-days-grid">
          {upcomingDays.map((day) => (
            <button
              key={day.iso}
              type="button"
              aria-pressed={form.preferredDay === day.iso}
              className="wn-ft-day-card"
              onClick={() => update({ preferredDay: day.iso })}
            >
              <strong>{day.label}</strong>
              <small>{day.shortDate}</small>
            </button>
          ))}
          <button
            type="button"
            aria-pressed={form.preferredDay === ''}
            className="wn-ft-day-card"
            onClick={() => update({ preferredDay: '' })}
          >
            <strong>{isRTL ? 'أي يوم' : 'Flexible'}</strong>
            <small>{isRTL ? 'أقرب موعد' : 'Earliest'}</small>
          </button>
        </div>
      </fieldset>

      <fieldset className="wn-ft-fieldset">
        <div className="wn-ft-tz-row">
          <legend className="wn-ft-legend m-0">
            <span className="inline-flex items-center gap-1.5">
              <Clock size={16} aria-hidden="true" />
              <span>{isRTL ? 'الفترة والوقت المفضّل' : 'Preferred time'}</span>
            </span>
          </legend>
          <span className="wn-ft-tz-badge">
            <Globe size={13} aria-hidden="true" />
            <span>{isRTL ? 'بتوقيتك المحلي: ' : 'Your timezone: '}<bdi>{localTimezone}</bdi></span>
          </span>
        </div>

        <div className="wn-ft-pill-row">
          {TIME_PERIODS.map((period) => (
            <button
              key={period.id}
              type="button"
              aria-pressed={form.preferredPeriod === period.id}
              className="wn-ft-chip"
              onClick={() => update({ preferredPeriod: period.id, preferredTimeExact: '' })}
            >
              <span>{isRTL ? period.ar : period.en}</span>
              <small className="opacity-80 font-normal">({isRTL ? period.rangeAr : period.rangeEn})</small>
            </button>
          ))}
        </div>

        {selectedPeriodObj.hours.length > 0 && (
          <div className="wn-ft-hours-strip">
            <span className="wn-ft-hours-strip__label">
              {isRTL ? 'تفضّل ساعة محددة داخل هذه الفترة؟ (اختياري)' : 'Prefer a specific hour? (optional)'}
            </span>
            <div className="wn-ft-pill-row">
              <button
                type="button"
                aria-pressed={form.preferredTimeExact === ''}
                className="wn-ft-chip"
                onClick={() => update({ preferredTimeExact: '' })}
              >
                {isRTL ? 'أي ساعة في الفترة' : 'Any hour'}
              </button>
              {selectedPeriodObj.hours.map((hr) => (
                <button
                  key={hr}
                  type="button"
                  aria-pressed={form.preferredTimeExact === hr}
                  className="wn-ft-chip"
                  onClick={() => update({ preferredTimeExact: hr })}
                >
                  {formatHourLabel(hr, isRTL)}
                </button>
              ))}
            </div>
          </div>
        )}
      </fieldset>
    </>
  );

  return (
    <div className="wn-ft-page" dir={isRTL ? 'rtl' : 'ltr'}>
      <SEOHead page={{ title: copy.title, description: copy.subtitle, url: '/free-trial', type: 'website' }} />
      <GlobalHeader />

      <section className="wn-ft-hero">
        <div className="wn-ft-hero__inner">
          <div className="wn-ft-pill">
            <Sparkles size={14} aria-hidden="true" />
            <span>{isRTL ? '٣ خطوات سريعة · بدون كلمة مرور أو دفع' : '3 quick steps · no password or payment'}</span>
          </div>
          <h1>{copy.title}</h1>
          <p className="wn-ft-hero__sub">{copy.subtitle}</p>

          {step !== 'success' && (
            <ol className="wn-ft-stepper" aria-label={isRTL ? 'مراحل حجز الحصة المجانية' : 'Trial booking steps'}>
              {copy.steps.map((label, idx) => {
                const num = idx + 1;
                const isDone = typeof step === 'number' && step > num;
                const isActive = step === num;
                return (
                  <li
                    key={label}
                    aria-current={isActive ? 'step' : undefined}
                    className={`wn-ft-step ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`}
                  >
                    <span className="wn-ft-step__num" aria-hidden="true">
                      {isDone ? <Check size={13} /> : num}
                    </span>
                    <span>{label}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>

      <main id="main-content" className="wn-ft-main" ref={formTopRef}>
        {step !== 'success' ? (
          <div className="wn-ft-layout">
            <form
              onSubmit={step === 1 ? handleStep1Next : step === 2 ? handleStep2Capture : handleStep3Complete}
              className="wn-ft-card"
            >
              {resumeCandidate && step === 1 && (
                <div className="wn-ft-resume" role="status">
                  <span>
                    {isRTL
                      ? `لديك طلب محفوظ برقم ${resumeCandidate.referenceNumber} — هل تود استكمال اختيار المعلّم والموعد؟`
                      : `You have a saved request (${resumeCandidate.referenceNumber}) — ready to pick your tutor and schedule?`}
                  </span>
                  <div className="wn-ft-resume__actions">
                    <button type="button" className="wn-btn wn-btn--primary min-h-[38px]" onClick={handleResumePrevious}>
                      {isRTL ? 'استكمال الطلب' : 'Resume request'}
                    </button>
                    <button
                      type="button"
                      className="wn-ft-link-btn"
                      onClick={() => { writeResumeSession(null); setResumeCandidate(null); }}
                    >
                      {isRTL ? 'بدء طلب جديد' : 'Start fresh'}
                    </button>
                  </div>
                </div>
              )}

              {(intent.invalidPlan || intent.invalidTeacher) && (
                <p role="status" className="wn-ft-subpanel wn-ft-subpanel--gold m-0 text-sm">
                  {isRTL
                    ? 'تعذّر استعادة أحد اختيارات الرابط، يمكنك متابعة الحجز المجاني ومراجعة التفاصيل مع المنسّق.'
                    : 'Some link preferences were unavailable. Continue freely and review options with the coordinator.'}
                </p>
              )}

              {intentSummaryContent && (
                <details className="wn-ft-mobile-intent wn-ft-subpanel" open={step === 1}>
                  <summary className="cursor-pointer font-bold text-sm text-[var(--wn-heading)]">
                    {plan
                      ? `${isRTL ? plan.ar : plan.en}${plan.total ? ` · ${formatRegionalMoney(plan.total, regionalPricing.currency, locale)}` : ''}`
                      : (isRTL ? 'تفضيلات الرابط المختارة' : 'Selected link preferences')}
                  </summary>
                  <div className="mt-2">{intentSummaryContent}</div>
                </details>
              )}

              {/* ════════════ STEP 1: LEARNER(S) & TRACK ════════════ */}
              {step === 1 && (
                <>
                  <div className="wn-ft-card__head">
                    <h2>{isRTL ? '١. لمن الحصّة وما المسار المطلوب؟' : '1. Who is learning and what is the goal?'}</h2>
                    <p>{isRTL ? 'يمكنك الحجز لشخص واحد، أو لعدة أطفال (أولاد وبنات)، أو لك ولأطفالك في نفس الطلب.' : 'Book for yourself, multiple children, or both yourself and your children in one request.'}</p>
                  </div>

                  <fieldset className="wn-ft-fieldset">
                    <legend className="wn-ft-legend">{isRTL ? 'لمن التعلّم؟' : 'Who is learning?'}</legend>
                    <div className="wn-ft-audience-grid">
                      {RELATIONS.map(({ id, icon: Icon, ar, en, subAr, subEn }) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={form.beneficiaryRelation === id}
                          className="wn-ft-choice"
                          onClick={() => {
                            update({ beneficiaryRelation: id });
                            if (id !== 'self_male' && id !== 'self_female') setIncludeChildrenWithSelf(false);
                            if (id !== 'child') setIncludeParentWithChild(false);
                          }}
                        >
                          <span className="wn-ft-choice__icon" aria-hidden="true">
                            <Icon size={19} />
                          </span>
                          <span className="wn-ft-choice__body">
                            <strong>{isRTL ? ar : en}</strong>
                            <small>{isRTL ? subAr : subEn}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  {form.beneficiaryRelation === 'self_female' && (
                    <div className="wn-ft-subpanel wn-ft-subpanel--gold">
                      <p className="wn-ft-privacy-note">
                        <ShieldCheck size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{isRTL ? 'خصوصية كاملة في قسم السيدات: معلمات سيدات فقط، وبدون اشتراط تشغيل الكاميرا.' : 'Full privacy in the women’s section: female teachers only, camera optional.'}</span>
                      </p>
                    </div>
                  )}

                  {isSelf && (
                    <div className="space-y-3">
                      <label className="wn-ft-family-toggle">
                        <input
                          type="checkbox"
                          checked={includeChildrenWithSelf}
                          onChange={(e) => setIncludeChildrenWithSelf(e.target.checked)}
                        />
                        <Users size={17} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                        <span>
                          {isRTL
                            ? 'أريد أيضاً إضافة طفلي أو أطفالي لحصة تجريبية في نفس الطلب'
                            : 'I also want to add my child or children in the same request'}
                        </span>
                      </label>
                      {includeChildrenWithSelf && renderChildrenBuilder()}
                    </div>
                  )}

                  {isChild && (
                    <div className="space-y-3">
                      {renderChildrenBuilder()}

                      <label className="wn-ft-family-toggle">
                        <input
                          type="checkbox"
                          checked={includeParentWithChild}
                          onChange={(e) => setIncludeParentWithChild(e.target.checked)}
                        />
                        <Users size={17} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                        <span>
                          {isRTL
                            ? 'أريد أيضاً حصة تقييم مجانية لنفسي (كأب أو كأم) في نفس الطلب'
                            : 'I also want a free trial lesson for myself (parent)'}
                        </span>
                      </label>

                      {includeParentWithChild && (
                        <div className="wn-ft-subpanel wn-ft-subpanel--gold">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              aria-pressed={parentSelfGender === 'male'}
                              className="wn-ft-chip"
                              onClick={() => setParentSelfGender('male')}
                            >
                              {isRTL ? 'لنفسي (أب — معلّم)' : 'Myself (Father — male tutor)'}
                            </button>
                            <button
                              type="button"
                              aria-pressed={parentSelfGender === 'female'}
                              className="wn-ft-chip"
                              onClick={() => setParentSelfGender('female')}
                            >
                              {isRTL ? 'لنفسي (أم — معلّمة)' : 'Myself (Mother — female tutor)'}
                            </button>
                          </div>
                          <div className="wn-ft-field">
                            <label className="wn-ft-label" htmlFor="parent-self-track">
                              {isRTL ? 'المسار المطلوب لك (اختياري)' : 'Your own track (optional)'}
                            </label>
                            <select
                              id="parent-self-track"
                              className="wn-ft-input"
                              value={parentSelfTrack}
                              onChange={(e) => setParentSelfTrack(e.target.value)}
                            >
                              <option value="">{isRTL ? 'نفس المسار الرئيسي المختار أدناه' : 'Same main track below'}</option>
                              {TRACKS.map((tr) => (
                                <option key={tr.id} value={tr.id}>{isRTL ? tr.ar : tr.en}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {isGift && (
                    <div className="wn-ft-subpanel">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          aria-pressed={form.giftRecipientRelation === 'father'}
                          className="wn-ft-chip"
                          onClick={() => update({ giftRecipientRelation: 'father' })}
                        >
                          {isRTL ? 'للوالد — معلّم' : 'For father — male tutor'}
                        </button>
                        <button
                          type="button"
                          aria-pressed={form.giftRecipientRelation === 'mother'}
                          className="wn-ft-chip"
                          onClick={() => update({ giftRecipientRelation: 'mother' })}
                        >
                          {isRTL ? 'للوالدة — معلّمة' : 'For mother — female tutor'}
                        </button>
                      </div>
                      <label className="flex items-center gap-2 text-sm text-[var(--wn-heading)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.wantsGiftCard}
                          onChange={(e) => update({ wantsGiftCard: e.target.checked })}
                        />
                        <span>{isRTL ? 'أريد بطاقة إهداء رقمية باسمه/اسمها بعد التأكيد' : 'Include a digital gift card after confirmation'}</span>
                      </label>
                    </div>
                  )}

                  <fieldset className="wn-ft-fieldset">
                    <legend className="wn-ft-legend">
                      {isFamilyBooking
                        ? (isRTL ? 'المسار الرئيسي المطلوب' : 'Main learning program')
                        : (isRTL ? 'المسار المطلوب' : 'Learning program')}
                    </legend>
                    <div className="wn-ft-tracks">
                      {TRACKS.map((track) => (
                        <button
                          key={track.id}
                          type="button"
                          aria-pressed={form.track === track.id}
                          onClick={() => update({ track: track.id })}
                          className={`wn-ft-track-btn ${track.id === 'assessment' ? 'wn-ft-track-btn--wide' : ''}`}
                        >
                          <span>{isRTL ? track.ar : track.en}</span>
                          {form.track === track.id && <Check size={16} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}

              {/* ════════════ STEP 2: CONTACT CAPTURE (SAVED TO DB IMMEDIATELY) ════════════ */}
              {step === 2 && (
                <>
                  <div className="wn-ft-card__head">
                    <h2>{isRTL ? '٢. بيانات التواصل لحفظ طلبك' : '2. Contact details to reserve your trial'}</h2>
                    <p>
                      {isFamilyBooking
                        ? (isRTL
                          ? `برقم واتساب واحد نحفظ طلب أسرتكم (${totalLearners} متعلّمين) ثم تستعرض المعلّمين ومواعيدهم.`
                          : `One WhatsApp number saves your entire family request (${totalLearners} learners).`)
                        : (isRTL
                          ? 'نحفظ طلبك فوراً ثم تستعرض بورتفوليو المعلّمين المتوافقين ومواعيدهم الحقيقية.'
                          : 'We save your request right away so you can inspect tutors and their real availability next.')}
                    </p>
                  </div>

                  <div className="wn-ft-step-recap">
                    <span>
                      <strong>
                        {isFamilyBooking
                          ? (isRTL ? `طلب عائلي (${totalLearners} متعلّمين)` : `Family request (${totalLearners} learners)`)
                          : selectedRelationObj?.[isRTL ? 'ar' : 'en']}
                      </strong>
                      {' · '}
                      {selectedTrackObj?.[isRTL ? 'ar' : 'en']}
                    </span>
                    <button type="button" className="wn-ft-link-btn" onClick={() => setStep(1)}>
                      {isRTL ? 'تعديل الاختيار' : 'Edit'}
                    </button>
                  </div>

                  {(isSelf || isGift) && (
                    <div className="wn-ft-field">
                      <label className="wn-ft-label" htmlFor="trial-name">
                        {isGift
                          ? (form.giftRecipientRelation === 'mother' ? (isRTL ? 'اسم الوالدة الكريمة' : 'Mother’s name') : (isRTL ? 'اسم الوالد الكريم' : 'Father’s name'))
                          : (includeChildrenWithSelf ? (isRTL ? 'اسمك الكامل (وليّ الأمر والمتعلّم)' : 'Your full name (parent & learner)') : (isRTL ? 'اسمك الكامل' : 'Your full name'))}
                      </label>
                      <input
                        id="trial-name"
                        className="wn-ft-input"
                        placeholder={isGift ? (isRTL ? 'مثال: الحاج محمد / أم أحمد' : 'Parent’s name') : (isRTL ? 'اكتب اسمك الأول واسم الأب' : 'Enter your full name')}
                        value={form.studentName}
                        onChange={(e) => update({ studentName: e.target.value })}
                      />
                    </div>
                  )}

                  {(isChild || isGift) && (
                    <div className="wn-ft-field">
                      <label className="wn-ft-label" htmlFor="trial-contact">
                        {isChild
                          ? (hasParentAlso ? (isRTL ? 'اسم وليّ الأمر (وسيُحجز لك أيضاً)' : 'Guardian’s name (also enrolling)') : (isRTL ? 'اسم وليّ الأمر' : 'Guardian’s name'))
                          : (isRTL ? 'اسم مُقدّم الهدية (أنت)' : 'Gift giver’s name')}
                      </label>
                      <input
                        id="trial-contact"
                        className="wn-ft-input"
                        maxLength={120}
                        placeholder={isRTL ? 'الاسم الذي سنتواصل معه عبر واتساب' : 'Name of person we will contact'}
                        value={form.guardianName}
                        onChange={(e) => update({ guardianName: e.target.value })}
                      />
                    </div>
                  )}

                  {hasChildrenList && (
                    <div className="space-y-3">
                      {activeChildren.map((ch, idx) => {
                        const gText = ch.gender === 'female' ? (isRTL ? 'بنت' : 'Girl') : (isRTL ? 'ولد' : 'Boy');
                        return (
                          <div key={ch.uid} className="wn-ft-field">
                            <label className="wn-ft-label" htmlFor={`child-name-${ch.uid}`}>
                              {activeChildren.length > 1
                                ? (isRTL ? `اسم الطفل ${idx + 1} (${gText} · ${ch.age} سنة)` : `Child #${idx + 1} name (${gText}, age ${ch.age})`)
                                : (isRTL ? `اسم الطفل (${gText} · ${ch.age} سنة)` : `Child’s name (${gText}, age ${ch.age})`)}
                            </label>
                            <input
                              id={`child-name-${ch.uid}`}
                              className="wn-ft-input"
                              maxLength={120}
                              placeholder={isRTL ? 'مثال: عمر / مريم' : 'e.g. Omar / Maryam'}
                              value={ch.name}
                              onChange={(e) => updateChild(ch.uid, { name: e.target.value })}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="wn-ft-field">
                    <label className="wn-ft-label" htmlFor="trial-whatsapp">{isRTL ? 'رقم الواتساب' : 'WhatsApp number'}</label>
                    <div className="wn-ft-phone-row">
                      <input
                        aria-label={isRTL ? 'مفتاح الدولة' : 'Country dial code'}
                        inputMode="tel"
                        className="wn-ft-input wn-ft-phone-code"
                        value={form.countryCode}
                        onChange={(e) => update({ countryCode: e.target.value, dialEdited: true })}
                      />
                      <input
                        id="trial-whatsapp"
                        className="wn-ft-input"
                        inputMode="tel"
                        placeholder={isRTL ? '10xxxxxxxx' : 'Phone number'}
                        value={form.whatsapp}
                        onChange={(e) => update({ whatsapp: e.target.value })}
                      />
                    </div>
                    <p className="wn-ft-hint">
                      <ShieldCheck size={14} aria-hidden="true" />
                      <span>{isRTL ? 'نستخدم رقمك فقط لإرسال رابط الحصة وتأكيد الموعد — لا إزعاج ولا رسائل تسويقية.' : 'Used only for confirming your class and sending the meeting link.'}</span>
                    </p>
                  </div>

                  <div className="absolute -left-[9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
                    <label htmlFor="company-website">Company website</label>
                    <input
                      id="company-website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={form.companyWebsite}
                      onChange={(e) => update({ companyWebsite: e.target.value })}
                    />
                  </div>
                </>
              )}

              {/* ════════════ STEP 3: PORTFOLIO + REAL TUTOR SLOTS + NEGOTIATION CHAT ════════════ */}
              {step === 3 && (
                <>
                  <div className="wn-ft-card__head">
                    <h2>{isRTL ? '٣. اختر المعلّم وشاهد مواعيده المتاحة' : '3. Choose your tutor & see their live availability'}</h2>
                    <p>{isRTL ? 'استعرض البورتفوليو والفيديوهات ومواعيد المعلّم الحقيقية — وإذا لم تناسبك مواعيده يمكنك اقتراح موعد بديل والتواصل معه.' : 'Inspect tutor portfolios, videos, and real open slots — or propose an alternate time directly.'}</p>
                  </div>

                  {capturedLead?.referenceNumber && (
                    <div className="wn-ft-saved-banner" role="status">
                      <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        {isRTL
                          ? `تم حفظ بياناتك بنجاح (رقم الطلب: ${capturedLead.referenceNumber}). اختر معلّماً وموعداً الآن أو اترك الترشيح لنا.`
                          : `Contact saved (Ref: ${capturedLead.referenceNumber}). Choose a tutor and time below or let us match you.`}
                      </span>
                    </div>
                  )}

                  {/* 1) Compatible tutors FIRST so selecting a tutor immediately loads their real schedule! */}
                  <fieldset className="wn-ft-fieldset">
                    <legend className="wn-ft-legend">
                      {needsMultipleTutors
                        ? (isRTL ? 'ترشيح المعلّمين للأسرة' : 'Family tutor matching')
                        : (isRTL ? 'اختر معلّماً (لمشاهدة بورتفوليوه ومواعيده) أو اترك الترشيح لنا' : 'Pick a tutor (view portfolio & slots) or let us match you')}
                    </legend>
                    <div className="wn-ft-tutors">
                      {needsMultipleTutors && (
                        <div className="wn-ft-subpanel">
                          <p className="wn-ft-privacy-note">
                            <Users size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              {isRTL
                                ? `بما أن طلبكم يضم ${totalLearners} متعلّمين، سيقوم المنسّق بترشيح المعلّم أو المعلّمة الأنسب لكل فرد وفق العمر والجنس وضوابط الخصوصية.`
                                : `Since your request includes ${totalLearners} learners, our coordinator will match the right teacher for each family member with full privacy.`}
                            </span>
                          </p>
                        </div>
                      )}

                      <button
                        type="button"
                        aria-pressed={!selectedTeacherId}
                        className="wn-ft-tutor-auto"
                        onClick={() => {
                          setSelectedTeacherId('');
                          setSelectedSlotIso('');
                          setScheduleMode('academy_match');
                        }}
                      >
                        <div>
                          <strong className="block text-sm text-[var(--wn-heading)]">
                            {needsMultipleTutors
                              ? (isRTL ? 'رشّحوا لكل فرد في الأسرة المعلّم الأنسب (موصى به)' : 'Match the best tutor for each family member (recommended)')
                              : (isRTL ? 'رشّحوا لي المعلّم الأنسب في موعدي (الأسرع)' : 'Match me with the best tutor for my time (fastest)')}
                          </strong>
                          <small className="text-xs text-[var(--wn-text-secondary)]">
                            {isRTL
                              ? 'تحدّد اليوم والساعة المناسبة لك ويختار المنسّق معلماً متقناً متاحاً فيها.'
                              : 'Pick your preferred day & hour and we assign an available verified tutor.'}
                          </small>
                        </div>
                        {!selectedTeacherId && <Check size={18} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />}
                      </button>

                      {tutorsLoading ? (
                        <p className="text-xs text-[var(--wn-text-secondary)] inline-flex items-center gap-1.5 m-0">
                          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          <span>{isRTL ? 'جارٍ تحميل المعلّمين المتوافقين مع مسارك...' : 'Loading compatible tutors...'}</span>
                        </p>
                      ) : tutors.length > 0 ? (
                        <div className="wn-ft-tutor-grid">
                          {tutors.map((tc) => {
                            const tid = String(tc._id || tc.id);
                            const name = tc.personalInfo?.fullName || tc.user?.name || (isRTL ? 'معلّم معتمد' : 'Verified tutor');
                            const isFemale = resolveTeacherGender(tc) === 'female';
                            const photo = isFemale ? '' : teacherPublicImage(tc.media?.profilePhoto || tc.user?.avatar);
                            const isSelected = String(selectedTeacherId) === tid;
                            const rating = Number(tc.rating?.average);
                            const exp = Number(tc.quranInfo?.teachingExperience);
                            const bioSnippet = String(tc.user?.bio || '').trim();

                            return (
                              <div
                                key={tid}
                                className={`wn-ft-tutor-card ${isSelected ? 'is-selected' : ''}`}
                                onMouseEnter={() => prefetchTeacherBundle(tid)}
                              >
                                <div
                                  className="wn-ft-tutor-card__head cursor-pointer"
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => setPortfolioTeacher({ id: tid, preview: tc })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setPortfolioTeacher({ id: tid, preview: tc });
                                    }
                                  }}
                                  aria-label={isRTL ? `عرض ملف المعلّم ${name} بالكامل` : `View full profile for ${name}`}
                                >
                                  <TeacherAvatar src={photo} name={name} alt="" size="md" />
                                  <div className="wn-ft-tutor-card__meta">
                                    <strong><bdi>{name}</bdi></strong>
                                    {bioSnippet && <small className="line-clamp-1">{bioSnippet}</small>}
                                    <small>
                                      {rating > 0 ? (
                                        <span className="inline-flex items-center gap-0.5 me-1.5">
                                          <Star size={11} fill="currentColor" aria-hidden="true" />
                                          {rating.toFixed(1)}
                                        </span>
                                      ) : null}
                                      {exp > 0 ? (isRTL ? `${exp} سنوات خبرة` : `${exp} yrs exp`) : (isRTL ? 'معلّم معتمد' : 'Certified tutor')}
                                    </small>
                                  </div>
                                </div>
                                <div className="wn-ft-tutor-card__actions">
                                  <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    className={`wn-ft-tutor-btn ${isSelected ? 'wn-ft-tutor-btn--selected' : ''}`}
                                    onClick={() => handleChooseTutor(tid)}
                                  >
                                    {isSelected && <Check size={13} aria-hidden="true" />}
                                    <span>{isSelected ? (isRTL ? 'مختار' : 'Selected') : (isRTL ? 'اختيار ومواعيده' : 'Select & slots')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="wn-ft-tutor-btn wn-ft-tutor-btn--sample"
                                    onClick={() => setPortfolioTeacher({ id: tid, preview: tc })}
                                  >
                                    <Eye size={13} aria-hidden="true" />
                                    <span>{isRTL ? 'البورتفوليو والفيديو' : 'Portfolio & video'}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </fieldset>

                  {/* 2) Dynamic Schedule Section driven by whether a tutor is selected */}
                  {selectedTeacherId ? (
                    scheduleMode === 'negotiate_with_teacher' ? (
                      <div className="wn-ft-negotiate-box">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-sm text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                            <MessageSquare size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                            <span>
                              {isRTL
                                ? `اقتراح موعد بديل وتواصل مع ${selectedTutorName || 'المعلّم'}`
                                : `Propose an alternate time & message ${selectedTutorName || 'tutor'}`}
                            </span>
                          </strong>
                          <button
                            type="button"
                            className="wn-ft-link-btn"
                            onClick={() => setScheduleMode('teacher_slot')}
                          >
                            {isRTL ? 'العودة لجدول المعلّم المتاح' : 'Back to tutor’s open slots'}
                          </button>
                        </div>

                        {renderGeneralTimePicker(isRTL ? 'اختر اليوم المقترح الجديد' : 'Pick your proposed day')}

                        <div className="wn-ft-field">
                          <label className="wn-ft-label" htmlFor="negotiation-msg">
                            {isRTL ? 'رسالتك للمعلّم لتنسيق الموعد' : 'Your scheduling message to the tutor'}
                          </label>
                          <textarea
                            id="negotiation-msg"
                            className="wn-ft-textarea"
                            maxLength={600}
                            placeholder={isRTL
                              ? 'مثال: السلام عليكم، المواعيد المعروضة لا تناسب وقت عملنا، هل يناسبكم يوم الإثنين الساعة 8 مساءً بتوقيت الرياض؟'
                              : 'e.g. Assalamu alaikum, the listed slots don’t fit our schedule. Would Monday at 8:00 PM work?'}
                            value={negotiationMessage}
                            onChange={(e) => setNegotiationMessage(e.target.value)}
                          />
                          <p className="wn-ft-hint">
                            <ShieldCheck size={14} aria-hidden="true" />
                            <span>
                              {isRTL
                                ? 'تصل رسالتك وموعدك المقترح مباشرة إلى حساب المعلّم وتحت إشراف الأكاديمية (يُمنع مشاركة أرقام الهواتف أو الروابط الخارجية).'
                                : 'Your proposal goes directly to the tutor’s dashboard under academy oversight (no phone numbers or external links).'}
                            </span>
                          </p>
                        </div>

                        <div>
                          <button
                            type="button"
                            className="wn-ft-link-btn"
                            onClick={() => {
                              setSelectedTeacherId('');
                              setSelectedSlotIso('');
                              setScheduleMode('academy_match');
                            }}
                          >
                            {isRTL ? 'أو دع الأكاديمية ترشّح لي معلّماً آخر متاحاً في هذا الموعد' : 'Or let the academy match another tutor available at this time'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="wn-ft-subpanel">
                        <div className="wn-ft-tz-row m-0">
                          <strong className="text-sm text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                            <CalendarDays size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                            <span>
                              {isRTL
                                ? `المواعيد المتاحة في حساب ${selectedTutorName || 'المعلّم'}`
                                : `Live availability for ${selectedTutorName || 'selected tutor'}`}
                            </span>
                          </strong>
                          <span className="wn-ft-tz-badge">
                            <Globe size={13} aria-hidden="true" />
                            <span><bdi>{localTimezone}</bdi></span>
                          </span>
                        </div>

                        {slotsLoading ? (
                          <p className="text-xs text-[var(--wn-text-secondary)] inline-flex items-center gap-1.5 m-0">
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                            <span>{isRTL ? 'جارٍ تحميل مواعيد المعلّم الحقيقية...' : 'Loading live teacher slots...'}</span>
                          </p>
                        ) : groupedTeacherDays.length > 0 ? (
                          <div className="space-y-3">
                            <div className="wn-ft-pill-row">
                              {groupedTeacherDays.map(({ dayKey, slots }) => {
                                const first = new Date(slots[0].startsAt);
                                const active = dayKey === activeTeacherDayKey;
                                return (
                                  <button
                                    key={dayKey}
                                    type="button"
                                    aria-pressed={active}
                                    className="wn-ft-chip"
                                    onClick={() => { setSelectedSlotDay(dayKey); setSelectedSlotIso(''); }}
                                  >
                                    {first.toLocaleDateString(intlLocale, {
                                      timeZone: localTimezone,
                                      weekday: 'short',
                                      day: 'numeric',
                                      month: 'short',
                                    })}
                                  </button>
                                );
                              })}
                            </div>

                            {activeTeacherDaySlots.length > 0 && (
                              <div className="wn-ft-pill-row">
                                {activeTeacherDaySlots.map((slot) => {
                                  const isPicked = selectedSlotIso === slot.startsAt;
                                  return (
                                    <button
                                      key={slot.startsAt}
                                      type="button"
                                      aria-pressed={isPicked}
                                      className="wn-ft-chip"
                                      onClick={() => {
                                        if (isPicked) {
                                          setSelectedSlotIso('');
                                        } else {
                                          handleChooseTutorAndSlot(selectedTeacherId, slot.startsAt);
                                        }
                                      }}
                                    >
                                      {new Date(slot.startsAt).toLocaleTimeString(intlLocale, {
                                        timeZone: localTimezone,
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {selectedSlotIso && !needsMultipleTutors && (
                              <p className="m-0 text-xs font-bold text-[var(--wn-emerald-dark)] inline-flex items-center gap-1.5">
                                <CheckCircle2 size={14} aria-hidden="true" />
                                <span>
                                  {isRTL
                                    ? `سيُرسل هذا الموعد (${scheduleSummaryText}) مباشرةً إلى حساب المعلّم لتأكيده.`
                                    : `This slot (${scheduleSummaryText}) will be sent directly to the tutor’s dashboard.`}
                                </span>
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="m-0 text-xs text-[var(--wn-text-secondary)]">
                            {isRTL
                              ? 'لا توجد أوقات ثابتة مفتوحة في جدول المعلّم حالياً — يمكنك اقتراح موعد مناسب ومراسلته مباشرة من الزر أدناه.'
                              : 'No preset open slots listed — propose a convenient time and message the tutor below.'}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--wn-border-mint)]">
                          <button
                            type="button"
                            className="wn-btn wn-btn--secondary min-h-[40px] text-xs"
                            onClick={() => handleStartNegotiation(selectedTeacherId)}
                          >
                            <MessageSquare size={15} aria-hidden="true" />
                            <span>
                              {isRTL
                                ? 'مواعيد المعلّم لا تناسبني — اقترح موعداً جديداً وتواصل معه'
                                : 'Slots don’t fit — propose a new time & message tutor'}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="wn-ft-link-btn"
                            onClick={() => setPortfolioTeacher({ id: selectedTeacherId, preview: selectedTutorObj })}
                          >
                            {isRTL ? 'فتح بورتفوليو المعلّم' : 'View tutor portfolio'}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    renderGeneralTimePicker(isRTL ? 'اختر اليوم المناسب' : 'Preferred day')
                  )}

                  {scheduleMode !== 'negotiate_with_teacher' && (
                    <div className="wn-ft-field">
                      <label className="wn-ft-label" htmlFor="trial-note">
                        {isRTL ? 'ملاحظة قصيرة للمعلّم (اختياري)' : 'Quick note for the tutor (optional)'}
                      </label>
                      <input
                        id="trial-note"
                        className="wn-ft-input"
                        maxLength={350}
                        placeholder={copy.notePlaceholder}
                        value={form.learnerNote}
                        onChange={(e) => update({ learnerNote: e.target.value })}
                      />
                    </div>
                  )}
                </>
              )}

              {error ? <p role="alert" className="wn-ft-error">{error}</p> : null}

              <div className="wn-ft-actions">
                {step === 2 && (
                  <button type="button" className="wn-btn wn-btn--secondary min-h-[48px]" onClick={() => { setError(''); setStep(1); }}>
                    <ArrowBack size={16} aria-hidden="true" />
                    <span>{isRTL ? 'رجوع' : 'Back'}</span>
                  </button>
                )}
                <button type="submit" className="wn-btn wn-btn--primary wn-ft-actions__main" disabled={submitting}>
                  {submitting ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : null}
                  <span>
                    {step === 1
                      ? (isRTL ? 'متابعة إلى بيانات التواصل' : 'Continue to contact details')
                      : step === 2
                        ? (submitting ? (isRTL ? 'جارٍ حفظ بياناتك...' : 'Saving...') : (isRTL ? 'حفظ البيانات واختيار المعلّم والموعد' : 'Save & pick tutor & time'))
                        : scheduleMode === 'negotiate_with_teacher'
                          ? (submitting ? (isRTL ? 'جارٍ إرسال الاقتراح...' : 'Sending...') : (isRTL ? 'إرسال الموعد المقترح والرسالة للمعلّم' : 'Send time proposal to tutor'))
                          : (submitting ? (isRTL ? 'جارٍ تأكيد الحجز...' : 'Confirming...') : (isRTL ? 'تأكيد حجز الحصة المجانية' : 'Confirm free trial'))}
                  </span>
                  {!submitting && <ArrowNext size={17} aria-hidden="true" />}
                </button>
              </div>

              {step === 3 && (
                <div className="wn-ft-skip-row">
                  <button type="button" className="wn-ft-link-btn" onClick={handleSkipStep3}>
                    {isRTL ? 'تخطّي اختيار الموعد الآن — تواصلوا معي للتنسيق' : 'Skip schedule for now — contact me to arrange'}
                  </button>
                </div>
              )}
            </form>

            {/* ── Side Trust & Live Summary Rail ── */}
            <aside className="wn-ft-rail" aria-label={isRTL ? 'ملخص الطلب وضمانات الأكاديمية' : 'Request summary & assurances'}>
              <div className="wn-ft-rail-card">
                <h3>
                  {isFamilyBooking
                    ? (isRTL ? `ملخص الطلب العائلي (${totalLearners} متعلّمين)` : `Family summary (${totalLearners} learners)`)
                    : (isRTL ? 'ملخص طلبك المجاني' : 'Your free trial summary')}
                </h3>
                <ul className="wn-ft-summary-list">
                  <li>
                    <span>{isRTL ? 'الفئة' : 'Learner'}</span>
                    <strong>
                      {isFamilyBooking
                        ? (isRTL ? `أسرة (${totalLearners} متعلّمين)` : `Family (${totalLearners})`)
                        : (selectedRelationObj?.[isRTL ? 'ar' : 'en'] || (isRTL ? 'لم تُحدّد بعد' : 'Not selected yet'))}
                    </strong>
                  </li>
                  <li>
                    <span>{isRTL ? 'المسار الرئيسي' : 'Program'}</span>
                    <strong>{selectedTrackObj?.[isRTL ? 'ar' : 'en']}</strong>
                  </li>
                  {(step >= 3 || selectedTeacherId || selectedSlotIso) && (
                    <>
                      <li>
                        <span>{isRTL ? 'الموعد المفضّل' : 'Preferred slot'}</span>
                        <strong>{scheduleSummaryText}</strong>
                      </li>
                      <li>
                        <span>{isRTL ? 'المعلّم' : 'Tutor'}</span>
                        <strong>{selectedTutorName || (isRTL ? 'ترشيح الأكاديمية (الأسرع)' : 'Academy match')}</strong>
                      </li>
                    </>
                  )}
                </ul>

                {isFamilyBooking && learnerRoster.length > 0 && (
                  <ul className="wn-ft-family-roster">
                    {learnerRoster.map((item) => (
                      <li key={item.key}>
                        <strong>{item.label}</strong>
                        <span>{item.meta}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {intentSummaryContent && (
                  <div className="wn-ft-desktop-intent pt-2 border-t border-[var(--wn-border)]">
                    {intentSummaryContent}
                  </div>
                )}
              </div>

              <div className="wn-ft-rail-card">
                <h3>{isRTL ? 'لماذا يثق بنا أولياء الأمور والطلاب؟' : 'Why families trust us'}</h3>
                <ul className="wn-ft-trust-list">
                  <li>
                    <CheckCircle2 size={17} aria-hidden="true" />
                    <span>{isRTL ? 'حصة تقييم مجانية تماماً — بدون بطاقة بنكية أو كلمة مرور.' : '100% free evaluation lesson — no card or password.'}</span>
                  </li>
                  <li>
                    <ShieldCheck size={17} aria-hidden="true" />
                    <span>{isRTL ? 'خصوصية تامة: معلمات سيدات فقط لقسم السيدات والفتيات.' : 'Strict privacy: female teachers only for women and girls.'}</span>
                  </li>
                  <li>
                    <Clock size={17} aria-hidden="true" />
                    <span>{isRTL ? 'مواعيد حقيقية من جدول المعلّم، أو اقتراح موعد بديل وتواصل آمن داخل المنصة.' : 'Real live teacher availability, or safe schedule negotiation inside the platform.'}</span>
                  </li>
                </ul>
              </div>
            </aside>
          </div>
        ) : (
          /* ════════════ CONFIRMATION TICKET ════════════ */
          <section className="wn-ft-success" aria-live="polite">
            <div className="wn-ft-success__badge">
              <CheckCircle2 size={32} aria-hidden="true" />
            </div>
            <h2>
              {directTeacherAssigned
                ? (isRTL ? 'تم إرسال حجزك مباشرةً إلى حساب المعلّم' : 'Your trial slot was sent directly to the tutor')
                : scheduleMode === 'negotiate_with_teacher'
                  ? (isRTL ? 'تم إرسال اقتراح الموعد ورسالتك للمعلّم بنجاح' : 'Your proposed time & message were sent to the tutor')
                  : completedSchedule
                    ? (isRTL ? 'تم استلام طلبك وتفضيلات الموعد بنجاح' : 'Your trial request & schedule are confirmed')
                    : (isRTL ? 'تم حفظ طلبك بنجاح — وسننسّق معك الموعد' : 'Your request is saved — we will arrange a time')}
            </h2>
            <p className="m-0 max-w-lg text-sm leading-7 text-[var(--wn-text-secondary)]">
              {directTeacherAssigned
                ? (isRTL
                  ? `وصل موعدك المختار (${scheduleSummaryText}) مباشرة إلى حساب ${selectedTutorName || 'المعلّم'} لتأكيده، وسنرسل لك رسالة التأكيد ورابط الدخول عبر واتساب.`
                  : `Your selected slot (${scheduleSummaryText}) has been sent to ${selectedTutorName || 'your tutor'} for confirmation.`)
                : scheduleMode === 'negotiate_with_teacher'
                  ? (isRTL
                    ? `وصلت رسالتك واقتراح الموعد البديل إلى ${selectedTutorName || 'المعلّم'} وإدارة الأكاديمية، وسنتواصل معك فور رد المعلّم لتثبيت الموعد.`
                    : `Your message and proposed time were delivered to ${selectedTutorName || 'the tutor'} and our coordinator.`)
                  : (isRTL
                    ? 'لا حاجة لاتخاذ أي خطوة إضافية الآن. سيتواصل معك منسّق الأكاديمية عبر واتساب على رقمك خلال ساعتين لتأكيد الموعد وإرسال رابط الدخول للحصّة.'
                    : 'Nothing else needed right now. Our coordinator will message your WhatsApp within 2 hours to confirm the time and send your class link.')}
            </p>

            <div className="wn-ft-ticket">
              <div className="wn-ft-ticket__ref">
                <div>
                  <span className="block text-xs text-[var(--wn-text-secondary)]">{isRTL ? 'رقم الحجز المرجعي' : 'Reference number'}</span>
                  <strong className="wn-ft-ticket__code" dir="ltr">{capturedLead?.referenceNumber || ''}</strong>
                </div>
                <button
                  type="button"
                  className="wn-ft-chip"
                  onClick={() => {
                    navigator.clipboard?.writeText(capturedLead?.referenceNumber || '');
                    setCopied(true);
                  }}
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>{copied ? (isRTL ? 'تم النسخ' : 'Copied') : (isRTL ? 'نسخ الرقم' : 'Copy ref')}</span>
                </button>
              </div>
              <ul className="wn-ft-summary-list">
                <li>
                  <span>{isFamilyBooking ? (isRTL ? 'عدد المتعلّمين' : 'Learners') : (isRTL ? 'المتعلّم' : 'Learner')}</span>
                  <strong>
                    {isFamilyBooking
                      ? (isRTL ? `${totalLearners} متعلّمين (${familyStudyMode === 'shared_siblings' ? 'حلقة إخوة إن أمكن' : 'تقييم مستقل لكل فرد'})` : `${totalLearners} learners`)
                      : (learnerRoster[0]?.label || form.studentName)}
                  </strong>
                </li>
                <li>
                  <span>{isRTL ? 'المسار الرئيسي' : 'Program'}</span>
                  <strong>{selectedTrackObj?.[isRTL ? 'ar' : 'en']}</strong>
                </li>
                {completedSchedule && (
                  <>
                    <li>
                      <span>{scheduleMode === 'negotiate_with_teacher' ? (isRTL ? 'الموعد المقترح' : 'Proposed time') : (isRTL ? 'الموعد المفضّل' : 'Preferred time')}</span>
                      <strong>{scheduleSummaryText} ({localTimezone})</strong>
                    </li>
                    <li>
                      <span>{isRTL ? 'المعلّم' : 'Tutor'}</span>
                      <strong>{selectedTutorName || (isRTL ? 'ترشيح الأكاديمية (الأسرع)' : 'Academy match')}</strong>
                    </li>
                  </>
                )}
              </ul>

              {isFamilyBooking && learnerRoster.length > 0 && (
                <ul className="wn-ft-family-roster mt-3">
                  {learnerRoster.map((item) => (
                    <li key={item.key}>
                      <strong>{item.label}</strong>
                      <span>{item.meta}</span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Live Safe Negotiation Thread on Confirmation Ticket */}
              {negotiationThread.length > 0 && (
                <div className="mt-4 pt-3 border-t border-[var(--wn-border)] space-y-2.5">
                  <strong className="text-xs text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                    <MessageSquare size={14} aria-hidden="true" />
                    <span>{isRTL ? 'محادثة تنسيق الموعد المرسلة للمعلّم:' : 'Scheduling messages sent to tutor:'}</span>
                  </strong>
                  <div className="wn-ft-negotiate-thread">
                    {negotiationThread.map((msg, idx) => (
                      <div key={msg._id || idx} className="wn-ft-negotiate-msg">
                        <div className="wn-ft-negotiate-msg__meta">
                          <strong>{msg.senderName || (isRTL ? 'أنت' : 'You')}</strong>
                          {msg.proposedDay && <span>{msg.proposedDay}{msg.proposedTime ? ` · ${msg.proposedTime}` : ''}</span>}
                        </div>
                        <p className="m-0">{msg.text}</p>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleSendFollowUpMessage} className="flex gap-2">
                    <input
                      className="wn-ft-input"
                      maxLength={400}
                      placeholder={isRTL ? 'أضف رسالة توضيحية أخرى للمعلّم...' : 'Add another note for the tutor...'}
                      value={followUpText}
                      onChange={(e) => setFollowUpText(e.target.value)}
                    />
                    <button type="submit" disabled={sendingFollowUp || !followUpText.trim()} className="wn-btn wn-btn--primary min-h-[44px]">
                      {sendingFollowUp ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                      <span>{isRTL ? 'إرسال' : 'Send'}</span>
                    </button>
                  </form>
                  {error ? <p role="alert" className="wn-ft-error">{error}</p> : null}
                </div>
              )}

              {isGift && form.wantsGiftCard && (
                <p className="mt-3 mb-0 text-xs text-[var(--wn-emerald-dark)] font-semibold">
                  {isRTL ? 'سنجهّز لك بطاقة الإهداء الرقمية، وتبقى الفواتير والتنسيق معك بهدوء.' : 'We will prepare the digital gift card while billing stays privately with you.'}
                </p>
              )}
            </div>

            {/* Magic Tracking & Live Replies Link */}
            {capturedLead?.trialId && capturedLead?.completionToken && (
              <div className="w-full max-w-xl rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-4 flex flex-wrap items-center justify-between gap-3 text-start">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">
                    {isRTL ? 'رابط متابعة ردّ المعلّم وتثبيت الموعد' : 'Your live tutor-reply & slot confirmation link'}
                  </strong>
                  <span className="block text-xs text-[var(--wn-text-secondary)]">
                    {isRTL
                      ? 'افتح هذا الرابط في أي وقت لمتابعة ردّ المعلّم وقبول الموعد المقترح بضغطة واحدة بدون كلمة مرور.'
                      : 'Open this private link anytime to read tutor replies and confirm your slot in one tap.'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <LocalizedLink
                    to={`/trial-track/${encodeURIComponent(capturedLead.trialId)}?t=${encodeURIComponent(capturedLead.completionToken)}`}
                    locale={locale}
                    className="wn-btn wn-btn--primary min-h-[42px] text-xs"
                  >
                    <MessageSquare size={14} aria-hidden="true" />
                    <span>{isRTL ? 'فتح صفحة المتابعة والمحادثة' : 'Open live tracker'}</span>
                  </LocalizedLink>
                  <button
                    type="button"
                    className="wn-ft-chip"
                    onClick={() => {
                      const url = `${window.location.origin}/${locale}/trial-track/${encodeURIComponent(capturedLead.trialId)}?t=${encodeURIComponent(capturedLead.completionToken)}`;
                      navigator.clipboard?.writeText(url);
                      setCopied(true);
                    }}
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>{isRTL ? 'نسخ رابط المتابعة' : 'Copy tracker link'}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="wn-ft-success__actions">
              <button type="button" className="wn-btn wn-btn--secondary min-h-[46px]" onClick={handleAddAnotherBooking}>
                <Plus size={16} aria-hidden="true" />
                <span>{isRTL ? 'تسجيل طلب جديد آخر' : 'Submit another request'}</span>
              </button>
              <LocalizedLink to="/" locale={locale} className="wn-btn wn-btn--primary min-h-[46px]">
                {isRTL ? 'العودة للصفحة الرئيسية' : 'Back to home'}
              </LocalizedLink>
            </div>

            <div className="wn-ft-secondary-wa">
              <span>{isRTL ? 'لديك استفسار عاجل قبل تواصل المنسّق؟' : 'Have an urgent question?'}</span>
              <button
                type="button"
                className="wn-ft-link-btn inline-flex items-center gap-1"
                onClick={() => openWhatsAppCta({
                  surface: 'free_trial_optional_wa',
                  target: capturedLead?.referenceNumber || '',
                  message: isRTL
                    ? `السلام عليكم، أود متابعة طلبي للحصة التجريبية.\nرقم الطلب: ${capturedLead?.referenceNumber || ''}\nالاسم: ${form.guardianName || form.studentName}`
                    : `Assalamu alaikum, following up on my trial request.\nRef: ${capturedLead?.referenceNumber || ''}\nName: ${form.guardianName || form.studentName}`,
                })}
              >
                <MessageCircle size={13} aria-hidden="true" />
                <span>{isRTL ? 'راسلنا عبر واتساب (اختياري)' : 'Message on WhatsApp (optional)'}</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {portfolioTeacher && (
        <TeacherPortfolioModal
          teacherId={portfolioTeacher.id}
          previewTeacher={portfolioTeacher.preview}
          localTimezone={localTimezone}
          onSelectTeacher={(tid) => handleChooseTutor(tid)}
          onSelectSlot={(tid, slotIso) => handleChooseTutorAndSlot(tid, slotIso)}
          onNegotiate={(tid) => handleStartNegotiation(tid)}
          onClose={() => setPortfolioTeacher(null)}
        />
      )}

      <GlobalFooter />
    </div>
  );
}
