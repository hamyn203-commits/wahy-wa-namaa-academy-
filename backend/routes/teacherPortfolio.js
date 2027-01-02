const express = require('express');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const Teacher = require('../models/Teacher');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const User = require('../models/User');
const { isMockMode } = require('../config/runtime');
const {
  findMockTeacherById,
  findMockTeacherByUserId,
  getMockTeachers,
  portfolioItems: mockPortfolioItems,
} = require('../mockStore');
const isDBConnected = () => mongoose.connection.readyState === 1;
const useMockStore = () => isMockMode && !isDBConnected();
const { protect, authorize, getAccessSecret, verifyLiveSessionPrincipal } = require('../middleware/auth');
const objectStorage = require('../services/objectStorage');
const { boundedMediaRange } = require('../utils/mediaByteRange');
const { validateMagicBytes } = require('../utils/magicBytes');
const { deleteStoredReference } = require('../utils/storageLifecycle');
const { notifyAdmins, notifyUser } = require('../utils/notify');
const { logAdminAction } = require('../services/adminAudit');
const { safeErrorMessage } = require('../utils/safeError');
const {
  ensureTeacherSlug,
  validateCustomSlug,
  containsDisallowedContactLeak,
} = require('../utils/teacherSlug');

const MAX_PORTFOLIO_ITEMS = 150;
const MAX_PINNED_ITEMS = 3;
const MAX_GALLERY_IMAGES = 4;
const PORTFOLIO_PREVIEW_PURPOSE = 'teacher-portfolio-preview';
const ALLOWED_GALLERY_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_MOTION_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

function buildMotionGraphicPrompt({
  teacherName = '',
  gender = 'male',
  title = '',
  scriptText = '',
  surah = '',
  riwayah = '',
} = {}) {
  const isFemale = String(gender || '').toLowerCase() === 'female';
  const cleanName = String(teacherName || (isFemale ? 'معلّمة معتمدة' : 'معلّم معتمد')).trim();
  const cleanScript = String(scriptText || '').trim();
  const cleanTitle = String(title || '').trim();
  const privacyDirective = isFemale
    ? 'STRICT PRIVACY: ZERO human faces, ZERO silhouettes, ZERO photographs of people. Pure abstract architectural Islamic geometry, animated golden calligraphy, and kinetic Arabic typography only.'
    : 'Pure luxury Islamic motion graphics (zero static slides): architectural Mashrabiya arches, animated golden calligraphy, and kinetic Arabic typography synchronized to the voiceover.';

  const lines = [
    'Create a 100% continuous, ultra-fluid kinetic motion-graphics video (NO static slides, NO still clip-art, constant smooth camera drift, parallax morphing, glowing particles, and kinetic typography synced beat-by-beat to the attached Arabic voiceover).',
    '',
    'BRAND IDENTITY — WAHY WA NAMAA ACADEMY (أكاديمية وَحْيٌ وَنَمَاء):',
    '- Color Palette: Obsidian Emerald (#041E16) background, Deep Royal Emerald (#07382A) depth layers, Brushed Heritage Gold (#C8A04B / #E7CA7E) accents, Warm Ivory (#FAF7F0) kinetic Arabic text.',
    '- Typography: Elegant modern Arabic display calligraphy (Amiri / Cairo Bold), crisp RTL text animation with golden light sweep reveals and subtle audio waveform reacting to the voice.',
    `- Visual Rule: ${privacyDirective}`,
    `- Speaker: ${isFemale ? 'المعلّمة' : 'المعلّم'} ${cleanName}${riwayah ? ` (${riwayah})` : ''}${surah ? ` — ${surah}` : ''}.`,
    cleanTitle ? `- Video Title Card: "${cleanTitle}"` : '',
    '',
    'PACING & MOTION CHOREOGRAPHY:',
    '1. 0–4s Intro: Golden octagonal Wahy Wa Namaa emblem draws itself with light trails; name and title animate smoothly on emerald glass.',
    '2. Main Body: Every key phrase morphs seamlessly into the next scene with continuous 3D camera push-in, floating geometric Islamic arch lines, gentle bokeh particles, and live golden audio visualizer bars.',
    '3. Final 5s Outro: Smooth reveal of "أكاديمية وَحْيٌ وَنَمَاء" + "احجز حصتك التجريبية المجانية الآن" with golden shimmer.',
    '',
    cleanScript
      ? `EXACT ARABIC VOICEOVER SCRIPT (sync kinetic Arabic captions cleanly to these spoken lines):\n"""\n${cleanScript}\n"""`
      : 'Sync crisp, high-contrast Arabic kinetic captions cleanly to the attached voiceover recording.',
  ];

  return lines.filter((line) => line !== undefined).join('\n').trim();
}

const portfolioPrivateDir = path.join(__dirname, '..', 'uploads', 'private', 'teacher-portfolio');
const externalStorage =
  process.env.FILE_STORAGE_DRIVER === 'external'
  || ['vercel-blob', 's3'].includes(objectStorage.getDriver());

if (!externalStorage) {
  try {
    if (!fs.existsSync(portfolioPrivateDir)) {
      fs.mkdirSync(portfolioPrivateDir, { recursive: true });
    }
  } catch (err) {
    console.warn('Portfolio dir warning:', err.message);
  }
}

const ALLOWED_PORTFOLIO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const EXT_TO_MIME = Object.freeze({
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
});

const engageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many engagement actions, please slow down.' },
});

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, portfolioPrivateDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase() || '.bin';
    const safeExt = Object.prototype.hasOwnProperty.call(EXT_TO_MIME, ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`);
  },
});

const uploadPortfolioFile = multer({
  storage: externalStorage ? multer.memoryStorage() : diskStorage,
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const baseMime = String(file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    if (ALLOWED_PORTFOLIO_MIMES.has(baseMime) || Object.prototype.hasOwnProperty.call(EXT_TO_MIME, ext)) {
      return cb(null, true);
    }
    return cb(new Error('نوع الملف غير مدعوم. الأنواع المسموحة: MP4, WebM, MOV, MP3, WAV, M4A, OGG, JPG, PNG, WebP'));
  },
});

function inferMediaKind(mime = '', type = '') {
  const clean = String(mime || '').split(';', 1)[0].trim().toLowerCase();
  if (type === 'audio_recitation') return 'audio';
  if (clean.startsWith('video/')) return 'video';
  if (clean.startsWith('audio/')) return 'audio';
  if (clean.startsWith('image/')) return 'image';
  if (type === 'video_recitation' || type === 'lesson_clip') return 'video';
  return 'none';
}

function createPreviewToken(itemId, viewer) {
  return jwt.sign(
    {
      purpose: PORTFOLIO_PREVIEW_PURPOSE,
      itemId: String(itemId),
      viewerId: String(viewer.id),
      viewerRole: String(viewer.role),
    },
    getAccessSecret(),
    { expiresIn: '20m' },
  );
}

function buildPublicMediaEndpoint(item, galleryIndex = null) {
  const ref = galleryIndex !== null
    ? String(item?.galleryImages?.[galleryIndex]?.url || '')
    : String(item?.mediaUrl || '');
  if (!ref) return '';
  const suffix = galleryIndex !== null ? `?galleryIndex=${galleryIndex}` : '';
  if (ref.startsWith('private/teacher-portfolio/')) {
    return `/api/teacher-portfolio/media/${encodeURIComponent(String(item._id))}${suffix}`;
  }
  if (/^https?:\/\//i.test(ref)) {
    return objectStorage.publicProxyUrl(ref) || `/api/teacher-portfolio/media/${encodeURIComponent(String(item._id))}${suffix}`;
  }
  return ref;
}

function serializePortfolioItem(doc, { viewer = null, includeModeration = false } = {}) {
  const raw = doc?.toObject ? doc.toObject() : { ...doc };
  const isLocalPrivate = String(raw.mediaUrl || '').startsWith('private/teacher-portfolio/');
  const canPreviewPending = Boolean(
    viewer && (viewer.role === 'admin' || String(raw.teacherUser) === String(viewer.id))
  );
  const previewToken = raw.status !== 'approved' && canPreviewPending
    ? createPreviewToken(raw._id, viewer)
    : '';
  let mediaPlayUrl = '';

  if (raw.mediaUrl) {
    if (raw.status === 'approved') {
      mediaPlayUrl = buildPublicMediaEndpoint(raw);
    } else if (previewToken) {
      mediaPlayUrl = `/api/teacher-portfolio/media/${encodeURIComponent(String(raw._id))}?token=${encodeURIComponent(previewToken)}`;
    } else if (!isLocalPrivate && raw.status === 'approved') {
      mediaPlayUrl = buildPublicMediaEndpoint(raw);
    }
  }

  const rawGallery = Array.isArray(raw.galleryImages) ? raw.galleryImages : [];
  const galleryImages = rawGallery
    .map((img, idx) => {
      if (!img?.url) return null;
      let resolvedUrl = '';
      if (raw.status === 'approved') {
        resolvedUrl = buildPublicMediaEndpoint(raw, idx);
      } else if (previewToken) {
        resolvedUrl = `/api/teacher-portfolio/media/${encodeURIComponent(String(raw._id))}?galleryIndex=${idx}&token=${encodeURIComponent(previewToken)}`;
      }
      if (!resolvedUrl) return null;
      return {
        url: resolvedUrl,
        mime: img.mime || 'image/jpeg',
        caption: img.caption || '',
      };
    })
    .filter(Boolean);

  return {
    _id: raw._id,
    teacher: raw.teacher,
    type: raw.type,
    title: raw.title,
    description: raw.description || '',
    collectionName: raw.collectionName || '',
    surah: raw.surah || '',
    riwayah: raw.riwayah || '',
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    mediaKind: raw.mediaKind || 'none',
    mediaMime: raw.mediaMime || '',
    mediaSize: Number(raw.mediaSize || 0),
    durationSeconds: Number(raw.durationSeconds || 0),
    mediaUrl: mediaPlayUrl,
    galleryImages,
    isMotionGraphicOrScreen: Boolean(raw.isMotionGraphicOrScreen),
    isEducationalVisualOnly: Boolean(raw.isEducationalVisualOnly),
    isPinned: Boolean(raw.isPinned),
    status: raw.status,
    playsCount: Number(raw.playsCount || 0),
    likesCount: Number(raw.likesCount || 0),
    publishedAt: raw.publishedAt || raw.createdAt,
    createdAt: raw.createdAt,
    ...(includeModeration ? {
      moderationNote: raw.moderationNote || '',
      reviewedAt: raw.reviewedAt || null,
    } : {}),
  };
}

async function resolvePublicTeacher(teacherKey) {
  const key = String(teacherKey || '').trim();
  if (!key) return null;
  if (useMockStore()) {
    const mt = findMockTeacherById(key);
    if (!mt || mt.status !== 'approved' || mt.isVerified !== true || mt.isPublic === false) return null;
    return mt;
  }
  const query = mongoose.Types.ObjectId.isValid(key)
    ? { _id: key }
    : { slug: key.toLowerCase() };

  return Teacher.findOne({
    ...query,
    status: 'approved',
    isVerified: true,
    isPublic: { $ne: false },
  })
    .select('_id user slug personalInfo quranInfo languages media rating stats portfolioStats isFeatured')
    .populate('user', 'name avatar bio')
    .lean();
}

function escapeHtml(value = '') {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── 1. Public & Authenticated Media Stream (strictly enforces approval!) ────
router.get('/media/:itemId', async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(404).end();
    }

    const item = await TeacherPortfolioItem.findById(itemId).lean();
    if (!item) {
      return res.status(404).end();
    }

    const rawGalleryIdx = req.query.galleryIndex;
    const hasGalleryIdx = rawGalleryIdx !== undefined && rawGalleryIdx !== '';
    const galleryIdx = hasGalleryIdx ? Number(rawGalleryIdx) : -1;
    const targetRef = hasGalleryIdx
      ? (Number.isInteger(galleryIdx) && galleryIdx >= 0 && galleryIdx < (item.galleryImages?.length || 0)
          ? String(item.galleryImages[galleryIdx]?.url || '')
          : '')
      : String(item.mediaUrl || '');
    const targetMime = hasGalleryIdx
      ? String(item.galleryImages?.[galleryIdx]?.mime || '')
      : String(item.mediaMime || '');

    if (!targetRef) {
      return res.status(404).end();
    }

    // IRON GOVERNANCE RULE: Pending or rejected media can ONLY be viewed by
    // the reviewing Admin or the owning Teacher via a valid signed preview token.
    if (item.status !== 'approved') {
      const token = String(req.query.token || '').trim();
      if (!token) return res.status(404).end();
      try {
        const payload = jwt.verify(token, getAccessSecret(), { algorithms: ['HS256'] });
        if (
          payload?.purpose !== PORTFOLIO_PREVIEW_PURPOSE
          || String(payload.itemId) !== String(item._id)
        ) {
          return res.status(403).end();
        }
        const allowed = payload.viewerRole === 'admin'
          || String(payload.viewerId) === String(item.teacherUser);
        if (!allowed) return res.status(403).end();
        const active = await verifyLiveSessionPrincipal(payload.viewerId, payload.viewerRole, payload.iat, payload.v);
        if (!active) return res.status(401).end();
      } catch {
        return res.status(401).end();
      }
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=300');
    }

    const ref = targetRef;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Vary', 'Range');

    // External object storage (Vercel Blob / S3)
    if (/^https?:\/\//i.test(ref)) {
      const unwrapped = objectStorage.unwrapPublicProxyReference(ref) || ref;
      const meta = await objectStorage.inspectPrivateMedia(unwrapped);
      const totalSize = Number(meta?.sizeBytes);
      if (!meta || !Number.isSafeInteger(totalSize) || totalSize <= 0) {
        return res.status(404).end();
      }

      let selection;
      try {
        selection = boundedMediaRange(String(req.headers.range || '').trim(), totalSize);
      } catch {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }

      const { start, end, size } = selection;
      const result = await objectStorage.getPrivateObject(unwrapped, {
        headers: { Range: `bytes=${start}-${end}` },
      });
      if (!result?.stream) return res.status(404).end();

      const mime = String(targetMime || meta.contentType || 'application/octet-stream').split(';', 1)[0].trim();
      res.setHeader('Content-Type', ALLOWED_PORTFOLIO_MIMES.has(mime) ? mime : 'application/octet-stream');
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.status(206);

      if (result.stream.pipe) return result.stream.pipe(res);
      const reader = result.stream.getReader?.();
      if (!reader) return res.status(500).end();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      return res.end();
    }

    // Local private portfolio directory (disk mode)
    const filename = path.basename(ref);
    const absolutePath = path.join(portfolioPrivateDir, filename);
    if (!fs.existsSync(absolutePath)) {
      return res.status(404).end();
    }

    const stat = fs.statSync(absolutePath);
    const totalSize = stat.size;
    const ext = path.extname(filename).toLowerCase();
    const mime = ALLOWED_PORTFOLIO_MIMES.has(String(item.mediaMime || '').split(';', 1)[0])
      ? String(item.mediaMime).split(';', 1)[0]
      : (EXT_TO_MIME[ext] || 'application/octet-stream');

    res.setHeader('Content-Type', mime);
    const rangeHeader = String(req.headers.range || '').trim();
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (!match) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : Math.min(start + 2 * 1024 * 1024 - 1, totalSize - 1);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return fs.createReadStream(absolutePath, { start, end }).pipe(res);
    }

    res.setHeader('Content-Length', String(totalSize));
    return fs.createReadStream(absolutePath).pipe(res);
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// ── 2. Dynamic Server-Side Open Graph Meta Card for WhatsApp / FB / X ──────
router.get('/og/:slug', async (req, res) => {
  try {
    const teacher = await resolvePublicTeacher(req.params.slug);
    const frontendOrigin = String(process.env.FRONTEND_URL || 'https://wahywanamaa.com').replace(/\/$/, '');
    if (!teacher) {
      return res.redirect(302, `${frontendOrigin}/ar/teachers`);
    }

    const slug = teacher.slug || String(teacher._id);
    const isFemale = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
    const name = teacher.personalInfo?.fullName || teacher.user?.name || 'معلم قرآن كريم';
    const ijazat = Number(teacher.quranInfo?.numberOfIjazat || 0);
    const exp = Number(teacher.quranInfo?.teachingExperience || 0);
    const summaryBits = [
      exp > 0 ? `${exp} سنوات خبرة` : '',
      ijazat > 0 ? `${ijazat} إجازة بالسند` : '',
      isFemale ? 'قسم السيدات بخصوصية تامة' : 'تلاوات وحصص مباشرة فردية',
    ].filter(Boolean);

    const title = `${name} — أكاديمية وَحْيٌ وَنَمَاء`;
    const description = teacher.user?.bio
      ? String(teacher.user.bio).slice(0, 175)
      : `استمع إلى تلاوات وشروحات ${name} (${summaryBits.join(' · ')}) واحجز حصّة تقييم مجانية عبر أكاديمية وَحْيٌ وَنَمَاء.`;

    const ogImage = !isFemale && teacher.media?.profilePhoto && /^https?:\/\//i.test(teacher.media.profilePhoto)
      ? teacher.media.profilePhoto
      : `${frontendOrigin}/assets/og-brand-card.png`;
    const targetUrl = `${frontendOrigin}/ar/t/${encodeURIComponent(slug)}?ref=${encodeURIComponent(slug)}`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="profile" />
  <meta property="og:site_name" content="أكاديمية وَحْيٌ وَنَمَاء" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${escapeHtml(ogImage)}" />
  <meta property="og:url" content="${escapeHtml(targetUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
  <meta http-equiv="refresh" content="0;url=${escapeHtml(targetUrl)}" />
  <link rel="canonical" href="${escapeHtml(targetUrl)}" />
</head>
<body>
  <p style="font-family:sans-serif;text-align:center;margin-top:3rem">
    <a href="${escapeHtml(targetUrl)}">${escapeHtml(title)}</a>
  </p>
</body>
</html>`);
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

