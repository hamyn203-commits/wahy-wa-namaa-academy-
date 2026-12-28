import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  HeartHandshake,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  UserRound,
  Baby,
  Gift,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import { useI18n } from '../../i18n';
import { useMarket } from '../../context/MarketProvider';
import { formatRegionalMoney } from '../../lib/regionalPricing';
import { intentPayload, readTrialIntent } from './trialIntent';
import { getStoredAttribution, getVisitorIdentity, trackIntent } from '../../lib/analytics';
import { openWhatsAppCta } from '../../lib/whatsapp';
import { dialCodeForCountry } from '../../lib/countryDialCodes';
import { createMetaEventId, readMetaBrowserIds, trackMetaEvent } from '../../lib/metaPixel';
import api from '../../lib/api';
import '../../styles/public-experience.css';

const RELATIONS = [
  { id: 'self_male', icon: UserRound, ar: 'لنفسي (رجل)', en: 'For myself (man)' },
  { id: 'self_female', icon: HeartHandshake, ar: 'لنفسي (سيدة)', en: 'For myself (woman)' },
  { id: 'child', icon: Baby, ar: 'لطفلي', en: 'For my child' },
  { id: 'parent_gift', icon: Gift, ar: 'هدية بر الوالدين', en: 'Parents gift' },
];

const TRACKS = [
  { id: 'assessment', ar: 'أحتاج إلى تحديد المستوى', en: 'Help me find my level' },
  { id: 'memorization', ar: 'الحفظ والمراجعة', en: 'Memorization' },
  { id: 'tajweed', ar: 'التلاوة والتجويد', en: 'Tajweed' },
  { id: 'foundation', ar: 'تأسيس القراءة', en: 'Reading foundations' },
  { id: 'ijaza', ar: 'الإجازة بالسند', en: 'Ijazah' },
];

const AUDIENCE_TO_RELATION = {
  men: 'self_male',
  women: 'self_female',
  kids: 'child',
  gift: 'parent_gift',
  parents: 'parent_gift',
};

export default function FreeTrial() {
  const [searchParams] = useSearchParams();
  return <TrialFlow key={searchParams.toString()} searchParams={searchParams} />;
}

function makeTrialReference() {
  return `WAHY-TR-${Math.floor(100000 + Math.random() * 900000)}`;
}

