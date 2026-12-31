const MIME_TO_EXT = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
});

function randomSuffix() {
  return Math.random().toString(36).slice(2, 6);
}

export function buildSafeImageFilename(originalName = '', mime = 'image/png', prefix = 'pasted-image') {
  const cleanMime = String(mime || 'image/png').split(';', 1)[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[cleanMime] || '.png';
  const raw = String(originalName || '').trim();
  const base = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

  if (base && !/^image$/i.test(base) && !/^blob$/i.test(base)) {
    return `${base}-${randomSuffix()}${ext}`;
  }
  return `${prefix}-${Date.now()}-${randomSuffix()}${ext}`;
}

async function transcodeImageToPngBlob(blob) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode pasted image'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return await new Promise((resolve) => {
      canvas.toBlob((out) => resolve(out || null), 'image/png');
    });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Normalizes a pasted/dropped image Blob or File into a server-policy-compliant File:
 * - Guarantees a valid filename with matching extension (.png / .jpg / .webp).
 * - Converts unsupported clipboard image types (e.g. image/webp when allowWebp=false,
 *   or image/bmp / image/gif) to real PNG via canvas so server magic-bytes checks pass.
 */
export async function normalizeClipboardImageFile(fileOrBlob, { allowWebp = false, prefix = 'pasted-image' } = {}) {
  if (!fileOrBlob || typeof fileOrBlob !== 'object') return null;
  const rawMime = String(fileOrBlob.type || '').split(';', 1)[0].trim().toLowerCase();
  if (!rawMime.startsWith('image/')) return null;

  const allowedMimes = allowWebp
    ? ['image/png', 'image/jpeg', 'image/webp']
    : ['image/png', 'image/jpeg'];

  let workingBlob = fileOrBlob;
  let targetMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  if (!allowedMimes.includes(targetMime)) {
    const converted = await transcodeImageToPngBlob(fileOrBlob);
    if (!converted) return null;
    workingBlob = converted;
    targetMime = 'image/png';
  }

  const safeName = buildSafeImageFilename(fileOrBlob.name || '', targetMime, prefix);
  if (typeof File === 'function') {
    return new File([workingBlob], safeName, {
      type: targetMime,
      lastModified: Date.now(),
    });
  }
  return Object.assign(workingBlob, { name: safeName, type: targetMime });
}

/**
 * Extracts all image files from a React/DOM ClipboardEvent (Ctrl+V).
 */
export async function extractImagesFromClipboardEvent(event, options = {}) {
  const dt = event?.clipboardData || event?.nativeEvent?.clipboardData;
  if (!dt) return [];

  const rawCandidates = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i];
      if (item && item.kind === 'file' && String(item.type || '').toLowerCase().startsWith('image/')) {
        const f = item.getAsFile?.();
        if (f) rawCandidates.push(f);
      }
    }
  }
  if (rawCandidates.length === 0 && dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const f = dt.files[i];
      if (f && String(f.type || '').toLowerCase().startsWith('image/')) {
        rawCandidates.push(f);
      }
    }
  }

  const out = [];
  for (const candidate of rawCandidates) {
    const normalized = await normalizeClipboardImageFile(candidate, options);
    if (normalized) out.push(normalized);
  }
  return out;
}

/**
 * Reads image(s) directly from navigator.clipboard.read() (1-click Paste button).
 * Returns { files, errorCode } where errorCode is '' | 'unsupported' | 'denied' | 'empty'.
 */
export async function readImagesFromNavigatorClipboard(options = {}) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    return { files: [], errorCode: 'unsupported' };
  }
  try {
    const clipboardItems = await navigator.clipboard.read();
    const out = [];
    for (const clipItem of clipboardItems) {
      const types = Array.isArray(clipItem?.types) ? clipItem.types : [];
      const preferredType = types.find((t) => t === 'image/png')
        || types.find((t) => t === 'image/jpeg')
        || types.find((t) => t.startsWith('image/'));
      if (!preferredType) continue;
      const blob = await clipItem.getType(preferredType);
      const normalized = await normalizeClipboardImageFile(blob, options);
      if (normalized) out.push(normalized);
    }
    if (out.length === 0) {
      return { files: [], errorCode: 'empty' };
    }
    return { files: out, errorCode: '' };
  } catch (err) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return { files: [], errorCode: 'denied' };
    }
    return { files: [], errorCode: 'empty' };
  }
}

/**
 * Extracts image/accepted files from a DragEvent (drag & drop onto upload zone).
 */
export async function extractFilesFromDropEvent(event, { allowPdf = false, allowWebp = false, prefix = 'dropped-image' } = {}) {
  const dt = event?.dataTransfer || event?.nativeEvent?.dataTransfer;
  if (!dt?.files?.length) return [];

  const out = [];
  for (let i = 0; i < dt.files.length; i += 1) {
    const file = dt.files[i];
    if (!file) continue;
    const mime = String(file.type || '').split(';', 1)[0].trim().toLowerCase();
    if (allowPdf && mime === 'application/pdf') {
      out.push(file);
    } else if (mime.startsWith('image/')) {
      const normalized = await normalizeClipboardImageFile(file, { allowWebp, prefix });
      if (normalized) out.push(normalized);
    }
  }
  return out;
}

export function formatShortBytes(bytes = 0) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
