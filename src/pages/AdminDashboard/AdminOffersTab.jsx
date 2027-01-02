import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Gift,
  Globe,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import EmptyState from '../../components/shared/EmptyState';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import api from '../../lib/api';

const TARGET_COUNTRY_CHOICES = [
  { code: 'EG', ar: 'مصر', en: 'Egypt' },
  { code: 'SA', ar: 'السعودية', en: 'Saudi Arabia' },
  { code: 'AE', ar: 'الإمارات', en: 'UAE' },
  { code: 'KW', ar: 'الكويت', en: 'Kuwait' },
  { code: 'QA', ar: 'قطر', en: 'Qatar' },
  { code: 'BH', ar: 'البحرين', en: 'Bahrain' },
  { code: 'OM', ar: 'عُمان', en: 'Oman' },
  { code: 'JO', ar: 'الأردن', en: 'Jordan' },
  { code: 'US', ar: 'أمريكا', en: 'USA' },
  { code: 'GB', ar: 'بريطانيا', en: 'UK' },
  { code: 'CA', ar: 'كندا', en: 'Canada' },
  { code: 'DE', ar: 'ألمانيا', en: 'Germany' },
  { code: 'FR', ar: 'فرنسا', en: 'France' },
  { code: 'AU', ar: 'أستراليا', en: 'Australia' },
  { code: 'TR', ar: 'تركيا', en: 'Turkey' },
];

const EMPTY_FORM = {
  slug: '',
  status: 'active',
  theme: 'emerald_gold',
  badgeAr: '',
  badgeEn: '',
  titleAr: '',
  titleEn: '',
  subtitleAr: '',
  subtitleEn: '',
  descriptionAr: '',
  descriptionEn: '',
  highlightsArText: '',
  highlightsEnText: '',
  discountLabelAr: '',
  discountLabelEn: '',
  discountPercent: 0,
  bonusSessions: 0,
  targetCountries: [],
  ctaLabelAr: 'احجز حصتك التجريبية المجانية الآن',
  ctaLabelEn: 'Book Your Free Trial Now',
  promoCode: '',
  targetAudience: 'all',
  lockedProgram: '',
  recommendedPlanKey: '',
  showAnnouncementBar: false,
  announcementTextAr: '',
  announcementTextEn: '',
  showInMobileApp: true,
  priority: 10,
  endsAt: '',
};

