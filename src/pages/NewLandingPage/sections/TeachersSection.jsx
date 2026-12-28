import { memo, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Award, BookOpenCheck, GraduationCap, Languages, RotateCcw, Star, UserRoundCheck } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import TeacherAvatar from '../../../components/shared/TeacherAvatar';
import { prefetchTeacherBundle } from '../../../lib/teacherProfileCache';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { resolveIntlLocale } from '../../../lib/locale';
import { languageName, specName } from '../../TeacherProfile/teacherLabels';
import { TEACHERS_COPY, handleRovingKeyDown, pickLocale } from '../landingI18nPart2';
import './teacher-cards.css';

const FILTER_KEYS = ['all', 'male', 'female'];
const MATCHING = {
  ar: ['اختر معلّمك أو اطلب ترشيحًا', 'أخبرنا بهدفك والوقت المناسب لك لنساعدك في اختيار معلّم أو معلّمة.', 'رشّحوا لي معلّمًا'],
  en: ['Choose your teacher or ask us for a match', 'Tell us your goal and preferred time so we can help you find a teacher.', 'Help me choose'],
  fr: ['Choisissez votre enseignant', 'Parlez-nous de votre objectif et de vos disponibilités pour obtenir une recommandation.', 'Aidez-moi à choisir'],
  de: ['Wähle deine Lehrkraft', 'Nenne uns dein Ziel und deine Wunschzeit. Wir helfen dir bei der Auswahl.', 'Lehrkraft empfehlen'],
  tr: ['Öğretmenini seç', 'Hedefini ve sana uygun zamanı paylaş, öğretmen seçiminde yardımcı olalım.', 'Öğretmen önerin'],
  ur: ['اپنا استاد منتخب کریں', 'اپنا مقصد اور مناسب وقت بتائیں، ہم استاد منتخب کرنے میں آپ کی مدد کریں گے۔', 'استاد تجویز کریں'],
  id: ['Pilih guru Anda', 'Sampaikan tujuan dan waktu yang Anda inginkan agar kami dapat membantu memilih guru.', 'Bantu saya memilih'],
  ms: ['Pilih guru anda', 'Beritahu kami matlamat dan masa pilihan anda supaya kami boleh membantu memilih guru.', 'Cadangkan guru'],
  ku: ['مامۆستاکەت هەڵبژێرە', 'ئامانج و کاتی گونجاوت پێمان بڵێ بۆ ئەوەی یارمەتیت بدەین لە هەڵبژاردنی مامۆستا.', 'مامۆستایەکم بۆ پێشنیار بکەن'],
};

function resolveTeacherGender(teacher) {
  const raw = String(
    teacher?.personalInfo?.gender
    || teacher?.user?.gender
    || teacher?.gender
    || '',
  ).toLowerCase();
  if (raw === 'female' || raw === 'women') return 'female';
  if (raw === 'male' || raw === 'men') return 'male';
  const specs = teacher?.quranInfo?.specializations || [];
  if (Array.isArray(specs) && specs.includes('women')) return 'female';
  return 'unknown';
}

const TeacherCard = memo(function TeacherCard({ teacher, copy }) {
  const { locale, isRTL, t } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const id = teacher._id || teacher.id;
  const name = teacher.user?.name || teacher.personalInfo?.fullName || copy.approvedScholar;
  const photo = resolveTeacherGender(teacher) === 'female' ? '' : teacher.media?.profilePhoto;
  const rating = Number(teacher.rating?.average);
  const reviewCount = Number(teacher.rating?.count);
  const experience = Number(teacher.quranInfo?.teachingExperience);
  const names = (Array.isArray(teacher.languages) ? teacher.languages : [])
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => languageName(item, locale, t));
  const topics = teacher.quranInfo?.specializations;
  const specialties = [...new Set((Array.isArray(topics) ? topics : [])
    .filter((topic) => typeof topic === 'string' && topic.trim())
    .map((topic) => copy.specialties[topic] || specName(topic, locale, t)))].slice(0, 3);
  const intlLocale = resolveIntlLocale(locale);
  const linkLabel = locale === 'ar' ? 'عرض الملف والمواعيد' : copy.viewProfile;

  return (
    <article className="wn-tutor-card">
      <div className="wn-tutor-card__top">
        <TeacherAvatar src={photo} name={name} alt="" size="lg" className="wn-tutor-card__avatar" />
        <div>
          <h3><bdi>{name}</bdi></h3>
          <div className="wn-tutor-card__facts">
            {teacher.isVerified && <span><UserRoundCheck size={15} aria-hidden="true" />{copy.approvedProfile}</span>}
            {rating > 0 && rating <= 5 && reviewCount > 0 && (
              <span><Star size={14} fill="currentColor" aria-hidden="true" />
                <bdi>{rating.toLocaleString(intlLocale, { maximumFractionDigits: 1 })} ({reviewCount.toLocaleString(intlLocale)})</bdi>
              </span>
            )}
          </div>
        </div>
      </div>
      {specialties.length > 0 && (
        <div className="wn-tutor-card__line">
          <BookOpenCheck size={17} aria-hidden="true" />
          <span>{specialties.join(' · ')}</span>
        </div>
      )}
      {names.length > 0 && (
        <div className="wn-tutor-card__line">
          <Languages size={17} aria-hidden="true" />
          <span>{names.join(' · ')}</span>
        </div>
      )}
      {experience > 0 && Number.isFinite(experience) && (
        <div className="wn-tutor-card__line">
          <Award size={17} aria-hidden="true" />
          <span>{experience.toLocaleString(intlLocale)} {copy.yearsExp}</span>
        </div>
      )}
      <LocalizedLink
        className="wn-tutor-card__link"
        to={'/teachers/' + encodeURIComponent(id)}
        locale={locale}
        aria-label={linkLabel + ' · ' + name}
        onMouseEnter={() => prefetchTeacherBundle(id)}
        onFocus={() => prefetchTeacherBundle(id)}
      >
        {linkLabel}
        <ArrowIcon size={17} aria-hidden="true" />
      </LocalizedLink>
    </article>
  );
});

