import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Award, BarChart3, CheckCircle2, Clock, Globe,
  Loader2, Megaphone, RefreshCw, Sparkles, TrendingUp,
} from 'lucide-react';
import api from '../../lib/api';

const HESITATION_LABELS = {
  price: { ar: 'تردد في السعر', en: 'Price objection' },
  schedule: { ar: 'مشكلة في المواعيد', en: 'Schedule mismatch' },
  parent_approval: { ar: 'انتظار موافقة ولي الأمر', en: 'Parent approval' },
  change_teacher: { ar: 'رغبة في تغيير المعلم', en: 'Wants different tutor' },
  busy_now: { ar: 'مشغول / مؤجّل مؤقتًا', en: 'Busy / postponed' },
  no_response: { ar: 'لم يرد على المتابعة', en: 'No response' },
  other: { ar: 'سبب آخر', en: 'Other' },
  unspecified: { ar: 'غير مصنّف بعد', en: 'Not tagged yet' },
};

const COUNTRY_NAMES = {
  EG: { ar: 'مصر', en: 'Egypt' },
  SA: { ar: 'السعودية', en: 'Saudi Arabia' },
  AE: { ar: 'الإمارات', en: 'UAE' },
  KW: { ar: 'الكويت', en: 'Kuwait' },
  QA: { ar: 'قطر', en: 'Qatar' },
  BH: { ar: 'البحرين', en: 'Bahrain' },
  OM: { ar: 'عُمان', en: 'Oman' },
  JO: { ar: 'الأردن', en: 'Jordan' },
  US: { ar: 'أمريكا', en: 'USA' },
  GB: { ar: 'بريطانيا', en: 'UK' },
  CA: { ar: 'كندا', en: 'Canada' },
  DE: { ar: 'ألمانيا', en: 'Germany' },
  FR: { ar: 'فرنسا', en: 'France' },
  AU: { ar: 'أستراليا', en: 'Australia' },
  TR: { ar: 'تركيا', en: 'Turkey' },
  UNKNOWN: { ar: 'غير محدد', en: 'Unknown' },
};

function labelCountry(code, isRTL) {
  const clean = String(code || 'UNKNOWN').toUpperCase();
  const entry = COUNTRY_NAMES[clean];
  return entry ? `${isRTL ? entry.ar : entry.en} (${clean})` : clean;
}

