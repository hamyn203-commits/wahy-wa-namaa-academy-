import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  FolderOpen,
  GraduationCap,
  Headphones,
  Heart,
  Image as ImageIcon,
  Loader2,
  Pin,
  Play,
  RefreshCw,
  Share2,
  Sparkles,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import api from '../../lib/api';

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds || 0)));
  if (!s) return '';
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function resolveMediaChipLabel(item, meta, isAr) {
  const custom = String(item?.collectionName || '').trim();
  if (custom) return custom;
  if (item?.mediaKind === 'video') {
    if (item.type === 'lesson_clip') return isAr ? 'شرح ودرس' : 'Lesson clip';
    if (item.surah) return isAr ? 'تلاوة مرئية' : 'Video recitation';
    return isAr ? 'فيديو' : 'Video';
  }
  if (item?.mediaKind === 'audio') {
    if (item.surah) return isAr ? 'تلاوة صوتية' : 'Audio recitation';
    return isAr ? 'مقطع صوتي' : 'Audio clip';
  }
  return isAr ? meta.ar : meta.en;
}

const TYPE_META = {
  video_recitation: {
    ar: 'فيديو',
    en: 'Video',
    Icon: Video,
  },
  audio_recitation: {
    ar: 'مقطع صوتي',
    en: 'Audio clip',
    Icon: Headphones,
  },
  lesson_clip: {
    ar: 'شرح ودرس',
    en: 'Teaching clip',
    Icon: GraduationCap,
  },
  article_post: {
    ar: 'منشور وفائدة',
    en: 'Scholarly post',
    Icon: FileText,
  },
  photo_post: {
    ar: 'صور وألبوم',
    en: 'Photo album',
    Icon: ImageIcon,
  },
  credential_post: {
    ar: 'سند وإجازة',
    en: 'Credential',
    Icon: Award,
  },
};

