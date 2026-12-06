import { useMemo } from 'react';
import {
  X,
  Shield,
  Mic,
  MicOff,
  Video,
  MessageSquare,
  Lock,
  Unlock,
  Hand,
  MousePointerClick,
  UserX,
  UserCheck,
  Users,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import useModalFocusTrap from './useModalFocusTrap';

/**
 * Full teacher permissions & moderation dialog for live Quran circles.
 * Supports tri-state mic/camera policies, room lock after recitation starts,
 * and server-enforced per-student mute/remove actions across all 9 locales.
 */
export default function TeacherPermissionsModal({
  isOpen,
  onClose,
  controls = {},
  moderation = {},
  rosterStudents = [],
  participants = [],
  onUpdateControls,
  onToggleRoomLock,
  onMuteStudent,
  onRemoveStudent,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const p = t.live?.permissions || {};
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const dialogRef = useModalFocusTrap(isOpen, onClose);
  const studentFallback = p.studentFallback || t.live?.circle?.studentFallback || 'Student';

  const managedStudents = useMemo(() => {
    const map = new Map();
    for (const s of Array.isArray(rosterStudents) ? rosterStudents : []) {
      const bareId = String(s.userId || s.id || '').replace(/^student:/, '');
      if (!bareId) continue;
      map.set(bareId, {
        userId: bareId,
        name: s.name || studentFallback,
      });
    }
    for (const part of Array.isArray(participants) ? participants : []) {
      const rawId = String(part?.identity || '');
      if (!rawId || !rawId.startsWith('student:')) continue;
      const bareId = rawId.slice('student:'.length);
      if (bareId && !map.has(bareId)) {
        map.set(bareId, {
          userId: bareId,
          name: String(part.name || studentFallback).trim() || studentFallback,
        });
      }
    }
    return Array.from(map.values());
  }, [rosterStudents, participants, studentFallback]);

  if (!isOpen) return null;

  const followTeacherTab = controls?.followTeacherTab !== false;
  const micPolicy = controls?.micPolicy || 'open';
  const cameraPolicy = controls?.cameraPolicy || 'open';
  const chatMode = controls?.chatMode || 'teacher_only';
  const allowHandRaise = controls?.allowHandRaise !== false;
  const studentPointerAllowed = Boolean(controls?.studentPointerAllowed);
  const roomLocked = Boolean(moderation?.roomLocked);
  const mutedSet = new Set(Array.isArray(moderation?.mutedStudentIds) ? moderation.mutedStudentIds : []);
  const removedSet = new Set(Array.isArray(moderation?.removedStudentIds) ? moderation.removedStudentIds : []);

  return (
    <div
      ref={dialogRef}
      style={{ zIndex: 260 }}
      onClick={onClose}
      className="fixed inset-0 flex items-center justify-center p-3 bg-slate-950/75 backdrop-blur-sm"
      dir={resolvedDir}
      role="dialog"
      aria-modal="true"
      aria-label={p.dialogAria}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88dvh] overflow-y-auto rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] shadow-2xl"
      >
        <div className="p-4 border-b border-[var(--wn-border)] bg-[var(--wn-surface-soft)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Shield size={20} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
            <div>
              <h3 className="font-bold text-base text-[var(--wn-heading)]">{p.title}</h3>
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {p.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-xl inline-flex items-center justify-center hover:bg-[var(--wn-surface-sunken)] cursor-pointer"
            aria-label={p.closeAria}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* 0. Room lock after recitation starts (V4) */}
          <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 max-w-sm">
              <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
                {roomLocked ? (
                  <Lock size={14} className="text-[var(--wn-danger)]" aria-hidden="true" />
                ) : (
                  <Unlock size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                )}
                <span>{p.roomLockTitle}</span>
              </div>
              <p className="text-[var(--wn-text-secondary)]">
                {p.roomLockDesc}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleRoomLock?.(!roomLocked)}
              aria-pressed={roomLocked}
              className={`min-h-[44px] px-3.5 rounded-lg font-bold border cursor-pointer ${
                roomLocked
                  ? 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] border-[var(--wn-danger)]'
                  : 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-emerald)]'
              }`}
            >
              {roomLocked ? p.roomLockedBtn : p.roomUnlockedBtn}
            </button>
          </div>

          {/* 1. Sync student tab with teacher */}
          <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
                <Lock size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{p.followTabTitle}</span>
              </div>
              <p className="text-[var(--wn-text-secondary)]">{p.followTabDesc}</p>
            </div>
            <div className="flex gap-1.5" role="group" aria-label={p.followTabTitle}>
              <button
                type="button"
                aria-pressed={followTeacherTab}
                onClick={() => onUpdateControls?.({ followTeacherTab: true })}
                className={`min-h-[44px] px-3 rounded-lg font-bold border cursor-pointer ${
                  followTeacherTab
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                }`}
              >
                {p.followTabLockedBtn}
              </button>
              <button
                type="button"
                aria-pressed={!followTeacherTab}
                onClick={() => onUpdateControls?.({ followTeacherTab: false })}
                className={`min-h-[44px] px-3 rounded-lg font-bold border cursor-pointer ${
                  !followTeacherTab
                    ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-gold)]'
                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                }`}
              >
                {p.followTabFreeBtn}
              </button>
            </div>
          </div>

          {/* 2. Student microphone policy */}
          <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
            <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
              <Mic size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{p.micPolicyTitle}</span>
            </div>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={p.micPolicyTitle}>
              {[
                { id: 'open', label: p.micOpen },
                { id: 'reciter_only', label: p.micReciterOnly },
                { id: 'locked', label: p.micLockedAll },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={micPolicy === opt.id}
                  onClick={() => onUpdateControls?.({ micPolicy: opt.id })}
                  className={`min-h-[44px] px-2 rounded-lg font-bold border cursor-pointer ${
                    micPolicy === opt.id
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Student camera policy */}
          <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
            <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
              <Video size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{p.cameraPolicyTitle}</span>
            </div>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={p.cameraPolicyTitle}>
              {[
                { id: 'open', label: p.cameraOpen },
                { id: 'reciter_only', label: p.cameraReciterOnly },
                { id: 'locked', label: p.cameraLockedAll },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={cameraPolicy === opt.id}
                  onClick={() => onUpdateControls?.({ cameraPolicy: opt.id })}
                  className={`min-h-[44px] px-2 rounded-lg font-bold border cursor-pointer ${
                    cameraPolicy === opt.id
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 4. Written chat mode */}
          <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
            <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
              <MessageSquare size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{p.chatModeTitle}</span>
            </div>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={p.chatModeTitle}>
              {[
                { id: 'teacher_only', label: p.chatTeacherOnly },
                { id: 'everyone', label: p.chatEveryone },
                { id: 'locked', label: p.chatLocked },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={chatMode === opt.id}
                  onClick={() => onUpdateControls?.({ chatMode: opt.id })}
                  className={`min-h-[44px] px-2 rounded-lg font-bold border cursor-pointer ${
                    chatMode === opt.id
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 5. Student Mushaf pointer + hand raise */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
              <div className="font-bold text-xs text-[var(--wn-heading)] flex items-center gap-1">
                <MousePointerClick size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{p.pointerTitle}</span>
              </div>
              <button
                type="button"
                aria-pressed={studentPointerAllowed}
                onClick={() => onUpdateControls?.({ studentPointerAllowed: !studentPointerAllowed })}
                className={`w-full min-h-[44px] rounded-lg font-bold border cursor-pointer ${
                  studentPointerAllowed
                    ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-gold)]'
                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                }`}
              >
                {studentPointerAllowed ? p.pointerAllowedBtn : p.pointerLockedBtn}
              </button>
            </div>

            <div className="p-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
              <div className="font-bold text-xs text-[var(--wn-heading)] flex items-center gap-1">
                <Hand size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{p.handRaiseTitle}</span>
              </div>
              <button
                type="button"
                aria-pressed={allowHandRaise}
                onClick={() => onUpdateControls?.({ allowHandRaise: !allowHandRaise })}
                className={`w-full min-h-[44px] rounded-lg font-bold border cursor-pointer ${
                  allowHandRaise
                    ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-emerald)]'
                    : 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] border-[var(--wn-danger)]'
                }`}
              >
                {allowHandRaise ? p.handRaiseAllowedBtn : p.handRaisePausedBtn}
              </button>
            </div>
          </div>

          {/* 6. Per-student moderation (server-side mute or remove — V3) */}
          {managedStudents.length > 0 && (
            <div className="p-3.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2.5">
              <div className="font-bold text-sm text-[var(--wn-heading)] flex items-center gap-1.5">
                <Users size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{p.perStudentTitle}</span>
              </div>
              <div className="space-y-2">
                {managedStudents.map((student) => {
                  const isMuted = mutedSet.has(student.userId);
                  const isRemoved = removedSet.has(student.userId);
                  return (
                    <div
                      key={student.userId}
                      className="p-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-[var(--wn-heading)] truncate">{student.name}</span>
                        {isRemoved ? (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] font-bold">
                            {p.badgeRemoved}
                          </span>
                        ) : isMuted ? (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-bold">
                            {p.badgeMuted}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!isRemoved && (
                          <button
                            type="button"
                            aria-pressed={isMuted}
                            onClick={() => onMuteStudent?.(student.userId, !isMuted)}
                            className={`min-h-[44px] px-3 rounded-lg font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                              isMuted
                                ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-emerald)]'
                                : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                            }`}
                          >
                            {isMuted ? <Mic size={14} aria-hidden="true" /> : <MicOff size={14} aria-hidden="true" />}
                            <span>{isMuted ? p.unmuteBtn : p.muteBtn}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-pressed={isRemoved}
                          onClick={() => onRemoveStudent?.(student.userId, isRemoved)}
                          className={`min-h-[44px] px-3 rounded-lg font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                            isRemoved
                              ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-emerald)]'
                              : 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] border-[var(--wn-danger)]'
                          }`}
                        >
                          {isRemoved ? <UserCheck size={14} aria-hidden="true" /> : <UserX size={14} aria-hidden="true" />}
                          <span>{isRemoved ? p.restoreBtn : p.removeBtn}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
