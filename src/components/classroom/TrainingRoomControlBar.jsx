import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  Home,
  LayoutDashboard,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  UserCheck,
  Users,
} from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import BrandLogo from '../BrandLogo';

export function TrainingRoomJoinGate({
  roomId,
  inviteToken,
  roleMismatchRole = '',
  dir: dirProp,
  onJoined,
  onBackHome,
}) {
  const { t, dir: ctxDir } = useI18n();
  const tr = t.live.trainingRoom;
  const dir = dirProp || ctxDir;

  const [infoLoading, setInfoLoading] = useState(true);
  const [roomInfo, setRoomInfo] = useState(null);
  const [infoError, setInfoError] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    let active = true;
    setInfoLoading(true);
    setInfoError('');
    api
      .get(
        `/api/live/training/invite-info?roomId=${encodeURIComponent(roomId || '')}&invite=${encodeURIComponent(inviteToken || '')}`
      )
      .then((res) => {
        if (!active) return;
        if (res?.valid) {
          setRoomInfo(res);
        } else {
          setInfoError(res?.error || tr.invalidInvite);
        }
      })
      .catch((err) => {
        if (!active) return;
        setInfoError(err?.message || tr.invalidInvite);
      })
      .finally(() => {
        if (active) setInfoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [roomId, inviteToken, tr.invalidInvite]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !identifier.trim() || !password) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await api.post('/api/live/training/join', {
        roomId,
        invite: inviteToken,
        identifier: identifier.trim(),
        password,
      });
      if (res?.ok) {
        onJoined?.(res);
      } else {
        setSubmitError(res?.error || tr.joinFailed);
      }
    } catch (err) {
      setSubmitError(err?.message || tr.invalidCredentials);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir={dir}
      className="min-h-screen bg-[var(--wn-bg)] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-6 shadow-xl space-y-5">
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <BrandLogo size={54} />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
            <GraduationCap size={14} aria-hidden="true" />
            {tr.gateBadge}
          </span>
          <h1 className="text-lg font-extrabold text-[var(--wn-heading)]">
            {roomInfo?.title || tr.defaultTitle}
          </h1>
          <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)]">
            {tr.gateDesc}
          </p>
        </div>

        {roleMismatchRole && (
          <div
            role="status"
            className="rounded-xl border border-[var(--wn-gold)]/45 bg-[var(--wn-gold-soft)] p-3 text-xs font-bold text-[var(--wn-badge-gold-text)] leading-relaxed"
          >
            {tr.roleMismatchNotice}
          </div>
        )}

        {infoLoading ? (
          <div className="py-8 flex flex-col items-center gap-2 text-xs text-[var(--wn-text-secondary)]">
            <Loader2 size={22} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{tr.verifyingInvite}</span>
          </div>
        ) : infoError ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-[var(--wn-danger)]/35 bg-[var(--wn-danger-soft)] p-4 text-center text-xs font-bold text-[var(--wn-text-danger)]"
            >
              {infoError}
            </div>
            {onBackHome && (
              <button
                type="button"
                onClick={onBackHome}
                className="wn-btn wn-btn--secondary w-full min-h-[44px] text-xs"
              >
                {tr.backHome}
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {roomInfo?.roomLocked && (
              <div className="rounded-xl border border-[var(--wn-gold)]/45 bg-[var(--wn-gold-soft)] p-3 text-xs font-bold text-[var(--wn-badge-gold-text)] flex items-center gap-2">
                <Lock size={14} aria-hidden="true" />
                <span>{tr.roomLockedNotice}</span>
              </div>
            )}

            <div>
              <label htmlFor="training-join-ident" className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
                {tr.identifierLabel}
              </label>
              <input
                id="training-join-ident"
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="teacher@example.com / 01012345678"
                className="input-field w-full min-h-[44px] text-sm"
                dir="ltr"
              />
            </div>

            <div>
              <label htmlFor="training-join-pass" className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
                {tr.passwordLabel}
              </label>
              <div className="relative" dir="ltr">
                <input
                  id="training-join-pass"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input-field w-full min-h-[44px] text-sm pr-11"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? tr.hidePasswordAria : tr.showPasswordAria}
                  className="absolute inset-y-0 right-0 px-3 inline-flex items-center justify-center text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] cursor-pointer"
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--wn-danger)]/35 bg-[var(--wn-danger-soft)] p-3 text-xs font-bold text-[var(--wn-text-danger)]"
              >
                {submitError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="wn-btn wn-btn--primary w-full min-h-[46px] text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
              <span>{submitting ? tr.joining : tr.joinNowBtn}</span>
            </button>

            <p className="text-[11px] text-center text-[var(--wn-text-tertiary)]">
              {tr.scopedTicketHint}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export function TrainingRoomWrapUpScreen({
  reason = 'ended',
  roomTitle = '',
  isPendingTeacher = false,
  canReenter = false,
  onReenter,
  onGoDashboard,
  onGoHome,
  dir: dirProp,
}) {
  const { t, dir: ctxDir } = useI18n();
  const tr = t.live.trainingRoom;
  const dir = dirProp || ctxDir;

  const isEnded = reason === 'ended';

  return (
    <div dir={dir} className="min-h-screen bg-[var(--wn-bg)] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-6 shadow-xl text-center space-y-4">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] flex items-center justify-center text-[var(--wn-emerald)]">
          <CheckCircle2 size={28} aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-extrabold text-[var(--wn-heading)]">
            {isEnded ? tr.wrapUpEndedTitle : tr.wrapUpLeftTitle}
          </h1>
          {roomTitle && (
            <p className="text-xs font-bold text-[var(--wn-emerald)]">{roomTitle}</p>
          )}
          <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)]">
            {isPendingTeacher ? tr.wrapUpPendingDesc : tr.wrapUpApprovedDesc}
          </p>
        </div>

        <div className="space-y-2.5 pt-2">
          {canReenter && onReenter && (
            <button
              type="button"
              onClick={onReenter}
              className="wn-btn wn-btn--primary w-full min-h-[44px] text-xs font-extrabold inline-flex items-center justify-center gap-2"
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>{tr.wrapUpReenterBtn}</span>
            </button>
          )}
          {onGoDashboard && (
            <button
              type="button"
              onClick={onGoDashboard}
              className="wn-btn wn-btn--secondary w-full min-h-[44px] text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <LayoutDashboard size={15} aria-hidden="true" />
              <span>{isPendingTeacher ? tr.wrapUpApplicationBtn : tr.wrapUpDashboardBtn}</span>
            </button>
          )}
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-soft)] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Home size={14} aria-hidden="true" />
              <span>{tr.backHome}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function TrainingRoomControlBar({
  isSuperHost = false,
  isPracticeHost = false,
  canManageRoom = false,
  studentPreviewMode = false,
  onToggleStudentPreview,
  practiceHostId = '',
  practiceHostName = '',
  rosterStudents = [],
  onlineUserIds = null,
  activeInviteUrl = '',
  roomTitle = '',
  onRotateInvite,
  rotatingInvite = false,
  whiteboardOpenForLearners = false,
  onAssignPracticeHost,
  assigningPracticeHost = false,
  dir: dirProp,
}) {
  const { t, dir: ctxDir } = useI18n();
  const tr = t.live.trainingRoom;
  const dir = dirProp || ctxDir;

  const [showChecklist, setShowChecklist] = useState(false);
  const [checkedItems, setCheckedItems] = useState(() => new Set());
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const checklist = Array.isArray(tr.checklistItems) ? tr.checklistItems : [];
  const toggleCheck = (idx) => {
    setCheckedItems((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleCopyInvite = async () => {
    if (!activeInviteUrl) {
      if (onRotateInvite) {
        const rotatedUrl = await onRotateInvite();
        if (rotatedUrl) {
          setCopiedInvite(true);
          setTimeout(() => setCopiedInvite(false), 2500);
        }
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(activeInviteUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleWhatsappShare = () => {
    if (!activeInviteUrl) return;
    const msg = `${tr.whatsappShareIntro}${roomTitle ? ` — ${roomTitle}` : ''}\n${activeInviteUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const onlineSet = onlineUserIds instanceof Set ? onlineUserIds : new Set();
  const onlineTraineesCount = rosterStudents.filter((st) => {
    const uid = String(st.userId || st.id || '').replace(/^student:/, '');
    return uid && onlineSet.has(uid);
  }).length;
  const totalTraineesCount = rosterStudents.length;

  return (
    <div
      dir={dir}
      className="w-full shrink-0 border-b border-[#C9A24D]/35 bg-[#072620]/95 text-[#F6F1E3] backdrop-blur px-3 py-1.5 z-30"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A24D]/20 border border-[#C9A24D]/55 px-2.5 py-1 text-[11px] font-extrabold text-[#F5D98E]">
            <GraduationCap size={13} aria-hidden="true" />
            <span>{tr.sandboxBadge}</span>
          </span>

          {isSuperHost && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-2.5 py-1 text-[11px] font-bold text-[#D7ECE4]">
              <span
                className={`w-2 h-2 rounded-full ${totalTraineesCount > 0 ? 'bg-emerald-400' : 'bg-amber-300'}`}
                aria-hidden="true"
              />
              <span>
                {tr.traineesCountLabel}: {onlineTraineesCount > 0 ? `${onlineTraineesCount}/${totalTraineesCount}` : totalTraineesCount}
              </span>
            </span>
          )}

          {isPracticeHost && !studentPreviewMode && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 border border-emerald-400/50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-200">
              <Sparkles size={12} aria-hidden="true" />
              <span>{tr.practiceHostActiveBadge}</span>
            </span>
          )}

          {!canManageRoom && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/15 px-2.5 py-1 text-[11px] font-bold text-[#D7ECE4]">
              <Eye size={12} aria-hidden="true" />
              <span>
                {whiteboardOpenForLearners ? tr.traineeStudentViewBannerWithBoard : tr.traineeStudentViewBanner}
              </span>
            </span>
          )}

          {canManageRoom && studentPreviewMode && (
            <button
              type="button"
              onClick={onToggleStudentPreview}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A24D] hover:bg-[#D8B25D] px-3 py-1 text-[11px] font-extrabold text-[#072620] transition cursor-pointer"
            >
              <Eye size={12} aria-hidden="true" />
              <span>{tr.studentPreviewActiveBadge}</span>
            </button>
          )}

          {isSuperHost && (
            <button
              type="button"
              onClick={() => setMobileExpanded((v) => !v)}
              className="sm:hidden inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-[11px] font-bold text-[#F6F1E3]"
              aria-expanded={mobileExpanded}
            >
              <span>{tr.directorControlsBtn}</span>
              {mobileExpanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            </button>
          )}
        </div>

        <div className={`${mobileExpanded ? 'flex' : 'hidden sm:flex'} flex-wrap items-center gap-2`}>
          {/* In-Room Copy / Share Invite Link (Admin only) */}
          {isSuperHost && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={rotatingInvite}
                onClick={handleCopyInvite}
                title={activeInviteUrl ? tr.copyInviteBtn : tr.generateNewInviteHint}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#C9A24D]/50 bg-[#C9A24D]/15 hover:bg-[#C9A24D]/25 px-2.5 py-1 text-xs font-extrabold text-[#F5D98E] transition cursor-pointer disabled:opacity-50"
              >
                {rotatingInvite ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                ) : copiedInvite ? (
                  <Check size={13} aria-hidden="true" />
                ) : activeInviteUrl ? (
                  <Copy size={13} aria-hidden="true" />
                ) : (
                  <RefreshCw size={13} aria-hidden="true" />
                )}
                <span>
                  {copiedInvite
                    ? tr.inviteCopiedShort
                    : activeInviteUrl
                      ? tr.copyInviteBtn
                      : tr.generateInviteBtn}
                </span>
              </button>

              {activeInviteUrl && (
                <button
                  type="button"
                  onClick={handleWhatsappShare}
                  title={tr.whatsappShareBtn}
                  aria-label={tr.whatsappShareBtn}
                  className="min-h-[38px] inline-flex items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 px-2.5 py-1 text-xs font-bold text-emerald-200 transition cursor-pointer"
                >
                  <MessageCircle size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* Practice Host Switcher (Admin only) */}
          {isSuperHost && (
            <div className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-2.5 py-1 text-xs">
              <UserCheck size={14} className="text-[#F5D98E] shrink-0" aria-hidden="true" />
              <label htmlFor="training-practice-host-select" className="text-[11px] font-bold text-[#D7ECE4]">
                {tr.practiceHostLabel}
              </label>
              <select
                id="training-practice-host-select"
                disabled={assigningPracticeHost}
                value={practiceHostId || ''}
                onChange={(e) => onAssignPracticeHost?.(e.target.value)}
                className="bg-[#072620] text-xs font-extrabold text-[#F6F1E3] focus:outline-none cursor-pointer rounded px-1 py-0.5"
              >
                <option value="">
                  {totalTraineesCount === 0 ? tr.waitingForTraineesOption : tr.adminOnlyOption}
                </option>
                {rosterStudents.map((st) => {
                  const uid = String(st.userId || st.id || '').replace(/^student:/, '');
                  const isOnline = uid && onlineSet.has(uid);
                  return (
                    <option key={uid || st.name} value={uid}>
                      {isOnline ? '● ' : '○ '}
                      {st.name}
                      {st.teacherStatus && st.teacherStatus !== 'approved' && !String(st.name || '').includes(tr.pendingSuffix)
                        ? ` ${tr.pendingSuffix}`
                        : ''}
                    </option>
                  );
                })}
              </select>
              {assigningPracticeHost && <Loader2 size={12} className="animate-spin text-[#F5D98E]" aria-hidden="true" />}
            </div>
          )}

          {/* Instant Teacher <-> Student Screen Toggle (Admin & Practice Host) */}
          {canManageRoom && (
            <button
              type="button"
              onClick={onToggleStudentPreview}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                studentPreviewMode
                  ? 'bg-emerald-500 border-emerald-400 text-[#05201B]'
                  : 'bg-white/10 border-white/20 text-[#F6F1E3] hover:bg-white/15'
              }`}
            >
              <Eye size={14} aria-hidden="true" />
              <span>{studentPreviewMode ? tr.backToTeacherView : tr.previewStudentScreen}</span>
            </button>
          )}

          {/* Admin Training Checklist Toggle */}
          {isSuperHost && (
            <button
              type="button"
              onClick={() => setShowChecklist((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-bold text-[#F6F1E3] hover:border-[#C9A24D] cursor-pointer"
            >
              <Users size={13} aria-hidden="true" />
              <span>
                {tr.checklistLabel} ({checkedItems.size}/{checklist.length})
              </span>
            </button>
          )}
        </div>
      </div>

      {isSuperHost && showChecklist && (
        <div className="max-w-7xl mx-auto mt-2 pt-2 border-t border-white/15 max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
          {checklist.map((item, idx) => {
            const done = checkedItems.has(idx);
            return (
              <button
                key={item}
                type="button"
                onClick={() => toggleCheck(idx)}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-start text-xs font-semibold transition cursor-pointer ${
                  done
                    ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200 line-through opacity-85'
                    : 'border-white/15 bg-white/5 text-[#F6F1E3] hover:bg-white/10'
                }`}
              >
                {done ? <CheckSquare size={14} className="shrink-0" aria-hidden="true" /> : <Square size={14} className="shrink-0" aria-hidden="true" />}
                <span>{item}</span>
              </button>
            );
          })}
          {practiceHostName && (
            <div className="sm:col-span-2 lg:col-span-3 text-[11px] font-bold text-[#F5D98E]">
              {tr.currentPracticeHostPrefix} {practiceHostName}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
