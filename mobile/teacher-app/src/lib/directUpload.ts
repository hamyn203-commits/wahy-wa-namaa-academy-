import * as FileSystem from 'expo-file-system';
import { api } from './api';
import { API_BASE_URL, APP_AUDIENCE, APP_VERSION, CLIENT_PLATFORM, SITE_URL } from './config';

function sanitizeSegment(value = 'file'): string {
  return (
    String(value)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 90) || 'file'
  );
}

function normalizeImageMime(
  uri: string,
  provided?: string | null,
  allowWebp = true
): { mime: string; ext: string } {
  const lower = String(provided || '').toLowerCase();
  const lowerUri = uri.toLowerCase();
  if (lower === 'image/png' || lowerUri.endsWith('.png')) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (allowWebp && (lower === 'image/webp' || lowerUri.endsWith('.webp'))) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return { mime: 'image/jpeg', ext: '.jpg' };
}

function normalizeVideoMime(uri: string, provided?: string | null): { mime: string; ext: string } {
  const lower = String(provided || '').toLowerCase();
  const lowerUri = uri.toLowerCase();
  if (lower.includes('quicktime') || lowerUri.endsWith('.mov')) {
    return { mime: 'video/quicktime', ext: '.mov' };
  }
  if (lower.includes('webm') || lowerUri.endsWith('.webm')) {
    return { mime: 'video/webm', ext: '.webm' };
  }
  return { mime: 'video/mp4', ext: '.mp4' };
}

function normalizeAudioMime(uri: string, provided?: string | null): { mime: string; ext: string } {
  const lower = String(provided || '').toLowerCase();
  const lowerUri = uri.toLowerCase();
  if (lower.includes('mpeg') || lowerUri.endsWith('.mp3')) {
    return { mime: 'audio/mpeg', ext: '.mp3' };
  }
  if (lower.includes('wav') || lowerUri.endsWith('.wav')) {
    return { mime: 'audio/wav', ext: '.wav' };
  }
  if (lower.includes('ogg') || lowerUri.endsWith('.ogg')) {
    return { mime: 'audio/ogg', ext: '.ogg' };
  }
  if (lower.includes('webm') || lowerUri.endsWith('.webm')) {
    return { mime: 'audio/webm', ext: '.webm' };
  }
  return { mime: 'audio/mp4', ext: '.m4a' };
}

export interface DirectUploadResult {
  url: string;
  pathname: string;
  name: string;
  size: number;
  contentType: string;
}

export class UploadValidationError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'UploadValidationError';
    this.code = code;
  }
}

type UploadPurpose =
  | 'teacher-feedback-audio'
  | 'teacher-public'
  | 'teacher-private'
  | 'teacher-update-video'
  | 'session-chat-audio'
  | 'chat-audio'
  | 'chat-media';

