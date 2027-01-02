import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Gift, Globe, Info, Loader2, RefreshCw,
  ShieldAlert, Sparkles, TrendingDown, Users,
} from 'lucide-react';
import { StatCard } from '../../components/dashboard/DashboardLayout';
import EmptyState from '../../components/shared/EmptyState';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import api from '../../lib/api';

const COUNTRY_NAMES = {
  EG: { ar: 'مصر', en: 'Egypt' },
  SA: { ar: 'السعودية', en: 'Saudi Arabia' },
  AE: { ar: 'الإمارات', en: 'UAE' },
  KW: { ar: 'الكويت', en: 'Kuwait' },
  QA: { ar: 'قطر', en: 'Qatar' },
  BH: { ar: 'البحرين', en: 'Bahrain' },
  OM: { ar: 'عُمان', en: 'Oman' },
  JO: { ar: 'الأردن', en: 'Jordan' },
  PS: { ar: 'فلسطين', en: 'Palestine' },
  LB: { ar: 'لبنان', en: 'Lebanon' },
  IQ: { ar: 'العراق', en: 'Iraq' },
  YE: { ar: 'اليمن', en: 'Yemen' },
  MA: { ar: 'المغرب', en: 'Morocco' },
  DZ: { ar: 'الجزائر', en: 'Algeria' },
  TN: { ar: 'تونس', en: 'Tunisia' },
  LY: { ar: 'ليبيا', en: 'Libya' },
  SD: { ar: 'السودان', en: 'Sudan' },
  US: { ar: 'أمريكا', en: 'United States' },
  GB: { ar: 'بريطانيا', en: 'United Kingdom' },
  CA: { ar: 'كندا', en: 'Canada' },
  AU: { ar: 'أستراليا', en: 'Australia' },
  DE: { ar: 'ألمانيا', en: 'Germany' },
  FR: { ar: 'فرنسا', en: 'France' },
  NL: { ar: 'هولندا', en: 'Netherlands' },
  SE: { ar: 'السويد', en: 'Sweden' },
  TR: { ar: 'تركيا', en: 'Turkey' },
  MY: { ar: 'ماليزيا', en: 'Malaysia' },
  ID: { ar: 'إندونيسيا', en: 'Indonesia' },
  PK: { ar: 'باكستان', en: 'Pakistan' },
  IN: { ar: 'الهند', en: 'India' },
  UNKNOWN: { ar: 'غير محدد', en: 'Unknown' },
};

function countryLabel(code, isRTL) {
  const clean = String(code || 'UNKNOWN').toUpperCase();
  const entry = COUNTRY_NAMES[clean];
  if (!entry) return clean;
  return `${isRTL ? entry.ar : entry.en} (${clean})`;
}

function severityStyle(severity) {
  if (severity === 'danger') {
    return {
      cls: 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]',
      Icon: ShieldAlert,
    };
  }
  if (severity === 'warn') {
    return {
      cls: 'border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]',
      Icon: AlertTriangle,
    };
  }
  if (severity === 'success') {
    return {
      cls: 'border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]',
      Icon: CheckCircle2,
    };
  }
  return {
    cls: 'border-[var(--wn-status-info-border)] bg-[var(--wn-status-info-bg)] text-[var(--wn-status-info-text)]',
    Icon: Info,
  };
}

