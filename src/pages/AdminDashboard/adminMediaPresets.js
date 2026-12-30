export const ADMIN_MEDIA_TYPES = [
  { value: 'video_recitation', ar: 'فيديو (أي موضوع — عنوان مخصص)', en: 'Video (Custom Title — Any Topic)' },
  { value: 'lesson_clip', ar: 'شرح ودرس تعليمي', en: 'Lesson / Teaching Clip' },
  { value: 'audio_recitation', ar: 'مقطع صوتي', en: 'Audio Clip' },
  { value: 'credential_post', ar: 'شهادة / إجازة موثّقة', en: 'Verified Certificate / Ijazah' },
  { value: 'article_post', ar: 'منشور نصي', en: 'Written Post' },
];

export const VIDEO_DESCRIPTION_TEMPLATES = [
  {
    id: 'intro_motion',
    arLabel: 'قالب: فيديو تعريفي موشن جرافيك',
    enLabel: 'Template: Intro Motion-Graphic',
    titleAr: 'التعريف بأسلوب التدريس وتبسيط التجويد',
    titleEn: 'Teaching Style & Practical Tajweed Intro',
    descAr: 'فيديو تعريفي يوضح منهجية المعلّم في تبسيط أحكام التجويد ومخارج الحروف خطوة بخطوة، مع خطة حفظ ومراجعة عملية تناسب الكبار والمشغولين والطلاب في كل المستويات داخل أكاديمية وَحْيٌ وَنَمَاء.',
    descEn: 'Introductory clip showcasing a clear, practical approach to Tajweed and structured Quran memorization tailored for learners at every level.',
    collectionAr: 'فيديوهات تعريفية',
  },
  {
    id: 'recitation_sample',
    arLabel: 'قالب: نموذج تلاوة خاشعة',
    enLabel: 'Template: Recitation Sample',
    titleAr: 'نموذج تلاوة متقنة مع ضبط الأحكام',
    titleEn: 'Mastered Quran Recitation Sample',
    descAr: 'استمع إلى نموذج من تلاوة المعلّم بتطبيق دقيق لأحكام التجويد ومخارج الحروف والوقف والابتداء، لتتعرف على جودة التلقين والأداء قبل حجز حصتك التجريبية المجانية.',
    descEn: 'Listen to a live recitation sample demonstrating precise Makharij, Tajweed rules, and calm pacing before booking your free trial.',
    collectionAr: 'تلاوات خاشعة',
  },
  {
    id: 'kids_method',
    arLabel: 'قالب: أسلوب تأسيس الأطفال',
    enLabel: 'Template: Kids Foundation Style',
    titleAr: 'منهجية تأسيس القراءة وتحفيظ الأطفال',
    titleEn: 'Kids Reading Foundation & Memorization Method',
    descAr: 'نموذج تطبيقي لكيفية تعليم الأطفال القراءة بالقاعدة النورانية وتحفيظ قصار السور بأسلوب مشجّع وتفاعلي يحبّب الأبناء في كتاب الله مع متابعة دورية لولي الأمر.',
    descEn: 'Practical look at teaching children Noorani Qaida reading and Quran memorization in a warm, engaging format with parent updates.',
    collectionAr: 'تأسيس الأطفال',
  },
  {
    id: 'ijazah_sanad',
    arLabel: 'قالب: إقراء وإجازة بالسند',
    enLabel: 'Template: Ijazah & Sanad Recitation',
    titleAr: 'تلاوة تحقيق وإقراء بالسند المتصل',
    titleEn: 'Tahqiq Recitation & Sanad Ijazah Preview',
    descAr: 'عرض تطبيقي لقراءة التحقيق وضبط أصول الرواية لطلاب الإقراء والراغبين في ختم القرآن الكريم ونيل الإجازة بالسند المتصل في أكاديمية وَحْيٌ وَنَمَاء.',
    descEn: 'Tahqiq-level recitation preview tailored for advanced learners preparing for full Khatmah and connected Sanad Ijazah.',
    collectionAr: 'الإقراء والإجازة',
  },
];

export const POPULAR_SURAHS = [
  'سورة الفاتحة',
  'سورة البقرة',
  'سورة آل عمران',
  'سورة الكهف',
  'سورة مريم',
  'سورة يس',
  'سورة الرحمن',
  'سورة الملك',
  'سورة النبأ',
  'سورة الضحى',
  'سورة الشرح',
  'سورة الأعلى',
  'سورة الإخلاص والمعوذتان',
];

export const POPULAR_RIWAYAT = [
  'حفص عن عاصم',
  'شعبة عن عاصم',
  'ورش عن نافع',
  'قالون عن نافع',
  'القراءات العشر',
];

export const COLLECTION_PRESETS = [
  'فيديو تعريفي',
  'موشن جرافيك',
  'شرح التجويد',
  'تأسيس الأطفال',
  'تلاوة قرآنية',
  'نصائح لولي الأمر',
  'الإقراء والإجازة',
];

const JUNK_FILENAME_RE = /^(vid|img|mov|mp4|aud|ptt|wa|whatsapp|screen|recording|record|audio|video|clip|file|untitled|document|download|trimmed|export|copy)[\s_-]*[\d\w-]*$/i;

export function suggestCleanTitleFromFilename(filename = '') {
  const base = String(filename || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (base.length < 3) return '';
  if (JUNK_FILENAME_RE.test(base)) return '';
  if (/^[\d\s.:+-]+$/.test(base)) return '';
  if (/^(whatsapp\s+(video|audio)|screen\s+recording|video\s+\d)/i.test(base)) return '';
  return base.slice(0, 120);
}

export function detectMediaDuration(file) {
  return new Promise((resolve) => {
    if (!file || typeof window === 'undefined' || typeof URL === 'undefined') {
      resolve(0);
      return;
    }
    const mime = String(file.type || '').toLowerCase();
    const isAudio = mime.startsWith('audio/');
    const isVideo = mime.startsWith('video/');
    if (!isAudio && !isVideo) {
      resolve(0);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const el = document.createElement(isAudio ? 'audio' : 'video');
    let settled = false;
    const finish = (seconds) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(seconds) && seconds > 0 ? Math.min(3600, Math.round(seconds)) : 0);
    };
    const timer = window.setTimeout(() => finish(0), 4000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(el.duration);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    el.src = objectUrl;
  });
}

export function formatDurationBadge(seconds = 0) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return '';
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}
