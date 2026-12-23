import { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import ar from './ar.js';
import { deepFallback, mergeTwoDicts } from './fallback.js';
import { detectBrowserLocale, isValidLocale, RTL_LOCALES } from '../lib/locale';

export { deepFallback, mergeTwoDicts };

const I18nContext = createContext();

const localeLoaders = {
  en: () => import('./en.js'),
  fr: () => import('./fr.js'),
  de: () => import('./de.js'),
  tr: () => import('./tr.js'),
  ur: () => import('./ur.js'),
  id: () => import('./id.js'),
  ms: () => import('./ms.js'),
  ku: () => import('./ku.js'),
};

const loadedDictionaries = { ar };
const inflightLoads = new Map();

function loadLocaleDictionary(localeCode) {
  if (loadedDictionaries[localeCode]) {
    return Promise.resolve(loadedDictionaries[localeCode]);
  }
  const loader = localeLoaders[localeCode];
  if (!loader) {
    return Promise.resolve(ar);
  }
  if (!inflightLoads.has(localeCode)) {
    const promise = loader()
      .then((mod) => {
        const dict = mod?.default || ar;
        loadedDictionaries[localeCode] = dict;
        inflightLoads.delete(localeCode);
        return dict;
      })
      .catch((err) => {
        inflightLoads.delete(localeCode);
        throw err;
      });
    inflightLoads.set(localeCode, promise);
  }
  return inflightLoads.get(localeCode);
}

export function I18nProvider({ children }) {
  const [locale, setLocale] = useState(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage?.getItem('locale') : null;
    if (saved && isValidLocale(saved)) return saved;
    return detectBrowserLocale();
  });

  const [dictionaries, setDictionaries] = useState(() => ({ ...loadedDictionaries }));

  useEffect(() => {
    localStorage.setItem('locale', locale);
    document.documentElement.dir = RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr';
    document.documentElement.lang = locale === 'ku' ? 'ckb' : locale;
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    const ensureLoaded = (code) => {
      const cached = loadedDictionaries[code];
      if (cached) {
        setDictionaries((prev) => (prev[code] === cached ? prev : { ...prev, [code]: cached }));
        return;
      }
      loadLocaleDictionary(code)
        .then((dict) => {
          if (!cancelled && dict) {
            setDictionaries((prev) => (prev[code] === dict ? prev : { ...prev, [code]: dict }));
          }
        })
        .catch(() => {
          // Keep the synchronous base dictionary (`ar`) active if a dynamic locale chunk fails to load.
        });
    };

    ensureLoaded(locale);
    // English is the first fallback for every locale (active -> en -> ar), so it must
    // be available even when the user never selects English directly.
    if (locale !== 'en') ensureLoaded('en');

    return () => {
      cancelled = true;
    };
  }, [locale]);

  const isRTL = RTL_LOCALES.includes(locale);
  const dir = isRTL ? 'rtl' : 'ltr';

  const t = useMemo(() => {
    const fallbackEn = dictionaries.en || ar;
    const active = dictionaries[locale] || (locale === 'ar' || isRTL ? ar : fallbackEn);
    // Single canonical order for RTL and LTR alike: active -> English -> Arabic.
    return deepFallback(active, fallbackEn, ar);
  }, [locale, isRTL, dictionaries]);

  const changeLocale = useCallback((newLocale) => {
    if (isValidLocale(newLocale)) {
      loadLocaleDictionary(newLocale).catch(() => {});
      setLocale(newLocale);
    }
  }, []);

  return (
    <I18nContext.Provider value={{ locale, t, changeLocale, isRTL, dir }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
}
