import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Sparkles, X } from 'lucide-react';
import api from '../lib/api';
import { localizedPath } from '../lib/locale';
import { useI18n } from '../i18n';
import { useMarket } from '../context/MarketProvider';

const announcementCache = new Map();
const pendingPromises = new Map();
const CACHE_TTL_MS = 60_000;

function fetchAnnouncementBar(countryCode = '') {
  const key = countryCode || 'AUTO';
  const cached = announcementCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return Promise.resolve(cached.bar);
  }
  if (!pendingPromises.has(key)) {
    const query = countryCode ? `?country=${encodeURIComponent(countryCode)}` : '';
    const p = api
      .get(`/api/offers/active${query}`)
      .then((res) => {
        const bar = res?.announcementBar || null;
        announcementCache.set(key, { bar, at: Date.now() });
        return bar;
      })
      .catch(() => null)
      .finally(() => {
        pendingPromises.delete(key);
      });
    pendingPromises.set(key, p);
  }
  return pendingPromises.get(key);
}

export default function CampaignAnnouncementBar() {
  const { locale, isRTL } = useI18n();
  const { regionalPricing } = useMarket();
  const { pathname } = useLocation();
  const countryCode = String(regionalPricing?.countryCode || '').trim().toUpperCase();
  const cacheKey = countryCode || 'AUTO';
  const [bar, setBar] = useState(() => {
    const cached = announcementCache.get(cacheKey);
    return cached && Date.now() - cached.at < CACHE_TTL_MS ? cached.bar : null;
  });
  const [dismissedSlug, setDismissedSlug] = useState('');

  const suppressedRoute = /(?:^|\/)(?:admin|live|meeting|login|register)(?:\/|$)/i.test(pathname);

  useEffect(() => {
    if (suppressedRoute) return undefined;
    let ignore = false;
    fetchAnnouncementBar(countryCode).then((item) => {
      if (ignore) return;
      if (!item) {
        setBar(null);
        return;
      }
      try {
        if (window.sessionStorage.getItem(`wn_dismiss_offer_${item.slug}`) === '1') {
          setDismissedSlug(item.slug);
          return;
        }
      } catch { /* ignore */ }
      setBar(item);
    });
    return () => {
      ignore = true;
    };
  }, [suppressedRoute, countryCode]);

  if (suppressedRoute || !bar || dismissedSlug === bar.slug) return null;
  if (pathname.includes(`/offers/${bar.slug}`)) return null;

  const isAr = locale === 'ar';
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const text = isAr
    ? (bar.announcementTextAr || bar.discountLabelAr || bar.titleAr)
    : (bar.announcementTextEn || bar.discountLabelEn || bar.titleEn || bar.announcementTextAr || bar.titleAr);
  const badge = isAr ? bar.badgeAr : (bar.badgeEn || bar.badgeAr);

  const handleDismiss = () => {
    setDismissedSlug(bar.slug);
    try {
      window.sessionStorage.setItem(`wn_dismiss_offer_${bar.slug}`, '1');
    } catch { /* ignore */ }
  };

  return (
    <div
      role="region"
      aria-label={isAr ? 'عرض خاص حالي' : 'Active special offer'}
      className="bg-[var(--wn-mark-obsidian)] border-b border-[var(--wn-border-gold)] text-[var(--wn-mark-ivory)]"
    >
      <div className="page-container py-2 flex items-center justify-between gap-3 text-xs">
        <Link
          to={localizedPath(`/offers/${bar.slug}`, locale)}
          className="flex flex-wrap items-center justify-center gap-2 flex-1 min-w-0 hover:opacity-90 transition"
        >
          {badge ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-mark-gold)] px-2.5 py-0.5 font-extrabold text-[var(--wn-mark-obsidian)] shrink-0">
              <Sparkles size={11} aria-hidden="true" />
              <span>{badge}</span>
            </span>
          ) : null}
          <span className="font-bold truncate">{text}</span>
          <span className="inline-flex items-center gap-1 font-extrabold text-[var(--wn-mark-gold-light)] underline underline-offset-4 shrink-0">
            <span>{isAr ? 'التفاصيل' : 'Details'}</span>
            <ArrowIcon size={13} aria-hidden="true" />
          </span>
        </Link>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={isAr ? 'إغلاق الشريط الإعلاني' : 'Dismiss announcement bar'}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--wn-mint)] hover:bg-[var(--wn-surface)]/10"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
