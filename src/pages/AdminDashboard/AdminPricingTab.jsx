import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Globe,
  Loader2,
  Percent,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import api from '../../lib/api';

const REGIONS_ORDER = [
  { key: 'EG', ar: 'مصر (EGP)', en: 'Egypt (EGP)', currency: 'EGP', symbolAr: 'ج.م', symbolEn: 'EGP' },
  { key: 'GCC', ar: 'الخليج العربي (USD)', en: 'GCC Gulf (USD)', currency: 'USD', symbolAr: '$', symbolEn: '$' },
  { key: 'WEST', ar: 'أوروبا وأمريكا (USD)', en: 'West (USD)', currency: 'USD', symbolAr: '$', symbolEn: '$' },
  { key: 'INTL', ar: 'الدولي (USD)', en: 'International (USD)', currency: 'USD', symbolAr: '$', symbolEn: '$' },
];

function minorToMajorInput(minor) {
  const num = Number(minor);
  if (!Number.isFinite(num) || num <= 0) return '';
  const major = num / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

function majorInputToMinor(value) {
  const normalized = String(value ?? '').trim().replace(',', '.');
  if (!normalized) return NaN;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return NaN;
  return Math.round(num * 100);
}

function formatMoneyMajor(minor, currency, isRTL) {
  const num = Number(minor || 0) / 100;
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  if (currency === 'EGP') return isRTL ? `${formatted} ج.م` : `${formatted} EGP`;
  return `$${formatted}`;
}

function buildDraftFromSnapshot(snapshot) {
  const next = {};
  for (const reg of REGIONS_ORDER) {
    const savedReg = snapshot?.overrides?.regions?.[reg.key] || null;
    const defaultReg = snapshot?.defaults?.[reg.key] || {};
    const packPricesMajor = {};
    for (const plan of snapshot?.plans || []) {
      const packs = {};
      for (const pack of plan.allowedSessionPacks || []) {
        const rawMinor = savedReg?.packPricesMinor?.[plan.key]?.[pack]
          ?? defaultReg?.packPricesMinor?.[plan.key]?.[pack]
          ?? defaultReg?.pricesMinor?.[plan.key]
          ?? 0;
        packs[pack] = minorToMajorInput(rawMinor);
      }
      packPricesMajor[plan.key] = packs;
    }
    next[reg.key] = {
      packPricesMajor,
      seasonalDiscountPercent: String(savedReg?.seasonalDiscountPercent ?? 0),
      seasonalBadgeAr: String(savedReg?.seasonalBadge?.ar || ''),
      seasonalBadgeEn: String(savedReg?.seasonalBadge?.en || ''),
    };
  }
  return next;
}

export default function AdminPricingTab() {
  const { isRTL } = useI18n();
  const toast = useToast();

  const [snapshot, setSnapshot] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [activeRegion, setActiveRegion] = useState('EG');
  const [auditNote, setAuditNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/subscriptions/admin/pricing-config', { auth: true });
      setSnapshot(res);
      setDrafts(buildDraftFromSnapshot(res));
      setAuditNote(res?.overrides?.auditNote || '');
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحميل إعدادات الأسعار' : 'Failed to load pricing settings'));
    } finally {
      setLoading(false);
    }
  }, [isRTL, toast]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const activeRegionMeta = useMemo(
    () => REGIONS_ORDER.find((r) => r.key === activeRegion) || REGIONS_ORDER[0],
    [activeRegion]
  );

  const currentRegionDraft = drafts[activeRegion] || {
    packPricesMajor: {},
    seasonalDiscountPercent: '0',
    seasonalBadgeAr: '',
    seasonalBadgeEn: '',
  };

  const updatePackInput = (planKey, packCount, value) => {
    setDrafts((prev) => ({
      ...prev,
      [activeRegion]: {
        ...prev[activeRegion],
        packPricesMajor: {
          ...(prev[activeRegion]?.packPricesMajor || {}),
          [planKey]: {
            ...(prev[activeRegion]?.packPricesMajor?.[planKey] || {}),
            [packCount]: value,
          },
        },
      },
    }));
  };

  const updateRegionField = (field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [activeRegion]: {
        ...prev[activeRegion],
        [field]: value,
      },
    }));
  };

  const handleSaveRegion = async () => {
    if (!snapshot || saving) return;
    const regionDraft = drafts[activeRegion];
    if (!regionDraft) return;

    const discountPct = Number(regionDraft.seasonalDiscountPercent || 0);
    if (!Number.isInteger(discountPct) || discountPct < 0 || discountPct > 50) {
      toast.error(
        isRTL
          ? 'نسبة الخصم الموسمي يجب أن تكون عدداً صحيحاً بين 0 و 50%'
          : 'Seasonal discount must be a whole number between 0% and 50%'
      );
      return;
    }

    const packPricesMinor = {};
    for (const plan of snapshot.plans || []) {
      const packsOut = {};
      for (const pack of plan.allowedSessionPacks || []) {
        const raw = regionDraft.packPricesMajor?.[plan.key]?.[pack];
        const minor = majorInputToMinor(raw);
        if (!Number.isSafeInteger(minor) || minor < 100 || minor > 500000) {
          toast.error(
            isRTL
              ? `أدخل سعراً صالحاً لباقة ${plan.name?.ar || plan.key} (${pack} حصص) بين 1 و 5000`
              : `Enter a valid session price for ${plan.name?.en || plan.key} (${pack} sessions) between 1 and 5000`
          );
          return;
        }
        packsOut[pack] = minor;
      }
      packPricesMinor[plan.key] = packsOut;
    }

    setSaving(true);
    try {
      const res = await api.put(
        '/api/subscriptions/admin/pricing-config',
        {
          regions: {
            [activeRegion]: {
              packPricesMinor,
              seasonalDiscountPercent: discountPct,
              seasonalBadge: {
                ar: regionDraft.seasonalBadgeAr.trim(),
                en: regionDraft.seasonalBadgeEn.trim(),
              },
            },
          },
          auditNote: auditNote.trim() || `Updated ${activeRegion} regional pricing`,
        },
        { auth: true }
      );
      setSnapshot(res);
      setDrafts(buildDraftFromSnapshot(res));
      toast.success(
        isRTL
          ? `تم حفظ وتفعيل أسعار ${activeRegionMeta.ar} فوراً على الموقع والتطبيق`
          : `Saved & published ${activeRegionMeta.en} pricing live`
      );
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'فشل حفظ الأسعار' : 'Failed to save pricing'));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async (scopeRegion = '') => {
    if (resetting) return;
    const confirmed = window.confirm(
      scopeRegion
        ? (isRTL
            ? `استعادة الأسعار الافتراضية للمنطقة (${scopeRegion}) وإزالة أي خصم موسمي عليها؟`
            : `Reset ${scopeRegion} pricing and seasonal discount back to defaults?`)
        : (isRTL
            ? 'استعادة جميع الأسعار في كل المناطق إلى القيم الافتراضية الأصلية؟'
            : 'Reset ALL regional pricing back to canonical defaults?')
    );
    if (!confirmed) return;

    setResetting(true);
    try {
      const res = await api.post(
        '/api/subscriptions/admin/pricing-config/reset',
        scopeRegion ? { region: scopeRegion } : {},
        { auth: true }
      );
      setSnapshot(res);
      setDrafts(buildDraftFromSnapshot(res));
      toast.success(res?.message || (isRTL ? 'تمت استعادة الأسعار الافتراضية' : 'Defaults restored'));
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّرت استعادة الأسعار الافتراضية' : 'Failed to reset pricing'));
    } finally {
      setResetting(false);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-8 flex items-center justify-center gap-3 text-sm text-[var(--wn-text-secondary)]">
        <Loader2 size={18} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
        <span>{isRTL ? 'جارٍ تحميل مصفوفة الأسعار والباقات الإقليمية...' : 'Loading regional pricing matrix...'}</span>
      </div>
    );
  }

  const discountPreviewPct = Math.min(50, Math.max(0, Number(currentRegionDraft.seasonalDiscountPercent || 0) || 0));
  const hasCustomOverrideForRegion = Boolean(snapshot?.overrides?.regions?.[activeRegion]);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <section className="rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface)] p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
              <Coins size={13} aria-hidden="true" />
              <span>{isRTL ? 'إدارة التسعير الإقليمي والباقات بدون كود' : 'Zero-Code Regional Pricing CMS'}</span>
            </span>
            <h2 className="m-0 text-xl font-black text-[var(--wn-heading)]">
              {isRTL ? 'الأسعار والباقات والعروض الموسمية' : 'Subscription Plans & Regional Pricing'}
            </h2>
            <p className="m-0 text-xs text-[var(--wn-text-secondary)] leading-relaxed max-w-2xl">
              {isRTL
                ? 'عدّل سعر الحصة لكل باقة ولكل منطقة جغرافية أو أطلق خصماً موسمياً فورياً. التعديلات تظهر مباشرةً في صفحة الباقات، تقارير ما بعد التجربة، وتطبيق الطالب، دون المساس بأسعار المشتركين الحاليين.'
                : 'Edit per-session pricing per region or launch a seasonal markdown. Changes go live immediately across /plans, post-trial reports, and the Student App without altering existing paid subscriptions.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadConfig}
              className="wn-btn wn-btn--secondary wn-btn--sm"
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleReset('')}
              className="wn-btn wn-btn--secondary wn-btn--sm"
              disabled={resetting || !snapshot?.overrides}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>{isRTL ? 'استعادة كل المناطق' : 'Reset All Defaults'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3.5 py-2 text-xs text-[var(--wn-badge-emerald-text)]">
          <ShieldCheck size={15} className="shrink-0" aria-hidden="true" />
          <span>
            {isRTL
              ? 'الاشتراكات المدفوعة والنشطة محمية بلقطة السعر وقت الاشتراك (pricingSnapshot) ولا تتأثر بأي تعديل جديد.'
              : 'Existing paid/active subscriptions preserve their original pricingSnapshot and are never altered retroactively.'}
          </span>
        </div>
      </section>

      {/* Region Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={isRTL ? 'المناطق الجغرافية' : 'Pricing Regions'}>
        {REGIONS_ORDER.map((reg) => {
          const active = activeRegion === reg.key;
          const regDiscount = Number(snapshot?.effective?.[reg.key]?.seasonalDiscountPercent || 0);
          const isCustomized = Boolean(snapshot?.overrides?.regions?.[reg.key]);
          return (
            <button
              key={reg.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveRegion(reg.key)}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-extrabold transition ${
                active
                  ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-mark-ivory)] shadow-sm'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
              }`}
            >
              <Globe size={14} aria-hidden="true" />
              <span>{isRTL ? reg.ar : reg.en}</span>
              {regDiscount > 0 ? (
                <span className="rounded-full bg-[var(--wn-mark-gold)] px-2 py-0.5 text-[10px] font-black text-[var(--wn-mark-obsidian)]">
                  -{regDiscount}%
                </span>
              ) : isCustomized ? (
                <span className="rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-[10px] font-black text-[var(--wn-badge-gold-text)]">
                  {isRTL ? 'مخصّص' : 'Custom'}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Seasonal Promo Controls for Active Region */}
      <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Percent size={17} className="text-[var(--wn-gold)]" aria-hidden="true" />
            <h3 className="m-0 text-sm font-black text-[var(--wn-heading)]">
              {isRTL
                ? `خصم موسمي سريع لمنطقة ${activeRegionMeta.ar}`
                : `Seasonal Promo Discount — ${activeRegionMeta.en}`}
            </h3>
          </div>
          {hasCustomOverrideForRegion ? (
            <button
              type="button"
              onClick={() => void handleReset(activeRegion)}
              disabled={resetting}
              className="text-xs font-bold text-[var(--wn-emerald)] underline"
            >
              {isRTL ? 'استعادة افتراضي هذه المنطقة فقط' : 'Reset this region to defaults'}
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-[var(--wn-heading)]">
              {isRTL ? 'نسبة الخصم الموسمي (0% – 50%)' : 'Seasonal Discount % (0–50)'}
            </span>
            <input
              type="number"
              min={0}
              max={50}
              step={1}
              value={currentRegionDraft.seasonalDiscountPercent}
              onChange={(e) => updateRegionField('seasonalDiscountPercent', e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm font-bold text-[var(--wn-heading)]"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-[var(--wn-heading)]">
              {isRTL ? 'نص الشارة بالعربية (اختياري)' : 'Promo Badge (Arabic, optional)'}
            </span>
            <input
              type="text"
              maxLength={80}
              value={currentRegionDraft.seasonalBadgeAr}
              onChange={(e) => updateRegionField('seasonalBadgeAr', e.target.value)}
              placeholder={isRTL ? 'مثال: خصم رمضان المبارك 15%' : 'e.g. خصم رمضان 15%'}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-heading)]"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-[var(--wn-heading)]">
              {isRTL ? 'نص الشارة بالإنجليزية (اختياري)' : 'Promo Badge (English, optional)'}
            </span>
            <input
              type="text"
              maxLength={80}
              value={currentRegionDraft.seasonalBadgeEn}
              onChange={(e) => updateRegionField('seasonalBadgeEn', e.target.value)}
              placeholder="e.g. Ramadan 15% Off"
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-heading)]"
            />
          </label>
        </div>
      </section>

      {/* Plan Matrix */}
      <div className="grid gap-4 lg:grid-cols-2">
        {(snapshot?.plans || []).map((plan) => (
          <section
            key={plan.key}
            className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="m-0 text-base font-black text-[var(--wn-heading)]">
                  {isRTL ? plan.name?.ar : plan.name?.en}
                </h3>
                <p className="m-0 mt-0.5 text-xs text-[var(--wn-text-secondary)]">
                  {isRTL ? plan.durationLabel?.ar : plan.durationLabel?.en} ·{' '}
                  {plan.maxStudents === 1
                    ? (isRTL ? 'فردي 1-on-1' : '1-on-1 Private')
                    : (isRTL ? `${plan.minStudents}–${plan.maxStudents} طلاب` : `${plan.minStudents}–${plan.maxStudents} students`)}
                </p>
              </div>
              <span className="rounded-full bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-text-secondary)]">
                {activeRegionMeta.currency}
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {(plan.allowedSessionPacks || []).map((packCount) => {
                const rawVal = currentRegionDraft.packPricesMajor?.[plan.key]?.[packCount] ?? '';
                const parsedMinor = majorInputToMinor(rawVal);
                const finalMinor = Number.isFinite(parsedMinor)
                  ? (discountPreviewPct > 0
                      ? Math.max(100, Math.round((parsedMinor * (100 - discountPreviewPct)) / 100))
                      : parsedMinor)
                  : 0;
                const monthlyTotalMinor = finalMinor * packCount;
                const defaultMinor = snapshot?.defaults?.[activeRegion]?.packPricesMinor?.[plan.key]?.[packCount] || 0;

                return (
                  <div
                    key={`${plan.key}-${packCount}`}
                    className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <strong className="text-[var(--wn-heading)]">
                        {isRTL ? `باقة ${packCount} حصص` : `${packCount} Sessions`}
                      </strong>
                      <span className="text-[11px] text-[var(--wn-text-secondary)]">
                        {isRTL ? 'افتراضي:' : 'Def:'} {formatMoneyMajor(defaultMinor, activeRegionMeta.currency, isRTL)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        step={activeRegionMeta.currency === 'EGP' ? '1' : '0.25'}
                        value={rawVal}
                        onChange={(e) => updatePackInput(plan.key, packCount, e.target.value)}
                        aria-label={`${plan.key}-${packCount}`}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-sm font-extrabold text-[var(--wn-heading)]"
                      />
                      <span className="text-xs font-bold text-[var(--wn-text-secondary)] shrink-0">
                        {isRTL ? `${activeRegionMeta.symbolAr}/حصة` : `${activeRegionMeta.symbolEn}/sess`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="font-bold text-[var(--wn-emerald)]">
                        {isRTL ? 'الإجمالي:' : 'Total:'}{' '}
                        {monthlyTotalMinor > 0
                          ? formatMoneyMajor(monthlyTotalMinor, activeRegionMeta.currency, isRTL)
                          : '—'}
                      </span>
                      {discountPreviewPct > 0 && finalMinor > 0 ? (
                        <span className="inline-flex items-center gap-0.5 font-extrabold text-[var(--wn-badge-gold-text)]">
                          <Sparkles size={10} aria-hidden="true" />
                          {formatMoneyMajor(finalMinor, activeRegionMeta.currency, isRTL)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* Save Bar */}
      <section className="rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface)] p-4 flex flex-wrap items-end justify-between gap-3">
        <label className="block flex-1 min-w-[220px] space-y-1 text-xs">
          <span className="font-bold text-[var(--wn-heading)]">
            {isRTL ? 'ملاحظة سجل التدقيق (سبب التعديل)' : 'Audit Log Note (Reason for Change)'}
          </span>
          <input
            type="text"
            maxLength={240}
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder={isRTL ? 'مثال: تعديل أسعار الخليج لموسم رمضان' : 'e.g. Adjusted GCC pricing for seasonal campaign'}
            className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-heading)]"
          />
        </label>

        <button
          type="button"
          onClick={() => void handleSaveRegion()}
          disabled={saving}
          className="wn-btn wn-btn--primary min-h-[44px]"
        >
          {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
          <span>
            {saving
              ? (isRTL ? 'جارٍ الحفظ والنشر...' : 'Saving live...')
              : (isRTL ? `حفظ ونشر أسعار ${activeRegionMeta.ar}` : `Save & Publish ${activeRegionMeta.en}`)}
          </span>
        </button>
      </section>

      {snapshot?.overrides?.updatedAt ? (
        <p className="m-0 flex items-center gap-1.5 text-xs text-[var(--wn-text-secondary)]">
          <CheckCircle2 size={13} className="text-[var(--wn-emerald)]" aria-hidden="true" />
          <span>
            {isRTL ? 'آخر تحديث محفوظ:' : 'Last saved update:'}{' '}
            {new Date(snapshot.overrides.updatedAt).toLocaleString(isRTL ? 'ar-EG' : 'en-US')}
          </span>
        </p>
      ) : null}
    </div>
  );
}
