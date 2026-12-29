import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import WahyNamaaEmblem from './WahyNamaaEmblem';

const HOME_ARIA_BY_LOCALE = {
  ar: 'أكاديمية وَحْيٌ وَنَمَاء — الصفحة الرئيسية',
  en: 'Wahy Wa Namaa Academy — Home',
  fr: 'Académie Wahy Wa Namaa — Accueil',
  de: 'Wahy Wa Namaa Akademie — Startseite',
  tr: 'Wahy Wa Namaa Akademisi — Ana Sayfa',
  ur: 'وحی و نما اکیڈمی — مرکزی صفحہ',
  id: 'Akademi Wahy Wa Namaa — Beranda',
  ms: 'Akademi Wahy Wa Namaa — Utama',
  ku: 'ئەکادیمیای وەحی و نەما — سەرەکی',
};

export default function BrandLogo({
  size = 'md',
  showText = true,
  to = '/',
  variant = 'dark',
  layout = 'horizontal',
  seal = false,
}) {
  const { locale, isRTL, t } = useI18n();
  const sizes = { sm: 34, md: 44, lg: 64, xl: 84 };
  const px = typeof size === 'number' ? size : (sizes[size] || sizes.md);
  const isLight = variant === 'light';
  const isGold = variant === 'gold';
  const vertical = layout === 'vertical';
  const homeAria =
    HOME_ARIA_BY_LOCALE[locale]
    || (t.common?.appNameFull && t.common?.home ? `${t.common.appNameFull} — ${t.common.home}` : null)
    || (isRTL ? HOME_ARIA_BY_LOCALE.ar : HOME_ARIA_BY_LOCALE.en);

  const emblemVariant = isGold ? 'gold' : isLight ? 'light' : 'default';

  const content = (
    <span
      className={
        'wn-brand-lockup group inline-flex shrink-0 select-none '
        + (vertical ? 'flex-col items-center gap-2.5 text-center' : 'items-center gap-3')
      }
      data-brand-variant={emblemVariant}
    >
      <span className="flex shrink-0 items-center justify-center transition-transform duration-300 group-hover:scale-[1.03]">
        <WahyNamaaEmblem size={px} variant={emblemVariant} seal={seal} decorative={Boolean(to)} />
      </span>

      {showText && !vertical && (
        <span className="wn-brand-lockup__rule" aria-hidden="true" />
      )}

      {showText && (
        <span className={'flex min-w-0 flex-col ' + (vertical ? 'items-center' : 'items-start')}>
          <span
            className={
              'wn-brand-wordmark font-naskh font-bold leading-none '
              + (vertical ? 'wn-brand-wordmark--lg ' : '')
              + (isLight || isGold ? 'text-[var(--wn-mark-ivory)]' : 'text-[var(--wn-emerald-dark)]')
            }
          >
            وَحْيٌ وَنَمَاء
          </span>
          <span
            className={
              'wn-brand-wordmark__sub mt-1.5 block font-bold uppercase leading-none '
              + (isLight || isGold ? 'text-[var(--wn-mark-gold-light)]' : 'text-[var(--wn-text-gold)]')
            }
          >
            WAHY WA NAMAA
          </span>
        </span>
      )}
    </span>
  );

  if (!to) return content;

  return (
    <Link
      to={to}
      className="inline-flex shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] focus-visible:ring-offset-2"
      aria-label={homeAria}
    >
      {content}
    </Link>
  );
}
