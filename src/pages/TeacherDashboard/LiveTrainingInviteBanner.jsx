import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clock, GraduationCap, Radio, Video, X } from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import { useToast } from '../../context/ToastProvider';

export default function LiveTrainingInviteBanner() {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const [invites, setInvites] = useState([]);
  const [busyKey, setBusyKey] = useState('');

  const loadInvites = useCallback(async () => {
    try {
      const res = await api.get('/api/live/training/my-invites', { auth: true });
      setInvites(Array.isArray(res?.invites) ? res.invites : []);
    } catch {
      // ignore silent poll failure
    }
  }, []);

  useEffect(() => {
    loadInvites();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadInvites();
    }, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadInvites();
    };
    const onRealtime = () => loadInvites();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('wwn:realtime-notification', onRealtime);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('wwn:realtime-notification', onRealtime);
    };
  }, [loadInvites]);

  const handleRsvp = async (roomId, status) => {
    const key = `${roomId}:${status}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/rsvp`,
        { status },
        { auth: true }
      );
      if (res?.ok) {
        setInvites((prev) =>
          prev.map((inv) => (inv.roomId === roomId ? { ...inv, rsvpStatus: status } : inv))
        );
        toast.success(
          status === 'accepted'
            ? (isRTL ? 'تم تأكيد حضورك للتدريب ✅' : 'Attendance confirmed ✅')
            : (isRTL ? 'تم تسجيل اعتذارك وإبلاغ الإدارة' : 'Decline sent to administration')
        );
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر حفظ ردك الآن' : 'Could not save RSVP'));
    } finally {
      setBusyKey('');
    }
  };

  const activeInvites = invites.filter((inv) => inv.rsvpStatus !== 'declined');
  if (activeInvites.length === 0) return null;

  return (
    <div className="space-y-2.5 mb-4">
      {activeInvites.map((inv) => (
        <section
          key={inv.roomId}
          role="status"
          className="rounded-2xl border-2 border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] p-4 shadow-md flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald)] text-white px-2.5 py-0.5 text-[11px] font-extrabold">
                <Radio size={12} className="animate-pulse" aria-hidden="true" />
                <span>
                  {inv.startsInMinutes > 0
                    ? (isRTL ? `تدريب يبدأ خلال ${inv.startsInMinutes} دقيقة` : `Training starts in ${inv.startsInMinutes} min`)
                    : (isRTL ? 'دعوة لتدريب مباشر الآن' : 'Live Training Summon Now')}
                </span>
              </span>
              {inv.rsvpStatus === 'accepted' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border-mint)] px-2 py-0.5 text-[10px] font-bold text-[var(--wn-emerald)]">
                  <Check size={11} aria-hidden="true" />
                  <span>{isRTL ? 'تم تأكيد الحضور' : 'RSVP Confirmed'}</span>
                </span>
              )}
            </div>
            <h3 className="text-sm font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
              <GraduationCap size={16} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
              <span className="truncate">{inv.title}</span>
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'دعاك مدير الأكاديمية للانضمام المباشر لغرفة تدريب المعلمين — يمكنك الدخول بضغطة واحدة بدون رابط.'
                : 'The academy director invited you to join the live teacher training room — tap once to enter.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {inv.rsvpStatus === 'pending' && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => handleRsvp(inv.roomId, 'accepted')}
                  className="wn-btn wn-btn--secondary min-h-[40px] px-3 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Clock size={13} aria-hidden="true" />
                  <span>{isRTL ? 'سأحضر ✅' : 'I’ll Join ✅'}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => handleRsvp(inv.roomId, 'declined')}
                  className="min-h-[40px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-text-secondary)] hover:text-[var(--wn-text-danger)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X size={13} aria-hidden="true" />
                  <span>{isRTL ? 'أعتذر الآن' : 'Decline'}</span>
                </button>
              </>
            )}
            <Link
              to={localizedPath(`/live/${inv.roomId}`, locale)}
              className="wn-btn wn-btn--primary min-h-[42px] px-4 text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Video size={15} aria-hidden="true" />
              <span>{isRTL ? 'دخول غرفة التدريب الآن' : 'Join Training Room Now'}</span>
            </Link>
          </div>
        </section>
      ))}
    </div>
  );
}
