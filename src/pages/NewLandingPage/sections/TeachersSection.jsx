import { memo, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Award, BookOpenCheck, GraduationCap, Headphones, Heart, Languages, Play, RotateCcw, ShieldCheck, Star, UserRoundCheck, Video, Volume2, X } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import TeacherAvatar from '../../../components/shared/TeacherAvatar';
import WahyVideoPlayer from '../../../components/shared/WahyVideoPlayer';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';
import { prefetchTeacherBundle } from '../../../lib/teacherProfileCache';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { resolveIntlLocale } from '../../../lib/locale';
import { buildTeacherPreviewClips } from '../../../lib/teacherMedia';
import { buildTrialUrlWithJourney, mergeTrialJourney } from '../../../lib/trialJourney';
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

const TeacherCard = memo(function TeacherCard({ teacher, copy, activeClipId, onSelectClip }) {
  const { locale, isRTL, t } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const id = String(teacher._id || teacher.id || '');
  const profilePath = teacher.slug
    ? `/t/${encodeURIComponent(teacher.slug)}`
    : `/teachers/${encodeURIComponent(id)}`;
  const name = teacher.user?.name || teacher.personalInfo?.fullName || copy.approvedScholar;
  const isFemale = resolveTeacherGender(teacher) === 'female';
  const photo = isFemale ? '' : teacher.media?.profilePhoto;
  const clips = buildTeacherPreviewClips(teacher, { locale, limit: 3 });
  const activeClip = activeClipId ? clips.find((c) => c.id === activeClipId) || null : null;
  const rating = Number(teacher.rating?.average);
  const reviewCount = Number(teacher.rating?.count);
  const experience = Number(teacher.quranInfo?.teachingExperience);
  const ijazaType = String(teacher.quranInfo?.ijazaType || '').trim();
  const portfolioCount = Number(teacher.portfolioApprovedCount || 0);
  const names = (Array.isArray(teacher.languages) ? teacher.languages : [])
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => languageName(item, locale, t));
  const topics = teacher.quranInfo?.specializations;
  const specialties = [...new Set((Array.isArray(topics) ? topics : [])
    .filter((topic) => typeof topic === 'string' && topic.trim())
    .map((topic) => copy.specialties[topic] || specName(topic, locale, t)))].slice(0, 3);
  const intlLocale = resolveIntlLocale(locale);
  const linkLabel = locale === 'ar' ? 'عرض الملف والمعرض الكامل' : copy.viewProfile;

  return (
    <article className={`wn-tutor-card ${isFemale ? 'wn-tutor-card--ladies' : ''}`}>
      <div className="wn-tutor-card__top">
        {isFemale ? (
          <div className="wn-tutor-card__seal" aria-hidden="true">
            <WahyNamaaEmblem size={44} variant="light" seal decorative />
          </div>
        ) : (
          <div className="wn-tutor-card__arch-frame">
            <TeacherAvatar src={photo} name={name} alt="" size="lg" className="wn-tutor-card__avatar" />
          </div>
        )}
        <div>
          <h3><bdi>{name}</bdi></h3>
          <div className="wn-tutor-card__facts">
            {isFemale ? (
              <span className="wn-tutor-card__privacy-pill">
                <ShieldCheck size={13} aria-hidden="true" />
                {locale === 'ar' ? 'قسم السيدات · خصوصية تامة' : 'Ladies · Private'}
              </span>
            ) : teacher.isVerified ? (
              <span><UserRoundCheck size={15} aria-hidden="true" />{copy.approvedProfile}</span>
            ) : null}
            {rating > 0 && rating <= 5 && reviewCount > 0 && (
              <span className="wn-tutor-card__rating-pill"><Star size={14} fill="currentColor" aria-hidden="true" />
                <bdi>{rating.toLocaleString(intlLocale, { maximumFractionDigits: 1 })} ({reviewCount.toLocaleString(intlLocale)})</bdi>
              </span>
            )}
          </div>
        </div>
      </div>
      {ijazaType && (
        <div className="wn-tutor-card__ijaza">
          <Award size={15} aria-hidden="true" />
          <span>{ijazaType}</span>
        </div>
      )}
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
      {(experience > 0 || portfolioCount > 0) && (
        <div className="wn-tutor-card__meta-row">
          {experience > 0 && Number.isFinite(experience) && (
            <span><Award size={15} aria-hidden="true" />{experience.toLocaleString(intlLocale)} {copy.yearsExp}</span>
          )}
          {portfolioCount > 0 && (
            <span className="wn-tutor-card__works-pill">
              <Video size={14} aria-hidden="true" />
              {portfolioCount.toLocaleString(intlLocale)} {locale === 'ar' ? 'أعمال منشورة' : 'published works'}
            </span>
          )}
        </div>
      )}
      {clips.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {clips.map((clip) => {
              const isSelected = activeClip?.id === clip.id;
              return (
                <button
                  key={clip.id}
                  type="button"
                  className={`wn-tutor-card__sample ${isSelected ? 'is-playing' : ''}`}
                  aria-expanded={isSelected}
                  onClick={() => onSelectClip(isSelected ? null : { teacherId: id, clipId: clip.id })}
                >
                  {isSelected ? <X size={14} aria-hidden="true" /> : (clip.kind === 'video' ? <Play size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />)}
                  <span className="truncate max-w-[165px]">
                    {isSelected ? (locale === 'ar' ? 'إغلاق المشغّل' : 'Close') : clip.label}
                  </span>
                </button>
              );
            })}
          </div>
          {activeClip && (
            <div className="wn-tutor-card__inline-player">
              {activeClip.kind === 'video' ? (
                <WahyVideoPlayer
                  src={activeClip.url}
                  title={activeClip.label}
                  locale={locale}
                  compact
                  autoPlay
                  onClose={() => onSelectClip(null)}
                />
              ) : (
                <audio key={activeClip.url} controls autoPlay controlsList="nodownload" preload="metadata" src={activeClip.url} className="w-full p-2" />
              )}
            </div>
          )}
        </div>
      )}
      <LocalizedLink
        className="wn-tutor-card__link"
        to={profilePath}
        locale={locale}
        aria-label={linkLabel + ' · ' + name}
        onMouseEnter={() => prefetchTeacherBundle(teacher.slug || id)}
        onFocus={() => prefetchTeacherBundle(teacher.slug || id)}
      >
        {linkLabel}
        <ArrowIcon size={17} aria-hidden="true" />
      </LocalizedLink>
    </article>
  );
});

