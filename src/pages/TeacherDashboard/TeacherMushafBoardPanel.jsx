import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookOpen,
  CheckCircle2,
  CircleDot,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  Sparkles,
} from 'lucide-react';
import api from '../../lib/api';
import { useToast } from '../../context/ToastProvider';
import { localizedPath } from '../../lib/locale';
import EmptyState from '../../components/shared/EmptyState';

const JUZ_CYCLE = ['not_started', 'in_progress', 'memorized', 'mastered'];

function buildEmptyProgress() {
  return {
    khatmahJuz: Array.from({ length: 30 }).map((_, i) => ({
      juzNumber: i + 1,
      status: 'not_started',
    })),
    annotations: [],
    summary: { masteredCount: 0, memorizedCount: 0, completionPercent: 0, openAnnotationsCount: 0 },
  };
}

export default function TeacherMushafBoardPanel({
  activeStudents = [],
  locale = 'ar',
  isRTL = true,
}) {
  const toast = useToast();
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [mode, setMode] = useState('khatmah');
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(buildEmptyProgress);

  // Annotation form
  const [surahNumber, setSurahNumber] = useState('67');
  const [surahName, setSurahName] = useState('');
  const [ayahNumber, setAyahNumber] = useState('1');
  const [wordText, setWordText] = useState('');
  const [noteType, setNoteType] = useState('memorization');
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Certificate issuance
  const [issuingKey, setIssuingKey] = useState('');
  const [lastIssuedCert, setLastIssuedCert] = useState(null);

  useEffect(() => {
    if (!selectedStudentId && activeStudents.length > 0) {
      setSelectedStudentId(String(activeStudents[0]._id));
    }
  }, [activeStudents, selectedStudentId]);

  const loadProgress = useCallback(async (studentId) => {
    if (!studentId) return;
    setLoading(true);
    try {
      const res = await api.get(`/api/mushaf-progress/student/${encodeURIComponent(studentId)}`, { auth: true });
      setProgress(res?.khatmahJuz ? res : buildEmptyProgress());
    } catch {
      setProgress(buildEmptyProgress());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedStudentId) {
      setLastIssuedCert(null);
      loadProgress(selectedStudentId);
    }
  }, [selectedStudentId, loadProgress]);

  const cycleJuzStatus = async (juz) => {
    if (!selectedStudentId) return;
    const prev = progress;
    const nextStatus = JUZ_CYCLE[(JUZ_CYCLE.indexOf(juz.status) + 1) % JUZ_CYCLE.length];
    const updatedJuz = progress.khatmahJuz.map((j) =>
      j.juzNumber === juz.juzNumber ? { ...j, status: nextStatus } : j
    );
    const memorizedCount = updatedJuz.filter((j) => j.status === 'memorized' || j.status === 'mastered').length;
    const masteredCount = updatedJuz.filter((j) => j.status === 'mastered').length;
    setProgress({
      ...progress,
      khatmahJuz: updatedJuz,
      summary: {
        ...progress.summary,
        memorizedCount,
        masteredCount,
        completionPercent: Math.round((memorizedCount / 30) * 100),
      },
    });
    try {
      const res = await api.put(
        `/api/mushaf-progress/student/${encodeURIComponent(selectedStudentId)}/khatmah/${juz.juzNumber}`,
        { status: nextStatus },
        { auth: true }
      );
      if (res?.khatmahJuz) setProgress(res);
    } catch (err) {
      setProgress(prev);
      toast.error(err?.message || (isRTL ? 'تعذر تحديث حالة الجزء' : 'Failed to update Juz'));
    }
  };

  const handleAddAnnotation = async (e) => {
    e.preventDefault();
    if (!selectedStudentId || savingNote) return;
    const sNum = Math.max(1, Math.min(114, parseInt(surahNumber, 10) || 1));
    const aNum = Math.max(1, parseInt(ayahNumber, 10) || 1);
    setSavingNote(true);
    try {
      const res = await api.post(
        `/api/mushaf-progress/student/${encodeURIComponent(selectedStudentId)}/annotations`,
        {
          surahNumber: sNum,
          surahName: surahName.trim() || (isRTL ? `سورة رقم ${sNum}` : `Surah #${sNum}`),
          ayahNumber: aNum,
          wordText: wordText.trim(),
          type: noteType,
          note: note.trim(),
        },
        { auth: true }
      );
      if (res?.khatmahJuz) setProgress(res);
      setWordText('');
      setNote('');
      toast.success(isRTL ? 'تم تثبيت العلامة على مصحف الطالب' : 'Correction pinned to student Mushaf');
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إضافة العلامة' : 'Failed to save annotation'));
    } finally {
      setSavingNote(false);
    }
  };

  const toggleResolve = async (ann) => {
    if (!selectedStudentId) return;
    try {
      const res = await api.patch(
        `/api/mushaf-progress/student/${encodeURIComponent(selectedStudentId)}/annotations/${encodeURIComponent(ann._id)}`,
        { resolved: !ann.resolved },
        { auth: true }
      );
      if (res?.khatmahJuz) setProgress(res);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر تحديث الملاحظة' : 'Failed to update note'));
    }
  };

  const issueCertificate = async (kind, juzNumber) => {
    if (!selectedStudentId || issuingKey) return;
    const key = kind === 'quran_khatmah' ? 'khatmah' : `juz_${juzNumber}`;
    setIssuingKey(key);
    try {
      const res = await api.post(
        '/api/certificates/quran/issue',
        {
          studentId: selectedStudentId,
          kind,
          ...(kind === 'quran_juz' ? { juzNumber } : {}),
        },
        { auth: true }
      );
      const certId = res?.certificate?.certificateId || '';
      const label = isRTL
        ? (res?.certificate?.quranMilestone?.titleAr || (kind === 'quran_khatmah' ? 'شهادة الختمة الكاملة' : `شهادة الجزء ${juzNumber}`))
        : (res?.certificate?.quranMilestone?.titleEn || (kind === 'quran_khatmah' ? 'Full Khatmah Certificate' : `Juz ${juzNumber} Certificate`));
      const verifyPath = res?.verifyPath || res?.verifyUrl || `/verify-certificate/${encodeURIComponent(certId)}`;
      setLastIssuedCert({ certificateId: certId, label, verifyPath });
      toast.success(
        res?.alreadyIssued
          ? (isRTL ? `الشهادة مُصدرة مسبقًا (${certId})` : `Certificate already issued (${certId})`)
          : (isRTL ? `تم إصدار الشهادة المعتمدة (${certId}) وإشعار الطالب وولي الأمر` : `Verified certificate issued (${certId})`)
      );
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إصدار الشهادة' : 'Failed to issue certificate'));
    } finally {
      setIssuingKey('');
    }
  };

  const copyVerifyLink = async (verifyPath) => {
    try {
      const fullUrl = `${window.location.origin}${localizedPath(verifyPath, locale)}`;
      await navigator.clipboard.writeText(fullUrl);
      toast.success(isRTL ? 'تم نسخ رابط التحقق الرسمي للشهادة' : 'Verification link copied');
    } catch {
      toast.error(isRTL ? 'تعذر نسخ الرابط' : 'Copy failed');
    }
  };

  if (activeStudents.length === 0) {
    return (
      <section className="mt-6 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5">
        <EmptyState
          icon={BookOpen}
          title={isRTL ? 'لوحة المصحف وخريطة الختمة' : 'Mushaf Board & 30-Juz Khatmah'}
          description={isRTL ? 'سيظهر هنا سجل الـ 30 جزءًا وإصدار الشهادات فور انضمام أول طالب لك.' : 'Track 30-Juz mastery and issue certificates once you have active students.'}
        />
      </section>
    );
  }

  const masteredJuzList = (progress.khatmahJuz || []).filter((j) => j.status === 'mastered');

  return (
    <section className="mt-6 rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-xs font-bold text-[var(--wn-emerald)]">
            {isRTL ? 'لوحة المصحف والشهادات المعتمدة' : 'Mushaf Board & Verified Certificates'}
          </span>
          <h4 className="text-base font-extrabold text-[var(--wn-heading)]">
            {isRTL ? 'خريطة الختمة الـ 30 ومواضع التصحيح' : '30-Juz Khatmah Map & Correction Heatmap'}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="mushaf-student-select" className="text-xs font-bold text-[var(--wn-text-secondary)]">
            {isRTL ? 'اختر الطالب:' : 'Student:'}
          </label>
          <select
            id="mushaf-student-select"
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="input-field min-h-[40px] text-xs font-bold py-1.5 px-3"
          >
            {activeStudents.map((st) => (
              <option key={st._id} value={st._id}>{st.name}</option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-1">
            <button
              type="button"
              onClick={() => setMode('khatmah')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition ${
                mode === 'khatmah'
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                  : 'text-[var(--wn-text-secondary)]'
              }`}
            >
              {isRTL ? `الختمة (${progress.summary.completionPercent}%)` : `Khatmah (${progress.summary.completionPercent}%)`}
            </button>
            <button
              type="button"
              onClick={() => setMode('annotations')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition ${
                mode === 'annotations'
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                  : 'text-[var(--wn-text-secondary)]'
              }`}
            >
              {isRTL ? `علامات التصحيح (${progress.summary.openAnnotationsCount})` : `Notes (${progress.summary.openAnnotationsCount})`}
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--wn-text-secondary)]">
          <Loader2 size={18} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
          <span>{isRTL ? 'جاري تحميل مصحف الطالب…' : 'Loading student Mushaf…'}</span>
        </div>
      ) : mode === 'khatmah' ? (
        <div className="space-y-4">
          <p className="text-xs text-[var(--wn-text-secondary)]">
            {isRTL
              ? 'اضغط على أي جزء لتحديث حالته: لم يبدأ ← ◐ قيد الحفظ ← ✓ محفوظ ← 🏆 متقن ومُجاز'
              : 'Click any Juz to cycle: Not started → ◐ In progress → ✓ Memorized → 🏆 Mastered'}
          </p>

          <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-10 gap-2">
            {(progress.khatmahJuz || []).map((juz) => {
              const styleMap = {
                mastered: 'bg-[var(--wn-emerald)] border-[var(--wn-gold)] text-[var(--wn-text-inverse)]',
                memorized: 'bg-[var(--wn-emerald-soft)] border-[var(--wn-emerald)] text-[var(--wn-heading)]',
                in_progress: 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]',
                not_started: 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]',
              };
              const tag = juz.status === 'mastered' ? '🏆' : juz.status === 'memorized' ? '✓' : juz.status === 'in_progress' ? '◐' : (isRTL ? 'جزء' : 'Juz');
              return (
                <button
                  key={juz.juzNumber}
                  type="button"
                  onClick={() => cycleJuzStatus(juz)}
                  className={`min-h-[54px] rounded-xl border-2 flex flex-col items-center justify-center transition hover:scale-[1.03] ${styleMap[juz.status] || styleMap.not_started}`}
                >
                  <strong className="text-sm font-extrabold leading-none">{juz.juzNumber}</strong>
                  <span className="text-[10px] font-bold mt-1">{tag}</span>
                </button>
              );
            })}
          </div>

          {/* Official QR Certificate Issuance Panel */}
          <div className="rounded-xl border border-[var(--wn-gold)]/45 bg-[var(--wn-surface-soft)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award size={18} className="text-[var(--wn-gold)]" aria-hidden="true" />
                <strong className="text-sm font-extrabold text-[var(--wn-heading)]">
                  {isRTL ? 'إصدار شهادة إتقان قرآني معتمدة (QR)' : 'Issue Official QR Quran Certificate'}
                </strong>
              </div>
              <button
                type="button"
                disabled={Boolean(issuingKey)}
                onClick={() => issueCertificate('quran_khatmah')}
                className="wn-btn wn-btn--primary min-h-[40px] text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {issuingKey === 'khatmah' ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles size={14} aria-hidden="true" />
                )}
                <span>
                  {isRTL
                    ? `إصدار شهادة الختمة الكاملة (${masteredJuzList.length}/30)`
                    : `Issue Full Khatmah Cert (${masteredJuzList.length}/30)`}
                </span>
              </button>
            </div>

            {masteredJuzList.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {masteredJuzList.map((j) => (
                  <button
                    key={`web-cert-juz-${j.juzNumber}`}
                    type="button"
                    disabled={Boolean(issuingKey)}
                    onClick={() => issueCertificate('quran_juz', j.juzNumber)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90 disabled:opacity-50"
                  >
                    <Award size={13} aria-hidden="true" />
                    <span>
                      {issuingKey === `juz_${j.juzNumber}`
                        ? (isRTL ? 'جاري الإصدار…' : 'Issuing…')
                        : (isRTL ? `شهادة الجزء ${j.juzNumber}` : `Cert: Juz ${j.juzNumber}`)}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {isRTL
                  ? 'انقر على أي جزء حتى يصل لحالة «🏆 متقن» ليظهر زر إصدار شهادته الرسمية هنا.'
                  : 'Cycle any Juz to "🏆 Mastered" above to unlock its 1-click official certificate button.'}
              </p>
            )}

            {lastIssuedCert && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-3 text-xs">
                <div>
                  <strong className="block text-[var(--wn-heading)]">{lastIssuedCert.label}</strong>
                  <span className="font-mono font-bold text-[var(--wn-emerald)]">{lastIssuedCert.certificateId}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyVerifyLink(lastIssuedCert.verifyPath)}
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 py-1 font-bold text-[var(--wn-heading)]"
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>{isRTL ? 'نسخ الرابط' : 'Copy Link'}</span>
                  </button>
                  <Link
                    to={localizedPath(lastIssuedCert.verifyPath, locale)}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-[var(--wn-emerald)] px-2.5 py-1 font-bold text-[var(--wn-text-inverse)]"
                  >
                    <ExternalLink size={13} aria-hidden="true" />
                    <span>{isRTL ? 'عرض الشهادة' : 'View Cert'}</span>
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleAddAnnotation} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
            <div>
              <label htmlFor="mushaf-surah-num" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'رقم السورة (1–114)' : 'Surah # (1–114)'}
              </label>
              <input
                id="mushaf-surah-num"
                type="number"
                min={1}
                max={114}
                value={surahNumber}
                onChange={(e) => setSurahNumber(e.target.value)}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
            <div>
              <label htmlFor="mushaf-surah-name" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'اسم السورة' : 'Surah Name'}
              </label>
              <input
                id="mushaf-surah-name"
                type="text"
                maxLength={60}
                value={surahName}
                onChange={(e) => setSurahName(e.target.value)}
                placeholder={isRTL ? 'مثال: الملك' : 'e.g. Al-Mulk'}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
            <div>
              <label htmlFor="mushaf-ayah-num" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'رقم الآية' : 'Ayah #'}
              </label>
              <input
                id="mushaf-ayah-num"
                type="number"
                min={1}
                value={ayahNumber}
                onChange={(e) => setAyahNumber(e.target.value)}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
            <div>
              <label htmlFor="mushaf-type" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'النوع' : 'Type'}
              </label>
              <select
                id="mushaf-type"
                value={noteType}
                onChange={(e) => setNoteType(e.target.value)}
                className="input-field w-full min-h-[40px] text-xs"
              >
                <option value="memorization">{isRTL ? '🔴 خطأ حفظ' : '🔴 Hifz'}</option>
                <option value="tajweed">{isRTL ? '🟢 تجويد' : '🟢 Tajweed'}</option>
                <option value="tashkeel">{isRTL ? '🟡 تشكيل' : '🟡 Tashkeel'}</option>
              </select>
            </div>
            <div>
              <label htmlFor="mushaf-word" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'الكلمة (اختياري)' : 'Word (optional)'}
              </label>
              <input
                id="mushaf-word"
                type="text"
                maxLength={80}
                value={wordText}
                onChange={(e) => setWordText(e.target.value)}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={savingNote}
              className="wn-btn wn-btn--primary min-h-[40px] text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {savingNote ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
              <span>{isRTL ? 'تثبيت العلامة' : 'Pin Note'}</span>
            </button>
            <div className="sm:col-span-2 lg:col-span-6">
              <input
                type="text"
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={isRTL ? 'ملاحظة التصحيح (مثال: أطل الغنة حركتين)...' : 'Correction note...'}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
          </form>

          {(progress.annotations || []).length === 0 ? (
            <p className="text-xs text-[var(--wn-text-secondary)] py-2">
              {isRTL ? 'لا توجد ملاحظات تصحيح مسجلة لهذا الطالب بعد.' : 'No corrections pinned for this student yet.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {progress.annotations.map((ann) => (
                <div
                  key={ann._id}
                  className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                    ann.resolved
                      ? 'border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] opacity-75'
                      : 'border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--wn-heading)]">
                      {ann.type === 'tajweed' ? '🟢 ' : ann.type === 'memorization' ? '🔴 ' : '🟡 '}
                      {ann.surahName || `#${ann.surahNumber}`} • {isRTL ? `آية ${ann.ayahNumber}` : `Ayah ${ann.ayahNumber}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleResolve(ann)}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-1 font-bold text-[var(--wn-badge-emerald-text)]"
                    >
                      {ann.resolved ? <CheckCircle2 size={13} aria-hidden="true" /> : <CircleDot size={13} aria-hidden="true" />}
                      <span>{ann.resolved ? (isRTL ? 'متقن ✓' : 'Resolved ✓') : (isRTL ? 'تحديد كمتقن' : 'Resolve')}</span>
                    </button>
                  </div>
                  {ann.wordText ? <p className="font-bold text-[var(--wn-emerald)]">﴿ {ann.wordText} ﴾</p> : null}
                  {ann.note ? <p className="text-[var(--wn-text-secondary)]">{ann.note}</p> : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
