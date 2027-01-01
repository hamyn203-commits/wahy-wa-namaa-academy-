import { API_BASE_URL, SITE_URL } from './config';
import { PublicTeacher } from '../types/academy';

const DEFAULT_FALLBACK_MARKERS = new Set([
  '/default-teacher.png',
  '/assets/logo.png',
  '/brand-logo-wn.png',
]);

function isDefaultAvatarPath(pathname: string): boolean {
  const clean = String(pathname || '').trim().toLowerCase();
  if (!clean) return true;
  for (const marker of DEFAULT_FALLBACK_MARKERS) {
    if (clean === marker || clean.endsWith(marker)) return true;
  }
  return false;
}

function unwrapPublicRef(reference: string): string {
  let current = String(reference || '').trim();
  for (let hop = 0; hop < 3; hop += 1) {
    try {
      const parsed = new URL(current, 'https://wahy.invalid');
      if (parsed.pathname === '/api/uploads/public') {
        const inner = parsed.searchParams.get('ref');
        if (inner && inner.trim() && inner.trim() !== current) {
          current = inner.trim();
          continue;
        }
      }
    } catch {
      return current;
    }
    break;
  }
  return current;
}

export function resolvePublicMediaUrl(raw?: string | null, kind: 'image' | 'video' = 'image'): string | null {
  const reference = String(raw || '').trim();
  if (!reference || reference === 'not-provided' || reference.startsWith('blob:')) return null;
  if (isDefaultAvatarPath(reference)) return null;
  if (kind === 'image' && reference.startsWith('data:image/')) return reference;
  if (kind === 'video' && /\.(?:jpe?g|png|gif|webp|svg)(?:[?#]|$)/i.test(reference)) return null;

  try {
    const parsed = new URL(reference, 'https://wahy.invalid');
    const pathname = parsed.pathname;

    // Normalize public proxy refs onto our primary API_BASE_URL
    if (pathname === '/api/uploads/public' || pathname.endsWith('/api/uploads/public')) {
      const original = unwrapPublicRef(reference);
      if (!original || original === reference) return null;
      return resolvePublicMediaUrl(original, kind);
    }

    // Raw Vercel Blob URLs must be proxied via /api/uploads/public (only public teacher/avatar paths)
    if (
      parsed.protocol === 'https:'
      && parsed.hostname.endsWith('.blob.vercel-storage.com')
    ) {
      if (pathname.startsWith('/uploads/teacher-public/') || (kind === 'image' && pathname.startsWith('/uploads/student-avatar/'))) {
        return `${API_BASE_URL}/api/uploads/public?ref=${encodeURIComponent(reference)}`;
      }
      return null;
    }

    if (
      parsed.hostname === 'wahy.invalid'
      && (
        pathname.startsWith('/uploads/teachers/public/')
        || pathname.startsWith('/uploads/teacher-public/')
        || pathname.startsWith('/api/teacher-portfolio/media/')
        || pathname.startsWith('/api/teacher-portfolio/public/media/')
      )
    ) {
      return `${API_BASE_URL}${pathname}`;
    }

    if (reference.startsWith('/') && !reference.startsWith('//') && !reference.startsWith('/private/')) {
      return `${SITE_URL}${reference}`;
    }

    if (parsed.protocol === 'https:' && parsed.hostname !== 'wahy.invalid') {
      return reference;
    }
  } catch {
    return null;
  }

  return null;
}

export function resolveTeacherPhotoUrl(teacher?: PublicTeacher | null): string | null {
  if (!teacher) return null;
  const rawGender = String(
    (teacher as { gender?: string; personalInfo?: { gender?: string } }).personalInfo?.gender
    || (teacher as { gender?: string }).gender
    || ''
  ).trim().toLowerCase();
  if (rawGender === 'female') return null;
  const fromProfile = resolvePublicMediaUrl(teacher.media?.profilePhoto, 'image');
  if (fromProfile) return fromProfile;
  return resolvePublicMediaUrl(teacher.user?.avatar, 'image');
}

export interface TeacherVideoItem {
  id: string;
  labelAr: string;
  labelEn: string;
  url: string;
}

export function resolveTeacherVideos(teacher?: PublicTeacher | null): TeacherVideoItem[] {
  if (!teacher) return [];
  const items: TeacherVideoItem[] = [];
  const seen = new Set<string>();

  const pushVideo = (id: string, labelAr: string, labelEn: string, raw?: string) => {
    const url = resolvePublicMediaUrl(raw, 'video');
    if (!url || seen.has(url)) return;
    seen.add(url);
    items.push({ id, labelAr, labelEn, url });
  };

  if (Array.isArray(teacher.previewClips)) {
    for (const clip of teacher.previewClips) {
      if (!clip || clip.mediaKind === 'audio') continue;
      const customTitle = String(clip.title || '').trim();
      pushVideo(
        clip.id || `clip-${items.length}`,
        customTitle || 'فيديو المعلم',
        customTitle || 'Teacher Video',
        clip.mediaUrl
      );
    }
  }

  if (teacher.media) {
    pushVideo('recitation', 'تلاوة المعلم', 'Recitation', teacher.media.recitationVideo);
    pushVideo('intro', 'التعريف بالنفس', 'Introduction', teacher.media.introductionVideo);
    pushVideo('teaching', 'أسلوب التدريس', 'Teaching Style', teacher.media.teachingMethodVideo);

    const extras = Array.isArray(teacher.media.additionalVideos) ? teacher.media.additionalVideos : [];
    extras.forEach((raw, idx) => {
      pushVideo(`extra-${idx}`, `فيديو إضافي ${idx + 1}`, `Video ${idx + 1}`, raw);
    });
  }

  return items;
}
