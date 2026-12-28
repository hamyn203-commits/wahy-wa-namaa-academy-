import { useI18n } from '../i18n';
import { openWhatsAppCta } from '../lib/whatsapp';

export default function FloatingWhatsApp() {
  const { isRTL } = useI18n();
  const pageName = typeof window !== 'undefined' ? window.location.pathname : '/';

  return (
    <button
      type="button"
      onClick={() => openWhatsAppCta({
        surface: 'floating_whatsapp',
        target: pageName,
        message: isRTL
          ? `السلام عليكم، لدي استفسار حول صفحة ${pageName}`
          : `Assalamu alaikum, I have a question about ${pageName}`,
      })}
      className="wn-wa-float fixed bottom-20 md:bottom-6 start-4 z-40 min-h-[44px] rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-4 py-2 text-sm font-semibold text-[var(--wn-heading)] shadow-sm"
    >
      {isRTL ? 'لديك استفسار؟ واتساب' : 'Questions? WhatsApp'}
    </button>
  );
}
