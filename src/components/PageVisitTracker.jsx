import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import {
  trackPageVisit,
  trackHeartbeat,
  trackScrollDepth,
  trackPageExit,
  flushAnalytics,
  pauseDwellClock,
  resumeDwellClock,
} from '../lib/analytics';

export default function PageVisitTracker() {
  const location = useLocation();
  const { locale } = useI18n();

  useEffect(() => {
    trackPageVisit({
      pathname: location.pathname,
      search: location.search,
      locale,
    });

    // Heartbeat keeps "live now" honest without flooding the API: one event every
    // 30s per open visible tab, batched client-side with any intent events.
    const interval = window.setInterval(() => {
      trackHeartbeat({ pathname: location.pathname });
    }, 30000);

    // Passive throttled scroll milestone tracker (25 / 50 / 75 / 100%).
    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0;
        const doc = document.documentElement;
        const scrollTop = window.scrollY || doc.scrollTop || 0;
        const viewportH = window.innerHeight || doc.clientHeight || 0;
        const fullH = Math.max(doc.scrollHeight || 0, document.body?.scrollHeight || 0);
        if (fullH <= viewportH + 40) {
          trackScrollDepth({ pathname: location.pathname, depth: 100 });
          return;
        }
        const depth = ((scrollTop + viewportH) / fullH) * 100;
        trackScrollDepth({ pathname: location.pathname, depth });
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        trackHeartbeat({ pathname: location.pathname, force: true });
        pauseDwellClock();
        flushAnalytics();
      } else {
        resumeDwellClock();
      }
    };
    const onPageHide = () => {
      trackPageExit({ pathname: location.pathname });
      pauseDwellClock();
      flushAnalytics();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearInterval(interval);
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [location.pathname, location.search, locale]);

  return null;
}
