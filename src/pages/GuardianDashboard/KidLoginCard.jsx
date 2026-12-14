import { useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, Copy, Link2, Loader2, Printer, Share2, Smartphone, Sparkles,
} from 'lucide-react';
import Modal from '../../components/shared/Modal';
import { localizedPath } from '../../lib/locale';
import { getAvatarEmoji } from '../../utils/childDisplay';

const COPY = {
  ar: {
    cardTitle: 'بطاقة دخول الطفل',
    cardSubtitle: 'اطبعها أو احفظها ليفتح طفلك مساحته بسهولة بدون بريد أو هاتف.',
    loginCodeLabel: 'كود الدخول',
    pinLabel: 'الرمز السري الجديد (يظهر مرة واحدة)',
    copyBtn: 'نسخ',
    copiedBtn: 'تم النسخ',
    copyLinkBtn: 'نسخ رابط الدخول',
    copiedLinkBtn: 'تم نسخ الرابط',
    whatsappBtn: 'مشاركة واتساب',
    printBtn: 'طباعة البطاقة',
    handoffBtn: 'افتح مساحة {name} على هذا الجهاز الآن',
    handoffTitle: 'تسليم الجهاز لمساحة {name}',
    handoffBody: 'ستنتقل جلستك مؤقتاً من حساب ولي الأمر إلى مساحة {name} على هذا الجهاز. يمكنك العودة إلى حسابك لاحقاً من صفحة تسجيل الدخول.',
    handoffConfirm: 'نعم، افتح مساحة الطفل الآن',
    handoffCancel: 'تراجع',
    handoffOpening: 'جاري تجهيز مساحة الطفل…',
    handoffError: 'تعذر تجهيز رابط فتح مساحة الطفل. حاول مرة أخرى.',
    academyName: 'أكاديمية وَحْيٌ وَنَمَاء للقرآن الكريم',
    loginPageHint: 'صفحة الدخول:',
    printStep1: '1. افتح صفحة الدخول ثم اختر «دخول الأبناء».',
    printStep2: '2. اكتب كود الدخول والرمز السري (أو امسح رمز QR).',
  },
  en: {
    cardTitle: 'Child Login Card',
    cardSubtitle: 'Print or save this card so your child can sign in without email or phone.',
    loginCodeLabel: 'Login code',
    pinLabel: 'New PIN (shown once)',
    copyBtn: 'Copy',
    copiedBtn: 'Copied',
    copyLinkBtn: 'Copy login link',
    copiedLinkBtn: 'Link copied',
    whatsappBtn: 'Share WhatsApp',
    printBtn: 'Print card',
    handoffBtn: "Open {name}'s space on this device now",
    handoffTitle: "Hand over device to {name}'s space",
    handoffBody: "Your guardian session will temporarily switch to {name}'s space on this device. You can sign back into your guardian account later from the login page.",
    handoffConfirm: 'Yes, open child space now',
    handoffCancel: 'Cancel',
    handoffOpening: 'Preparing child space…',
    handoffError: 'Could not prepare the child sign-in link. Please try again.',
    academyName: 'Wahy Wa Namaa Quran Academy',
    loginPageHint: 'Sign-in page:',
    printStep1: '1. Open the sign-in page and choose "Children sign-in".',
    printStep2: '2. Enter the login code and PIN (or scan the QR code).',
  },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const SAFE_LOGIN_PATH_RE = /^(\/[a-z]{2})?\/login\?/;

function hasUnsafePathChars(value) {
  if (/[\\\r\n\t]/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function toSafeRelativePath(raw) {
  const str = String(raw || '').trim();
  if (!str || hasUnsafePathChars(str) || str.startsWith('//')) return '';
  if (str.startsWith('/')) {
    return SAFE_LOGIN_PATH_RE.test(str) ? str : '';
  }
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const rel = `${parsed.pathname}${parsed.search}`;
    if (hasUnsafePathChars(rel) || rel.startsWith('//')) return '';
    return SAFE_LOGIN_PATH_RE.test(rel) ? rel : '';
  } catch {
    return '';
  }
}

function readToken(name, fallback) {
  if (typeof window === 'undefined' || !document?.documentElement) return fallback;
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function printCardInIframe({ childName, emoji, loginCode, newPin, qrDataUrl, loginDisplayUrl, copy, cleanLocale, isRTL }) {
  if (typeof document === 'undefined' || !document.body) return;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', width: '0', height: '0', border: '0', opacity: '0' });
  document.body.appendChild(iframe);
  const cleanup = () => { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); };

  try {
    const doc = iframe.contentWindow?.document;
    if (!doc) { cleanup(); return; }
    const hCol = escapeHtml(readToken('--wn-heading', 'darkgreen'));
    const bCol = escapeHtml(readToken('--wn-border-mint', 'mediumseagreen'));
    const sBg = escapeHtml(readToken('--wn-emerald-soft', 'honeydew'));
    const gBg = escapeHtml(readToken('--wn-gold-soft', 'ivory'));
    const tCol = escapeHtml(readToken('--wn-text-primary', 'black'));
    const mCol = escapeHtml(readToken('--wn-text-secondary', 'dimgray'));
    const qrHtml = qrDataUrl && String(qrDataUrl).startsWith('data:image/')
      ? `<div style="text-align:center;margin:12px 0"><img src="${escapeHtml(qrDataUrl)}" width="150" height="150" alt="QR"/></div>`
      : '';
    const pinHtml = newPin
      ? `<div class="b p"><span>${escapeHtml(copy.pinLabel)}</span><strong dir="ltr">${escapeHtml(newPin)}</strong></div>`
      : '';

    doc.open();
    doc.write(`<!doctype html><html lang="${escapeHtml(cleanLocale)}" dir="${isRTL ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"/><title>${escapeHtml(copy.cardTitle)} - ${escapeHtml(childName)}</title><style>body{font-family:system-ui,sans-serif;color:${tCol};margin:24px}.c{max-width:440px;margin:0 auto;border:2px solid ${bCol};border-radius:16px;padding:22px}.h{display:flex;align-items:center;gap:12px;margin-bottom:14px}.a{width:48px;height:48px;border-radius:12px;background:${sBg};display:grid;place-items:center;font-size:26px}h1{margin:0;font-size:20px;color:${hCol}}.sub{margin:2px 0 0;font-size:12px;color:${mCol}}.b{background:${sBg};border:1px solid ${bCol};border-radius:12px;padding:10px 14px;margin:10px 0}.b.p{background:${gBg}}.b span{display:block;font-size:11px;color:${mCol}}.b strong{font-size:22px;letter-spacing:2px;color:${hCol}}.st{font-size:12px;line-height:1.7;color:${mCol};margin-top:12px}</style></head><body><div class="c"><div class="h"><div class="a">${escapeHtml(emoji)}</div><div><h1>${escapeHtml(childName)}</h1><p class="sub">${escapeHtml(copy.academyName)}</p></div></div>${loginCode ? `<div class="b"><span>${escapeHtml(copy.loginCodeLabel)}</span><strong dir="ltr">${escapeHtml(loginCode)}</strong></div>` : ''}${pinHtml}${qrHtml}<div class="st">${escapeHtml(copy.printStep1)}<br/>${escapeHtml(copy.printStep2)}<br/>${escapeHtml(copy.loginPageHint)} <span dir="ltr">${escapeHtml(loginDisplayUrl)}</span></div></div></body></html>`);
    doc.close();
    iframe.contentWindow.focus();
    iframe.contentWindow.onafterprint = cleanup;
    iframe.contentWindow.print();
    window.setTimeout(cleanup, 1500);
  } catch {
    cleanup();
  }
}

export default function KidLoginCard({
  child, loginCode = '', newPin = '', qrLoginPath = '', qrDataUrl = '',
  isRTL = true, locale = 'ar', onEnsureQrPath,
}) {
  const copy = isRTL ? COPY.ar : COPY.en;
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showHandoffModal, setShowHandoffModal] = useState(false);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState('');

  if (!child) return null;

  const childName = String(child.name || (isRTL ? 'الطفل' : 'Child')).trim();
  const emoji = getAvatarEmoji(child.avatarPreset, childName.charAt(0));
  const cleanLocale = String(locale || 'ar').split('-')[0].toLowerCase();
  const loginRelPath = localizedPath('/login', cleanLocale);
  const loginDisplayUrl = typeof window !== 'undefined' ? `${window.location.origin}${loginRelPath}` : loginRelPath;
  const safeQrPath = toSafeRelativePath(qrLoginPath);

  const buildShareText = () => [
    `${emoji} ${copy.cardTitle} — ${childName}`,
    copy.academyName,
    loginCode ? `${copy.loginCodeLabel}: ${loginCode}` : '',
    newPin ? `${copy.pinLabel}: ${newPin}` : '',
    `${copy.loginPageHint} ${loginDisplayUrl}`,
  ].filter(Boolean).join('\n');

  const handleCopyCard = async () => {
    try {
      await navigator.clipboard.writeText(buildShareText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  };

  const handleCopyLoginLink = async () => {
    if (!safeQrPath) return;
    const absolute = typeof window !== 'undefined'
      ? `${window.location.origin}${safeQrPath}`
      : safeQrPath;
    try {
      await navigator.clipboard.writeText(absolute);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch { setCopiedLink(false); }
  };

  const handleWhatsAppShare = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(buildShareText())}`, '_blank', 'noopener,noreferrer');
  };

  const confirmHandoff = async () => {
    if (handoffBusy) return;
    setHandoffBusy(true);
    setHandoffError('');
    try {
      let pathCandidate = toSafeRelativePath(qrLoginPath);
      if (!pathCandidate && typeof onEnsureQrPath === 'function') {
        pathCandidate = toSafeRelativePath(await onEnsureQrPath());
      }
      if (!pathCandidate) {
        setHandoffError(copy.handoffError);
        setHandoffBusy(false);
        return;
      }
      window.location.assign(pathCandidate);
    } catch (err) {
      setHandoffError(err?.message || copy.handoffError);
      setHandoffBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <button
        type="button"
        onClick={() => { setHandoffError(''); setShowHandoffModal(true); }}
        className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 py-2.5 text-sm font-bold text-[var(--wn-text-inverse)] shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
      >
        <Smartphone size={18} aria-hidden="true" />
        <span>{copy.handoffBtn.replace('{name}', childName)}</span>
        <ArrowIcon size={16} aria-hidden="true" />
      </button>

      {(loginCode || newPin) && (
        <div className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-4 space-y-3">
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] text-2xl" aria-hidden="true">{emoji}</span>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--wn-badge-emerald-text)]">
                <Sparkles size={12} aria-hidden="true" />
                <span>{copy.cardTitle}</span>
              </div>
              <h5 className="truncate text-base font-black text-[var(--wn-heading)]">{childName}</h5>
              <p className="text-[11px] text-[var(--wn-text-secondary)]">{copy.cardSubtitle}</p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {loginCode ? (
              <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3">
                <span className="block text-[11px] font-bold text-[var(--wn-text-tertiary)]">{copy.loginCodeLabel}</span>
                <code dir="ltr" className="mt-1 inline-block text-lg font-black tracking-wider text-[var(--wn-heading)]">{loginCode}</code>
              </div>
            ) : null}
            {newPin ? (
              <div className="rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] p-3">
                <span className="block text-[11px] font-bold text-[var(--wn-text-gold)]">{copy.pinLabel}</span>
                <code dir="ltr" className="mt-1 inline-block text-lg font-black tracking-[0.3em] text-[var(--wn-heading)]">{newPin}</code>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleCopyCard} className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 text-xs font-bold text-[var(--wn-heading)] hover:bg-[var(--wn-surface-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              <span>{copied ? copy.copiedBtn : copy.copyBtn}</span>
            </button>
            {safeQrPath ? (
              <button type="button" onClick={handleCopyLoginLink} className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 text-xs font-bold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
                {copiedLink ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
                <span>{copiedLink ? copy.copiedLinkBtn : copy.copyLinkBtn}</span>
              </button>
            ) : null}
            <button type="button" onClick={handleWhatsAppShare} className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3.5 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
              <Share2 size={14} aria-hidden="true" />
              <span>{copy.whatsappBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => printCardInIframe({ childName, emoji, loginCode, newPin, qrDataUrl, loginDisplayUrl, copy, cleanLocale, isRTL })}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 text-xs font-bold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <Printer size={14} aria-hidden="true" />
              <span>{copy.printBtn}</span>
            </button>
          </div>
        </div>
      )}

      <Modal isOpen={showHandoffModal} onClose={() => { if (!handoffBusy) setShowHandoffModal(false); }} title={copy.handoffTitle.replace('{name}', childName)} disableClose={handoffBusy} maxWidth="450px">
        <div className="space-y-4">
          <p className="text-sm leading-6 text-[var(--wn-text-secondary)]">{copy.handoffBody.replace('{name}', childName)}</p>
          {handoffError && <p role="alert" className="rounded-xl bg-[var(--wn-danger-soft)] p-3 text-xs font-bold text-[var(--wn-text-danger)]">{handoffError}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={confirmHandoff} disabled={handoffBusy} className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
              {handoffBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Smartphone size={16} aria-hidden="true" />}
              <span>{handoffBusy ? copy.handoffOpening : copy.handoffConfirm}</span>
            </button>
            <button type="button" onClick={() => setShowHandoffModal(false)} disabled={handoffBusy} className="min-h-[44px] rounded-xl border border-[var(--wn-border)] px-4 text-sm font-semibold text-[var(--wn-text-secondary)]">
              {copy.handoffCancel}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