async function requestClientUploadToken(
  pathname: string,
  purpose: UploadPurpose,
  finalName: string,
  mime: string,
  resolvedSize: number,
  retried = false
): Promise<{ clientToken: string; status: number }> {
  const accessToken = await api.hydrateToken();
  if (!accessToken) {
    throw new UploadValidationError('يرجى تسجيل الدخول مجدداً قبل رفع الملف.', 'UNAUTHORIZED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const tokenResp = await fetch(`${API_BASE_URL}/api/uploads/blob`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: SITE_URL,
        Authorization: `Bearer ${accessToken}`,
        'X-Client-Platform': CLIENT_PLATFORM,
        'X-App-Audience': APP_AUDIENCE,
        'X-App-Version': APP_VERSION,
      },
      body: JSON.stringify({
        type: 'blob.generate-client-token',
        payload: {
          pathname,
          multipart: false,
          clientPayload: JSON.stringify({
            purpose,
            filename: finalName,
            contentType: mime,
            size: resolvedSize,
            accessToken,
          }),
        },
      }),
      signal: controller.signal,
    });

    if (tokenResp.status === 401 && !retried) {
      const fresh = await api.refreshAccessToken();
      if (fresh) {
        return requestClientUploadToken(pathname, purpose, finalName, mime, resolvedSize, true);
      }
      throw new UploadValidationError('انتهت جلستك — يرجى تسجيل الدخول مجدداً.', 'UNAUTHORIZED');
    }

    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      clientToken?: string;
      error?: string;
      code?: string;
    };

    if (!tokenResp.ok || !tokenData.clientToken) {
      const err = new Error(tokenData.error || 'تعذر الحصول على تصريح رفع الملف.') as Error & {
        status?: number;
        code?: string;
      };
      err.status = tokenResp.status;
      err.code = tokenData.code;
      throw err;
    }

    return { clientToken: tokenData.clientToken, status: tokenResp.status };
  } catch (error) {
    if (error instanceof UploadValidationError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('انتهت مهلة طلب تصريح رفع الملف — حاول مجدداً.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function uploadBlobDirect(params: {
  purpose: UploadPurpose;
  uri: string;
  ownerId: string;
  filename: string;
  mime: string;
  ext: string;
  fileSize?: number | null;
  maxBytes: number;
  sizeErrorAr: string;
}): Promise<DirectUploadResult> {
  if (!params.ownerId) {
    throw new UploadValidationError('يرجى تسجيل الدخول مجدداً قبل رفع الملف.', 'UNAUTHORIZED');
  }

  const info = await FileSystem.getInfoAsync(params.uri).catch(() => null);
  const diskSize = info && info.exists && 'size' in info ? Number(info.size || 0) : 0;
  const resolvedSize = diskSize > 0 ? diskSize : Number(params.fileSize || 0);
  if (!Number.isFinite(resolvedSize) || resolvedSize <= 0) {
    throw new UploadValidationError('تعذر قراءة الملف المختار أو أن الملف فارغ.', 'EMPTY_FILE');
  }
  if (resolvedSize > params.maxBytes) {
    throw new UploadValidationError(params.sizeErrorAr, 'FILE_TOO_LARGE');
  }

  const baseName = sanitizeSegment(params.filename || `file-${Date.now()}${params.ext}`);
  const finalName = baseName.endsWith(params.ext)
    ? baseName
    : `${baseName.replace(/\.[^.]+$/, '')}${params.ext}`;
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const pathname = `uploads/${params.purpose}/${sanitizeSegment(params.ownerId)}/${nonce}-${finalName}`;

  const { clientToken } = await requestClientUploadToken(
    pathname,
    params.purpose,
    finalName,
    params.mime,
    resolvedSize
  );

  // All academy uploads MUST use private Vercel Blob access (backend/routes/uploads.js rejects public blobs).
  const putUrl = `https://vercel.com/api/blob/?pathname=${encodeURIComponent(pathname)}`;
  const uploadResult = await FileSystem.uploadAsync(putUrl, params.uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'x-api-version': '12',
      'x-content-type': params.mime,
      'x-vercel-blob-access': 'private',
      'Content-Type': params.mime,
    },
  });

  if (uploadResult.status < 200 || uploadResult.status >= 300) {
    throw new Error('تعذر رفع الملف — حاول مرة أخرى أو بحجم أصغر.');
  }

  let blobJson: { url?: string; pathname?: string } = {};
  try {
    blobJson = JSON.parse(uploadResult.body || '{}') as { url?: string; pathname?: string };
  } catch {
    throw new Error('استجابة غير صالحة من خدمة التخزين.');
  }
  if (!blobJson.url) {
    throw new Error('لم يتم تأكيد حفظ الملف.');
  }

  return {
    url: blobJson.url,
    pathname: blobJson.pathname || pathname,
    name: finalName,
    size: resolvedSize,
    contentType: params.mime,
  };
}

/**
 * Uploads teacher voice feedback for homework review.
 * Tries direct Vercel Blob upload first; falls back to multipart ONLY when direct blob storage is unavailable (local dev).
 */
