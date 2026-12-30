import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  MessageCircle,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { drawQrToCanvas } from '../../lib/qrMatrix';

function readBrandColors() {
  const styles = typeof window !== 'undefined'
    ? window.getComputedStyle(document.documentElement)
    : null;
  const pick = (name, fallback) => String(styles?.getPropertyValue(name) || '').trim() || fallback;
  return {
    obsidian: pick('--wn-mark-obsidian', 'rgb(4, 30, 22)'),
    emeraldDeep: pick('--wn-emerald-deep', 'rgb(7, 56, 42)'),
    emerald: pick('--wn-emerald', 'rgb(11, 79, 59)'),
    gold: pick('--wn-mark-gold', 'rgb(200, 160, 75)'),
    goldLight: pick('--wn-mark-gold-light', 'rgb(231, 202, 126)'),
    ivory: pick('--wn-mark-ivory', 'rgb(250, 247, 240)'),
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWahyEmblemOnCanvas(ctx, cx, cy, scale, colors) {
  ctx.save();
  ctx.translate(cx - 120 * scale, cy - 120 * scale);
  ctx.scale(scale, scale);

  const noon = new Path2D('M30 58 L50 44 V130 H110 V58 L130 44 V138 L118 150 H42 L30 138 Z');
  const star = new Path2D('M80 65 Q83.8 78.2 97 82 Q83.8 85.8 80 99 Q76.2 85.8 63 82 Q76.2 78.2 80 65 Z');
  const waw = new Path2D('M162 50 H198 L210 62 V178 L198 190 H42 L26 170 H190 V110 H162 L150 98 V62 Z M174 70 H186 L190 74 V86 L186 90 H174 L170 86 V74 Z');

  ctx.fillStyle = colors.ivory;
  ctx.fill(noon);
  ctx.fillStyle = colors.goldLight;
  ctx.fill(star);
  ctx.fill(waw, 'evenodd');
  ctx.restore();
}

export default function TeacherShareModal({
  open,
  onClose,
  teacherName,
  subtitle = '',
  slug = '',
  teacherId = '',
  isFemale = false,
  statsLine = '',
  clipTitle = '',
  locale = 'ar',
  isRTL = true,
  onOpenPrintableCv = null,
}) {
  const canvasRef = useRef(null);
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
  const handle = slug || teacherId;
  const sharePath = slug ? `/${locale}/t/${encodeURIComponent(slug)}` : `/${locale}/teachers/${encodeURIComponent(teacherId)}`;
  const shareUrl = useMemo(() => {
    const base = `${origin}${sharePath}`;
    return slug ? `${base}?ref=${encodeURIComponent(slug)}` : base;
  }, [origin, sharePath, slug]);

  const displayShortUrl = useMemo(() => {
    const cleanHost = origin.replace(/^https?:\/\//, '');
    return slug ? `${cleanHost}/${locale}/t/${slug}` : `${cleanHost}${sharePath}`;
  }, [origin, locale, slug, sharePath]);

  const shareText = useMemo(() => {
    if (isRTL) {
      if (clipTitle) {
        return `استمع إلى «${clipTitle}» من معرض ${teacherName} على أكاديمية وَحْيٌ وَنَمَاء، واحجز حصّة تقييم مجانية:\n${shareUrl}`;
      }
      return `تعرّف على ملف ${teacherName} في أكاديمية وَحْيٌ وَنَمَاء، استمع إلى التلاوات والشروحات واحجز حصّة تقييم مجانية:\n${shareUrl}`;
    }
    if (clipTitle) {
      return `Listen to "${clipTitle}" by ${teacherName} on Wahy Wa Namaa Academy and book a free trial:\n${shareUrl}`;
    }
    return `Explore ${teacherName}'s portfolio, recitations & live schedule on Wahy Wa Namaa Academy:\n${shareUrl}`;
  }, [isRTL, clipTitle, teacherName, shareUrl]);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 1080;
    const H = 640;
    canvas.width = W;
    canvas.height = H;
    const colors = readBrandColors();

    // Rich Obsidian-Emerald background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, colors.obsidian);
    bg.addColorStop(0.55, colors.emeraldDeep);
    bg.addColorStop(1, colors.emerald);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle golden outer & inner frames
    ctx.strokeStyle = colors.gold;
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 28);
    ctx.stroke();

    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, 40, 40, W - 80, H - 80, 22);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // QR Code panel (left side in RTL, right side in LTR)
    const qrBoxSize = 264;
    const qrX = isRTL ? 84 : W - 84 - qrBoxSize;
    const qrY = Math.round((H - qrBoxSize) / 2) - 18;

    drawRoundedRect(ctx, qrX - 14, qrY - 14, qrBoxSize + 28, qrBoxSize + 72, 22);
    ctx.fillStyle = colors.ivory;
    ctx.fill();

    drawQrToCanvas(ctx, shareUrl, qrX, qrY, qrBoxSize, {
      fg: colors.obsidian,
      bg: colors.ivory,
      quietZone: 3,
    });

    ctx.fillStyle = colors.obsidian;
    ctx.font = '700 21px "Readex Pro", "Tajawal", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isRTL ? 'امسح الكود لحجز حصّة مجانية' : 'Scan to view & book free trial', qrX + qrBoxSize / 2, qrY + qrBoxSize + 36);

    // Brand emblem + Text block
    const textX = isRTL ? W - 88 : 88;
    ctx.textAlign = isRTL ? 'right' : 'left';

    drawWahyEmblemOnCanvas(ctx, isRTL ? W - 122 : 122, 122, 0.34, colors);

    ctx.fillStyle = colors.goldLight;
    ctx.font = '700 24px "Amiri", Georgia, serif';
    ctx.fillText(
      isRTL ? 'أكاديمية وَحْيٌ وَنَمَاء' : 'WAHY WA NAMAA ACADEMY',
      isRTL ? W - 182 : 182,
      118,
    );

    ctx.globalAlpha = 0.85;
    ctx.fillStyle = colors.ivory;
    ctx.font = '600 17px "Readex Pro", sans-serif';
    ctx.fillText(
      isRTL ? 'وَحْيٌ يُتلى… وأثرٌ ينمو' : 'Rooted in Revelation. Alive in Growth.',
      isRTL ? W - 182 : 182,
      148,
    );
    ctx.globalAlpha = 1;

    // Verified scholar badge
    ctx.fillStyle = colors.goldLight;
    ctx.font = '700 20px "Readex Pro", sans-serif';
    ctx.fillText(
      isFemale
        ? (isRTL ? '✦ معلّمة قرآن معتمدة · قسم السيدات بخصوصية تامة' : '✦ Certified Female Tutor · Private Ladies Section')
        : (isRTL ? '✦ معلّم قرآن معتمد ومُجاز' : '✦ Certified Quran & Tajweed Tutor'),
      textX,
      244,
    );

    // Teacher Name
    ctx.fillStyle = colors.ivory;
    ctx.font = '700 50px "Amiri", "Tajawal", serif';
    const trimmedName = String(teacherName || '').slice(0, 34);
    ctx.fillText(trimmedName, textX, 318);

    // Specialty / Subtitle
    if (subtitle) {
      ctx.fillStyle = colors.goldLight;
      ctx.font = '600 24px "Readex Pro", sans-serif';
      ctx.fillText(String(subtitle).slice(0, 56), textX, 372);
    }

    // Stats line
    if (statsLine) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = colors.ivory;
      ctx.font = '600 22px "Readex Pro", sans-serif';
      ctx.fillText(String(statsLine).slice(0, 58), textX, 424);
      ctx.globalAlpha = 1;
    }

    // Divider line
    ctx.strokeStyle = colors.gold;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (isRTL) {
      ctx.moveTo(W - 88, 468);
      ctx.lineTo(410, 468);
    } else {
      ctx.moveTo(88, 468);
      ctx.lineTo(W - 410, 468);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Short share link at bottom (always render URL strictly LTR even on RTL Arabic cards!)
    ctx.save();
    ctx.direction = 'ltr';
    ctx.textAlign = isRTL ? 'right' : 'left';
    ctx.fillStyle = colors.goldLight;
    ctx.font = '700 22px monospace';
    ctx.fillText(displayShortUrl.slice(0, 48), textX, 518);
    ctx.restore();

    ctx.fillStyle = colors.ivory;
    ctx.globalAlpha = 0.85;
    ctx.font = '600 18px "Readex Pro", sans-serif';
    ctx.fillText(
      isRTL ? 'استمع للتلاوات والشروحات واحجز حصّة تقييم مجانية' : 'Listen to recitations & book your free trial session',
      textX,
      556,
    );
    ctx.globalAlpha = 1;
  }, [open, teacherName, subtitle, statsLine, shareUrl, displayShortUrl, isFemale, isRTL]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleNativeShare = async () => {
    if (!navigator.share) {
      handleCopy();
      return;
    }
    try {
      await navigator.share({
        title: `${teacherName} — ${isRTL ? 'أكاديمية وحي ونماء' : 'Wahy Wa Namaa Academy'}`,
        text: shareText,
        url: shareUrl,
      });
    } catch { /* user cancelled */ }
  };

  const handleDownloadCard = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `wahy-namaa-${handle || 'scholar'}-card.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const waHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const fbHref = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`;
  const tgHref = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;

  return (
    <div
      className="wn-tp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wn-share-modal-title"
      dir={isRTL ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wn-tp-share-modal">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
              <QrCode size={13} aria-hidden="true" />
              <span>{isRTL ? 'بطاقة ورابط المشاركة الاحترافي' : 'Shareable Scholar Portfolio Kit'}</span>
            </span>
            <h2 id="wn-share-modal-title" className="mt-2 text-lg font-black text-[var(--wn-heading)]">
              {clipTitle
                ? (isRTL ? `مشاركة: ${clipTitle}` : `Share: ${clipTitle}`)
                : (isRTL ? `مشاركة ملف ${teacherName}` : `Share ${teacherName}'s portfolio`)}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isRTL ? 'إغلاق' : 'Close'}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Short shareable URL box */}
        <div className="wn-tp-share-urlbox">
          <code className="min-w-0 flex-1 truncate text-xs font-bold text-[var(--wn-heading)]" dir="ltr">
            {shareUrl}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="wn-btn wn-btn--primary min-h-[40px] shrink-0 px-3.5 text-xs"
          >
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copied ? (isRTL ? 'تم النسخ!' : 'Copied!') : (isRTL ? 'نسخ الرابط' : 'Copy link')}</span>
          </button>
        </div>

        {/* Social share channels */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="wn-tp-share-channel"
          >
            <MessageCircle size={16} aria-hidden="true" />
            <span>{isRTL ? 'واتساب' : 'WhatsApp'}</span>
          </a>
          <a
            href={fbHref}
            target="_blank"
            rel="noopener noreferrer"
            className="wn-tp-share-channel"
          >
            <ExternalLink size={16} aria-hidden="true" />
            <span>{isRTL ? 'فيسبوك' : 'Facebook'}</span>
          </a>
          <a
            href={tgHref}
            target="_blank"
            rel="noopener noreferrer"
            className="wn-tp-share-channel"
          >
            <Send size={16} aria-hidden="true" />
            <span>{isRTL ? 'تليجرام' : 'Telegram'}</span>
          </a>
          <button
            type="button"
            onClick={handleNativeShare}
            className="wn-tp-share-channel"
          >
            <Share2 size={16} aria-hidden="true" />
            <span>{isRTL ? 'مشاركة سريعة' : 'Quick Share'}</span>
          </button>
        </div>

        {/* Digital Scholar Card Canvas with QR */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-text-secondary)]">
              <ShieldCheck size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'بطاقة تعريف رقمية جاهزة للنشر (PNG + QR Code)' : 'Ready-to-post Scholar Card (PNG + QR Code)'}</span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {typeof onOpenPrintableCv === 'function' ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPrintableCv();
                  }}
                  className="wn-btn wn-btn--primary min-h-[38px] px-3 text-xs"
                >
                  <FileText size={14} aria-hidden="true" />
                  <span>{isRTL ? 'السيرة الذاتية PDF' : 'Printable PDF CV'}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleDownloadCard}
                className="wn-btn wn-btn--secondary min-h-[38px] px-3 text-xs"
              >
                <Download size={14} aria-hidden="true" />
                <span>{isRTL ? 'تحميل البطاقة PNG' : 'Download PNG Card'}</span>
              </button>
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-emerald-deep)]">
            <canvas ref={canvasRef} className="block h-auto w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
