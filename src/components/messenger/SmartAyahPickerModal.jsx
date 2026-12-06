import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Headphones, Loader2, Pause, Search } from 'lucide-react';
import Modal from '../shared/Modal';
import { QURAN_SURAHS } from '../classroom/SyncedMushaf';

const SURAH_CACHE = new Map();

export default function SmartAyahPickerModal({
  isOpen,
  onClose,
  onSubmit,
  sending = false,
  labels,
}) {
  const [search, setSearch] = useState('');
  const [surahId, setSurahId] = useState(1);
  const [fromAyah, setFromAyah] = useState(1);
  const [toAyah, setToAyah] = useState(7);
  const [uthmaniText, setUthmaniText] = useState('');
  const [note, setNote] = useState('');
  const [loadingVerses, setLoadingVerses] = useState(false);
  const [playingAudio, setPlayingAudio] = useState(false);

  const audioRef = useRef(null);

  const selectedSurah = useMemo(
    () => QURAN_SURAHS.find((s) => s.id === Number(surahId)) || QURAN_SURAHS[0],
    [surahId]
  );

  const filteredSurahs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return QURAN_SURAHS;
    return QURAN_SURAHS.filter(
      (s) =>
        s.name.includes(q) ||
        String(s.id) === q ||
        `سورة ${s.name}`.includes(q)
    );
  }, [search]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  // Automatically fetch Uthmani script when Surah or Ayah range changes
  useEffect(() => {
    if (!isOpen || !selectedSurah) return undefined;
    let cancelled = false;

    const extractRange = (ayahsList) => {
      const start = Math.max(1, Math.min(selectedSurah.verses, Number(fromAyah) || 1));
      const end = Math.max(start, Math.min(selectedSurah.verses, Number(toAyah) || start));
      const slice = ayahsList
        .filter((a) => a.numberInSurah >= start && a.numberInSurah <= end)
        .slice(0, 15);
      const joined = slice
        .map((a) => `${a.text} ﴿${a.numberInSurah}﴾`)
        .join(' ')
        .slice(0, 2400);
      if (!cancelled) setUthmaniText(joined);
    };

    if (SURAH_CACHE.has(selectedSurah.id)) {
      extractRange(SURAH_CACHE.get(selectedSurah.id));
      return undefined;
    }

    setLoadingVerses(true);
    fetch(`https://api.alquran.cloud/v1/surah/${selectedSurah.id}/quran-uthmani`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('quran fetch failed'))))
      .then((json) => {
        const ayahs = json?.data?.ayahs || [];
        if (ayahs.length > 0) {
          SURAH_CACHE.set(selectedSurah.id, ayahs);
          extractRange(ayahs);
        }
      })
      .catch(() => {
        // User can still type/edit manually offline
      })
      .finally(() => {
        if (!cancelled) setLoadingVerses(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedSurah, fromAyah, toAyah]);

  const handleSurahPick = (id) => {
    const found = QURAN_SURAHS.find((s) => s.id === Number(id)) || QURAN_SURAHS[0];
    setSurahId(found.id);
    setFromAyah(1);
    setToAyah(Math.min(5, found.verses));
  };

  const toggleQariPreview = () => {
    if (playingAudio && audioRef.current) {
      audioRef.current.pause();
      setPlayingAudio(false);
      return;
    }
    const sPad = String(selectedSurah.id).padStart(3, '0');
    const aPad = String(Math.max(1, Number(fromAyah) || 1)).padStart(3, '0');
    const url = `https://everyayah.com/data/Husary_Muallim_128kbps/${sPad}${aPad}.mp3`;
    if (!audioRef.current) audioRef.current = new Audio();
    audioRef.current.pause();
    audioRef.current.src = url;
    audioRef.current.onended = () => setPlayingAudio(false);
    audioRef.current.onerror = () => setPlayingAudio(false);
    audioRef.current.play().then(() => setPlayingAudio(true)).catch(() => setPlayingAudio(false));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (audioRef.current) {
      audioRef.current.pause();
      setPlayingAudio(false);
    }
    const clampedFrom = Math.max(1, Math.min(selectedSurah.verses, Number(fromAyah) || 1));
    const clampedTo = Math.max(clampedFrom, Math.min(selectedSurah.verses, Number(toAyah) || clampedFrom));
    await onSubmit?.({
      surahNumber: selectedSurah.id,
      surahNameAr: selectedSurah.name,
      fromAyah: clampedFrom,
      toAyah: clampedTo,
      page: selectedSurah.startPage,
      uthmaniText: uthmaniText.trim(),
      note: note.trim(),
    });
    setNote('');
    onClose?.();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (audioRef.current) audioRef.current.pause();
        setPlayingAudio(false);
        onClose?.();
      }}
      title={labels.ayahModalTitle}
      maxWidth="560px"
      ariaLabel={labels.ayahModalTitle}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {/* Quick Search Surah by Name */}
        <div className="relative">
          <Search
            size={15}
            className="absolute top-1/2 -translate-y-1/2 start-3 text-[var(--wn-text-tertiary)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={labels.smartAyahSearchPlaceholder}
            className="w-full min-h-[40px] ps-9 pe-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs text-[var(--wn-text-primary)]"
          />
        </div>

        {/* Popular & Filtered Surah Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-h-12">
          {filteredSurahs.slice(0, 18).map((s) => {
            const active = s.id === selectedSurah.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => handleSurahPick(s.id)}
                className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                  active
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface-sunken)] text-[var(--wn-heading)] hover:bg-[var(--wn-emerald-soft)]'
                }`}
              >
                {s.id}. {s.name}
              </button>
            );
          })}
        </div>

        {/* Full Dropdown + Ayah Range */}
        <div className="grid grid-cols-3 gap-2.5">
          <label className="text-xs font-semibold text-[var(--wn-text-secondary)] space-y-1">
            <span>{labels.surahNumberLabel}</span>
            <select
              value={selectedSurah.id}
              onChange={(e) => handleSurahPick(Number(e.target.value))}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 text-xs font-bold text-[var(--wn-text-primary)]"
            >
              {QURAN_SURAHS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}. سورة {s.name} ({s.verses})
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-semibold text-[var(--wn-text-secondary)] space-y-1">
            <span>{labels.fromAyahLabel} (1-{selectedSurah.verses})</span>
            <input
              type="number"
              min={1}
              max={selectedSurah.verses}
              required
              value={fromAyah}
              onChange={(e) => {
                const next = Math.max(1, Math.min(selectedSurah.verses, Number(e.target.value) || 1));
                setFromAyah(next);
                if (toAyah < next) setToAyah(next);
              }}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-text-primary)]"
            />
          </label>

          <label className="text-xs font-semibold text-[var(--wn-text-secondary)] space-y-1">
            <span>{labels.toAyahLabel}</span>
            <input
              type="number"
              min={fromAyah}
              max={selectedSurah.verses}
              required
              value={toAyah}
              onChange={(e) => setToAyah(Math.max(fromAyah, Math.min(selectedSurah.verses, Number(e.target.value) || fromAyah)))}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-text-primary)]"
            />
          </label>
        </div>

        {/* Live Uthmani Preview + Qari Audio Button */}
        <div className="rounded-xl border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)]/55 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-heading)]">
              <BookOpen size={14} aria-hidden="true" />
              <span>سورة {selectedSurah.name} • ص {selectedSurah.startPage}</span>
            </span>
            <button
              type="button"
              onClick={toggleQariPreview}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[11px] font-bold text-[var(--wn-emerald-dark)] cursor-pointer"
            >
              {playingAudio ? <Pause size={12} aria-hidden="true" /> : <Headphones size={12} aria-hidden="true" />}
              <span>{playingAudio ? labels.stopQari : labels.listenQari}</span>
            </button>
          </div>

          {loadingVerses ? (
            <div className="py-4 text-center text-xs text-[var(--wn-text-secondary)] inline-flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              <span>{labels.fetchingAyah}</span>
            </div>
          ) : (
            <textarea
              rows={3}
              value={uthmaniText}
              onChange={(e) => setUthmaniText(e.target.value)}
              style={{ fontFamily: 'var(--wn-font-quran)' }}
              placeholder={labels.uthmaniTextLabel}
              className="w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2.5 text-base leading-8 text-center text-[var(--wn-text-primary)]"
            />
          )}
        </div>

        <label className="block text-xs font-semibold text-[var(--wn-text-secondary)] space-y-1">
          <span>{labels.ayahNoteLabel}</span>
          <input
            type="text"
            maxLength={450}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={labels.timestampPlaceholder}
            className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-text-primary)]"
          />
        </label>

        <button
          type="submit"
          disabled={sending}
          className="w-full min-h-[44px] rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] font-bold text-sm cursor-pointer disabled:opacity-50"
        >
          {labels.insertAyahBtn}
        </button>
      </form>
    </Modal>
  );
}
