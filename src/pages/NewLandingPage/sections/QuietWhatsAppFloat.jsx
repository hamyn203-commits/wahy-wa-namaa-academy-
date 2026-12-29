import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { openWhatsAppCta } from '../../../lib/whatsapp';

export default function QuietWhatsAppFloat() {
  const { locale, isRTL } = useI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 380);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  const label = locale === 'ar'
    ? 'استشارة سريعة'
    : (isRTL ? 'واتساب' : 'WhatsApp Help');
  const aria = locale === 'ar'
    ? 'تواصل مع مستشار الأكاديمية عبر واتساب'
    : 'Ask an academy advisor on WhatsApp';

  return (
    <button
      type="button"
      className="wn-quiet-wa"
      aria-label={aria}
      onClick={() => openWhatsAppCta({ surface: 'home_quiet_float', target: 'advisor' })}
    >
      <span className="wn-quiet-wa__dot" aria-hidden="true">
        <MessageCircle size={18} />
      </span>
      <span className="wn-quiet-wa__label">{label}</span>
    </button>
  );
}
