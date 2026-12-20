import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  PenTool,
  Eraser,
  RotateCcw,
  Download,
  Lock,
  Users,
  UserCheck,
  Sparkles,
  BookOpen,
  SplitSquareHorizontal,
  Award,
  Eye,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  DEFAULT_WHITEBOARD_AYAH_AR,
  DEFAULT_TRACING_LETTER_AR,
  fmtTpl,
} from './classroomQuranContent';
import {
  TAJWEED_PENS,
  PEN_COLOR_MAP,
  HARAKAT_STAMPS,
  TRACING_LETTERS,
  stripArabicTashkeel,
  splitIntoArabicSyllables,
  simplifyPointsToSvgPath,
  createClientStrokeId,
  exportSvgBoardAsPng,
} from './whiteboardUtils';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from './classroomActionError';

const PEN_FALLBACK_EN = {
  emerald: 'Teaching Pen',
  madd: '🔴 Madd',
  ghunnah: '🟢 Ghunnah & Ikhfa',
  qalqalah: '🔵 Qalqalah & Tafkheem',
  silent: '⚪ Silent letters',
  laser: '✨ Laser (3s)',
};

const STAMP_FALLBACK_EN = {
  fatha: 'Fatha',
  kasra: 'Kasra',
  damma: 'Damma',
  sukoon: 'Quranic Sukoon',
  shadda: 'Shadda',
  madd: 'Madd sign',
  iqlab: 'Iqlab Meem',
  tanween: 'Tanween',
};