export default function TeachersSection({ trialPath = '/free-trial' }) {
  const { locale, isRTL, t } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(TEACHERS_COPY, locale, isRTL);
  const [teachers, setTeachers] = useState([]);
  const [status, setStatus] = useState('loading');
  const [divisionFilter, setDivisionFilter] = useState('all');
  const [retryCount, setRetryCount] = useState(0);

  const reloadTeachers = useCallback(() => {
    setStatus('loading');
    setRetryCount((count) => count + 1);
  }, []);

  useEffect(() => {
    let active = true;

    async function loadTeachers() {
      try {
        const response = await fetch('/api/teachers?limit=6&sortBy=rating&sortOrder=desc');
        if (!response.ok) throw new Error('teachers-unavailable');
        const payload = await response.json();
        if (!active) return;
        setTeachers(Array.isArray(payload?.teachers) ? payload.teachers.filter((teacher) => teacher?._id || teacher?.id).slice(0, 6) : []);
        setStatus('ready');
      } catch {
        if (!active) return;
        setTeachers([]);
        setStatus('error');
      }
    }

    loadTeachers();
    return () => { active = false; };
  }, [retryCount]);

  const filteredTeachers = teachers
    .filter((teacher) => divisionFilter === 'all' || resolveTeacherGender(teacher) === divisionFilter)
    .slice(0, 3);
  const directoryLink = divisionFilter === 'all' ? '/teachers' : '/teachers?gender=' + divisionFilter;
  const [title, description, matchLabel] = MATCHING[locale] || MATCHING.en;
  const filters = locale === 'ar'
    ? ['الكل', 'معلّمون', 'معلّمات']
    : [copy.filterAll, copy.filterMale, copy.filterFemale];

  return (
    <section id="teachers" aria-labelledby="wn-heading-faculty" className="wn-home-section wn-home-section--white wn-tutor-section">
      <div id="faculty" className="page-container">
        <div className="wn-tutor-heading">
          <div>
            {teachers.length > 0 && <span className="wn-approved-eyebrow">{copy.eyebrow}</span>}
            <h2 id="wn-heading-faculty" className="wn-home-title">{status === 'ready' && teachers.length === 0 && locale === 'ar' ? 'نساعدك في اختيار المعلّم' : title}</h2>
          </div>
          {teachers.length > 0 && <LocalizedLink
            to={directoryLink}
            locale={locale}
            onMouseEnter={() => prefetchRoute('/teachers')}
            className="wn-tutor-directory"
          >
            <span>{copy.browseAll}</span>
            <ArrowIcon size={17} aria-hidden="true" />
          </LocalizedLink>}
        </div>
        {teachers.length > 0 && (
          <div className="wn-tutor-filters" role="group" aria-label={copy.filterAria}>
            {FILTER_KEYS.map((key, index) => (
              <button
                key={key}
                type="button"
                aria-pressed={divisionFilter === key}
                aria-controls="wn-faculty-results"
                onClick={() => setDivisionFilter(key)}
                onKeyDown={(event) => handleRovingKeyDown({
                  event, keys: FILTER_KEYS, currentKey: key, onSelect: setDivisionFilter, isRTL,
                })}
              >
                {filters[index]}
              </button>
            ))}
          </div>
        )}
        <div id="wn-faculty-results" aria-live="polite" aria-busy={status === 'loading'}>
          {status === 'loading' && (
            <div className="wn-tutor-status" role="status">{copy.loadingText}</div>
          )}
          {status === 'error' && (
            <div className="wn-tutor-status">
              <p>{copy.errorText}</p>
              <button type="button" onClick={reloadTeachers} className="wn-btn wn-btn--secondary">
                <RotateCcw size={15} aria-hidden="true" />
                {t.common?.retry || copy.retry}
              </button>
            </div>
          )}
          {filteredTeachers.length > 0 && (
            <div className="wn-tutor-grid">
              {filteredTeachers.map((teacher) => (
                <TeacherCard key={teacher._id || teacher.id} teacher={teacher} copy={copy} />
              ))}
            </div>
          )}
          {teachers.length > 0 && filteredTeachers.length === 0 && (
            <div className="wn-tutor-status">
              <p>{copy.filteredEmpty}</p>
              <LocalizedLink to={directoryLink} locale={locale} className="wn-btn wn-btn--secondary">
                {copy.openDirectory}
              </LocalizedLink>
            </div>
          )}
        </div>
        <div className="wn-tutor-matching">
          <GraduationCap size={30} aria-hidden="true" />
          <p>{description}</p>
          <LocalizedLink
            to={trialPath}
            locale={locale}
            onMouseEnter={() => prefetchRoute('/free-trial')}
            className="wn-btn wn-btn--primary"
          >
            {matchLabel}
            <ArrowIcon size={16} aria-hidden="true" />
          </LocalizedLink>
        </div>
      </div>
    </section>
  );
}