const QUICK_PRESETS = [
  {
    key: 'ramadan',
    labelAr: 'عرض رمضان المبارك',
    labelEn: 'Ramadan Special',
    values: {
      slug: 'ramadan-quran-offer',
      badgeAr: 'عرض رمضان المبارك',
      badgeEn: 'Ramadan Special Offer',
      titleAr: 'اجعل هذا الشهر بداية ختمتك مع كتاب الله',
      titleEn: 'Make This Month Your New Beginning with the Quran',
      subtitleAr: 'خطة حفظ ومراجعة وتجويد مرنة تناسب جدولك طوال الشهر الفضيل مع معلم أزهري مجاز.',
      subtitleEn: 'Flexible 1-on-1 Quran memorization and Tajweed plans tailored to your Ramadan schedule.',
      discountLabelAr: 'حصة تقييم مجانية + خطة ختمة مخصصة',
      discountLabelEn: 'Free Assessment + Custom Khatmah Plan',
      highlightsArText: 'معلّم أو معلّمة مجازة وفق اختيارك مع خصوصية تامة للسيدات\nمواعيد مرنة قبل الفجر أو بعد التراويح\nتقرير مستوى مفصّل بعد أول حصة مجانية',
      highlightsEnText: 'Certified male or female tutors with full ladies privacy\nFlexible slots tailored to your timezone\nDetailed level report after your free evaluation',
      promoCode: 'RAMADAN',
      targetAudience: 'all',
      lockedProgram: 'memorization',
      recommendedPlanKey: 'private',
      showAnnouncementBar: true,
      announcementTextAr: 'عرض رمضان المبارك: احجز حصة تقييم مجانية وخطة ختمة مخصصة الآن',
      announcementTextEn: 'Ramadan Offer: Book your free evaluation & custom Khatmah plan now',
      showInMobileApp: true,
      priority: 30,
    },
  },
  {
    key: 'siblings',
    labelAr: 'عرض الإخوة والعائلة',
    labelEn: 'Family & Siblings',
    values: {
      slug: 'family-siblings-offer',
      badgeAr: 'عرض الأسرة والإخوة',
      badgeEn: 'Family & Siblings Offer',
      titleAr: 'علّم أبناءك القرآن معاً في بيتٍ يملؤه النور',
      titleEn: 'Teach Your Children Quran Together from Home',
      subtitleAr: 'باقة ثنائية وعائلية مخصصة للإخوة مع متابعة أسبوعية لولي الأمر وتقارير حضور وحفظ.',
      subtitleEn: 'Dedicated siblings and family plans with weekly parent progress updates.',
      discountLabelAr: 'خصم خاص لباقة الإخوة والعائلة',
      discountLabelEn: 'Special Family Bundle Savings',
      highlightsArText: 'تسجيل أكثر من طفل من حساب ولي أمر واحد\nمعلمات متخصصات للأطفال والفتيات ومعلمون للبنين\nتقييم مجاني لكل طفل قبل اختيار الباقة',
      highlightsEnText: 'Manage multiple children under one parent account\nSpecialized kids tutors with dedicated female section\nComplimentary evaluation for each child first',
      promoCode: 'FAMILY',
      targetAudience: 'child',
      lockedProgram: 'foundation',
      recommendedPlanKey: 'mini',
      showAnnouncementBar: false,
      announcementTextAr: 'عرض الأسرة والإخوة: تقييم مجاني لأبنائك وباقة عائلية مرنة',
      announcementTextEn: 'Family & Siblings Offer: Free evaluation for your children',
      showInMobileApp: true,
      priority: 20,
    },
  },
  {
    key: 'fatiha',
    labelAr: 'دورة تصحيح الفاتحة والتجويد',
    labelEn: 'Fatiha & Tajweed Track',
    values: {
      slug: 'fatiha-tajweed-offer',
      badgeAr: 'دورة تصحيح التلاوة',
      badgeEn: 'Recitation Correction',
      titleAr: 'أتقِن سورة الفاتحة وأحكام التجويد بلغة عملية ميسّرة',
      titleEn: 'Master Surah Al-Fatiha & Practical Tajweed Step by Step',
      subtitleAr: 'مثالية للمشغولين والمهنيين والأمهات — تطبيق عملي مباشر داخل الحصة بدون تعقيد نظري.',
      subtitleEn: 'Ideal for busy professionals and parents — direct practical recitation correction.',
      discountLabelAr: 'جلسة فحص مخارج وتجويد مجانية',
      discountLabelEn: 'Free Makharij & Tajweed Check',
      highlightsArText: 'تصحيح فوري لمخارج الحروف والمدود والغنن\nحصص 30 أو 60 دقيقة حسب وقتك\nشهادة إتمام وخطة متابعة أسبوعية',
      highlightsEnText: 'Live Makharij & Tajweed mastery with certified scholars\n30 or 60-minute sessions fitting your schedule\nWeekly feedback and measurable milestones',
      promoCode: 'TAJWEED',
      targetAudience: 'all',
      lockedProgram: 'tajweed',
      recommendedPlanKey: 'private',
      showAnnouncementBar: false,
      announcementTextAr: 'احجز جلسة فحص مخارج وتصحيح الفاتحة مجاناً الآن',
      announcementTextEn: 'Book your free Surah Al-Fatiha & Tajweed check now',
      showInMobileApp: true,
      priority: 15,
    },
  },
  {
    key: 'ladies',
    labelAr: 'عرض قسم السيدات',
    labelEn: 'Ladies Exclusive',
    values: {
      slug: 'ladies-quran-circle',
      badgeAr: 'قسم السيدات · خصوصية تامة',
      badgeEn: 'Ladies Section · Full Privacy',
      titleAr: 'رفقة قرآنية هادئة بإشراف معلمات مجازات بالكامل',
      titleEn: 'Calm Quran Companionship Exclusively with Female Scholars',
      subtitleAr: 'بيئة تعليمية نسائية 100% للتحفيظ والتجويد والإجازة بمواعيد تناسب الأمهات والطالبات.',
      subtitleEn: '100% female-led environment for memorization, Tajweed, and Ijazah.',
      discountLabelAr: 'أول حصة تقييم مجانية مع معلمة مجازة',
      discountLabelEn: 'First Evaluation Free with a Female Tutor',
      highlightsArText: 'طاقم معلمات 100% مع خصوصية تامة\nمواعيد صباحية ومسائية مرنة للأمهات\nحلقات فردية أو ثنائية حسب راحتك',
      highlightsEnText: '100% verified female tutors with strict privacy\nMorning & evening slots ideal for mothers\nPrivate or small-group circles tailored to you',
      promoCode: 'LADIES',
      targetAudience: 'self_female',
      lockedProgram: 'memorization',
      recommendedPlanKey: 'private',
      showAnnouncementBar: false,
      announcementTextAr: 'قسم السيدات: احجزي حصتك المجانية مع معلمة مجازة بخصوصية تامة',
      announcementTextEn: 'Ladies Section: Book your free evaluation with a female scholar',
      showInMobileApp: true,
      priority: 15,
    },
  },
  {
    key: 'gulf_welcome',
    labelAr: 'عرض إنقاذ الخليج والإمارات',
    labelEn: 'Gulf / UAE Welcome Offer',
    values: {
      slug: 'gulf-welcome-offer',
      badgeAr: 'عرض ترحيبي خاص لدول الخليج',
      badgeEn: 'Exclusive Gulf Welcome Offer',
      titleAr: 'ابدأ رحلتك القرآنية بخصم ترحيبي 20% لأول شهر + حصة هدية',
      titleEn: 'Start with 20% Off Your First Month + 1 Bonus Session',
      subtitleAr: 'عرض مخصّص للأسر والطلاب في الإمارات والسعودية والكويت وقطر بمرونة كاملة في المواعيد.',
      subtitleEn: 'Tailored welcome savings for families & learners in UAE, Saudi Arabia, Kuwait, and Qatar.',
      discountLabelAr: 'خصم 20% لأول شهر + حصة هدية مجانية',
      discountLabelEn: '20% Off First Month + 1 Free Bonus Session',
      discountPercent: 20,
      bonusSessions: 1,
      targetCountries: ['AE', 'SA', 'KW', 'QA', 'BH', 'OM'],
      highlightsArText: 'خصم ترحيبي 20% على أول شهر اشتراك\nحصة إضافية هدية عند تفعيل الباقة خلال 48 ساعة من التقييم\nاختيار حر بين المعلمين والمعلمات المجازين بالسند المتصل',
      highlightsEnText: '20% welcome savings on your first month\n1 bonus session when enrolling within 48h of your trial\nCertified male & female Quran scholars matching your timezone',
      promoCode: 'GULF20',
      targetAudience: 'all',
      lockedProgram: 'memorization',
      recommendedPlanKey: 'private',
      showAnnouncementBar: true,
      announcementTextAr: 'عرض خاص لأهلنا في الخليج: خصم 20% لأول شهر + حصة هدية بعد التقييم المجاني',
      announcementTextEn: 'Gulf Special: 20% off your first month + 1 bonus session after free evaluation',
      showInMobileApp: true,
      priority: 35,
    },
  },
];