function TrialFlow({ searchParams }) {
  const { locale, isRTL } = useI18n();
  const { regionalPricing } = useMarket();
  const intent = readTrialIntent(searchParams, regionalPricing);
  const [skipPlan, setSkipPlan] = useState(false);
  const [skipTeacher, setSkipTeacher] = useState(false);
  const plan = skipPlan ? null : intent.plan;
  const teacherPreference = skipTeacher ? null : intent.teacherPreference;
  const presetRelation = AUDIENCE_TO_RELATION[String(searchParams.get('audience') || '').toLowerCase()]
    || (['self_male', 'self_female', 'child', 'parent_gift'].includes(searchParams.get('relation'))
      ? searchParams.get('relation')
      : intent.plan?.section === 'ladies' ? 'self_female' : '');
  const presetTrack = String(searchParams.get('program') || searchParams.get('track') || '').trim();

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [bookingRef, setBookingRef] = useState('');
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState({
    beneficiaryRelation: presetRelation,
    track: TRACKS.some((item) => item.id === presetTrack) ? presetTrack : 'assessment',
    preferredPeriod: 'evening',
    age: '',
    preferredTeacherGender: 'any',
    giftRecipientRelation: intent.plan?.section === 'ladies' ? 'mother' : 'father',
    wantsGiftCard: true,
    studentName: '',
    guardianName: '',
    childGender: '',
    dialEdited: false,
    countryCode: '+20',
    whatsapp: '',
    companyWebsite: '',
  });
  const isChild = form.beneficiaryRelation === 'child';
  const isGift = form.beneficiaryRelation === 'parent_gift';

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

  const copy = useMemo(() => (isRTL ? {
    title: form.track === 'ijaza' ? 'اطلب جلسة تقييم للإجازة' : 'اطلب حصّة تجريبية مجانية',
    subtitle: 'أخبرنا بهدفك والوقت المناسب لك. نراجع التوافر ونتواصل معك لتأكيد الموعد.',
    next: 'متابعة',
    back: 'رجوع',
    submit: 'إرسال الطلب المجاني',
    name: 'اسم المتعلّم',
    whatsapp: 'رقم الواتساب',
    success: 'استلمنا طلبك، والموعد بانتظار التأكيد',
  } : {
    title: form.track === 'ijaza' ? 'Request a free Ijazah assessment' : 'Request your free trial lesson',
    subtitle: 'Tell us your goal and preferred time. We will check availability and contact you to confirm.',
    next: 'Continue',
    back: 'Back',
    submit: 'Send free request',
    name: 'Learner’s name',
    whatsapp: 'WhatsApp number',
    success: 'Request received. Your time is awaiting confirmation.',
  }), [form.track, isRTL]);

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));

  const goNext = () => {
    setError('');
    if (step === 1) {
      if (!form.beneficiaryRelation) {
        setError(isRTL ? 'اختر الفئة أولاً' : 'Choose who the lesson is for');
        return;
      }
      trackIntent('trial_step1_completed', { relation: form.beneficiaryRelation, track: form.track });
      setStep(2);
      return;
    }
    if (step === 2) {
      if (isChild && !(Number.isInteger(Number(form.age)) && Number(form.age) >= 4 && Number(form.age) <= 17)) {
        setError(isRTL ? 'أدخل عمر الطفل بين 4 و 17 سنة' : 'Enter the child age between 4 and 17');
        return;
      }
      if (isChild && !form.childGender) {
        setError(isRTL ? 'حدّد جنس الطفل لاختيار الحلقة المناسبة' : 'Choose the child’s gender to help us match the class');
        return;
      }
      setStep(3);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    if (!form.studentName.trim() || !form.whatsapp.trim()) {
      setError(isRTL ? 'الاسم ورقم الواتساب مطلوبان' : 'Name and WhatsApp are required');
      return;
    }

    if ((isChild || isGift) && form.guardianName.trim().length < 2) {
      setError(isRTL ? 'أدخل اسم صاحب الطلب بشكل مستقل عن المتعلّم' : 'Enter the contact name separately from the learner’s name');
      return;
    }
    if (!/^\+?\d{1,4}$/.test(form.countryCode.trim()) || form.whatsapp.replace(/\D/g, '').length < 6) {
      setError(isRTL ? 'راجع مفتاح الدولة ورقم واتساب' : 'Check your dial code and WhatsApp number');
      return;
    }

    setSubmitting(true);
    setError('');
    const attribution = getStoredAttribution() || {};
    const eventId = createMetaEventId();
    const browserIds = readMetaBrowserIds();
    const referenceNumber = makeTrialReference();
    const resolvedGender = isChild ? form.childGender : form.beneficiaryRelation === 'self_female'
      || (form.beneficiaryRelation === 'parent_gift' && form.giftRecipientRelation === 'mother')
      ? 'female'
      : 'male';

    try {
      await api.post('/api/trials', {
        referenceNumber,
        studentName: form.studentName.trim(),
        guardianName: isChild || isGift ? form.guardianName.trim() : undefined,
        whatsapp: `+${form.countryCode.replace(/\D/g, '')}${form.whatsapp.replace(/\D/g, '').replace(/^0+/, '')}`,
        countryCode: form.countryCode,
        beneficiaryRelation: form.beneficiaryRelation,
        giftRecipientRelation: form.beneficiaryRelation === 'parent_gift' ? form.giftRecipientRelation : undefined,
        wantsGiftCard: form.beneficiaryRelation === 'parent_gift' ? form.wantsGiftCard : false,
        track: form.track,
        preferredTrack: form.track,
        age: form.beneficiaryRelation === 'child' ? Number(form.age) : undefined,
        gender: resolvedGender,
        preferredTeacherGender: form.beneficiaryRelation === 'self_female' || (form.beneficiaryRelation === 'parent_gift' && form.giftRecipientRelation === 'mother')
          ? 'female'
          : form.beneficiaryRelation === 'self_male' || (form.beneficiaryRelation === 'parent_gift' && form.giftRecipientRelation === 'father')
            ? 'male'
            : form.preferredTeacherGender,
        preferredPeriod: form.preferredPeriod,
        ...intentPayload(plan, teacherPreference),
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
      trackMetaEvent('Schedule', { content_name: form.track }, eventId);
      setBookingRef(referenceNumber);
      setStep('success');
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تسجيل الطلب الآن' : 'Could not submit the booking'));
    } finally {
      setSubmitting(false);
    }
  };

  const fieldCls = 'w-full min-h-[44px] rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-4 py-2.5 text-sm';

  return (
    <div className="wn-trial-surface min-h-screen flex flex-col" dir={isRTL ? 'rtl' : 'ltr'}>
      <SEOHead page={{ title: copy.title, description: copy.subtitle, url: '/free-trial', type: 'website' }} />
      <GlobalHeader />
      <main id="main-content" className="page-container py-10 flex-1">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] px-4 py-1.5 text-xs font-semibold mb-4">
              <Sparkles size={14} aria-hidden="true" />
              <span>{isRTL ? '٣ خطوات · بدون كلمة مرور أو دفع' : '3 steps · no password or payment'}</span>
            </div>
            <h1 className="font-amiri text-3xl md:text-5xl font-bold text-[var(--wn-heading)] mb-3">{copy.title}</h1>
            <p className="text-[var(--wn-text-secondary)]">{copy.subtitle}</p>
          </div>

          {step !== 'success' ? (
            <form onSubmit={step === 3 ? handleSubmit : (event) => { event.preventDefault(); goNext(); }} className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 md:p-7 space-y-5">
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-semibold">
                {[1, 2, 3].map((num) => (
                  <div key={num} aria-current={step === num ? 'step' : undefined} className={`rounded-xl px-1 py-3 font-bold ${step === num ? 'bg-[var(--wn-emerald-soft)]' : 'bg-[var(--wn-surface-sunken)]'}`}>
                    {num} · {(isRTL ? ['المتعلّم', 'التفضيلات', 'المراجعة'] : ['Learner', 'Preferences', 'Review'])[num - 1]}
                  </div>
                ))}
              </div>

              {(intent.invalidPlan || intent.invalidTeacher) && (
                <p role="status" className="rounded-xl bg-[var(--wn-gold-soft)] p-3 text-sm">
                  {isRTL ? 'تعذّر استعادة أحد اختيارات الرابط. يمكنك متابعة الطلب المجاني ومراجعة الاختيارات مع المنسّق.' : 'Some link preferences were unavailable. Continue with a free request and review options with the coordinator.'}
                </p>
              )}
              {(plan || teacherPreference) && (
                <aside className="rounded-xl bg-[var(--wn-emerald-soft)] px-4 py-3 space-y-3 text-sm leading-7">
                  {plan && <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>{isRTL ? plan.ar : plan.en} {plan.count && (isRTL ? `· ${plan.count} حصة للفرد` : `· ${plan.count} lessons per person`)}</strong>
                      <button type="button" className="underline underline-offset-4 min-h-[40px]" onClick={() => setSkipPlan(true)}>{isRTL ? 'إلغاء تفضيل الباقة' : 'Remove plan'}</button>
                    </div>
                    <p>
                      {plan.section && (plan.section === 'ladies' ? (isRTL ? 'السيدات' : 'Women') : (isRTL ? 'الرجال والأطفال' : 'Men and children'))}
                      {plan.country ? <bdi className="mx-1">{plan.country}</bdi> : null}
                      {isRTL ? `· عدد المتعلّمين للتقدير ${plan.learners}` : `· ${plan.learners} learner(s) in estimate`}
                    </p>
                    {plan.total ? <p>{isRTL ? 'إجمالي الباقة التقديري ' : 'Estimated package total '}<strong><bdi>{formatRegionalMoney(plan.total, regionalPricing.currency, locale)}</bdi></strong></p> :
                      <p>{isRTL ? 'نراجع العدد والتكلفة معك قبل الاشتراك.' : 'We will review the package and price before enrollment.'}</p>}
                    <p className="text-xs leading-6">{plan.learners > 1
                      ? (isRTL ? 'التكلفة تشمل العدد المختار. هذا الطلب لحصّة مجانية لمتعلّم واحد فقط، ونراجع توافق المجموعة قبل التسكين.' : 'The estimate includes everyone selected. This trial request is for one learner only. We check group compatibility before placement.')
                      : (isRTL ? 'الطلب لحصّة مجانية ولا يلزمك بالاشتراك.' : 'This free lesson request carries no subscription commitment.')}</p>
                  </div>}
                  {teacherPreference && <div>
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <strong className="break-words max-w-full">{isRTL ? 'المعلّم المفضّل' : 'Preferred tutor'} · <bdi>{intent.teacherName || (isRTL ? 'اختيارك من الدليل' : 'Your directory selection')}</bdi></strong>
                      <button type="button" className="underline underline-offset-4 min-h-[40px]" onClick={() => setSkipTeacher(true)}>{isRTL ? 'أفضّل ترشيحًا' : 'Suggest a tutor instead'}</button>
                    </div>
                    <p>{isRTL ? 'نسجّل تفضيلك ونراجع التوافق والتوافر قبل تأكيد الموعد.' : 'We record your preference and check suitability and availability before confirmation.'}</p>
                  </div>}
                </aside>
              )}
              {step === 1 && (
                <>
                  <fieldset>
                    <legend className="font-semibold mb-2">{isRTL ? 'لمن التعلّم؟' : 'Who is learning?'}</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {RELATIONS.map(({ id, icon: Icon, ar, en }) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={form.beneficiaryRelation === id}
                          onClick={() => update({
                            beneficiaryRelation: id,
                            preferredTeacherGender: id === 'self_female' ? 'female' : id === 'self_male' ? 'male' : 'any',
                          })}
                          className={`min-h-[52px] rounded-xl border px-3 py-3 text-start flex items-center gap-2 ${form.beneficiaryRelation === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}
                        >
                          <Icon size={18} aria-hidden="true" />
                          <span>{isRTL ? ar : en}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {form.beneficiaryRelation === 'self_female' && (
                    <p className="text-sm rounded-xl bg-[var(--wn-gold-soft)] px-3 py-2 flex items-start gap-2">
                      <ShieldCheck size={16} className="mt-0.5" aria-hidden="true" />
                      <span>{isRTL ? 'خصوصية كاملة: معلمات سيدات فقط، وبدون اشتراط تشغيل الكاميرا.' : 'Full privacy: female teachers only, camera is optional.'}</span>
                    </p>
                  )}
                  <fieldset>
                    <legend className="font-semibold mb-2">{isRTL ? 'المسار' : 'Program'}</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {TRACKS.map((track) => (
                        <button
                          key={track.id}
                          type="button"
                          aria-pressed={form.track === track.id}
                          onClick={() => update({ track: track.id })}
                          className={`min-h-[44px] rounded-xl border px-3 py-2 ${track.id === 'assessment' ? 'col-span-2' : ''} ${form.track === track.id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}
                        >
                          {isRTL ? track.ar : track.en}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}

              {step === 2 && (
                <>
                  <fieldset>
                    <legend className="font-semibold mb-2">{isRTL ? 'الوقت المفضل' : 'Preferred time'}</legend>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        ['morning', isRTL ? 'صباحاً' : 'Morning'],
                        ['evening', isRTL ? 'مساءً' : 'Evening'],
                        ['flexible', isRTL ? 'مرن' : 'Flexible'],
                      ].map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => update({ preferredPeriod: id })}
                          aria-pressed={form.preferredPeriod === id}
                          className={`min-h-[44px] rounded-xl border ${form.preferredPeriod === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  {form.beneficiaryRelation === 'child' && (
                    <div className="space-y-3">
                      <label className="block text-sm font-semibold" htmlFor="child-age">{isRTL ? 'عمر الطفل' : 'Child age'}</label>
                      <input id="child-age" className={fieldCls} type="number" min="4" max="17" value={form.age} onChange={(e) => update({ age: e.target.value })} />
                      <fieldset>
                        <legend className="text-sm font-semibold mb-1">{isRTL ? 'جنس الطفل' : 'Child’s gender'}</legend>
                        <div className="grid grid-cols-2 gap-2">
                          {['male', 'female'].map((gender) => (
                            <button key={gender} type="button" aria-pressed={form.childGender === gender}
                              className={`min-h-[44px] rounded-xl border ${form.childGender === gender ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}
                              onClick={() => update({ childGender: gender })}>
                              {gender === 'male' ? (isRTL ? 'ولد' : 'Boy') : (isRTL ? 'بنت' : 'Girl')}
                            </button>
                          ))}
                        </div>
                      </fieldset>
                      <p className="text-sm font-semibold">{isRTL ? 'تفضيل المعلّم' : 'Tutor preference'}</p>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          ['male', isRTL ? 'معلم' : 'Male teacher'],
                          ['female', isRTL ? 'معلمة' : 'Female teacher'],
                          ['any', isRTL ? 'الأنسب' : 'Best match'],
                        ].map(([id, label]) => (
                          <button key={id} type="button" aria-pressed={form.preferredTeacherGender === id} onClick={() => update({ preferredTeacherGender: id })} className={`min-h-[44px] rounded-xl border ${form.preferredTeacherGender === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {form.beneficiaryRelation === 'parent_gift' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => update({ giftRecipientRelation: 'father' })} className={`min-h-[44px] rounded-xl border ${form.giftRecipientRelation === 'father' ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}>
                          {isRTL ? 'للوالد — معلم' : 'For father — male teacher'}
                        </button>
                        <button type="button" onClick={() => update({ giftRecipientRelation: 'mother' })} className={`min-h-[44px] rounded-xl border ${form.giftRecipientRelation === 'mother' ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}>
                          {isRTL ? 'للوالدة — معلمة' : 'For mother — female teacher'}
                        </button>
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={form.wantsGiftCard} onChange={(e) => update({ wantsGiftCard: e.target.checked })} />
                        <span>{isRTL ? 'أريد بطاقة إهداء رقمية بعد التأكيد' : 'I want a digital gift card after confirmation'}</span>
                      </label>
                    </div>
                  )}
                </>
              )}

              {step === 3 && (
                <>
                  <p className="text-sm leading-7">
                    <strong>{RELATIONS.find((item) => item.id === form.beneficiaryRelation)?.[isRTL ? 'ar' : 'en']}</strong>
                    {isChild && (isRTL ? ` · ${form.age} سنة` : ` · age ${form.age}`)}
                    {' · '}{TRACKS.find((item) => item.id === form.track)?.[isRTL ? 'ar' : 'en']}
                    {' · '}{isRTL ? ({ morning: 'صباحًا', evening: 'مساءً', flexible: 'وقت مرن' })[form.preferredPeriod] : form.preferredPeriod}
                  </p>
                  <div>
                    <label className="block text-sm font-semibold mb-1" htmlFor="trial-name">{copy.name}</label>
                    <input id="trial-name" className={fieldCls} value={form.studentName} onChange={(e) => update({ studentName: e.target.value })} />
                  </div>
                  {(isChild || isGift) && <div>
                    <label className="block text-sm font-semibold mb-1" htmlFor="trial-contact">
                      {isChild ? (isRTL ? 'اسم وليّ الأمر' : 'Guardian’s name') : (isRTL ? 'اسم مُقدّم الهدية' : 'Gift giver’s name')}
                    </label>
                    <input id="trial-contact" className={fieldCls} maxLength={120} value={form.guardianName} onChange={(e) => update({ guardianName: e.target.value })} />
                  </div>}
                  <div>
                    <label className="block text-sm font-semibold mb-1" htmlFor="trial-whatsapp">{copy.whatsapp}</label>
                    <div className="flex gap-2" dir="ltr">
                      <input aria-label={isRTL ? 'مفتاح الدولة' : 'Dial code'} inputMode="tel" className={`${fieldCls} max-w-[84px]`} value={form.countryCode} onChange={(e) => update({ countryCode: e.target.value, dialEdited: true })} dir="ltr" />
                      <input id="trial-whatsapp" className={fieldCls} value={form.whatsapp} onChange={(e) => update({ whatsapp: e.target.value })} dir="ltr" inputMode="tel" />
                    </div>
                  </div>
                  <div className="absolute -left-[9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
                    <label htmlFor="company-website">Company website</label>
                    <input id="company-website" tabIndex={-1} autoComplete="off" value={form.companyWebsite} onChange={(e) => update({ companyWebsite: e.target.value })} />
                  </div>
                </>
              )}

              {error ? <p role="alert" className="text-sm text-[var(--wn-danger)]">{error}</p> : null}

              <div className="flex gap-2">
                {step > 1 && (
                  <button type="button" className="wn-btn wn-btn--secondary min-h-[44px]" onClick={() => setStep(step - 1)}>
                    {copy.back}
                  </button>
                )}
                <button type="submit" className="wn-btn wn-btn--primary min-h-[44px] flex-1" disabled={submitting}>
                  {step === 3 ? copy.submit : copy.next}
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-6 text-center space-y-4">
              <CheckCircle2 className="mx-auto text-[var(--wn-emerald)]" size={36} aria-hidden="true" />
              <h2 className="text-2xl font-bold">{copy.success}</h2>
              <p>{isRTL ? `رقم الطلب: ${bookingRef}` : `Request ref: ${bookingRef}`}</p>
              <p>{isRTL ? 'سنتواصل معك لمراجعة الوقت. لا داعي لإرسال طلب آخر.' : 'We’ll contact you about timing. There’s no need to submit again.'}</p>
              {form.beneficiaryRelation === 'parent_gift' && form.wantsGiftCard ? (
                <p className="text-sm">{isRTL ? 'سنتواصل معك لتجهيز بطاقة الإهداء، والفواتير تبقى لدى المُهدي.' : 'We will prepare the gift card. Billing stays with the giver.'}</p>
              ) : null}
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className="wn-btn wn-btn--primary min-h-[44px]"
                  onClick={() => openWhatsAppCta({
                    surface: 'free_trial',
                    target: bookingRef,
                    message: isRTL
                      ? `السلام عليكم، أود تأكيد حجز الحصة التجريبية.\nرقم الحجز: ${bookingRef}\nالاسم: ${form.studentName}`
                      : `Assalamu alaikum, I would like to confirm my trial booking.\nRef: ${bookingRef}\nName: ${form.studentName}`,
                  })}
                >
                  <MessageCircle size={16} aria-hidden="true" />
                  <span>{isRTL ? 'متابعة الطلب عبر واتساب' : 'Follow up on WhatsApp'}</span>
                </button>
                <button
                  type="button"
                  className="wn-btn wn-btn--secondary min-h-[44px]"
                  onClick={() => {
                    navigator.clipboard?.writeText(bookingRef);
                    setCopied(true);
                  }}
                >
                  <Copy size={16} aria-hidden="true" />
                  <span>{copied ? (isRTL ? 'تم النسخ' : 'Copied') : (isRTL ? 'نسخ الرقم' : 'Copy ref')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
      <GlobalFooter />
    </div>
  );
}
