import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useI18n } from '../../i18n';
import {
  dashboardPathForRole,
  loginPathForPortal,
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
  const { user, isAuthenticated, isLoading, manualLogoutTarget } = useAuth();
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

  const isTrainingInviteEntry =
    /(?:^|\/)live\/training_[^/]+$/i.test(location.pathname)
    && Boolean(new URLSearchParams(location.search).get('invite'));

  if (isLoading) return <>{noindexHead}<GuardLoader label={loadingLabel} /></>;

  const targetPortal = roles.length > 0 && roles.every((r) => r === 'admin' || r === 'supervisor')
    ? 'admin'
    : roles.length > 0 && roles.every((r) => r === 'teacher')
      ? 'teacher'
      : 'learner';
  const targetLoginPath = loginPathForPortal(targetPortal, activeLocale);

  if (!isAuthenticated || !user) {
    if (isTrainingInviteEntry) {
      return <>{noindexHead}{children}</>;
    }
    if (manualLogoutTarget !== null) {
      return <Navigate to={manualLogoutTarget || targetLoginPath} replace />;
    }
    const redirect = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
    return <Navigate to={`${targetLoginPath}?redirect=${redirect}`} replace />;
  }

  if (roles.length && !roles.includes(user.role)) {
    return <Navigate to={dashboardPathForRole(user.role, activeLocale)} replace />;
  }

  return <>{noindexHead}{children}</>;
}
