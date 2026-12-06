import { useState, useEffect, useMemo } from 'react';
import { X, Sparkles, Activity, BookOpen, Volume2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { MAKHARIJ_ZONES, ARABIC_LETTERS_MAKHARIJ, QAIDA_HARAKAT } from './classroomGamesData';
import {
  DEFAULT_MAKHARIJ_LETTER_AR,
  DEFAULT_TRACING_LETTER_AR,
  QAIDA_LETTERS_LIST,
  fmtTpl,
} from './classroomQuranContent';
import useModalFocusTrap from './useModalFocusTrap';

const TEMPO_MS = {
  tahqeeq: 950,
  tadweer: 700,
  hadr: 480,
};

const ZONE_FALLBACK_EN = {
  jawf: 'Oral Cavity (Al-Jawf)',
  halq: 'Throat (Al-Halq)',
  lisan: 'Tongue (Al-Lisan)',
  shafatan: 'Lips (Ash-Shafatan)',
  khayshoom: 'Nasal Passage',
};

const ZONE_SHORT_FALLBACK_EN = {
  jawf: 'Jawf',
  halq: 'Throat',
  lisan: 'Tongue',
  shafatan: 'Lips',
  khayshoom: 'Nasal',
};

const HARAKAT_FALLBACK_EN = {
  fatha: { label: 'Fatha', hint: 'Open the mouth moderately without tilting (1 count)' },
  kasra: { label: 'Kasra', hint: 'Lower the jaw clearly (1 count)' },
  damma: { label: 'Damma', hint: 'Round the lips forward completely (1 count)' },
  sukoon: { label: 'Sukoon (with Hamza)', hint: 'Articulate cleanly at the point of contact without bounce unless Qalqalah' },
  shadda_fatha: { label: 'Shadda with Fatha', hint: 'Doubled consonant: first sukoon, second vowelized with firm hold' },
  tanween_fath: { label: 'Tanween Fath', hint: 'Spoken Noon Sakinah at the end (2-count Madd Iwad on pause)' },
  madd_alif: { label: 'Natural Madd (Alif)', hint: 'Extend smoothly for 2 equal counts from Al-Jawf' },
};

/**
 * Synced Tajweed Lab, Makharij Mirror, and Noorani Qaida Slate — localized across 9 locales.
 */
export default function TajweedMakharijModal({
  isOpen,
  onClose,
  isTeacher = false,
  tajweedLabState,
  onUpdateLab,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const tj = t.live?.tajweedLab || {};
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');

  const activeTab =
    tajweedLabState?.activeModal &&
    tajweedLabState.activeModal !== 'none' &&
    tajweedLabState.activeModal !== 'ritual'
      ? tajweedLabState.activeModal
      : 'metronome';

  const counts = tajweedLabState?.metronome?.counts || 4;
  const tempo = tajweedLabState?.metronome?.tempo || 'tadweer';
  const isMetronomeActive = Boolean(tajweedLabState?.metronome?.active);
  const metronomeNonce = tajweedLabState?.metronome?.nonce || 0;

  const selectedLetter = tajweedLabState?.selectedLetter || DEFAULT_MAKHARIJ_LETTER_AR;
  const qaidaLetter = tajweedLabState?.qaidaLetter || DEFAULT_TRACING_LETTER_AR;
  const qaidaHaraka = tajweedLabState?.qaidaHaraka || 'fatha';

  const [activeBeat, setActiveBeat] = useState(0);

  useEffect(() => {
    if (!isOpen || activeTab !== 'metronome' || !isMetronomeActive) {
      setActiveBeat(0);
      return undefined;
    }
    setActiveBeat(1);
    const stepMs = TEMPO_MS[tempo] || 700;
    const interval = setInterval(() => {
      setActiveBeat((prev) => (prev >= counts ? 1 : prev + 1));
    }, stepMs);
    return () => clearInterval(interval);
  }, [isOpen, activeTab, isMetronomeActive, counts, tempo, metronomeNonce]);

  const letterInfo = useMemo(() => {
    return ARABIC_LETTERS_MAKHARIJ.find((l) => l.letter === selectedLetter) || ARABIC_LETTERS_MAKHARIJ[0];
  }, [selectedLetter]);

  const activeZoneInfo = useMemo(() => {
    return MAKHARIJ_ZONES.find((z) => z.id === letterInfo.zone) || MAKHARIJ_ZONES[0];
  }, [letterInfo]);

  const qaidaRendered = useMemo(() => {
    const h = QAIDA_HARAKAT.find((item) => item.id === qaidaHaraka) || QAIDA_HARAKAT[0];
    return {
      ...h,
      display: `${h.prefix || ''}${qaidaLetter}${h.combine}`,
    };
  }, [qaidaLetter, qaidaHaraka]);

  const dialogRef = useModalFocusTrap(isOpen, onClose);

  if (!isOpen) return null;

  const switchTab = (tab) => {
    if (isTeacher && onUpdateLab) {
      onUpdateLab({ activeModal: tab });
    }
  };

  const zoneShort = (id) => tj.zonesShort?.[id] || ZONE_SHORT_FALLBACK_EN[id] || id;
  const activeZoneLabel = tj.zones?.[activeZoneInfo.id] || ZONE_FALLBACK_EN[activeZoneInfo.id] || activeZoneInfo.labelAr;
  const harakaLabel =
    tj.harakat?.[qaidaRendered.id]?.label || HARAKAT_FALLBACK_EN[qaidaRendered.id]?.label || qaidaRendered.labelAr;
  const harakaHint =
    tj.harakat?.[qaidaRendered.id]?.hint || HARAKAT_FALLBACK_EN[qaidaRendered.id]?.hint || qaidaRendered.hintAr;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/75 backdrop-blur-sm"
      dir={resolvedDir}
      role="dialog"
      aria-modal="true"
      aria-label={tj.dialogAria || 'Tajweed & Makharij Lab'}
      onClick={() => onClose?.()}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-[var(--wn-border)] bg-[var(--wn-surface-soft)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles size={20} className="text-[var(--wn-text-gold)] shrink-0" aria-hidden="true" />
            <div>
              <h3 className="font-bold text-base text-[var(--wn-heading)]">
                {tj.title || 'Live Synced Tajweed & Pronunciation Lab'}
              </h3>
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {isTeacher
                  ? (tj.teacherSubtitle || 'Every tool you select appears immediately on your student’s screen')
                  : (tj.studentSubtitle || 'Your tutor is demonstrating live — you may close and return to the Mushaf anytime')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-xl inline-flex items-center justify-center hover:bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] cursor-pointer"
            aria-label={t.common?.close || 'Close'}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="p-2.5 border-b border-[var(--wn-border)] bg-[var(--wn-surface)] flex flex-wrap gap-2">
          {[
            { id: 'metronome', icon: Activity, label: tj.tabMetronome || 'Madd & Ghunnah Meter' },
            { id: 'makharij', icon: Volume2, label: tj.tabMakharij || 'Makharij Mirror' },
            { id: 'qaida', icon: BookOpen, label: tj.tabQaida || 'Noorani Qaida Slate' },
          ].map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={!isTeacher}
                onClick={() => switchTab(tab.id)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer disabled:cursor-default ${
                  selected
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] shadow-sm'
                    : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
                }`}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-5 space-y-5">
          {activeTab === 'metronome' && (
            <div className="space-y-5 text-center">
              <div className="p-4 rounded-2xl bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] space-y-4">
                <p className="text-sm font-bold text-[var(--wn-heading)]">
                  {tj.metronomeHeading ||
                    'Visual Ghunnah & Madd Beat Pacer (silent visual pulse — zero audio lag)'}
                </p>
                <div className="flex items-center justify-center gap-3 py-4 flex-wrap">
                  {Array.from({ length: counts }).map((_, idx) => {
                    const num = idx + 1;
                    const lit = isMetronomeActive && activeBeat >= num;
                    const isPeak = isMetronomeActive && activeBeat === num;
                    return (
                      <div
                        key={num}
                        className={`w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg transition-all duration-200 border-2 ${
                          isPeak
                            ? 'scale-115 bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-gold)] shadow-lg'
                            : lit
                              ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)] border-[var(--wn-emerald)]'
                              : 'bg-[var(--wn-surface)] text-[var(--wn-text-tertiary)] border-[var(--wn-border)]'
                        }`}
                      >
                        {num}
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs text-[var(--wn-text-secondary)]">
                  {counts === 2 &&
                    (tj.countHint2 || '2 counts: Natural Madd, Madd Iwad, Madd Badal, and full Ghunnah')}
                  {counts === 4 &&
                    (tj.countHint4 || '4 counts: Connected (Muttasil) and Separated (Munfasil) Madd')}
                  {counts === 5 &&
                    (tj.countHint5 || '5 counts: Obligatory Connected Madd (extended)')}
                  {counts === 6 &&
                    (tj.countHint6 || '6 counts: Necessary Madd (Madd Lazim Kalimi & Harfi)')}
                </p>
              </div>

              {isTeacher && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {[
                      { n: 2, label: tj.countBtn2 || '2 counts (Natural/Ghunnah)' },
                      { n: 4, label: tj.countBtn4 || '4 counts (Muttasil/Munfasil)' },
                      { n: 5, label: tj.countBtn5 || '5 counts' },
                      { n: 6, label: tj.countBtn6 || '6 counts (Madd Lazim)' },
                    ].map((opt) => (
                      <button
                        key={opt.n}
                        type="button"
                        onClick={() => onUpdateLab?.({ metronome: { counts: opt.n, tempo, active: true } })}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                          counts === opt.n
                            ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                            : 'bg-[var(--wn-surface)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {[
                      { id: 'tahqeeq', label: tj.tempoTahqeeq || 'Tahqeeq (Slow for teaching)' },
                      { id: 'tadweer', label: tj.tempoTadweer || 'Tadweer (Moderate)' },
                      { id: 'hadr', label: tj.tempoHadr || 'Hadr (Brisk revision)' },
                    ].map((tOpt) => (
                      <button
                        key={tOpt.id}
                        type="button"
                        onClick={() => onUpdateLab?.({ metronome: { counts, tempo: tOpt.id, active: true } })}
                        className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                          tempo === tOpt.id
                            ? 'bg-[var(--wn-emerald-soft)] border-[var(--wn-emerald)] text-[var(--wn-badge-emerald-text)]'
                            : 'bg-[var(--wn-surface)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                        }`}
                      >
                        {tOpt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => onUpdateLab?.({ metronome: { counts, tempo, active: !isMetronomeActive } })}
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] font-bold text-sm cursor-pointer"
                  >
                    {isMetronomeActive
                      ? (tj.stopPulseBtn || 'Stop visual pulse')
                      : (tj.startPulseBtn || 'Start synced visual pulse for student')}
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'makharij' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-center">
                <div className="md:col-span-2 p-4 rounded-2xl bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] flex flex-col items-center">
                  <svg
                    viewBox="0 0 220 220"
                    className="w-44 h-44"
                    aria-label={tj.makharijDiagramAria || 'Articulation points diagram'}
                  >
                    <circle cx="110" cy="110" r="98" fill="none" stroke="var(--wn-border-strong)" strokeWidth="2" />
                    {/* Khayshoom */}
                    <ellipse
                      cx="88"
                      cy="68"
                      rx="28"
                      ry="14"
                      fill={letterInfo.zone === 'khayshoom' ? 'var(--wn-gold)' : 'var(--wn-surface-sunken)'}
                      stroke="var(--wn-emerald)"
                      strokeWidth="2"
                    />
                    <text x="88" y="72" textAnchor="middle" fontSize="11" fontWeight="bold" fill="var(--wn-text-primary)">
                      {zoneShort('khayshoom')}
                    </text>
                    {/* Shafatan */}
                    <ellipse
                      cx="42"
                      cy="112"
                      rx="18"
                      ry="22"
                      fill={letterInfo.zone === 'shafatan' ? 'var(--wn-gold)' : 'var(--wn-surface-sunken)'}
                      stroke="var(--wn-emerald)"
                      strokeWidth="2"
                    />
                    <text x="42" y="116" textAnchor="middle" fontSize="10" fontWeight="bold" fill="var(--wn-text-primary)">
                      {zoneShort('shafatan')}
                    </text>
                    {/* Lisan */}
                    <ellipse
                      cx="104"
                      cy="116"
                      rx="38"
                      ry="20"
                      fill={letterInfo.zone === 'lisan' ? 'var(--wn-gold)' : 'var(--wn-surface-sunken)'}
                      stroke="var(--wn-emerald)"
                      strokeWidth="2"
                    />
                    <text x="104" y="120" textAnchor="middle" fontSize="12" fontWeight="bold" fill="var(--wn-text-primary)">
                      {zoneShort('lisan')}
                    </text>
                    {/* Jawf */}
                    <ellipse
                      cx="145"
                      cy="95"
                      rx="22"
                      ry="14"
                      fill={letterInfo.zone === 'jawf' ? 'var(--wn-gold)' : 'var(--wn-surface-sunken)'}
                      stroke="var(--wn-emerald)"
                      strokeWidth="2"
                    />
                    <text x="145" y="99" textAnchor="middle" fontSize="10" fontWeight="bold" fill="var(--wn-text-primary)">
                      {zoneShort('jawf')}
                    </text>
                    {/* Halq */}
                    <rect
                      x="132"
                      y="132"
                      width="36"
                      height="56"
                      rx="14"
                      fill={letterInfo.zone === 'halq' ? 'var(--wn-gold)' : 'var(--wn-surface-sunken)'}
                      stroke="var(--wn-emerald)"
                      strokeWidth="2"
                    />
                    <text x="150" y="164" textAnchor="middle" fontSize="11" fontWeight="bold" fill="var(--wn-text-primary)">
                      {zoneShort('halq')}
                    </text>
                  </svg>
                  <span className="mt-2 px-3 py-1 rounded-full text-xs font-bold bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]">
                    {fmtTpl(tj.activeZoneBadge || 'Active zone: {zone}', { zone: activeZoneLabel })}
                  </span>
                </div>

                <div className="md:col-span-3 space-y-3">
                  <div className="p-4 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-4xl font-bold font-serif text-[var(--wn-heading)]">
                        {fmtTpl(tj.letterHeading || 'Letter «{letter}»', { letter: letterInfo.letter })}
                      </span>
                      <span
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]"
                        dir="rtl"
                      >
                        {letterInfo.sifat}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-[var(--wn-text-primary)]">
                      {tj.exactPlaceLabel || 'Articulation point:'}{' '}
                      <span dir="rtl">{letterInfo.place}</span>
                    </p>
                    <p className="text-sm font-serif bg-[var(--wn-surface)] p-2.5 rounded-xl border border-[var(--wn-border)] text-center text-lg">
                      <span className="text-xs font-sans font-bold text-[var(--wn-text-secondary)] block mb-1">
                        {tj.drillLabel || 'Pronunciation drill:'}
                      </span>
                      <span dir="rtl">{letterInfo.drill}</span>
                    </p>
                    <p className="text-xs text-[var(--wn-text-secondary)]">
                      {tj.tutorTipLabel || '💡 Tutor tip:'} <span dir="rtl">{letterInfo.tip}</span>
                    </p>
                  </div>
                </div>
              </div>

              {isTeacher && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                    {tj.chooseLetterPrompt || 'Select a letter to display its articulation point and drill instantly:'}
                  </p>
                  <div className="flex flex-wrap gap-2" dir="rtl">
                    {ARABIC_LETTERS_MAKHARIJ.map((item) => (
                      <button
                        key={item.letter}
                        type="button"
                        onClick={() => onUpdateLab?.({ selectedLetter: item.letter })}
                        className={`min-w-[44px] min-h-[44px] px-3 rounded-xl font-serif text-lg font-bold border cursor-pointer ${
                          selectedLetter === item.letter
                            ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                            : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                        }`}
                      >
                        {item.letter}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'qaida' && (
            <div className="space-y-4 text-center">
              <div className="p-6 rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface-soft)] space-y-3">
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]">
                  {harakaLabel}
                </span>
                <div className="text-6xl font-serif font-bold text-[var(--wn-heading)] py-3" dir="rtl">
                  {qaidaRendered.display}
                </div>
                <p className="text-xs text-[var(--wn-text-secondary)]">{harakaHint}</p>
              </div>

              {isTeacher && (
                <div className="space-y-3 text-start">
                  <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                    {tj.qaidaStep1 || '1. Choose letter:'}
                  </p>
                  <div className="flex flex-wrap gap-1.5" dir="rtl">
                    {QAIDA_LETTERS_LIST.map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => onUpdateLab?.({ qaidaLetter: ch })}
                        className={`min-w-[40px] min-h-[40px] rounded-lg font-serif text-base font-bold border cursor-pointer ${
                          qaidaLetter === ch
                            ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                            : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                        }`}
                      >
                        {ch}
                      </button>
                    ))}
                  </div>

                  <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                    {tj.qaidaStep2 || '2. Choose vowel or Noorani skill:'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {QAIDA_HARAKAT.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => onUpdateLab?.({ qaidaHaraka: h.id })}
                        className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                          qaidaHaraka === h.id
                            ? 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
                            : 'bg-[var(--wn-surface)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                        }`}
                      >
                        {tj.harakat?.[h.id]?.label || HARAKAT_FALLBACK_EN[h.id]?.label || h.id}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
