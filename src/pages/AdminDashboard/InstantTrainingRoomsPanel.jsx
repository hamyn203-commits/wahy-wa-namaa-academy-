import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  Mail,
  MessageCircle,
  Power,
  RefreshCw,
  Search,
  Share2,
  Smartphone,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import { useToast } from '../../context/ToastProvider';
import EmptyState from '../../components/shared/EmptyState';

function normalizePhoneForWa(phone) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) return `2${digits}`;
  return digits;
}

export default function InstantTrainingRoomsPanel() {
  const { locale, intlLocale, isRTL } = useI18n();
  const toast = useToast();

  const [rooms, setRooms] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [expiresHours, setExpiresHours] = useState(6);
  const [maxParticipants, setMaxParticipants] = useState(25);
  const [startsInMinutes, setStartsInMinutes] = useState(0);
  const [notifyPendingTeachers, setNotifyPendingTeachers] = useState(false);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState(() => new Set());
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateFilter, setCandidateFilter] = useState('all'); // all | untrained | pending | approved
  const [latestInvite, setLatestInvite] = useState(null);
  const [roomInvitesById, setRoomInvitesById] = useState({});
  const [busyRoomId, setBusyRoomId] = useState('');
  const [summonRoomId, setSummonRoomId] = useState('');
  const [summonSelection, setSummonSelection] = useState(() => new Set());
  const [summoning, setSummoning] = useState(false);
  const [evaluatingKey, setEvaluatingKey] = useState('');
  const [renderNowMs, setRenderNowMs] = useState(() => Date.now());

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [roomsRes, candRes] = await Promise.all([
        api.get('/api/live/training/rooms', { auth: true }).catch(() => ({ rooms: [] })),
        api.get('/api/live/training/candidates', { auth: true }).catch(() => ({ candidates: [] })),
      ]);
      setRooms(Array.isArray(roomsRes?.rooms) ? roomsRes.rooms : []);
      setCandidates(Array.isArray(candRes?.candidates) ? candRes.candidates : []);
      setRenderNowMs(Date.now());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    return candidates.filter((c) => {
      if (candidateFilter === 'untrained' && c.onboardingTraining?.status === 'ready') return false;
      if (candidateFilter === 'untrained' && (c.onboardingTraining?.attendedCount || 0) > 0) return false;
      if (candidateFilter === 'pending' && !['pending', 'under-review'].includes(c.status)) return false;
      if (candidateFilter === 'approved' && c.status !== 'approved') return false;
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.email || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q)
      );
    });
  }, [candidates, candidateSearch, candidateFilter]);

  const toggleSelectCandidate = (userId) => {
    setSelectedTeacherIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const applyPresetSelection = (preset) => {
    if (preset === 'clear') {
      setSelectedTeacherIds(new Set());
      return;
    }
    const matching = candidates.filter((c) => {
      if (preset === 'untrained') {
        return !c.isInLiveSessionNow && c.onboardingTraining?.status !== 'ready' && (c.onboardingTraining?.attendedCount || 0) === 0;
      }
      if (preset === 'pending') {
        return ['pending', 'under-review'].includes(c.status);
      }
      if (preset === 'push_ready') {
        return c.hasPushToken && !c.isInLiveSessionNow;
      }
      return false;
    });
    setSelectedTeacherIds(new Set(matching.map((c) => c.userId)));
  };

  const buildShareUrl = (invitePath) => {
    const cleanPath = localizedPath(invitePath, locale);
    return typeof window !== 'undefined' ? `${window.location.origin}${cleanPath}` : cleanPath;
  };

  const copyLink = async (invitePath) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(invitePath));
      toast.success(isRTL ? 'تم نسخ رابط غرفة التدريب بنجاح' : 'Training room link copied');
    } catch {
      toast.error(isRTL ? 'تعذر نسخ الرابط' : 'Copy failed');
    }
  };

  const shareWhatsApp = (roomTitle, invitePath, phone = '') => {
    const url = buildShareUrl(invitePath);
    const msg = isRTL
      ? `السلام عليكم ورحمة الله،\nندعوكم للانضمام الآن إلى «${roomTitle}» في أكاديمية وَحْيٌ وَنَمَاء للتدريب العملي على الغرفة التعليمية:\n${url}`
      : `Join "${roomTitle}" on Wahy Wa Namaa Academy now:\n${url}`;
    const waPhone = normalizePhoneForWa(phone);
    const base = waPhone ? `https://wa.me/${waPhone}?text=` : 'https://wa.me/?text=';
    window.open(`${base}${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const explicitIds = Array.from(selectedTeacherIds);
      const res = await api.post(
        '/api/live/training/rooms',
        {
          title: title.trim() || undefined,
          expiresHours: Number(expiresHours),
          maxParticipants: Number(maxParticipants),
          startsInMinutes: Number(startsInMinutes),
          notifyPendingTeachers,
          notifyTeacherIds: explicitIds,
        },
        { auth: true }
      );
      if (res?.ok) {
        const inviteRecord = {
          roomId: res.roomId,
          title: res.room?.title || title.trim() || (isRTL ? 'غرفة تدريب المعلمين' : 'Teacher Training Room'),
          invitePath: res.invitePath,
          inviteToken: res.inviteToken || '',
          expiresAt: res.expiresAt,
          notifiedCount: Number(res.notifiedCount || 0),
          pushSentCount: Number(res.pushSentCount || 0),
        };
        setLatestInvite(inviteRecord);
        setRoomInvitesById((prev) => ({ ...prev, [res.roomId]: inviteRecord }));
        setTitle('');
        setSelectedTeacherIds(new Set());
        toast.success(
          res.notifiedCount > 0
            ? (isRTL
                ? `تم فتح الغرفة وإرسال إشعار لـ ${res.notifiedCount} معلم (منهم ${res.pushSentCount || 0} عبر إشعار التطبيق الفوري 📱)`
                : `Room created! Notified ${res.notifiedCount} teacher(s) (${res.pushSentCount || 0} instant app push)`)
            : (isRTL ? 'تم إنشاء غرفة التدريب الفورية بنجاح' : 'Instant training room created')
        );
        await loadAll();
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إنشاء غرفة التدريب' : 'Failed to create training room'));
    } finally {
      setCreating(false);
    }
  };

  const handleRotateInvite = async (room) => {
    if (busyRoomId) return;
    const confirmed = window.confirm(
      isRTL
        ? 'توليد رابط جديد سيُبطل الرابط السابق المرسل عبر واتساب للغرفة. هل تريد المتابعة؟'
        : 'Generating a new link will revoke the previous invite link for this room. Continue?'
    );
    if (!confirmed) return;
    setBusyRoomId(room.roomId);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(room.roomId)}/training/rotate-invite`,
        { expiresHours: 6 },
        { auth: true }
      );
      if (res?.ok) {
        const inviteRecord = {
          roomId: room.roomId,
          title: room.title,
          invitePath: res.invitePath,
          inviteToken: res.inviteToken || '',
          expiresAt: res.expiresAt,
          notifiedCount: 0,
          pushSentCount: 0,
        };
        setLatestInvite(inviteRecord);
        setRoomInvitesById((prev) => ({ ...prev, [room.roomId]: inviteRecord }));
        toast.success(isRTL ? 'تم توليد رابط دعوة جديد وإبطال الرابط السابق' : 'New invite link generated; previous link revoked');
        await loadAll();
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر تجديد الرابط' : 'Failed to rotate invite'));
    } finally {
      setBusyRoomId('');
    }
  };

  const handleSummonTeachers = async (roomId, teacherIds, remindExisting = false) => {
    if (!roomId || !teacherIds.length || summoning) return;
    setSummoning(true);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/invite-teachers`,
        { teacherIds, remindExisting },
        { auth: true }
      );
      if (res?.ok) {
        if (res.notifiedCount > 0) {
          toast.success(
            isRTL
              ? `تم إرسال الاستدعاء لـ ${res.notifiedCount} معلم (${res.pushSentCount || 0} عبر إشعار التطبيق 📱)`
              : `Summoned ${res.notifiedCount} teacher(s) (${res.pushSentCount || 0} app push)`
          );
        } else if (res.skippedCooldown > 0) {
          toast.info(
            isRTL
              ? 'تم إرسال تنبيه لهذا المعلم منذ أقل من دقيقة — انتظر لحظة قبل التذكير مجدداً'
              : 'Reminder already sent within the last minute'
          );
        }
        setSummonSelection(new Set());
        setSummonRoomId('');
        await loadAll();
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إرسال الاستدعاء' : 'Failed to summon teacher'));
    } finally {
      setSummoning(false);
    }
  };

  const handleEvaluateReadiness = async (roomId, userId, status) => {
    const key = `${roomId}:${userId}:${status}`;
    if (evaluatingKey) return;
    setEvaluatingKey(key);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/readiness`,
        { userId, status },
        { auth: true }
      );
      if (res?.ok) {
        toast.success(
          status === 'ready'
            ? (isRTL ? 'تم اعتماد جاهزية المعلم للتدريس وتسجيل الشارة في ملفه ✅' : 'Teacher marked Ready to Teach ✅')
            : (isRTL ? 'تم تسجيل حاجة المعلم لجلسة تدريبية إضافية 🟡' : 'Marked as Needs Follow-up 🟡')
        );
        await loadAll();
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر حفظ تقييم الجاهزية' : 'Could not save readiness status'));
    } finally {
      setEvaluatingKey('');
    }
  };

  const handleEndRoom = async (room) => {
    if (busyRoomId) return;
    const confirmed = window.confirm(
      isRTL
        ? `هل تريد إنهاء غرفة التدريب «${room.title}» وإغلاق الاتصال لجميع الحاضرين؟`
        : `End training room "${room.title}" for all participants?`
    );
    if (!confirmed) return;
    setBusyRoomId(room.roomId);
    try {
      await api.post(`/api/live/sessions/${encodeURIComponent(room.roomId)}/end`, {}, { auth: true });
      toast.success(isRTL ? 'تم إنهاء غرفة التدريب وإغلاق LiveKit للجميع' : 'Training room ended for all');
      if (latestInvite?.roomId === room.roomId) setLatestInvite(null);
      await loadAll();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إنهاء الغرفة' : 'Failed to end room'));
    } finally {
      setBusyRoomId('');
    }
  };

  const selectedBusyCount = useMemo(
    () => candidates.filter((c) => selectedTeacherIds.has(c.userId) && c.isInLiveSessionNow).length,
    [candidates, selectedTeacherIds]
  );

  return (
    <div className="space-y-6">
      {/* Create Instant Training Room + Smart Teacher Picker */}
      <form onSubmit={handleCreate} className="wn-dashboard-surface space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-emerald)]">
              <GraduationCap size={15} aria-hidden="true" />
              {isRTL ? 'استدعاء وتأهيل المعلمين الجدد والمعتمدين' : 'Teacher Onboarding & Summon Studio'}
            </span>
            <h3 className="text-base font-extrabold text-[var(--wn-heading)] mt-0.5">
              {isRTL ? 'إنشاء غرفة تدريب فورية واستدعاء المعلمين على التطبيق الآن' : 'Create Training Room & Summon Teachers on App'}
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1 leading-relaxed">
              {isRTL
                ? 'اختر المعلمين المطلوب حضورهم لإرسال إشعار فوري على تطبيق المعلم وبطاقة «تدريب مباشر الآن» للدخول بضغطة واحدة — مع رادار التعارض مع الحصص الحية وشارة الجاهزية في ملف الاعتماد.'
                : 'Select teachers to send instant Push notifications and a 1-tap Live Training banner in the Teacher App, with active-lesson conflict warnings and readiness tracking.'}
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="wn-btn wn-btn--secondary min-h-[40px] text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="sm:col-span-2">
            <label htmlFor="training-room-title" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'عنوان جلسة التدريب (اختياري)' : 'Workshop Title (optional)'}
            </label>
            <input
              id="training-room-title"
              type="text"
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isRTL ? 'مثال: تدريب عملي على المصحف المتزامن والسبورة' : 'e.g. Live Classroom Practical Onboarding'}
              className="input-field w-full min-h-[42px] text-sm"
            />
          </div>
          <div>
            <label htmlFor="training-room-start" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'وقت البدء' : 'Start Timing'}
            </label>
            <select
              id="training-room-start"
              value={startsInMinutes}
              onChange={(e) => setStartsInMinutes(Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-xs sm:text-sm"
            >
              <option value={0}>{isRTL ? 'الآن فوراً 🔴' : 'Right Now 🔴'}</option>
              <option value={15}>{isRTL ? 'بعد 15 دقيقة (مع تأكيد حضور)' : 'In 15 min (with RSVP)'}</option>
              <option value={30}>{isRTL ? 'بعد 30 دقيقة (مع تأكيد حضور)' : 'In 30 min (with RSVP)'}</option>
            </select>
          </div>
          <div>
            <label htmlFor="training-room-expiry" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'صلاحية الرابط' : 'Link Validity'}
            </label>
            <select
              id="training-room-expiry"
              value={expiresHours}
              onChange={(e) => setExpiresHours(Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-xs sm:text-sm"
            >
              <option value={2}>{isRTL ? 'ساعتان' : '2 hours'}</option>
              <option value={6}>{isRTL ? '6 ساعات (موصى به)' : '6 hours (Recommended)'}</option>
              <option value={12}>{isRTL ? '12 ساعة' : '12 hours'}</option>
              <option value={24}>{isRTL ? '24 ساعة' : '24 hours'}</option>
            </select>
          </div>
          <div>
            <label htmlFor="training-room-max" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'الحد الأقصى' : 'Max Trainees'}
            </label>
            <select
              id="training-room-max"
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-xs sm:text-sm"
            >
              <option value={10}>{isRTL ? '10 معلمين' : '10 teachers'}</option>
              <option value={25}>{isRTL ? '25 معلماً' : '25 teachers'}</option>
              <option value={50}>{isRTL ? '50 معلماً' : '50 teachers'}</option>
            </select>
          </div>
        </div>

        {/* Smart Multi-Select Teacher Picker */}
        <div className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span className="text-xs font-extrabold text-[var(--wn-heading)]">
                {isRTL
                  ? `اختر المعلمين لاستدعائهم الآن (${selectedTeacherIds.size} محدد)`
                  : `Select Teachers to Summon Now (${selectedTeacherIds.size} selected)`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPresetSelection('untrained')}
                className="rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer hover:opacity-90"
              >
                {isRTL ? 'تحديد من لم يتدربوا بعد' : 'Select Untrained'}
              </button>
              <button
                type="button"
                onClick={() => applyPresetSelection('pending')}
                className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-heading)] cursor-pointer hover:border-[var(--wn-emerald)]"
              >
                {isRTL ? 'تحديد قيد الاعتماد' : 'Select Pending'}
              </button>
              <button
                type="button"
                onClick={() => applyPresetSelection('push_ready')}
                className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-heading)] cursor-pointer hover:border-[var(--wn-emerald)]"
              >
                {isRTL ? 'تحديد المتصلين بالتطبيق 📱' : 'Select App Push Ready 📱'}
              </button>
              {selectedTeacherIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => applyPresetSelection('clear')}
                  className="rounded-lg border border-[var(--wn-border)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-text-secondary)] cursor-pointer"
                >
                  {isRTL ? 'إلغاء التحديد' : 'Clear'}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search size={14} className="pointer-events-none absolute top-1/2 -translate-y-1/2 start-3 text-[var(--wn-text-tertiary)]" aria-hidden="true" />
              <input
                type="text"
                value={candidateSearch}
                onChange={(e) => setCandidateSearch(e.target.value)}
                placeholder={isRTL ? 'ابحث باسم المعلم أو البريد أو الهاتف…' : 'Search teacher by name, email or phone…'}
                style={{ paddingInlineStart: '2.25rem' }}
                className="input-field w-full min-h-[38px] text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {[
                ['all', isRTL ? 'الكل' : 'All'],
                ['untrained', isRTL ? 'لم يتدربوا' : 'Untrained'],
                ['pending', isRTL ? 'قيد الاعتماد' : 'Pending'],
                ['approved', isRTL ? 'المعتمدون' : 'Approved'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCandidateFilter(key)}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold border cursor-pointer transition ${
                    candidateFilter === key
                      ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                      : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {selectedBusyCount > 0 && (
            <div className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] px-3 py-2 text-xs font-bold text-[var(--wn-status-warn-text)] flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              <span>
                {isRTL
                  ? `تنبيه: ${selectedBusyCount} من المعلمين المحددين لديه حصة جارية مع طالب الآن — يمكنك إلغاء تحديده لتفادي مقاطعة درسه.`
                  : `Warning: ${selectedBusyCount} selected teacher(s) currently have an active lesson with a student.`}
              </span>
            </div>
          )}

          <div className="max-h-56 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pe-1">
            {filteredCandidates.length === 0 ? (
              <p className="col-span-full py-4 text-center text-xs text-[var(--wn-text-secondary)]">
                {isRTL ? 'لا يوجد معلمون مطابقون لهذا الفلتر حالياً.' : 'No matching teachers for this filter.'}
              </p>
            ) : (
              filteredCandidates.map((c) => {
                const checked = selectedTeacherIds.has(c.userId);
                const trainSt = c.onboardingTraining?.status || 'not_started';
                return (
                  <label
                    key={c.userId}
                    className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition ${
                      checked
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]/70'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface)] hover:border-[var(--wn-border-mint)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelectCandidate(c.userId)}
                      className="mt-0.5 h-4 w-4 accent-[var(--wn-emerald)] shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[var(--wn-heading)] truncate">{c.name}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            c.status === 'approved'
                              ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                              : 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                          }`}
                        >
                          {c.status === 'approved'
                            ? (isRTL ? 'معتمد' : 'Approved')
                            : c.status === 'under-review'
                              ? (isRTL ? 'قيد المراجعة' : 'Under Review')
                              : (isRTL ? 'قيد الاعتماد' : 'Pending')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                        {c.hasPushToken ? (
                          <span className="inline-flex items-center gap-1 text-[var(--wn-emerald)]">
                            <Smartphone size={11} aria-hidden="true" />
                            <span>{isRTL ? 'إشعار تطبيق فوري' : 'App Push Ready'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--wn-text-secondary)]">
                            <Mail size={11} aria-hidden="true" />
                            <span>{isRTL ? 'بريد / رابط واتساب' : 'Email / WhatsApp'}</span>
                          </span>
                        )}
                        {c.isInLiveSessionNow && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-status-warn-bg)] border border-[var(--wn-status-warn-border)] px-1.5 py-0.5 text-[var(--wn-status-warn-text)]">
                            <AlertTriangle size={10} aria-hidden="true" />
                            <span>{isRTL ? 'في حصة الآن' : 'In Lesson Now'}</span>
                          </span>
                        )}
                        {trainSt === 'ready' ? (
                          <span className="text-[var(--wn-emerald)]">✅ {isRTL ? 'اجتاز التدريب' : 'Ready'}</span>
                        ) : trainSt === 'needs_followup' ? (
                          <span className="text-[var(--wn-status-warn-text)]">🟡 {isRTL ? 'يحتاج متابعة' : 'Follow-up'}</span>
                        ) : (c.onboardingTraining?.attendedCount || 0) > 0 ? (
                          <span className="text-[var(--wn-text-secondary)]">
                            🎓 {isRTL ? `حضر (${c.onboardingTraining.attendedCount})` : `Attended (${c.onboardingTraining.attendedCount})`}
                          </span>
                        ) : (
                          <span className="text-[var(--wn-text-tertiary)]">{isRTL ? 'لم يتدرب بعد' : 'Untrained'}</span>
                        )}
                      </div>
                    </div>
                  </label>
                );
              })
            )}
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs font-semibold text-[var(--wn-heading)] cursor-pointer">
          <input
            type="checkbox"
            checked={notifyPendingTeachers}
            onChange={(e) => setNotifyPendingTeachers(e.target.checked)}
            className="h-4 w-4 accent-[var(--wn-emerald)]"
          />
          <span>
            {isRTL
              ? 'إضافة جميع المعلمين المعلّقين وقيد المراجعة تلقائياً لقائمة الدعوة والإشعار'
              : 'Also include all pending/under-review teachers automatically'}
          </span>
        </label>

        <button
          type="submit"
          disabled={creating}
          className="wn-btn wn-btn--primary min-h-[44px] text-sm inline-flex items-center gap-2 disabled:opacity-50"
        >
          {creating ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Video size={16} aria-hidden="true" />}
          <span>
            {creating
              ? (isRTL ? 'جاري فتح الغرفة وإرسال الإشعارات…' : 'Creating room & sending invites…')
              : selectedTeacherIds.size > 0
                ? (isRTL
                    ? `إنشاء الغرفة وإرسال إشعار فوري لـ ${selectedTeacherIds.size} معلم`
                    : `Create Room & Summon ${selectedTeacherIds.size} Teacher(s)`)
                : (isRTL ? 'إنشاء غرفة التدريب وتوليد الرابط الآن' : 'Create Instant Training Room')}
          </span>
        </button>
      </form>

      {/* Latest Generated Invite Link Highlight */}
      {latestInvite && (
        <section className="rounded-2xl border-2 border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-extrabold text-[var(--wn-emerald)]">
                {isRTL ? 'الغرفة جاهزة وتم إرسال الإشعارات ✓' : 'Room Ready & Notifications Sent ✓'}
              </span>
              <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">{latestInvite.title}</h4>
            </div>
            <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
              {isRTL ? 'ينتهي:' : 'Expires:'}{' '}
              {latestInvite.expiresAt ? new Date(latestInvite.expiresAt).toLocaleString(intlLocale) : '—'}
            </span>
          </div>

          <div
            dir="ltr"
            className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-3.5 py-2.5 text-xs font-mono text-[var(--wn-heading)] break-all select-all"
          >
            {buildShareUrl(latestInvite.invitePath)}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => copyLink(latestInvite.invitePath)}
              className="wn-btn wn-btn--secondary min-h-[42px] text-xs inline-flex items-center gap-1.5"
            >
              <Copy size={14} aria-hidden="true" />
              <span>{isRTL ? 'نسخ الرابط' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => shareWhatsApp(latestInvite.title, latestInvite.invitePath)}
              className="wn-btn wn-btn--secondary min-h-[42px] text-xs inline-flex items-center gap-1.5"
            >
              <Share2 size={14} aria-hidden="true" />
              <span>{isRTL ? 'مشاركة عبر واتساب' : 'Share on WhatsApp'}</span>
            </button>
            <Link
              to={localizedPath(latestInvite.invitePath, locale)}
              state={{ trainingInviteToken: latestInvite.inviteToken || '' }}
              className="wn-btn wn-btn--primary min-h-[42px] text-xs inline-flex items-center gap-1.5"
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>{isRTL ? 'دخول غرفة التدريب الآن كمدير' : 'Enter Room as Admin'}</span>
            </Link>
          </div>
        </section>
      )}

      {/* Active & Recent Training Rooms List with Live Attendance Radar & Readiness */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
            <Users size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? `سجل غرف التدريب ورادار الحضور (${rooms.length})` : `Training Rooms & Attendance (${rooms.length})`}</span>
          </h4>
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--wn-text-secondary)]">
            <Loader2 size={16} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'جاري تحميل الغرف…' : 'Loading rooms…'}</span>
          </div>
        ) : rooms.length === 0 ? (
          <EmptyState
            icon={GraduationCap}
            title={isRTL ? 'لا توجد غرف تدريب بعد' : 'No training rooms yet'}
            description={isRTL ? 'اختر المعلمين بالأعلى وأنشئ أول غرفة تدريب فورية مع إشعار تطبيق فوري.' : 'Pick teachers above and create your first instant training room.'}
          />
        ) : (
          <div className="space-y-4">
            {rooms.map((room) => {
              const isBusy = busyRoomId === room.roomId;
              const cachedInvite = roomInvitesById[room.roomId] || (latestInvite?.roomId === room.roomId ? latestInvite : null);
              const enterPath = cachedInvite?.invitePath
                ? localizedPath(cachedInvite.invitePath, locale)
                : localizedPath(`/live/${room.roomId}`, locale);
              const invitedList = Array.isArray(room.invitedTeachers) ? room.invitedTeachers : [];
              const pendingJoinList = invitedList.filter((i) => !i.joined);
              const joinedList = Array.isArray(room.participants) ? room.participants : [];
              const isSummonOpen = summonRoomId === room.roomId;

              return (
                <article
                  key={room._id || room.roomId}
                  className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm font-extrabold text-[var(--wn-heading)]">{room.title}</strong>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            room.isLive
                              ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                              : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
                          }`}
                        >
                          {room.isLive ? (isRTL ? 'نشطة الآن' : 'Live') : (isRTL ? 'منتهية' : 'Ended')}
                        </span>
                        {room.scheduledStartAt && new Date(room.scheduledStartAt).getTime() > renderNowMs && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]">
                            <Clock size={11} aria-hidden="true" />
                            <span>
                              {isRTL ? 'تبدأ:' : 'Starts:'} {new Date(room.scheduledStartAt).toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </span>
                        )}
                        {room.practiceHostName ? (
                          <span className="rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]">
                            {isRTL ? `المتدرب النشط: ${room.practiceHostName}` : `Practice Host: ${room.practiceHostName}`}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-[var(--wn-text-secondary)]">
                        {isRTL
                          ? `الحضور: ${room.participantsCount} / ${room.maxParticipants} • المدعوون: ${invitedList.length} • أُنشئت ${new Date(room.createdAt).toLocaleString(intlLocale)}`
                          : `Joined: ${room.participantsCount}/${room.maxParticipants} • Invited: ${invitedList.length} • Created ${new Date(room.createdAt).toLocaleString(intlLocale)}`}
                      </p>
                    </div>

                    {room.isLive && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={enterPath}
                          state={{ trainingInviteToken: cachedInvite?.inviteToken || '' }}
                          className="wn-btn wn-btn--primary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5"
                        >
                          <Video size={14} aria-hidden="true" />
                          <span>{isRTL ? 'دخول الغرفة' : 'Enter'}</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setSummonRoomId(isSummonOpen ? '' : room.roomId);
                            setSummonSelection(new Set());
                          }}
                          className="wn-btn wn-btn--secondary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5"
                        >
                          <UserPlus size={14} aria-hidden="true" />
                          <span>{isRTL ? 'استدعاء معلم' : 'Summon'}</span>
                        </button>
                        {cachedInvite?.invitePath && (
                          <>
                            <button
                              type="button"
                              onClick={() => copyLink(cachedInvite.invitePath)}
                              className="wn-btn wn-btn--secondary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5"
                            >
                              <Copy size={14} aria-hidden="true" />
                              <span>{isRTL ? 'نسخ الرابط' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => shareWhatsApp(room.title, cachedInvite.invitePath)}
                              className="wn-btn wn-btn--secondary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5"
                            >
                              <Share2 size={14} aria-hidden="true" />
                              <span>{isRTL ? 'واتساب' : 'WhatsApp'}</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRotateInvite(room)}
                          title={isRTL ? 'يُبطل الرابط السابق ويصدر رابطاً جديداً' : 'Revokes previous link and generates a new one'}
                          className="wn-btn wn-btn--secondary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <KeyRound size={14} aria-hidden="true" />
                          <span>{isRTL ? 'رابط جديد' : 'New Link'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleEndRoom(room)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-danger)]/40 bg-[var(--wn-danger-soft)] px-3 text-xs font-bold text-[var(--wn-text-danger)] disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                          <span>{isRTL ? 'إنهاء للجميع' : 'End'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Quick Summon Additional Teachers Drawer */}
                  {isSummonOpen && room.isLive && (
                    <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-3 space-y-2.5">
                      <div className="text-xs font-extrabold text-[var(--wn-heading)]">
                        {isRTL ? 'اختر معلمين لإرسال استدعاء فوري لهم الآن:' : 'Pick teachers to summon immediately:'}
                      </div>
                      <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {candidates.map((c) => {
                          const picked = summonSelection.has(c.userId);
                          return (
                            <label
                              key={c.userId}
                              className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                                picked ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]/70' : 'border-[var(--wn-border)]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={picked}
                                onChange={() =>
                                  setSummonSelection((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(c.userId)) next.delete(c.userId);
                                    else next.add(c.userId);
                                    return next;
                                  })
                                }
                                className="h-3.5 w-3.5 accent-[var(--wn-emerald)]"
                              />
                              <span className="font-bold text-[var(--wn-heading)] truncate flex-1">{c.name}</span>
                              {c.hasPushToken && <Smartphone size={11} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />}
                              {c.isInLiveSessionNow && <AlertTriangle size={11} className="text-[var(--wn-status-warn-text)] shrink-0" aria-hidden="true" />}
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setSummonRoomId('')}
                          className="wn-btn wn-btn--secondary min-h-[34px] px-3 text-xs"
                        >
                          {isRTL ? 'إلغاء' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          disabled={summoning || summonSelection.size === 0}
                          onClick={() => handleSummonTeachers(room.roomId, Array.from(summonSelection), true)}
                          className="wn-btn wn-btn--primary min-h-[34px] px-3 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {summoning ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <BellRing size={13} aria-hidden="true" />}
                          <span>{isRTL ? `إرسال الاستدعاء (${summonSelection.size})` : `Send Summon (${summonSelection.size})`}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Attendance & Readiness Radar */}
                  {(joinedList.length > 0 || pendingJoinList.length > 0) && (
                    <div className="pt-2 border-t border-[var(--wn-border)] grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {joinedList.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-extrabold text-[var(--wn-emerald)]">
                            {isRTL ? `حضروا الغرفة وتقييم الجاهزية (${joinedList.length})` : `Joined & Readiness (${joinedList.length})`}
                          </div>
                          {joinedList.map((p) => (
                            <div
                              key={p.userId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <CheckCircle2 size={13} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                                <span className="font-bold text-[var(--wn-heading)] truncate">{p.name}</span>
                                {p.readinessStatus === 'ready' && (
                                  <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--wn-badge-emerald-text)]">
                                    {isRTL ? 'جاهز ✅' : 'Ready ✅'}
                                  </span>
                                )}
                                {p.readinessStatus === 'needs_followup' && (
                                  <span className="rounded-full bg-[var(--wn-status-warn-bg)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--wn-status-warn-text)]">
                                    {isRTL ? 'يحتاج متابعة 🟡' : 'Follow-up 🟡'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={Boolean(evaluatingKey)}
                                  onClick={() => handleEvaluateReadiness(room.roomId, p.userId, 'ready')}
                                  className="rounded-md border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer hover:opacity-90"
                                >
                                  {isRTL ? 'اعتماد جاهز ✅' : 'Mark Ready ✅'}
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(evaluatingKey)}
                                  onClick={() => handleEvaluateReadiness(room.roomId, p.userId, 'needs_followup')}
                                  className="rounded-md border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-status-warn-text)] cursor-pointer hover:opacity-90"
                                >
                                  {isRTL ? 'جلسة إضافية 🟡' : 'Follow-up 🟡'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {pendingJoinList.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-extrabold text-[var(--wn-text-secondary)]">
                            {isRTL ? `تم إشعارهم ولم يدخلوا بعد (${pendingJoinList.length})` : `Notified, Not Joined Yet (${pendingJoinList.length})`}
                          </div>
                          {pendingJoinList.map((inv) => (
                            <div
                              key={inv.userId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-bold text-[var(--wn-heading)] truncate">{inv.name}</span>
                                {inv.rsvpStatus === 'accepted' && (
                                  <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-badge-emerald-text)]">
                                    {isRTL ? 'أكد الحضور ✅' : 'RSVP Yes ✅'}
                                  </span>
                                )}
                                {inv.rsvpStatus === 'declined' && (
                                  <span className="rounded-full bg-[var(--wn-danger-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-text-danger)]">
                                    {isRTL ? 'اعتذر ❌' : 'Declined ❌'}
                                  </span>
                                )}
                                {inv.rsvpStatus !== 'accepted' && inv.rsvpStatus !== 'declined' && (
                                  <span className="rounded-full bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-text-secondary)]">
                                    {isRTL ? 'بانتظار الرد' : 'Pending RSVP'}
                                  </span>
                                )}
                                {inv.hasPushToken && <Smartphone size={11} className="text-[var(--wn-emerald)]" aria-hidden="true" />}
                              </div>
                              {room.isLive && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={summoning}
                                    onClick={() => handleSummonTeachers(room.roomId, [inv.userId], true)}
                                    className="rounded-md border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <BellRing size={10} aria-hidden="true" />
                                    <span>{isRTL ? 'تذكير' : 'Remind'}</span>
                                  </button>
                                  {inv.phone && cachedInvite?.invitePath && (
                                    <button
                                      type="button"
                                      onClick={() => shareWhatsApp(room.title, cachedInvite.invitePath, inv.phone)}
                                      className="rounded-md border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <MessageCircle size={10} aria-hidden="true" />
                                      <span>{isRTL ? 'واتساب' : 'WA'}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