function BoardSvgSurface({
  svgRef = null,
  mode = 'ayah',
  ayahText = '',
  compareText = '',
  stripTashkeel = false,
  syllableMode = false,
  tracingLetter = DEFAULT_TRACING_LETTER_AR,
  strokes = [],
  stamps = [],
  draftPath = '',
  draftColorKey = 'emerald',
  canDraw = false,
  activeTool = 'pen',
  wb = {},
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onRemoveStamp,
}) {
  const displayAyah = stripTashkeel ? stripArabicTashkeel(ayahText) : ayahText;
  const displayCompare = stripTashkeel ? stripArabicTashkeel(compareText) : compareText;
  const syllables = syllableMode && ayahText ? splitIntoArabicSyllables(ayahText) : [];

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 1000 600"
      className={`w-full h-full select-none touch-none rounded-2xl border-2 border-[var(--wn-border-strong)] bg-[var(--wn-bg)] shadow-inner ${
        canDraw ? 'cursor-crosshair' : 'cursor-default'
      }`}
      onPointerDown={canDraw ? onPointerDown : undefined}
      onPointerMove={canDraw ? onPointerMove : undefined}
      onPointerUp={canDraw ? onPointerUp : undefined}
      onPointerCancel={canDraw ? onPointerUp : undefined}
    >
      {/* Quranic slate frame & baseline */}
      <rect x="14" y="14" width="972" height="572" rx="18" fill="none" stroke="var(--wn-border)" strokeWidth="2" />
      <line x1="60" y1="340" x2="940" y2="340" stroke="var(--wn-border-strong)" strokeWidth="2" strokeDasharray="10 8" />
      <line x1="60" y1="450" x2="940" y2="450" stroke="var(--wn-border)" strokeWidth="1" strokeDasharray="6 8" />

      {/* Mode 2: Dotted letter tracing for kids */}
      {mode === 'tracing' && !syllableMode && (
        <g>
          <text
            x="500"
            y="345"
            textAnchor="middle"
            fontSize="240"
            fontFamily="Amiri, serif"
            fill="none"
            stroke="var(--wn-border-strong)"
            strokeWidth="5"
            strokeDasharray="10 10"
          >
            {tracingLetter}
          </text>
          <text
            x="500"
            y="345"
            textAnchor="middle"
            fontSize="240"
            fontFamily="Amiri, serif"
            fill="var(--wn-gold-soft)"
            opacity="0.45"
          >
            {tracingLetter}
          </text>
          <text x="500" y="90" textAnchor="middle" fontSize="22" fontWeight="bold" fill="var(--wn-text-secondary)">
            {fmtTpl(
              wb.tracingInstruction || 'Trace over the dots with your finger or pen to write letter «{letter}»',
              { letter: tracingLetter }
            )}
          </text>
        </g>
      )}

      {/* Visual phonetic syllable cards */}
      {syllableMode && syllables.length > 0 && (
        <g>
          <text x="500" y="95" textAnchor="middle" fontSize="22" fontWeight="bold" fill="var(--wn-heading)">
            {wb.syllablesInstruction || 'Phonetic syllables for fluent reading (read each card as one unit):'}
          </text>
          {syllables.slice(0, 8).map((syl, idx) => {
            const count = Math.min(8, syllables.length);
            const boxW = 104;
            const gap = 14;
            const totalW = count * boxW + (count - 1) * gap;
            const startRightX = 500 + totalW / 2 - boxW;
            const x = startRightX - idx * (boxW + gap);
            return (
              <g key={`${syl}-${idx}`}>
                <rect
                  x={x}
                  y="215"
                  width={boxW}
                  height="110"
                  rx="16"
                  fill="var(--wn-surface)"
                  stroke="var(--wn-emerald)"
                  strokeWidth="3"
                />
                <text
                  x={x + boxW / 2}
                  y="285"
                  textAnchor="middle"
                  fontSize="44"
                  fontFamily="Amiri, serif"
                  fontWeight="bold"
                  fill="var(--wn-heading)"
                >
                  {syl}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* Mode 1 or 3: Verse text or Mutashabihat side-by-side comparison */}
      {mode !== 'tracing' && !syllableMode && displayAyah && (
        compareText ? (
          <g>
            <line x1="500" y1="60" x2="500" y2="540" stroke="var(--wn-gold)" strokeWidth="3" strokeDasharray="8 6" />
            <text x="745" y="95" textAnchor="middle" fontSize="20" fontWeight="bold" fill="var(--wn-badge-gold-text)">
              {wb.firstPassageLabel || 'First Passage'}
            </text>
            <text
              x="745"
              y="290"
              textAnchor="middle"
              fontSize="42"
              fontFamily="Amiri, serif"
              fontWeight="bold"
              fill="var(--wn-heading)"
            >
              {displayAyah.slice(0, 42)}
            </text>
            <text x="255" y="95" textAnchor="middle" fontSize="20" fontWeight="bold" fill="var(--wn-badge-gold-text)">
              {wb.similarPassageLabel || 'Similar Passage'}
            </text>
            <text
              x="255"
              y="290"
              textAnchor="middle"
              fontSize="42"
              fontFamily="Amiri, serif"
              fontWeight="bold"
              fill="var(--wn-heading)"
            >
              {displayCompare.slice(0, 42)}
            </text>
          </g>
        ) : (
          <text
            x="500"
            y="315"
            textAnchor="middle"
            fontSize={displayAyah.length > 35 ? '44' : '68'}
            fontFamily="Amiri, serif"
            fontWeight="bold"
            fill="var(--wn-heading)"
          >
            {displayAyah.slice(0, 68)}
          </text>
        )
      )}

      {/* Vector strokes */}
      {strokes.map((st) => (
        <path
          key={st.id}
          d={st.d}
          fill="none"
          stroke={PEN_COLOR_MAP[st.colorKey] || 'var(--wn-emerald)'}
          strokeWidth={st.width || 4}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={st.colorKey === 'laser' ? 0.85 : 0.92}
        />
      ))}

      {/* Live 60fps draft path */}
      {draftPath && (
        <path
          d={draftPath}
          fill="none"
          stroke={PEN_COLOR_MAP[draftColorKey] || 'var(--wn-emerald)'}
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {/* Harakat & Tajweed stamps */}
      {stamps.map((sp) => (
        <g
          key={sp.id}
          onClick={(e) => {
            if (canDraw && activeTool === 'eraser' && onRemoveStamp) {
              e.stopPropagation();
              onRemoveStamp(sp.id);
            }
          }}
          className={canDraw && activeTool === 'eraser' ? 'cursor-pointer' : undefined}
        >
          <circle cx={sp.x} cy={sp.y - 12} r="24" fill="var(--wn-gold-soft)" opacity="0.55" />
          <text
            x={sp.x}
            y={sp.y}
            textAnchor="middle"
            fontSize="54"
            fontFamily="Amiri, serif"
            fontWeight="bold"
            fill={PEN_COLOR_MAP[sp.colorKey] || 'var(--wn-danger)'}
          >
            {sp.glyph}
          </text>
        </g>
      ))}
    </svg>
  );
}

/**
 * Smart Interactive Quran Whiteboard — localized across all 9 locales.
 */
export default function SmartQuranWhiteboard({
  isTeacher = false,
  isObserver = false,
  currentUserId = '',
  rosterStudents = [],
  whiteboardState = {},
  onHostUpdateWhiteboard,
  onStudentWhiteboardAction,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const wb = t.live?.whiteboard || {};
  const roomLabels = useMemo(() => t.live?.room || {}, [t]);
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const studentFallback = wb.studentFallback || t.live?.circle?.studentFallback || 'Student';

  const [activeTool, setActiveTool] = useState('pen'); // 'pen' | 'stamp' | 'eraser'
  const [selectedPen, setSelectedPen] = useState('emerald');
  const [selectedStamp, setSelectedStamp] = useState(HARAKAT_STAMPS[0]);
  const [customInput, setCustomInput] = useState('');
  const [compareInput, setCompareInput] = useState('');
  const [showCompareEditor, setShowCompareEditor] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [draftPath, setDraftPath] = useState('');
  const [nowCutoff, setNowCutoff] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [actionFailure, setActionFailure] = useState(null);

  const svgRef = useRef(null);
  const drawingPointsRef = useRef([]);
  const isDrawingRef = useRef(false);

  const mode = whiteboardState?.mode || 'ayah';
  const permission = whiteboardState?.permission || 'teacher_only';
  const boardsFrozen = Boolean(whiteboardState?.boardsFrozen);
  const delegatedStudentId = whiteboardState?.delegatedStudentId || '';
  const featuredStudentId = whiteboardState?.featuredStudentId || '';
  const ayahText = whiteboardState?.ayahText || DEFAULT_WHITEBOARD_AYAH_AR;
  const compareText = whiteboardState?.compareText || '';
  const stripTashkeel = Boolean(whiteboardState?.stripTashkeel);
  const syllableMode = Boolean(whiteboardState?.syllableMode);
  const tracingLetter = whiteboardState?.tracingLetter || DEFAULT_TRACING_LETTER_AR;
  const serverStrokes = Array.isArray(whiteboardState?.strokes) ? whiteboardState.strokes : [];
  const filterUnexpiredStrokes = (list) =>
    nowCutoff > 0 ? list.filter((s) => !s.expiresAt || s.expiresAt > nowCutoff) : list;

  const rawStrokes = filterUnexpiredStrokes(serverStrokes);
  const mainStamps = Array.isArray(whiteboardState?.stamps) ? whiteboardState.stamps : [];
  const studentBoardsMap = whiteboardState?.studentBoards || {};

  const isMiniBoardStudentView = !isTeacher && !isObserver && permission === 'all_miniboards' && !featuredStudentId;
  const myMiniBoard = studentBoardsMap[String(currentUserId)] || { strokes: [], stamps: [], badge: '' };
  const featuredBoard = featuredStudentId ? studentBoardsMap[featuredStudentId] : null;

  useEffect(() => {
    const candidateStrokes = [
      ...(Array.isArray(whiteboardState?.strokes) ? whiteboardState.strokes : []),
      ...(Array.isArray(featuredBoard?.strokes) ? featuredBoard.strokes : []),
    ];
    const now = Date.now();
    const activeExpiries = candidateStrokes
      .map((s) => Number(s?.expiresAt) || 0)
      .filter((exp) => exp > 0 && (nowCutoff === 0 || exp > nowCutoff));

    if (activeExpiries.length === 0) return undefined;

    const earliestExpiry = Math.min(...activeExpiries);
    const delayMs = Math.max(80, earliestExpiry - now + 60);
    const timer = setTimeout(() => {
      setNowCutoff(Date.now());
    }, delayMs);
    return () => clearTimeout(timer);
  }, [whiteboardState?.strokes, featuredBoard?.strokes, nowCutoff]);

  const canDrawOnActiveSurface =
    !isObserver &&
    (isTeacher ||
      (!boardsFrozen &&
        ((permission === 'delegated' && String(currentUserId) === String(delegatedStudentId)) ||
          isMiniBoardStudentView)));

  const activeStrokes = featuredBoard
    ? filterUnexpiredStrokes(featuredBoard.strokes || [])
    : isMiniBoardStudentView
      ? filterUnexpiredStrokes(myMiniBoard.strokes || [])
      : rawStrokes;

  const activeStamps = featuredBoard
    ? featuredBoard.stamps || []
    : isMiniBoardStudentView
      ? myMiniBoard.stamps || []
      : mainStamps;

  const getSvgCoords = (e) => {
    const svg = svgRef.current;
    if (!svg) return { x: 500, y: 300 };
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 1000;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 600;
    return {
      x: Math.max(15, Math.min(985, x)),
      y: Math.max(15, Math.min(585, y)),
    };
  };

  const emitAction = useCallback(
    async (payload) => {
      const invoke = isTeacher ? onHostUpdateWhiteboard : onStudentWhiteboardAction;
      if (typeof invoke !== 'function') return { ok: false, error: null };
      const targetsFeaturedBoard =
        isTeacher &&
        Boolean(featuredStudentId) &&
        !('featuredStudentId' in payload) &&
        !('clearStudentBoards' in payload);
      const requestPayload = targetsFeaturedBoard
        ? {
            ...payload,
            targetStudentBoardId: featuredStudentId,
            targetStudentName: featuredBoard?.studentName || studentFallback,
          }
        : payload;
      setPendingCount((count) => count + 1);
      try {
        const result = await invoke(requestPayload);
        if (result && result.ok === false) {
          const info = normalizeClassroomActionError(
            result.error || {},
            'Could not save the whiteboard change.'
          );
          const message = classroomActionErrorMessage(
            info,
            roomLabels,
            roomLabels.actionFailed || 'Could not save the whiteboard change.'
          );
          // Appends/undo are not idempotent: after a 409 conflict or an ambiguous
          // network failure the tutor must reapply explicitly on the fresh board.
          const canRetry = info.autoRetryable !== false && !info.statusUnknown;
          setActionFailure({ message, payload: requestPayload, error: info, canRetry });
          return result;
        }
        setActionFailure((previous) =>
          previous && JSON.stringify(previous.payload) === JSON.stringify(requestPayload)
            ? null
            : previous
        );
        return result || { ok: true };
      } catch (error) {
        const info = normalizeClassroomActionError(error, 'Could not save the whiteboard change.');
        const message = classroomActionErrorMessage(
          info,
          roomLabels,
          roomLabels.actionFailed || 'Could not save the whiteboard change.'
        );
        const canRetry = info.autoRetryable !== false && !info.statusUnknown;
        setActionFailure({ message, payload: requestPayload, error: info, canRetry });
        return { ok: false, error: info };
      } finally {
        setPendingCount((count) => Math.max(0, count - 1));
      }
    },
    [
      isTeacher,
      onHostUpdateWhiteboard,
      onStudentWhiteboardAction,
      featuredStudentId,
      featuredBoard?.studentName,
      studentFallback,
      roomLabels,
    ]
  );

  const handlePointerDown = (e) => {
    if (!canDrawOnActiveSurface) return;
    const pt = getSvgCoords(e);

    if (activeTool === 'stamp') {
      emitAction({
        addStamp: {
          id: createClientStrokeId('sp'),
          glyph: selectedStamp.glyph,
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          colorKey: selectedPen === 'laser' ? 'madd' : selectedPen,
        },
      });
      return;
    }

    if (activeTool !== 'pen') return;

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    isDrawingRef.current = true;
    drawingPointsRef.current = [pt];
    setDraftPath(`M${Math.round(pt.x)} ${Math.round(pt.y)}`);
  };

  const handlePointerMove = (e) => {
    if (!isDrawingRef.current || activeTool !== 'pen') return;
    const pt = getSvgCoords(e);
    drawingPointsRef.current.push(pt);
    setDraftPath(simplifyPointsToSvgPath(drawingPointsRef.current, 4));
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const simplifiedD = simplifyPointsToSvgPath(drawingPointsRef.current, 6);
    drawingPointsRef.current = [];
    setDraftPath('');

    if (!simplifiedD) return;
    const penConfig = TAJWEED_PENS.find((p) => p.id === selectedPen) || TAJWEED_PENS[0];
    emitAction({
      addStroke: {
        id: createClientStrokeId('st'),
        colorKey: penConfig.id,
        width: penConfig.width,
        d: simplifiedD,
      },
    });
  };

  const studentBoardsList = Object.values(studentBoardsMap);

  return (
    <div
      className="w-full h-full flex flex-col gap-2.5 p-2 md:p-3 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] overflow-y-auto"
      dir={resolvedDir}
    >
      {/* Top bar: 3 modes + pinned mobile toggle for secondary controls */}
      <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2 flex flex-wrap items-center justify-between gap-1.5 shadow-xs shrink-0">
        <div className="flex items-center gap-1.5 w-full md:w-auto min-w-0">
          <div className="flex flex-nowrap overflow-x-auto items-center gap-1.5 flex-1 min-w-0">
            {[
              { id: 'ayah', icon: BookOpen, label: wb.modeAyah || '1. Verse & Tajweed Analysis' },
              { id: 'tracing', icon: Sparkles, label: wb.modeTracing || '2. Kids Tracing & Syllables' },
              { id: 'miniboards', icon: Users, label: wb.modeMiniboards || '3. Individual Student Boards' },
            ].map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={!isTeacher}
                  onClick={() =>
                    emitAction({
                      mode: m.id,
                      ...(m.id === 'miniboards' ? { permission: 'all_miniboards', featuredStudentId: '' } : {}),
                    })
                  }
                  className={`min-h-[36px] md:min-h-[40px] px-2.5 md:px-3 py-1 rounded-xl text-[11px] md:text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition cursor-pointer disabled:cursor-default ${
                    active
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                      : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
                  }`}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
          {isTeacher && (
            <button
              type="button"
              onClick={() => setMobileToolsOpen((v) => !v)}
              aria-label={wb.moreToolsAria || 'More whiteboard tools'}
              className={`md:hidden min-w-[38px] min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-bold border shrink-0 whitespace-nowrap cursor-pointer ${
                mobileToolsOpen
                  ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                  : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-heading)]'
              }`}
              aria-expanded={mobileToolsOpen}
            >
              {mobileToolsOpen ? '▲' : '⚙️'}
            </button>
          )}
        </div>

        <div className={`${mobileToolsOpen ? 'flex' : 'hidden md:flex'} flex-wrap items-center gap-1.5`}>
          {isTeacher && (
            <>
              <button
                type="button"
                onClick={() => emitAction({ permission: 'teacher_only', featuredStudentId: '' })}
                className={`min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 border cursor-pointer ${
                  permission === 'teacher_only'
                    ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                    : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                }`}
              >
                <Lock size={13} aria-hidden="true" />
                <span>{wb.teacherOnlyBtn || 'Tutor only'}</span>
              </button>

              {rosterStudents.length > 0 && (
                <select
                  aria-label={wb.delegateStudentAria || 'Delegate a student to draw'}
                  value={permission === 'delegated' ? delegatedStudentId : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      emitAction({
                        permission: 'teacher_only',
                        delegatedStudentId: '',
                        delegatedStudentName: '',
                      });
                    } else {
                      const st = rosterStudents.find(
                        (r) => String(r.userId || String(r.id || '').replace('student:', '')) === val
                      );
                      emitAction({
                        permission: 'delegated',
                        delegatedStudentId: val,
                        delegatedStudentName: st?.name || studentFallback,
                        featuredStudentId: '',
                      });
                    }
                  }}
                  className="min-h-[38px] px-2 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold"
                >
                  <option value="">{wb.delegatePlaceholder || '🎯 Delegate student…'}</option>
                  {rosterStudents.map((st) => {
                    const cleanUid = st.userId || String(st.id || '').replace('student:', '');
                    return (
                      <option key={cleanUid} value={cleanUid}>
                        {fmtTpl(wb.delegateOption || 'Delegate: {name}', { name: st.name })}
                      </option>
                    );
                  })}
                </select>
              )}

              <button
                type="button"
                onClick={() =>
                  emitAction({ mode: 'miniboards', permission: 'all_miniboards', featuredStudentId: '' })
                }
                className={`min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 border cursor-pointer ${
                  permission === 'all_miniboards'
                    ? 'bg-[var(--wn-emerald)] border-[var(--wn-emerald)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                }`}
              >
                <UserCheck size={13} aria-hidden="true" />
                <span>{wb.boardPerStudentBtn || 'Board per student'}</span>
              </button>

              {permission !== 'teacher_only' && (
                <button
                  type="button"
                  onClick={() => emitAction({ boardsFrozen: !boardsFrozen })}
                  className={`min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                    boardsFrozen
                      ? 'bg-[var(--wn-danger-soft)] border-[var(--wn-danger)] text-[var(--wn-text-danger)]'
                      : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                  }`}
                >
                  {boardsFrozen
                    ? (wb.unfreezeBoardsBtn || '❄️ Boards frozen (Unfreeze)')
                    : (wb.freezeBoardsBtn || '❄️ Freeze student boards')}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => exportSvgBoardAsPng(svgRef.current, `wahy-board-${mode}.png`)}
            className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[var(--wn-surface-soft)] hover:bg-[var(--wn-emerald-soft)] border border-[var(--wn-border)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            title={wb.saveImageTitle || 'Save current whiteboard as a PNG review card'}
          >
            <Download size={13} aria-hidden="true" />
            <span>{wb.saveImageBtn || 'Save PNG'}</span>
          </button>
        </div>
      </div>

      {/* Host mode tools — collapsible on mobile so the drawing canvas stays immediately visible */}
      {isTeacher && (
        <div className={`${mobileToolsOpen ? 'block' : 'hidden md:block'} rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2.5 space-y-2 shrink-0`}>
          {mode !== 'tracing' ? (
            <div className="flex flex-wrap items-center gap-2">
              <form
                className="flex items-center gap-1.5 flex-1 min-w-[220px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customInput.trim()) {
                    emitAction({ ayahText: customInput.trim(), clearMainBoard: false });
                    setCustomInput('');
                  }
                }}
              >
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder={wb.ayahInputPlaceholder || 'Type a word or verse to display on the board…'}
                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-serif"
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-3 rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold cursor-pointer"
                >
                  {wb.displayOnBoardBtn || 'Show on board'}
                </button>
              </form>

              <button
                type="button"
                onClick={() => emitAction({ stripTashkeel: !stripTashkeel })}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                  stripTashkeel
                    ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                    : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                }`}
              >
                {stripTashkeel
                  ? (wb.showTashkeelBtn || 'Show original Tashkeel')
                  : (wb.hideTashkeelQuizBtn || 'Quiz student (Hide Tashkeel)')}
              </button>

              <button
                type="button"
                onClick={() => emitAction({ syllableMode: !syllableMode })}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                  syllableMode
                    ? 'bg-[var(--wn-emerald)] border-[var(--wn-emerald)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                }`}
              >
                {syllableMode
                  ? (wb.mergeWordBtn || 'Merge word')
                  : (wb.splitSyllablesBtn || '✂️ Split into syllables')}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (compareText) {
                    emitAction({ compareText: '' });
                    setShowCompareEditor(false);
                  } else {
                    setShowCompareEditor((v) => !v);
                  }
                }}
                className="min-h-[38px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <SplitSquareHorizontal size={13} aria-hidden="true" />
                <span>
                  {compareText
                    ? (wb.cancelCompareBtn || 'Cancel comparison')
                    : (wb.compareMutashabihatBtn || 'Compare Mutashabihat')}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-[var(--wn-text-secondary)] me-1">
                {wb.chooseTracingLetterLabel || 'Choose dotted letter for child:'}
              </span>
              {TRACING_LETTERS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => emitAction({ tracingLetter: ch, syllableMode: false, clearMainBoard: true })}
                  className={`min-w-[36px] min-h-[36px] rounded-lg font-serif text-base font-bold border cursor-pointer ${
                    tracingLetter === ch
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                  }`}
                >
                  {ch}
                </button>
              ))}
              <button
                type="button"
                onClick={() => emitAction({ syllableMode: !syllableMode })}
                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)] text-xs font-bold cursor-pointer ms-auto"
              >
                {syllableMode
                  ? (wb.backToTracingBtn || 'Back to letter tracing')
                  : (wb.syllableCardsBtn || '✂️ Syllable cards')}
              </button>
            </div>
          )}

          {showCompareEditor && (
            <form
              className="flex items-center gap-2 pt-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (compareInput.trim()) {
                  emitAction({ compareText: compareInput.trim() });
                  setShowCompareEditor(false);
                }
              }}
            >
              <input
                type="text"
                value={compareInput}
                onChange={(e) => setCompareInput(e.target.value)}
                placeholder={wb.compareInputPlaceholder || 'Type the similar verse to compare in column 2…'}
                className="flex-1 min-h-[38px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-serif"
              />
              <button
                type="submit"
                className="min-h-[38px] px-3 rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold cursor-pointer"
              >
                {wb.pinComparisonBtn || 'Pin comparison'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Tajweed pens & Harakat stamps toolbar — compact 1-row horizontal scroll on mobile */}
      {canDrawOnActiveSurface && (
        <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-1.5 md:p-2 flex flex-nowrap md:flex-wrap overflow-x-auto items-center justify-between gap-1.5 md:gap-2 text-xs shrink-0">
          <div className="flex flex-nowrap md:flex-wrap items-center gap-1.5 shrink-0">
            {TAJWEED_PENS.filter((pen) => isTeacher || !pen.isLaser).map((pen) => (
              <button
                key={pen.id}
                type="button"
                onClick={() => {
                  setActiveTool('pen');
                  setSelectedPen(pen.id);
                }}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg font-bold border inline-flex items-center gap-1 cursor-pointer ${
                  activeTool === 'pen' && selectedPen === pen.id
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                    : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                }`}
              >
                <PenTool size={12} aria-hidden="true" />
                <span>{wb.pens?.[pen.id] || PEN_FALLBACK_EN[pen.id] || pen.id}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-nowrap md:flex-wrap items-center gap-1 shrink-0">
            <span className="text-[var(--wn-text-secondary)] font-bold whitespace-nowrap">
              {wb.stampsLabel || 'Stamps:'}
            </span>
            {HARAKAT_STAMPS.map((st) => {
              const stampTitle = wb.stamps?.[st.id] || STAMP_FALLBACK_EN[st.id] || st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setActiveTool('stamp');
                    setSelectedStamp(st);
                  }}
                  title={stampTitle}
                  aria-label={stampTitle}
                  className={`min-w-[36px] min-h-[36px] px-1.5 rounded-lg font-serif text-base font-bold border cursor-pointer ${
                    activeTool === 'stamp' && selectedStamp.id === st.id
                      ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                      : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-heading)]'
                  }`}
                >
                  {st.symbol}
                </button>
              );
            })}

            {isTeacher && (
              <button
                type="button"
                onClick={() => setActiveTool('eraser')}
                className={`min-h-[36px] px-2 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer ${
                  activeTool === 'eraser'
                    ? 'bg-[var(--wn-danger-soft)] border-[var(--wn-danger)] text-[var(--wn-text-danger)]'
                    : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                }`}
                title={wb.eraserTitle || 'Click any stamp to erase it'}
                aria-label={wb.eraserTitle || 'Eraser'}
              >
                <Eraser size={13} aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isTeacher) {
                  emitAction({
                    undoLastStroke: true,
                    ...(featuredStudentId ? { targetStudentBoardId: featuredStudentId } : {}),
                  });
                } else {
                  emitAction({ clearMine: true });
                }
              }}
              className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>{isTeacher ? (wb.undoBtn || 'Undo') : (wb.clearMyBoardBtn || 'Clear my board')}</span>
            </button>

            {isTeacher && (
              <button
                type="button"
                onClick={() =>
                  emitAction({
                    clearMainBoard: true,
                    ...(featuredStudentId ? { targetStudentBoardId: featuredStudentId } : {}),
                  })
                }
                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] font-bold cursor-pointer"
              >
                {featuredBoard
                  ? (wb.clearStudentBoardBtn || 'Clear student board')
                  : (wb.clearAllBtn || 'Clear all')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* US-008: truthful sending / failure feedback with in-place retry for every board mutation */}
      {(pendingCount > 0 || actionFailure) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingCount > 0 && (
            <span
              role="status"
              aria-live="polite"
              data-testid="whiteboard-action-pending"
              className="px-3 py-1.5 rounded-xl bg-[var(--wn-surface)] border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-text-secondary)]"
            >
              {roomLabels.actionSending || t.common?.submitting || 'Saving…'}
            </span>
          )}
          {actionFailure && (
            <div
              role="alert"
              data-testid="whiteboard-action-error"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] px-3 py-1.5 text-xs font-bold text-[var(--wn-status-danger-text)]"
            >
              <span>{actionFailure.message}</span>
              {actionFailure.canRetry && (
                <button
                  type="button"
                  onClick={() => emitAction(actionFailure.payload)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer"
                >
                  {roomLabels.retry || t.common?.retry || 'Retry'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Featured student board banner for host */}
      {isTeacher && featuredBoard && (
        <div className="px-3 py-1.5 rounded-xl bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--wn-badge-gold-text)]">
          <span>
            {fmtTpl(wb.reviewingStudentBanner || '🖊️ Reviewing & correcting live on {name}’s board', {
              name: featuredBoard.studentName,
            })}
          </span>
          <button
            type="button"
            onClick={() => emitAction({ featuredStudentId: '' })}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-primary)] cursor-pointer"
          >
            {wb.closeStudentBoardBtn || 'Close student board'}
          </button>
        </div>
      )}

      {/* Learner board status banner */}
      {!isTeacher && (
        <div className="px-3 py-1.5 rounded-xl bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
          <span>
            {boardsFrozen
              ? (wb.learnerFrozenNotice || '❄️ Your tutor froze the boards to review answers')
              : featuredBoard
                ? fmtTpl(wb.learnerFeaturedNotice || '🌟 Your tutor is showcasing {name}’s board', {
                    name: featuredBoard.studentName,
                  })
                : isMiniBoardStudentView
                  ? (wb.learnerMiniboardNotice ||
                    '🧩 This is your private mini-board — draw or place Harakat stamps and your tutor will see it live!')
                  : permission === 'delegated' && String(currentUserId) === String(delegatedStudentId)
                    ? (wb.learnerDelegatedNotice || '🎯 Your tutor invited you to write on the main whiteboard!')
                    : (wb.learnerWatchingNotice || '👀 Following your tutor’s live explanation on the whiteboard')}
          </span>
          {isMiniBoardStudentView && myMiniBoard.badge === 'star' && (
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border border-[var(--wn-gold)]">
              {wb.learnerStarBadge || '🌟 Well done! Approved (+2 stars)'}
            </span>
          )}
          {isMiniBoardStudentView && myMiniBoard.badge === 'retry' && (
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]">
              {wb.learnerRetryBadge || '🔄 Check the vowel mark and try again'}
            </span>
          )}
        </div>
      )}

      {/* Teacher grid of all live student mini-boards */}
      {isTeacher && mode === 'miniboards' && permission === 'all_miniboards' && !featuredBoard ? (
        <div className="flex-1 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 space-y-3 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[var(--wn-heading)]">
                {fmtTpl(wb.miniboardsGridTitle || '🧩 Live Student Mini-Boards ({count} active)', {
                  count: studentBoardsList.length,
                })}
              </h4>
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {wb.miniboardsGridDesc ||
                  'Each student writes independently without seeing peers’ boards — review and award in one click:'}
              </p>
            </div>
            {studentBoardsList.length > 0 && (
              <button
                type="button"
                onClick={() => emitAction({ clearStudentBoards: true })}
                className="min-h-[38px] px-3 rounded-xl border border-[var(--wn-border)] text-xs font-bold cursor-pointer"
              >
                {wb.clearAllStudentBoardsBtn || 'Clear all student boards for next round'}
              </button>
            )}
          </div>

          {studentBoardsList.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-[var(--wn-surface-soft)] border border-dashed border-[var(--wn-border-strong)] text-xs text-[var(--wn-text-secondary)]">
              {wb.waitingForStudentBoards || 'Waiting for students to start writing or placing stamps on their boards…'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {studentBoardsList.map((sb) => (
                <div
                  key={sb.studentId}
                  className="p-3 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-[var(--wn-heading)]">{sb.studentName}</span>
                    {sb.badge === 'star' && (
                      <span className="text-xs font-bold text-[var(--wn-badge-gold-text)]">
                        {wb.masteredShortBadge || '🌟 Mastered'}
                      </span>
                    )}
                    {sb.badge === 'retry' && (
                      <span className="text-xs font-bold text-[var(--wn-text-danger)]">
                        {wb.needsReviewShortBadge || '🔄 Review'}
                      </span>
                    )}
                  </div>
                  <div className="h-36">
                    <BoardSvgSurface
                      mode="ayah"
                      ayahText={ayahText}
                      stripTashkeel={stripTashkeel}
                      syllableMode={syllableMode}
                      tracingLetter={tracingLetter}
                      strokes={sb.strokes || []}
                      stamps={sb.stamps || []}
                      canDraw={false}
                      wb={wb}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        emitAction({
                          reviewStudentBoard: { studentId: sb.studentId, badge: 'star' },
                        })
                      }
                      className="flex-1 min-h-[36px] rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Award size={12} aria-hidden="true" />
                      <span>{wb.awardMasteredBtn || 'Mastered +2⭐'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        emitAction({
                          reviewStudentBoard: { studentId: sb.studentId, badge: 'retry' },
                        })
                      }
                      className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold cursor-pointer"
                    >
                      {wb.requestRetryBtn || '🔄 Retry'}
                    </button>
                    <button
                      type="button"
                      onClick={() => emitAction({ featuredStudentId: sb.studentId })}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      title={wb.showcaseBoardTitle || 'Showcase this student’s board to the class'}
                    >
                      <Eye size={12} aria-hidden="true" />
                      <span>{wb.showcaseBoardBtn || 'Show'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-[320px] relative">
          {isTeacher && featuredBoard && (
            <button
              type="button"
              onClick={() => emitAction({ featuredStudentId: '' })}
              className="absolute top-3 start-3 z-20 min-h-[38px] px-3 rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold shadow-md cursor-pointer"
            >
              {wb.backToBoardsGridBtn || 'Back to student boards'}
            </button>
          )}
          <BoardSvgSurface
            svgRef={svgRef}
            mode={mode}
            ayahText={ayahText}
            compareText={compareText}
            stripTashkeel={stripTashkeel}
            syllableMode={syllableMode}
            tracingLetter={tracingLetter}
            strokes={activeStrokes}
            stamps={activeStamps}
            draftPath={draftPath}
            draftColorKey={selectedPen}
            canDraw={canDrawOnActiveSurface}
            activeTool={activeTool}
            wb={wb}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onRemoveStamp={(stampId) => emitAction({ removeStampId: stampId })}
          />
        </div>
      )}
    </div>
  );
}
