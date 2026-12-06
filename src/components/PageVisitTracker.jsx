import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import {
  trackPageVisit,
  trackHeartbeat,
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
      trackHeartbeat({ pathname: location.pathname, force: true });
      pauseDwellClock();
      flushAnalytics();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [location.pathname, location.search, locale]);

  return null;
}
