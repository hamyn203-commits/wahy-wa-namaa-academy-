import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Copy,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Share2,
  Users,
  Video,
} from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import EmptyState from '../../components/shared/EmptyState';

export default function InstantTrainingRoomsPanel() {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const intlLocale = resolveIntlLocale(locale);

  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [expiresHours, setExpiresHours] = useState(6);
  const [maxParticipants, setMaxParticipants] = useState(25);
  const [notifyPendingTeachers, setNotifyPendingTeachers] = useState(true);
  const [latestInvite, setLatestInvite] = useState(null);
  const [roomInvitesById, setRoomInvitesById] = useState({});
  const [busyRoomId, setBusyRoomId] = useState('');

  const loadRooms = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/live/training/rooms', { auth: true });
      setRooms(Array.isArray(res?.rooms) ? res.rooms : []);
    } catch {
      setRooms([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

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

  const shareWhatsApp = (roomTitle, invitePath) => {
    const url = buildShareUrl(invitePath);
    const msg = isRTL
      ? `السلام عليكم ورحمة الله،\nندعوكم للانضمام الآن إلى «${roomTitle}» في أكاديمية وَحْيٌ وَنَمَاء للتدريب العملي على الغرفة التعليمية:\n${url}`
      : `Join "${roomTitle}" on Wahy Wa Namaa Academy now:\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const res = await api.post(
        '/api/live/training/rooms',
        {
          title: title.trim() || undefined,
          expiresHours: Number(expiresHours),
          maxParticipants: Number(maxParticipants),
          notifyPendingTeachers,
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
        };
        setLatestInvite(inviteRecord);
        setRoomInvitesById((prev) => ({ ...prev, [res.roomId]: inviteRecord }));
        setTitle('');
        toast.success(
          res.notifiedCount > 0
            ? (isRTL
                ? `تم إنشاء الغرفة الفورية وإرسال إشعار لـ ${res.notifiedCount} معلم قيد الاعتماد`
                : `Training room created and ${res.notifiedCount} pending teacher(s) notified`)
            : (isRTL ? 'تم إنشاء غرفة التدريب الفورية بنجاح' : 'Instant training room created')
        );
        await loadRooms();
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
        };
        setLatestInvite(inviteRecord);
        setRoomInvitesById((prev) => ({ ...prev, [room.roomId]: inviteRecord }));
        toast.success(isRTL ? 'تم توليد رابط دعوة جديد وإبطال الرابط السابق' : 'New invite link generated; previous link revoked');
        await loadRooms();
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر تجديد الرابط' : 'Failed to rotate invite'));
    } finally {
      setBusyRoomId('');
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
      await loadRooms();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إنهاء الغرفة' : 'Failed to end room'));
    } finally {
      setBusyRoomId('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Create Instant Training Room Form */}
      <form onSubmit={handleCreate} className="wn-dashboard-surface space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-emerald)]">
              <GraduationCap size={15} aria-hidden="true" />
              {isRTL ? 'استقبال وتأهيل المعلمين الجدد' : 'Teacher Onboarding Workshop'}
            </span>
            <h3 className="text-base font-extrabold text-[var(--wn-heading)] mt-0.5">
              {isRTL ? 'إنشاء غرفة تدريب فورية للمعلمين (بدون موعد مسبق)' : 'Create Instant Teacher Training Room'}
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1 leading-relaxed">
              {isRTL
                ? 'ينشئ غرفة تعليمية حية متكاملة (المصحف، الستار، السبورة، التجويد) مع رابط فوري للمعلمين المعتمدين وقيد الاعتماد — بصفر أثر على المحفظة أو الاشتراكات أو سجلات الطلاب.'
                : 'Creates an instant LiveKit classroom with Mushaf, Hifz Veil & Whiteboard for approved and pending teachers — zero impact on finance or student records.'}
            </p>
          </div>
          <button
            type="button"
            onClick={loadRooms}
            disabled={loading}
            className="wn-btn wn-btn--secondary min-h-[40px] text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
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
              placeholder={isRTL ? 'مثال: استقبال وتدريب الدفعة الجديدة من المعلمين' : 'e.g. New Teachers Onboarding Session'}
              className="input-field w-full min-h-[42px] text-sm"
            />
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
              {isRTL ? 'الحد الأقصى للمعلمين' : 'Max Trainees'}
            </label>
            <select
              id="training-room-max"
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-sm"
            >
              <option value={10}>{isRTL ? '10 معلمين' : '10 teachers'}</option>
              <option value={25}>{isRTL ? '25 معلماً' : '25 teachers'}</option>
              <option value={50}>{isRTL ? '50 معلماً' : '50 teachers'}</option>
            </select>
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
              ? 'إرسال إشعار فوري بالرابط لجميع المعلمين الذين ما زالوا قيد المراجعة والاعتماد الآن'
              : 'Send instant in-app invite notification to all pending/under-review teachers'}
          </span>
        </label>

        <button
          type="submit"
          disabled={creating}
          className="wn-btn wn-btn--primary min-h-[44px] text-sm inline-flex items-center gap-2 disabled:opacity-50"
        >
          {creating ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Video size={16} aria-hidden="true" />}
          <span>{creating ? (isRTL ? 'جاري فتح الغرفة…' : 'Creating room…') : (isRTL ? 'إنشاء غرفة التدريب وتوليد الرابط الآن' : 'Create Instant Training Room')}</span>
        </button>
      </form>

      {/* Latest Generated Invite Link Highlight */}
      {latestInvite && (
        <section className="rounded-2xl border-2 border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-extrabold text-[var(--wn-emerald)]">
                {isRTL ? 'رابط الدعوة جاهز للمشاركة الآن ✓' : 'Invite Link Ready to Share ✓'}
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

      {/* Active & Recent Training Rooms List */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
            <Users size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? `سجل غرف التدريب (${rooms.length})` : `Training Rooms (${rooms.length})`}</span>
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
            description={isRTL ? 'أنشئ أول غرفة تدريب فورية بالأعلى وشارك رابطها مع المعلمين الجدد.' : 'Create your first instant training room above.'}
          />
        ) : (
          <div className="space-y-3">
            {rooms.map((room) => {
              const isBusy = busyRoomId === room.roomId;
              return (
                <article
                  key={room._id || room.roomId}
                  className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 flex flex-wrap items-center justify-between gap-3"
                >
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
                      {room.practiceHostName ? (
                        <span className="rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]">
                          {isRTL ? `المتدرب النشط: ${room.practiceHostName}` : `Practice Host: ${room.practiceHostName}`}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[var(--wn-text-secondary)]">
                      {isRTL
                        ? `المعلمون المنضمون: ${room.participantsCount} / ${room.maxParticipants} • أُنشئت ${new Date(room.createdAt).toLocaleString(intlLocale)}`
                        : `Joined: ${room.participantsCount}/${room.maxParticipants} • Created ${new Date(room.createdAt).toLocaleString(intlLocale)}`}
                    </p>
                  </div>

                  {room.isLive && (() => {
                    const cachedInvite = roomInvitesById[room.roomId] || (latestInvite?.roomId === room.roomId ? latestInvite : null);
                    const enterPath = cachedInvite?.invitePath
                      ? localizedPath(cachedInvite.invitePath, locale)
                      : localizedPath(`/live/${room.roomId}`, locale);
                    return (
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={enterPath}
                        state={{ trainingInviteToken: cachedInvite?.inviteToken || '' }}
                        className="wn-btn wn-btn--primary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5"
                      >
                        <Video size={14} aria-hidden="true" />
                        <span>{isRTL ? 'دخول الغرفة' : 'Enter'}</span>
                      </Link>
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
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-danger)]/40 bg-[var(--wn-danger-soft)] px-3 text-xs font-bold text-[var(--wn-text-danger)] disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                        <span>{isRTL ? 'إنهاء للجميع' : 'End'}</span>
                      </button>
                    </div>
                    );
                  })()}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