export default function TeacherMediaShowcase({
  portfolioItems = [],
  legacyMediaItems = [],
  legacyAudioItems = [],
  mediaItems = [],
  audioItems = [],
  hasMore = false,
  loadingMore = false,
  onLoadMore = null,
  onShareClip = null,
  isFemale = false,
  locale = 'ar',
  copy,
}) {
  const isAr = locale === 'ar';
  const [filterType, setFilterType] = useState('all');
  const [filterCollection, setFilterCollection] = useState('');
  const [expandedArticles, setExpandedArticles] = useState(() => new Set());
  const [lightbox, setLightbox] = useState(null);
  // Unified inline active player ID — guarantees 100% in-page playback (no popups, no new tabs, one clip plays at a time)
  const [activeMediaId, setActiveMediaId] = useState('');
  const [failedKey, setFailedKey] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [likedIds, setLikedIds] = useState(() => new Set());
  const [playedIds, setPlayedIds] = useState(() => new Set());
  const [statDelta, setStatDelta] = useState({});

  const combinedItems = useMemo(() => {
    const seenUrls = new Set();
    const list = [];

    for (const item of portfolioItems) {
      if (!item) continue;
      if (item.mediaUrl) seenUrls.add(item.mediaUrl);
      list.push({
        id: String(item._id),
        isPortfolioPost: true,
        type: item.type || 'video_recitation',
        title: item.title,
        description: item.description || '',
        collectionName: item.collectionName || '',
        surah: item.surah || '',
        riwayah: item.riwayah || '',
        mediaKind: item.mediaKind || (item.type === 'audio_recitation' ? 'audio' : item.type === 'photo_post' ? 'image' : (item.type === 'credential_post' || item.type === 'article_post') ? 'none' : 'video'),
        mediaUrl: item.mediaUrl || '',
        galleryImages: Array.isArray(item.galleryImages) ? item.galleryImages : [],
        durationSeconds: Number(item.durationSeconds || 0),
        isPinned: Boolean(item.isPinned),
        isMotionGraphicOrScreen: Boolean(item.isMotionGraphicOrScreen),
        playsCount: Number(item.playsCount || 0),
        likesCount: Number(item.likesCount || 0),
        publishedAt: item.publishedAt || item.createdAt || null,
      });
    }

    const rawVideos = legacyMediaItems.length ? legacyMediaItems : mediaItems;
    for (const vid of rawVideos) {
      if (!vid?.url || seenUrls.has(vid.url)) continue;
      seenUrls.add(vid.url);
      const isLesson = vid.key === 'method' || vid.key === 'intro';
      list.push({
        id: `legacy-v-${vid.key}`,
        isPortfolioPost: false,
        type: isLesson ? 'lesson_clip' : 'video_recitation',
        title: vid.title,
        description: '',
        surah: '',
        riwayah: '',
        mediaKind: 'video',
        mediaUrl: vid.url,
        durationSeconds: 0,
        isPinned: false,
        isMotionGraphicOrScreen: isFemale,
        playsCount: 0,
        likesCount: 0,
        publishedAt: null,
      });
    }

    const rawAudios = legacyAudioItems.length ? legacyAudioItems : audioItems;
    rawAudios.forEach((audioUrl, idx) => {
      if (!audioUrl || seenUrls.has(audioUrl)) return;
      seenUrls.add(audioUrl);
      list.push({
        id: `legacy-a-${idx}`,
        isPortfolioPost: false,
        type: 'audio_recitation',
        title: String(copy?.audioClipLabel || (isAr ? 'تلاوة صوتية {index}' : 'Audio recitation {index}')).replace('{index}', String(idx + 1)),
        description: '',
        surah: '',
        riwayah: '',
        mediaKind: 'audio',
        mediaUrl: audioUrl,
        durationSeconds: 0,
        isPinned: false,
        isMotionGraphicOrScreen: true,
        playsCount: 0,
        likesCount: 0,
        publishedAt: null,
      });
    });

    return list;
  }, [portfolioItems, legacyMediaItems, mediaItems, legacyAudioItems, audioItems, isFemale, copy, isAr]);

  const counts = useMemo(() => {
    const c = { all: combinedItems.length, video_recitation: 0, audio_recitation: 0, lesson_clip: 0, article_post: 0, photo_post: 0, credential_post: 0 };
    for (const item of combinedItems) {
      if (Object.prototype.hasOwnProperty.call(c, item.type)) c[item.type] += 1;
    }
    return c;
  }, [combinedItems]);

  const collections = useMemo(() => {
    const set = new Set();
    for (const item of combinedItems) {
      if (item.collectionName) set.add(item.collectionName);
    }
    return Array.from(set);
  }, [combinedItems]);

  const filteredItems = useMemo(() => {
    let list = filterType === 'all' ? combinedItems : combinedItems.filter((item) => item.type === filterType);
    if (filterCollection) {
      list = list.filter((item) => item.collectionName === filterCollection);
    }
    return list;
  }, [combinedItems, filterType, filterCollection]);

  const recordPlay = (item) => {
    if (!item?.isPortfolioPost || playedIds.has(item.id)) return;
    setPlayedIds((prev) => new Set(prev).add(item.id));
    setStatDelta((prev) => ({
      ...prev,
      [item.id]: {
        plays: (prev[item.id]?.plays || 0) + 1,
        likes: prev[item.id]?.likes || 0,
      },
    }));
    api.post(`/api/teacher-portfolio/public/${encodeURIComponent(item.id)}/engage`, { action: 'play' }).catch(() => {});
  };

  const handlePlayInline = (item) => {
    setFailedKey('');
    setActiveMediaId(item.id);
    recordPlay(item);
  };

  const handleLike = (item) => {
    if (!item?.isPortfolioPost || likedIds.has(item.id)) return;
    setLikedIds((prev) => new Set(prev).add(item.id));
    setStatDelta((prev) => ({
      ...prev,
      [item.id]: {
        plays: prev[item.id]?.plays || 0,
        likes: (prev[item.id]?.likes || 0) + 1,
      },
    }));
    api.post(`/api/teacher-portfolio/public/${encodeURIComponent(item.id)}/engage`, { action: 'like' }).catch(() => {});
  };

  if (!combinedItems.length) {
    return (
      <section id="teacher-media-showcase" className="wn-tp-card p-6">
        <div className="flex items-center gap-3 text-[var(--wn-text-secondary)]">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]">
            <Video size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[var(--wn-heading)]">{copy?.mediaTitle || (isAr ? 'معرض الأعمال والتلاوات' : 'Portfolio & Recitations')}</h2>
            <p className="text-sm text-[var(--wn-text-tertiary)]">{copy?.noMedia || (isAr ? 'لا توجد أعمال منشورة لهذا المعلم بعد.' : 'No published works yet.')}</p>
          </div>
        </div>
      </section>
    );
  }

  const filterButtons = [
    { id: 'all', label: isAr ? 'كل الأعمال' : 'All works', count: counts.all },
    { id: 'video_recitation', label: isAr ? 'فيديوهات' : 'Videos', count: counts.video_recitation },
    { id: 'audio_recitation', label: isAr ? 'مقاطع صوتية' : 'Audio clips', count: counts.audio_recitation },
    { id: 'lesson_clip', label: isAr ? 'شروحات ودروس' : 'Lesson clips', count: counts.lesson_clip },
    { id: 'article_post', label: isAr ? 'منشورات وفوائد' : 'Scholarly posts', count: counts.article_post },
    { id: 'photo_post', label: isAr ? 'صور وألبومات' : 'Photos & albums', count: counts.photo_post },
    { id: 'credential_post', label: isAr ? 'أسانيد وشهادات' : 'Credentials', count: counts.credential_post },
  ].filter((btn) => btn.id === 'all' || btn.count > 0);

  const spotlightItem = filterType === 'all'
    && !filterCollection
    && filteredItems.length >= 2
    && filteredItems[0]?.isPinned
    && (filteredItems[0]?.mediaKind === 'video' || filteredItems[0]?.mediaKind === 'audio')
    ? filteredItems[0]
    : null;
  const gridItems = spotlightItem ? filteredItems.slice(1) : filteredItems;

  const renderVideoSurface = (item, { isSpotlight = false } = {}) => {
    const meta = TYPE_META[item.type] || TYPE_META.video_recitation;
    const TypeIcon = meta.Icon;
    const durationLabel = formatDuration(item.durationSeconds);
    const chipLabel = resolveMediaChipLabel(item, meta, isAr);
    const posterCalligraphy = item.title || item.surah || (item.type === 'lesson_clip' ? (isAr ? 'شرح ودرس' : 'Lesson Clip') : (isAr ? 'فيديو المعلم' : 'Teacher Video'));
    const posterMetaLine = [
      item.surah && item.surah !== item.title ? item.surah : '',
      item.riwayah || '',
    ].filter(Boolean).join(' · ');
    const isLesson = item.type === 'lesson_clip';
    const isPlaying = activeMediaId === item.id;
    const hasFailed = failedKey === item.id;

    // 100% INLINE IN-PAGE VIDEO PLAYBACK (never leaves the page or opens an overlay!)
    if (isPlaying) {
      return (
        <div className={`wn-tp-inline-player ${isSpotlight ? 'wn-tp-inline-player--spotlight' : ''}`}>
          <button
            type="button"
            onClick={() => setActiveMediaId('')}
            aria-label={isAr ? 'إيقاف وإرجاع البطاقة' : 'Close player'}
            className="wn-tp-inline-player__close"
          >
            <X size={15} aria-hidden="true" />
          </button>
          <video
            key={`${item.mediaUrl}-${retryNonce}`}
            src={item.mediaUrl}
            controls
            autoPlay
            playsInline
            controlsList="nodownload"
            preload="metadata"
            onLoadedData={() => {
              if (failedKey === item.id) setFailedKey('');
            }}
            onError={() => setFailedKey(item.id)}
            className="h-full w-full bg-[var(--wn-mark-obsidian)] object-contain"
          />
          {hasFailed && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-[var(--wn-danger-soft)] px-3.5 py-2 text-xs text-[var(--wn-text-danger)]">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{copy?.mediaLoadError || (isAr ? 'تعذر تشغيل هذا المقطع حاليًا.' : 'Could not play this clip right now.')}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setFailedKey('');
                  setRetryNonce((n) => n + 1);
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 font-bold text-[var(--wn-heading)]"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{copy?.retryBtn || (isAr ? 'إعادة المحاولة' : 'Retry')}</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => handlePlayInline(item)}
        className={`wn-tp-poster ${isLesson ? 'wn-tp-poster--lesson' : 'wn-tp-poster--recitation'} ${isSpotlight ? 'wn-tp-poster--spotlight' : ''}`}
      >
        <span className="wn-tp-poster__frame" aria-hidden="true" />
        <div className="wn-tp-poster__top">
          {item.isPinned && (
            <span className="wn-tp-pin-badge">
              <Pin size={11} aria-hidden="true" />
              <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
            </span>
          )}
          <span className="wn-tp-type-chip">
            <TypeIcon size={11} aria-hidden="true" />
            <span>{chipLabel}</span>
          </span>
        </div>

        <div className="wn-tp-poster__center">
          <span className="wn-tp-poster__calligraphy">{posterCalligraphy}</span>
          {posterMetaLine && (
            <span className="wn-tp-poster__riwayah">✦ {posterMetaLine} ✦</span>
          )}
          <span className="wn-tp-poster__play">
            <Play size={isSpotlight ? 24 : 20} fill="currentColor" aria-hidden="true" />
          </span>
          <span className="wn-tp-poster__cta">
            {item.surah
              ? (isAr ? 'شغّل التلاوة داخل الصفحة' : 'Play recitation inline')
              : (isLesson ? (isAr ? 'شاهد الشرح داخل الصفحة' : 'Play lesson inline') : (isAr ? 'شغّل الفيديو داخل الصفحة' : 'Play video inline'))}
          </span>
        </div>

        <div className="wn-tp-poster__bottom">
          <span className="wn-tp-poster__eq" aria-hidden="true">
            <i /><i /><i /><i /><i /><i />
          </span>
          {durationLabel && <span className="wn-tp-duration-chip">{durationLabel}</span>}
        </div>
      </button>
    );
  };

  return (
    <section id="teacher-media-showcase" className="wn-tp-card p-6 md:p-7 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="wn-tp-section-kicker">
            {isAr ? 'مكتبة المعلم المعتمدة' : 'Verified Scholar Library'}
          </span>
          <h2 className="mt-1 text-xl font-black text-[var(--wn-heading)] flex items-center gap-2">
            <span>{isAr ? 'معرض الأعمال والتلاوات' : 'Living Portfolio & Recitations'}</span>
            <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
              {counts.all}
            </span>
          </h2>
          <p className="mt-1 text-xs text-[var(--wn-text-secondary)]">
            {isAr
              ? 'شغّل أي تلاوة أو شرح مباشرةً داخل الصفحة دون مغادرة ملف المعلم.'
              : 'Play any recitation or teaching clip directly inline without leaving the profile.'}
          </p>
        </div>

        {filterButtons.length > 2 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={isAr ? 'تصنيف أعمال المعلم' : 'Filter portfolio'}>
            {filterButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterType(btn.id)}
                aria-pressed={filterType === btn.id}
                className={`wn-tp-filter-pill px-3.5 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 ${filterType === btn.id ? 'is-active' : ''}`}
              >
                <span>{btn.label}</span>
                <span className="opacity-75">({btn.count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Series / Collections Filter Row (only shown when the teacher organized series) */}
      {collections.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-text-secondary)]">
            <FolderOpen size={14} className="text-[var(--wn-gold)]" aria-hidden="true" />
            <span>{isAr ? 'السلاسل:' : 'Series:'}</span>
          </span>
          <button
            type="button"
            onClick={() => setFilterCollection('')}
            className={`rounded-full px-3 py-1 text-xs font-bold transition ${
              !filterCollection
                ? 'bg-[var(--wn-emerald)] text-white'
                : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
            }`}
          >
            {isAr ? 'الكل' : 'All'}
          </button>
          {collections.map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => setFilterCollection(filterCollection === col ? '' : col)}
              className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                filterCollection === col
                  ? 'bg-[var(--wn-emerald)] text-white'
                  : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border border-[var(--wn-border)]'
              }`}
            >
              {col}
            </button>
          ))}
        </div>
      )}

      {/* 1. Featured Pinned Editorial Spotlight Stage (Inline Playback!) */}
      {spotlightItem && (() => {
        const plays = spotlightItem.playsCount + (statDelta[spotlightItem.id]?.plays || 0);
        const likes = spotlightItem.likesCount + (statDelta[spotlightItem.id]?.likes || 0);
        const isLiked = likedIds.has(spotlightItem.id);
        const isSpotlightPlaying = activeMediaId === spotlightItem.id;
        return (
          <article className="wn-tp-spotlight">
            <div className="wn-tp-spotlight__media">
              {spotlightItem.mediaKind === 'audio' ? (
                <div className="wn-tp-audio-deck h-full justify-center">
                  <div className="flex items-center justify-between gap-2">
                    <span className="wn-tp-pin-badge">
                      <Sparkles size={11} aria-hidden="true" />
                      <span>{spotlightItem.surah ? (isAr ? 'التلاوة المميّزة للمعلّم' : 'Featured Recitation') : (isAr ? 'المقطع المميّز للمعلّم' : 'Featured Clip')}</span>
                    </span>
                    {formatDuration(spotlightItem.durationSeconds) && (
                      <span className="text-xs font-bold text-[var(--wn-gold-soft)]">
                        {formatDuration(spotlightItem.durationSeconds)}
                      </span>
                    )}
                  </div>
                  {spotlightItem.surah && <span className="wn-tp-audio-deck__surah">{spotlightItem.surah}</span>}
                  <div className="wn-tp-audio-wave" aria-hidden="true">
                    {Array.from({ length: 22 }).map((_, idx) => (
                      <span key={idx} style={{ height: `${28 + ((idx * 17) % 68)}%` }} />
                    ))}
                  </div>
                  {isSpotlightPlaying ? (
                    <audio
                      src={spotlightItem.mediaUrl}
                      controls
                      autoPlay
                      controlsList="nodownload"
                      preload="metadata"
                      onPlay={() => recordPlay(spotlightItem)}
                      className="w-full"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePlayInline(spotlightItem)}
                      className="wn-tp-gold-cta min-h-[42px] w-full text-xs"
                    >
                      <Volume2 size={16} aria-hidden="true" />
                      <span>{spotlightItem.surah ? (isAr ? 'استمع إلى التلاوة المميّزة الآن' : 'Listen to featured recitation') : (isAr ? 'استمع إلى المقطع المميّز الآن' : 'Listen to featured clip')}</span>
                    </button>
                  )}
                </div>
              ) : (
                renderVideoSurface(spotlightItem, { isSpotlight: true })
              )}
            </div>
            <div className="wn-tp-spotlight__body">
              <div className="flex flex-wrap items-center gap-2">
                <span className="wn-tp-pin-badge">
                  <Sparkles size={11} aria-hidden="true" />
                  <span>{isAr ? 'العمل المميّز للمعلّم' : 'Featured Scholar Work'}</span>
                </span>
                {spotlightItem.surah && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                    <BookOpen size={11} aria-hidden="true" />
                    {spotlightItem.surah}
                  </span>
                )}
              </div>

              <h3 className="text-lg font-black leading-snug text-[var(--wn-heading)]">
                {spotlightItem.title}
              </h3>

              {spotlightItem.description && (
                <p className="text-sm leading-7 text-[var(--wn-text-secondary)]">
                  {spotlightItem.description}
                </p>
              )}

              <div className="mt-auto space-y-3 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (isSpotlightPlaying ? setActiveMediaId('') : handlePlayInline(spotlightItem))}
                    className="wn-btn wn-btn--primary min-h-[42px] px-4 text-xs font-extrabold"
                  >
                    {isSpotlightPlaying ? <X size={14} aria-hidden="true" /> : <Play size={14} fill="currentColor" aria-hidden="true" />}
                    <span>{isSpotlightPlaying ? (isAr ? 'إيقاف المشغّل' : 'Close player') : (isAr ? 'تشغيل الآن' : 'Play now')}</span>
                  </button>
                  {typeof onShareClip === 'function' && (
                    <button
                      type="button"
                      onClick={() => onShareClip(spotlightItem)}
                      className="wn-btn wn-btn--secondary min-h-[42px] px-3.5 text-xs font-bold"
                    >
                      <Share2 size={14} aria-hidden="true" />
                      <span>{isAr ? 'مشاركة المقطع' : 'Share clip'}</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-2.5 text-xs text-[var(--wn-text-tertiary)]">
                  <div className="flex items-center gap-3.5">
                    <span className="inline-flex items-center gap-1">
                      <Eye size={13} aria-hidden="true" />
                      <span>{plays}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleLike(spotlightItem)}
                      disabled={isLiked}
                      className={`inline-flex items-center gap-1 font-bold transition ${
                        isLiked ? 'text-[var(--wn-danger)]' : 'text-[var(--wn-text-secondary)] hover:text-[var(--wn-danger)]'
                      }`}
                    >
                      <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} aria-hidden="true" />
                      <span>{likes}</span>
                    </button>
                  </div>
                  {spotlightItem.publishedAt && (
                    <span>{new Date(spotlightItem.publishedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')}</span>
                  )}
                </div>
              </div>
            </div>
          </article>
        );
      })()}

      {/* 2. Bespoke Cards Grid (All Inline Playback!) */}
      <div className="grid gap-5 sm:grid-cols-2">
        {gridItems.map((item) => {
          const meta = TYPE_META[item.type] || TYPE_META.video_recitation;
          const plays = item.playsCount + (statDelta[item.id]?.plays || 0);
          const likes = item.likesCount + (statDelta[item.id]?.likes || 0);
          const isLiked = likedIds.has(item.id);
          const durationLabel = formatDuration(item.durationSeconds);

          if (item.type === 'article_post') {
            const isExpanded = expandedArticles.has(item.id);
            const isLong = item.description.length > 260;
            const albumImgs = item.galleryImages?.length
              ? item.galleryImages
              : (item.mediaKind === 'image' && item.mediaUrl ? [{ url: item.mediaUrl, caption: item.title }] : []);
            return (
              <article key={item.id} className={`wn-tp-post-card p-5 flex flex-col gap-3 ${item.isPinned ? 'is-pinned' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
                      <FileText size={12} aria-hidden="true" />
                      <span>{isAr ? 'منشور وفائدة علمية' : 'Scholarly Post'}</span>
                    </span>
                    {item.collectionName && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                        <FolderOpen size={11} aria-hidden="true" />
                        <span>{item.collectionName}</span>
                      </span>
                    )}
                  </div>
                  {item.isPinned && (
                    <span className="wn-tp-pin-badge">
                      <Pin size={11} aria-hidden="true" />
                      <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                    </span>
                  )}
                </div>

                <h3 className="text-base font-black leading-snug text-[var(--wn-heading)]">{item.title}</h3>

                {item.description && (
                  <div className="space-y-1.5">
                    <p className={`text-sm leading-7 text-[var(--wn-text-secondary)] whitespace-pre-line ${!isExpanded && isLong ? 'line-clamp-5' : ''}`}>
                      {item.description}
                    </p>
                    {isLong && (
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedArticles((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          });
                        }}
                        className="text-xs font-extrabold text-[var(--wn-emerald)] hover:underline"
                      >
                        {isExpanded ? (isAr ? 'عرض أقل' : 'Show less') : (isAr ? 'اقرأ المنشور كاملًا' : 'Read full post')}
                      </button>
                    )}
                  </div>
                )}

                {albumImgs.length > 0 && (
                  <div className={`grid gap-2 ${albumImgs.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {albumImgs.map((img, idx) => (
                      <button
                        key={`${item.id}-art-${idx}`}
                        type="button"
                        onClick={() => setLightbox({ images: albumImgs, index: idx, title: item.title })}
                        className="overflow-hidden rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)]"
                      >
                        <img src={img.url} alt={img.caption || item.title} loading="lazy" className="max-h-56 w-full object-cover transition hover:scale-[1.02]" />
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-2.5 text-xs text-[var(--wn-text-tertiary)]">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleLike(item)}
                      disabled={isLiked}
                      className={`inline-flex items-center gap-1 font-bold transition ${
                        isLiked ? 'text-[var(--wn-danger)]' : 'text-[var(--wn-text-secondary)] hover:text-[var(--wn-danger)]'
                      }`}
                    >
                      <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} aria-hidden="true" />
                      <span>{likes}</span>
                    </button>
                    {item.publishedAt && (
                      <span>{new Date(item.publishedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')}</span>
                    )}
                  </div>
                  {typeof onShareClip === 'function' && (
                    <button
                      type="button"
                      onClick={() => onShareClip(item)}
                      className="inline-flex items-center gap-1 font-bold text-[var(--wn-emerald)] hover:underline"
                    >
                      <Share2 size={13} aria-hidden="true" />
                      <span>{isAr ? 'مشاركة' : 'Share'}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          }

          if (item.type === 'credential_post' && item.mediaKind === 'none') {
            return (
              <article key={item.id} className="wn-tp-parchment-card">
                <div className="flex items-center justify-between gap-2">
                  <span className="wn-tp-parchment-seal">
                    <Award size={16} aria-hidden="true" />
                    <span>{isAr ? 'إجازة وسند موثّق' : 'Verified Ijazah & Sanad'}</span>
                  </span>
                  {item.isPinned && (
                    <span className="wn-tp-pin-badge">
                      <Pin size={11} aria-hidden="true" />
                      <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                    </span>
                  )}
                </div>

                <h3 className="wn-tp-parchment-title">{item.title}</h3>

                {item.riwayah && (
                  <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--wn-gold)]/45 bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                    <Sparkles size={12} aria-hidden="true" />
                    <span>{item.riwayah}</span>
                  </span>
                )}

                {item.description && (
                  <p className="text-xs leading-7 text-[var(--wn-text-secondary)]">
                    {item.description}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-gold)]/25 pt-3 text-xs text-[var(--wn-text-tertiary)]">
                  <div className="flex items-center gap-3">
                    {item.isPortfolioPost && (
                      <>
                        <span className="inline-flex items-center gap-1"><Eye size={13} aria-hidden="true" /> {plays}</span>
                        <button
                          type="button"
                          onClick={() => handleLike(item)}
                          disabled={isLiked}
                          className={`inline-flex items-center gap-1 font-bold ${
                            isLiked ? 'text-[var(--wn-danger)]' : 'text-[var(--wn-text-secondary)] hover:text-[var(--wn-danger)]'
                          }`}
                        >
                          <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} aria-hidden="true" />
                          <span>{likes}</span>
                        </button>
                      </>
                    )}
                    {item.publishedAt && (
                      <span>{new Date(item.publishedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')}</span>
                    )}
                  </div>
                  {typeof onShareClip === 'function' && (
                    <button
                      type="button"
                      onClick={() => onShareClip(item)}
                      className="inline-flex items-center gap-1 font-bold text-[var(--wn-emerald)] hover:underline"
                    >
                      <Share2 size={13} aria-hidden="true" />
                      <span>{isAr ? 'مشاركة' : 'Share'}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          }

          return (
            <article key={item.id} className={`wn-tp-post-card ${item.isPinned ? 'is-pinned' : ''}`}>
              {item.mediaKind === 'video' && item.mediaUrl ? (
                renderVideoSurface(item)
              ) : item.mediaKind === 'audio' && item.mediaUrl ? (
                <div className="wn-tp-audio-deck">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.isPinned && (
                        <span className="wn-tp-pin-badge">
                          <Pin size={11} aria-hidden="true" />
                          <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                        </span>
                      )}
                      <span className="wn-tp-type-chip">
                        <Headphones size={11} aria-hidden="true" />
                        <span>{resolveMediaChipLabel(item, meta, isAr)}</span>
                      </span>
                    </div>
                    {durationLabel && <span className="text-xs font-bold text-[var(--wn-gold-soft)]">{durationLabel}</span>}
                  </div>
                  {item.surah && (
                    <span className="wn-tp-audio-deck__surah">{item.surah}</span>
                  )}
                  <div className="wn-tp-audio-wave" aria-hidden="true">
                    {Array.from({ length: 20 }).map((_, idx) => (
                      <span key={idx} style={{ height: `${26 + ((idx * 19) % 70)}%` }} />
                    ))}
                  </div>
                  {activeMediaId === item.id ? (
                    <audio
                      src={item.mediaUrl}
                      controls
                      autoPlay
                      controlsList="nodownload"
                      preload="metadata"
                      onPlay={() => recordPlay(item)}
                      className="w-full"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePlayInline(item)}
                      className="wn-tp-gold-cta min-h-[40px] w-full text-xs"
                    >
                      <Volume2 size={15} aria-hidden="true" />
                      <span>{item.surah ? (isAr ? 'استمع إلى التلاوة الآن' : 'Listen to recitation') : (isAr ? 'استمع إلى المقطع الآن' : 'Listen now')}</span>
                    </button>
                  )}
                </div>
              ) : (item.galleryImages?.length > 0 || (item.mediaKind === 'image' && item.mediaUrl)) ? (() => {
                const albumImgs = item.galleryImages?.length
                  ? item.galleryImages
                  : [{ url: item.mediaUrl, caption: item.title }];
                return (
                  <div className="relative w-full overflow-hidden bg-[var(--wn-emerald-deep)]">
                    <div className={`grid gap-1 ${albumImgs.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      {albumImgs.map((img, idx) => (
                        <button
                          key={`${item.id}-ph-${idx}`}
                          type="button"
                          onClick={() => setLightbox({ images: albumImgs, index: idx, title: item.title })}
                          className={`relative overflow-hidden bg-[var(--wn-surface-soft)] ${
                            albumImgs.length === 1 ? 'aspect-video' : 'aspect-square'
                          } ${albumImgs.length === 3 && idx === 0 ? 'col-span-2 aspect-[2/1]' : ''}`}
                        >
                          <img
                            src={img.url}
                            alt={img.caption || `${item.title} (${idx + 1})`}
                            loading="lazy"
                            className="h-full w-full object-cover transition hover:scale-[1.03]"
                          />
                        </button>
                      ))}
                    </div>
                    <div className="pointer-events-none absolute top-3 inset-inline-start-3 flex gap-1.5">
                      {item.isPinned && (
                        <span className="wn-tp-pin-badge">
                          <Pin size={11} aria-hidden="true" />
                          <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                        </span>
                      )}
                      <span className="wn-tp-type-chip">
                        <ImageIcon size={11} aria-hidden="true" />
                        <span>
                          {isAr ? meta.ar : meta.en}
                          {albumImgs.length > 1 ? ` (${albumImgs.length})` : ''}
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })() : null}

              <div className="flex flex-1 flex-col gap-2.5 p-4">
                <h3 className="text-sm font-extrabold leading-snug text-[var(--wn-heading)]">{item.title}</h3>

                {(item.collectionName || item.surah || item.riwayah) && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.collectionName && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-heading)]">
                        <FolderOpen size={11} className="text-[var(--wn-gold)]" aria-hidden="true" />
                        {item.collectionName}
                      </span>
                    )}
                    {item.surah && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                        <BookOpen size={11} aria-hidden="true" />
                        {item.surah}
                      </span>
                    )}
                    {item.riwayah && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                        <Award size={11} aria-hidden="true" />
                        {item.riwayah}
                      </span>
                    )}
                  </div>
                )}

                {item.description && (
                  <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)] line-clamp-3">
                    {item.description}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-2.5 text-xs text-[var(--wn-text-tertiary)]">
                  <div className="flex items-center gap-3">
                    {item.isPortfolioPost && (
                      <>
                        <span className="inline-flex items-center gap-1" title={isAr ? 'مرات التشغيل' : 'Plays'}>
                          <Eye size={13} aria-hidden="true" />
                          <span>{plays}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleLike(item)}
                          disabled={isLiked}
                          className={`inline-flex items-center gap-1 font-bold transition ${
                            isLiked ? 'text-[var(--wn-danger)]' : 'text-[var(--wn-text-secondary)] hover:text-[var(--wn-danger)]'
                          }`}
                        >
                          <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} aria-hidden="true" />
                          <span>{likes}</span>
                        </button>
                      </>
                    )}
                    {item.publishedAt && (
                      <span>{new Date(item.publishedAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')}</span>
                    )}
                  </div>

                  {typeof onShareClip === 'function' && (
                    <button
                      type="button"
                      onClick={() => onShareClip(item)}
                      className="inline-flex items-center gap-1 font-bold text-[var(--wn-emerald)] hover:underline"
                    >
                      <Share2 size={13} aria-hidden="true" />
                      <span>{isAr ? 'مشاركة' : 'Share'}</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {hasMore && typeof onLoadMore === 'function' && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="wn-btn wn-btn--secondary min-h-[44px] px-6 text-xs font-extrabold"
          >
            {loadingMore ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
            <span>{loadingMore ? (isAr ? 'جاري التحميل…' : 'Loading…') : (isAr ? 'عرض المزيد من الأعمال' : 'Load more works')}</span>
          </button>
        </div>
      )}

      {/* In-Page Photo Album Lightbox */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--wn-border)] px-4 py-3">
              <strong className="truncate text-sm font-black text-[var(--wn-heading)]">
                {lightbox.title} ({lightbox.index + 1} / {lightbox.images.length})
              </strong>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--wn-border)] text-[var(--wn-heading)]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="relative flex max-h-[72vh] items-center justify-center bg-[var(--wn-emerald-deep)]">
              <img
                src={lightbox.images[lightbox.index]?.url}
                alt={lightbox.images[lightbox.index]?.caption || lightbox.title}
                className="max-h-[72vh] w-full object-contain"
              />
              {lightbox.images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setLightbox((prev) => ({
                      ...prev,
                      index: (prev.index - 1 + prev.images.length) % prev.images.length,
                    }))}
                    aria-label={isAr ? 'السابق' : 'Previous'}
                    className="absolute inset-inline-start-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white"
                  >
                    {isAr ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightbox((prev) => ({
                      ...prev,
                      index: (prev.index + 1) % prev.images.length,
                    }))}
                    aria-label={isAr ? 'التالي' : 'Next'}
                    className="absolute inset-inline-end-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white"
                  >
                    {isAr ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