export default function AdminGeoPricingPanel({ isRTL }) {
  const navigate = useNavigate();
  const { locale } = useI18n();
  const [days, setDays] = useState(30);
  const [audience, setAudience] = useState('prospect');
  const [campaign, setCampaign] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const launchCountryOffer = (countryCode) => {
    const clean = String(countryCode || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(clean)) return;
    navigate(localizedPath(`/admin?tab=offers&createGeoOffer=${encodeURIComponent(clean)}`, locale));
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ days: String(days), audience });
      if (campaign && campaign !== 'all') params.set('campaign', campaign);
      const res = await api.get(`/api/analytics/admin/geo-pricing?${params.toString()}`, { auth: true });
      setData(res);
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل مصفوفة الدول والأسعار' : 'Failed to load geo-pricing matrix'));
    } finally {
      setLoading(false);
    }
  }, [days, audience, campaign, isRTL]);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => data?.rows || [], [data?.rows]);
  const insights = data?.insights || [];
  const campaignsList = data?.campaignsList || [];

  const totals = useMemo(() => {
    const visitors = rows.reduce((s, r) => s + Number(r.visitors || 0), 0);
    const pricing = rows.reduce((s, r) => s + Number(r.reachedPricing || 0), 0);
    const trials = rows.reduce((s, r) => s + Number(r.trials || 0), 0);
    const weightedDropSum = rows.reduce((s, r) => s + (Number(r.pricingDropOffRate || 0) * Number(r.reachedPricing || 0)), 0);
    return {
      countries: rows.filter((r) => r.country !== 'UNKNOWN').length,
      visitors,
      pricing,
      pricingRate: visitors > 0 ? Math.round((pricing / visitors) * 1000) / 10 : 0,
      avgPricingDropOff: pricing > 0 ? Math.round((weightedDropSum / pricing) * 10) / 10 : 0,
      trials,
    };
  }, [rows]);

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="wn-dashboard-surface flex flex-wrap items-end gap-2.5">
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'المدة' : 'Window'}
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="ms-1.5 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs"
          >
            {[7, 14, 30, 60, 90].map((v) => (
              <option key={v} value={v}>{isRTL ? `آخر ${v} يوم` : `${v}d`}</option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'الشريحة' : 'Audience'}
          <select
            value={audience}
            onChange={(e) => setAudience(e.target.value)}
            className="ms-1.5 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs"
          >
            <option value="prospect">{isRTL ? 'الطلاب والأولياء المحتملون فقط' : 'External prospects only'}</option>
            <option value="external">{isRTL ? 'كل الزوار الخارجيين' : 'All external visitors'}</option>
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'الحملة الإعلانية' : 'Campaign'}
          <select
            value={campaign}
            onChange={(e) => setCampaign(e.target.value)}
            className="ms-1.5 min-h-[38px] max-w-[220px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs font-mono"
          >
            <option value="all">{isRTL ? 'كل الحملات' : 'All campaigns'}</option>
            {campaignsList.map((c) => (
              <option key={c.campaignKey} value={c.campaignKey}>
                {c.campaignKey} ({c.visitors})
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="ms-auto min-h-[38px] px-3 rounded-lg border border-[var(--wn-border)] text-xs font-bold inline-flex items-center gap-1.5"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          {isRTL ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          icon={Globe}
          color="emerald"
          label={isRTL ? 'الدول النشطة' : 'Active Countries'}
          value={totals.countries}
          sub={isRTL ? 'بدون بوتات أو فريق عمل' : 'Excludes bots & staff'}
        />
        <StatCard
          icon={Users}
          color="blue"
          label={isRTL ? 'زوار خارجيون حقيقيون' : 'External Prospects'}
          value={totals.visitors}
          sub={isRTL ? `${totals.trials} حجز تجريبية` : `${totals.trials} trials booked`}
        />
        <StatCard
          icon={Sparkles}
          color="teal"
          label={isRTL ? 'وصلوا لصفحة الأسعار' : 'Reached Pricing'}
          value={totals.pricing}
          sub={isRTL ? `${totals.pricingRate}% من الزوار` : `${totals.pricingRate}% of visitors`}
        />
        <StatCard
          icon={TrendingDown}
          color={totals.avgPricingDropOff >= 80 ? 'red' : 'amber'}
          label={isRTL ? 'متوسط التسرب عند السعر' : 'Avg Pricing Drop-off'}
          value={`${totals.avgPricingDropOff}%`}
          sub={isRTL ? 'غادروا بعد السعر بلا حجز أو واتساب' : 'Exited after pricing with no CTA'}
        />
      </div>

      {/* Smart Diagnostic Insights */}
      {insights.length > 0 ? (
        <div className="wn-dashboard-surface space-y-2.5">
          <h3 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
            <Sparkles size={15} className="text-[var(--wn-gold)]" aria-hidden="true" />
            <span>{isRTL ? 'تشخيص ذكي لحساسية الأسعار والأسواق' : 'Smart Market & Price Sensitivity Alerts'}</span>
          </h3>
          <div className="grid md:grid-cols-2 gap-2.5">
            {insights.map((item, idx) => {
              const { cls, Icon } = severityStyle(item.severity);
              return (
                <div key={`${item.country}-${item.type}-${idx}`} className={`rounded-xl border p-3 text-xs flex items-start gap-2.5 ${cls}`}>
                  <Icon size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold">{countryLabel(item.country, isRTL)}</span>
                      <span className="font-mono font-bold px-2 py-0.5 rounded-full bg-white/60 text-[11px]">{item.metric}</span>
                    </div>
                    <p className="m-0 leading-5 font-medium">{isRTL ? item.ar : item.en}</p>
                    {item.country && item.country !== 'UNKNOWN' && (item.severity === 'danger' || item.severity === 'warn') ? (
                      <button
                        type="button"
                        onClick={() => launchCountryOffer(item.country)}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-[var(--wn-emerald)] px-2.5 py-1 text-[11px] font-extrabold text-white hover:opacity-90"
                      >
                        <Gift size={12} aria-hidden="true" />
                        <span>{isRTL ? `إطلاق عرض ترحيبي مخصّص لـ ${item.country}` : `Launch ${item.country} Welcome Offer`}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-3 text-xs font-bold">
          {error}
        </div>
      ) : null}

      {/* Geo x Pricing Matrix Table */}
      <div className="wn-dashboard-surface overflow-x-auto space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--wn-heading)]">
              {isRTL ? 'مصفوفة الدول مقابل الأسعار والتحويل' : 'Country × Pricing × Conversion Matrix'}
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'راقب «التسرب عند السعر %» مع «مدة البقاء على الأسعار» و«العملة المعروضة» لتعرف هل المشكلة في السعر أم في سرعة الصفحة أو الإعلان.'
                : 'Pair Pricing Drop-off % with Avg Time on Pricing and Displayed Currency to separate real price resistance from ad mismatch.'}
            </p>
          </div>
        </div>

        {loading && !data ? (
          <div className="p-6 text-center text-xs text-[var(--wn-text-secondary)]">
            <Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />
            {isRTL ? 'جارٍ تحليل بيانات الدول…' : 'Analyzing country data…'}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Globe}
            title={isRTL ? 'لا توجد زيارات خارجية مصنّفة جغرافيًا في هذه المدة بعد' : 'No geo-attributed external visitors in this window yet'}
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--wn-border)] text-xs">
                <th className="p-2 text-start">{isRTL ? 'الدولة' : 'Country'}</th>
                <th className="p-2 text-start">{isRTL ? 'زوار خارجيون' : 'Visitors'}</th>
                <th className="p-2 text-start">{isRTL ? 'وصل للأسعار' : 'Pricing'}</th>
                <th className="p-2 text-start">{isRTL ? 'وقت الأسعار' : 'Pricing time'}</th>
                <th className="p-2 text-start">{isRTL ? 'العملة' : 'Currency'}</th>
                <th className="p-2 text-start">{isRTL ? 'واتساب' : 'WhatsApp'}</th>
                <th className="p-2 text-start">{isRTL ? 'بدأ حجز' : 'Started'}</th>
                <th className="p-2 text-start">{isRTL ? 'تجريبية' : 'Trials'}</th>
                <th className="p-2 text-start">{isRTL ? 'مدفوع' : 'Paid'}</th>
                <th className="p-2 text-start">{isRTL ? 'التسرب عند السعر' : 'Pricing Drop-off'}</th>
                <th className="p-2 text-start">{isRTL ? 'عمق القراءة' : 'Scroll'}</th>
                <th className="p-2 text-start">{isRTL ? 'إجراء سريع' : 'Action'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const dropCls = row.reachedPricing === 0
                  ? 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-tertiary)] border-[var(--wn-border)]'
                  : row.pricingDropOffRate >= 80
                    ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] border-[var(--wn-status-danger-border)]'
                    : row.pricingDropOffRate >= 60
                      ? 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] border-[var(--wn-status-warn-border)]'
                      : 'bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)] border-[var(--wn-status-success-border)]';
                return (
                  <tr key={row.country} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                    <td className="p-2 font-bold text-[var(--wn-heading)] whitespace-nowrap">
                      {countryLabel(row.country, isRTL)}
                      {row.lowSample ? (
                        <span className="ms-1.5 rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--wn-text-tertiary)]">
                          {isRTL ? 'عينة صغيرة' : 'low sample'}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2 tabular-nums font-bold">{row.visitors}</td>
                    <td className="p-2 tabular-nums text-xs">
                      <strong>{row.reachedPricing}</strong>
                      <span className="text-[var(--wn-text-tertiary)] ms-1">({row.pricingRate}%)</span>
                    </td>
                    <td className="p-2 tabular-nums text-xs">
                      {row.avgPricingDwellSec > 0 ? `${row.avgPricingDwellSec}${isRTL ? 'ث' : 's'}` : '—'}
                    </td>
                    <td className="p-2 font-mono text-xs font-semibold">{row.topCurrency || '—'}</td>
                    <td className="p-2 tabular-nums">{row.whatsappReached}</td>
                    <td className="p-2 tabular-nums">{row.leadStarted}</td>
                    <td className="p-2 tabular-nums font-bold text-[var(--wn-emerald-dark)]">
                      {row.trials}
                      {row.trials > 0 ? <span className="text-[10px] text-[var(--wn-text-tertiary)] ms-1">({row.trialRate}%)</span> : null}
                    </td>
                    <td className="p-2 tabular-nums font-bold text-[var(--wn-emerald)]">{row.paid}</td>
                    <td className="p-2">
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-bold tabular-nums ${dropCls}`}>
                        {row.reachedPricing > 0 ? `${row.pricingDropOffRate}%` : '—'}
                      </span>
                    </td>
                    <td className="p-2 tabular-nums text-xs text-[var(--wn-text-secondary)]">
                      {row.avgScrollDepth > 0 ? `${row.avgScrollDepth}%` : '—'}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      {row.country && row.country !== 'UNKNOWN' ? (
                        <button
                          type="button"
                          onClick={() => launchCountryOffer(row.country)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90"
                        >
                          <Gift size={12} aria-hidden="true" />
                          <span>{isRTL ? 'إطلاق عرض' : 'Geo Offer'}</span>
                        </button>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