export default function TeachersSection({ trialPath = '/free-trial', audience = '' }) {
  const { locale, isRTL, t } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(TEACHERS_COPY, locale, isRTL);
  const [teachers, setTeachers] = useState([]);
  const [status, setStatus] = useState('loading');
  const [divisionFilter, setDivisionFilter] = useState(() => (
    audience === 'women' ? 'female' : audience === 'men' ? 'male' : 'all'
  ));
  const [retryCount, setRetryCount] = useState(0);
  const [activeSample, setActiveSample] = useState(null);
  const [discoverClips, setDiscoverClips] = useState([]);
  const [activeDiscoverId, setActiveDiscoverId] = useState('');

  useEffect(() => {
    if (audience === 'women') setDivisionFilter('female');
    else if (audience === 'men') setDivisionFilter('male');
    else setDivisionFilter('all');
  }, [audience]);

  useEffect(() => {
    let active = true;
    const qs = divisionFilter === 'all' ? 'limit=6' : `gender=${encodeURIComponent(divisionFilter)}&limit=6`;
    fetch(`/api/teacher-portfolio/discover?${qs}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        setDiscoverClips(Array.isArray(data?.clips) ? data.clips : []);
        setActiveDiscoverId('');
      })
      .catch(() => {
        if (active) setDiscoverClips([]);
      });
    return () => { active = false; };
  }, [divisionFilter]);

  const handleToggleDiscoverClip = useCallback((clip) => {
    if (!clip) return;
    const nextId = activeDiscoverId === clip._id ? '' : clip._id;
    setActiveDiscoverId(nextId);
    setActiveSample(null);
    if (nextId && clip.source === 'portfolio') {
      fetch(`/api/teacher-portfolio/public/${encodeURIComponent(clip._id)}/engage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'play' }),
      }).catch(() => {});
    }
  }, [activeDiscoverId]);

  const reloadTeachers = useCallback(() => {
    setStatus('loading');
    setRetryCount((count) => count + 1);
  }, []);

  useEffect(() => {
    let active = true;

    async function loadTeachers() {
      try {
        const requests = divisionFilter === 'all'
          ? [
              fetch('/api/teachers?gender=male&limit=3&sortBy=rating&sortOrder=desc'),
              fetch('/api/teachers?gender=female&limit=3&sortBy=rating&sortOrder=desc'),
            ]
          : [fetch(`/api/teachers?gender=${encodeURIComponent(divisionFilter)}&limit=3&sortBy=rating&sortOrder=desc`)];
        const responses = await Promise.all(requests);
        if (responses.some((res) => !res.ok)) throw new Error('teachers-unavailable');
        const payloads = await Promise.all(responses.map((res) => res.json()));
        if (!active) return;

        let merged = [];
        if (divisionFilter === 'all') {
          const males = Array.isArray(payloads[0]?.teachers) ? payloads[0].teachers : [];
          const females = Array.isArray(payloads[1]?.teachers) ? payloads[1].teachers : [];
          for (let i = 0; i < 3; i += 1) {
            if (males[i]) merged.push(males[i]);
            if (females[i]) merged.push(females[i]);
          }
        } else {
          merged = Array.isArray(payloads[0]?.teachers) ? payloads[0].teachers : [];
        }

        const seen = new Set();
        const unique = merged.filter((teacher) => {
          const tid = String(teacher?._id || teacher?.id || '');
          if (!tid || seen.has(tid)) return false;
          seen.add(tid);
          return true;
        });
        setTeachers(unique.slice(0, 6));
        setStatus('ready');
      } catch {
        if (!active) return;
        setTeachers([]);
        setStatus('error');
      }
    }

    loadTeachers();
    return () => { active = false; };
  }, [divisionFilter, retryCount]);

  const visibleTeachers = teachers.slice(0, 3);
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
            <h2 id="wn-heading-faculty" className="wn-home-title">{status === 'ready' && teachers.length === 0 && divisionFilter === 'all' && locale === 'ar' ? 'نساعدك في اختيار المعلّم' : title}</h2>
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
          {status === 'ready' && visibleTeachers.length > 0 && (
            <div className="wn-tutor-grid">
              {visibleTeachers.map((teacher) => {
                const tid = String(teacher._id || teacher.id);
                return (
                  <TeacherCard
                    key={tid}
                    teacher={teacher}
                    copy={copy}
                    activeClipId={activeSample?.teacherId === tid ? activeSample.clipId : ''}
                    onSelectClip={setActiveSample}
                  />
                );
              })}
            </div>
          )}
          {status === 'ready' && visibleTeachers.length === 0 && divisionFilter !== 'all' && (
            <div className="wn-tutor-status">
              <p>{copy.filteredEmpty}</p>
              <LocalizedLink to={directoryLink} locale={locale} className="wn-btn wn-btn--secondary">
                {copy.openDirectory}
              </LocalizedLink>
            </div>
          )}
        </div>

        {/* Wave 3: Sovereign "Listen to Our Tutors" Interactive Recitation Discovery Strip */}
        {discoverClips.length > 0 && (
          <div className="wn-listen-strip" aria-label={locale === 'ar' ? 'استمع لتلاوات معلمينا' : 'Listen to our tutors'}>
            <div className="wn-listen-strip__head">
              <div>
                <span className="wn-listen-strip__kicker">
                  <Headphones size={14} aria-hidden="true" />
                  <span>{locale === 'ar' ? 'استمع قبل أن تختار' : 'Listen before you choose'}</span>
                </span>
                <h3 className="wn-listen-strip__title">
                  {locale === 'ar' ? 'استمع لأصوات وتلاوات معلمينا المجازين' : 'Hear our certified tutors recite'}
                </h3>
              </div>
              <LocalizedLink
                to={directoryLink}
                locale={locale}
                onMouseEnter={() => prefetchRoute('/teachers')}
                className="wn-listen-strip__all"
              >
                <span>{locale === 'ar' ? 'كل المعلمين' : 'All tutors'}</span>
                <ArrowIcon size={15} aria-hidden="true" />
              </LocalizedLink>
            </div>

            <div className="wn-listen-rail">
              {discoverClips.slice(0, 6).map((clip) => {
                const tutor = clip.teacher || {};
                const isFemaleTutor = Boolean(tutor.isFemale);
                const isPlayingClip = activeDiscoverId === clip._id;
                const profileTo = tutor.slug
                  ? `/t/${encodeURIComponent(tutor.slug)}`
                  : `/teachers/${encodeURIComponent(tutor._id)}`;
                const bookTo = buildTrialUrlWithJourney({
                  teacherPreference: tutor._id,
                  teacherName: tutor.name || '',
                  ...(tutor.slug ? { referralSlug: tutor.slug } : {}),
                });
                return (
                  <article key={clip._id} className={`wn-listen-card ${isPlayingClip ? 'is-playing' : ''}`}>
                    <div className="wn-listen-card__top">
                      {isFemaleTutor ? (
                        <div className="wn-listen-card__seal" aria-hidden="true">
                          <WahyNamaaEmblem size={30} variant="light" seal decorative />
                        </div>
                      ) : (
                        <TeacherAvatar
                          src={tutor.avatar}
                          name={tutor.name}
                          alt=""
                          size="sm"
                          className="wn-listen-card__avatar"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <strong className="wn-listen-card__name"><bdi>{tutor.name}</bdi></strong>
                        <span className="wn-listen-card__sub">
                          {isFemaleTutor
                            ? (locale === 'ar' ? 'قسم السيدات · خصوصية تامة' : 'Ladies Section · Private')
                            : (tutor.headline || tutor.ijazaType || (locale === 'ar' ? 'معلّم قرآن معتمد' : 'Certified Tutor'))}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleDiscoverClip(clip)}
                        className={`wn-listen-card__play ${isPlayingClip ? 'is-active' : ''}`}
                        aria-label={isPlayingClip
                          ? (locale === 'ar' ? 'إغلاق المشغل' : 'Close player')
                          : (locale === 'ar' ? `تشغيل ${clip.title}` : `Play ${clip.title}`)}
                      >
                        {isPlayingClip ? <X size={16} aria-hidden="true" /> : <Play size={16} fill="currentColor" aria-hidden="true" />}
                      </button>
                    </div>

                    <div className="wn-listen-card__clipmeta">
                      <span className="wn-listen-card__cliptitle">
                        {clip.surah || clip.title}
                      </span>
                      {clip.likesCount > 0 && (
                        <span className="wn-listen-card__likes">
                          <Heart size={12} aria-hidden="true" />
                          <span>{clip.likesCount}</span>
                        </span>
                      )}
                    </div>

                    {isPlayingClip && (
                      <div className="wn-listen-card__player">
                        {clip.mediaKind === 'audio' ? (
                          <audio
                            controls
                            autoPlay
                            controlsList="nodownload"
                            preload="metadata"
                            src={clip.mediaUrl}
                            className="w-full"
                          />
                        ) : (
                          <WahyVideoPlayer
                            src={clip.mediaUrl}
                            title={clip.surah || clip.title}
                            locale={locale}
                            compact
                            autoPlay
                            onClose={() => setActiveDiscoverId('')}
                          />
                        )}
                      </div>
                    )}

                    <div className="wn-listen-card__actions">
                      <LocalizedLink
                        to={profileTo}
                        locale={locale}
                        onMouseEnter={() => prefetchTeacherBundle(tutor.slug || tutor._id)}
                        className="wn-listen-card__link"
                      >
                        {locale === 'ar' ? 'عرض الملف' : 'View Profile'}
                      </LocalizedLink>
                      <LocalizedLink
                        to={bookTo}
                        locale={locale}
                        onClick={() => {
                          mergeTrialJourney({
                            teacherPreference: tutor._id,
                            teacherName: tutor.name || '',
                            ...(tutor.slug ? { referralSlug: tutor.slug } : {}),
                          });
                        }}
                        className="wn-listen-card__cta"
                      >
                        {locale === 'ar' ? 'احجز مجاناً' : 'Free Trial'}
                      </LocalizedLink>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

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
