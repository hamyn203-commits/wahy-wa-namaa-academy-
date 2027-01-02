import { useCallback, useEffect, useState } from 'react';
import {
  Activity, ChevronLeft, ChevronRight, Download, GraduationCap,
  Layers, Loader2, RefreshCw, Search, Smartphone, Users,
} from 'lucide-react';
import { StatCard } from '../../components/dashboard/DashboardLayout';
import EmptyState from '../../components/shared/EmptyState';
import { useToast } from '../../context/ToastProvider';
import api from '../../lib/api';

function formatWhen(value, intlLocale) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString(intlLocale, { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function AppSummaryCard({ card, title, icon: Icon, accent, isRTL }) {
  return (
    <article className="wn-dashboard-surface space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={`w-10 h-10 rounded-xl inline-flex items-center justify-center ${
            accent === 'gold'
              ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
              : 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
          }`}>
            <Icon size={20} aria-hidden="true" />
          </span>
          <div>
            <h3 className="m-0 text-base font-extrabold text-[var(--wn-heading)]">{title}</h3>
            <p className="m-0 text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? `${card.loggedInUsers} مسجّل بحساب · ${card.guestUsers} ضيف`
                : `${card.loggedInUsers} signed-in · ${card.guestUsers} guest`}
            </p>
          </div>
        </div>
        <span className="rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 py-1 text-[11px] font-bold tabular-nums">
          {isRTL ? `متوسط الفتح: ${card.avgOpensPerInstall}×` : `Avg opens: ${card.avgOpensPerInstall}×`}
        </span>
      </div>

      {/* 3-Stage Honest App Funnel: Downloads -> Verified Installs -> Active Users */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5">
          <div className="text-[var(--wn-text-secondary)]">{isRTL ? 'نقرات التحميل' : 'Download Clicks'}</div>
          <div className="text-lg font-extrabold text-[var(--wn-heading)] tabular-nums mt-0.5">{card.downloadsWindow}</div>
          <div className="text-[10px] text-[var(--wn-text-tertiary)]">{isRTL ? `الإجمالي: ${card.downloadsAllTime}` : `All-time: ${card.downloadsAllTime}`}</div>
        </div>
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5">
          <div className="text-[var(--wn-text-secondary)]">{isRTL ? 'تثبيتات مفعّلة' : 'Verified Installs'}</div>
          <div className="text-lg font-extrabold text-[var(--wn-emerald-dark)] tabular-nums mt-0.5">{card.totalInstalls}</div>
          <div className="text-[10px] text-[var(--wn-text-tertiary)]">
            {isRTL ? `جديد: ${card.newInstallsInWindow} (${card.installConversionRate}%)` : `New: ${card.newInstallsInWindow} (${card.installConversionRate}%)`}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5">
          <div className="text-[var(--wn-text-secondary)]">{isRTL ? 'نشط اليوم / الأسبوع' : 'DAU / WAU'}</div>
          <div className="text-lg font-extrabold text-[var(--wn-heading)] tabular-nums mt-0.5">{card.dau} / {card.wau}</div>
          <div className="text-[10px] text-[var(--wn-text-tertiary)]">{isRTL ? `شهري (MAU): ${card.mau}` : `MAU: ${card.mau}`}</div>
        </div>
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5">
          <div className="text-[var(--wn-text-secondary)]">{isRTL ? 'إجمالي مرات الفتح' : 'Total App Opens'}</div>
          <div className="text-lg font-extrabold text-[var(--wn-heading)] tabular-nums mt-0.5">{card.totalOpens}</div>
          <div className="text-[10px] text-[var(--wn-text-tertiary)]">{isRTL ? `${card.totalScreenViews} شاشة مفتوحة` : `${card.totalScreenViews} screen views`}</div>
        </div>
      </div>
    </article>
  );
}

export default function AdminAppsAnalyticsPanel({ isRTL, intlLocale }) {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [appFilter, setAppFilter] = useState('all');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [sortBy, setSortBy] = useState('lastOpenedAt');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        days: String(days),
        app: appFilter,
        platform: platformFilter,
        sort: sortBy,
        page: String(page),
        limit: '25',
      });
      if (search) params.set('search', search);
      const res = await api.get(`/api/analytics/admin/apps?${params.toString()}`, { auth: true });
      setData(res);
    } catch (err) {
      setError(err?.message || (isRTL ? 'تعذر تحميل تحليلات التطبيقات' : 'Failed to load app analytics'));
    } finally {
      setLoading(false);
    }
  }, [days, appFilter, platformFilter, sortBy, page, search, isRTL]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const response = await api.request(
        `/api/analytics/admin/apps/export.csv?app=${encodeURIComponent(appFilter)}`,
        { auth: true, json: false, method: 'GET' }
      );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `apps-biglist-${appFilter}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(isRTL ? 'تم تصدير قائمة التطبيقات (CSV) بنجاح' : 'Exported App Big List CSV');
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'فشل تصدير القائمة' : 'CSV export failed'));
    } finally {
      setExporting(false);
    }
  };

  const totals = data?.totals || {};
  const learner = data?.apps?.learner || {
    downloadsWindow: 0, downloadsAllTime: 0, totalInstalls: 0, newInstallsInWindow: 0,
    installConversionRate: 0, dau: 0, wau: 0, mau: 0, totalOpens: 0, totalScreenViews: 0,
    avgOpensPerInstall: 0, loggedInUsers: 0, guestUsers: 0,
  };
  const teacher = data?.apps?.teacher || {
    downloadsWindow: 0, downloadsAllTime: 0, totalInstalls: 0, newInstallsInWindow: 0,
    installConversionRate: 0, dau: 0, wau: 0, mau: 0, totalOpens: 0, totalScreenViews: 0,
    avgOpensPerInstall: 0, loggedInUsers: 0, guestUsers: 0,
  };
  const bigList = data?.bigList || { items: [], total: 0, hasMore: false };
  const versions = data?.versions || [];
  const topScreens = data?.topScreens || [];
  const downloadSources = data?.downloadSources || [];

  return (
    <div className="space-y-4">
      {/* Executive Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          icon={Download}
          color="emerald"
          label={isRTL ? `تحميلات التطبيقين (${days} يوم)` : `Downloads (${days}d)`}
          value={Number(totals.downloadsWindow || 0)}
          sub={isRTL ? `إجمالي تاريخي: ${Number(totals.downloadsAllTime || 0)}` : `All-time: ${Number(totals.downloadsAllTime || 0)}`}
        />
        <StatCard
          icon={Smartphone}
          color="blue"
          label={isRTL ? 'الأجهزة المثبّتة فعليًا' : 'Verified Active Installs'}
          value={Number(totals.totalInstalls || 0)}
          sub={isRTL ? 'معرّف عشوائي آمن لكل جهاز' : 'Privacy-safe install ID'}
        />
        <StatCard
          icon={Users}
          color="teal"
          label={isRTL ? 'النشطون (يوم / أسبوع / شهر)' : 'DAU / WAU / MAU'}
          value={`${Number(totals.dau || 0)} / ${Number(totals.wau || 0)} / ${Number(totals.mau || 0)}`}
          sub={isRTL ? 'مستخدمون حقيقيون داخل التطبيق' : 'Real in-app active users'}
        />
        <StatCard
          icon={Activity}
          color="gold"
          label={isRTL ? 'إجمالي مرات فتح التطبيقات' : 'Total App Opens'}
          value={Number(totals.totalOpens || 0)}
          sub={isRTL ? 'معزولة تمامًا عن زيارات الموقع' : 'Isolated from website ads'}
        />
      </div>

      {/* Separate Cards: Student App vs Teacher App */}
      <div className="grid lg:grid-cols-2 gap-4">
        <AppSummaryCard
          card={learner}
          title={isRTL ? 'تطبيق الطالب وولي الأمر' : 'Student & Parent App'}
          icon={Users}
          accent="emerald"
          isRTL={isRTL}
        />
        <AppSummaryCard
          card={teacher}
          title={isRTL ? 'تطبيق المعلّم' : 'Teacher App'}
          icon={GraduationCap}
          accent="gold"
          isRTL={isRTL}
        />
      </div>

      {/* Versions, Top Screens, Download Sources */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="wn-dashboard-surface space-y-2">
          <h4 className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
            <Layers size={14} aria-hidden="true" />
            <span>{isRTL ? 'توزيع الإصدارات النشطة' : 'Active App Versions'}</span>
          </h4>
          {versions.length === 0 ? (
            <p className="text-xs text-[var(--wn-text-tertiary)]">{isRTL ? 'سيظهر التوزيع بعد أول فتح للتطبيقات.' : 'Appears once apps report opens.'}</p>
          ) : (
            <div className="space-y-1.5">
              {versions.slice(0, 8).map((v) => (
                <div key={`${v.app}-${v.version}`} className="flex items-center justify-between text-xs border-b border-[var(--wn-border)] pb-1">
                  <span className="font-semibold">
                    {v.app === 'teacher' ? (isRTL ? 'المعلم' : 'Teacher') : (isRTL ? 'الطالب' : 'Student')} · <span className="font-mono">v{v.version}</span>
                  </span>
                  <span className="tabular-nums font-bold">{v.installs}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="wn-dashboard-surface space-y-2">
          <h4 className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
            <Smartphone size={14} aria-hidden="true" />
            <span>{isRTL ? 'أكثر الشاشات استخدامًا داخل التطبيق' : 'Top In-App Screens'}</span>
          </h4>
          {topScreens.length === 0 ? (
            <p className="text-xs text-[var(--wn-text-tertiary)]">{isRTL ? 'سيظهر بعد تصفح الشاشات داخل التطبيق.' : 'Appears once screens are visited.'}</p>
          ) : (
            <div className="space-y-1.5">
              {topScreens.slice(0, 8).map((s) => (
                <div key={`${s.app}-${s.screen}`} className="flex items-center justify-between gap-2 text-xs border-b border-[var(--wn-border)] pb-1">
                  <span className="font-mono truncate" title={s.screen}>
                    [{s.app === 'teacher' ? 'T' : 'S'}] {s.screen}
                  </span>
                  <span className="tabular-nums font-bold shrink-0">{s.views}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="wn-dashboard-surface space-y-2">
          <h4 className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
            <Download size={14} aria-hidden="true" />
            <span>{isRTL ? 'مصادر ودول التحميل' : 'Download Sources & Countries'}</span>
          </h4>
          {downloadSources.length === 0 ? (
            <p className="text-xs text-[var(--wn-text-tertiary)]">{isRTL ? 'لا توجد نقرات تحميل مسجلة في هذه المدة بعد.' : 'No download clicks logged yet.'}</p>
          ) : (
            <div className="space-y-1.5">
              {downloadSources.slice(0, 8).map((d, i) => (
                <div key={`${d.app}-${d.source}-${d.country}-${i}`} className="flex items-center justify-between gap-2 text-xs border-b border-[var(--wn-border)] pb-1">
                  <span className="truncate">
                    {d.app === 'teacher' ? (isRTL ? 'المعلم' : 'Teacher') : (isRTL ? 'الطالب' : 'Student')} · {d.source} ({d.country})
                  </span>
                  <span className="tabular-nums font-bold shrink-0">{d.clicks}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Big List Controls */}
      <div className="wn-dashboard-surface flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'المدة' : 'Window'}
          <select value={days} onChange={(e) => { setPage(1); setDays(Number(e.target.value)); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            {[7, 30, 90, 180].map((v) => <option key={v} value={v}>{isRTL ? `${v} يوم` : `${v}d`}</option>)}
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'التطبيق' : 'App'}
          <select value={appFilter} onChange={(e) => { setPage(1); setAppFilter(e.target.value); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            <option value="all">{isRTL ? 'كلا التطبيقين' : 'Both apps'}</option>
            <option value="learner">{isRTL ? 'تطبيق الطالب' : 'Student app'}</option>
            <option value="teacher">{isRTL ? 'تطبيق المعلم' : 'Teacher app'}</option>
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'النظام' : 'Platform'}
          <select value={platformFilter} onChange={(e) => { setPage(1); setPlatformFilter(e.target.value); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            <option value="all">{isRTL ? 'الكل' : 'All'}</option>
            <option value="android">Android</option>
            <option value="ios">iOS</option>
            <option value="pwa">PWA</option>
          </select>
        </label>

        <label className="text-xs font-semibold text-[var(--wn-text-secondary)]">
          {isRTL ? 'ترتيب حسب' : 'Sort'}
          <select value={sortBy} onChange={(e) => { setPage(1); setSortBy(e.target.value); }} className="ms-1 min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs">
            <option value="lastOpenedAt">{isRTL ? 'آخر فتح' : 'Last opened'}</option>
            <option value="openCount">{isRTL ? 'الأكثر استخدامًا' : 'Most opens'}</option>
            <option value="firstOpenedAt">{isRTL ? 'الأحدث تثبيتًا' : 'Newest install'}</option>
          </select>
        </label>

        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchInput.trim()); }}
        >
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isRTL ? 'اسم / دولة / إصدار / شاشة' : 'Name / country / version'}
            className="min-h-[38px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2 text-xs w-44"
          />
          <button type="submit" className="min-h-[38px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1">
            <Search size={13} aria-hidden="true" />
            {isRTL ? 'بحث' : 'Search'}
          </button>
        </form>

        <div className="flex items-center gap-1.5 ms-auto">
          <button
            type="button"
            onClick={exportCsv}
            disabled={exporting}
            className="min-h-[38px] px-3 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-bold inline-flex items-center gap-1.5"
          >
            {exporting ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}
            {isRTL ? 'تصدير CSV' : 'Export CSV'}
          </button>
          <button type="button" onClick={load} className="min-h-[38px] px-2.5 rounded-lg border border-[var(--wn-border)] text-xs font-bold inline-flex items-center">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-3 text-xs font-bold">
          {error}
        </div>
      ) : null}

      {/* The Big List Table */}
      <div className="wn-dashboard-surface overflow-x-auto space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--wn-heading)]">
            {isRTL ? `القائمة الشاملة لمستخدمي وأجهزة التطبيقات (Big List — ${bigList.total})` : `App Installations & Usage Big List (${bigList.total})`}
          </h3>
        </div>

        {loading && !data ? (
          <div className="p-6 text-center text-xs text-[var(--wn-text-secondary)]">
            <Loader2 size={18} className="animate-spin inline me-2" aria-hidden="true" />
            {isRTL ? 'جارٍ تحميل القائمة الشاملة…' : 'Loading Big List…'}
          </div>
        ) : bigList.items.length === 0 ? (
          <EmptyState
            icon={Smartphone}
            title={isRTL ? 'لا توجد أجهزة تطبيقات مسجلة حتى الآن — ستظهر تلقائيًا فور فتح التطبيقات بعد التحديث' : 'No app installations logged yet — they appear automatically as soon as users open the updated apps'}
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--wn-border)] text-xs">
                <th className="p-2 text-start">{isRTL ? 'التطبيق' : 'App'}</th>
                <th className="p-2 text-start">{isRTL ? 'المستخدم / الجهاز' : 'User / Device'}</th>
                <th className="p-2 text-start">{isRTL ? 'الدولة' : 'Country'}</th>
                <th className="p-2 text-start">{isRTL ? 'النظام والإصدار' : 'Platform & Ver'}</th>
                <th className="p-2 text-start">{isRTL ? 'مرات الفتح' : 'Opens'}</th>
                <th className="p-2 text-start">{isRTL ? 'الشاشات' : 'Screens'}</th>
                <th className="p-2 text-start">{isRTL ? 'أيام نشطة' : 'Active Days'}</th>
                <th className="p-2 text-start">{isRTL ? 'آخر شاشة' : 'Last Screen'}</th>
                <th className="p-2 text-start">{isRTL ? 'أول تثبيت' : 'Installed'}</th>
                <th className="p-2 text-start">{isRTL ? 'آخر فتح' : 'Last Opened'}</th>
              </tr>
            </thead>
            <tbody>
              {bigList.items.map((row) => (
                <tr key={row.installId} className="border-b border-[var(--wn-border)] hover:bg-[var(--wn-surface-soft)]">
                  <td className="p-2 whitespace-nowrap">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      row.app === 'teacher'
                        ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-gold)]/40'
                        : 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] border-[var(--wn-border-mint)]'
                    }`}>
                      {row.app === 'teacher' ? (isRTL ? 'المعلّم' : 'Teacher') : (isRTL ? 'الطالب' : 'Student')}
                    </span>
                  </td>
                  <td className="p-2">
                    <div className="font-bold text-xs text-[var(--wn-heading)]">
                      {row.displayName || (row.isLoggedIn ? (isRTL ? 'حساب مسجل' : 'Signed-in user') : (isRTL ? 'ضيف بدون تسجيل' : 'Guest device'))}
                      {row.userRole ? (
                        <span className="ms-1.5 rounded border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--wn-text-secondary)]">
                          {row.userRole}
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--wn-text-tertiary)] truncate max-w-[160px]" title={row.installId}>
                      {row.installId}
                    </div>
                  </td>
                  <td className="p-2 text-xs font-mono">{row.country}</td>
                  <td className="p-2 text-xs whitespace-nowrap">
                    <span className="font-semibold uppercase">{row.platform}</span>
                    <span className="text-[var(--wn-text-tertiary)] ms-1 font-mono">v{row.appVersion}</span>
                    {row.osVersion ? <div className="text-[10px] text-[var(--wn-text-tertiary)]">{row.osVersion}</div> : null}
                  </td>
                  <td className="p-2 tabular-nums font-extrabold text-[var(--wn-emerald-dark)]">{row.openCount}</td>
                  <td className="p-2 tabular-nums text-xs">{row.screenViewCount}</td>
                  <td className="p-2 tabular-nums text-xs">{row.activeDaysCount}</td>
                  <td className="p-2 font-mono text-[11px] max-w-[150px] truncate" title={row.lastScreen}>{row.lastScreen}</td>
                  <td className="p-2 text-xs whitespace-nowrap">{formatWhen(row.firstOpenedAt, intlLocale)}</td>
                  <td className="p-2 text-xs whitespace-nowrap">{formatWhen(row.lastOpenedAt, intlLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 text-xs text-[var(--wn-text-secondary)]">
          <span>{isRTL ? `إجمالي الأجهزة: ${bigList.total}` : `Total installs: ${bigList.total}`}</span>
          <div className="flex items-center gap-1">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="min-h-[34px] px-2 rounded-lg border border-[var(--wn-border)] disabled:opacity-40">
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            <span className="px-2 tabular-nums">{page}</span>
            <button type="button" disabled={!bigList.hasMore} onClick={() => setPage((p) => p + 1)} className="min-h-[34px] px-2 rounded-lg border border-[var(--wn-border)] disabled:opacity-40">
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
