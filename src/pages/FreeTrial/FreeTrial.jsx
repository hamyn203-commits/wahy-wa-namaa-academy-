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
  Users,
  Baby,
  Gift,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import { useI18n } from '../../i18n';
import { getStoredAttribution, getVisitorIdentity, trackIntent } from '../../lib/analytics';
import { openWhatsAppCta } from '../../lib/whatsapp';
import { dialCodeForCountry } from '../../lib/countryDialCodes';
import { createMetaEventId, readMetaBrowserIds, trackMetaEvent } from '../../lib/metaPixel';
import api from '../../lib/api';
import '../../styles/public-experience.css';

const RELATIONS = [
  { id: 'self_male', icon: UserRound, ar: 'لنفسي (رجل)', en: 'For myself (man)' },
  { id: 'self_female', icon: HeartHandshake, ar: 'لنفسي (سيدة)', en: 'For myself (woman)' },
  { id: 'child', icon: Baby, ar: 'لطفلي / لأبنائي', en: 'For my child' },
  { id: 'parent_gift', icon: Gift, ar: 'هدية بر الوالدين', en: 'Parents gift' },
];

const TRACKS = [
  { id: 'memorization', ar: 'الحفظ والمراجعة', en: 'Memorization' },
  { id: 'tajweed', ar: 'التلاوة والتجويد', en: 'Tajweed' },
  { id: 'foundation', ar: 'تأسيس الأطفال', en: 'Kids foundation' },
  { id: 'ijaza', ar: 'الإجازة بالسند', en: 'Ijazah' },
];

const AUDIENCE_TO_RELATION = {
  men: 'self_male',
  women: 'self_female',
  kids: 'child',
  gift: 'parent_gift',
  parents: 'parent_gift',
};

function readInterestedPlanId(searchParams) {
  const fromQuery = String(searchParams.get('plan') || searchParams.get('interestedPlanId') || '').trim();
  if (fromQuery) return fromQuery;
  try {
    return String(window.localStorage.getItem('wn_interested_plan_id') || '').trim();
  } catch {
    return '';
  }
}