export async function uploadTeacherFeedbackAudio(params: {
  taskId: string;
  uri: string;
  ownerId: string;
  durationSeconds: number;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<{ mode: 'direct'; feedbackAudio: DirectUploadResult & { durationSeconds: number } } | { mode: 'multipart' }> {
  const { mime, ext } = normalizeAudioMime(params.uri, params.mimeType);
  try {
    const uploaded = await uploadBlobDirect({
      purpose: 'teacher-feedback-audio',
      uri: params.uri,
      ownerId: params.ownerId,
      filename: `feedback-${Date.now()}${ext}`,
      mime,
      ext,
      fileSize: params.fileSize,
      maxBytes: 10 * 1024 * 1024,
      sizeErrorAr: 'حجم التسجيل الصوتي يجب ألا يتجاوز 10 ميجابايت.',
    });
    return {
      mode: 'direct',
      feedbackAudio: {
        ...uploaded,
        durationSeconds: Math.max(1, Math.round(params.durationSeconds || 1)),
      },
    };
  } catch (err) {
    if (err instanceof UploadValidationError) {
      throw err;
    }
    const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
    const code = String((err as { code?: unknown })?.code || '');
    const canFallbackToMultipart =
      status === 404
      || status === 501
      || status === 503
      || code === 'BLOB_STORAGE_NOT_CONFIGURED'
      || code === 'DIRECT_UPLOAD_UNAVAILABLE';
    if (!canFallbackToMultipart) {
      throw err;
    }

    const formData = new FormData();
    formData.append('audio', {
      uri: params.uri,
      name: `feedback-${Date.now()}${ext}`,
      type: mime,
    } as unknown as Blob);
    formData.append('durationSeconds', String(Math.max(1, Math.round(params.durationSeconds || 1))));
    await api.uploadMultipart(`/api/homework/tasks/${params.taskId}/feedback-audio`, formData, { auth: true });
    return { mode: 'multipart' };
  }
}

export async function uploadSessionChatAudioDirect(params: {
  uri: string;
  ownerId: string;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeAudioMime(params.uri, params.mimeType);
  return uploadBlobDirect({
    purpose: 'session-chat-audio',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: `chat-voice-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 10 * 1024 * 1024,
    sizeErrorAr: 'حجم الرسالة الصوتية يجب ألا يتجاوز 10 ميجابايت.',
  });
}

/**
 * Uploads teacher profile photo for /api/teachers/dashboard/profile-change.
 * Uses private Vercel Blob (required by backend) and JPEG/PNG only (no WebP per uploadPolicy).
 */
export async function uploadTeacherProfilePhotoDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeImageMime(params.uri, params.mimeType, false);
  return uploadBlobDirect({
    purpose: 'teacher-public',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `profile-photo-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 5 * 1024 * 1024,
    sizeErrorAr: 'حجم الصورة يجب ألا يتجاوز 5 ميجابايت.',
  });
}

/**
 * Uploads teacher profile video (introductionVideo / recitationVideo / teachingMethodVideo).
 */
export async function uploadTeacherPublicVideoDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeVideoMime(params.uri, params.mimeType);
  return uploadBlobDirect({
    purpose: 'teacher-public',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `teacher-video-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 100 * 1024 * 1024,
    sizeErrorAr: 'حجم الفيديو يجب ألا يتجاوز 100 ميجابايت.',
  });
}

/**
 * Uploads teacher portfolio image (photo album / certificate / educational visual) under 'teacher-public'.
 */
export async function uploadTeacherPortfolioImageDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeImageMime(params.uri, params.mimeType, true);
  return uploadBlobDirect({
    purpose: 'teacher-public',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `portfolio-img-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 8 * 1024 * 1024,
    sizeErrorAr: 'حجم الصورة يجب ألا يتجاوز 8 ميجابايت.',
  });
}

/**
 * Uploads teacher portfolio audio recitation (live mic recording or audio file) under 'teacher-public'.
 */
export async function uploadTeacherPublicAudioDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeAudioMime(params.uri, params.mimeType);
  return uploadBlobDirect({
    purpose: 'teacher-public',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `teacher-recitation-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 25 * 1024 * 1024,
    sizeErrorAr: 'حجم التسجيل الصوتي يجب ألا يتجاوز 25 ميجابايت.',
  });
}

/**
 * Uploads private video attachment for Teacher Updates (/api/teacher-updates/teacher).
 */
export async function uploadTeacherUpdateVideoDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeVideoMime(params.uri, params.mimeType);
  return uploadBlobDirect({
    purpose: 'teacher-update-video',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `update-video-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 100 * 1024 * 1024,
    sizeErrorAr: 'حجم الفيديو يجب ألا يتجاوز 100 ميجابايت.',
  });
}

export async function uploadChatAudioDirect(params: {
  uri: string;
  ownerId: string;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const { mime, ext } = normalizeAudioMime(params.uri, params.mimeType);
  return uploadBlobDirect({
    purpose: 'chat-audio',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: `chat-voice-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 15 * 1024 * 1024,
    sizeErrorAr: 'حجم الرسالة الصوتية يجب ألا يتجاوز 15 ميجابايت.',
  });
}

export async function uploadChatMediaDirect(params: {
  uri: string;
  ownerId: string;
  filename?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult & { kind: 'image' | 'video' | 'pdf' }> {
  const lowerMime = String(params.mimeType || '').toLowerCase();
  const lowerUri = params.uri.toLowerCase();
  if (lowerMime === 'application/pdf' || lowerUri.endsWith('.pdf')) {
    const uploaded = await uploadBlobDirect({
      purpose: 'chat-media',
      uri: params.uri,
      ownerId: params.ownerId,
      filename: params.filename || `tajweed-${Date.now()}.pdf`,
      mime: 'application/pdf',
      ext: '.pdf',
      fileSize: params.fileSize,
      maxBytes: 25 * 1024 * 1024,
      sizeErrorAr: 'حجم ملف PDF يجب ألا يتجاوز 25 ميجابايت.',
    });
    return { ...uploaded, kind: 'pdf' };
  }
  if (lowerMime.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(lowerUri)) {
    const { mime, ext } = normalizeVideoMime(params.uri, params.mimeType);
    const uploaded = await uploadBlobDirect({
      purpose: 'chat-media',
      uri: params.uri,
      ownerId: params.ownerId,
      filename: params.filename || `video-${Date.now()}${ext}`,
      mime,
      ext,
      fileSize: params.fileSize,
      maxBytes: 25 * 1024 * 1024,
      sizeErrorAr: 'حجم الفيديو يجب ألا يتجاوز 25 ميجابايت.',
    });
    return { ...uploaded, kind: 'video' };
  }
  const { mime, ext } = normalizeImageMime(params.uri, params.mimeType, true);
  const uploaded = await uploadBlobDirect({
    purpose: 'chat-media',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.filename || `photo-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 25 * 1024 * 1024,
    sizeErrorAr: 'حجم الصورة يجب ألا يتجاوز 25 ميجابايت.',
  });
  return { ...uploaded, kind: 'image' };
}

/**
 * Uploads private onboarding documents (ID card, graduation cert, Ijazah scans) for teacher-private.
 */
export async function uploadTeacherPrivateDocDirect(params: {
  uri: string;
  ownerId: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): Promise<DirectUploadResult> {
  const lowerMime = String(params.mimeType || '').toLowerCase();
  const lowerUri = params.uri.toLowerCase();
  if (lowerMime === 'application/pdf' || lowerUri.endsWith('.pdf')) {
    return uploadBlobDirect({
      purpose: 'teacher-private',
      uri: params.uri,
      ownerId: params.ownerId,
      filename: params.fileName || `document-${Date.now()}.pdf`,
      mime: 'application/pdf',
      ext: '.pdf',
      fileSize: params.fileSize,
      maxBytes: 25 * 1024 * 1024,
      sizeErrorAr: 'حجم ملف PDF يجب ألا يتجاوز 25 ميجابايت.',
    });
  }
  const { mime, ext } = normalizeImageMime(params.uri, params.mimeType, false);
  return uploadBlobDirect({
    purpose: 'teacher-private',
    uri: params.uri,
    ownerId: params.ownerId,
    filename: params.fileName || `document-${Date.now()}${ext}`,
    mime,
    ext,
    fileSize: params.fileSize,
    maxBytes: 25 * 1024 * 1024,
    sizeErrorAr: 'حجم المستند يجب ألا يتجاوز 25 ميجابايت.',
  });
}