function normalizeLegacyPublicMedia(rawValue) {
  const clean = String(rawValue || '').trim();
  if (!clean || clean === 'not-provided' || clean === '/default-teacher.png') return '';
  if (clean.includes('/api/uploads/public?ref=')) return clean;
  if (/^https:\/\/[a-z0-9]+\.private\.blob\.vercel-storage\.com\/uploads\/teacher-public\//i.test(clean)) {
    return objectStorage.publicProxyUrl(clean) || clean;
  }
  return clean;
}

function shapeDiscoverTeacher(teacherDoc) {
  const isFemale = String(teacherDoc?.personalInfo?.gender || '').toLowerCase() === 'female';
  const rawAvatar = isFemale
    ? ''
    : normalizeLegacyPublicMedia(teacherDoc?.media?.profilePhoto || teacherDoc?.user?.avatar || '');
  const vaultCount = Array.isArray(teacherDoc?.careerProfile?.ijazahVault)
    ? teacherDoc.careerProfile.ijazahVault.length
    : 0;
  return {
    _id: String(teacherDoc?._id || ''),
    slug: String(teacherDoc?.slug || '').trim(),
    name: String(teacherDoc?.personalInfo?.fullName || teacherDoc?.user?.name || '').trim(),
    gender: isFemale ? 'female' : 'male',
    isFemale,
    avatar: isFemale ? '' : rawAvatar,
    headline: String(teacherDoc?.careerProfile?.headline || '').trim(),
    ijazaType: String(teacherDoc?.quranInfo?.ijazaType || '').trim(),
    ijazatCount: Math.max(Number(teacherDoc?.quranInfo?.numberOfIjazat || 0), vaultCount),
    teachingExperience: Number(teacherDoc?.quranInfo?.teachingExperience || 0),
    specializations: Array.isArray(teacherDoc?.quranInfo?.specializations)
      ? teacherDoc.quranInfo.specializations
      : [],
    ratingAverage: Number(teacherDoc?.rating?.count || 0) > 0 ? Number(teacherDoc?.rating?.average || 0) : 0,
    ratingCount: Number(teacherDoc?.rating?.count || 0),
    country: String(teacherDoc?.personalInfo?.country || '').trim(),
  };
}

function buildDiscoverClipsPayload({
  portfolioItems = [],
  fallbackTeachers = [],
  gender = 'all',
  track = 'all',
  limit = 9,
} = {}) {
  const normalizedGender = ['male', 'female'].includes(gender) ? gender : 'all';
  const normalizedTrack = ['children', 'adults', 'women', 'non-arabic', 'tajweed', 'ijaza', 'arabic-language'].includes(track)
    ? track
    : 'all';
  const maxItems = Math.min(18, Math.max(1, Number(limit) || 9));

  const matchesTeacherFilter = (teacherDoc) => {
    if (!teacherDoc || teacherDoc.status !== 'approved' || teacherDoc.isVerified !== true || teacherDoc.isPublic === false) {
      return false;
    }
    const isFemale = String(teacherDoc.personalInfo?.gender || '').toLowerCase() === 'female';
    if (normalizedGender === 'female' && !isFemale) return false;
    if (normalizedGender === 'male' && isFemale) return false;
    if (normalizedTrack !== 'all') {
      const specs = Array.isArray(teacherDoc.quranInfo?.specializations) ? teacherDoc.quranInfo.specializations : [];
      if (!specs.includes(normalizedTrack)) return false;
    }
    return true;
  };

  const results = [];
  const perTeacherCount = new Map();
  const seenUrls = new Set();

  for (const item of portfolioItems || []) {
    if (results.length >= maxItems) break;
    const teacherDoc = item?.teacher;
    if (!matchesTeacherFilter(teacherDoc)) continue;
    const tid = String(teacherDoc._id);
    if ((perTeacherCount.get(tid) || 0) >= 2) continue;

    const serialized = serializePortfolioItem(item);
    if (!serialized.mediaUrl || !['audio', 'video'].includes(serialized.mediaKind)) continue;
    if (seenUrls.has(serialized.mediaUrl)) continue;

    seenUrls.add(serialized.mediaUrl);
    perTeacherCount.set(tid, (perTeacherCount.get(tid) || 0) + 1);
    results.push({
      _id: String(serialized._id),
      source: 'portfolio',
      type: serialized.type,
      mediaKind: serialized.mediaKind,
      mediaUrl: serialized.mediaUrl,
      title: serialized.title,
      surah: serialized.surah || '',
      riwayah: serialized.riwayah || '',
      collectionName: serialized.collectionName || '',
      durationSeconds: serialized.durationSeconds || 0,
      playsCount: serialized.playsCount || 0,
      likesCount: serialized.likesCount || 0,
      isPinned: Boolean(serialized.isPinned),
      teacher: shapeDiscoverTeacher(teacherDoc),
    });
  }

  // Smart cold-start fallback: fill remaining slots with verified teacher recitation samples
  if (results.length < maxItems) {
    for (const teacherDoc of fallbackTeachers || []) {
      if (results.length >= maxItems) break;
      if (!matchesTeacherFilter(teacherDoc)) continue;
      const tid = String(teacherDoc._id);
      if ((perTeacherCount.get(tid) || 0) >= 1) continue;

      const audioRef = normalizeLegacyPublicMedia(
        teacherDoc?.media?.recitationAudio || teacherDoc?.media?.audioRecordings?.[0] || ''
      );
      const videoRef = normalizeLegacyPublicMedia(teacherDoc?.media?.recitationVideo || '');
      const chosenUrl = audioRef || videoRef;
      if (!chosenUrl || seenUrls.has(chosenUrl)) continue;

      seenUrls.add(chosenUrl);
      perTeacherCount.set(tid, (perTeacherCount.get(tid) || 0) + 1);
      const shaped = shapeDiscoverTeacher(teacherDoc);
      results.push({
        _id: `legacy-${tid}`,
        source: 'legacy',
        type: audioRef ? 'audio_recitation' : 'video_recitation',
        mediaKind: audioRef ? 'audio' : 'video',
        mediaUrl: chosenUrl,
        title: shaped.isFemale ? 'تلاوة المعلّمة' : 'تلاوة قرآنية معتمدة',
        surah: '',
        riwayah: shaped.ijazaType || '',
        collectionName: '',
        durationSeconds: 0,
        playsCount: 0,
        likesCount: 0,
        isPinned: false,
        teacher: shaped,
      });
    }
  }

  return results;
}

