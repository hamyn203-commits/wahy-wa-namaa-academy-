import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Bot, ChevronLeft, ChevronRight, Copy, Download, EyeOff, Filter,
  Globe, Loader2, MessageCircle, RefreshCw, Search, ShieldCheck, Sparkles,
  UserRound, Users, X,
} from 'lucide-react';
import { StatCard } from '../../components/dashboard/DashboardLayout';
import EmptyState from '../../components/shared/EmptyState';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import api from '../../lib/api';
import { isSelfTrackingExcluded, setSelfTrackingExcluded } from '../../lib/analytics';
import { resolveIntlLocale } from '../../lib/locale';
import AdminGeoPricingPanel from './AdminGeoPricingPanel';
import AdminBehaviorLabPanel from './AdminBehaviorLabPanel';
import AdminAppsAnalyticsPanel from './AdminAppsAnalyticsPanel';

const AUDIENCE_BADGES = {
  prospect: { ar: 'عميل محتمل', en: 'Prospect' },
  teacher_applicant: { ar: 'متقدم للتدريس', en: 'Teacher Applicant' },
  student_guardian: { ar: 'طالب/ولي مسجل', en: 'Student/Guardian' },
  teacher: { ar: 'معلم', en: 'Teacher' },
  admin: { ar: 'إدارة', en: 'Admin' },
  bot: { ar: 'بوت', en: 'Bot' },
};

const STAGE_META = {
  bystander: { ar: 'زائر عابر', en: 'Bystander', cls: 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]' },
  explorer: { ar: 'يتصفّح', en: 'Exploring', cls: 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]' },
  pricing: { ar: 'وصل للأسعار', en: 'Pricing', cls: 'bg-[var(--wn-status-info-bg)] text-[var(--wn-status-info-text)] border-[var(--wn-status-info-border)]' },
  lead_started: { ar: 'بدأ الحجز', en: 'Started', cls: 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] border-[var(--wn-status-warn-border)]' },
  lead_captured: { ar: 'ترك بياناته', en: 'Lead', cls: 'bg-[var(--wn-surface-mint)] text-[var(--wn-emerald-dark)] border-[var(--wn-border-mint)]' },
  trial_booked: { ar: 'حجز تجريبية', en: 'Trial', cls: 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] border-[var(--wn-emerald)]' },
  subscribed: { ar: 'اشترك', en: 'Subscribed', cls: 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]' },
};

