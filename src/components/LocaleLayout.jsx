import { useEffect } from 'react';
import { Outlet, useParams, Navigate, useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import { DEFAULT_LOCALE, isValidLocale, localizedPath, localizedLocation, detectBrowserLocale, getLocaleFromPath } from '../lib/locale';

const SKIP_LABELS = {
  ar: 'تخطَّ إلى المحتوى الرئيسي',
  en: 'Skip to main content',
  fr: 'Aller au contenu principal',
  de: 'Zum Hauptinhalt springen',
  tr: 'Ana içeriğe geç',
  ur: 'مرکزی مواد پر جائیں',
  id: 'Lewati ke konten utama',
  ms: 'Langkau ke kandungan utama',
  ku: 'بازدان بۆ ناوەڕۆکی سەرەکی',
};

export default function LocaleLayout() {
  const { locale } = useParams();
  const { changeLocale, locale: currentLocale, t } = useI18n();
  const location = useLocation();
  const activeLocale = (locale && isValidLocale(locale) ? locale : currentLocale) || DEFAULT_LOCALE;
  const skipLabel = t?.common?.skipToContent || SKIP_LABELS[activeLocale] || SKIP_LABELS.en;

  useEffect(() => {
    if (locale && isValidLocale(locale)) changeLocale(locale);
  }, [locale, changeLocale]);

  if (locale && !isValidLocale(locale)) {
    const correctedPath = location.pathname.replace(`/${locale}`, '') || '/';
    return (
      <Navigate
        to={localizedLocation(correctedPath, DEFAULT_LOCALE, location.search, location.hash)}
        replace
      />
    );
  }

  // توجيه / إلى /{locale} عند أول زيارة
  if (!getLocaleFromPath(location.pathname) && location.pathname === '/') {
    const target = localStorage.getItem('locale') || detectBrowserLocale() || currentLocale || DEFAULT_LOCALE;
    return (
      <Navigate
        to={`${localizedPath('/', target)}${location.search || ''}${location.hash || ''}`}
        replace
      />
    );
  }

  const isLiveFullscreen = /\/(?:live|meeting)\//.test(location.pathname);

  return (
    <>
      {!isLiveFullscreen && (
        <a href="#main-content" className="wn-skip-link">
          {skipLabel}
        </a>
      )}
      <Outlet />
    </>
  );
}