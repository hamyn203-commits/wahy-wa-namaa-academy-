import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import { useI18n } from '../i18n';
import {
  dashboardPathForRole,
  loginPathForLocale,
  loginPathForPortal,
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

  return <Navigate to={loginPathForPortal('teacher', locale)} replace />;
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

  return <Navigate to={loginPathForPortal('admin', locale)} replace />;
}

/**
 * Blocks ANY authenticated user (student, guardian, teacher, admin) from opening
 * the learner self-registration forms — prevents cross-role account creation.
 */
export function GuestOnlyAuthGuard({ children }) {
  const { user, isLoading } = useAuth();
  const locale = useNavigationLocale();
  if (isLoading) return null;
  if (user) {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }
  return children;
}

/**
 * Allows only guests (with invite) or an existing teacher (resubmitting a pending
 * application) to view /register/teacher. Students, guardians, and admins are
 * redirected to their own dashboard so cross-role conversion is impossible.
 */
export function TeacherRegistrationGuard({ children }) {
  const { user, isLoading } = useAuth();
  const locale = useNavigationLocale();
  if (isLoading) return null;
  if (user && user.role !== 'teacher') {
    return <Navigate to={dashboardPathForRole(user.role, locale)} replace />;
  }
  return children;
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
