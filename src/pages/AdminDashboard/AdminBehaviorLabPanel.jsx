import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownRight, Coins, Eye, Loader2, MousePointerClick,
  RefreshCw, TrendingDown,
} from 'lucide-react';
import EmptyState from '../../components/shared/EmptyState';
import api from '../../lib/api';

const FUNNEL_LABELS = {
  visitors: { ar: '1. كل الزوار الخارجيين', en: '1. External Visitors' },
  engaged: { ar: '2. تفاعلوا (صفحتان+ أو 30ث+)', en: '2. Engaged (2+ pages or 30s+)' },
  pricing: { ar: '3. وصلوا للأسعار', en: '3. Viewed Pricing' },
  intent: { ar: '4. بدأوا حجزًا أو ضغطوا واتساب', en: '4. Started Booking / WhatsApp' },
  lead: { ar: '5. تركوا بياناتهم', en: '5. Lead Captured' },
  trial: { ar: '6. حجزوا حصة تجريبية', en: '6. Trial Booked' },
  paid: { ar: '7. اشتركوا ودفعوا', en: '7. Subscribed (Paid)' },
};

const INTENT_LABELS = {
  trial_cta: { ar: 'زر حجز حصة تجريبية', en: 'Free Trial CTA' },
  whatsapp_cta_click: { ar: 'زر واتساب (متتبع)', en: 'WhatsApp CTA (Tracked)' },
  whatsapp_click: { ar: 'نقر واتساب', en: 'WhatsApp Click' },
  plans_view: { ar: 'عرض الأسعار والباقات', en: 'Pricing Viewed' },
  plan_select: { ar: 'اختيار باقة محددة', en: 'Plan Selected' },
  teacher_view: { ar: 'فتح ملف معلم', en: 'Teacher Profile Viewed' },
  app_download_click: { ar: 'نقر تحميل التطبيق (APK)', en: 'App Download Click' },
  division_portal_cta: { ar: 'دخول مسار / قسم', en: 'Track Portal Click' },
  offer_cta_click: { ar: 'نقر عرض ترويجي', en: 'Offer CTA Click' },
  form_start: { ar: 'بدء تعبئة نموذج', en: 'Form Started' },
  trial_step1_completed: { ar: 'إكمال الخطوة 1 بالتجريبية', en: 'Trial Step 1 Completed' },
  call_click: { ar: 'اتصال هاتفي', en: 'Phone Call Click' },
  course_view: { ar: 'عرض دورة', en: 'Course Viewed' },
  parents_gift_card_download: { ar: 'تحميل بطاقة هدية الوالدين', en: 'Parents Gift Card Download' },
  video_play: { ar: 'تشغيل فيديو', en: 'Video Played' },
  audio_play: { ar: 'تشغيل تلاوة صوتية', en: 'Audio Played' },
};

function intentLabel(intent, isRTL) {
  const entry = INTENT_LABELS[intent];
  if (!entry) return intent;
  return isRTL ? entry.ar : entry.en;
}