// ── 2b. Public Discovery Audio/Video Strip ("Listen to Our Tutors") ────────
router.get('/discover', async (req, res) => {
  try {
    const gender = String(req.query.gender || 'all').trim().toLowerCase();
    const track = String(req.query.track || 'all').trim().toLowerCase();
    const limit = Math.min(18, Math.max(1, Number(req.query.limit) || 9));

    if (useMockStore()) {
      const teachersList = typeof getMockTeachers === 'function' ? getMockTeachers() : [];
      const teacherById = new Map(teachersList.map((t) => [String(t._id), t]));
      const mockClips = mockPortfolioItems
        .filter((item) => item.status === 'approved' && ['audio_recitation', 'video_recitation', 'lesson_clip'].includes(item.type))
        .map((item) => ({ ...item, teacher: teacherById.get(String(item.teacher)) || null }))
        .filter((item) => Boolean(item.teacher));
      const clips = buildDiscoverClipsPayload({
        portfolioItems: mockClips,
        fallbackTeachers: teachersList,
        gender,
        track,
        limit,
      });
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res.json({ clips, total: clips.length });
    }

    const teacherMatch = {
      status: 'approved',
      isVerified: true,
      isPublic: { $ne: false },
      ...(gender === 'male' ? { 'personalInfo.gender': 'male' } : {}),
      ...(gender === 'female' ? { 'personalInfo.gender': 'female' } : {}),
      ...(['children', 'adults', 'women', 'non-arabic', 'tajweed', 'ijaza', 'arabic-language'].includes(track)
        ? { 'quranInfo.specializations': track }
        : {}),
    };

    const [eligibleTeachers, approvedItems] = await Promise.all([
      Teacher.find(teacherMatch)
        .select('_id user slug status isVerified isPublic personalInfo.fullName personalInfo.gender personalInfo.country quranInfo careerProfile.headline careerProfile.ijazahVault rating media.profilePhoto media.recitationVideo media.audioRecordings isFeatured')
        .populate('user', 'name avatar')
        .sort({ isFeatured: -1, 'rating.average': -1, createdAt: -1 })
        .limit(40)
        .lean(),
      TeacherPortfolioItem.find({
        status: 'approved',
        type: { $in: ['audio_recitation', 'video_recitation', 'lesson_clip'] },
        mediaKind: { $in: ['audio', 'video'] },
      })
        .sort({ isPinned: -1, likesCount: -1, playsCount: -1, publishedAt: -1 })
        .limit(60)
        .lean(),
    ]);

    const teacherMap = new Map(eligibleTeachers.map((t) => [String(t._id), t]));
    const hydratedPortfolio = approvedItems
      .map((item) => ({ ...item, teacher: teacherMap.get(String(item.teacher)) || null }))
      .filter((item) => Boolean(item.teacher));

    const clips = buildDiscoverClipsPayload({
      portfolioItems: hydratedPortfolio,
      fallbackTeachers: eligibleTeachers,
      gender,
      track,
      limit,
    });

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return res.json({ clips, total: clips.length });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// ── 3. Public Portfolio Feed (Paginated, Filterable, Approved Only) ────────
router.get('/public/:teacherKey', async (req, res) => {
  try {
    const teacher = await resolvePublicTeacher(req.params.teacherKey);
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found' });
    }

    const typeFilter = String(req.query.type || 'all').trim();
    const collectionFilter = String(req.query.collection || '').trim().slice(0, 80);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));

    if (useMockStore()) {
      const approvedAll = mockPortfolioItems
        .filter((item) => String(item.teacher) === String(teacher._id) && item.status === 'approved')
        .sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || new Date(b.publishedAt || b.createdAt) - new Date(a.publishedAt || a.createdAt));
      const countsByType = {
        all: approvedAll.length,
        video_recitation: 0,
        audio_recitation: 0,
        lesson_clip: 0,
        credential_post: 0,
        article_post: 0,
        photo_post: 0,
      };
      const collectionsSet = new Set();
      for (const it of approvedAll) {
        if (Object.prototype.hasOwnProperty.call(countsByType, it.type)) countsByType[it.type] += 1;
        if (it.collectionName) collectionsSet.add(it.collectionName);
      }
      let filtered = TeacherPortfolioItem.PORTFOLIO_TYPES.includes(typeFilter)
        ? approvedAll.filter((it) => it.type === typeFilter)
        : approvedAll;
      if (collectionFilter) {
        filtered = filtered.filter((it) => String(it.collectionName || '') === collectionFilter);
      }
      const sliced = filtered.slice((page - 1) * limit, page * limit);
      return res.json({
        teacherId: teacher._id,
        slug: teacher.slug || '',
        items: sliced.map((item) => serializePortfolioItem(item)),
        total: filtered.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        countsByType,
        collections: Array.from(collectionsSet),
        portfolioStats: teacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
      });
    }

    const baseFilter = { teacher: teacher._id, status: 'approved' };
    const queryFilter = {
      ...baseFilter,
      ...(TeacherPortfolioItem.PORTFOLIO_TYPES.includes(typeFilter) ? { type: typeFilter } : {}),
      ...(collectionFilter ? { collectionName: collectionFilter } : {}),
    };

    const [items, total, countsAgg, collectionsRaw] = await Promise.all([
      TeacherPortfolioItem.find(queryFilter)
        .sort({ isPinned: -1, publishedAt: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      TeacherPortfolioItem.countDocuments(queryFilter),
      TeacherPortfolioItem.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$type', count: { $sum: 1 } } },
      ]),
      TeacherPortfolioItem.distinct('collectionName', { ...baseFilter, collectionName: { $ne: '' } }),
    ]);

    const countsByType = {
      all: 0,
      video_recitation: 0,
      audio_recitation: 0,
      lesson_clip: 0,
      credential_post: 0,
      article_post: 0,
      photo_post: 0,
    };
    for (const row of countsAgg) {
      if (row?._id && Object.prototype.hasOwnProperty.call(countsByType, row._id)) {
        countsByType[row._id] = Number(row.count || 0);
        countsByType.all += Number(row.count || 0);
      }
    }

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return res.json({
      teacherId: teacher._id,
      slug: teacher.slug || '',
      items: items.map((item) => serializePortfolioItem(item)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      countsByType,
      collections: (collectionsRaw || []).filter(Boolean),
      portfolioStats: teacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// ── 4. Public Engagement Counters (Play / Like / Profile View) ─────────────
router.post('/public/:itemId/engage', engageLimiter, async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    const action = String(req.body?.action || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId) || !['play', 'like'].includes(action)) {
      return res.status(400).json({ error: 'Invalid engagement request' });
    }

    if (useMockStore()) {
      const item = mockPortfolioItems.find((x) => String(x._id) === itemId && x.status === 'approved');
      if (!item) return res.status(404).json({ error: 'Portfolio item not found' });
      if (action === 'play') item.playsCount = Number(item.playsCount || 0) + 1;
      else item.likesCount = Number(item.likesCount || 0) + 1;
      return res.json({ ok: true, playsCount: item.playsCount, likesCount: item.likesCount });
    }

    const incItem = action === 'play' ? { playsCount: 1 } : { likesCount: 1 };
    const incTeacher = action === 'play'
      ? { 'portfolioStats.totalPlays': 1 }
      : { 'portfolioStats.totalLikes': 1 };

    const updated = await TeacherPortfolioItem.findOneAndUpdate(
      { _id: itemId, status: 'approved' },
      { $inc: incItem },
      { new: true, select: '_id teacher playsCount likesCount' },
    ).lean();

    if (!updated) {
      return res.status(404).json({ error: 'Portfolio item not found' });
    }

    Teacher.updateOne({ _id: updated.teacher }, { $inc: incTeacher }).catch(() => {});

    return res.json({
      ok: true,
      playsCount: updated.playsCount,
      likesCount: updated.likesCount,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/public/:teacherKey/view', engageLimiter, async (req, res) => {
  try {
    const teacher = await resolvePublicTeacher(req.params.teacherKey);
    if (!teacher) return res.status(404).json({ error: 'Teacher not found' });
    if (useMockStore()) {
      teacher.portfolioStats = teacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 };
      teacher.portfolioStats.viewsCount += 1;
      return res.json({ ok: true });
    }
    await Teacher.updateOne({ _id: teacher._id }, { $inc: { 'portfolioStats.viewsCount': 1 } });
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// ── Protected Routes (Teacher Studio & Admin Moderation) ───────────────────
router.use(protect);

router.get('/mine', authorize('teacher'), async (req, res) => {
  try {
    if (useMockStore()) {
      const mt = findMockTeacherByUserId(req.user.id);
      if (!mt) return res.status(404).json({ error: 'Teacher profile not found' });
      const items = mockPortfolioItems.filter((x) => String(x.teacher) === String(mt._id));
      const counts = {
        approved: items.filter((x) => x.status === 'approved').length,
        pending: items.filter((x) => x.status === 'pending').length,
        rejected: items.filter((x) => x.status === 'rejected').length,
        total: items.length,
      };
      return res.json({
        teacher: {
          _id: mt._id,
          slug: mt.slug || '',
          fullName: mt.personalInfo?.fullName || '',
          gender: mt.personalInfo?.gender || 'male',
          status: mt.status,
          isVerified: Boolean(mt.isVerified),
          portfolioStats: mt.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
        },
        items: items.map((item) => serializePortfolioItem(item, { viewer: req.user, includeModeration: true })),
        counts,
        maxItems: MAX_PORTFOLIO_ITEMS,
        maxPinned: MAX_PINNED_ITEMS,
      });
    }
    const teacher = await Teacher.findOne({ user: req.user.id })
      .select('_id user slug personalInfo.fullName personalInfo.gender status isVerified portfolioStats')
      .populate('user', 'name');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const slug = await ensureTeacherSlug(Teacher, teacher);
    const items = await TeacherPortfolioItem.find({ teacher: teacher._id })
      .sort({ isPinned: -1, createdAt: -1 })
      .limit(MAX_PORTFOLIO_ITEMS)
      .lean();

    const counts = { approved: 0, pending: 0, rejected: 0, total: items.length };
    const collectionsSet = new Set();
    for (const item of items) {
      if (item.status === 'approved') counts.approved += 1;
      else if (item.status === 'rejected') counts.rejected += 1;
      else counts.pending += 1;
      if (item.collectionName) collectionsSet.add(item.collectionName);
    }

    return res.json({
      teacher: {
        _id: teacher._id,
        slug,
        fullName: teacher.personalInfo?.fullName || teacher.user?.name || '',
        gender: teacher.personalInfo?.gender || 'male',
        status: teacher.status,
        isVerified: Boolean(teacher.isVerified),
        portfolioStats: teacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
      },
      items: items.map((item) => serializePortfolioItem(item, { viewer: req.user, includeModeration: true })),
      counts,
      collections: Array.from(collectionsSet),
      maxItems: MAX_PORTFOLIO_ITEMS,
      maxPinned: MAX_PINNED_ITEMS,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/mine/insights', authorize('teacher'), async (req, res) => {
  try {
    if (useMockStore()) {
      const mt = findMockTeacherByUserId(req.user.id);
      if (!mt) return res.status(404).json({ error: 'Teacher profile not found' });
      const items = mockPortfolioItems.filter((x) => String(x.teacher) === String(mt._id));
      const approved = items.filter((x) => x.status === 'approved');
      const topItems = [...approved]
        .sort((a, b) => (Number(b.playsCount || 0) + Number(b.likesCount || 0) * 3) - (Number(a.playsCount || 0) + Number(a.likesCount || 0) * 3))
        .slice(0, 5)
        .map((it) => ({
          _id: String(it._id),
          type: it.type,
          title: it.title,
          surah: it.surah || '',
          playsCount: Number(it.playsCount || 0),
          likesCount: Number(it.likesCount || 0),
          isPinned: Boolean(it.isPinned),
        }));
      return res.json({
        slug: mt.slug || '',
        viewsCount: Number(mt.portfolioStats?.viewsCount || 0),
        totalPlays: Number(mt.portfolioStats?.totalPlays || 0),
        totalLikes: Number(mt.portfolioStats?.totalLikes || 0),
        referralTrialsCount: Number(mt.portfolioStats?.referralTrialsCount || 0),
        publishedCount: approved.length,
        pendingCount: items.filter((x) => x.status === 'pending').length,
        topItems,
      });
    }

    const teacher = await Teacher.findOne({ user: req.user.id })
      .select('_id slug portfolioStats')
      .lean();
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const items = await TeacherPortfolioItem.find({ teacher: teacher._id })
      .select('_id type title surah status playsCount likesCount isPinned')
      .lean();

    let publishedCount = 0;
    let pendingCount = 0;
    const approvedItems = [];
    for (const item of items) {
      if (item.status === 'approved') {
        publishedCount += 1;
        approvedItems.push(item);
      } else if (item.status === 'pending') {
        pendingCount += 1;
      }
    }

    const topItems = approvedItems
      .sort((a, b) => (Number(b.playsCount || 0) + Number(b.likesCount || 0) * 3) - (Number(a.playsCount || 0) + Number(a.likesCount || 0) * 3))
      .slice(0, 5)
      .map((it) => ({
        _id: String(it._id),
        type: it.type,
        title: it.title,
        surah: it.surah || '',
        playsCount: Number(it.playsCount || 0),
        likesCount: Number(it.likesCount || 0),
        isPinned: Boolean(it.isPinned),
      }));

    return res.json({
      slug: teacher.slug || '',
      viewsCount: Number(teacher.portfolioStats?.viewsCount || 0),
      totalPlays: Number(teacher.portfolioStats?.totalPlays || 0),
      totalLikes: Number(teacher.portfolioStats?.totalLikes || 0),
      referralTrialsCount: Number(teacher.portfolioStats?.referralTrialsCount || 0),
      publishedCount,
      pendingCount,
      topItems,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.patch('/mine/slug', authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id slug');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const check = validateCustomSlug(req.body?.slug);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const conflict = await Teacher.exists({ slug: check.slug, _id: { $ne: teacher._id } });
    if (conflict) {
      return res.status(409).json({ error: 'هذا الرابط المختصر مستخدم بالفعل، يرجى اختيار رابط آخر' });
    }

    teacher.slug = check.slug;
    await teacher.save();
    return res.json({ ok: true, slug: teacher.slug });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

function handleOptionalMultipart(req, res, next) {
  if (req.is('multipart/form-data')) {
    return uploadPortfolioFile.single('media')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'تعذر رفع الملف' });
      return next();
    });
  }
  return next();
}

router.post('/mine', authorize('teacher'), handleOptionalMultipart, async (req, res) => {
  const cleanupLocalFile = () => {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
    }
  };

  try {
    const teacher = await Teacher.findOne({ user: req.user.id })
      .select('_id user slug personalInfo.fullName personalInfo.gender status isVerified');
    if (!teacher) {
      cleanupLocalFile();
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const currentCount = await TeacherPortfolioItem.countDocuments({ teacher: teacher._id });
    if (currentCount >= MAX_PORTFOLIO_ITEMS) {
      cleanupLocalFile();
      return res.status(400).json({ error: `وصلت إلى الحد الأقصى الحالي (${MAX_PORTFOLIO_ITEMS} عملاً). احذف عملًا قديمًا لإضافة عمل جديد.` });
    }

    const type = String(req.body?.type || '').trim();
    if (!TeacherPortfolioItem.PORTFOLIO_TYPES.includes(type)) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'نوع العمل غير صالح' });
    }

    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const collectionName = String(req.body?.collectionName || '').trim().slice(0, 80);
    const surah = String(req.body?.surah || '').trim().slice(0, 80);
    const riwayah = String(req.body?.riwayah || '').trim().slice(0, 80);
    const durationSeconds = Math.max(0, Math.min(3600, Math.round(Number(req.body?.durationSeconds || 0))));
    const isMotionGraphicOrScreen =
      req.body?.isMotionGraphicOrScreen === true
      || req.body?.isMotionGraphicOrScreen === 'true'
      || req.body?.isMotionGraphicOrScreen === '1';
    const isEducationalVisualOnly =
      req.body?.isEducationalVisualOnly === true
      || req.body?.isEducationalVisualOnly === 'true'
      || req.body?.isEducationalVisualOnly === '1';

    if (!title || title.length < 2) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'يرجى كتابة عنوان واضح للعمل (حرفان على الأقل)' });
    }
    if (title.length > 140) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'العنوان طويل جدًا (الحد الأقصى 140 حرفًا)' });
    }
    const maxDescLen = type === 'article_post' ? 4000 : 1500;
    if (description.length > maxDescLen) {
      cleanupLocalFile();
      return res.status(400).json({ error: `النص طويل جدًا (الحد الأقصى ${maxDescLen} حرفًا)` });
    }
    if (type === 'article_post' && description.length < 20) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'يرجى كتابة محتوى المنشور أو الفائدة العلمية (20 حرفًا على الأقل)' });
    }
    if (containsDisallowedContactLeak(`${title}\n${description}\n${collectionName}`)) {
      cleanupLocalFile();
      return res.status(400).json({
        error: 'لا يُسمح بإدراج أرقام هواتف أو روابط واتساب/تواصل خارجية داخل معرض الأعمال حفاظًا على سياسة الأكاديمية.',
        code: 'CONTACT_LEAK_BLOCKED',
      });
    }

    const isFemale = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
    if (isFemale && (type === 'video_recitation' || type === 'lesson_clip') && !isMotionGraphicOrScreen) {
      cleanupLocalFile();
      return res.status(400).json({
        error: 'حفاظًا على خصوصية المعلمات، يرجى تأكيد أن الفيديو هو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي قبل الإرسال للمراجعة.',
        code: 'FEMALE_PRIVACY_CONFIRM_REQUIRED',
      });
    }
    if (isFemale && type === 'photo_post' && !isEducationalVisualOnly) {
      cleanupLocalFile();
      return res.status(400).json({
        error: 'حفاظًا على خصوصية المعلمات، يُسمح برفع صور الشهادات والإجازات واللوحات التعليمية فقط — يرجى تأكيد خلو الصور من أي ظهور شخصي قبل الإرسال للمراجعة.',
        code: 'FEMALE_PHOTO_EDUCATIONAL_CONFIRM_REQUIRED',
      });
    }

    let mediaUrl = '';
    let mediaMime = '';
    let mediaSize = 0;
    let mediaKind = 'none';
    const galleryImages = [];

    if (req.file) {
      // Local disk multipart upload (also verifies magic bytes!)
      const rawMime = String(req.file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const resolvedMime = ALLOWED_PORTFOLIO_MIMES.has(rawMime) ? rawMime : (EXT_TO_MIME[ext] || '');
      if (!resolvedMime) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'نوع الملف المرفوع غير مدعوم' });
      }

      if (req.file.path && fs.existsSync(req.file.path)) {
        const fd = fs.openSync(req.file.path, 'r');
        try {
          const buf = Buffer.alloc(64);
          const readLen = fs.readSync(fd, buf, 0, 64, 0);
          const magicCheck = validateMagicBytes(buf.subarray(0, readLen), resolvedMime);
          if (!magicCheck.valid) {
            cleanupLocalFile();
            return res.status(400).json({ error: 'توقيع الملف غير صالح أو لا يطابق نوعه' });
          }
        } finally {
          fs.closeSync(fd);
        }
        mediaUrl = `private/teacher-portfolio/${path.basename(req.file.path)}`;
      } else {
        cleanupLocalFile();
        return res.status(400).json({ error: 'تعذر حفظ الملف المرفوع' });
      }

      mediaMime = resolvedMime;
      mediaSize = Number(req.file.size || 0);
      mediaKind = inferMediaKind(resolvedMime, type);
    } else if (req.body?.mediaRef) {
      // Direct external object-storage upload (Vercel Blob / S3)
      const refObj = typeof req.body.mediaRef === 'string'
        ? { url: req.body.mediaRef }
        : req.body.mediaRef;
      const reference = String(refObj?.url || refObj?.pathname || '').trim();
      if (!reference) {
        return res.status(400).json({ error: 'مرجع الملف غير صالح' });
      }
      if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
        return res.status(400).json({ error: 'مرجع الملف لا يخص حساب المعلم الحالي' });
      }
      const expectedMime = String(refObj?.contentType || 'application/octet-stream').split(';', 1)[0].trim().toLowerCase();
      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 100 * 1024 * 1024);
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error || 'ملف غير صالح', code: magicVerify.code });
      }
      mediaUrl = reference;
      mediaMime = expectedMime;
      mediaSize = Math.max(0, Number(refObj?.size || 0));
      mediaKind = inferMediaKind(expectedMime, type);
    }

    // Optional multi-image album references (up to 4 images for photo_post / article_post / credential_post)
    if (Array.isArray(req.body?.galleryRefs) && req.body.galleryRefs.length > 0) {
      const slicedRefs = req.body.galleryRefs.slice(0, MAX_GALLERY_IMAGES);
      for (const rawItem of slicedRefs) {
        const refObj = typeof rawItem === 'string' ? { url: rawItem } : rawItem;
        const reference = String(refObj?.url || refObj?.pathname || '').trim();
        if (!reference) continue;
        if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
          return res.status(400).json({ error: 'مرجع إحدى الصور لا يخص حساب المعلم الحالي' });
        }
        const expectedMime = String(refObj?.contentType || 'image/jpeg').split(';', 1)[0].trim().toLowerCase();
        if (!ALLOWED_GALLERY_MIMES.has(expectedMime)) {
          return res.status(400).json({ error: 'الصور المسموحة في الألبوم هي JPG وPNG وWebP فقط' });
        }
        const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 8 * 1024 * 1024);
        if (!magicVerify.ok) {
          return res.status(400).json({ error: magicVerify.error || 'إحدى الصور غير صالحة', code: magicVerify.code });
        }
        galleryImages.push({
          url: reference,
          mime: expectedMime,
          size: Math.max(0, Number(refObj?.size || 0)),
          caption: String(refObj?.caption || '').trim().slice(0, 180),
        });
      }
      if (!mediaUrl && galleryImages[0]?.url) {
        mediaUrl = galleryImages[0].url;
        mediaMime = galleryImages[0].mime;
        mediaSize = galleryImages[0].size;
        mediaKind = 'image';
      }
    }

    if (type === 'photo_post' && galleryImages.length === 0 && !(mediaUrl && mediaKind === 'image')) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'يرجى رفع صورة واحدة على الأقل (حتى 4 صور) لمنشور الصور' });
    }
    if (['video_recitation', 'audio_recitation', 'lesson_clip'].includes(type) && !mediaUrl) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'يرجى رفع ملف فيديو أو تسجيل صوتي لهذا النوع من الأعمال' });
    }

    if (isFemale && mediaKind === 'image' && !['credential_post', 'photo_post', 'article_post'].includes(type)) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'لا يُسمح برفع صور شخصية في معرض المعلمات' });
    }
    if (isFemale && (mediaKind === 'image' || galleryImages.length > 0) && type === 'article_post' && !isEducationalVisualOnly) {
      cleanupLocalFile();
      return res.status(400).json({
        error: 'يرجى تأكيد أن الصورة المرفقة بالمنشور هي شهادة أو لوحة تعليمية بدون ظهور شخصي.',
        code: 'FEMALE_PHOTO_EDUCATIONAL_CONFIRM_REQUIRED',
      });
    }

    const rawTags = Array.isArray(req.body?.tags)
      ? req.body.tags
      : String(req.body?.tags || '').split(',');
    const tags = [...new Set(rawTags.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 5);

    // IRON GOVERNANCE RULE: Every portfolio video, audio, photo, or article ALWAYS starts
    // as 'pending' and MUST be reviewed and approved by an Admin before going live.
    const created = await TeacherPortfolioItem.create({
      teacher: teacher._id,
      teacherUser: req.user.id,
      type,
      title,
      description,
      collectionName,
      surah,
      riwayah,
      tags,
      mediaUrl,
      mediaKind,
      mediaMime,
      mediaSize,
      galleryImages,
      durationSeconds,
      isMotionGraphicOrScreen,
      isEducationalVisualOnly,
      isPinned: false,
      status: 'pending',
    });

    const teacherName = teacher.personalInfo?.fullName || 'معلم';
    notifyAdmins({
      type: 'teacher-update',
      title: {
        ar: `عمل جديد للمراجعة من ${teacherName}`,
        en: `New portfolio item for review from ${teacherName}`,
      },
      message: {
        ar: `${title} — بانتظار اعتماد الإدارة قبل النشر`,
        en: `${title} — pending admin approval before publication`,
      },
      data: {
        actionUrl: '/admin?tab=teachers',
        metadata: { portfolioItemId: String(created._id), teacherId: String(teacher._id) },
      },
    }).catch(() => {});

    return res.status(201).json({
      item: serializePortfolioItem(created, { viewer: req.user, includeModeration: true }),
      message: 'تم استلام عملك بنجاح وإرساله لمراجعة الإدارة قبل نشره في ملفك العام.',
    });
  } catch (error) {
    cleanupLocalFile();
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.patch('/mine/:itemId', authorize('teacher'), handleOptionalMultipart, async (req, res) => {
  const cleanupLocalFile = () => {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
    }
  };

  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      cleanupLocalFile();
      return res.status(400).json({ error: 'Invalid item ID' });
    }

    const item = await TeacherPortfolioItem.findOne({ _id: itemId, teacherUser: req.user.id });
    if (!item) {
      cleanupLocalFile();
      return res.status(404).json({ error: 'Portfolio item not found' });
    }

    const teacher = await Teacher.findById(item.teacher)
      .select('_id personalInfo.fullName personalInfo.gender')
      .lean()
      .catch(() => null);
    const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';

    // Pin/Unpin toggle (max 3 pinned; allowed on approved works without re-review)
    if (typeof req.body?.isPinned === 'boolean') {
      if (req.body.isPinned) {
        const pinnedCount = await TeacherPortfolioItem.countDocuments({
          teacher: item.teacher,
          isPinned: true,
          _id: { $ne: item._id },
        });
        if (pinnedCount >= MAX_PINNED_ITEMS) {
          cleanupLocalFile();
          return res.status(400).json({ error: `يمكنك تثبيت ${MAX_PINNED_ITEMS} أعمال كحد أقصى في أعلى معرضك` });
        }
      }
      item.isPinned = req.body.isPinned;
    }

    let contentModified = false;
    const prevMediaUrl = item.mediaUrl || '';
    const prevGalleryUrls = Array.isArray(item.galleryImages) ? item.galleryImages.map((g) => g?.url).filter(Boolean) : [];

    if (req.body?.title !== undefined) {
      const nextTitle = String(req.body.title || '').trim();
      if (nextTitle.length < 2 || nextTitle.length > 140) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'العنوان يجب أن يكون بين حرفين و 140 حرفًا' });
      }
      if (containsDisallowedContactLeak(nextTitle)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'لا يُسمح بأرقام الهواتف أو الروابط الخارجية في العنوان' });
      }
      if (nextTitle !== item.title) {
        item.title = nextTitle;
        contentModified = true;
      }
    }
    if (req.body?.description !== undefined) {
      const maxDescLen = item.type === 'article_post' ? 4000 : 1500;
      const nextDesc = String(req.body.description || '').trim().slice(0, maxDescLen);
      if (item.type === 'article_post' && nextDesc.length < 20) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'يرجى كتابة محتوى المنشور (20 حرفًا على الأقل)' });
      }
      if (containsDisallowedContactLeak(nextDesc)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'لا يُسمح بأرقام الهواتف أو الروابط الخارجية في الوصف' });
      }
      if (nextDesc !== item.description) {
        item.description = nextDesc;
        contentModified = true;
      }
    }
    if (req.body?.collectionName !== undefined) {
      const nextCol = String(req.body.collectionName || '').trim().slice(0, 80);
      if (containsDisallowedContactLeak(nextCol)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'لا يُسمح بأرقام الهواتف أو الروابط الخارجية في التصنيف' });
      }
      if (nextCol !== (item.collectionName || '')) {
        item.collectionName = nextCol;
        contentModified = true;
      }
    }
    if (req.body?.surah !== undefined) {
      const nextSurah = String(req.body.surah || '').trim().slice(0, 80);
      if (nextSurah !== (item.surah || '')) {
        item.surah = nextSurah;
        contentModified = true;
      }
    }
    if (req.body?.riwayah !== undefined) {
      const nextRiwayah = String(req.body.riwayah || '').trim().slice(0, 80);
      if (nextRiwayah !== (item.riwayah || '')) {
        item.riwayah = nextRiwayah;
        contentModified = true;
      }
    }
    if (req.body?.durationSeconds !== undefined) {
      const dur = Math.max(0, Math.min(3600, Math.round(Number(req.body.durationSeconds || 0))));
      if (dur > 0) item.durationSeconds = dur;
    }

    const isMotionConfirm =
      req.body?.isMotionGraphicOrScreen === true
      || req.body?.isMotionGraphicOrScreen === 'true'
      || req.body?.isMotionGraphicOrScreen === '1';
    const isEducationalConfirm =
      req.body?.isEducationalVisualOnly === true
      || req.body?.isEducationalVisualOnly === 'true'
      || req.body?.isEducationalVisualOnly === '1';

    // Optional file replacement (direct Blob/S3 mediaRef OR local multipart req.file)
    let replacedPrimaryMedia = false;
    if (req.file) {
      const rawMime = String(req.file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const resolvedMime = ALLOWED_PORTFOLIO_MIMES.has(rawMime) ? rawMime : (EXT_TO_MIME[ext] || '');
      if (!resolvedMime) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'نوع الملف المرفوع غير مدعوم' });
      }
      if (req.file.path && fs.existsSync(req.file.path)) {
        const fd = fs.openSync(req.file.path, 'r');
        try {
          const buf = Buffer.alloc(64);
          const readLen = fs.readSync(fd, buf, 0, 64, 0);
          const magicCheck = validateMagicBytes(buf.subarray(0, readLen), resolvedMime);
          if (!magicCheck.valid) {
            cleanupLocalFile();
            return res.status(400).json({ error: 'توقيع الملف غير صالح أو لا يطابق نوعه' });
          }
        } finally {
          fs.closeSync(fd);
        }
        const nextKind = inferMediaKind(resolvedMime, item.type);
        if (isFemale && nextKind === 'video' && !isMotionConfirm) {
          cleanupLocalFile();
          return res.status(400).json({
            error: 'حفاظًا على خصوصية المعلمات، يرجى تأكيد أن الفيديو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.',
            code: 'FEMALE_PRIVACY_CONFIRM_REQUIRED',
          });
        }
        if (isFemale && nextKind === 'image' && !['credential_post', 'photo_post', 'article_post'].includes(item.type)) {
          cleanupLocalFile();
          return res.status(400).json({ error: 'لا يُسمح برفع صور شخصية في معرض المعلمات' });
        }
        item.mediaUrl = `private/teacher-portfolio/${path.basename(req.file.path)}`;
        item.mediaMime = resolvedMime;
        item.mediaSize = Number(req.file.size || 0);
        item.mediaKind = nextKind;
        item.isMotionGraphicOrScreen = isMotionConfirm;
        replacedPrimaryMedia = true;
        contentModified = true;
      }
    } else if (req.body?.mediaRef) {
      const refObj = typeof req.body.mediaRef === 'string'
        ? { url: req.body.mediaRef }
        : req.body.mediaRef;
      const reference = String(refObj?.url || refObj?.pathname || '').trim();
      if (!reference) {
        return res.status(400).json({ error: 'مرجع الملف غير صالح' });
      }
      if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
        return res.status(400).json({ error: 'مرجع الملف لا يخص حساب المعلم الحالي' });
      }
      const expectedMime = String(refObj?.contentType || 'application/octet-stream').split(';', 1)[0].trim().toLowerCase();
      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 100 * 1024 * 1024);
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error || 'ملف غير صالح', code: magicVerify.code });
      }
      const nextKind = inferMediaKind(expectedMime, item.type);
      if (isFemale && nextKind === 'video' && !isMotionConfirm) {
        return res.status(400).json({
          error: 'حفاظًا على خصوصية المعلمات، يرجى تأكيد أن الفيديو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.',
          code: 'FEMALE_PRIVACY_CONFIRM_REQUIRED',
        });
      }
      if (isFemale && nextKind === 'image' && !['credential_post', 'photo_post', 'article_post'].includes(item.type)) {
        return res.status(400).json({ error: 'لا يُسمح برفع صور شخصية في معرض المعلمات' });
      }
      item.mediaUrl = reference;
      item.mediaMime = expectedMime;
      item.mediaSize = Math.max(0, Number(refObj?.size || 0));
      item.mediaKind = nextKind;
      item.isMotionGraphicOrScreen = isMotionConfirm;
      replacedPrimaryMedia = true;
      contentModified = true;
    }

    // Optional album replacement (up to 4 images)
    let replacedGallery = false;
    if (Array.isArray(req.body?.galleryRefs) && req.body.galleryRefs.length > 0) {
      if (isFemale && !isEducationalConfirm) {
        return res.status(400).json({
          error: 'حفاظًا على خصوصية المعلمات، يرجى تأكيد أن الصور شهادات أو لوحات تعليمية بدون ظهور شخصي.',
          code: 'FEMALE_PHOTO_EDUCATIONAL_CONFIRM_REQUIRED',
        });
      }
      const nextGallery = [];
      for (const rawItem of req.body.galleryRefs.slice(0, MAX_GALLERY_IMAGES)) {
        const refObj = typeof rawItem === 'string' ? { url: rawItem } : rawItem;
        const reference = String(refObj?.url || refObj?.pathname || '').trim();
        if (!reference) continue;
        if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
          return res.status(400).json({ error: 'مرجع إحدى الصور لا يخص حساب المعلم الحالي' });
        }
        const expectedMime = String(refObj?.contentType || 'image/jpeg').split(';', 1)[0].trim().toLowerCase();
        if (!ALLOWED_GALLERY_MIMES.has(expectedMime)) {
          return res.status(400).json({ error: 'الصور المسموحة في الألبوم هي JPG وPNG وWebP فقط' });
        }
        const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 8 * 1024 * 1024);
        if (!magicVerify.ok) {
          return res.status(400).json({ error: magicVerify.error || 'إحدى الصور غير صالحة', code: magicVerify.code });
        }
        nextGallery.push({
          url: reference,
          mime: expectedMime,
          size: Math.max(0, Number(refObj?.size || 0)),
          caption: String(refObj?.caption || '').trim().slice(0, 180),
        });
      }
      if (nextGallery.length > 0) {
        item.galleryImages = nextGallery;
        item.isEducationalVisualOnly = isEducationalConfirm;
        if (!replacedPrimaryMedia && ['photo_post', 'credential_post'].includes(item.type)) {
          item.mediaUrl = nextGallery[0].url;
          item.mediaMime = nextGallery[0].mime;
          item.mediaSize = nextGallery[0].size;
          item.mediaKind = 'image';
        }
        replacedGallery = true;
        contentModified = true;
      }
    }

    // Any content/file edit (or resubmitting a rejected item) returns item to 'pending' for Admin review
    if (contentModified || item.status === 'rejected') {
      item.status = 'pending';
      item.moderationNote = '';
      item.reviewedBy = null;
      item.reviewedAt = null;
    }

    await item.save();

    // Clean up replaced storage files safely after DB save succeeds
    if (replacedPrimaryMedia && prevMediaUrl && prevMediaUrl !== item.mediaUrl) {
      if (String(prevMediaUrl).startsWith('private/teacher-portfolio/')) {
        const abs = path.join(portfolioPrivateDir, path.basename(prevMediaUrl));
        if (fs.existsSync(abs)) {
          try { fs.unlinkSync(abs); } catch { /* ignore */ }
        }
      } else {
        deleteStoredReference({
          reference: prevMediaUrl,
          purpose: 'teacher-public',
          owner: req.user.id,
        }).catch(() => {});
      }
    }
    if (replacedGallery && prevGalleryUrls.length > 0) {
      const nextUrlSet = new Set((item.galleryImages || []).map((g) => g?.url).filter(Boolean));
      for (const oldUrl of prevGalleryUrls) {
        if (oldUrl && !nextUrlSet.has(oldUrl) && oldUrl !== item.mediaUrl && !String(oldUrl).startsWith('private/teacher-portfolio/')) {
          deleteStoredReference({
            reference: oldUrl,
            purpose: 'teacher-public',
            owner: req.user.id,
          }).catch(() => {});
        }
      }
    }

    if (contentModified) {
      const teacherName = teacher?.personalInfo?.fullName || 'معلم';
      notifyAdmins({
        type: 'teacher-update',
        title: {
          ar: `تعديل وإعادة إرسال عمل للمراجعة من ${teacherName}`,
          en: `Updated portfolio item for review from ${teacherName}`,
        },
        message: {
          ar: `${item.title} — تم تعديله وبانتظار اعتماد الإدارة`,
          en: `${item.title} — updated and pending admin approval`,
        },
        data: {
          actionUrl: '/admin?tab=teachers',
          metadata: { portfolioItemId: String(item._id), teacherId: String(item.teacher), editedByTeacher: true },
        },
      }).catch(() => {});
    }

    return res.json({
      item: serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
      message: contentModified
        ? 'تم حفظ التعديلات وإعادة إرسال العمل لمراجعة الإدارة.'
        : 'تم تحديث إعدادات العمل بنجاح.',
    });
  } catch (error) {
    cleanupLocalFile();
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.delete('/mine/:itemId', authorize('teacher'), async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid item ID' });
    }

    const item = await TeacherPortfolioItem.findOneAndDelete({ _id: itemId, teacherUser: req.user.id });
    if (!item) return res.status(404).json({ error: 'Portfolio item not found' });

    if (item.mediaUrl) {
      if (String(item.mediaUrl).startsWith('private/teacher-portfolio/')) {
        const abs = path.join(portfolioPrivateDir, path.basename(item.mediaUrl));
        if (fs.existsSync(abs)) {
          try { fs.unlinkSync(abs); } catch { /* ignore */ }
        }
      } else {
        deleteStoredReference({
          reference: item.mediaUrl,
          purpose: 'teacher-public',
          owner: req.user.id,
        }).catch(() => {});
      }
    }
    if (Array.isArray(item.galleryImages)) {
      for (const img of item.galleryImages) {
        if (img?.url && img.url !== item.mediaUrl && !String(img.url).startsWith('private/teacher-portfolio/')) {
          deleteStoredReference({
            reference: img.url,
            purpose: 'teacher-public',
            owner: req.user.id,
          }).catch(() => {});
        }
      }
    }

    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// ── Admin Portfolio Moderation Queue ───────────────────────────────────────
router.get('/admin/queue', authorize('admin'), async (req, res) => {
  try {
    const status = String(req.query.status || 'pending').trim();
    if (useMockStore()) {
      const filtered = ['pending', 'approved', 'rejected'].includes(status)
        ? mockPortfolioItems.filter((x) => x.status === status)
        : mockPortfolioItems;
      return res.json({
        items: filtered.map((item) => {
          const mt = findMockTeacherById(item.teacher);
          return {
            ...serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
            teacherInfo: mt ? {
              _id: mt._id,
              slug: mt.slug || '',
              fullName: mt.personalInfo?.fullName || '',
              gender: mt.personalInfo?.gender || 'male',
              country: mt.personalInfo?.country || '',
            } : null,
          };
        }),
        counts: {
          pending: mockPortfolioItems.filter((x) => x.status === 'pending').length,
          approved: mockPortfolioItems.filter((x) => x.status === 'approved').length,
          rejected: mockPortfolioItems.filter((x) => x.status === 'rejected').length,
        },
      });
    }
    const filter = ['pending', 'approved', 'rejected'].includes(status) ? { status } : {};

    const [items, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      TeacherPortfolioItem.find(filter)
        .populate('teacher', 'slug personalInfo.fullName personalInfo.gender personalInfo.country quranInfo.specializations')
        .sort(status === 'pending' ? { createdAt: 1 } : { updatedAt: -1 })
        .limit(100)
        .lean(),
      TeacherPortfolioItem.countDocuments({ status: 'pending' }),
      TeacherPortfolioItem.countDocuments({ status: 'approved' }),
      TeacherPortfolioItem.countDocuments({ status: 'rejected' }),
    ]);

    return res.json({
      items: items.map((item) => {
        const teacherInfo = item.teacher ? {
          _id: item.teacher._id,
          slug: item.teacher.slug || '',
          fullName: item.teacher.personalInfo?.fullName || '',
          gender: item.teacher.personalInfo?.gender || 'male',
          country: item.teacher.personalInfo?.country || '',
        } : null;
        return {
          ...serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
          hasOriginalAudio: Boolean(item.originalAudioUrl),
          motionGraphicPrompt: buildMotionGraphicPrompt({
            teacherName: teacherInfo?.fullName,
            gender: teacherInfo?.gender,
            title: item.title,
            scriptText: item.description,
            surah: item.surah,
            riwayah: item.riwayah,
          }),
          teacherInfo,
        };
      }),
      counts: { pending: pendingCount, approved: approvedCount, rejected: rejectedCount },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.patch('/admin/:itemId/review', authorize('admin'), async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    const decision = String(req.body?.decision || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 500);

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid item ID' });
    }
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected' });
    }
    if (decision === 'rejected' && !note) {
      return res.status(400).json({ error: 'يرجى كتابة سبب الرفض ليتمكّن المعلم من تعديل العمل' });
    }

    const item = await TeacherPortfolioItem.findById(itemId);
    if (!item) return res.status(404).json({ error: 'Portfolio item not found' });

    item.status = decision;
    item.moderationNote = note;
    item.reviewedBy = req.user.id;
    item.reviewedAt = new Date();
    if (decision === 'approved') {
      item.publishedAt = item.publishedAt || new Date();
    } else {
      item.isPinned = false;
    }

    await item.save();

    logAdminAction({
      actorId: req.user.id,
      action: decision === 'approved' ? 'teacher_portfolio_approved' : 'teacher_portfolio_rejected',
      targetType: 'TeacherPortfolioItem',
      targetId: String(item._id),
      reason: note || decision,
      metadata: { teacherId: String(item.teacher), type: item.type, title: item.title },
    }).catch(() => {});

    notifyUser(item.teacherUser, {
      type: 'teacher-update',
      title: {
        ar: decision === 'approved' ? 'تم اعتماد ونشر عملك في معرضك' : 'ملاحظة إدارة على عمل في معرضك',
        en: decision === 'approved' ? 'Your portfolio item is now published' : 'Admin note on your portfolio submission',
      },
      message: {
        ar: decision === 'approved'
          ? `تم نشر «${item.title}» في ملفك العام بنجاح.`
          : `لم يتم اعتماد «${item.title}»: ${note}`,
        en: decision === 'approved'
          ? `"${item.title}" is now live on your public portfolio.`
          : `"${item.title}" was not approved: ${note}`,
      },
      data: {
        actionUrl: '/teacher/dashboard?tab=portfolio',
        metadata: { portfolioItemId: String(item._id), decision },
      },
    }).catch(() => {});

    return res.json({
      ok: true,
      item: serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// Promote a portfolio image item directly into Teacher.media.profilePhoto + User.avatar
// (for cases where a male teacher uploaded their personal portrait inside Portfolio instead of Profile).
router.post('/admin/:itemId/set-as-profile-photo', authorize('admin'), async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid item ID' });
    }

    const item = await TeacherPortfolioItem.findById(itemId);
    if (!item) return res.status(404).json({ error: 'Portfolio item not found' });

    const teacher = await Teacher.findById(item.teacher);
    if (!teacher) return res.status(404).json({ error: 'Teacher not found' });

    const isFemale = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
    if (isFemale) {
      return res.status(403).json({
        error: 'حفاظًا على خصوصية قسم السيدات، لا يُسمح بتعيين صورة شخصية للمعلمة — يظهر شعار الأكاديمية الرسمي تلقائيًا.',
        code: 'FEMALE_PROFILE_PHOTO_FORBIDDEN',
      });
    }

    const gallery = Array.isArray(item.galleryImages) ? item.galleryImages : [];
    const requestedIndex = Number.parseInt(String(req.body?.galleryIndex ?? 0), 10);
    const safeIndex = Number.isInteger(requestedIndex) && requestedIndex >= 0 && requestedIndex < gallery.length
      ? requestedIndex
      : 0;

    let chosenRef = '';
    if (gallery[safeIndex]?.url) {
      chosenRef = String(gallery[safeIndex].url).trim();
    } else if (item.mediaKind === 'image' && item.mediaUrl) {
      chosenRef = String(item.mediaUrl).trim();
    }

    if (!chosenRef) {
      return res.status(400).json({
        error: 'هذا العمل لا يحتوي على صورة صالحة لتعيينها كصورة شخصية.',
        code: 'PORTFOLIO_ITEM_HAS_NO_IMAGE',
      });
    }

    let publicPhotoUrl = '';
    if (chosenRef.startsWith('private/teacher-portfolio/')) {
      const sourcePath = path.resolve(process.cwd(), chosenRef);
      const ext = path.extname(sourcePath) || '.jpg';
      const targetDir = path.resolve(process.cwd(), 'uploads', 'teachers');
      fs.mkdirSync(targetDir, { recursive: true });
      const targetFile = `profile-${String(teacher._id)}-${Date.now()}${ext}`;
      const targetPath = path.join(targetDir, targetFile);
      if (fs.existsSync(sourcePath)) {
        fs.copyFileSync(sourcePath, targetPath);
      }
      publicPhotoUrl = `/uploads/teachers/${targetFile}`;
    } else {
      const unwrapped = objectStorage.unwrapPublicProxyReference(chosenRef);
      publicPhotoUrl = objectStorage.publicProxyUrl(unwrapped) || chosenRef;
    }

    const previousPhoto = String(teacher.media?.profilePhoto || '').trim();
    const removeFromPortfolio = req.body?.removeFromPortfolio !== false && String(req.body?.removeFromPortfolio) !== 'false';

    teacher.media = teacher.media || {};
    teacher.media.profilePhoto = publicPhotoUrl;
    await teacher.save();
    await User.updateOne({ _id: teacher.user }, { $set: { avatar: publicPhotoUrl } });

    const ownerForCleanup = String(teacher.user?._id || teacher.user || item.teacherUser || '');
    if (
      previousPhoto
      && previousPhoto !== publicPhotoUrl
      && previousPhoto !== '/assets/logo.png'
      && previousPhoto !== '/default-teacher.png'
      && ownerForCleanup
    ) {
      await deleteStoredReference({
        reference: objectStorage.unwrapPublicProxyReference(previousPhoto),
        purpose: 'teacher-public',
        owner: ownerForCleanup,
      }).catch(() => {});
    }

    if (removeFromPortfolio) {
      // Remove the portfolio entry so the personal portrait does not stay in the Portfolio gallery.
      // Preserve the promoted blob/object since it is now referenced by teacher.media.profilePhoto.
      const promotedRaw = objectStorage.unwrapPublicProxyReference(chosenRef);
      for (const img of gallery) {
        const imgRaw = objectStorage.unwrapPublicProxyReference(img?.url || '');
        if (imgRaw && imgRaw !== promotedRaw && !String(img?.url || '').startsWith('private/teacher-portfolio/')) {
          await deleteStoredReference({
            reference: imgRaw,
            purpose: 'teacher-public',
            owner: ownerForCleanup,
          }).catch(() => {});
        }
      }
      if (chosenRef.startsWith('private/teacher-portfolio/')) {
        const localSource = path.resolve(process.cwd(), chosenRef);
        if (fs.existsSync(localSource)) {
          try { fs.unlinkSync(localSource); } catch { /* ignore */ }
        }
      }
      await TeacherPortfolioItem.deleteOne({ _id: item._id });
    }

    logAdminAction({
      actorId: req.user.id,
      action: 'teacher_portfolio_promoted_to_profile_photo',
      targetType: 'Teacher',
      targetId: String(teacher._id),
      reason: String(req.body?.note || 'Promoted portfolio image to official teacher profile photo').slice(0, 500),
      metadata: {
        portfolioItemId: String(item._id),
        title: item.title,
        galleryIndex: safeIndex,
        removedFromPortfolio: removeFromPortfolio,
      },
    }).catch(() => {});

    notifyUser(item.teacherUser || teacher.user, {
      type: 'teacher-update',
      title: {
        ar: 'تم اعتماد وتحديث صورتك الشخصية',
        en: 'Your official profile photo has been updated',
      },
      message: {
        ar: 'قامت الإدارة باعتماد صورتك وتعيينها كصورة شخصية رسمية لملفك العام بدلاً من نشرها داخل معرض الأعمال.',
        en: 'Administration approved your photo and set it as your official public profile photo instead of publishing it in the portfolio gallery.',
      },
      data: {
        actionUrl: '/teacher/dashboard?tab=account',
        metadata: { teacherId: String(teacher._id), promotedFromPortfolio: true },
      },
    }).catch(() => {});

    return res.json({
      ok: true,
      teacherId: String(teacher._id),
      profilePhoto: publicPhotoUrl,
      removedFromPortfolio: removeFromPortfolio,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post(
  '/admin/:itemId/upgrade-to-motion-video',
  authorize('admin'),
  (req, res, next) => {
    uploadPortfolioFile.single('file')(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'فشل رفع فيديو الموشن جرافيك' });
      }
      return next();
    });
  },
  async (req, res) => {
    const cleanupLocalFile = () => {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      }
    };

    try {
      const itemId = String(req.params.itemId || '').trim();
      if (!mongoose.Types.ObjectId.isValid(itemId)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'Invalid item ID' });
      }

      const item = await TeacherPortfolioItem.findById(itemId);
      if (!item) {
        cleanupLocalFile();
        return res.status(404).json({ error: 'Portfolio item not found' });
      }

      let newMediaUrl = '';
      let newMime = '';
      let newSize = 0;

      if (req.file) {
        const rawMime = String(req.file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
        const ext = path.extname(String(req.file.originalname || '')).toLowerCase();
        const resolvedMime = ALLOWED_MOTION_VIDEO_MIMES.has(rawMime) ? rawMime : (EXT_TO_MIME[ext] || '');
        if (!ALLOWED_MOTION_VIDEO_MIMES.has(resolvedMime)) {
          cleanupLocalFile();
          return res.status(400).json({ error: 'يرجى رفع ملف فيديو بصيغة MP4 أو WebM أو MOV فقط' });
        }

        if (externalStorage && req.file.buffer) {
          const magicCheck = validateMagicBytes(req.file.buffer, resolvedMime);
          if (!magicCheck.valid) {
            return res.status(400).json({ error: 'توقيع ملف الفيديو غير صالح' });
          }
          const uploaded = await objectStorage.putPrivateBuffer({
            purpose: 'teacher-public',
            owner: String(req.user.id),
            filename: req.file.originalname || `motion-video-${Date.now()}.mp4`,
            contentType: resolvedMime,
            buffer: req.file.buffer,
          });
          newMediaUrl = uploaded.url;
        } else if (req.file.path) {
          const fd = fs.openSync(req.file.path, 'r');
          try {
            const buf = Buffer.alloc(64);
            const readLen = fs.readSync(fd, buf, 0, 64, 0);
            const magicCheck = validateMagicBytes(buf.subarray(0, readLen), resolvedMime);
            if (!magicCheck.valid) {
              cleanupLocalFile();
              return res.status(400).json({ error: 'توقيع ملف الفيديو غير صالح' });
            }
          } finally {
            fs.closeSync(fd);
          }
          newMediaUrl = `private/teacher-portfolio/${path.basename(req.file.path)}`;
        }
        newMime = resolvedMime;
        newSize = Number(req.file.size || 0);
      } else if (req.body?.mediaRef) {
        const refObj = typeof req.body.mediaRef === 'string'
          ? { url: req.body.mediaRef }
          : req.body.mediaRef;
        const reference = String(refObj?.url || refObj?.pathname || '').trim();
        const expectedMime = String(refObj?.contentType || 'video/mp4').split(';', 1)[0].trim().toLowerCase();
        if (!reference) {
          return res.status(400).json({ error: 'مرجع ملف الفيديو غير صالح' });
        }
        if (!ALLOWED_MOTION_VIDEO_MIMES.has(expectedMime)) {
          return res.status(400).json({ error: 'يرجى رفع ملف فيديو بصيغة MP4 أو WebM أو MOV فقط' });
        }
        if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
          return res.status(400).json({ error: 'مرجع الفيديو لا يخص جلسة الإدارة الحالية' });
        }
        const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 100 * 1024 * 1024);
        if (!magicVerify.ok) {
          return res.status(400).json({ error: magicVerify.error || 'ملف الفيديو غير صالح', code: magicVerify.code });
        }
        newMediaUrl = reference;
        newMime = expectedMime;
        newSize = Math.max(0, Number(refObj?.size || 0));
      } else {
        return res.status(400).json({ error: 'يرجى اختيار فيديو الموشن جرافيك النهائي أولاً' });
      }

      const previousUrl = String(item.mediaUrl || '');
      if (item.mediaKind === 'audio' && previousUrl && !item.originalAudioUrl) {
        item.originalAudioUrl = previousUrl;
      }

      const nextTitle = String(req.body?.title || '').trim().slice(0, 140);
      if (nextTitle.length >= 3) {
        item.title = nextTitle;
      }
      const nextDuration = Number(req.body?.durationSeconds || 0);
      if (Number.isFinite(nextDuration) && nextDuration > 0 && nextDuration <= 3600) {
        item.durationSeconds = Math.round(nextDuration);
      }

      item.type = 'video_recitation';
      item.mediaKind = 'video';
      item.mediaUrl = newMediaUrl;
      item.mediaMime = newMime;
      item.mediaSize = newSize;
      item.isMotionGraphicOrScreen = true;

      const autoApprove = req.body?.autoApprove !== false && String(req.body?.autoApprove) !== 'false';
      const note = String(req.body?.note || '').trim().slice(0, 500);
      if (autoApprove) {
        item.status = 'approved';
        item.publishedAt = item.publishedAt || new Date();
        item.reviewedBy = req.user.id;
        item.reviewedAt = new Date();
        item.moderationNote = note || 'تم تحويل التسجيل الصوتي إلى فيديو موشن جرافيك ونشره في المعرض.';
      } else if (note) {
        item.moderationNote = note;
      }

      const wantPin = req.body?.pinOnProfile === true || String(req.body?.pinOnProfile) === 'true';
      if (wantPin && item.status === 'approved') {
        const pinnedCount = await TeacherPortfolioItem.countDocuments({
          teacher: item.teacher,
          isPinned: true,
          _id: { $ne: item._id },
        });
        if (pinnedCount < MAX_PINNED_ITEMS) {
          item.isPinned = true;
        }
      }

      await item.save();

      logAdminAction({
        actorId: req.user.id,
        action: 'teacher_portfolio_upgraded_to_motion_video',
        targetType: 'TeacherPortfolioItem',
        targetId: String(item._id),
        reason: item.moderationNote || 'Motion graphic video published',
        metadata: {
          teacherId: String(item.teacher),
          title: item.title,
          autoApprove,
          isPinned: Boolean(item.isPinned),
        },
      }).catch(() => {});

      notifyUser(item.teacherUser, {
        type: 'teacher-update',
        title: {
          ar: 'تم تجهيز ونشر فيديو الموشن جرافيك الخاص بك!',
          en: 'Your motion-graphic intro video is now live!',
        },
        message: {
          ar: `حوّلت إدارة الأكاديمية تسجيلك الصوتي «${item.title}» إلى فيديو موشن جرافيك احترافي وأصبح منشوراً الآن للطلاب في ملفك.`,
          en: `Academy administration transformed "${item.title}" into a motion-graphic video and published it live on your profile.`,
        },
        data: {
          actionUrl: '/teacher/dashboard?tab=portfolio',
          metadata: { portfolioItemId: String(item._id), upgradedToMotionVideo: true },
        },
      }).catch(() => {});

      return res.json({
        ok: true,
        item: serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
      });
    } catch (error) {
      cleanupLocalFile();
      return res.status(500).json({ error: safeErrorMessage(error, 500) });
    }
  },
);