function formatDuration(ms, isRTL) {
  const total = Math.max(0, Math.round(Number(ms || 0) / 1000));
  if (total < 60) return `${total}${isRTL ? 'ث' : 's'}`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}${isRTL ? 'د' : 'm'} ${seconds}${isRTL ? 'ث' : 's'}`;
}

function formatWhen(value, intlLocale) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString(intlLocale, { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 6) return phone || '';
  return `${digits.slice(0, 3)}••••${digits.slice(-3)}`;
}

function whatsappHref(raw, message) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 8) return '';
  const normalized = digits.startsWith('0') && digits.length === 11 ? `2${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

function StageBadge({ stage, isRTL }) {
  const meta = STAGE_META[stage] || STAGE_META.bystander;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.cls}`}>
      {isRTL ? meta.ar : meta.en}
    </span>
  );
}

function ErrorBanner({ message, onRetry, isRTL }) {
  return (
    <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
      <span className="inline-flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />{message}</span>
      <button type="button" onClick={onRetry} className="min-h-[40px] px-3 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] text-xs font-bold">
        {isRTL ? 'إعادة المحاولة' : 'Retry'}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ live --- */

function LivePanel({ isRTL, intlLocale }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.get('/api/analytics/admin/live?windowSec=300', { auth: true });
      setData(result);
      setError('');
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل الزوار النشطين' : 'Failed to load live visitors'));
    } finally {
      setLoading(false);
    }
  }, [isRTL]);

  useEffect(() => {
    load();
    if (paused) return undefined;
    const interval = window.setInterval(load, 15000);
    return () => window.clearInterval(interval);
  }, [load, paused]);

  const summary = data?.summary || {};
  const visitors = data?.visitors || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--wn-text-secondary)]">
          {isRTL
            ? 'بيانات آخر 5 دقائق. الجلسات المغلقة لا تظهر هنا.'
            : 'Last 5 minutes only. Closed sessions are not shown.'}
          {data?.asOf ? ` · ${isRTL ? 'آخر تحديث' : 'Updated'} ${new Date(data.asOf).toLocaleTimeString(intlLocale)}` : ''}
        </p>
        <button
          type="button"
          onClick={() => setPaused((value) => !value)}
          className="min-h-[38px] px-3 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-bold text-[var(--wn-text-primary)]"
        >
          {paused ? (isRTL ? 'استئناف التحديث' : 'Resume') : (isRTL ? 'إيقاف التحديث' : 'Pause')}
        </button>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} isRTL={isRTL} /> : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={Users} color="emerald" label={isRTL ? 'زوار نشطون الآن' : 'Active visitors'} value={Number(summary.activeVisitors || 0)} sub={isRTL ? `آخر ${Math.round((data?.windowSec || 300) / 60)} دقائق` : `Last ${Math.round((data?.windowSec || 300) / 60)} min`} />
        <StatCard icon={Activity} color="blue" label={isRTL ? 'جلسات نشطة' : 'Active sessions'} value={Number(summary.activeSessions || 0)} sub={isRTL ? 'تبويبات مفتوحة' : 'Open tabs'} />
        <StatCard icon={Globe} color="teal" label={isRTL ? 'مشاهدات الصفحات' : 'Pageviews'} value={Number(summary.pageviewsLastWindow || 0)} sub={isRTL ? 'خلال النافذة' : 'In window'} />
        <StatCard icon={Bot} color="orange" label={isRTL ? 'نسبة البوتات' : 'Bot share'} value={`${Math.round(Number(summary.botShare || 0) * 100)}%`} sub={isRTL ? 'من كل الزوار في النافذة' : 'Of all visitors in window'} />
      </div>

      {(data?.byCountry?.length || data?.byCampaign?.length) ? (
        <div className="grid lg:grid-cols-2 gap-4">
          {data?.byCountry?.length ? (
            <div className="wn-dashboard-surface">
              <h4 className="font-bold text-[var(--wn-heading)] mb-2 text-sm">{isRTL ? 'الدول' : 'Countries'}</h4>
              <div className="space-y-1.5">
                {data.byCountry.map((row) => (
                  <div key={row.country} className="flex items-center gap-2 text-xs">
                    <span className="w-10 font-mono text-[var(--wn-text-secondary)]">{row.country}</span>
                    <span className="flex-1 h-2 rounded-full bg-[var(--wn-surface-soft)] overflow-hidden">
                      <span className="block h-full bg-[var(--wn-emerald)]" style={{ width: `${Math.min(100, (row.visitors / Math.max(1, data.byCountry[0].visitors)) * 100)}%` }} />
                    </span>
                    <span className="tabular-nums font-bold text-[var(--wn-heading)]">{row.visitors}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {data?.byCampaign?.length ? (
            <div className="wn-dashboard-surface">
              <h4 className="font-bold text-[var(--wn-heading)] mb-2 text-sm">{isRTL ? 'الحملات' : 'Campaigns'}</h4>
              <div className="space-y-1.5">
                {data.byCampaign.map((row) => (
                  <div key={row.campaignKey} className="flex items-center gap-2 text-xs">
                    <span className="w-32 truncate font-mono text-[var(--wn-text-secondary)]" title={row.campaignKey}>{row.campaignKey}</span>
                    <span className="flex-1 h-2 rounded-full bg-[var(--wn-surface-soft)] overflow-hidden">
                      <span className="block h-full bg-[var(--wn-gold)]" style={{ width: `${Math.min(100, (row.visitors / Math.max(1, data.byCampaign[0].visitors)) * 100)}%` }} />
                    </span>
                    <span className="tabular-nums font-bold text-[var(--wn-heading)]">{row.visitors}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="wn-dashboard-surface overflow-x-auto">
        {loading && !data ? (
          <div className="p-6 text-center text-sm text-[var(--wn-text-secondary)]" role="status">
            <Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />
            {isRTL ? 'جارٍ التحميل…' : 'Loading…'}
          </div>
        ) : visitors.length === 0 ? (
          <EmptyState icon={Users} title={isRTL ? 'لا يوجد زائر نشط في آخر 5 دقائق' : 'No active visitor in the last 5 minutes'} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--wn-border)] text-xs">
                <th className="p-2 text-start">{isRTL ? 'الزائر' : 'Visitor'}</th>
                <th className="p-2 text-start">{isRTL ? 'الصفحة الآن' : 'On page'}</th>
                <th className="p-2 text-start">{isRTL ? 'منذ' : 'Ago'}</th>
                <th className="p-2 text-start">{isRTL ? 'الحملة' : 'Campaign'}</th>
                <th className="p-2 text-start">{isRTL ? 'الدولة' : 'Country'}</th>
                <th className="p-2 text-start">{isRTL ? 'المرحلة' : 'Stage'}</th>
                <th className="p-2 text-start">{isRTL ? 'تواصل' : 'Contact'}</th>
              </tr>
            </thead>
            <tbody>
              {visitors.slice(0, 40).map((visitor) => {
                const phone = visitor.identity?.whatsapp || visitor.identity?.phone || '';
                const href = whatsappHref(phone, isRTL
                  ? `السلام عليكم، نتواصل معكم من أكاديمية وَحْيٌ وَنَمَاء بخصوص زيارتكم لصفحة ${visitor.lastPath}.`
                  : `Hello, reaching out from Wahy Wa Namaa Academy about your visit to ${visitor.lastPath}.`);
                return (
                  <tr key={visitor.visitorId} className="border-b border-[var(--wn-border)]">
                    <td className="p-2 font-semibold text-[var(--wn-heading)]">
                      {visitor.identity?.displayName || (isRTL ? 'زائر مجهول' : 'Anonymous')}
                      {visitor.flags?.isBot ? <span className="ms-1 text-[10px] text-[var(--wn-status-danger-text)]">BOT</span> : null}
                    </td>
                    <td className="p-2 font-mono text-xs">{visitor.lastPath}</td>
                    <td className="p-2 tabular-nums text-xs">{visitor.secondsAgo}{isRTL ? 'ث' : 's'}</td>
                    <td className="p-2 font-mono text-[11px] max-w-[160px] truncate" title={visitor.campaignKey}>{visitor.campaignKey}</td>
                    <td className="p-2 text-xs">{visitor.country || '—'}</td>
                    <td className="p-2"><StageBadge stage={visitor.stage} isRTL={isRTL} /></td>
                    <td className="p-2">
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[var(--wn-emerald-dark)]">
                          <MessageCircle size={14} aria-hidden="true" />{maskPhone(phone)}
                        </a>
                      ) : <span className="text-xs text-[var(--wn-text-tertiary)]">—</span>}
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

/* -------------------------------------------------------------- visitors --- */

function JourneyDrawer({ visitorId, onClose, isRTL, intlLocale }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await api.get(`/api/analytics/admin/visitors/${encodeURIComponent(visitorId)}`, { auth: true });
        if (!cancelled) setData(result);
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Failed to load journey');
      }
    })();
    return () => { cancelled = true; };
  }, [visitorId]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl h-full overflow-y-auto bg-[var(--wn-surface)] p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-[var(--wn-heading)]">{isRTL ? 'رحلة الزائر' : 'Visitor journey'}</h3>
          <button type="button" onClick={onClose} aria-label={isRTL ? 'إغلاق' : 'Close'} className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[var(--wn-border)]">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {error ? <p className="text-sm font-semibold text-[var(--wn-status-danger-text)]">{error}</p> : null}
        {!data && !error ? <p className="text-sm text-[var(--wn-text-secondary)]"><Loader2 size={16} className="animate-spin inline me-2" aria-hidden="true" />{isRTL ? 'جارٍ التحميل…' : 'Loading…'}</p> : null}
        {data ? (
          <>
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs space-y-1">
              <p><strong>{isRTL ? 'الاسم: ' : 'Name: '}</strong>{data.profile?.identity?.displayName || (isRTL ? 'مجهول' : 'Anonymous')}</p>
              <p>
                <strong>{isRTL ? 'الشريحة / الدولة: ' : 'Audience / Country: '}</strong>
                {AUDIENCE_BADGES[data.profile?.audienceType]?.[isRTL ? 'ar' : 'en'] || data.profile?.audienceType || 'prospect'}
                {' · '}
                {data.profile?.country || '—'}
                {data.profile?.pricingCurrency ? ` · ${data.profile.pricingCurrency}` : ''}
              </p>
              <p><strong>{isRTL ? 'الهاتف: ' : 'Phone: '}</strong>{data.profile?.identity?.whatsapp || data.profile?.identity?.phone || '—'}</p>
              <p><strong>{isRTL ? 'الحملة: ' : 'Campaign: '}</strong><span className="font-mono">{data.profile?.campaignKey}</span></p>
              <p>
                <strong>{isRTL ? 'الجلسات/الصفحات: ' : 'Sessions/pages: '}</strong>
                {data.profile?.sessions} / {data.profile?.pageviews} · {formatDuration(data.profile?.totalDwellMs, isRTL)}
                {data.profile?.maxScrollDepth ? ` · Scroll ${data.profile.maxScrollDepth}%` : ''}
              </p>
              {data.profile?.lastExitPath ? (
                <p><strong>{isRTL ? 'صفحة الخروج الأخيرة: ' : 'Last exit page: '}</strong><span className="font-mono">{data.profile.lastExitPath}</span></p>
              ) : null}
              {data.timeline?.some((ev) => ev.ipMasked) ? (
                <p><strong>{isRTL ? 'نطاق الشبكة: ' : 'Subnet: '}</strong><span className="font-mono">{[...new Set(data.timeline.map((ev) => ev.ipMasked).filter(Boolean))].join(', ')}</span></p>
              ) : null}
            </div>
            <ol className="space-y-2">
              {(data.timeline || []).map((event, index) => (
                <li key={`${event.at}-${index}`} className="flex gap-2 text-xs">
                  <span className="w-28 shrink-0 text-[var(--wn-text-tertiary)] tabular-nums">{formatWhen(event.at, intlLocale)}</span>
                  <span className={`w-20 shrink-0 font-bold ${event.eventType === 'intent' ? 'text-[var(--wn-emerald-dark)]' : 'text-[var(--wn-text-secondary)]'}`}>
                    {event.eventType === 'intent' ? event.intent : event.eventType === 'heartbeat' ? 'heartbeat' : 'pageview'}
                  </span>
                  <span className="font-mono truncate">{event.path}</span>
                  {event.dwellMs ? <span className="ms-auto tabular-nums text-[var(--wn-text-tertiary)]">{formatDuration(event.dwellMs, isRTL)}</span> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </div>
  );
}

function VisitorsPanel({ isRTL, intlLocale }) {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ human: 0, suspicious: 0, bot: 0, total: 0 });
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);
  const [audience, setAudience] = useState('external');
  const [klass, setKlass] = useState('human');
  const [returning, setReturning] = useState(false);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [openVisitor, setOpenVisitor] = useState('');
  const [drafts, setDrafts] = useState([]);
  const [ipRows, setIpRows] = useState([]);
  const [ipError, setIpError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ days: String(days), page: String(page), limit: '25', class: klass, audience });
      if (returning) params.set('returning', 'true');
      if (query) params.set('q', query);
      const result = await api.get(`/api/analytics/admin/visitors?${params.toString()}`, { auth: true });
      setItems(result.items || []);
      setCounts(result.counts || { human: 0, suspicious: 0, bot: 0, total: 0 });
      setTotal(Number(result.total) || 0);
      setHasMore(Boolean(result.hasMore));
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل الزوار' : 'Failed to load visitors'));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [days, audience, page, klass, returning, query, isRTL]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await api.get(`/api/analytics/admin/drafts?days=${days}&limit=50`, { auth: true });
        if (!cancelled) setDrafts(result.items || []);
      } catch { if (!cancelled) setDrafts([]); }
    })();
    (async () => {
      try {
        const result = await api.get(`/api/analytics/admin/ips?days=${days}`, { auth: true });
        if (!cancelled) {
          setIpRows(result.items || []);
          setIpError('');
        }
      } catch (err) {
        if (!cancelled) {
          setIpRows([]);
          setIpError(err?.message || (isRTL ? 'تعذر تحميل مستكشف الـ IP' : 'Failed to load IP explorer'));
        }
      }
    })();
    return () => { cancelled = true; };
  }, [days, isRTL]);

  const suspiciousSubnets = [...new Set(ipRows.filter((row) => row.suspicious && row.ipMasked).map((row) => row.ipMasked))];
  const copySuspiciousSubnets = async () => {
    if (!suspiciousSubnets.length) return;
    try {
      await navigator.clipboard.writeText(suspiciousSubnets.join('\n'));
      toast.success(isRTL
        ? `تم نسخ ${suspiciousSubnets.length} نطاق IP لاستبعادها في Google / Meta Ads`
        : `Copied ${suspiciousSubnets.length} CIDR blocks for Google / Meta IP exclusions`);
    } catch {
      toast.error(isRTL ? 'تعذر النسخ التلقائي' : 'Clipboard copy failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon={UserRound} color="emerald" label={isRTL ? 'زوار حقيقيون' : 'Human visitors'} value={counts.human} sub={isRTL ? 'الافتراضي في العرض' : 'Default view'} />
        <StatCard icon={AlertTriangle} color="orange" label={isRTL ? 'مشتبه بهم' : 'Suspicious'} value={counts.suspicious} sub={isRTL ? 'نقاط 35–59' : 'Score 35–59'} />
        <StatCard icon={Bot} color="red" label={isRTL ? 'بوتات' : 'Bots'} value={counts.bot} sub={isRTL ? 'مستبعدة من العرض فقط' : 'Hidden from view only'} />
        <StatCard icon={Users} color="blue" label={isRTL ? 'الإجمالي' : 'Total'} value={counts.total} sub={isRTL ? 'بلا حذف' : 'Nothing deleted'} />
      </div>

      <div className="wn-dashboard-surface flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'المدة' : 'Window'}
          <select value={days} onChange={(e) => { setPage(1); setDays(Number(e.target.value)); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            {[1, 7, 30, 90].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'الشريحة' : 'Audience'}
          <select value={audience} onChange={(e) => { setPage(1); setAudience(e.target.value); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            <option value="external">{isRTL ? 'خارجيون فقط' : 'External only'}</option>
            <option value="prospect">{isRTL ? 'طلاب/أولياء محتملون' : 'Prospects'}</option>
            <option value="teacher_applicant">{isRTL ? 'متقدمو التدريس' : 'Teacher applicants'}</option>
            <option value="internal">{isRTL ? 'داخليون (معلم/طالب/إدارة)' : 'Internal users'}</option>
            <option value="all">{isRTL ? 'الكل' : 'All'}</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'التصنيف' : 'Class'}
          <select value={klass} onChange={(e) => { setPage(1); setKlass(e.target.value); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            <option value="human">{isRTL ? 'إنسان' : 'Human'}</option>
            <option value="suspicious">{isRTL ? 'مشتبه' : 'Suspicious'}</option>
            <option value="bot">{isRTL ? 'بوت' : 'Bot'}</option>
            <option value="">{isRTL ? 'الكل' : 'All'}</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--wn-text-secondary)] min-h-[38px]">
          <input type="checkbox" checked={returning} onChange={(e) => { setPage(1); setReturning(e.target.checked); }} />
          {isRTL ? 'العائدون فقط' : 'Returning only'}
        </label>
        <form
          className="flex items-center gap-1.5 ms-auto"
          onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(queryInput.trim()); }}
        >
          <input
            type="search"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder={isRTL ? 'اسم / هاتف / بريد / معرّف / WA-XXXXXX' : 'Name / phone / email / id / WA-XXXXXX'}
            title={isRTL ? 'الصق مرجع WA- للوصول المباشر إلى الزائر وحملته' : 'Paste a WA- reference to jump straight to the visitor and campaign'}
            className="min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs w-52"
          />
          <button type="submit" className="min-h-[38px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1">
            <Search size={13} aria-hidden="true" />{isRTL ? 'بحث' : 'Search'}
          </button>
        </form>
        <p className="basis-full text-[11px] text-[var(--wn-text-tertiary)]">
          {isRTL ? 'الصق مرجع WA- (مثل WA-7F3K9Q) للوصول المباشر إلى الزائر وحملته.' : 'Paste a WA- reference (e.g. WA-7F3K9Q) to jump straight to the visitor and campaign.'}
        </p>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} isRTL={isRTL} /> : null}

      <div className="wn-dashboard-surface overflow-x-auto">
        {loading ? (
          <div className="p-6 text-center text-sm text-[var(--wn-text-secondary)]" role="status"><Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />{isRTL ? 'جارٍ التحميل…' : 'Loading…'}</div>
        ) : items.length === 0 ? (
          <EmptyState icon={Filter} title={isRTL ? 'لا يوجد زائر مطابق للفلتر' : 'No visitor matches this filter'} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--wn-border)] text-xs">
                <th className="p-2 text-start">{isRTL ? 'الزائر' : 'Visitor'}</th>
                <th className="p-2 text-start">{isRTL ? 'الحملة' : 'Campaign'}</th>
                <th className="p-2 text-start">{isRTL ? 'جلسات' : 'Sessions'}</th>
                <th className="p-2 text-start">{isRTL ? 'صفحات' : 'Pages'}</th>
                <th className="p-2 text-start">{isRTL ? 'المدة' : 'Time'}</th>
                <th className="p-2 text-start">{isRTL ? 'آخر زيارة' : 'Last seen'}</th>
                <th className="p-2 text-start">{isRTL ? 'المرحلة' : 'Stage'}</th>
                <th className="p-2 text-start">{isRTL ? 'واتساب' : 'WhatsApp'}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((visitor) => {
                const phone = visitor.identity?.whatsapp || visitor.identity?.phone || '';
                const href = whatsappHref(phone, isRTL
                  ? `السلام عليكم${visitor.identity?.displayName ? ` ${visitor.identity.displayName}` : ''}، من أكاديمية وَحْيٌ وَنَمَاء — رأينا اهتمامكم بمسار ${visitor.lastPath}. نسعد بمساعدتكم.`
                  : `Hello${visitor.identity?.displayName ? ` ${visitor.identity.displayName}` : ''}, from Wahy Wa Namaa Academy — we saw your interest in ${visitor.lastPath}.`);
                return (
                  <tr
                    key={visitor.visitorId}
                    className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)] cursor-pointer"
                    onClick={() => setOpenVisitor(visitor.visitorId)}
                  >
                    <td className="p-2 font-semibold text-[var(--wn-heading)]">
                      {visitor.identity?.displayName || (isRTL ? 'مجهول' : 'Anonymous')}
                      {visitor.waRef ? (
                        <span
                          className="ms-1.5 inline-block select-all rounded border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-1 py-0.5 align-middle font-mono text-[10px] font-semibold text-[var(--wn-text-secondary)]"
                          title={isRTL ? 'مرجع واتساب — انسخه للبحث المباشر' : 'WhatsApp reference — copy it for direct search'}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {visitor.waRef}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2 font-mono text-[11px] max-w-[150px] truncate" title={visitor.campaignKey}>{visitor.campaignKey}</td>
                    <td className="p-2 tabular-nums">{visitor.sessions}</td>
                    <td className="p-2 tabular-nums">{visitor.pageviews}</td>
                    <td className="p-2 tabular-nums text-xs">{formatDuration(visitor.totalDwellMs, isRTL)}</td>
                    <td className="p-2 text-xs whitespace-nowrap">{formatWhen(visitor.lastSeenAt, intlLocale)}</td>
                    <td className="p-2"><StageBadge stage={visitor.stage} isRTL={isRTL} /></td>
                    <td className="p-2" onClick={(e) => e.stopPropagation()}>
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[var(--wn-emerald-dark)]">
                          <MessageCircle size={14} aria-hidden="true" />{maskPhone(phone)}
                        </a>
                      ) : <span className="text-xs text-[var(--wn-text-tertiary)]">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-[var(--wn-text-secondary)]">
        <span>{isRTL ? `إجمالي المطابق: ${total}` : `Matching: ${total}`}</span>
        <div className="flex items-center gap-1">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="min-h-[36px] px-2 rounded-lg border border-[var(--wn-border)] disabled:opacity-40"><ChevronRight size={15} aria-hidden="true" /></button>
          <span className="px-2 tabular-nums">{page}</span>
          <button type="button" disabled={!hasMore} onClick={() => setPage((value) => value + 1)} className="min-h-[36px] px-2 rounded-lg border border-[var(--wn-border)] disabled:opacity-40"><ChevronLeft size={15} aria-hidden="true" /></button>
        </div>
      </div>

      {drafts.length > 0 ? (
        <div className="wn-dashboard-surface">
          <h4 className="font-bold text-[var(--wn-heading)] mb-2 text-sm flex items-center gap-1.5">
            <Sparkles size={15} aria-hidden="true" />
            {isRTL ? 'مسودات تركوا رقمهم ولم يُكملوا (ولي الأمر)' : 'Guardian drafts (typed a number, did not submit)'}
          </h4>
          <div className="space-y-1.5">
            {drafts.slice(0, 15).map((draft) => {
              const phone = draft.whatsapp || draft.phone;
              const href = whatsappHref(phone, isRTL
                ? 'السلام عليكم، لاحظنا أنكم بدأتم حجز حصة تجريبية ولم تكتمل. نسعد بمساعدتكم.'
                : 'Hello, we noticed you started booking a trial class and did not finish. We would be glad to help.');
              return (
                <div key={draft.id} className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-[var(--wn-border)] pb-1.5">
                  <span className="font-semibold text-[var(--wn-heading)]">{maskPhone(phone)}</span>
                  <span className="text-[var(--wn-text-tertiary)]">{draft.form} · {isRTL ? `خطوة ${draft.step}` : `step ${draft.step}`}</span>
                  <span>{formatWhen(draft.updatedAt, intlLocale)}</span>
                  {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-bold text-[var(--wn-emerald-dark)] inline-flex items-center gap-1"><MessageCircle size={13} aria-hidden="true" />{isRTL ? 'واتساب' : 'WhatsApp'}</a> : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {openVisitor ? (
        <JourneyDrawer visitorId={openVisitor} onClose={() => setOpenVisitor('')} isRTL={isRTL} intlLocale={intlLocale} />
      ) : null}

      <div className="wn-dashboard-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-bold text-[var(--wn-heading)] text-sm flex items-center gap-1.5">
              <Globe size={15} aria-hidden="true" />
              {isRTL ? 'مستكشف نطاقات الـ IP وتكرار الدخول' : 'IP Subnet & Repeat-Visit Explorer'}
            </h4>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
              {isRTL
                ? 'نطاقات /24 مقنّعة للخصوصية وجاهزة للاستبعاد المباشر في إعلانات Google / Meta عند رصد نقرات مكررة مشبوهة (≥ 6 جلسات).'
                : 'Privacy-masked /24 CIDR subnets ready for Google / Meta IP exclusion when repeat click bursts (≥ 6 sessions) appear.'}
            </p>
          </div>
          {suspiciousSubnets.length > 0 ? (
            <button
              type="button"
              onClick={copySuspiciousSubnets}
              className="min-h-[38px] px-3 rounded-lg border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Copy size={13} aria-hidden="true" />
              {isRTL ? `نسخ النطاقات المشبوهة (${suspiciousSubnets.length})` : `Copy suspicious CIDR (${suspiciousSubnets.length})`}
            </button>
          ) : null}
        </div>

        {ipError ? (
          <p role="alert" className="text-xs font-semibold text-[var(--wn-status-danger-text)]">{ipError}</p>
        ) : ipRows.length === 0 ? (
          <p className="text-xs text-[var(--wn-text-tertiary)]">
            {isRTL ? 'لا توجد بيانات شبكات IP مسجلة في هذه المدة بعد.' : 'No IP subnet activity recorded in this window yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--wn-border)] text-xs">
                  <th className="p-2 text-start">{isRTL ? 'النطاق (/24)' : 'Subnet (/24)'}</th>
                  <th className="p-2 text-start">{isRTL ? 'بصمة IP' : 'IP Hash'}</th>
                  <th className="p-2 text-start">{isRTL ? 'مرات الدخول (جلسات)' : 'Sessions'}</th>
                  <th className="p-2 text-start">{isRTL ? 'زوار على الشبكة' : 'Visitors'}</th>
                  <th className="p-2 text-start">{isRTL ? 'صفحات' : 'Pages'}</th>
                  <th className="p-2 text-start">{isRTL ? 'أول دخول' : 'First seen'}</th>
                  <th className="p-2 text-start">{isRTL ? 'آخر دخول' : 'Last seen'}</th>
                  <th className="p-2 text-start">{isRTL ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {ipRows.slice(0, 50).map((row) => (
                  <tr key={row.ipHash8} className="border-b border-[var(--wn-border)]">
                    <td className="p-2 font-mono text-xs font-semibold text-[var(--wn-heading)]">{row.ipMasked || '—'}</td>
                    <td className="p-2 font-mono text-[11px] text-[var(--wn-text-tertiary)]">#{row.ipHash8}</td>
                    <td className="p-2 tabular-nums font-bold">{row.sessions}</td>
                    <td className="p-2 tabular-nums">{row.visitors}</td>
                    <td className="p-2 tabular-nums">{row.pageviews}</td>
                    <td className="p-2 text-xs whitespace-nowrap">{formatWhen(row.firstSeenAt, intlLocale)}</td>
                    <td className="p-2 text-xs whitespace-nowrap">{formatWhen(row.lastSeenAt, intlLocale)}</td>
                    <td className="p-2">
                      {row.suspicious ? (
                        <span className="inline-flex items-center rounded-full border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--wn-status-warn-text)]">
                          {isRTL ? 'نقر مكرر مشبوه' : 'Repeat burst'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--wn-text-secondary)]">
                          {isRTL ? 'طبيعي' : 'Normal'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- campaigns --- */

function formatMinorMoney(minor, currency) {
  const value = Number(minor || 0) / 100;
  return `${value.toFixed(2)} ${currency || 'EGP'}`;
}

function roasReasonLabel(reason, isRTL) {
  const map = {
    no_spend: isRTL ? 'لم تُدخل ميزانية لهذه الحملة بعد' : 'No budget entered for this campaign',
    no_revenue: isRTL ? 'لا يوجد إيراد محصّل من زوار هذه الحملة' : 'No collected revenue from this campaign',
    multiple_revenue_currencies: isRTL ? 'الإيراد بأكثر من عملة — لا يمكن جمعها في رقم واحد' : 'Revenue spans multiple currencies — not combinable',
    currency_mismatch: isRTL ? 'عملة الإنفاق تختلف عن عملة الإيراد' : 'Spend currency differs from revenue currency',
    zero_spend: isRTL ? 'الميزانية صفر' : 'Budget is zero',
  };
  return map[reason] || '';
}

function CampaignsPanel({ isRTL }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState('');
  const [exporting, setExporting] = useState(false);
  // Third batch — campaign budget (CPL/CAC/ROAS).
  const [spendModal, setSpendModal] = useState(null);
  const [savingSpend, setSavingSpend] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.get(`/api/analytics/admin/campaigns?days=${days}`, { auth: true });
      setData(result);
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل الحملات' : 'Failed to load campaigns'));
    } finally {
      setLoading(false);
    }
  }, [days, isRTL]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = async () => {
    if (String(reason).trim().length < 10) {
      toast.warning(isRTL ? 'اكتب سبب التصدير (10 أحرف على الأقل)' : 'Enter an export reason (min 10 characters)');
      return;
    }
    setExporting(true);
    try {
      const response = await api.request(
        `/api/analytics/admin/campaigns/export.csv?days=${days}&reason=${encodeURIComponent(reason.trim())}`,
        { auth: true, json: false, method: 'GET' }
      );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `campaigns-${days}d.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(isRTL ? 'تم التصدير وتسجيله في سجل التدقيق' : 'Exported and recorded in the audit log');
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'فشل التصدير' : 'Export failed'));
    } finally {
      setExporting(false);
    }
  };

  const rows = data?.rows || [];
  const totals = data?.totals || {};

  const submitSpend = async () => {
    if (!spendModal || savingSpend) return;
    const amount = Number(spendModal.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error(isRTL ? 'أدخل مبلغاً صحيحاً غير سالب' : 'Enter a valid non-negative amount');
      return;
    }
    setSavingSpend(true);
    try {
      await api.put('/api/analytics/admin/campaigns/spend', {
        campaignKey: spendModal.campaignKey,
        amount,
        currency: spendModal.currency,
        notes: spendModal.notes,
      }, { auth: true });
      toast.success(isRTL ? 'تم حفظ ميزانية الحملة وتسجيلها في سجل التدقيق' : 'Campaign budget saved and audited');
      setSpendModal(null);
      await load();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر حفظ الميزانية' : 'Failed to save the budget'));
    } finally {
      setSavingSpend(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--wn-text-secondary)]">
        <span className="flex-1 min-w-[220px]">
          {isRTL
            ? 'أدخل ميزانية كل حملة لتحصل على تكلفة العميل (CPL) وتكلفة المشترك (CAC). يُحسب ROAS فقط عندما تتطابق عملة الإنفاق مع العملة الوحيدة للإيراد، والإيراد صافٍ بعد الاسترداد.'
            : 'Enter a budget per campaign to compute CPL and CAC. ROAS is shown only when the spend currency matches the single revenue currency, net of refunds.'}
        </span>
        {data?.metaCapi ? (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
              data.metaCapi.configured
                ? 'border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]'
                : 'border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
            }`}
          >
            <ShieldCheck size={13} aria-hidden="true" />
            <span>
              {data.metaCapi.configured
                ? (isRTL ? 'Meta CAPI نشط: Lead · Schedule · Purchase' : 'Meta CAPI Active: Lead · Schedule · Purchase')
                : (isRTL ? 'Meta CAPI جاهز — أضف META_PIXEL_ID و META_CAPI_ACCESS_TOKEN' : 'Meta CAPI Ready — add META_PIXEL_ID & META_CAPI_ACCESS_TOKEN')}
            </span>
          </span>
        ) : null}
      </div>

      <div className="wn-dashboard-surface flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'المدة' : 'Window'}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            {[1, 7, 30, 90].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={isRTL ? 'سبب التصدير (إلزامي، 10 أحرف)' : 'Export reason (required, 10 chars)'}
          className="min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs w-64"
        />
        <button
          type="button"
          onClick={exportCsv}
          disabled={exporting}
          className="min-h-[38px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
        >
          {exporting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
          {isRTL ? 'تصدير CSV' : 'Export CSV'}
        </button>
        <button type="button" onClick={load} className="min-h-[38px] px-3 rounded-lg border border-[var(--wn-border)] text-xs font-bold inline-flex items-center gap-1">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />{isRTL ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} isRTL={isRTL} /> : null}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCard icon={Users} color="emerald" label={isRTL ? 'زوار جدد' : 'New visitors'} value={Number(totals.visitors || 0)} />
        <StatCard icon={ShieldCheck} color="blue" label={isRTL ? 'تركوا بياناتهم' : 'Leads'} value={Number(totals.leads || 0)} />
        <StatCard icon={Sparkles} color="gold" label={isRTL ? 'حجزوا تجريبية' : 'Trials'} value={Number(totals.trials || 0)} />
        <StatCard icon={UserRound} color="teal" label={isRTL ? 'حضروا التقييم' : 'Evaluated'} value={Number(totals.completedTrials || 0)} />
        <StatCard
          icon={Activity}
          color="emerald-deep"
          label={isRTL ? 'اشتركوا ودفعوا' : 'Paid'}
          value={Number(totals.paid || 0)}
          sub={totals.trials > 0 ? (isRTL ? `تحويل من التجربة: ${totals.trialToPaidRate || 0}%` : `Trial→Paid: ${totals.trialToPaidRate || 0}%`) : undefined}
        />
      </div>

      <div className="wn-dashboard-surface overflow-x-auto">
        {loading && !data ? (
          <div className="p-6 text-center text-sm text-[var(--wn-text-secondary)]" role="status"><Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />{isRTL ? 'جارٍ التحميل…' : 'Loading…'}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Globe} title={isRTL ? 'لا توجد حملات في هذه المدة' : 'No campaigns in this window'} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--wn-border)] text-xs">
                <th className="p-2 text-start">{isRTL ? 'الحملة' : 'Campaign'}</th>
                <th className="p-2 text-start">{isRTL ? 'زوار' : 'Visitors'}</th>
                <th className="p-2 text-start">{isRTL ? 'عائدون' : 'Returning'}</th>
                <th className="p-2 text-start">{isRTL ? 'الأسعار' : 'Pricing'}</th>
                <th className="p-2 text-start">{isRTL ? 'بيانات' : 'Leads'}</th>
                <th className="p-2 text-start">{isRTL ? 'تجارب' : 'Trials'}</th>
                <th className="p-2 text-start">{isRTL ? 'حضروا التقييم' : 'Evaluated'}</th>
                <th className="p-2 text-start">{isRTL ? 'مدفوع' : 'Paid'}</th>
                <th className="p-2 text-start">{isRTL ? 'صافي الإيراد' : 'Net Revenue'}</th>
                <th className="p-2 text-start">{isRTL ? 'نسبة العميل' : 'Lead rate'}</th>
                <th className="p-2 text-start">{isRTL ? 'نقرات واتساب' : 'WA clicks'}</th>
                <th className="p-2 text-start">{isRTL ? 'الإنفاق' : 'Spend'}</th>
                <th className="p-2 text-start">{isRTL ? 'تكلفة العميل (CPL)' : 'CPL'}</th>
                <th className="p-2 text-start">{isRTL ? 'تكلفة المشترك (CAC)' : 'CAC'}</th>
                <th className="p-2 text-start">{isRTL ? 'العائد (ROAS)' : 'ROAS'}</th>
                <th className="p-2 text-start">{isRTL ? 'بوت' : 'Bots'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.campaignKey} className="border-b border-[var(--wn-border)]">
                  <td className="p-2 font-mono text-[11px] max-w-[220px] truncate" title={row.campaignKey}>{row.campaignKey}</td>
                  <td className="p-2 tabular-nums font-bold">{row.visitors}</td>
                  <td className="p-2 tabular-nums">{row.returning}</td>
                  <td className="p-2 tabular-nums">{row.pricing}</td>
                  <td className="p-2 tabular-nums">{row.leads}</td>
                  <td className="p-2 tabular-nums">{row.trials}</td>
                  <td className="p-2 tabular-nums">{Number(row.completedTrials || 0)}</td>
                  <td className="p-2 tabular-nums font-bold text-[var(--wn-emerald-dark)]">{row.paid}</td>
                  <td className="p-2 tabular-nums whitespace-nowrap text-xs font-semibold">
                    {Object.entries(row.revenueByCurrency || {}).filter(([, m]) => Number(m) > 0).length > 0
                      ? Object.entries(row.revenueByCurrency)
                          .filter(([, m]) => Number(m) > 0)
                          .map(([curr, minor]) => formatMinorMoney(minor, curr))
                          .join(' · ')
                      : '—'}
                  </td>
                  <td className="p-2 tabular-nums">{row.rates.leadRate}%</td>
                  <td className="p-2 tabular-nums">
                    <span className={Number(row.whatsappClicks ?? 0) > 0 ? 'font-bold text-[var(--wn-emerald-dark)]' : 'text-[var(--wn-text-secondary)]'}>
                      {Number(row.whatsappClicks ?? 0)}
                    </span>
                  </td>
                  <td className="p-2 tabular-nums whitespace-nowrap">
                    {row.spend ? (
                      <span className="font-semibold">{formatMinorMoney(row.spend.amountMinor, row.spend.currency)}</span>
                    ) : (
                      <span className="text-[var(--wn-text-tertiary)]">{isRTL ? 'غير مُدخل' : 'Not set'}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSpendModal({
                        campaignKey: row.campaignKey,
                        amount: row.spend ? (row.spend.amountMinor / 100).toFixed(2) : '',
                        currency: row.spend?.currency || 'EGP',
                        notes: row.spend?.notes || '',
                      })}
                      className="ms-2 min-h-[28px] px-2 rounded-md border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[11px] font-bold text-[var(--wn-emerald-dark)]"
                    >
                      {isRTL ? 'تعديل' : 'Edit'}
                    </button>
                  </td>
                  <td className="p-2 tabular-nums">{row.cplMinor != null ? formatMinorMoney(row.cplMinor, row.spend?.currency) : '—'}</td>
                  <td className="p-2 tabular-nums">{row.cacMinor != null ? formatMinorMoney(row.cacMinor, row.spend?.currency) : '—'}</td>
                  <td className="p-2 tabular-nums" title={row.roasUnavailableReason ? roasReasonLabel(row.roasUnavailableReason, isRTL) : ''}>
                    {row.roas != null ? (
                      <span className={row.roas >= 1 ? 'font-bold text-[var(--wn-status-success-text)]' : 'font-bold text-[var(--wn-status-danger-text)]'}>
                        {row.roas}×
                      </span>
                    ) : (
                      <span className="text-[var(--wn-text-tertiary)]" aria-label={roasReasonLabel(row.roasUnavailableReason, isRTL)}>—</span>
                    )}
                  </td>
                  <td className="p-2 tabular-nums">
                    <span className={row.quality.botShare >= 20 ? 'text-[var(--wn-status-danger-text)] font-bold' : 'text-[var(--wn-text-secondary)]'}>
                      {row.quality.botShare}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Campaign budget quick-edit (z-[110]: above header and dossier drawers) */}
      {spendModal ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 space-y-3">
            <h3 className="font-bold text-[var(--wn-heading)]">{isRTL ? 'ميزانية الحملة' : 'Campaign budget'}</h3>
            <p className="font-mono text-[11px] text-[var(--wn-text-secondary)] break-all">{spendModal.campaignKey}</p>
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block text-xs font-bold text-[var(--wn-heading)] space-y-1">
                <span>{isRTL ? 'المبلغ المنفَق' : 'Amount spent'}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={spendModal.amount}
                  disabled={savingSpend}
                  onChange={(e) => setSpendModal((p) => ({ ...p, amount: e.target.value }))}
                  className="w-full min-h-[42px] rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-2 text-sm tabular-nums"
                />
              </label>
              <label className="block text-xs font-bold text-[var(--wn-heading)] space-y-1">
                <span>{isRTL ? 'العملة' : 'Currency'}</span>
                <select
                  value={spendModal.currency}
                  disabled={savingSpend}
                  onChange={(e) => setSpendModal((p) => ({ ...p, currency: e.target.value }))}
                  className="w-full min-h-[42px] rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-2 text-sm"
                >
                  {['EGP', 'USD', 'EUR', 'GBP', 'SAR', 'AED'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            <label className="block text-xs font-bold text-[var(--wn-heading)] space-y-1">
              <span>{isRTL ? 'ملاحظات (اختياري)' : 'Notes (optional)'}</span>
              <input
                type="text"
                value={spendModal.notes}
                disabled={savingSpend}
                onChange={(e) => setSpendModal((p) => ({ ...p, notes: e.target.value }))}
                className="w-full min-h-[42px] rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-2 text-sm"
              />
            </label>
            <p className="text-[11px] text-[var(--wn-text-tertiary)]">
              {isRTL
                ? 'يُحسب ROAS فقط عندما تتطابق عملة الإنفاق مع العملة الوحيدة للإيراد، والإيراد صافٍ بعد الاسترداد.'
                : 'ROAS appears only when the spend currency matches the single revenue currency, net of refunds.'}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
              <button type="button" disabled={savingSpend} onClick={() => setSpendModal(null)} className="min-h-[42px] px-3 rounded-lg border border-[var(--wn-border)] text-xs font-bold disabled:opacity-50">
                {isRTL ? 'تراجع' : 'Cancel'}
              </button>
              <button type="button" disabled={savingSpend} onClick={submitSpend} className="min-h-[42px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold disabled:opacity-50">
                {savingSpend ? (isRTL ? 'جارٍ الحفظ…' : 'Saving…') : (isRTL ? 'حفظ الميزانية' : 'Save budget')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ shell --- */

const TABS = [
  { id: 'live', ar: 'مباشر الآن', en: 'Live now' },
  { id: 'geo-pricing', ar: 'الدول والأسعار', en: 'Geo × Pricing' },
  { id: 'behavior', ar: 'النقرات ونقاط الهروب', en: 'Clicks & Drop-off' },
  { id: 'apps', ar: 'مركز التطبيقات (Big List)', en: 'Apps Big List' },
  { id: 'campaigns', ar: 'الحملات والميزانية', en: 'Campaigns & ROAS' },
  { id: 'visitors', ar: 'الزوار و IP', en: 'Visitors & IP' },
];

export default function AdminVisitsCenter() {
  const { isRTL, locale } = useI18n();
  const toast = useToast();
  const intlLocale = resolveIntlLocale(locale);
  const [tab, setTab] = useState('live');
  const [selfExcluded, setSelfExcluded] = useState(() => isSelfTrackingExcluded());
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; }, []);

  const toggleSelfExclude = () => {
    const next = setSelfTrackingExcluded(!selfExcluded);
    setSelfExcluded(next);
    toast.success(
      next
        ? (isRTL ? 'تم استبعاد متصفحك (جهاز الإدارة) من احتساب الزيارات الخارجية.' : 'Your admin browser is now excluded from external visit tracking.')
        : (isRTL ? 'تم إيقاف استبعاد المتصفح المحلي.' : 'Browser self-exclusion disabled.')
    );
  };

  return (
    <div className="space-y-5">
      <div className="wn-dashboard-surface">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-[var(--wn-heading)] text-lg flex items-center gap-2">
              <Activity size={18} aria-hidden="true" />
              {isRTL ? 'مركز ذكاء الزيارات والإعلانات والتطبيقات' : 'Visitor, Ad-Spend & App Intelligence Center'}
            </h2>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
              {isRTL
                ? 'أرقام نظيفة للزوار الخارجيين (بدون نبضات أو معلمين أو إدارة)، مع مصفوفة الدول والأسعار ومختبر النقرات وقائمة التطبيقات الشاملة.'
                : 'Clean external traffic separated from staff & heartbeats, plus Country × Pricing diagnostics, Click/Drop-off Lab, and App Big List.'}
            </p>
          </div>
          <button
            type="button"
            onClick={toggleSelfExclude}
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${
              selfExcluded
                ? 'border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] text-[var(--wn-status-success-text)]'
                : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
            }`}
          >
            <EyeOff size={14} aria-hidden="true" />
            <span>
              {selfExcluded
                ? (isRTL ? 'جهازي كإدارة مستبعد ✓' : 'Admin Browser Excluded ✓')
                : (isRTL ? 'استبعاد جهازي كإدارة' : 'Exclude My Browser')}
            </span>
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-bold transition ${
                tab === item.id
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                  : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
              }`}
            >
              {isRTL ? item.ar : item.en}
            </button>
          ))}
        </div>
      </div>

      {tab === 'live' ? <LivePanel isRTL={isRTL} intlLocale={intlLocale} /> : null}
      {tab === 'geo-pricing' ? <AdminGeoPricingPanel isRTL={isRTL} /> : null}
      {tab === 'behavior' ? <AdminBehaviorLabPanel isRTL={isRTL} /> : null}
      {tab === 'apps' ? <AdminAppsAnalyticsPanel isRTL={isRTL} intlLocale={intlLocale} /> : null}
      {tab === 'campaigns' ? <CampaignsPanel isRTL={isRTL} /> : null}
      {tab === 'visitors' ? <VisitorsPanel isRTL={isRTL} intlLocale={intlLocale} /> : null}
    </div>
  );
}