export default function AdminBehaviorLabPanel({ isRTL }) {
  const [days, setDays] = useState(30);
  const [audience, setAudience] = useState('external');
  const [country, setCountry] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ days: String(days), audience });
      if (country) params.set('country', country.toUpperCase());
      const res = await api.get(`/api/analytics/admin/behavior?${params.toString()}`, { auth: true });
      setData(res);
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل مختبر النقرات والهروب' : 'Failed to load behavior analytics'));
    } finally {
      setLoading(false);
    }
  }, [days, audience, country, isRTL]);

  useEffect(() => { load(); }, [load]);

  const funnelSteps = data?.funnelSteps || [];
  const topClicks = data?.topClicks || [];
  const pagePerformance = data?.pagePerformance || [];
  const currencyBreakdown = data?.currencyBreakdown || [];
  const maxFunnel = Math.max(1, Number(funnelSteps[0]?.count || 0));

  return (
    <div className="space-y-4">
      {/* Filters */}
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
            <option value="external">{isRTL ? 'الزوار الخارجيون فقط' : 'External visitors only'}</option>
            <option value="prospect">{isRTL ? 'الطلاب والأولياء المحتملون' : 'Student/Parent prospects'}</option>
            <option value="teacher_applicant">{isRTL ? 'متقدمو التدريس' : 'Teacher applicants'}</option>
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'كود الدولة (اختياري)' : 'Country code (optional)'}
          <input
            type="text"
            maxLength={2}
            value={country}
            onChange={(e) => setCountry(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase())}
            placeholder="AE, SA, EG…"
            className="ms-1.5 w-24 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs font-mono uppercase"
          />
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

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-3 text-xs font-bold">
          {error}
        </div>
      ) : null}

      {loading && !data ? (
        <div className="wn-dashboard-surface p-8 text-center text-xs text-[var(--wn-text-secondary)]">
          <Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />
          {isRTL ? 'جارٍ تحميل تحليلات السلوك والنقرات…' : 'Loading clicks & drop-off analytics…'}
        </div>
      ) : (
        <>
          {/* 1. End-to-End Funnel Drop-Off */}
          <div className="wn-dashboard-surface space-y-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
                <TrendingDown size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{isRTL ? 'قمع الرحلة ونقاط التسرب بين المراحل' : 'Conversion Funnel & Stage Drop-Off'}</span>
              </h3>
              <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
                {isRTL
                  ? 'يوضح بالضبط كم زائر خارجي ينتقل من مرحلة لأخرى وأين يحدث أكبر تسرب.'
                  : 'Shows exactly how external visitors move stage-by-stage and where the biggest drop-off happens.'}
              </p>
            </div>
            <div className="space-y-2">
              {funnelSteps.map((step, index) => {
                const widthPct = Math.max(step.count > 0 ? 4 : 0, Math.round((step.count / maxFunnel) * 100));
                const meta = FUNNEL_LABELS[step.key] || { ar: step.key, en: step.key };
                return (
                  <div key={step.key} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[var(--wn-heading)]">{isRTL ? meta.ar : meta.en}</span>
                      <div className="flex items-center gap-2 tabular-nums">
                        <strong className="text-[var(--wn-heading)]">{step.count}</strong>
                        <span className="text-[var(--wn-text-tertiary)]">({step.pctOfTotal}%)</span>
                        {index > 0 && step.dropFromPrev > 0 ? (
                          <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            step.dropFromPrev >= 75
                              ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                              : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
                          }`}>
                            <ArrowDownRight size={11} aria-hidden="true" />
                            {isRTL ? `تسرّب ${step.dropFromPrev}%` : `-${step.dropFromPrev}%`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="h-2.5 rounded-full bg-[var(--wn-surface-soft)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--wn-emerald)] transition-all"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* 2. Top Clicked Buttons & CTAs */}
            <div className="wn-dashboard-surface overflow-x-auto space-y-2.5">
              <div>
                <h3 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
                  <MousePointerClick size={15} className="text-[var(--wn-gold)]" aria-hidden="true" />
                  <span>{isRTL ? 'أكثر الأزرار والعناصر نقرًا (Top CTAs)' : 'Most Clicked Buttons & Elements'}</span>
                </h3>
                <p className="text-xs text-[var(--wn-text-secondary)]">
                  {isRTL ? 'ما الذي يضغط عليه العميل فعليًا وما الذي يتجاهله؟' : 'What prospects actually click versus what they ignore.'}
                </p>
              </div>
              {topClicks.length === 0 ? (
                <EmptyState icon={MousePointerClick} title={isRTL ? 'لا توجد نقرات مسجلة بعد في هذه المدة' : 'No CTA clicks recorded in this window'} />
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--wn-border)]">
                      <th className="p-2 text-start">{isRTL ? 'الإجراء / الزر' : 'Action / CTA'}</th>
                      <th className="p-2 text-start">{isRTL ? 'الموضع (ID)' : 'Target'}</th>
                      <th className="p-2 text-start">{isRTL ? 'نقرات' : 'Clicks'}</th>
                      <th className="p-2 text-start">{isRTL ? 'أشخاص' : 'Users'}</th>
                      <th className="p-2 text-start">CTR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topClicks.map((row, idx) => (
                      <tr key={`${row.intent}-${row.targetId}-${idx}`} className="border-b border-[var(--wn-border)]">
                        <td className="p-2 font-bold text-[var(--wn-heading)]">
                          {intentLabel(row.intent, isRTL)}
                          <div className="font-mono text-[10px] font-normal text-[var(--wn-text-tertiary)]">{row.samplePath}</div>
                        </td>
                        <td className="p-2 font-mono text-[11px] max-w-[140px] truncate" title={row.targetId}>{row.targetId}</td>
                        <td className="p-2 tabular-nums font-bold">{row.clicks}</td>
                        <td className="p-2 tabular-nums">{row.uniqueVisitors}</td>
                        <td className="p-2 tabular-nums font-semibold text-[var(--wn-emerald-dark)]">{row.ctr}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* 3. Currency Pricing Performance */}
            <div className="wn-dashboard-surface overflow-x-auto space-y-2.5">
              <div>
                <h3 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
                  <Coins size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  <span>{isRTL ? 'الأداء حسب العملة المعروضة للعميل' : 'Conversion by Displayed Pricing Currency'}</span>
                </h3>
                <p className="text-xs text-[var(--wn-text-secondary)]">
                  {isRTL ? 'تُظهر لك العملة التي شاهدها العميل في صفحة الباقات ومعدل حجزها.' : 'Which currencies visitors viewed on pricing and their trial conversion rate.'}
                </p>
              </div>
              {currencyBreakdown.length === 0 ? (
                <EmptyState
                  icon={Coins}
                  title={isRTL ? 'تبدأ بيانات العملة في التراكم مع الزيارات الجديدة لصفحة الباقات' : 'Currency breakdown builds as visitors view /plans'}
                />
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--wn-border)]">
                      <th className="p-2 text-start">{isRTL ? 'العملة' : 'Currency'}</th>
                      <th className="p-2 text-start">{isRTL ? 'زوار' : 'Visitors'}</th>
                      <th className="p-2 text-start">{isRTL ? 'متوسط وقت الأسعار' : 'Avg Pricing Time'}</th>
                      <th className="p-2 text-start">{isRTL ? 'تجريبية' : 'Trials'}</th>
                      <th className="p-2 text-start">{isRTL ? 'نسبة التحويل' : 'Trial %'}</th>
                      <th className="p-2 text-start">{isRTL ? 'مدفوع' : 'Paid'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currencyBreakdown.map((row) => (
                      <tr key={row.currency} className="border-b border-[var(--wn-border)]">
                        <td className="p-2 font-mono font-bold text-[var(--wn-heading)]">{row.currency}</td>
                        <td className="p-2 tabular-nums font-bold">{row.visitors}</td>
                        <td className="p-2 tabular-nums">{row.avgPricingDwellSec}{isRTL ? 'ث' : 's'}</td>
                        <td className="p-2 tabular-nums font-bold text-[var(--wn-emerald-dark)]">{row.trials}</td>
                        <td className="p-2 tabular-nums">{row.trialRate}%</td>
                        <td className="p-2 tabular-nums font-bold text-[var(--wn-emerald)]">{row.paid}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 4. Page Performance, Scroll Depth & Exit Drop-Off Table */}
          <div className="wn-dashboard-surface overflow-x-auto space-y-2.5">
            <div>
              <h3 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
                <Eye size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{isRTL ? 'تحليل الصفحات: عمق القراءة (Scroll) ونقاط الخروج (Exit Rate)' : 'Page Performance: Scroll Depth & Exit Drop-Off'}</span>
              </h3>
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {isRTL
                  ? 'الصفحات ذات «نسبة خروج عالية» و«عمق قراءة منخفض» هي أول مكان تحتاج إصلاحه في رحلة العميل.'
                  : 'Pages with high exit rate and shallow scroll depth are the first UX bottlenecks to fix.'}
              </p>
            </div>
            {pagePerformance.length === 0 ? (
              <EmptyState icon={Eye} title={isRTL ? 'لا توجد بيانات صفحات في هذه المدة' : 'No page performance data in this window'} />
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--wn-border)] text-xs">
                    <th className="p-2 text-start">{isRTL ? 'الصفحة' : 'Page Path'}</th>
                    <th className="p-2 text-start">{isRTL ? 'مشاهدات نظيفة' : 'Pageviews'}</th>
                    <th className="p-2 text-start">{isRTL ? 'زوار فريدون' : 'Unique'}</th>
                    <th className="p-2 text-start">{isRTL ? 'متوسط البقاء' : 'Avg Dwell'}</th>
                    <th className="p-2 text-start">{isRTL ? 'متوسط عمق القراءة' : 'Avg Scroll Depth'}</th>
                    <th className="p-2 text-start">{isRTL ? 'مرات الخروج' : 'Exits'}</th>
                    <th className="p-2 text-start">{isRTL ? 'نسبة الخروج' : 'Exit Rate'}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagePerformance.map((row) => (
                    <tr key={row.path} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                      <td className="p-2 font-mono text-xs font-semibold text-[var(--wn-heading)]">{row.path}</td>
                      <td className="p-2 tabular-nums font-bold">{row.pageviews}</td>
                      <td className="p-2 tabular-nums">{row.uniqueVisitors}</td>
                      <td className="p-2 tabular-nums text-xs">{row.avgDwellSec}{isRTL ? 'ث' : 's'}</td>
                      <td className="p-2 w-44">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="flex-1 h-2 rounded-full bg-[var(--wn-surface-soft)] overflow-hidden">
                            <span
                              className="block h-full bg-[var(--wn-gold)]"
                              style={{ width: `${Math.min(100, row.avgScrollDepth)}%` }}
                            />
                          </span>
                          <span className="tabular-nums font-semibold w-9 text-end">{row.avgScrollDepth > 0 ? `${row.avgScrollDepth}%` : '—'}</span>
                        </div>
                      </td>
                      <td className="p-2 tabular-nums text-xs">{row.exits}</td>
                      <td className="p-2">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-bold tabular-nums ${
                          row.exitRate >= 65
                            ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] border-[var(--wn-status-danger-border)]'
                            : row.exitRate >= 40
                              ? 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] border-[var(--wn-status-warn-border)]'
                              : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                        }`}>
                          {row.exits > 0 ? `${row.exitRate}%` : '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
