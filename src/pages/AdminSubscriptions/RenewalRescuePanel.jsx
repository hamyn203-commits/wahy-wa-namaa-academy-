import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BellRing, CheckCircle2, Clock3, ExternalLink, Loader2,
  MessageCircle, RefreshCw, ShieldAlert, Sparkles, UserRound,
} from 'lucide-react';
import EmptyState from '../../components/shared/EmptyState';
import Skeleton from '../../components/shared/Skeleton';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import api from '../../lib/api';
import { resolveIntlLocale } from '../../lib/locale';

export default function RenewalRescuePanel({
  sectionFilter = 'all',
  search = '',
  onCountChange,
  onOpenStudent,
}) {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const intlLocale = resolveIntlLocale(locale);

  const [stageFilter, setStageFilter] = useState('all');
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalAtRisk: 0,
    completedUnrenewed: 0,
    lowBalance: 0,
    atRiskRevenueEgp: 0,
    atRiskRevenueUsd: 0,
  });
  const [loading, setLoading] = useState(true);
  const [nudgingId, setNudgingId] = useState('');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        section: sectionFilter,
        stage: stageFilter,
        limit: '100',
      });
      const res = await api.get(`/api/subscriptions/admin/renewal-rescue?${params.toString()}`, { auth: true });
      const rows = Array.isArray(res?.items) ? res.items : [];
      setItems(rows);
      if (res?.summary) {
        setSummary(res.summary);
        onCountChange?.(Number(res.summary.totalAtRisk || 0));
      } else {
        onCountChange?.(rows.length);
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحميل قائمة إنقاذ التجديدات' : 'Failed to load renewal rescue queue'));
    } finally {
      setLoading(false);
    }
  }, [isRTL, onCountChange, sectionFilter, stageFilter, toast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      [
        item.student?.name,
        item.student?.phone,
        item.student?.email,
        item.guardian?.name,
        item.guardian?.phone,
        item.teacherName,
        item.circle?.name,
        item.planNameAr,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [items, search]);

  const handleNudge = async (item) => {
    if (!item?._id || nudgingId) return;
    setNudgingId(item._id);
    try {
      const res = await api.post(`/api/subscriptions/admin/${item._id}/nudge-renewal`, {}, { auth: true });
      const sentChannels = res?.delivery?.channelsSent || [];
      if (sentChannels.length > 0) {
        toast.success(
          isRTL
            ? `تم إرسال تذكير التجديد تلقائياً (${sentChannels.join(' + ')})`
            : `Renewal reminder dispatched (${sentChannels.join(' + ')})`
        );
      } else {
        toast.success(
          isRTL
            ? 'تم تسجيل المتابعة — استخدم زر واتساب الفوري لإرسال الرسالة الجاهزة'
            : 'Follow-up logged — use the 1-click WhatsApp button to send immediately'
        );
      }
      await loadQueue();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر إرسال التذكير' : 'Failed to send reminder'));
    } finally {
      setNudgingId('');
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3.5">
          <span className="text-[11px] font-bold text-[var(--wn-status-danger-text)] flex items-center gap-1.5">
            <ShieldAlert size={14} aria-hidden="true" />
            <span>{isRTL ? 'إجمالي المعرّضين للتسرّب' : 'Total At-Risk'}</span>
          </span>
          <strong className="block text-2xl font-black text-[var(--wn-heading)] mt-1 tabular-nums">
            {summary.totalAtRisk}
          </strong>
        </div>

        <div className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] p-3.5">
          <span className="text-[11px] font-bold text-[var(--wn-status-warn-text)] flex items-center gap-1.5">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{isRTL ? 'انتهت بدون تجديد' : 'Completed Unrenewed'}</span>
          </span>
          <strong className="block text-2xl font-black text-[var(--wn-heading)] mt-1 tabular-nums">
            {summary.completedUnrenewed}
          </strong>
        </div>

        <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 p-3.5">
          <span className="text-[11px] font-bold text-[var(--wn-emerald-dark)] flex items-center gap-1.5">
            <Clock3 size={14} aria-hidden="true" />
            <span>{isRTL ? 'رصيد منخفض (≤ 2 حصة)' : 'Low Balance (≤ 2)'}</span>
          </span>
          <strong className="block text-2xl font-black text-[var(--wn-heading)] mt-1 tabular-nums">
            {summary.lowBalance}
          </strong>
        </div>

        <div className="rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)]/50 p-3.5">
          <span className="text-[11px] font-bold text-[var(--wn-badge-gold-text)] flex items-center gap-1.5">
            <Sparkles size={14} aria-hidden="true" />
            <span>{isRTL ? 'إيراد قابل للإنقاذ' : 'Rescuable Revenue'}</span>
          </span>
          <strong className="block text-lg font-black text-[var(--wn-heading)] mt-1 tabular-nums">
            {summary.atRiskRevenueEgp > 0 ? `${summary.atRiskRevenueEgp.toLocaleString(intlLocale)} ج.م` : ''}
            {summary.atRiskRevenueEgp > 0 && summary.atRiskRevenueUsd > 0 ? ' + ' : ''}
            {summary.atRiskRevenueUsd > 0 ? `$${summary.atRiskRevenueUsd.toLocaleString(intlLocale)}` : ''}
            {summary.atRiskRevenueEgp === 0 && summary.atRiskRevenueUsd === 0 ? '0' : ''}
          </strong>
        </div>
      </div>

      {/* Stage filter bar + refresh */}
      <div className="wn-dashboard-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', ar: `الكل (${summary.totalAtRisk})`, en: `All (${summary.totalAtRisk})` },
            { id: 'completed_unrenewed', ar: `انتهت بدون تجديد (${summary.completedUnrenewed})`, en: `Completed (${summary.completedUnrenewed})` },
            { id: 'low_balance', ar: `رصيد منخفض ≤ 2 (${summary.lowBalance})`, en: `Low Balance (${summary.lowBalance})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStageFilter(f.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                stageFilter === f.id
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                  : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
              }`}
            >
              {isRTL ? f.ar : f.en}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={loadQueue}
          disabled={loading}
          className="wn-btn wn-btn--secondary min-h-[40px] text-xs inline-flex items-center gap-1.5"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{isRTL ? 'تحديث القائمة' : 'Refresh'}</span>
        </button>
      </div>

      {/* Queue list */}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={isRTL ? 'ممتاز! لا توجد اشتراكات معرّضة للتسرّب حالياً' : 'Great! No subscriptions at churn risk right now'}
          description={
            isRTL
              ? 'جميع المشتركين النشطين لديهم رصيد كافٍ أو قاموا بالتجديد بالفعل.'
              : 'All active subscribers either have sufficient balance or have already queued their renewal.'
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const isCompleted = item.stage === 'completed_unrenewed';
            const nudging = nudgingId === item._id;
            const amountMajor = (Number(item.totalAmountMinor || 0) / 100).toFixed(0);
            const currencyLabel = item.currency === 'USD' ? '$' : (isRTL ? 'ج.م' : 'EGP');
            const nudgeCount = Number(item.renewalReminders?.adminNudgeCount || 0);
            const churn48Sent = Boolean(item.renewalReminders?.churn48hSent);

            return (
              <article
                key={item._id}
                className={`wn-dashboard-surface border transition ${
                  isCompleted
                    ? 'border-[var(--wn-status-danger-border)]'
                    : 'border-[var(--wn-status-warn-border)]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                          isCompleted
                            ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] border border-[var(--wn-status-danger-border)]'
                            : 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] border border-[var(--wn-status-warn-border)]'
                        }`}
                      >
                        {isCompleted
                          ? (isRTL
                              ? `انتهت منذ ${item.hoursSinceCompleted >= 24 ? `${Math.floor(item.hoursSinceCompleted / 24)} يوم` : `${item.hoursSinceCompleted} ساعة`}`
                              : `Completed ${item.hoursSinceCompleted}h ago`)
                          : (isRTL ? `متبقّي ${item.sessionsRemaining} من ${item.sessionCount} حصص` : `${item.sessionsRemaining}/${item.sessionCount} sessions left`)}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] text-[var(--wn-heading)]">
                        {item.planNameAr} · {amountMajor} {currencyLabel}
                      </span>
                      {churn48Sent ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]">
                          {isRTL ? 'أُرسلت متابعة 48 ساعة ✓' : '48h Auto-Followup Sent ✓'}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <button
                        type="button"
                        onClick={() => item.student?._id && onOpenStudent?.(item.student._id)}
                        className="font-extrabold text-[var(--wn-heading)] hover:text-[var(--wn-emerald)] inline-flex items-center gap-1.5"
                      >
                        <UserRound size={15} aria-hidden="true" />
                        <span>{item.student?.name || (isRTL ? 'طالب' : 'Student')}</span>
                      </button>
                      {item.guardian?.name ? (
                        <span className="text-xs font-semibold text-[var(--wn-text-secondary)]">
                          {isRTL ? `ولي الأمر: ${item.guardian.name}` : `Guardian: ${item.guardian.name}`}
                        </span>
                      ) : null}
                      {item.teacherName ? (
                        <span className="text-xs text-[var(--wn-text-secondary)]">
                          {isRTL ? `المعلّم: ${item.teacherName}` : `Tutor: ${item.teacherName}`}
                        </span>
                      ) : null}
                      {item.circle?.name ? (
                        <span className="text-xs text-[var(--wn-text-secondary)]">
                          {isRTL ? `الحلقة: ${item.circle.name}` : `Circle: ${item.circle.name}`}
                        </span>
                      ) : null}
                    </div>

                    <p className="text-[11px] text-[var(--wn-text-secondary)]">
                      {item.primaryPhone ? `📱 ${item.primaryPhone}` : (isRTL ? 'لا يوجد رقم هاتف' : 'No phone')}
                      {nudgeCount > 0 ? ` · ${isRTL ? `تم التذكير ${nudgeCount} مرة` : `Nudged ${nudgeCount}x`}` : ''}
                      {item.renewalReminders?.lastAdminNudgedAt
                        ? ` (${new Date(item.renewalReminders.lastAdminNudgedAt).toLocaleString(intlLocale)})`
                        : ''}
                    </p>
                  </div>

                  {/* Quick rescue actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={nudging}
                      onClick={() => handleNudge(item)}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-surface-mint)] text-[var(--wn-emerald-dark)] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {nudging ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <BellRing size={14} aria-hidden="true" />}
                      <span>{isRTL ? 'إرسال تذكير تلقائي' : 'Send Auto-Reminder'}</span>
                    </button>

                    {item.whatsappLink ? (
                      <a
                        href={item.whatsappLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle size={15} aria-hidden="true" />
                        <span>{isRTL ? 'تواصل واتساب جاهز' : 'WhatsApp Nudge'}</span>
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
