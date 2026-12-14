import { useState } from 'react';
import { CheckCircle2, RotateCcw, Sparkles, Star } from 'lucide-react';

const ROUNDS = [
  [
    {
      id: 'r1-q1',
      correct: 0,
      ar: ['ما السورة التي نقرؤها في كل ركعة من الصلاة؟', ['سورة الفاتحة', 'سورة الفيل', 'سورة قريش'], 'أحسنت يا بطل! الفاتحة أم الكتاب.', 'قريب جداً! فكّر في أول سورة في المصحف.'],
      en: ['Which Surah do we recite in every rak‘ah?', ['Surah Al-Fatihah', 'Surah Al-Fil', 'Surah Quraysh'], 'Well done! Al-Fatihah opens every prayer.', 'So close! Think of the very first Surah.'],
    },
    {
      id: 'r1-q2',
      correct: 1,
      ar: ['كم عدد حروف القلقلة في «قُطْبُ جَدّ»؟', ['3 حروف', '5 حروف', '7 حروف'], 'ممتاز! ق، ط، ب، ج، د — خمسة حروف.', 'عدّ حروف «قُطْبُ جَدّ» وحاول مرة أخرى!'],
      en: ['How many Qalqalah letters are in "Qutbu Jadd"?', ['3 letters', '5 letters', '7 letters'], 'Awesome! The 5 letters are Q, T, B, J, D.', 'Count Q-T-B-J-D and try once more!'],
    },
    {
      id: 'r1-q3',
      correct: 2,
      ar: ['ما أقصر سورة في القرآن الكريم؟', ['سورة الناس', 'سورة العصر', 'سورة الكوثر'], 'بارك الله فيك! الكوثر ثلاث آيات مباركات.', 'تذكّر «إنا أعطيناك الكوثر»!'],
      en: ['Which is the shortest Surah in the Quran?', ['Surah An-Nas', 'Surah Al-Asr', 'Surah Al-Kawthar'], 'MashaAllah! Al-Kawthar has three verses.', 'Hint: "Inna a‘taynakal-Kawthar"!'],
    },
  ],
  [
    {
      id: 'r2-q1',
      correct: 0,
      ar: ['بماذا نبدأ تلاوة السور طلباً للبركة؟', ['بسم الله الرحمن الرحيم', 'الحمد لله وحده', 'سبحان الله'], 'رائع! البسملة تبارك تلاوتنا.', 'تذكّر ما نقوله قبل بداية السورة!'],
      en: ['What phrase opens our Surah recitation?', ['Bismillahir-Rahmanir-Rahim', 'SubhanAllah', 'Allahu Akbar'], 'Wonderful! Bismillah brings barakah.', 'Think of the opening phrase of Surahs!'],
    },
    {
      id: 'r2-q2',
      correct: 1,
      ar: ['ما السورة التي تعدل ثلث القرآن في الأجر؟', ['سورة الفلق', 'سورة الإخلاص', 'سورة المسد'], 'ما شاء الله! سورة الإخلاص «قل هو الله أحد».', 'تذكّر السورة التي تبدأ بـ «قل هو الله أحد»!'],
      en: ['Which short Surah equals a third of the Quran?', ['Surah Al-Falaq', 'Surah Al-Ikhlas', 'Surah Al-Masad'], 'MashaAllah! Surah Al-Ikhlas.', 'Hint: It begins with "Qul Huwa Allahu Ahad"!'],
    },
    {
      id: 'r2-q3',
      correct: 2,
      ar: ['ما الحركة التي تُرسم فوق الحرف ونفتح بها الفم؟', ['الكسرة', 'الضمة', 'الفتحة'], 'بطل نور البيان! الفتحة فوق الحرف.', 'الفتحة فوق والكسرة تحت!'],
      en: ['Which vowel mark sits above a letter ("a")?', ['Kasrah', 'Dammah', 'Fathah'], 'Noor Al-Bayan star! Fathah sits on top.', 'Fathah is above, Kasrah is below!'],
    },
  ],
];

