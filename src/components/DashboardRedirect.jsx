import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import { useI18n } from '../i18n';
import {
  dashboardPathForRole,
  loginPathForLocale,
  postAuthDestination,
} from '../lib/navigation';

function useNavigationLocale() {
  const { locale: paramLocale } = useParams();
  const { locale } = useI18n();
  return paramLocale || locale;
}

export function StudentLegacyRedirect() {
  const { user } = useAuth();
  const locale = useNavigationLocale();

  if (user) {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }

  return <Navigate to={loginPathForLocale(locale)} replace />;
}

export function TeacherLegacyRedirect() {
  const { user } = useAuth();
  const locale = useNavigationLocale();

  if (user) {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }

  return <Navigate to={loginPathForLocale(locale)} replace />;
}

export function GuardianLegacyRedirect() {
  const { user } = useAuth();
  const locale = useNavigationLocale();

  if (user) {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }

  return <Navigate to={loginPathForLocale(locale)} replace />;
}

export function AdminLegacyRedirect() {
  const { user } = useAuth();
  const locale = useNavigationLocale();

  if (user) {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }

  return <Navigate to={loginPathForLocale(locale)} replace />;
}

export function AuthenticatedLanding({ children }) {
  const { user, isLoading } = useAuth();
  const locale = useNavigationLocale();
  const [searchParams] = useSearchParams();
  const isChildLoginHandoff = Boolean(searchParams.get('child') || searchParams.get('qr'));

  if (isLoading) return null;

  if (user && !isChildLoginHandoff) {
    const requestedRedirect = searchParams.get('redirect');
    if (requestedRedirect) {
      return (
        <Navigate
          to={postAuthDestination({ redirect: requestedRedirect, role: user.role, locale })}
          replace
        />
      );
    }
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }

  return children;
}
