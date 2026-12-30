import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Award, CheckCircle2, Copy, MessageCircle, PhoneOff, Sparkles, Star, X } from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import { fmtTpl } from '../../components/classroom/classroomQuranContent';
import useModalFocusTrap from '../../components/classroom/useModalFocusTrap';
import {
  buildHarvestDraftKey,
  buildHarvestDraftTombstoneKey,
  clearHarvestDraft,
  commitHarvestDraft,
  mergeHarvestRows,
  readHarvestDraftState,
} from './harvestDraft.js';

function suggestScoreFromMistakes(mistakesCount) {
  if (mistakesCount <= 0) return 5;
  if (mistakesCount <= 2) return 4;
  if (mistakesCount <= 4) return 3;
  return 2;
}

function sameHarvestRows(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((row, index) => {
    const other = right[index];
    return Boolean(row && other)
      && row.studentId === other.studentId
      && row.name === other.name
      && row.attendanceStatus === other.attendanceStatus
      && row.memorization === other.memorization
      && row.tajweed === other.tajweed
      && row.surahRecited === other.surahRecited
      && row.nextHomework === other.nextHomework;
  });
}

export default function InRoomHarvestCard({
  isOpen = false,
  onClose,
  sessionId = '',
  userId = '',
  sessionType = 'regular',
  roomProfile,
  currentSurahName = '',
  currentPageNum = 1,
  visitedPages = [],
  pinnedMistakes = [],
  rosterStudents = [],
  onlineUserIds = new Set(),
  completedStudentIds = [],
  onCompletedInRoom,
  onSkipAndEnd,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const toast = useToast();
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const wf = useMemo(() => t?.live?.workflow || {}, [t]);
  const draftSessionRef = useRef(null);
  const saveProgressRef = useRef({});
  const draftBaselineRef = useRef(null);
  const draftRevisionRef = useRef(0);
  const studentRowsRef = useRef([]);
  const harvestSavedRef = useRef(false);
  const refreshFromStorageRef = useRef(null);
  const handleClose = () => {
    if (!saveProgressRef.current.busy) onClose?.();
  };
  const dialogRef = useModalFocusTrap(isOpen, handleClose);

  const isTrialMode = Boolean(
    sessionType === 'trial' ||
      sessionType === 'assessment' ||
      roomProfile?.features?.trialPlacement
  );
  const isGroupSession = sessionType === 'group_circle';
  const isFamilySession = roomProfile?.profileKey === 'family_mini';
  const isMultiStudentMode = Boolean(
    !isTrialMode &&
      (isGroupSession ||
        isFamilySession ||
        (Array.isArray(rosterStudents) && rosterStudents.length > 1 &&
          roomProfile?.profileKey === 'group_focused'))
  );

  const memMistakes = useMemo(
    () =>
      (Array.isArray(pinnedMistakes) ? pinnedMistakes : []).filter(
        (m) => m?.type === 'memorization'
      ).length,
    [pinnedMistakes]
  );
  const tajMistakes = useMemo(
    () =>
      (Array.isArray(pinnedMistakes) ? pinnedMistakes : []).filter(
        (m) => m?.type !== 'memorization'
      ).length,
    [pinnedMistakes]
  );

  const autoHomeworkSuggestion = useMemo(() => {
    const pages = Array.isArray(visitedPages) && visitedPages.length > 0 ? visitedPages : [currentPageNum];
    const minP = Math.min(...pages.map((n) => Number(n) || currentPageNum));
    const maxP = Math.max(...pages.map((n) => Number(n) || currentPageNum));
    const pageSpan = minP === maxP ? String(minP) : `${minP}-${maxP}`;
    return fmtTpl(
      wf.autoHomeworkTemplate || 'Review {surah} (page {pages}) and solidify marked words',
      {
        surah: currentSurahName || '',
        pages: pageSpan,
      }
    ).trim();
  }, [visitedPages, currentPageNum, wf.autoHomeworkTemplate, currentSurahName]);

  const [memorization, setMemorization] = useState(5);
  const [tajweed, setTajweed] = useState(5);
  const [surahRecited, setSurahRecited] = useState('');
  const [fromAyah, setFromAyah] = useState('');
  const [toAyah, setToAyah] = useState('');
  const [nextHomework, setNextHomework] = useState('');
  const [overallNotes, setOverallNotes] = useState('');
  const [recommendedLevel, setRecommendedLevel] = useState('beginner');
  const [recommendedTrack, setRecommendedTrack] = useState(
    () => roomProfile?.track || 'memorization'
  );
  const [recommendedPlanKey, setRecommendedPlanKey] = useState('private');
  const [recommendedSessionsPerMonth, setRecommendedSessionsPerMonth] = useState(8);
  const [strengths, setStrengths] = useState('');
  const [nextMilestone, setNextMilestone] = useState('');
  const [trialClosingReport, setTrialClosingReport] = useState(null);
  const [studentRows, setStudentRows] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [completionConfirmed, setCompletionConfirmed] = useState(false);
  const [harvestSaved, setHarvestSaved] = useState(false);
  const [clearPending, setClearPending] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [hydratedDraftKey, setHydratedDraftKey] = useState('');
  const draftKey = useMemo(
    () => buildHarvestDraftKey({ userId, sessionId }),
    [userId, sessionId]
  );
  const draftTombstoneKey = useMemo(
    () => buildHarvestDraftTombstoneKey({ userId, sessionId }),
    [userId, sessionId]
  );

  useEffect(() => {
    if (!isOpen) return;
    const scopeKey = `${String(userId || '').trim()}::${sessionId || ''}`;
    const isNewSession = draftSessionRef.current !== scopeKey;

    let serverRows = null;
    if (Array.isArray(rosterStudents) && rosterStudents.length > 0) {
      const completedSet = new Set((completedStudentIds || []).map(String));
      serverRows = rosterStudents
        .map((st) => {
          const sid = String(st?.userId || st?.id || '').replace(/^student:/, '');
          if (!sid) return null;
          const stMistakes = (Array.isArray(pinnedMistakes) ? pinnedMistakes : []).filter(
            (m) => String(m?.studentId || '').replace(/^student:/, '') === sid
          );
          const stMemMistakes = stMistakes.filter((m) => m?.type === 'memorization').length;
          const stTajMistakes = stMistakes.filter((m) => m?.type !== 'memorization').length;
          const wasPresent =
            onlineUserIds?.has?.(sid) || completedSet.has(sid);
          return {
            studentId: sid,
            name: st?.name || 'Student',
            attendanceStatus: wasPresent ? 'attended' : 'absent',
            memorization: suggestScoreFromMistakes(stMemMistakes),
            tajweed: suggestScoreFromMistakes(stTajMistakes),
            surahRecited: st?.resume?.surahName || currentSurahName || '',
            nextHomework: st?.resume?.surahName
              ? fmtTpl(
                  wf.autoHomeworkTemplate || 'Review {surah} (page {pages}) and solidify marked words',
                  { surah: st.resume.surahName, pages: String(st?.resume?.page || currentPageNum) }
                )
              : autoHomeworkSuggestion,
          };
        })
        .filter(Boolean);
    }

    if (isNewSession) {
      const storedState = readHarvestDraftState({ userId, sessionId });
      const savedDraft = storedState.status === 'draft' ? storedState.draft : null;
      const clearedByAnotherTab = storedState.status === 'cleared';
      const savedOnServer = savedDraft?.serverSaved === true || clearedByAnotherTab;
      draftRevisionRef.current = storedState.revision || 0;
      draftSessionRef.current = scopeKey;
      saveProgressRef.current = {
        completed: savedOnServer,
        reportsSaved: savedOnServer,
        busy: false,
        harvestSaved: savedOnServer,
      };
      draftBaselineRef.current = null;
      setCompletionConfirmed(false);
      setHarvestSaved(savedOnServer);
      setClearPending(false);
      setSaveError('');
      setSubmitting(false);

      setMemorization(savedDraft?.memorization ?? suggestScoreFromMistakes(memMistakes));
      setTajweed(savedDraft?.tajweed ?? suggestScoreFromMistakes(tajMistakes));
      setSurahRecited(savedDraft?.surahRecited ?? (currentSurahName || ''));
      setNextHomework(savedDraft?.nextHomework ?? autoHomeworkSuggestion);
      setRecommendedTrack(savedDraft?.recommendedTrack ?? (roomProfile?.track || 'memorization'));
      setRecommendedLevel(savedDraft?.recommendedLevel ?? 'beginner');
      setRecommendedPlanKey(savedDraft?.recommendedPlanKey ?? 'private');
      setRecommendedSessionsPerMonth(savedDraft?.recommendedSessionsPerMonth ?? 8);
      setStrengths(savedDraft?.strengths ?? '');
      setNextMilestone(savedDraft?.nextMilestone ?? '');
      setTrialClosingReport(null);
      setFromAyah(savedDraft?.fromAyah ?? '');
      setToAyah(savedDraft?.toAyah ?? '');
      setOverallNotes(savedDraft?.overallNotes ?? '');
      if (savedDraft?.studentRows) {
        setStudentRows(mergeHarvestRows(savedDraft.studentRows, serverRows || []));
      } else {
        setStudentRows(serverRows || []);
      }
      setHydratedDraftKey(draftKey);
      return;
    }

    if (serverRows !== null) {
      const rows = serverRows;
      setStudentRows((previous) => {
        const savedAttendees = saveProgressRef.current.attendedStudentIds;
        const mergedRows = mergeHarvestRows(previous, rows).map((row) => (
          savedAttendees
            ? { ...row, attendanceStatus: savedAttendees.has(row.studentId) ? 'attended' : 'absent' }
            : row
        ));
        return sameHarvestRows(previous, mergedRows) ? previous : mergedRows;
      });
    }
  }, [
    isOpen,
    sessionId,
    userId,
    draftKey,
    memMistakes,
    tajMistakes,
    currentSurahName,
    currentPageNum,
    autoHomeworkSuggestion,
    roomProfile?.track,
    rosterStudents,
    pinnedMistakes,
    onlineUserIds,
    completedStudentIds,
    wf.autoHomeworkTemplate,
  ]);

  const draftPayload = useMemo(
    () => ({
      memorization,
      tajweed,
      surahRecited,
      fromAyah,
      toAyah,
      nextHomework,
      overallNotes,
      recommendedLevel,
      recommendedTrack,
      ...(isTrialMode
        ? {
            recommendedPlanKey,
            recommendedSessionsPerMonth,
            strengths,
            nextMilestone,
          }
        : {}),
      studentRows,
    }),
    [
      memorization,
      tajweed,
      surahRecited,
      fromAyah,
      toAyah,
      nextHomework,
      overallNotes,
      recommendedLevel,
      recommendedTrack,
      isTrialMode,
      recommendedPlanKey,
      recommendedSessionsPerMonth,
      strengths,
      nextMilestone,
      studentRows,
    ]
  );

  useEffect(() => {
    studentRowsRef.current = studentRows;
    harvestSavedRef.current = harvestSaved;
  }, [studentRows, harvestSaved]);

  const applyStoredDraft = useCallback((adoptedInput, revision, { savedOnServer = false } = {}) => {
    const adopted = adoptedInput || {};
    const currentRows = Array.isArray(studentRowsRef.current) ? studentRowsRef.current : [];
    const mergedRows = Array.isArray(adopted.studentRows)
      ? mergeHarvestRows(adopted.studentRows, currentRows)
      : currentRows;
    const nextPayload = {
      memorization: adopted.memorization ?? suggestScoreFromMistakes(memMistakes),
      tajweed: adopted.tajweed ?? suggestScoreFromMistakes(tajMistakes),
      surahRecited: adopted.surahRecited ?? '',
      fromAyah: adopted.fromAyah ?? '',
      toAyah: adopted.toAyah ?? '',
      nextHomework: adopted.nextHomework ?? '',
      overallNotes: adopted.overallNotes ?? '',
      recommendedLevel: adopted.recommendedLevel ?? 'beginner',
      recommendedTrack: adopted.recommendedTrack ?? (roomProfile?.track || 'memorization'),
      ...(isTrialMode
        ? {
            recommendedPlanKey: adopted.recommendedPlanKey ?? 'private',
            recommendedSessionsPerMonth: adopted.recommendedSessionsPerMonth ?? 8,
            strengths: adopted.strengths ?? '',
            nextMilestone: adopted.nextMilestone ?? '',
          }
        : {}),
      studentRows: mergedRows,
    };
    draftRevisionRef.current = revision;
    draftBaselineRef.current = JSON.stringify(nextPayload);
    setMemorization(nextPayload.memorization);
    setTajweed(nextPayload.tajweed);
    setSurahRecited(nextPayload.surahRecited);
    setFromAyah(nextPayload.fromAyah);
    setToAyah(nextPayload.toAyah);
    setNextHomework(nextPayload.nextHomework);
    setOverallNotes(nextPayload.overallNotes);
    setRecommendedLevel(nextPayload.recommendedLevel);
    setRecommendedTrack(nextPayload.recommendedTrack);
    if (isTrialMode) {
      setRecommendedPlanKey(nextPayload.recommendedPlanKey);
      setRecommendedSessionsPerMonth(nextPayload.recommendedSessionsPerMonth);
      setStrengths(nextPayload.strengths);
      setNextMilestone(nextPayload.nextMilestone);
    }
    setStudentRows(mergedRows);

    const progress = saveProgressRef.current;
    if (savedOnServer) {
      // Same closure-only state as a reload of a serverSaved draft: fields are
      // locked and submit skips attendance/completion/report APIs.
      harvestSavedRef.current = true;
      if (progress) {
        progress.completed = true;
        progress.reportsSaved = true;
        progress.harvestSaved = true;
        progress.attendedStudentIds = undefined;
        if (!progress.busy) setSubmitting(false);
      }
      setHarvestSaved(true);
      setClearPending(false);
      setSaveError('');
    } else if (harvestSavedRef.current) {
      // Rebasing from a reset/rewound storage slot back to an editable draft.
      harvestSavedRef.current = false;
      if (progress) {
        progress.completed = false;
        progress.reportsSaved = false;
        progress.harvestSaved = false;
        progress.attendedStudentIds = undefined;
      }
      setHarvestSaved(false);
      setCompletionConfirmed(false);
      setSaveError('');
      if (progress && !progress.busy) setSubmitting(false);
    }
  }, [memMistakes, tajMistakes, roomProfile?.track, isTrialMode]);

  const refreshDraftFromStorage = useCallback(() => {
    if (!draftKey) return;
    const state = readHarvestDraftState({ userId, sessionId });
    const knownRevision = draftRevisionRef.current || 0;

    if (state.status === 'draft') {
      const storedRevision = state.revision || 0;
      const savedOnServer = state.draft?.serverSaved === true;
      // A differing revision (higher OR lower, e.g. storage was wiped/reset and
      // a fresh tab started rev 1) is authoritative for this slot. A newer
      // serverSaved draft must lock as saved instead of becoming editable.
      if (storedRevision !== knownRevision || (savedOnServer && !harvestSavedRef.current)) {
        applyStoredDraft(state.draft || {}, storedRevision, { savedOnServer });
      }
      return;
    }

    if (state.status === 'cleared') {
      const clearedRevision = state.revision || 0;
      if (clearedRevision !== knownRevision || !harvestSavedRef.current) {
        draftRevisionRef.current = clearedRevision;
        harvestSavedRef.current = true;
        const progress = saveProgressRef.current;
        if (progress) {
          progress.completed = true;
          progress.reportsSaved = true;
          progress.harvestSaved = true;
          progress.clearPending = false;
          if (!progress.busy) setSubmitting(false);
        }
        setHarvestSaved(true);
        setClearPending(false);
        setSaveError('');
      }
      return;
    }

    if (knownRevision !== 0) {
      draftRevisionRef.current = 0;
      draftBaselineRef.current = JSON.stringify(draftPayload);
    }
  }, [draftKey, userId, sessionId, draftPayload, applyStoredDraft]);

  useEffect(() => {
    refreshFromStorageRef.current = refreshDraftFromStorage;
  }, [refreshDraftFromStorage]);

  useEffect(() => {
    if (!draftKey || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }
    const handleStorage = (event) => {
      if (!event) return;
      if (
        event.key !== null &&
        event.key !== undefined &&
        event.key !== draftKey &&
        event.key !== draftTombstoneKey
      ) {
        return;
      }
      refreshFromStorageRef.current?.();
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      if (typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', handleStorage);
      }
    };
  }, [draftKey, draftTombstoneKey]);

  useEffect(() => {
    if (!isOpen || !draftKey || hydratedDraftKey !== draftKey || harvestSaved || clearPending) return;
    const serialized = JSON.stringify(draftPayload);
    if (draftBaselineRef.current === null) {
      draftBaselineRef.current = serialized;
      return;
    }
    if (serialized === draftBaselineRef.current) return;
    const result = commitHarvestDraft({
      userId,
      sessionId,
      draft: draftPayload,
      expectedRevision: draftRevisionRef.current || 0,
    });
    if (result.ok) {
      draftRevisionRef.current = result.revision;
      draftBaselineRef.current = serialized;
    } else if (result.reason === 'stale' || result.reason === 'cleared') {
      refreshFromStorageRef.current?.();
    }
  }, [isOpen, draftKey, hydratedDraftKey, harvestSaved, clearPending, userId, sessionId, draftPayload]);

  if (!isOpen) return null;

  const updateStudentRow = (studentId, patch) => {
    setStudentRows((prev) =>
      prev.map((row) => (row.studentId === studentId ? { ...row, ...patch } : row))
    );
  };

  const handleSubmitHarvest = async (e) => {
    e.preventDefault();
    const progress = saveProgressRef.current;
    if (!sessionId || submitting || progress.busy) return;
    progress.busy = true;
    setSubmitting(true);
    setSaveError('');
    const submitRevision = draftRevisionRef.current || 0;
    let whatsappDeliveryWarning = false;
    try {
      // Room closure already succeeded but the tombstone could not be
      // persisted earlier: retry only the clear, never the APIs or closure.
      if (progress.clearPending) {
        if (draftKey) {
          if (!clearHarvestDraft({ userId, sessionId })) {
            const message = wf.harvestSaveFailed || 'Could not save harvest right now. Please retry';
            setSaveError(message);
            toast.error(message);
            return;
          }
          const clearedState = readHarvestDraftState({ userId, sessionId });
          draftRevisionRef.current = clearedState.revision || draftRevisionRef.current;
        }
        progress.clearPending = false;
        progress.harvestSaved = true;
        if (saveProgressRef.current === progress) {
          setHarvestSaved(true);
          setClearPending(false);
        }
        setSaveError('');
        toast.success(wf.harvestSavedOnlyToast || 'Session harvest saved');
        return;
      }

      if (isMultiStudentMode && !progress.harvestSaved) {
        let attendanceLocked = false;
        if ((isGroupSession || isFamilySession) && !studentRows.length) {
          throw new Error(wf.harvestRosterPending || 'Wait for the student roster before approving harvest');
        }
        if (isGroupSession && !progress.completed) {
          try {
            await api.patch(
              `/api/sessions/${encodeURIComponent(sessionId)}/attendance`,
              { records: studentRows.map((row) => ({ studentId: row.studentId, status: row.attendanceStatus })) },
              { auth: true }
            );
          } catch (error) {
            if (error?.code !== 'GROUP_ATTENDANCE_LOCKED') throw error;
            attendanceLocked = true;
          }
          if (!attendanceLocked && !studentRows.some((row) => row.attendanceStatus === 'attended')) {
            throw new Error(wf.harvestAttendanceRequired || 'Absences saved. A group cannot be completed without at least one pupil attending');
          }
        }

        const attendedRows = studentRows.filter((row) => row.attendanceStatus === 'attended');
        if (isFamilySession && !progress.completed && !attendedRows.length) {
          throw new Error(wf.harvestFamilyAttendanceRequired || 'A family session requires at least one pupil attending');
        }
        const avgMem =
          attendedRows.length > 0
            ? Math.round(
                attendedRows.reduce((acc, r) => acc + Number(r.memorization || 5), 0) /
                  attendedRows.length
              )
            : memorization;
        const avgTaj =
          attendedRows.length > 0
            ? Math.round(
                attendedRows.reduce((acc, r) => acc + Number(r.tajweed || 5), 0) /
                  attendedRows.length
              )
            : tajweed;

        if (!progress.completed) {
          const result = await api.put(
            `/api/sessions/${encodeURIComponent(sessionId)}/complete`,
            {
              evaluation: {
                memorization: avgMem,
                tajweed: avgTaj,
                surahRecited: surahRecited.trim(),
                nextHomework: nextHomework.trim(),
                overallNotes: overallNotes.trim(),
              },
            },
            { auth: true }
          );
          if (isGroupSession && (result?.session?.status !== 'completed' || !Array.isArray(result?.session?.attendance))) {
            throw new Error(wf.harvestAttendanceUnverified || 'Could not verify completed attendance. Please retry');
          }
          progress.completed = true;
          progress.attendedStudentIds = new Set(attendedRows.map((row) => row.studentId));
          if (saveProgressRef.current === progress) setCompletionConfirmed(true);
          if (isGroupSession && Array.isArray(result?.session?.attendance)) {
            progress.attendedStudentIds = new Set(result.session.attendance
              .filter((entry) => entry.status === 'attended')
              .map((entry) => String(entry.student?._id || entry.student)));
            const attendanceChanged = studentRows.some((row) =>
              (row.attendanceStatus === 'attended') !== progress.attendedStudentIds.has(row.studentId)
            );
            if (attendanceChanged) {
              if (saveProgressRef.current === progress) {
                setStudentRows((previous) => previous.map((row) => ({
                  ...row,
                  attendanceStatus: progress.attendedStudentIds.has(row.studentId) ? 'attended' : 'absent',
                })));
              }
              throw new Error(wf.harvestAttendanceRestored || 'Session already completed. Saved attendance restored; review reports and retry saving');
            }
          }
        }

        if ([...progress.attendedStudentIds].some((studentId) =>
          !studentRows.some((row) => row.studentId === studentId)
        )) {
          throw new Error(wf.harvestAttendeesPending || 'Wait for all saved attendees to load before finishing reports');
        }

        const attendedReports = studentRows
          .filter((r) => progress.attendedStudentIds
            ? progress.attendedStudentIds.has(r.studentId)
            : r.attendanceStatus === 'attended')
          .map((r) => ({
            student: r.studentId,
            memorizationScore: Math.min(10, Math.max(2, Number(r.memorization || 5) * 2)),
            tajweedScore: Math.min(10, Math.max(2, Number(r.tajweed || 5) * 2)),
            surahRecited: String(r.surahRecited || surahRecited || '').trim(),
            nextHomework: String(r.nextHomework || nextHomework || '').trim(),
            notes: overallNotes.trim(),
          }));

        if (attendedReports.length > 0 && !progress.reportsSaved) {
          const reportResponse = await api.post(
            `/api/sessions/${encodeURIComponent(sessionId)}/report`,
            { studentReports: attendedReports },
            { auth: true }
          );
          whatsappDeliveryWarning = Array.isArray(reportResponse?.dispatchSummary)
            && reportResponse.dispatchSummary.some((entry) => entry.whatsappDeliveryStatus !== 'sent');
          progress.reportsSaved = true;
        }
      } else if (isTrialMode && !progress.harvestSaved) {
        const trialRes = await api.put(
          `/api/sessions/${encodeURIComponent(sessionId)}/complete`,
          {
            evaluation: {
              memorization,
              tajweed,
              surahRecited: surahRecited.trim(),
              recommendedLevel,
              recommendedTrack,
              recommendedPlanKey,
              recommendedSessionsPerMonth,
              ...(strengths.trim() ? { strengths: strengths.trim() } : {}),
              ...(nextMilestone.trim() ? { nextMilestone: nextMilestone.trim() } : {}),
              overallNotes: overallNotes.trim(),
            },
          },
          { auth: true }
        );
        if (trialRes?.trialReport) {
          setTrialClosingReport(trialRes.trialReport);
        }
      } else if (!progress.harvestSaved) {
        const cleanHw = nextHomework.trim();
        await api.put(
          `/api/sessions/${encodeURIComponent(sessionId)}/complete`,
          {
            evaluation: {
              memorization,
              tajweed,
              surahRecited: surahRecited.trim(),
              ...(fromAyah ? { fromAyah: Number(fromAyah) } : {}),
              ...(toAyah ? { toAyah: Number(toAyah) } : {}),
              nextHomework: cleanHw,
              overallNotes: overallNotes.trim(),
              ...(cleanHw
                ? { assignedHomework: [{ type: 'memorization', description: cleanHw }] }
                : {}),
            },
          },
          { auth: true }
        );
      }

      if (draftKey) {
        const acknowledged = commitHarvestDraft({
          userId,
          sessionId,
          draft: { ...draftPayload, serverSaved: true },
          expectedRevision: submitRevision,
        });
        if (acknowledged.ok) {
          draftRevisionRef.current = acknowledged.revision;
        } else if (acknowledged.reason === 'stale' || acknowledged.reason === 'cleared') {
          // Another tab advanced the draft (or cleared it) while our API calls
          // were in flight. Never mark this tab saved or overwrite the newer
          // content; refresh to the authoritative slot and surface the conflict.
          if (acknowledged.reason === 'stale') {
            progress.completed = false;
            progress.reportsSaved = false;
            progress.attendedStudentIds = undefined;
            progress.harvestSaved = false;
            harvestSavedRef.current = false;
            setHarvestSaved(false);
            setCompletionConfirmed(false);
          }
          if (saveProgressRef.current === progress) {
            refreshFromStorageRef.current?.();
            const message = wf.harvestSaveFailed || 'Could not save harvest right now. Please retry';
            setSaveError(message);
            toast.error(message);
          }
          return;
        }
      }
      if (saveProgressRef.current !== progress) return;
      progress.harvestSaved = true;
      setHarvestSaved(true);
      const ended = await onCompletedInRoom?.();
      if (saveProgressRef.current !== progress) return;
      if (ended === false) {
        const roomEndMessage = wf.harvestRoomEndFailed || 'Harvest saved, but the room could not be ended. Retry ending the room; you are still connected.';
        const message = whatsappDeliveryWarning
          ? `${wf.harvestWhatsAppDeliveryWarning || 'WhatsApp delivery could not be confirmed. Check its status before sending again.'} ${roomEndMessage}`
          : roomEndMessage;
        setSaveError(message);
        toast.error(message);
        return;
      }
      if (draftKey) {
        if (!clearHarvestDraft({ userId, sessionId })) {
          // Room closed but draft cleanup failed. Keep the serverSaved draft
          // and dirty-clear state so the next submit retries only the clear.
          progress.clearPending = true;
          setClearPending(true);
          const message = wf.harvestSaveFailed || 'Could not save harvest right now. Please retry';
          setSaveError(message);
          toast.error(message);
          return;
        }
        progress.clearPending = false;
        setClearPending(false);
        const clearedState = readHarvestDraftState({ userId, sessionId });
        draftRevisionRef.current = clearedState.revision || draftRevisionRef.current;
      }
      if (saveProgressRef.current !== progress) return;
      if (whatsappDeliveryWarning) {
        const message = wf.harvestWhatsAppDeliveryWarning || 'WhatsApp delivery could not be confirmed. Check its status before sending again.';
        setSaveError(message);
        toast.error(message);
      } else {
        toast.success(wf.harvestSavedOnlyToast || 'Session harvest saved');
      }
    } catch (err) {
      if (saveProgressRef.current === progress) {
        const message = err?.message || wf.harvestSaveFailed || 'Could not save harvest right now. Please retry';
        setSaveError(message);
        toast.error(message);
      }
    } finally {
      progress.busy = false;
      if (saveProgressRef.current === progress) setSubmitting(false);
    }
  };

  const renderStarPicker = (value, onChange, label, studentName = '') => (
    <div className="wn-harvest-score-box">
      <span className="text-xs font-bold text-[var(--wn-heading)]">{label}</span>
      <div className="inline-flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((score) => (
          <button
            key={score}
            type="button"
            disabled={submitting}
            onClick={() => onChange(score)}
            className={`wn-harvest-star-btn ${value >= score ? 'is-filled' : ''}`}
            aria-label={`${label}${studentName ? ` — ${studentName}` : ''} ${score}/5`}
            aria-pressed={value === score}
          >
            <Star size={16} fill={value >= score ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div
      ref={dialogRef}
      className="wn-compass-backdrop"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={isTrialMode ? (wf.trialHarvestTitle || 'Trial Placement') : (wf.harvestTitle || 'Session Harvest')}
      dir={resolvedDir}
    >
      <form
        onSubmit={handleSubmitHarvest}
        onClick={(e) => e.stopPropagation()}
        className="wn-compass-panel wn-harvest-panel"
        aria-busy={submitting}
      >
        <div className="wn-compass-head">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="wn-compass-orb" aria-hidden="true">
              <Award size={18} />
            </span>
            <div className="min-w-0">
              <h3 className="wn-compass-title">
                {isTrialMode
                  ? (wf.trialHarvestTitle || 'Trial Assessment & Placement')
                  : (wf.harvestTitle || 'Instant Session Harvest')}
              </h3>
              <p className="wn-compass-sub">
                {wf.harvestSubtitle || 'Auto-filled from live Mushaf pages and marked words'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="wn-compass-close"
            aria-label={t?.common?.close || 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="wn-compass-body">
          <fieldset className="contents" disabled={submitting || harvestSaved || clearPending}>
          {/* A. TRIAL ASSESSMENT MODE */}
          {isTrialMode && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {renderStarPicker(
                  memorization,
                  setMemorization,
                  wf.memorizationScore || 'Memorization'
                )}
                {renderStarPicker(tajweed, setTajweed, wf.tajweedScore || 'Tajweed')}
              </div>

              <div>
                <div className="wn-compass-label">
                  {wf.recommendedLevelLabel || 'Recommended Level'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['beginner', 'intermediate', 'advanced', 'ijazah'].map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      disabled={submitting}
                      onClick={() => setRecommendedLevel(lvl)}
                      className={`wn-compass-pill ${recommendedLevel === lvl ? 'is-selected' : ''}`}
                      aria-pressed={recommendedLevel === lvl}
                    >
                      <span>{wf.levels?.[lvl] || lvl}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="wn-compass-label">
                  {wf.recommendedTrackLabel || 'Recommended Track'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['memorization', 'tajweed_ijazah', 'kids_foundation'].map((trk) => (
                    <button
                      key={trk}
                      type="button"
                      disabled={submitting}
                      onClick={() => setRecommendedTrack(trk)}
                      className={`wn-compass-pill ${recommendedTrack === trk ? 'is-selected' : ''}`}
                      aria-pressed={recommendedTrack === trk}
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{wf.tracks?.[trk] || trk}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <div className="wn-compass-label">
                    {isRTL ? 'الباقة المقترحة للاشتراك' : 'Recommended Plan'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      ['private', isRTL ? 'فردية 30د' : 'Private 30m'],
                      ['private_intensive', isRTL ? 'مكثّفة 60د / إجازة' : 'Intensive 60m'],
                      ['mini', isRTL ? 'إخوة (2–3)' : 'Siblings'],
                      ['focused', isRTL ? 'جماعية (3–5)' : 'Focused Group'],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setRecommendedPlanKey(key);
                          if (!key.startsWith('private') && recommendedSessionsPerMonth === 4) {
                            setRecommendedSessionsPerMonth(8);
                          }
                        }}
                        className={`wn-compass-pill ${recommendedPlanKey === key ? 'is-selected' : ''}`}
                        aria-pressed={recommendedPlanKey === key}
                      >
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="wn-compass-label">
                    {isRTL ? 'عدد الحصص شهرياً' : 'Monthly Sessions'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(recommendedPlanKey.startsWith('private') ? [4, 8, 12, 24] : [8, 12, 24]).map((pack) => (
                      <button
                        key={pack}
                        type="button"
                        disabled={submitting}
                        onClick={() => setRecommendedSessionsPerMonth(pack)}
                        className={`wn-compass-pill ${recommendedSessionsPerMonth === pack ? 'is-selected' : ''}`}
                        aria-pressed={recommendedSessionsPerMonth === pack}
                      >
                        <span>{isRTL ? `${pack} حصص` : `${pack} sessions`}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="wn-compass-label block" htmlFor="wn-harvest-strengths">
                    {isRTL ? 'أبرز نقاط تميّز الطالب' : 'Observed Strengths'}
                  </label>
                  <input
                    id="wn-harvest-strengths"
                    type="text"
                    maxLength={400}
                    disabled={submitting}
                    value={strengths}
                    onChange={(e) => setStrengths(e.target.value)}
                    placeholder={isRTL ? 'مثال: صوت هادئ، تركيز وسرعة حفظ' : 'e.g. Calm tone, quick memorization'}
                    className="wn-harvest-input"
                  />
                </div>
                <div>
                  <label className="wn-compass-label block" htmlFor="wn-harvest-milestone">
                    {isRTL ? 'هدف أول 30 يوماً' : 'First 30-Day Goal'}
                  </label>
                  <input
                    id="wn-harvest-milestone"
                    type="text"
                    maxLength={300}
                    disabled={submitting}
                    value={nextMilestone}
                    onChange={(e) => setNextMilestone(e.target.value)}
                    placeholder={isRTL ? 'مثال: إتمام جزء عمّ مع ضبط المدود' : 'e.g. Complete Juz Amma with Tajweed'}
                    className="wn-harvest-input"
                  />
                </div>
              </div>

              <div>
                <label className="wn-compass-label block" htmlFor="wn-harvest-notes">
                  {wf.notesLabel || 'Tutor Notes for Student & Guardian'}
                </label>
                <textarea
                  id="wn-harvest-notes"
                  rows={2}
                  disabled={submitting}
                  value={overallNotes}
                  onChange={(e) => setOverallNotes(e.target.value)}
                  className="wn-harvest-input"
                />
              </div>
            </>
          )}

          {/* B. MULTI-STUDENT / FAMILY SIBLINGS MODE */}
          {isMultiStudentMode && (
            <>
              <div className="flex flex-col gap-2.5 max-h-[42dvh] overflow-y-auto">
                {studentRows.map((row) => (
                  <div key={row.studentId} className="wn-harvest-student-card">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <span className="font-extrabold text-xs text-[var(--wn-heading)]">
                        {row.name}
                      </span>
                      {isMultiStudentMode && (
                        <button
                          type="button"
                          disabled={submitting || completionConfirmed}
                          onClick={() =>
                            updateStudentRow(row.studentId, {
                              attendanceStatus:
                                row.attendanceStatus === 'attended' ? 'absent' : 'attended',
                            })
                          }
                          className={`wn-compass-pill ${
                            row.attendanceStatus === 'attended' ? 'is-selected' : 'is-danger'
                          }`}
                          aria-label={`${row.name}: ${row.attendanceStatus === 'attended' ? (wf.attendedPill || 'Attended') : (wf.absentPill || 'Absent')}`}
                          aria-pressed={row.attendanceStatus === 'attended'}
                        >
                          <span>
                            {row.attendanceStatus === 'attended'
                              ? (wf.attendedPill || 'Attended ✓')
                              : (wf.absentPill || 'Absent')}
                          </span>
                        </button>
                      )}
                    </div>

                    {row.attendanceStatus === 'attended' && (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                          {renderStarPicker(
                            row.memorization,
                            (val) => updateStudentRow(row.studentId, { memorization: val }),
                            wf.memorizationScore || 'Hifz',
                            row.name
                          )}
                          {renderStarPicker(
                            row.tajweed,
                            (val) => updateStudentRow(row.studentId, { tajweed: val }),
                            wf.tajweedScore || 'Tajweed',
                            row.name
                          )}
                        </div>
                        <input
                          type="text"
                          value={row.nextHomework}
                          disabled={submitting}
                          onChange={(e) =>
                            updateStudentRow(row.studentId, { nextHomework: e.target.value })
                          }
                          placeholder={wf.nextHomeworkLabel || 'Next homework'}
                          aria-label={`${wf.nextHomeworkLabel || 'Next homework'} — ${row.name}`}
                          className="wn-harvest-input"
                        />
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <label className="wn-compass-label block" htmlFor="wn-harvest-group-notes">
                  {wf.notesLabel || 'Circle Summary Note'}
                </label>
                <input
                  id="wn-harvest-group-notes"
                  type="text"
                  value={overallNotes}
                  disabled={submitting}
                  onChange={(e) => setOverallNotes(e.target.value)}
                  className="wn-harvest-input"
                />
              </div>
            </>
          )}

          {/* C. 1-ON-1 PRIVATE / INTENSIVE MODE */}
          {!isTrialMode && !isMultiStudentMode && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {renderStarPicker(
                  memorization,
                  setMemorization,
                  wf.memorizationScore || 'Memorization'
                )}
                {renderStarPicker(tajweed, setTajweed, wf.tajweedScore || 'Tajweed')}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-3 sm:col-span-1">
                  <label className="wn-compass-label block" htmlFor="wn-harvest-surah">
                    {wf.surahLabel || 'Surah'}
                  </label>
                  <input
                    id="wn-harvest-surah"
                    type="text"
                    value={surahRecited}
                    disabled={submitting}
                    onChange={(e) => setSurahRecited(e.target.value)}
                    className="wn-harvest-input"
                  />
                </div>
                <div>
                  <label className="wn-compass-label block" htmlFor="wn-harvest-from">
                    {wf.fromAyahLabel || 'From Ayah'}
                  </label>
                  <input
                    id="wn-harvest-from"
                    type="number"
                    disabled={submitting}
                    min="1"
                    value={fromAyah}
                    onChange={(e) => setFromAyah(e.target.value)}
                    className="wn-harvest-input"
                  />
                </div>
                <div>
                  <label className="wn-compass-label block" htmlFor="wn-harvest-to">
                    {wf.toAyahLabel || 'To Ayah'}
                  </label>
                  <input
                    id="wn-harvest-to"
                    type="number"
                    disabled={submitting}
                    min="1"
                    value={toAyah}
                    onChange={(e) => setToAyah(e.target.value)}
                    className="wn-harvest-input"
                  />
                </div>
              </div>

              <div>
                <label className="wn-compass-label block" htmlFor="wn-harvest-hw">
                  {wf.nextHomeworkLabel || 'Next Session Homework'}
                </label>
                <input
                  id="wn-harvest-hw"
                  type="text"
                  value={nextHomework}
                  disabled={submitting}
                  onChange={(e) => setNextHomework(e.target.value)}
                  className="wn-harvest-input"
                />
              </div>

              <div>
                <label className="wn-compass-label block" htmlFor="wn-harvest-1on1-notes">
                  {wf.notesLabel || 'Encouragement & Notes'}
                </label>
                <textarea
                  id="wn-harvest-1on1-notes"
                  rows={2}
                  value={overallNotes}
                  disabled={submitting}
                  onChange={(e) => setOverallNotes(e.target.value)}
                  className="wn-harvest-input"
                />
              </div>
            </>
          )}

          </fieldset>

          {harvestSaved && !clearPending && (
            <div role="status" className="space-y-2">
              <p className="wn-compass-sub">
                {wf.harvestSavedOnlyToast || 'Session harvest saved'}
              </p>
              {isTrialMode && trialClosingReport?.reportUrl ? (
                <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--wn-badge-emerald-text)]">
                    {isRTL
                      ? 'تم تجهيز تقرير التقييم ورابط الاشتراك الفوري لولي الأمر'
                      : 'Trial report & direct checkout link ready'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                          navigator.clipboard.writeText(trialClosingReport.reportUrl).then(() => {
                            toast.success(isRTL ? 'تم نسخ رابط التقرير والاشتراك' : 'Report & checkout link copied');
                          }).catch(() => {});
                        }
                      }}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 font-bold text-[var(--wn-heading)]"
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>{isRTL ? 'نسخ رابط الاشتراك' : 'Copy Link'}</span>
                    </button>
                    {trialClosingReport.whatsappSummary ? (
                      <a
                        href={`https://api.whatsapp.com/send?text=${encodeURIComponent(trialClosingReport.whatsappSummary)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-[var(--wn-emerald)] px-2.5 font-bold text-[var(--wn-text-inverse)] no-underline"
                      >
                        <MessageCircle size={13} aria-hidden="true" />
                        <span>{isRTL ? 'مشاركة على واتساب' : 'Share on WhatsApp'}</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          )}
          {!harvestSaved && completionConfirmed && isMultiStudentMode && (
            <p role="status" className="wn-compass-sub">
              {wf.harvestReportsPending || 'Session completed. Retry saving to finish reports; the approved attendee list is locked.'}
            </p>
          )}
          {saveError && <p role="alert" className="wn-compass-sub">{saveError}</p>}

          {/* Footer Actions */}
          <div className="wn-harvest-footer">
            <button
              type="button"
              disabled={submitting}
              onClick={handleClose}
              className="wn-compass-pill"
            >
              <span>{wf.stayInRoomBtn || 'Stay in room'}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {onSkipAndEnd && !harvestSaved && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onSkipAndEnd}
                  className="wn-compass-end-btn min-h-[44px]"
                >
                  <PhoneOff size={14} aria-hidden="true" />
                  <span>{wf.skipHarvestEndBtn || 'End & evaluate later'}</span>
                </button>
              )}

              <button
                type="submit"
                disabled={submitting || !sessionId}
                className="wn-harvest-submit-btn"
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>
                  {submitting
                    ? (wf.submittingHarvest || 'Saving…')
                    : harvestSaved
                      ? (wf.endSessionBtn || 'End session')
                      : completionConfirmed && isMultiStudentMode
                      ? (wf.retryHarvestReportsBtn || 'Retry Reports & End Session')
                      : (wf.submitHarvestBtn || 'Approve Harvest & End Session')}
                </span>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