export default function FreeTrial() {
  const { locale, isRTL } = useI18n();
  const [searchParams] = useSearchParams();
  const presetRelation = AUDIENCE_TO_RELATION[String(searchParams.get('audience') || '').toLowerCase()]
    || (['self_male', 'self_female', 'child', 'parent_gift'].includes(searchParams.get('relation'))
      ? searchParams.get('relation')
      : '');
  const presetTrack = String(searchParams.get('program') || searchParams.get('track') || '').trim();

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [bookingRef, setBookingRef] = useState('');
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState({
    beneficiaryRelation: presetRelation,
    track: TRACKS.some((item) => item.id === presetTrack) ? presetTrack : (presetRelation === 'child' ? 'foundation' : 'memorization'),
    preferredPeriod: 'evening',
    age: '',
    preferredTeacherGender: 'any',
    giftRecipientRelation: 'father',
    wantsGiftCard: true,
    studentName: '',
    countryCode: '+20',
    whatsapp: '',
    companyWebsite: '',
    interestedPlanId: '',
  });

  useEffect(() => {
    setForm((current) => ({ ...current, interestedPlanId: readInterestedPlanId(searchParams) }));
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    api.get('/api/system/geo')
      .then((geo) => {
        if (!active) return;
        const dial = geo?.dialCode || dialCodeForCountry(geo?.countryCode);
        setForm((current) => ({ ...current, countryCode: dial || current.countryCode }));
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const copy = useMemo(() => (isRTL ? {
    title: form.track === 'ijaza' ? 'احجز جلسة سماع وتقييم للإجازة مجاناً' : 'احجز حصتك التجريبية المجانية',
    subtitle: 'ثلاث خطوات قصيرة بدون كلمة مرور. الأكاديمية ترشّح المعلم الأنسب بعد الحجز.',
    next: 'متابعة',
    back: 'رجوع',
    submit: 'تأكيد الحجز',
    name: 'الاسم',
    whatsapp: 'رقم الواتساب',
    success: 'تم تأكيد طلب الحجز',
  } : {
    title: form.track === 'ijaza' ? 'Book a free Ijazah listening assessment' : 'Book your free trial session',
    subtitle: 'Three short steps, no password. The academy matches the right teacher after booking.',
    next: 'Continue',
    back: 'Back',
    submit: 'Confirm booking',
    name: 'Name',
    whatsapp: 'WhatsApp number',
    success: 'Your booking request is confirmed',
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
      if (form.beneficiaryRelation === 'child' && !(Number(form.age) >= 4 && Number(form.age) <= 17)) {
        setError(isRTL ? 'أدخل عمر الطفل بين 4 و 17 سنة' : 'Enter the child age between 4 and 17');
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

    setSubmitting(true);
    setError('');
    const attribution = getStoredAttribution() || {};
    const eventId = createMetaEventId();
    const browserIds = readMetaBrowserIds();
    const referenceNumber = `WAHY-TR-${Math.floor(100000 + Math.random() * 900000)}`;
    const resolvedGender = form.beneficiaryRelation === 'self_female'
      || (form.beneficiaryRelation === 'parent_gift' && form.giftRecipientRelation === 'mother')
      ? 'female'
      : 'male';

    try {
      await api.post('/api/trials', {
        referenceNumber,
        studentName: form.studentName.trim(),
        guardianName: form.beneficiaryRelation === 'child' || form.beneficiaryRelation === 'parent_gift'
          ? form.studentName.trim()
          : undefined,
        whatsapp: `${form.countryCode}${String(form.whatsapp).replace(/^0+/, '')}`,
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
        interestedPlanId: form.interestedPlanId || undefined,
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
              <span>{isRTL ? 'بدون كلمة مرور • أقل من 30 ثانية' : 'No password • under 30 seconds'}</span>
            </div>
            <h1 className="font-amiri text-3xl md:text-5xl font-bold text-[var(--wn-heading)] mb-3">{copy.title}</h1>
            <p className="text-[var(--wn-text-secondary)]">{copy.subtitle}</p>
          </div>

          {step !== 'success' ? (
            <form onSubmit={step === 3 ? handleSubmit : (event) => { event.preventDefault(); goNext(); }} className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 md:p-7 space-y-5">
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-semibold">
                {[1, 2, 3].map((num) => (
                  <div key={num} className={`rounded-xl px-2 py-2 ${step === num ? 'bg-[var(--wn-emerald-soft)]' : 'bg-[var(--wn-surface-sunken)]'}`}>
                    {isRTL ? `الخطوة ${num}` : `Step ${num}`}
                  </div>
                ))}
              </div>

              {step === 1 && (
                <>
                  <fieldset>
                    <legend className="font-semibold mb-2">{isRTL ? 'لمن التعلّم؟' : 'Who is learning?'}</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {RELATIONS.map(({ id, icon: Icon, ar, en }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => update({
                            beneficiaryRelation: id,
                            track: id === 'child' ? 'foundation' : form.track,
                            preferredTeacherGender: id === 'self_female' ? 'female' : id === 'self_male' ? 'male' : form.preferredTeacherGender,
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
                          onClick={() => update({ track: track.id })}
                          className={`min-h-[44px] rounded-xl border px-3 py-2 ${form.track === track.id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}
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
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          ['male', isRTL ? 'معلم' : 'Male teacher'],
                          ['female', isRTL ? 'معلمة' : 'Female teacher'],
                          ['any', isRTL ? 'الأنسب' : 'Best match'],
                        ].map(([id, label]) => (
                          <button key={id} type="button" onClick={() => update({ preferredTeacherGender: id })} className={`min-h-[44px] rounded-xl border ${form.preferredTeacherGender === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)]'}`}>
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
                  <div>
                    <label className="block text-sm font-semibold mb-1" htmlFor="trial-name">{copy.name}</label>
                    <input id="trial-name" className={fieldCls} value={form.studentName} onChange={(e) => update({ studentName: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1" htmlFor="trial-whatsapp">{copy.whatsapp}</label>
                    <div className="flex gap-2">
                      <input className={`${fieldCls} max-w-[96px]`} value={form.countryCode} onChange={(e) => update({ countryCode: e.target.value })} dir="ltr" />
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
              <p>{isRTL ? `رقم الحجز: ${bookingRef}` : `Booking ref: ${bookingRef}`}</p>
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
                  <span>{isRTL ? 'تأكيد الموعد عبر واتساب' : 'Confirm on WhatsApp'}</span>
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