export default function KidQuranMiniChallenge({ locale = 'ar', isRTL = true }) {
  const [roundIdx, setRoundIdx] = useState(0);
  const [qIdx, setQIdx] = useState(0);
  const [picked, setPicked] = useState(null);
  const [stars, setStars] = useState(0);
  const [done, setDone] = useState(false);

  const isAr = isRTL || locale === 'ar';
  const round = ROUNDS[roundIdx % ROUNDS.length];
  const current = round[qIdx];
  const [prompt, options, praise, retry] = isAr ? current.ar : current.en;
  const isCorrect = picked === current.correct;

  const choose = (idx) => {
    if (picked === current.correct) return;
    setPicked(idx);
    if (idx === current.correct) setStars((n) => n + 1);
  };

  const nextQuestion = () => {
    if (qIdx + 1 < round.length) {
      setQIdx((i) => i + 1);
      setPicked(null);
    } else {
      setDone(true);
    }
  };

  const startNewRound = () => {
    setRoundIdx((r) => (r + 1) % ROUNDS.length);
    setQIdx(0);
    setPicked(null);
    setDone(false);
  };

  return (
    <section
      className="rounded-2xl border-2 border-[var(--wn-border-strong)] bg-[var(--wn-surface)] p-5 shadow-sm space-y-4"
      aria-label={isAr ? 'تحدي البطل القرآني' : 'Quran Champion Mini-Challenge'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)]"
            aria-hidden="true"
          >
            <Sparkles size={22} />
          </span>
          <div>
            <h3 className="text-base font-black text-[var(--wn-heading)]">
              {isAr ? 'تحدي البطل القرآني' : 'Quran Champion Mini-Challenge'}
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {done
                ? (isAr ? 'أتممت هذه الجولة بنجاح!' : 'Round completed!')
                : (isAr ? `السؤال ${qIdx + 1} من ${round.length}` : `Question ${qIdx + 1} of ${round.length}`)}
            </p>
          </div>
        </div>

        <span className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] px-3.5 text-sm font-black text-[var(--wn-text-gold)]">
          <Star size={15} aria-hidden="true" />
          <span>{stars} {isAr ? 'نجوم اليوم' : 'Stars today'}</span>
        </span>
      </div>

      {done ? (
        <div
          className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 text-center space-y-3"
          aria-live="polite"
        >
          <p className="text-base font-black text-[var(--wn-heading)]">
            {isAr ? '🌟 ما شاء الله! أتممت أسئلة التحدي بذكاء وهمّة!' : '🌟 MashaAllah! You completed all 3 challenge questions!'}
          </p>
          <button
            type="button"
            onClick={startNewRound}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-5 text-sm font-black text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>{isAr ? 'جولة جديدة' : 'New round'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm sm:text-base font-bold text-[var(--wn-text-primary)] text-start">{prompt}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {options.map((opt, idx) => {
              const isSelected = picked === idx;
              const cls = isSelected && idx === current.correct
                ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)]'
                : isSelected
                  ? 'border-[var(--wn-danger)] bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]';
              return (
                <button
                  key={`${current.id}-${idx}`}
                  type="button"
                  onClick={() => choose(idx)}
                  aria-pressed={isSelected}
                  className={`min-h-[52px] rounded-xl border-2 px-4 py-2.5 text-sm font-bold text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] ${cls}`}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          <div aria-live="polite" className="min-h-[24px]">
            {picked !== null && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm font-bold ${
                  isCorrect
                    ? 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                    : 'border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {isCorrect && <CheckCircle2 size={16} aria-hidden="true" />}
                  <span>{isCorrect ? praise : retry}</span>
                </span>
                {isCorrect && (
                  <button
                    type="button"
                    onClick={nextQuestion}
                    className="min-h-[44px] rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-xs font-black text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                  >
                    {qIdx + 1 < round.length ? (isAr ? 'السؤال التالي' : 'Next') : (isAr ? 'إنهاء الجولة' : 'Finish')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