export default function ClosingRoiPanel({ isRTL, refreshNonce = 0 }) {
  const [days, setDays] = useState('30');
  const [subTab, setSubTab] = useState('teachers');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadRoi = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get(`/api/trials/admin/closing-roi?days=${encodeURIComponent(days)}`, { auth: true });
      setData(res);
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل مؤشرات إغلاق التجريبيات' : 'Failed to load closing ROI'));
    } finally {
      setLoading(false);
    }
  }, [days, isRTL]);

  useEffect(() => {
    void loadRoi();
  }, [loadRoi, refreshNonce]);

  const summary = data?.summary || {};
  const revenueSummary = Array.isArray(summary.revenueByCurrency) && summary.revenueByCurrency.length > 0
    ? summary.revenueByCurrency.map((r) => `${r.totalMajor} ${r.currency}`).join(' · ')
    : (isRTL ? '0 بعد' : '0 yet');

  return (
    <section className="wn-dashboard-surface space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
            <TrendingUp size={18} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'غرفة ذكاء إغلاق التجريبيات والعائد الإعلاني (Closing ROI)' : 'Trial Closing CRM & Ad ROI Intelligence'}</span>
          </h2>
          <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
            {isRTL
              ? 'تعرف فورًا على نسبة التحويل لاشتراك مدفوع، وأعلى المعلمين إغلاقًا، وأكبر أسباب تردد العملاء.'
              : 'Track trial-to-paid conversion rate, top closing teachers, country ROI, campaigns, and buyer objections.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-0.5 text-xs font-bold">
            {[
              { id: '7', ar: '7 أيام', en: '7d' },
              { id: '30', ar: '30 يومًا', en: '30d' },
              { id: '90', ar: '90 يومًا', en: '90d' },
              { id: 'all', ar: 'الكل', en: 'All' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDays(opt.id)}
                className={`min-h-[32px] px-2.5 rounded-lg transition ${
                  days === opt.id
                    ? 'bg-[var(--wn-emerald)] text-white'
                    : 'text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)]'
                }`}
              >
                {isRTL ? opt.ar : opt.en}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadRoi()}
            disabled={loading}
            className="min-h-[36px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] px-3 py-2 text-xs font-bold">
          {error}
        </div>
      ) : null}

      {/* Executive ROI KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 p-3">
          <div className="text-[11px] font-bold text-[var(--wn-text-secondary)] flex items-center gap-1">
            <CheckCircle2 size={13} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'تحويل التقييم ← مدفوع' : 'Completed → Paid'}</span>
          </div>
          <div className="mt-1 text-xl font-black text-[var(--wn-emerald-dark)] tabular-nums">
            {loading && !data ? '…' : `${summary.completedToPaidRate ?? 0}%`}
          </div>
          <div className="text-[11px] text-[var(--wn-text-secondary)]">
            {isRTL
              ? `${summary.paidConverted || 0} مشترك من ${summary.completed || 0} مكتملة`
              : `${summary.paidConverted || 0} paid / ${summary.completed || 0} completed`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)]/45 p-3">
          <div className="text-[11px] font-bold text-[var(--wn-text-secondary)] flex items-center gap-1">
            <Sparkles size={13} className="text-[var(--wn-gold-dark)]" aria-hidden="true" />
            <span>{isRTL ? 'إيراد الاشتراكات المحوّلة' : 'Converted Revenue'}</span>
          </div>
          <div className="mt-1 text-base font-black text-[var(--wn-heading)] tabular-nums truncate" title={revenueSummary}>
            {loading && !data ? '…' : revenueSummary}
          </div>
          <div className="text-[11px] text-[var(--wn-text-secondary)]">
            {summary.avgHoursToConvert != null
              ? (isRTL ? `متوسط الإغلاق: ${summary.avgHoursToConvert} ساعة` : `Avg close: ${summary.avgHoursToConvert}h`)
              : (isRTL ? 'متوسط الإغلاق: —' : 'Avg close: —')}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)]/70 p-3">
          <div className="text-[11px] font-bold text-[var(--wn-status-danger-text)] flex items-center gap-1">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{isRTL ? 'إنقاذ عاجل (+24 ساعة)' : 'Urgent Rescue (24h+)'}</span>
          </div>
          <div className="mt-1 text-xl font-black text-[var(--wn-status-danger-text)] tabular-nums">
            {loading && !data ? '…' : (summary.urgentRescueCount || 0)}
          </div>
          <div className="text-[11px] text-[var(--wn-status-danger-text)]/80">
            {isRTL ? `إجمالي غير مشتركين: ${summary.unpaidCompleted || 0}` : `Total unpaid completed: ${summary.unpaidCompleted || 0}`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)]/70 p-3">
          <div className="text-[11px] font-bold text-[var(--wn-status-warn-text)] flex items-center gap-1">
            <Clock size={13} aria-hidden="true" />
            <span>{isRTL ? 'متابعات مستحقة الآن' : 'Overdue Follow-ups'}</span>
          </div>
          <div className="mt-1 text-xl font-black text-[var(--wn-status-warn-text)] tabular-nums">
            {loading && !data ? '…' : (summary.overdueFollowUpsCount || 0)}
          </div>
          <div className="text-[11px] text-[var(--wn-status-warn-text)]/80">
            {isRTL ? `متوقفون قبل الموعد: ${summary.incompleteLeads || 0}` : `Incomplete leads: ${summary.incompleteLeads || 0}`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
          <div className="text-[11px] font-bold text-[var(--wn-text-secondary)] flex items-center gap-1">
            <BarChart3 size={13} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'تحويل الحجوزات الإجمالي' : 'Booked → Paid'}</span>
          </div>
          <div className="mt-1 text-xl font-black text-[var(--wn-heading)] tabular-nums">
            {loading && !data ? '…' : `${summary.trialToPaidRate ?? 0}%`}
          </div>
          <div className="text-[11px] text-[var(--wn-text-secondary)]">
            {isRTL ? `إجمالي الحجوزات: ${summary.bookedTrials || 0}` : `Total booked: ${summary.bookedTrials || 0}`}
          </div>
        </div>
      </div>

      {/* Breakdown Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--wn-border)] pb-2">
        {[
          { id: 'teachers', icon: Award, ar: 'أفضل المعلّمين إغلاقًا', en: 'Top Closing Tutors' },
          { id: 'hesitations', icon: AlertTriangle, ar: 'أسباب تردد العملاء', en: 'Objection Analysis' },
          { id: 'countries', icon: Globe, ar: 'التحويل حسب الدولة', en: 'By Country' },
          { id: 'campaigns', icon: Megaphone, ar: 'عائد الحملات (UTM)', en: 'By Campaign (UTM)' },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          const active = subTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setSubTab(tabItem.id)}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition ${
                active
                  ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
              }`}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{isRTL ? tabItem.ar : tabItem.en}</span>
            </button>
          );
        })}
      </div>

      {loading && !data ? (
        <div className="py-5 text-center text-xs text-[var(--wn-text-secondary)]">
          <Loader2 size={16} className="animate-spin inline me-1.5" aria-hidden="true" />
          {isRTL ? 'جارٍ حساب مؤشرات الإغلاق والعائد...' : 'Computing closing ROI...'}
        </div>
      ) : subTab === 'teachers' ? (
        <div className="overflow-x-auto">
          {(data?.byTeacher || []).length === 0 ? (
            <p className="text-xs text-[var(--wn-text-secondary)] py-3 text-center">
              {isRTL ? 'لا توجد حصص تجريبية مكتملة لمعلّمين في هذه المدة بعد.' : 'No completed tutor trials in this window yet.'}
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--wn-border)] text-[var(--wn-text-secondary)]">
                  <th className="p-2 text-start">{isRTL ? 'المعلّم' : 'Tutor'}</th>
                  <th className="p-2 text-start">{isRTL ? 'تجريبيات مكتملة' : 'Completed'}</th>
                  <th className="p-2 text-start">{isRTL ? 'اشتركوا مدفوعًا' : 'Paid'}</th>
                  <th className="p-2 text-start">{isRTL ? 'بانتظار إغلاق' : 'Unpaid Rescue'}</th>
                  <th className="p-2 text-start">{isRTL ? 'نسبة الإغلاق' : 'Close Rate'}</th>
                  <th className="p-2 text-start">{isRTL ? 'متوسط الإغلاق' : 'Avg Close'}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byTeacher || []).map((row) => (
                  <tr key={row.teacherId} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                    <td className="p-2 font-bold text-[var(--wn-heading)]">{row.teacherName}</td>
                    <td className="p-2 tabular-nums">{row.completed}</td>
                    <td className="p-2 tabular-nums font-extrabold text-[var(--wn-emerald)]">{row.paid}</td>
                    <td className="p-2 tabular-nums text-[var(--wn-status-warn-text)]">{row.unpaidRescue}</td>
                    <td className="p-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 font-extrabold tabular-nums ${
                        row.conversionRate >= 50
                          ? 'bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]'
                          : row.conversionRate >= 25
                            ? 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
                            : 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                      }`}>
                        {row.conversionRate}%
                      </span>
                    </td>
                    <td className="p-2 tabular-nums text-[var(--wn-text-secondary)]">
                      {row.avgHoursToConvert != null ? `${row.avgHoursToConvert}${isRTL ? ' س' : 'h'}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : subTab === 'hesitations' ? (
        <div className="space-y-2">
          {(data?.hesitationBreakdown || []).length === 0 ? (
            <p className="text-xs text-[var(--wn-text-secondary)] py-3 text-center">
              {isRTL ? 'لا توجد حالات تردد مسجّلة في هذه المدة — صَنّف أسباب التردد من بطاقات الإنقاذ أدناه لتظهر هنا تلقائيًا.' : 'No objections logged yet — tag hesitation reasons on rescue cards below.'}
            </p>
          ) : (
            (data?.hesitationBreakdown || []).map((item) => {
              const lbl = HESITATION_LABELS[item.reason] || HESITATION_LABELS.other;
              return (
                <div key={item.reason} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-[var(--wn-heading)]">{isRTL ? lbl.ar : lbl.en}</span>
                    <span className="tabular-nums text-[var(--wn-emerald-dark)]">
                      {item.count} ({item.sharePct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--wn-border)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--wn-emerald)]"
                      style={{ width: `${Math.max(4, Math.min(100, item.sharePct))}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : subTab === 'countries' ? (
        <div className="overflow-x-auto">
          {(data?.byCountry || []).length === 0 ? (
            <p className="text-xs text-[var(--wn-text-secondary)] py-3 text-center">
              {isRTL ? 'لا توجد بيانات دول في هذه المدة.' : 'No country data in this window.'}
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--wn-border)] text-[var(--wn-text-secondary)]">
                  <th className="p-2 text-start">{isRTL ? 'الدولة' : 'Country'}</th>
                  <th className="p-2 text-start">{isRTL ? 'الطلبات' : 'Trials'}</th>
                  <th className="p-2 text-start">{isRTL ? 'توقف قبل الموعد' : 'Incomplete'}</th>
                  <th className="p-2 text-start">{isRTL ? 'مكتملة' : 'Completed'}</th>
                  <th className="p-2 text-start">{isRTL ? 'مدفوعة' : 'Paid'}</th>
                  <th className="p-2 text-start">{isRTL ? 'التحويل %' : 'Conv %'}</th>
                  <th className="p-2 text-start">{isRTL ? 'الإيراد' : 'Revenue'}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byCountry || []).map((row) => (
                  <tr key={row.country} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                    <td className="p-2 font-bold text-[var(--wn-heading)]">{labelCountry(row.country, isRTL)}</td>
                    <td className="p-2 tabular-nums">{row.trials}</td>
                    <td className="p-2 tabular-nums text-[var(--wn-status-warn-text)]">{row.incomplete}</td>
                    <td className="p-2 tabular-nums">{row.completed}</td>
                    <td className="p-2 tabular-nums font-extrabold text-[var(--wn-emerald)]">{row.paid}</td>
                    <td className="p-2 tabular-nums font-bold">{row.conversionRate}%</td>
                    <td className="p-2 tabular-nums text-[var(--wn-text-secondary)]">
                      {(row.revenueByCurrency || []).length > 0
                        ? row.revenueByCurrency.map((r) => `${r.totalMajor} ${r.currency}`).join(' · ')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          {(data?.byCampaign || []).length === 0 ? (
            <p className="text-xs text-[var(--wn-text-secondary)] py-3 text-center">
              {isRTL ? 'لا توجد حملات مسجلة في هذه المدة.' : 'No campaigns recorded in this window.'}
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--wn-border)] text-[var(--wn-text-secondary)]">
                  <th className="p-2 text-start">{isRTL ? 'الحملة (utm_campaign)' : 'Campaign'}</th>
                  <th className="p-2 text-start">{isRTL ? 'المصدر' : 'Source'}</th>
                  <th className="p-2 text-start">{isRTL ? 'التجريبيات' : 'Trials'}</th>
                  <th className="p-2 text-start">{isRTL ? 'مكتملة' : 'Completed'}</th>
                  <th className="p-2 text-start">{isRTL ? 'مدفوعة' : 'Paid'}</th>
                  <th className="p-2 text-start">{isRTL ? 'نسبة التحويل' : 'Conv %'}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byCampaign || []).map((row) => (
                  <tr key={`${row.source}-${row.campaign}`} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                    <td className="p-2 font-bold text-[var(--wn-heading)]" dir="ltr">{row.campaign}</td>
                    <td className="p-2 font-mono text-[var(--wn-text-secondary)]" dir="ltr">{row.source}</td>
                    <td className="p-2 tabular-nums">{row.trials}</td>
                    <td className="p-2 tabular-nums">{row.completed}</td>
                    <td className="p-2 tabular-nums font-extrabold text-[var(--wn-emerald)]">{row.paid}</td>
                    <td className="p-2 tabular-nums font-bold">{row.conversionRate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