// ============================================================================
// ADMIN DIRECT TEACHER PORTFOLIO PUBLISHER STUDIO
// Allows administrators to list, upload/publish, edit (title/description/meta/media/pin),
// and delete portfolio videos/recitations directly on behalf of any teacher.
// ============================================================================

const ADMIN_ALLOWED_PORTFOLIO_TYPES = new Set([
  'video_recitation',
  'audio_recitation',
  'lesson_clip',
  'credential_post',
  'article_post',
  'photo_post',
]);

function normalizePortfolioTags(rawTags) {
  const arr = Array.isArray(rawTags) ? rawTags : String(rawTags || '').split(',');
  return [...new Set(arr.map((x) => String(x || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 5);
}

router.get('/admin/teacher/:teacherId', authorize('admin'), async (req, res) => {
  try {
    const teacherId = String(req.params.teacherId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(teacherId)) {
      return res.status(400).json({ error: 'معرّف المعلم غير صالح' });
    }
    const teacher = await Teacher.findById(teacherId)
      .select('_id user slug personalInfo.fullName personalInfo.gender media.recitationVideo status isVerified')
      .lean();
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const items = await TeacherPortfolioItem.find({ teacher: teacher._id })
      .sort({ isPinned: -1, createdAt: -1 })
      .limit(MAX_PORTFOLIO_ITEMS)
      .lean();

    const serialized = items.map((doc) => {
      const base = serializePortfolioItem(doc, { viewer: req.user, includeModeration: true });
      const motionGraphicPrompt = doc.mediaKind === 'audio'
        ? buildMotionGraphicPrompt({
            teacherName: teacher.personalInfo?.fullName || '',
            gender: teacher.personalInfo?.gender || 'male',
            title: doc.title || '',
            scriptText: doc.description || '',
            surah: doc.surah || '',
            riwayah: doc.riwayah || '',
          })
        : '';
      return { ...base, ...(motionGraphicPrompt ? { motionGraphicPrompt } : {}) };
    });

    const counts = {
      total: serialized.length,
      approved: serialized.filter((i) => i.status === 'approved').length,
      pending: serialized.filter((i) => i.status === 'pending').length,
      rejected: serialized.filter((i) => i.status === 'rejected').length,
      pinned: serialized.filter((i) => i.isPinned).length,
    };

    return res.json({
      ok: true,
      teacher: {
        _id: teacher._id,
        slug: teacher.slug || '',
        fullName: teacher.personalInfo?.fullName || '',
        gender: teacher.personalInfo?.gender || 'male',
        hasPrimaryRecitation: Boolean(teacher.media?.recitationVideo && teacher.media.recitationVideo !== 'not-provided'),
      },
      counts,
      items: serialized,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post(
  '/admin/teacher/:teacherId',
  authorize('admin'),
  (req, res, next) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('multipart/form-data')) return next();
    uploadPortfolioFile.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'فشل رفع الملف' });
      return next();
    });
  },
  async (req, res) => {
    const cleanupLocalFile = () => {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      }
    };

    try {
      const teacherId = String(req.params.teacherId || '').trim();
      if (!mongoose.Types.ObjectId.isValid(teacherId)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'معرّف المعلم غير صالح' });
      }
      const teacher = await Teacher.findById(teacherId);
      if (!teacher) {
        cleanupLocalFile();
        return res.status(404).json({ error: 'المعلم غير موجود' });
      }

      const existingCount = await TeacherPortfolioItem.countDocuments({ teacher: teacher._id });
      if (existingCount >= MAX_PORTFOLIO_ITEMS) {
        cleanupLocalFile();
        return res.status(400).json({ error: `تم الوصول للحد الأقصى للمعرض (${MAX_PORTFOLIO_ITEMS} عنصر)` });
      }

      const isFemale = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
      const title = String(req.body?.title || '').trim().slice(0, 140);
      if (title.length < 2) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'يرجى كتابة عنوان للفيديو أو العمل (حرفان على الأقل)' });
      }
      const description = String(req.body?.description || '').trim().slice(0, 4000);
      const surah = String(req.body?.surah || '').trim().slice(0, 80);
      const riwayah = String(req.body?.riwayah || '').trim().slice(0, 80);
      const collectionName = String(req.body?.collectionName || '').trim().slice(0, 80);
      const tags = normalizePortfolioTags(req.body?.tags);
      const rawDuration = Number(req.body?.durationSeconds || 0);
      const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration <= 3600
        ? Math.round(rawDuration)
        : 0;

      let mediaUrl = '';
      let mediaMime = '';
      let mediaSize = 0;
      let mediaKind = 'none';

      if (req.file) {
        const rawMime = String(req.file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
        const ext = path.extname(req.file.originalname || '').toLowerCase();
        const resolvedMime = ALLOWED_PORTFOLIO_MIMES.has(rawMime) ? rawMime : (EXT_TO_MIME[ext] || '');
        if (!resolvedMime) {
          cleanupLocalFile();
          return res.status(400).json({ error: 'نوع الملف المرفوع غير مدعوم' });
        }
        if (externalStorage && req.file.buffer) {
          const magicCheck = validateMagicBytes(req.file.buffer, resolvedMime);
          if (!magicCheck.valid) return res.status(400).json({ error: 'توقيع الملف غير صالح' });
          const uploaded = await objectStorage.putPrivateBuffer({
            purpose: 'teacher-public',
            owner: String(req.user.id),
            filename: req.file.originalname || `portfolio-${Date.now()}${ext || '.mp4'}`,
            contentType: resolvedMime,
            buffer: req.file.buffer,
          });
          mediaUrl = uploaded.url;
        } else if (req.file.path && fs.existsSync(req.file.path)) {
          const fd = fs.openSync(req.file.path, 'r');
          try {
            const buf = Buffer.alloc(64);
            const readLen = fs.readSync(fd, buf, 0, 64, 0);
            const magicCheck = validateMagicBytes(buf.subarray(0, readLen), resolvedMime);
            if (!magicCheck.valid) {
              cleanupLocalFile();
              return res.status(400).json({ error: 'توقيع الملف غير صالح' });
            }
          } finally {
            fs.closeSync(fd);
          }
          mediaUrl = `private/teacher-portfolio/${path.basename(req.file.path)}`;
        }
        mediaMime = resolvedMime;
        mediaSize = Number(req.file.size || 0);
        mediaKind = inferMediaKind(resolvedMime, req.body?.type || '');
      } else if (req.body?.mediaRef) {
        const refObj = typeof req.body.mediaRef === 'string'
          ? { url: req.body.mediaRef }
          : req.body.mediaRef;
        const reference = String(refObj?.url || refObj?.pathname || '').trim();
        if (!reference) {
          return res.status(400).json({ error: 'مرجع الملف غير صالح' });
        }
        if (!objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
          return res.status(400).json({ error: 'مرجع الملف لا يخص جلسة الإدارة الحالية' });
        }
        const expectedMime = String(refObj?.contentType || 'video/mp4').split(';', 1)[0].trim().toLowerCase();
        const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 100 * 1024 * 1024);
        if (!magicVerify.ok) {
          return res.status(400).json({ error: magicVerify.error || 'ملف غير صالح', code: magicVerify.code });
        }
        mediaUrl = reference;
        mediaMime = expectedMime;
        mediaSize = Math.max(0, Number(refObj?.size || 0));
        mediaKind = inferMediaKind(expectedMime, req.body?.type || '');
      }

      const rawType = String(req.body?.type || '').trim();
      const type = ADMIN_ALLOWED_PORTFOLIO_TYPES.has(rawType)
        ? rawType
        : (mediaKind === 'audio'
            ? 'audio_recitation'
            : mediaKind === 'video'
              ? 'video_recitation'
              : mediaKind === 'image'
                ? 'credential_post'
                : 'article_post');

      if (['video_recitation', 'audio_recitation', 'lesson_clip'].includes(type) && !mediaUrl) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'يرجى رفع ملف فيديو أو تسجيل صوتي لهذا النوع من الأعمال' });
      }
      if (isFemale && mediaKind === 'image' && !['credential_post', 'article_post'].includes(type)) {
        cleanupLocalFile();
        return res.status(400).json({ error: 'حفاظاً على خصوصية قسم السيدات، الصور المسموحة هي الشهادات واللوحات التعليمية فقط' });
      }

      const isMotionGraphicOrScreen = isFemale && mediaKind === 'video'
        ? true
        : (req.body?.isMotionGraphicOrScreen === true || String(req.body?.isMotionGraphicOrScreen) === 'true');

      const autoApprove = req.body?.autoApprove !== false && String(req.body?.autoApprove) !== 'false';
      const wantPin = req.body?.isPinned === true || String(req.body?.isPinned) === 'true';
      let isPinned = false;
      if (wantPin && autoApprove) {
        const pinnedCount = await TeacherPortfolioItem.countDocuments({ teacher: teacher._id, isPinned: true });
        if (pinnedCount < MAX_PINNED_ITEMS) isPinned = true;
      }

      const now = new Date();
      const created = await TeacherPortfolioItem.create({
        teacher: teacher._id,
        teacherUser: teacher.user,
        type,
        title,
        description,
        collectionName,
        surah,
        riwayah,
        tags,
        mediaUrl,
        mediaKind,
        mediaMime,
        mediaSize,
        durationSeconds,
        isMotionGraphicOrScreen,
        isPinned,
        status: autoApprove ? 'approved' : 'pending',
        publishedAt: autoApprove ? now : null,
        reviewedBy: autoApprove ? req.user.id : null,
        reviewedAt: autoApprove ? now : null,
        moderationNote: autoApprove ? 'تم النشر والاعتماد مباشرة من لوحة الإدارة.' : '',
      });

      const setAsPrimary = req.body?.setAsPrimaryRecitation === true
        || String(req.body?.setAsPrimaryRecitation) === 'true';
      const hasPrimary = Boolean(teacher.media?.recitationVideo && teacher.media.recitationVideo !== 'not-provided');
      if (mediaUrl && ['video', 'audio'].includes(mediaKind) && (setAsPrimary || !hasPrimary)) {
        teacher.set('media.recitationVideo', mediaUrl);
        if (/^https?:\/\//i.test(mediaUrl)) {
          teacher.storageOwner = String(req.user.id);
        }
        await teacher.save().catch(() => {});
      }

      logAdminAction({
        actorId: req.user.id,
        action: 'teacher_portfolio_admin_published',
        targetType: 'TeacherPortfolioItem',
        targetId: String(created._id),
        reason: 'Published portfolio media directly from Admin Studio',
        metadata: {
          teacherId: String(teacher._id),
          type,
          mediaKind,
          autoApprove,
          isPinned,
          setAsPrimary: Boolean(setAsPrimary || !hasPrimary),
        },
      }).catch(() => {});

      if (autoApprove && teacher.user) {
        notifyUser(teacher.user, {
          type: 'teacher-update',
          title: {
            ar: 'تم إضافة ونشر عمل جديد في معرضك!',
            en: 'New portfolio media published to your profile!',
          },
          message: {
            ar: `نشرت إدارة الأكاديمية «${created.title}» في معرض أعمالك وأصبح متاحاً للطلاب الآن.`,
            en: `Academy administration published "${created.title}" to your public portfolio.`,
          },
          data: {
            actionUrl: '/teacher/dashboard?tab=portfolio',
            metadata: { portfolioItemId: String(created._id), publishedByAdmin: true },
          },
        }).catch(() => {});
      }

      return res.status(201).json({
        ok: true,
        item: serializePortfolioItem(created, { viewer: req.user, includeModeration: true }),
      });
    } catch (error) {
      cleanupLocalFile();
      return res.status(500).json({ error: safeErrorMessage(error, 500) });
    }
  },
);

