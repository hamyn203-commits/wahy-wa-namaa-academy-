import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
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
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  UserCheck,
  UserPlus,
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
  roomId = '',
  isSuperHost = false,
  isPracticeHost = false,
  canManageRoom = false,
  studentPreviewMode = false,
  onToggleStudentPreview,
  practiceHostId = '',
  practiceHostName = '',
  rosterStudents = [],
  invitedTeachers = [],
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
  const [showSummonDrawer, setShowSummonDrawer] = useState(false);
  const [summonCandidates, setSummonCandidates] = useState([]);
  const [summonSearch, setSummonSearch] = useState('');
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [summoningUserId, setSummoningUserId] = useState('');
  const [evaluatingUserId, setEvaluatingUserId] = useState('');
  const [checkedItems, setCheckedItems] = useState(() => new Set());
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  useEffect(() => {
    if (!isSuperHost || !showSummonDrawer) return undefined;
    let active = true;
    setLoadingCandidates(true);
    api
      .get('/api/live/training/candidates', { auth: true })
      .then((res) => {
        if (!active) return;
        setSummonCandidates(Array.isArray(res?.candidates) ? res.candidates : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCandidates(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperHost, showSummonDrawer]);

  const handleSummonOne = async (targetUserId, remindExisting = false) => {
    if (!isSuperHost || !roomId || !targetUserId || summoningUserId) return;
    setSummoningUserId(targetUserId);
    try {
      await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/invite-teachers`,
        { teacherIds: [targetUserId], remindExisting },
        { auth: true }
      );
    } catch {
      // ignore non-blocking toast failure
    } finally {
      setSummoningUserId('');
    }
  };

  const handleMarkReadiness = async (targetUserId, status) => {
    if (!isSuperHost || !roomId || !targetUserId || evaluatingUserId) return;
    setEvaluatingUserId(`${targetUserId}:${status}`);
    try {
      await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/readiness`,
        { userId: targetUserId, status },
        { auth: true }
      );
    } catch {
      // ignore non-blocking failure
    } finally {
      setEvaluatingUserId('');
    }
  };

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
      className="w-full shrink-0 border-b border-[var(--wn-gold)]/35 bg-[var(--wn-emerald-deep)]/95 text-[var(--wn-text-inverse)] backdrop-blur px-2.5 sm:px-3 py-1 sm:py-1.5 z-30"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 max-w-7xl mx-auto">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
          {/* On compact mobile screens, show the single active role badge cleanly without stacking 2 tall pills */}
          <span
            className={`${isPracticeHost || !canManageRoom || studentPreviewMode ? 'hidden sm:inline-flex' : 'inline-flex'} items-center gap-1.5 rounded-full bg-[var(--wn-gold)]/20 border border-[var(--wn-gold)]/55 px-2.5 py-0.5 sm:py-1 text-[11px] font-extrabold text-[var(--wn-sand)] truncate`}
          >
            <GraduationCap size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{tr.sandboxBadge}</span>
          </span>

          {isSuperHost && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/15 px-2 py-0.5 sm:py-1 text-[11px] font-bold text-[var(--wn-mint)] shrink-0">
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
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 border border-emerald-400/50 px-2.5 py-0.5 sm:py-1 text-[11px] font-extrabold text-emerald-200 truncate">
              <Sparkles size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{tr.practiceHostActiveBadge}</span>
            </span>
          )}

          {!canManageRoom && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 sm:py-1 text-[11px] font-bold text-[var(--wn-mint)] truncate">
              <Eye size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                {whiteboardOpenForLearners ? tr.traineeStudentViewBannerWithBoard : tr.traineeStudentViewBanner}
              </span>
            </span>
          )}

          {canManageRoom && studentPreviewMode && (
            <button
              type="button"
              onClick={onToggleStudentPreview}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold)] hover:bg-[var(--wn-gold)] px-2.5 py-0.5 sm:py-1 text-[11px] font-extrabold text-[var(--wn-emerald-deep)] transition cursor-pointer truncate"
            >
              <Eye size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{tr.studentPreviewActiveBadge}</span>
            </button>
          )}

          {canManageRoom && !isSuperHost && !studentPreviewMode && onToggleStudentPreview && (
            <button
              type="button"
              onClick={onToggleStudentPreview}
              title={tr.previewStudentScreen}
              aria-label={tr.previewStudentScreen}
              className="sm:hidden ms-auto inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-[11px] font-bold text-[var(--wn-text-inverse)] shrink-0"
            >
              <Eye size={12} aria-hidden="true" />
              <span className="truncate max-w-[115px]">{tr.previewStudentScreen}</span>
            </button>
          )}

          {isSuperHost && (
            <button
              type="button"
              onClick={() => setMobileExpanded((v) => !v)}
              className="sm:hidden ms-auto inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-[11px] font-bold text-[var(--wn-text-inverse)] shrink-0"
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
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-gold)]/50 bg-[var(--wn-gold)]/15 hover:bg-[var(--wn-gold)]/25 px-2.5 py-1 text-xs font-extrabold text-[var(--wn-sand)] transition cursor-pointer disabled:opacity-50"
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
              <UserCheck size={14} className="text-[var(--wn-sand)] shrink-0" aria-hidden="true" />
              <label htmlFor="training-practice-host-select" className="text-[11px] font-bold text-[var(--wn-mint)]">
                {tr.practiceHostLabel}
              </label>
              <select
                id="training-practice-host-select"
                disabled={assigningPracticeHost}
                value={practiceHostId || ''}
                onChange={(e) => onAssignPracticeHost?.(e.target.value)}
                className="bg-[var(--wn-emerald-deep)] text-xs font-extrabold text-[var(--wn-text-inverse)] focus:outline-none cursor-pointer rounded px-1 py-0.5"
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
              {assigningPracticeHost && <Loader2 size={12} className="animate-spin text-[var(--wn-sand)]" aria-hidden="true" />}
            </div>
          )}

          {/* Instant Teacher <-> Student Screen Toggle (Admin & Practice Host) */}
          {canManageRoom && (
            <button
              type="button"
              onClick={onToggleStudentPreview}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                studentPreviewMode
                  ? 'bg-emerald-500 border-emerald-400 text-[var(--wn-emerald-deep)]'
                  : 'bg-white/10 border-white/20 text-[var(--wn-text-inverse)] hover:bg-white/15'
              }`}
            >
              <Eye size={14} aria-hidden="true" />
              <span>{studentPreviewMode ? tr.backToTeacherView : tr.previewStudentScreen}</span>
            </button>
          )}

          {/* Admin In-Room Summon & Readiness Toggle */}
          {isSuperHost && (
            <button
              type="button"
              onClick={() => {
                setShowSummonDrawer((v) => !v);
                setShowChecklist(false);
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-bold cursor-pointer transition ${
                showSummonDrawer
                  ? 'border-[var(--wn-gold)] bg-[var(--wn-gold)]/25 text-[var(--wn-sand)]'
                  : 'border-white/20 bg-white/10 text-[var(--wn-text-inverse)] hover:border-[var(--wn-gold)]'
              }`}
            >
              <UserPlus size={13} aria-hidden="true" />
              <span>{tr.summonBtn}</span>
            </button>
          )}

          {/* Admin Training Checklist Toggle */}
          {isSuperHost && (
            <button
              type="button"
              onClick={() => {
                setShowChecklist((v) => !v);
                setShowSummonDrawer(false);
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-bold text-[var(--wn-text-inverse)] hover:border-[var(--wn-gold)] cursor-pointer"
            >
              <Users size={13} aria-hidden="true" />
              <span>
                {tr.checklistLabel} ({checkedItems.size}/{checklist.length})
              </span>
            </button>
          )}
        </div>
      </div>

      {isSuperHost && showSummonDrawer && (() => {
        const joinedIds = new Set(rosterStudents.map((s) => String(s.userId || s.id || '').replace(/^student:/, '')));
        const invitedNotJoined = (Array.isArray(invitedTeachers) ? invitedTeachers : []).filter(
          (i) => !i.joined && !joinedIds.has(String(i.userId))
        );
        const invitedIds = new Set((Array.isArray(invitedTeachers) ? invitedTeachers : []).map((i) => String(i.userId)));
        const q = summonSearch.trim().toLowerCase();
        const availableToSummon = summonCandidates.filter((c) => {
          if (joinedIds.has(String(c.userId)) || invitedIds.has(String(c.userId))) return false;
          if (!q) return true;
          return String(c.name || '').toLowerCase().includes(q) || String(c.email || '').toLowerCase().includes(q);
        });

        return (
          <div className="max-w-7xl mx-auto mt-2 pt-2 border-t border-white/15 max-h-64 overflow-y-auto grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
            {/* Column 1: Joined Trainees + Quick Readiness Sign-off */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold text-[var(--wn-sand)]">
                {tr.readinessSectionTitle} ({rosterStudents.length})
              </div>
              {rosterStudents.length === 0 ? (
                <p className="text-[11px] text-[var(--wn-mint)]">{tr.waitingForTraineesOption}</p>
              ) : (
                rosterStudents.map((st) => {
                  const uid = String(st.userId || st.id || '').replace(/^student:/, '');
                  return (
                    <div
                      key={uid || st.name}
                      className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5"
                    >
                      <span className="font-bold text-[var(--wn-text-inverse)] truncate max-w-[140px]">{st.name}</span>
                      <div className="flex items-center gap-1">
                        {st.readinessStatus === 'ready' ? (
                          <span className="rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200">
                            {tr.readyBadge}
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(evaluatingUserId)}
                            onClick={() => handleMarkReadiness(uid, 'ready')}
                            className="rounded-md bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/40 px-1.5 py-0.5 text-[10px] font-bold text-emerald-100 cursor-pointer"
                          >
                            {tr.markReadyBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(evaluatingUserId)}
                          onClick={() => handleMarkReadiness(uid, 'needs_followup')}
                          className="rounded-md bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 cursor-pointer"
                        >
                          {tr.markFollowupBtn}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Column 2: Invited & Waiting + Remind */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold text-[var(--wn-mint)]">
                {tr.waitingInvitedTitle} ({invitedNotJoined.length})
              </div>
              {invitedNotJoined.length === 0 ? (
                <p className="text-[11px] text-[var(--wn-mint)]">—</p>
              ) : (
                invitedNotJoined.map((inv) => (
                  <div
                    key={inv.userId}
                    className="flex items-center justify-between gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5"
                  >
                    <div className="min-w-0 flex items-center gap-1">
                      <span className="font-bold text-[var(--wn-text-inverse)] truncate">{inv.name}</span>
                      {inv.rsvpStatus === 'accepted' && (
                        <span className="text-[10px] text-emerald-300 font-bold">{tr.rsvpAcceptedTag}</span>
                      )}
                      {inv.rsvpStatus === 'declined' && (
                        <span className="text-[10px] text-rose-300 font-bold">{tr.rsvpDeclinedTag}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(summoningUserId)}
                      onClick={() => handleSummonOne(inv.userId, true)}
                      className="rounded-md border border-[var(--wn-gold)]/50 bg-[var(--wn-gold)]/15 hover:bg-[var(--wn-gold)]/30 px-2 py-0.5 text-[10px] font-extrabold text-[var(--wn-sand)] cursor-pointer shrink-0 inline-flex items-center gap-1"
                    >
                      <BellRing size={10} aria-hidden="true" />
                      <span>{tr.remindBtn}</span>
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Column 3: Summon Additional Teachers Now */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold text-[var(--wn-sand)]">{tr.summonSectionTitle}</div>
              <div className="relative">
                <Search size={12} className="absolute top-1/2 -translate-y-1/2 start-2.5 text-[var(--wn-mint)]" aria-hidden="true" />
                <input
                  type="text"
                  value={summonSearch}
                  onChange={(e) => setSummonSearch(e.target.value)}
                  placeholder={tr.summonSearchPlaceholder}
                  className="w-full rounded-lg border border-white/20 bg-white/10 ps-7 pe-2 py-1 text-[11px] text-[var(--wn-text-inverse)] placeholder:text-[var(--wn-mint)]/70 focus:outline-none focus:border-[var(--wn-gold)]"
                />
              </div>
              {loadingCandidates ? (
                <div className="py-2 flex items-center justify-center">
                  <Loader2 size={14} className="animate-spin text-[var(--wn-sand)]" aria-hidden="true" />
                </div>
              ) : availableToSummon.length === 0 ? (
                <p className="text-[11px] text-[var(--wn-mint)]">{tr.noCandidatesHint}</p>
              ) : (
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {availableToSummon.slice(0, 12).map((c) => (
                    <div
                      key={c.userId}
                      className="flex items-center justify-between gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1"
                    >
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="font-bold text-[var(--wn-text-inverse)] truncate">{c.name}</span>
                        {c.hasPushToken && <Smartphone size={11} className="text-emerald-300 shrink-0" title={tr.pushReadyTag} aria-hidden="true" />}
                        {c.isInLiveSessionNow && <AlertTriangle size={11} className="text-amber-300 shrink-0" title={tr.busyInLessonTag} aria-hidden="true" />}
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(summoningUserId)}
                        onClick={() => handleSummonOne(c.userId, false)}
                        className="rounded-md bg-emerald-500 hover:bg-emerald-400 px-2 py-0.5 text-[10px] font-extrabold text-[var(--wn-emerald-deep)] cursor-pointer shrink-0"
                      >
                        {summoningUserId === c.userId ? '…' : tr.summonNowBtn}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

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
                    : 'border-white/15 bg-white/5 text-[var(--wn-text-inverse)] hover:bg-white/10'
                }`}
              >
                {done ? <CheckSquare size={14} className="shrink-0" aria-hidden="true" /> : <Square size={14} className="shrink-0" aria-hidden="true" />}
                <span>{item}</span>
              </button>
            );
          })}
          {practiceHostName && (
            <div className="sm:col-span-2 lg:col-span-3 text-[11px] font-bold text-[var(--wn-sand)]">
              {tr.currentPracticeHostPrefix} {practiceHostName}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
