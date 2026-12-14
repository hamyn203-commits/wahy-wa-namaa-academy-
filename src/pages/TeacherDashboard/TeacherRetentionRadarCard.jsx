import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MessageSquare,
  Radar,
  TrendingUp,
} from 'lucide-react';
import api from '../../lib/api';

export default function TeacherRetentionRadarCard({
  onMessageStudent,
  onOpenSessions,
  isRTL = true,
  currencyEgp = 'ج.م',
}) {
  const [radar, setRadar] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .get('/api/teachers/dashboard/retention-radar', { auth: true })
      .then((res) => {
        if (active) setRadar(res || null);
      })
      .catch(() => {
        if (active) setRadar(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading || !radar) return null;

  const atRisk = radar.atRiskStudents || [];
  const unevaluatedCount = Number(radar.unevaluatedSessions?.count || 0);
  const unevaluatedEgp = Number(radar.unevaluatedSessions?.estimatedPendingEgp || 0);
  const egpFc = radar.earningsForecastByCurrency?.EGP || {
    realized: radar.earningsForecast?.realizedThisMonthEgp || 0,
    projectedUpcoming: radar.earningsForecast?.projectedUpcomingThisMonthEgp || 0,
    totalForecast: radar.earningsForecast?.totalForecastThisMonthEgp || 0,
  };
  const usdFc = radar.earningsForecastByCurrency?.USD || { realized: 0, totalForecast: 0 };

  return (
    <section className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald)]">
            <Radar size={18} aria-hidden="true" />
          </span>
          <div>
            <span className="block text-[11px] font-bold text-[var(--wn-emerald)]">
              {isRTL ? 'رادار المتابعة وتوقعات الدخل' : 'Retention Radar & Income Forecast'}
            </span>
            <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'نبض طلابك واستحقاقات الشهر' : 'Student Pulse & Monthly Forecast'}
            </h3>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)]/40 px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
          <TrendingUp size={14} aria-hidden="true" />
          <span>
            {isRTL ? 'المتوقع هذا الشهر:' : 'Month Forecast:'} {egpFc.totalForecast} {currencyEgp}
            {usdFc.totalForecast > 0 ? ` + $${usdFc.totalForecast}` : ''}
          </span>
        </div>
      </div>

      {/* Forecast Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
          <span className="block text-[var(--wn-text-secondary)]">
            {isRTL ? 'محقق فعليًا هذا الشهر' : 'Realized This Month'}
          </span>
          <strong className="mt-1 block text-base font-extrabold text-[var(--wn-heading)]">
            {egpFc.realized} {currencyEgp}
            {usdFc.realized > 0 ? <span className="ms-1.5 text-xs text-[var(--wn-emerald)]">+ ${usdFc.realized}</span> : null}
          </strong>
        </div>
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
          <span className="block text-[var(--wn-text-secondary)]">
            {isRTL ? 'حصص مؤكدة متبقية بالشهر' : 'Upcoming Confirmed This Month'}
          </span>
          <strong className="mt-1 block text-base font-extrabold text-[var(--wn-heading)]">
            {egpFc.projectedUpcoming} {currencyEgp}{' '}
            <span className="text-xs font-semibold text-[var(--wn-text-secondary)]">
              ({radar.earningsForecast?.remainingSessionsThisMonth || 0} {isRTL ? 'حصة' : 'sessions'})
            </span>
          </strong>
        </div>
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex items-center justify-between gap-2">
          <div>
            <span className="block text-[var(--wn-text-secondary)]">
              {isRTL ? 'حصص منتهية بانتظار الإغلاق' : 'Ended Sessions Awaiting Closure'}
            </span>
            <strong className="mt-1 block text-base font-extrabold text-[var(--wn-heading)]">
              {unevaluatedCount}
              {unevaluatedEgp > 0 ? (
                <span className="ms-1.5 text-xs text-[var(--wn-gold)]">
                  (~{unevaluatedEgp} {currencyEgp})
                </span>
              ) : null}
            </strong>
          </div>
          {unevaluatedCount > 0 && onOpenSessions ? (
            <button
              type="button"
              onClick={onOpenSessions}
              className="wn-btn wn-btn--primary min-h-[38px] px-3 py-1.5 text-xs shrink-0"
            >
              {isRTL ? 'إغلاق الآن' : 'Close Now'}
            </button>
          ) : (
            <CheckCircle2 size={20} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
          )}
        </div>
      </div>

      {/* At-Risk Students List */}
      {atRisk.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-text-danger)]">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {isRTL
                ? `طلاب يحتاجون تواصلًا واستعادة نشاط (${atRisk.length})`
                : `Students Needing Check-in (${atRisk.length})`}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {atRisk.slice(0, 4).map((st) => (
              <div
                key={st.studentId}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--wn-danger)]/25 bg-[var(--wn-danger-soft)]/50 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <strong className="block text-xs font-extrabold text-[var(--wn-heading)] truncate">
                    {st.name}
                    {st.isManagedChild ? (isRTL ? ' (طفل)' : ' (Child)') : ''}
                  </strong>
                  <span className="block text-[11px] text-[var(--wn-text-secondary)] truncate">
                    {(st.churnRisk?.reasons || [])[0]?.[isRTL ? 'ar' : 'en']
                      || (isRTL ? 'انخفاض النشاط مؤخرًا' : 'Recent activity drop')}
                  </span>
                </div>
                {onMessageStudent && (
                  <button
                    type="button"
                    onClick={() => onMessageStudent(st)}
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] shrink-0"
                  >
                    <MessageSquare size={13} aria-hidden="true" />
                    <span>{isRTL ? 'تواصل' : 'Message'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
