import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useI18n } from '../../i18n';
import {
  dashboardPathForRole,
  loginPathForLocale,
} from '../../lib/navigation';
import BrandLogo from '../BrandLogo';
import SEOHead from '../SEOHead';

const GUARD_LOADING_COPY = {
  ar: 'جاري التحقق من الجلسة...',
  en: 'Verifying your session...',
  fr: 'Vérification de votre session...',
  de: 'Sitzung wird überprüft...',
  tr: 'Oturumunuz doğrulanıyor...',
  ur: 'آپ کے سیشن کی تصدیق کی جا رہی ہے...',
  id: 'Memverifikasi sesi Anda...',
  ms: 'Mengesahkan sesi anda...',
  ku: 'پشکنینی دانیشتنەکەت دەکرێت...',
};

const PORTAL_TITLES = {
  ar: 'بوابة الأعضاء',
  en: 'Member Portal',
  fr: 'Portail des membres',
  de: 'Mitgliederportal',
  tr: 'Üye Portalı',
  ur: 'ممبر پورٹل',
  id: 'Portal Anggota',
  ms: 'Portal Ahli',
  ku: 'دەروازەی ئەندامان',
};

function GuardLoader({ label }) {
  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <BrandLogo size={58} />
      <div className="spinner spinner-lg" />
      <span style={{ color: 'var(--wn-text-secondary)', fontWeight: 600, fontSize: '0.9rem' }}>
        {label}
      </span>
    </div>
  );
}

export default function ProtectedRoute({ children, roles = [] }) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { locale: uiLocale, t } = useI18n();
  const location = useLocation();
  const { locale: paramLocale } = useParams();
  const activeLocale = paramLocale || uiLocale || 'ar';
  const loadingLabel =
    t?.common?.checkingSession || GUARD_LOADING_COPY[activeLocale] || GUARD_LOADING_COPY.en;
  const noindexHead = (
    <SEOHead
      page={{
        title: PORTAL_TITLES[activeLocale] || PORTAL_TITLES.en,
        url: location.pathname,
        noindex: true,
        canonical: false,
      }}
    />
  );

  if (isLoading) return <>{noindexHead}<GuardLoader label={loadingLabel} /></>;

  if (!isAuthenticated || !user) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
    return <Navigate to={`${loginPathForLocale(activeLocale)}?redirect=${redirect}`} replace />;
  }

  if (roles.length && !roles.includes(user.role)) {
    return <Navigate to={dashboardPathForRole(user.role, activeLocale)} replace />;
  }

  return <>{noindexHead}{children}</>;
}