router.patch('/admin/item/:itemId', authorize('admin'), async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'معرّف العمل غير صالح' });
    }
    const item = await TeacherPortfolioItem.findById(itemId);
    if (!item) return res.status(404).json({ error: 'العنصر غير موجود' });

    const teacher = await Teacher.findById(item.teacher);
    const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';

    if (req.body?.title !== undefined) {
      const nextTitle = String(req.body.title || '').trim().slice(0, 140);
      if (nextTitle.length < 2) {
        return res.status(400).json({ error: 'العنوان يجب أن يكون حرفين على الأقل' });
      }
      item.title = nextTitle;
    }
    if (req.body?.description !== undefined) {
      item.description = String(req.body.description || '').trim().slice(0, 4000);
    }
    if (req.body?.surah !== undefined) {
      item.surah = String(req.body.surah || '').trim().slice(0, 80);
    }
    if (req.body?.riwayah !== undefined) {
      item.riwayah = String(req.body.riwayah || '').trim().slice(0, 80);
    }
    if (req.body?.collectionName !== undefined) {
      item.collectionName = String(req.body.collectionName || '').trim().slice(0, 80);
    }
    if (req.body?.tags !== undefined) {
      item.tags = normalizePortfolioTags(req.body.tags);
    }
    if (req.body?.type !== undefined && ADMIN_ALLOWED_PORTFOLIO_TYPES.has(String(req.body.type).trim())) {
      item.type = String(req.body.type).trim();
    }
    if (req.body?.durationSeconds !== undefined) {
      const d = Number(req.body.durationSeconds);
      if (Number.isFinite(d) && d >= 0 && d <= 3600) item.durationSeconds = Math.round(d);
    }
    if (req.body?.isMotionGraphicOrScreen !== undefined) {
      item.isMotionGraphicOrScreen = isFemale && item.mediaKind === 'video'
        ? true
        : Boolean(req.body.isMotionGraphicOrScreen);
    }

    if (req.body?.mediaRef) {
      const refObj = typeof req.body.mediaRef === 'string' ? { url: req.body.mediaRef } : req.body.mediaRef;
      const reference = String(refObj?.url || refObj?.pathname || '').trim();
      const expectedMime = String(refObj?.contentType || 'video/mp4').split(';', 1)[0].trim().toLowerCase();
      if (!reference || !objectStorage.isOwnedObjectReference(reference, 'teacher-public', req.user.id)) {
        return res.status(400).json({ error: 'مرجع الملف البديل غير صالح' });
      }
      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(reference, expectedMime, 100 * 1024 * 1024);
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error || 'ملف غير صالح', code: magicVerify.code });
      }
      const nextKind = inferMediaKind(expectedMime, item.type);
      if (isFemale && nextKind === 'image' && !['credential_post', 'article_post'].includes(item.type)) {
        return res.status(400).json({ error: 'لا يُسمح برفع صور شخصية في معرض المعلمات' });
      }
      const prevUrl = String(item.mediaUrl || '');
      if (item.mediaKind === 'audio' && nextKind === 'video' && prevUrl && !item.originalAudioUrl) {
        item.originalAudioUrl = prevUrl;
      }
      item.mediaUrl = reference;
      item.mediaMime = expectedMime;
      item.mediaSize = Math.max(0, Number(refObj?.size || 0));
      item.mediaKind = nextKind;
      if (isFemale && nextKind === 'video') item.isMotionGraphicOrScreen = true;
    }

    if (req.body?.status && ['approved', 'pending', 'rejected'].includes(String(req.body.status))) {
      item.status = String(req.body.status);
      item.reviewedBy = req.user.id;
      item.reviewedAt = new Date();
      if (item.status === 'approved' && !item.publishedAt) item.publishedAt = new Date();
      if (item.status !== 'approved') item.isPinned = false;
    }

    if (req.body?.isPinned !== undefined) {
      const wantPin = Boolean(req.body.isPinned);
      if (wantPin) {
        if (item.status !== 'approved') {
          return res.status(400).json({ error: 'يجب اعتماد العمل قبل تثبيته أعلى الملف' });
        }
        const pinnedCount = await TeacherPortfolioItem.countDocuments({
          teacher: item.teacher,
          isPinned: true,
          _id: { $ne: item._id },
        });
        if (pinnedCount >= MAX_PINNED_ITEMS) {
          return res.status(400).json({ error: `يمكن تثبيت ${MAX_PINNED_ITEMS} أعمال كحد أقصى — ألغِ تثبيت عمل آخر أولاً` });
        }
        item.isPinned = true;
      } else {
        item.isPinned = false;
      }
    }

    await item.save();

    if (req.body?.setAsPrimaryRecitation === true && teacher && item.mediaUrl && ['video', 'audio'].includes(item.mediaKind)) {
      teacher.set('media.recitationVideo', item.mediaUrl);
      if (/^https?:\/\//i.test(item.mediaUrl)) teacher.storageOwner = String(req.user.id);
      await teacher.save().catch(() => {});
    }

    logAdminAction({
      actorId: req.user.id,
      action: 'teacher_portfolio_admin_updated',
      targetType: 'TeacherPortfolioItem',
      targetId: String(item._id),
      reason: 'Updated teacher portfolio item from Admin Studio',
      metadata: {
        teacherId: String(item.teacher),
        status: item.status,
        isPinned: Boolean(item.isPinned),
      },
    }).catch(() => {});

    return res.json({
      ok: true,
      item: serializePortfolioItem(item, { viewer: req.user, includeModeration: true }),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.delete('/admin/item/:itemId', authorize('admin'), async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'معرّف العمل غير صالح' });
    }
    const item = await TeacherPortfolioItem.findById(itemId);
    if (!item) return res.status(404).json({ error: 'العنصر غير موجود' });

    const teacher = await Teacher.findById(item.teacher).select('media.recitationVideo').lean();
    const isUsedAsPrimary = Boolean(
      item.mediaUrl && teacher?.media?.recitationVideo && String(teacher.media.recitationVideo) === String(item.mediaUrl)
    );

    await TeacherPortfolioItem.deleteOne({ _id: item._id });

    if (item.mediaUrl && !isUsedAsPrimary) {
      await deleteStoredReference({
        reference: item.mediaUrl,
        purpose: 'teacher-public',
        owner: String(item.teacherUser || req.user.id),
        alternateOwners: [String(req.user.id)],
      }).catch(() => {});
    }

    logAdminAction({
      actorId: req.user.id,
      action: 'teacher_portfolio_admin_deleted',
      targetType: 'TeacherPortfolioItem',
      targetId: String(item._id),
      reason: 'Deleted teacher portfolio item from Admin Studio',
      metadata: { teacherId: String(item.teacher), title: item.title },
    }).catch(() => {});

    return res.json({ ok: true, deletedId: String(item._id) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.buildDiscoverClipsPayload = buildDiscoverClipsPayload;
router.buildMotionGraphicPrompt = buildMotionGraphicPrompt;
module.exports = router;
