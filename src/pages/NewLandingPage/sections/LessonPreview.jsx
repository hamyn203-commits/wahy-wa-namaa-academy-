import { useEffect, useRef, useState } from 'react';
import { X, RotateCcw, CheckCircle2 } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { welcomeCopy } from '../welcomeCopy';

const exercises = [
  { word: 'عَنكَ', letters: ['ع', 'ك', 'ن'], answer: 'ك', verse: 2 },
  { word: 'أَنقَضَ', letters: ['ق', 'ض', 'ن'], answer: 'ق', verse: 3 },
];

export default function LessonPreview({ onDismiss }) {
  const { locale } = useI18n();
  const ar = locale === 'ar';
  const dialog = useRef(null);
  const content = useRef(null);
  const [mode, setMode] = useState('exercise');
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState('');
  const [parent, setParent] = useState(false);
  const exercise = exercises[step];
  const correct = exercise.answer === picked;
  const copy = welcomeCopy[locale] || welcomeCopy.en;
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  function go(next, index = 0) {
    setMode(next);
    setStep(index);
    setPicked('');
    content.current.focus({ preventScroll: true });
    dialog.current.scrollTop = 0;
  }
  return (
    <dialog className="wn-sample" ref={dialog} aria-labelledby="lesson-heading"
      onCancel={onDismiss} lang={ar ? 'ar' : 'en'} dir={ar ? 'rtl' : 'ltr'}>
      <div className="wn-sample__head">
        <h2 id="lesson-heading">{ar ? 'تجربة من درس التجويد' : 'Try a Tajweed lesson'}</h2>
        <button type="button" onClick={onDismiss} aria-label={ar ? 'إغلاق' : 'Close'}><X /></button>
      </div>
      <div className="wn-sample__modes">
        {[
          ['exercise', ar ? 'جرّب بنفسك' : 'Exercise'],
          ['report', ar ? 'مثال التقرير' : 'Sample report'],
          ['film', ar ? 'فيديو ١٩ ث' : 'Video · Arabic'],
        ].map(([key, label]) => <button key={key} aria-pressed={mode === key} onClick={() => go(key)}>{label}</button>)}
      </div>
      <div ref={content} tabIndex={-1} className="wn-sample__body" aria-live="polite">
        {mode === 'film' && <video controls playsInline muted autoPlay src="/media/lesson-preview.mp4" aria-label={ar ? 'شرح مكتوب للإخفاء عند الكاف والقاف' : 'Silent Arabic demonstration of Ikhfa'} />}
        {mode === 'exercise' && <>
          <div className="wn-sample__word">
            <small>{ar ? 'سورة الشرح · الآية' : 'Ash-Sharh · verse'} {exercise.verse.toLocaleString(locale)}</small>
            <div dir="rtl" lang="ar">{exercise.word}</div>
          </div>
          <h3>{ar ? 'ما الحرف الذي يلي النون الساكنة؟' : 'Which letter follows the silent noon (ن)?'}</h3>
          <div className="wn-sample__answers" dir="rtl">
            {exercise.letters.map(letter => <button key={letter} lang="ar" onClick={() => setPicked(letter)} aria-pressed={picked === letter}>{letter}</button>)}
          </div>
          <p>{correct ? (ar ? (step ? 'صحيح، يلي النون حرف القاف. هنا أيضًا نُخفي النون مع الغنّة.' : 'صحيح، بعد النون كاف. نُخفي النون الساكنة مع الغنّة. هذا هو الإخفاء الحقيقي.') : 'Correct. Before kaaf and qaaf, we apply ikhfa with a nasal sound.') :
            picked ? (ar ? (step ? 'جرّب مرّة أخرى. الحرف فوقه نقطتان.' : 'جرّب مرّة أخرى. انظر إلى آخر حرف في الكلمة.') : 'Try again. Look immediately after ن.') :
              (ar ? 'اختر حرفًا لتقرأ الشرح. لا نستخدم الميكروفون.' : 'Choose a letter to reveal the explanation. No microphone needed.')}</p>
          {correct && <button className="wn-btn wn-btn--primary" onClick={() => go(step ? 'report' : 'exercise', 1)}>
            <CheckCircle2 size={18} aria-hidden="true" />{step ? (ar ? 'شاهد تمرين البيت' : 'See your practice task') : (ar ? 'جرّب كلمة ثانية' : 'Try another word')}
          </button>}
        </>}
        {mode === 'report' && <>
          <div className="wn-sample__modes">
            <button aria-pressed={!parent} onClick={() => setParent(false)}>{ar ? 'للمتعلّم' : 'Learner'}</button>
            <button aria-pressed={parent} onClick={() => setParent(true)}>{ar ? 'لوليّ الأمر' : 'Parent'}</button>
          </div>
          <div className="wn-sample__card">
            <h3>{ar ? 'الإخفاء عند الكاف والقاف' : 'Ikhfa before kaaf and qaaf'}</h3>
            <p>{parent ? (ar ? 'استمع لطفلك وهو يقرأ الآيتين ٢ و٣ من سورة الشرح. اطلب منه أن يشير إلى موضعَي الإخفاء.' : 'Listen to your child reading verses 2 and 3 of Ash-Sharh. Ask them to point out both examples.') :
              (ar ? 'اقرأ الآيتين ٢ و٣ من سورة الشرح ثلاث مرّات. ركّز على النون في «عَنكَ» و«أَنقَضَ».' : 'Read verses 2 and 3 of Ash-Sharh three times. Focus on noon in both words.')}</p>
            <h3>{ar ? 'في اللقاء القادم' : 'Next lesson'}</h3>
            <p>{ar ? 'يستمع المعلّم إلى التلاوة ويراجع تطبيق الغنّة في الموضعين.' : 'The teacher will listen and check the nasal sound in both words.'}</p>
          </div>
          <LocalizedLink className="wn-btn wn-btn--primary" locale={locale} to={parent ? '/free-trial?program=tajweed&audience=kids' : '/free-trial?program=tajweed'}>{copy.trial}</LocalizedLink>
          <button className="wn-sample__reset" onClick={() => go('exercise')}><RotateCcw size={16} />{ar ? 'إعادة التمرين' : 'Restart'}</button>
        </>}
      </div>
    </dialog>
  );
}
