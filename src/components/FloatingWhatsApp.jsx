import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import { openWhatsAppCta } from '../lib/whatsapp';

const HIDDEN_ROUTES = [
  '/free-trial',
  '/trial',
  '/start',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/payment',
  '/admin',
  '/student',
  '/teacher',
  '/guardian',
  '/live',
  '/meeting',
  '/profile/setup',
];

function stripLocalePrefix(pathname) {
  return String(pathname || '/').replace(/^\/(?:ar|en|fr|de|tr|ur|id|ms|ku)(?=\/|$)/i, '') || '/';
}

export default function FloatingWhatsApp() {
  const { isRTL } = useI18n();
  const { pathname } = useLocation();
  const normalized = stripLocalePrefix(pathname);

  const shouldHide = normalized === '/' || HIDDEN_ROUTES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
  if (shouldHide) return null;

  return (
    <button
      type="button"
      onClick={() => openWhatsAppCta({
        surface: 'floating_whatsapp',
        target: pathname,
        message: isRTL
          ? `السلام عليكم، لدي استفسار حول صفحة ${pathname}`
          : `Assalamu alaikum, I have a question about ${pathname}`,
      })}
      className="wn-wa-float fixed bottom-20 md:bottom-6 start-4 z-40 min-h-[44px] rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-4 py-2 text-sm font-semibold text-[var(--wn-heading)] shadow-sm"
    >
      {isRTL ? 'لديك استفسار؟ واتساب' : 'Questions? WhatsApp'}
    </button>
  );
}