function toDatetimeLocal(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminOffersTab() {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  // Deep-link launcher from Geo-Pricing Matrix: /admin?tab=offers&createGeoOffer=AE
  useEffect(() => {
    const geoCode = String(searchParams.get('createGeoOffer') || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(geoCode)) return;
    const matchCountry = TARGET_COUNTRY_CHOICES.find((c) => c.code === geoCode);
    const arName = matchCountry?.ar || geoCode;
    const enName = matchCountry?.en || geoCode;
    setEditingId('');
    setForm({
      ...EMPTY_FORM,
      slug: `welcome-${geoCode.toLowerCase()}-offer`,
      status: 'active',
      badgeAr: `عرض ترحيبي خاص · ${arName}`,
      badgeEn: `Exclusive Welcome Offer · ${enName}`,
      titleAr: `عرض خاص لأهلنا في ${arName}: خصم ترحيبي 20% + حصة هدية`,
      titleEn: `Special Offer for ${enName}: 20% Off First Month + 1 Bonus Session`,
      subtitleAr: `صمّمنا لك هذا العرض الترحيبي المخصّص لطلاب وأسر ${arName} لبدء رحلة القرآن الكريم بتكلفة ميسّرة ومعلم أزهري مجاز.`,
      subtitleEn: `Tailored welcome offer for learners and families in ${enName} with certified Al-Azhar scholars.`,
      discountLabelAr: 'خصم 20% لأول شهر + حصة هدية مجانية',
      discountLabelEn: '20% Off First Month + 1 Bonus Session',
      discountPercent: 20,
      bonusSessions: 1,
      targetCountries: [geoCode],
      promoCode: `${geoCode}20`,
      recommendedPlanKey: 'private',
      showAnnouncementBar: true,
      announcementTextAr: `عرض خاص لزوار ${arName}: خصم 20% لأول شهر + حصة هدية مجانية`,
      announcementTextEn: `Special ${enName} offer: 20% off first month + 1 bonus session`,
      showInMobileApp: true,
      priority: 40,
    });
    setShowForm(true);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('createGeoOffer');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadOffers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/offers/admin/list', { auth: true });
      setOffers(Array.isArray(res?.offers) ? res.offers : []);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحميل العروض والحملات' : 'Failed to load campaign offers'));
    } finally {
      setLoading(false);
    }
  }, [isRTL, toast]);

  useEffect(() => {
    loadOffers();
  }, [loadOffers]);

  const startCreate = (preset = null) => {
    setEditingId('');
    setForm(preset ? { ...EMPTY_FORM, ...preset.values } : { ...EMPTY_FORM });
    setShowForm(true);
  };

  const startEdit = (offer) => {
    setEditingId(offer._id);
    setForm({
      slug: offer.slug || '',
      status: offer.status || 'draft',
      theme: offer.theme || 'emerald_gold',
      badgeAr: offer.badgeAr || '',
      badgeEn: offer.badgeEn || '',
      titleAr: offer.titleAr || '',
      titleEn: offer.titleEn || '',
      subtitleAr: offer.subtitleAr || '',
      subtitleEn: offer.subtitleEn || '',
      descriptionAr: offer.descriptionAr || '',
      descriptionEn: offer.descriptionEn || '',
      highlightsArText: Array.isArray(offer.highlightsAr) ? offer.highlightsAr.join('\n') : '',
      highlightsEnText: Array.isArray(offer.highlightsEn) ? offer.highlightsEn.join('\n') : '',
      discountLabelAr: offer.discountLabelAr || '',
      discountLabelEn: offer.discountLabelEn || '',
      discountPercent: Number(offer.discountPercent || 0),
      bonusSessions: Number(offer.bonusSessions || 0),
      targetCountries: Array.isArray(offer.targetCountries) ? offer.targetCountries : [],
      ctaLabelAr: offer.ctaLabelAr || EMPTY_FORM.ctaLabelAr,
      ctaLabelEn: offer.ctaLabelEn || EMPTY_FORM.ctaLabelEn,
      promoCode: offer.promoCode || '',
      targetAudience: offer.targetAudience || 'all',
      lockedProgram: offer.lockedProgram || '',
      recommendedPlanKey: offer.recommendedPlanKey || '',
      showAnnouncementBar: Boolean(offer.showAnnouncementBar),
      announcementTextAr: offer.announcementTextAr || '',
      announcementTextEn: offer.announcementTextEn || '',
      showInMobileApp: offer.showInMobileApp !== false,
      priority: Number(offer.priority ?? 10),
      endsAt: toDatetimeLocal(offer.endsAt),
    });
    setShowForm(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        slug: form.slug,
        status: form.status,
        theme: form.theme,
        badgeAr: form.badgeAr,
        badgeEn: form.badgeEn,
        titleAr: form.titleAr,
        titleEn: form.titleEn,
        subtitleAr: form.subtitleAr,
        subtitleEn: form.subtitleEn,
        descriptionAr: form.descriptionAr,
        descriptionEn: form.descriptionEn,
        highlightsAr: form.highlightsArText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        highlightsEn: form.highlightsEnText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        discountLabelAr: form.discountLabelAr,
        discountLabelEn: form.discountLabelEn,
        discountPercent: Number(form.discountPercent || 0),
        bonusSessions: Number(form.bonusSessions || 0),
        targetCountries: Array.isArray(form.targetCountries) ? form.targetCountries : [],
        ctaLabelAr: form.ctaLabelAr,
        ctaLabelEn: form.ctaLabelEn,
        promoCode: form.promoCode,
        targetAudience: form.targetAudience,
        lockedProgram: form.lockedProgram,
        recommendedPlanKey: form.recommendedPlanKey,
        showAnnouncementBar: form.showAnnouncementBar,
        announcementTextAr: form.announcementTextAr,
        announcementTextEn: form.announcementTextEn,
        showInMobileApp: form.showInMobileApp,
        priority: Number(form.priority || 10),
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      };

      if (editingId) {
        await api.put(`/api/offers/admin/${editingId}`, payload, { auth: true });
        toast.success(isRTL ? 'تم تحديث العرض ونشره بنجاح' : 'Offer updated successfully');
      } else {
        await api.post('/api/offers/admin', payload, { auth: true });
        toast.success(isRTL ? 'تم إنشاء العرض بنجاح — جاهز للإعلانات!' : 'Offer created — ready for ads!');
      }
      setShowForm(false);
      setEditingId('');
      await loadOffers();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر حفظ العرض' : 'Could not save offer'));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (offer) => {
    if (busyId) return;
    setBusyId(offer._id);
    const nextStatus = offer.status === 'active' ? 'draft' : 'active';
    try {
      await api.put(`/api/offers/admin/${offer._id}`, { status: nextStatus }, { auth: true });
      toast.success(
        nextStatus === 'active'
          ? (isRTL ? 'تم تفعيل العرض على الموقع والتطبيق ✓' : 'Offer activated live ✓')
          : (isRTL ? 'تم إيقاف العرض مؤقتاً' : 'Offer paused')
      );
      await loadOffers();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تغيير الحالة' : 'Status update failed'));
    } finally {
      setBusyId('');
    }
  };

  const deleteOffer = async (offer) => {
    if (busyId) return;
    if (typeof window !== 'undefined' && !window.confirm(isRTL ? `حذف العرض "${offer.titleAr}" نهائياً؟` : `Delete offer "${offer.slug}" permanently?`)) {
      return;
    }
    setBusyId(offer._id);
    try {
      await api.delete(`/api/offers/admin/${offer._id}`, { auth: true });
      toast.success(isRTL ? 'تم حذف العرض' : 'Offer deleted');
      await loadOffers();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر حذف العرض' : 'Delete failed'));
    } finally {
      setBusyId('');
    }
  };

  const copyAdUrl = async (offer) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
    const adUrl = `${origin}/${locale || 'ar'}/offers/${offer.slug}?utm_source=meta&utm_medium=paid&utm_campaign=${encodeURIComponent(offer.slug)}`;
    try {
      await navigator.clipboard.writeText(adUrl);
      toast.success(isRTL ? 'تم نسخ رابط الحملة الممولة (مجهّز بـ UTM)!' : 'UTM-tagged ad campaign link copied!');
    } catch {
      toast.error(isRTL ? 'تعذّر النسخ التلقائي' : 'Could not copy automatically');
    }
  };

  const inputCls =
    'w-full min-h-[42px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-sm text-[var(--wn-text-primary)]';

  return (
    <div className="space-y-5">
      {/* Header & Quick Launch Templates */}
      <div className="wn-dashboard-surface space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
              <Gift size={20} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'محرك الحملات والعروض الديناميكية' : 'Dynamic Campaigns & Offers CMS'}</span>
            </h2>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
              {isRTL
                ? 'أطلق أي عرض موسمي أو دورة أو حملة إعلانية خلال دقيقة بدون تعديل الكود — برابط مستقل /offers/:slug وشريط علوي اختياري وبطاقة في تطبيق الطالب.'
                : 'Launch seasonal offers, campaigns, and landing pages in 60 seconds with /offers/:slug, optional top banner, and Student App spotlight.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadOffers}
              disabled={loading}
              className="wn-btn wn-btn--secondary min-h-[42px]"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => startCreate(null)}
              className="wn-btn wn-btn--primary min-h-[42px]"
            >
              <Plus size={16} aria-hidden="true" />
              <span>{isRTL ? 'إنشاء عرض جديد' : 'New Campaign Offer'}</span>
            </button>
          </div>
        </div>

        {/* 1-Click Campaign Templates */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--wn-border)]">
          <span className="text-xs font-bold text-[var(--wn-text-secondary)] inline-flex items-center gap-1">
            <Sparkles size={13} className="text-[var(--wn-text-gold)]" aria-hidden="true" />
            {isRTL ? 'قوالب جاهزة بضغطة واحدة:' : '1-Click Quick Templates:'}
          </span>
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => startCreate(preset)}
              className="min-h-[34px] rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90"
            >
              + {isRTL ? preset.labelAr : preset.labelEn}
            </button>
          ))}
        </div>
      </div>

      {/* Create / Edit Form */}
      {showForm ? (
        <form onSubmit={handleSave} className="wn-dashboard-surface space-y-4 border-2 border-[var(--wn-emerald)]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
              {editingId
                ? (isRTL ? 'تعديل العرض الحالي' : 'Edit Campaign Offer')
                : (isRTL ? 'إنشاء عرض وحملة جديدة' : 'Create New Campaign Offer')}
            </h3>
            <button
              type="button"
              onClick={() => { setShowForm(false); setEditingId(''); }}
              className="text-xs font-bold text-[var(--wn-text-secondary)] underline"
            >
              {isRTL ? 'إغلاق النموذج' : 'Cancel'}
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الرابط المختصر (Slug بالإنكليزية) *' : 'URL Slug *'}</span>
              <input
                type="text"
                dir="ltr"
                required
                placeholder="ramadan-2027"
                value={form.slug}
                onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') }))}
                className={inputCls}
              />
              <span className="block font-mono text-xs font-normal text-[var(--wn-text-tertiary)]" dir="ltr">
                /ar/offers/{form.slug || 'my-offer'}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الحالة' : 'Status'}</span>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                className={inputCls}
              >
                <option value="active">{isRTL ? 'نشط ومنشور الآن' : 'Active (Live)'}</option>
                <option value="draft">{isRTL ? 'مسودة (مخفي)' : 'Draft (Hidden)'}</option>
                <option value="archived">{isRTL ? 'مؤرشف' : 'Archived'}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'تاريخ انتهاء العرض (للعدّاد التنازلي — اختياري)' : 'End Date (Countdown — Optional)'}</span>
              <input
                type="datetime-local"
                value={form.endsAt}
                onChange={(e) => setForm((p) => ({ ...p, endsAt: e.target.value }))}
                className={inputCls}
              />
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'العنوان الرئيسي (عربي) *' : 'Headline (Arabic) *'}</span>
              <input
                type="text"
                required
                value={form.titleAr}
                onChange={(e) => setForm((p) => ({ ...p, titleAr: e.target.value }))}
                placeholder="مثال: عرض رمضان المبارك للتحفيظ والتجويد"
                className={inputCls}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'العنوان الرئيسي (إنجليزي — اختياري)' : 'Headline (English — Optional)'}</span>
              <input
                type="text"
                dir="ltr"
                value={form.titleEn}
                onChange={(e) => setForm((p) => ({ ...p, titleEn: e.target.value }))}
                placeholder="Ramadan Special Quran Offer"
                className={inputCls}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الشارة العلوية (عربي)' : 'Top Badge (Arabic)'}</span>
              <input
                type="text"
                value={form.badgeAr}
                onChange={(e) => setForm((p) => ({ ...p, badgeAr: e.target.value }))}
                placeholder="عرض لفترة محدودة"
                className={inputCls}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'ميزة الخصم / الهدية (عربي)' : 'Discount / Gift Highlight (Arabic)'}</span>
              <input
                type="text"
                value={form.discountLabelAr}
                onChange={(e) => setForm((p) => ({ ...p, discountLabelAr: e.target.value }))}
                placeholder="مثال: خصم 20% لأول شهر + تقييم مجاني"
                className={inputCls}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الوصف المختصر (عربي)' : 'Subtitle (Arabic)'}</span>
              <textarea
                rows={2}
                value={form.subtitleAr}
                onChange={(e) => setForm((p) => ({ ...p, subtitleAr: e.target.value }))}
                className={`${inputCls} resize-y`}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الوصف المختصر (إنجليزي)' : 'Subtitle (English)'}</span>
              <textarea
                rows={2}
                dir="ltr"
                value={form.subtitleEn}
                onChange={(e) => setForm((p) => ({ ...p, subtitleEn: e.target.value }))}
                className={`${inputCls} resize-y`}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'أبرز المزايا (سطر لكل ميزة — عربي)' : 'Highlights (1 per line — Arabic)'}</span>
              <textarea
                rows={3}
                value={form.highlightsArText}
                onChange={(e) => setForm((p) => ({ ...p, highlightsArText: e.target.value }))}
                placeholder={'معلّم مجاز بالسند\nمواعيد مرنة\nتقييم مجاني'}
                className={`${inputCls} resize-y`}
              />
            </label>
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'أبرز المزايا (سطر لكل ميزة — إنجليزي)' : 'Highlights (1 per line — English)'}</span>
              <textarea
                rows={3}
                dir="ltr"
                value={form.highlightsEnText}
                onChange={(e) => setForm((p) => ({ ...p, highlightsEnText: e.target.value }))}
                className={`${inputCls} resize-y`}
              />
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الجمهور المستهدف' : 'Target Audience'}</span>
              <select
                value={form.targetAudience}
                onChange={(e) => setForm((p) => ({ ...p, targetAudience: e.target.value }))}
                className={inputCls}
              >
                <option value="all">{isRTL ? 'الجميع (عام)' : 'Everyone'}</option>
                <option value="self_female">{isRTL ? 'السيدات (قسم النساء)' : 'Ladies'}</option>
                <option value="child">{isRTL ? 'الأطفال والأسرة' : 'Children & Families'}</option>
                <option value="parent_gift">{isRTL ? 'هدية بر الوالدين' : 'Parents Gift'}</option>
                <option value="self_male">{isRTL ? 'الرجال والكبار' : 'Men / Adults'}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'المسار المحدد مسبقاً' : 'Preselected Program'}</span>
              <select
                value={form.lockedProgram}
                onChange={(e) => setForm((p) => ({ ...p, lockedProgram: e.target.value }))}
                className={inputCls}
              >
                <option value="">{isRTL ? 'يختاره الطالب' : 'Student chooses'}</option>
                <option value="memorization">{isRTL ? 'الحفظ والمراجعة' : 'Memorization'}</option>
                <option value="tajweed">{isRTL ? 'التلاوة والتجويد' : 'Tajweed'}</option>
                <option value="foundation">{isRTL ? 'تأسيس القراءة والأطفال' : 'Kids Foundation'}</option>
                <option value="ijaza">{isRTL ? 'الإجازة بالسند' : 'Ijazah'}</option>
                <option value="assessment">{isRTL ? 'تحديد المستوى' : 'Assessment'}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'الباقة الموصى بها' : 'Recommended Plan'}</span>
              <select
                value={form.recommendedPlanKey}
                onChange={(e) => setForm((p) => ({ ...p, recommendedPlanKey: e.target.value }))}
                className={inputCls}
              >
                <option value="">{isRTL ? 'بدون تحديد' : 'None'}</option>
                <option value="focused">{isRTL ? 'جماعية مركّزة' : 'Focused Group'}</option>
                <option value="mini">{isRTL ? 'ثنائية / إخوة' : 'Siblings / Mini'}</option>
                <option value="private">{isRTL ? 'فردية 1-on-1' : 'Private 1-on-1'}</option>
                <option value="private_intensive">{isRTL ? 'مكثّفة / إجازة' : 'Intensive / Ijazah'}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
              <span>{isRTL ? 'كود العرض (اختياري)' : 'Promo Code (Optional)'}</span>
              <input
                type="text"
                dir="ltr"
                value={form.promoCode}
                onChange={(e) => setForm((p) => ({ ...p, promoCode: e.target.value.toUpperCase() }))}
                placeholder="RAMADAN20"
                className={inputCls}
              />
            </label>
          </div>

          {/* Geo-Targeted Market & Structured Discount Controls */}
          <div className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)]/35 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                <Globe size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>
                  {isRTL
                    ? 'الاستهداف الجغرافي للعرض (يظهر تلقائيًا في صفحة الأسعار والشريط العلوي لزوار هذه الدول فقط)'
                    : 'Geo-Targeting (shows automatically on Plans & Top Bar only to visitors from selected countries)'}
                </span>
              </span>
              <span className="text-[11px] font-bold text-[var(--wn-text-secondary)]">
                {form.targetCountries.length === 0
                  ? (isRTL ? 'عالمي — يظهر لكل الدول' : 'Global — All Countries')
                  : (isRTL ? `مخصّص لـ ${form.targetCountries.length} دولة` : `${form.targetCountries.length} countries`)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, targetCountries: [] }))}
                className={`min-h-[32px] rounded-full border px-3 text-xs font-bold transition ${
                  form.targetCountries.length === 0
                    ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                    : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)]'
                }`}
              >
                {isRTL ? 'كل الدول (عالمي)' : 'All Countries (Global)'}
              </button>
              {TARGET_COUNTRY_CHOICES.map((c) => {
                const active = form.targetCountries.includes(c.code);
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        targetCountries: active
                          ? p.targetCountries.filter((x) => x !== c.code)
                          : [...p.targetCountries, c.code],
                      }))
                    }
                    className={`min-h-[32px] rounded-full border px-3 text-xs font-bold transition ${
                      active
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
                    }`}
                  >
                    {isRTL ? c.ar : c.en} ({c.code})
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
                <span>{isRTL ? 'نسبة الخصم الترحيبي % (اختياري، 0–80)' : 'Welcome Discount % (0–80)'}</span>
                <input
                  type="number"
                  min={0}
                  max={80}
                  value={form.discountPercent}
                  onChange={(e) => setForm((p) => ({ ...p, discountPercent: Math.max(0, Math.min(80, Number(e.target.value || 0))) }))}
                  className={inputCls}
                />
              </label>
              <label className="block space-y-1 text-xs font-bold text-[var(--wn-heading)]">
                <span>{isRTL ? 'عدد الحصص الهدية المجانية (0–8)' : 'Bonus Free Sessions (0–8)'}</span>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={form.bonusSessions}
                  onChange={(e) => setForm((p) => ({ ...p, bonusSessions: Math.max(0, Math.min(8, Number(e.target.value || 0))) }))}
                  className={inputCls}
                />
              </label>
            </div>
          </div>

          {/* Distribution Channels */}
          <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-5 text-xs font-bold text-[var(--wn-heading)]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.showAnnouncementBar}
                  onChange={(e) => setForm((p) => ({ ...p, showAnnouncementBar: e.target.checked }))}
                />
                <span>{isRTL ? 'إظهار كشريط إعلان علوي حي في الموقع' : 'Show as live top announcement bar on Web'}</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.showInMobileApp}
                  onChange={(e) => setForm((p) => ({ ...p, showInMobileApp: e.target.checked }))}
                />
                <span>{isRTL ? 'إظهار كبطاقة عرض حيّة في تطبيق الطالب' : 'Show as live spotlight card in Student App'}</span>
              </label>
            </div>
            {form.showAnnouncementBar ? (
              <div className="grid gap-3 md:grid-cols-2">
                <input
                  type="text"
                  value={form.announcementTextAr}
                  onChange={(e) => setForm((p) => ({ ...p, announcementTextAr: e.target.value }))}
                  placeholder={isRTL ? 'نص الشريط العلوي بالعربية (سطر واحد مختصر)' : 'Top bar text (Arabic)'}
                  className={inputCls}
                />
                <input
                  type="text"
                  dir="ltr"
                  value={form.announcementTextEn}
                  onChange={(e) => setForm((p) => ({ ...p, announcementTextEn: e.target.value }))}
                  placeholder="Top bar text (English)"
                  className={inputCls}
                />
              </div>
            ) : null}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => { setShowForm(false); setEditingId(''); }}
              className="wn-btn wn-btn--secondary min-h-[42px]"
            >
              {isRTL ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="wn-btn wn-btn--primary min-h-[42px]"
            >
              {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}
              <span>{editingId ? (isRTL ? 'حفظ التعديلات' : 'Save Changes') : (isRTL ? 'حفظ وإطلاق العرض' : 'Save & Launch Offer')}</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Offers List */}
      {loading ? (
        <div className="wn-dashboard-surface p-8 text-center text-sm text-[var(--wn-text-secondary)]">
          <Loader2 size={20} className="animate-spin inline me-2" aria-hidden="true" />
          {isRTL ? 'جارٍ تحميل العروض والحملات...' : 'Loading campaign offers...'}
        </div>
      ) : offers.length === 0 ? (
        <div className="wn-dashboard-surface">
          <EmptyState
            icon={Gift}
            title={isRTL ? 'لا توجد عروض ديناميكية بعد' : 'No dynamic offers yet'}
            description={
              isRTL
                ? 'اضغط على أحد القوالب الجاهزة أعلاه أو "إنشاء عرض جديد" لإطلاق أول حملة إعلانية خلال دقيقة.'
                : 'Click a quick template above or "New Campaign Offer" to launch your first campaign in 60 seconds.'
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {offers.map((offer) => {
            const views = Number(offer.stats?.views || 0);
            const clicks = Number(offer.stats?.ctaClicks || 0);
            const ctr = views > 0 ? Math.round((clicks / views) * 1000) / 10 : 0;
            const isBusy = busyId === offer._id;
            return (
              <article key={offer._id} className="wn-dashboard-surface space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                          offer.isLiveNow
                            ? 'bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]'
                            : offer.isExpired
                              ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                              : 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
                        }`}
                      >
                        {offer.isLiveNow
                          ? (isRTL ? 'نشط الآن ●' : 'Live ●')
                          : offer.isExpired
                            ? (isRTL ? 'منتهي المدة' : 'Expired')
                            : (isRTL ? 'مسودة / متوقف' : 'Draft / Paused')}
                      </span>
                      {offer.showAnnouncementBar ? (
                        <span className="rounded-full border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] px-2 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                          {isRTL ? 'شريط علوي' : 'Top Bar'}
                        </span>
                      ) : null}
                      {offer.showInMobileApp ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] px-2 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                          <Smartphone size={11} aria-hidden="true" />
                          <span>{isRTL ? 'تطبيق الطالب' : 'Student App'}</span>
                        </span>
                      ) : null}
                      {Array.isArray(offer.targetCountries) && offer.targetCountries.length > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-status-info-border)] bg-[var(--wn-status-info-bg)] px-2 py-0.5 text-xs font-bold text-[var(--wn-status-info-text)]">
                          <Globe size={11} aria-hidden="true" />
                          <span>{offer.targetCountries.join(' · ')}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--wn-text-secondary)]">
                          <Globe size={11} aria-hidden="true" />
                          <span>{isRTL ? 'عالمي' : 'Global'}</span>
                        </span>
                      )}
                      {Number(offer.discountPercent || 0) > 0 ? (
                        <span className="rounded-full bg-[var(--wn-emerald)] px-2 py-0.5 text-xs font-extrabold text-white">
                          -{offer.discountPercent}%
                        </span>
                      ) : null}
                      {Number(offer.bonusSessions || 0) > 0 ? (
                        <span className="rounded-full bg-[var(--wn-gold)] px-2 py-0.5 text-xs font-extrabold text-[var(--wn-mark-obsidian)]">
                          +{offer.bonusSessions} {isRTL ? 'حصة هدية' : 'bonus'}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-base font-extrabold text-[var(--wn-heading)]">{offer.titleAr}</h3>
                    <p className="font-mono text-xs text-[var(--wn-text-secondary)]" dir="ltr">
                      /offers/{offer.slug}
                      {offer.promoCode ? ` · Code: ${offer.promoCode}` : ''}
                    </p>
                  </div>
                </div>

                {offer.discountLabelAr ? (
                  <p className="text-xs font-bold text-[var(--wn-emerald)]">{offer.discountLabelAr}</p>
                ) : null}

                <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--wn-text-secondary)] border-y border-[var(--wn-border)] py-2">
                  <span>{isRTL ? `المشاهدات: ${views}` : `Views: ${views}`}</span>
                  <span>{isRTL ? `نقرات الحجز: ${clicks}` : `CTA Clicks: ${clicks}`}</span>
                  <span className="font-bold text-[var(--wn-heading)]">CTR: {ctr}%</span>
                  {offer.endsAt ? (
                    <span>
                      {isRTL ? 'ينتهي: ' : 'Ends: '}
                      {new Date(offer.endsAt).toLocaleDateString(isRTL ? 'ar-EG' : 'en-US')}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => toggleStatus(offer)}
                    className="min-h-[36px] px-3 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5"
                  >
                    {offer.status === 'active' ? <PauseCircle size={14} aria-hidden="true" /> : <PlayCircle size={14} aria-hidden="true" />}
                    <span>{offer.status === 'active' ? (isRTL ? 'إيقاف' : 'Pause') : (isRTL ? 'تفعيل' : 'Activate')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyAdUrl(offer)}
                    className="min-h-[36px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>{isRTL ? 'نسخ رابط الإعلان (UTM)' : 'Copy Ad URL (UTM)'}</span>
                  </button>
                  {offer.isLiveNow ? (
                    <a
                      href={`/${locale || 'ar'}/offers/${offer.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                      <span>{isRTL ? 'معاينة' : 'View'}</span>
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => startEdit(offer)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                  >
                    <Pencil size={13} aria-hidden="true" />
                    <span>{isRTL ? 'تعديل' : 'Edit'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => deleteOffer(offer)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-xs font-bold text-[var(--wn-status-danger-text)] inline-flex items-center gap-1"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    <span>{isRTL ? 'حذف' : 'Delete'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
