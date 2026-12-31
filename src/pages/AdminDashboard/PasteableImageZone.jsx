import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, FileText, Image as ImageIcon, Loader2, Trash2, Upload } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import {
  extractFilesFromDropEvent,
  extractImagesFromClipboardEvent,
  formatShortBytes,
  normalizeClipboardImageFile,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';

export default function PasteableImageZone({
  label,
  hint = '',
  files = [],
  multiple = false,
  maxFiles = 6,
  accept = 'image/jpeg,image/png,application/pdf',
  allowPdf = true,
  allowWebp = false,
  prefix = 'teacher-img',
  accentTone = 'emerald',
  disabled = false,
  compact = false,
  onChange,
  onFocusSlot,
}) {
  const { isRTL } = useI18n();
  const toast = useToast();
  const inputId = useId();
  const fileInputRef = useRef(null);

  const [isFocused, setIsFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pasting, setPasting] = useState(false);

  const normalizedFiles = useMemo(() => {
    if (!files) return [];
    return (Array.isArray(files) ? files : [files]).filter(Boolean);
  }, [files]);

  // Create & revoke object URLs cleanly whenever normalizedFiles changes
  const previews = useMemo(
    () => normalizedFiles.map((file, idx) => {
      const isImage = String(file?.type || '').toLowerCase().startsWith('image/');
      return {
        key: `${file.name || 'file'}-${file.size || 0}-${file.lastModified || idx}-${idx}`,
        file,
        isImage,
        url: isImage && typeof URL !== 'undefined' ? URL.createObjectURL(file) : '',
      };
    }),
    [normalizedFiles]
  );

  useEffect(() => () => {
    for (const item of previews) {
      if (item.url) URL.revokeObjectURL(item.url);
    }
  }, [previews]);

  const commitIncoming = (incomingFiles, sourceLabel = 'paste') => {
    if (!incomingFiles || incomingFiles.length === 0) return;
    if (multiple) {
      const next = [...normalizedFiles, ...incomingFiles].slice(0, maxFiles);
      onChange?.(next);
      if (sourceLabel === 'paste') {
        toast.success(
          isRTL
            ? `تم لصق ${incomingFiles.length > 1 ? `${incomingFiles.length} صور` : 'الصورة'} بنجاح`
            : `Pasted ${incomingFiles.length} image(s)`
        );
      }
    } else {
      onChange?.(incomingFiles[0]);
      if (sourceLabel === 'paste') {
        toast.success(isRTL ? 'تم لصق الصورة بنجاح' : 'Image pasted successfully');
      }
    }
  };

  const handleZonePaste = async (e) => {
    if (disabled) return;
    const pasted = await extractImagesFromClipboardEvent(e, { allowWebp, prefix });
    if (pasted.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      commitIncoming(pasted, 'paste');
    }
  };

  const handleClipboardButton = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled || pasting) return;
    setPasting(true);
    try {
      const { files: pasted, errorCode } = await readImagesFromNavigatorClipboard({ allowWebp, prefix });
      if (pasted.length > 0) {
        commitIncoming(pasted, 'paste');
        return;
      }
      if (errorCode === 'unsupported' || errorCode === 'denied') {
        toast.info(
          isRTL
            ? 'اضغط داخل هذا المربع ثم اضغط Ctrl+V للصق الصورة مباشرة'
            : 'Click inside this box and press Ctrl+V to paste directly'
        );
      } else {
        toast.info(
          isRTL
            ? 'لا توجد صورة في الحافظة حالياً — انسخ الصورة أولاً (Ctrl+C) ثم اضغط لصق'
            : 'No image in clipboard — copy an image first then paste'
        );
      }
    } finally {
      setPasting(false);
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;
    const dropped = await extractFilesFromDropEvent(e, { allowPdf, allowWebp, prefix });
    if (dropped.length > 0) {
      commitIncoming(dropped, 'paste');
    } else {
      toast.error(isRTL ? 'يرجى إفلات صورة (PNG/JPG) أو ملف PDF صالح' : 'Please drop a valid image or PDF');
    }
  };

  const handleFileInputChange = async (e) => {
    const raw = Array.from(e.target.files || []);
    e.target.value = '';
    if (raw.length === 0) return;

    const prepared = [];
    for (const f of raw) {
      const mime = String(f.type || '').toLowerCase();
      if (mime.startsWith('image/')) {
        const normalized = await normalizeClipboardImageFile(f, { allowWebp, prefix });
        if (normalized) prepared.push(normalized);
      } else if (allowPdf && mime === 'application/pdf') {
        prepared.push(f);
      }
    }
    if (prepared.length > 0) {
      commitIncoming(prepared, 'file');
    }
  };

  const handleRemove = (index) => {
    if (multiple) {
      const next = normalizedFiles.filter((_, i) => i !== index);
      onChange?.(next);
    } else {
      onChange?.(null);
    }
  };

  const borderClasses = isDragging || isFocused
    ? 'border-[var(--wn-emerald)] ring-2 ring-[var(--wn-emerald)]/25 bg-[var(--wn-emerald-soft)]/30'
    : accentTone === 'gold'
      ? 'border-[var(--wn-gold)]/55 bg-[var(--wn-surface)] hover:border-[var(--wn-gold)]'
      : 'border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] hover:border-[var(--wn-emerald)]/60';

  return (
    <div
      tabIndex={disabled ? -1 : 0}
      role="region"
      aria-label={label}
      onFocus={() => {
        setIsFocused(true);
        onFocusSlot?.();
      }}
      onBlur={() => setIsFocused(false)}
      onPaste={(e) => void handleZonePaste(e)}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => void handleDrop(e)}
      className={`rounded-xl border border-dashed transition outline-none ${compact ? 'p-2.5 space-y-2' : 'p-3.5 space-y-2.5'} ${borderClasses}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
            <ImageIcon
              size={14}
              className={accentTone === 'gold' ? 'text-[var(--wn-gold)] shrink-0' : 'text-[var(--wn-emerald)] shrink-0'}
              aria-hidden="true"
            />
            <span>{label}</span>
            {multiple && normalizedFiles.length > 0 ? (
              <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--wn-badge-emerald-text)]">
                {normalizedFiles.length}/{maxFiles}
              </span>
            ) : null}
          </div>
          {hint ? (
            <p className="text-[11px] text-[var(--wn-text-secondary)] mt-0.5">{hint}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || pasting || (multiple && normalizedFiles.length >= maxFiles)}
            onClick={(e) => void handleClipboardButton(e)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-[11px] font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 transition"
          >
            {pasting ? (
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            ) : (
              <ClipboardPaste size={13} aria-hidden="true" />
            )}
            <span>{isRTL ? 'لصق صورة (Ctrl+V)' : 'Paste Image (Ctrl+V)'}</span>
          </button>

          <button
            type="button"
            disabled={disabled || (multiple && normalizedFiles.length >= maxFiles)}
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] hover:bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 transition"
          >
            <Upload size={12} aria-hidden="true" />
            <span>{isRTL ? 'أو اختر ملفاً' : 'Browse'}</span>
          </button>
        </div>
      </div>

      <input
        id={inputId}
        ref={fileInputRef}
        type="file"
        multiple={multiple}
        accept={accept}
        disabled={disabled}
        onChange={(e) => void handleFileInputChange(e)}
        className="sr-only"
      />

      {previews.length === 0 ? (
        <div className="rounded-lg border border-[var(--wn-border)]/70 bg-[var(--wn-surface)]/75 px-3 py-2 text-[11px] text-[var(--wn-text-secondary)] flex flex-wrap items-center justify-between gap-2">
          <span>
            {isFocused
              ? (isRTL ? '✨ جاهز للصق الآن — اضغط Ctrl+V للصق الصورة فوراً من الحافظة' : 'Ready — press Ctrl+V now to paste image')
              : (isRTL ? 'انسخ أي صورة من واتساب أو لقطة شاشة ثم اضغط «لصق صورة» أو انقر هنا واضغط Ctrl+V' : 'Copy any image, click here and press Ctrl+V — or drag & drop')}
          </span>
        </div>
      ) : (
        <div className={`grid gap-2 ${multiple ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1'}`}>
          {previews.map((item, idx) => (
            <div
              key={item.key}
              className="relative rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2 flex items-center gap-2.5 overflow-hidden"
            >
              {item.isImage && item.url ? (
                <img
                  src={item.url}
                  alt={item.file.name || ''}
                  className="w-14 h-14 rounded-lg object-cover border border-[var(--wn-border)] shrink-0 bg-[var(--wn-surface-soft)]"
                />
              ) : (
                <div className="w-12 h-12 rounded-lg bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] grid place-items-center shrink-0">
                  <FileText size={20} aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0 flex-1 text-[11px]">
                <strong className="block truncate text-[var(--wn-heading)]">{item.file.name}</strong>
                <span className="text-[var(--wn-text-secondary)]">{formatShortBytes(item.file.size)}</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemove(idx);
                }}
                aria-label={isRTL ? 'حذف الملف' : 'Remove file'}
                className="min-w-[30px] min-h-[30px] rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] inline-flex items-center justify-center shrink-0 hover:opacity-90"
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
