import { useSearchParams } from 'react-router-dom';
import DashboardLayout from '../../components/dashboard/DashboardLayout';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useI18n } from '../../i18n';
import AcademyMessenger from '../../components/messenger/AcademyMessenger';
import { getMessengerLabels } from '../../components/messenger/messengerI18n';

export default function MessagesPage() {
  const [searchParams] = useSearchParams();
  const { user, logout } = useRequireAuth(['student', 'teacher', 'guardian', 'admin']);
  const { locale } = useI18n();
  const labels = getMessengerLabels(locale);
  const initialConv = searchParams.get('c') || '';

  return (
    <DashboardLayout title={labels.hubTitle} user={user} onLogout={logout}>
      <div className="space-y-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--wn-heading)]">{labels.hubTitle}</h1>
          <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">{labels.hubSubtitle}</p>
        </div>
        <AcademyMessenger user={user} initialConversationId={initialConv} />
      </div>
    </DashboardLayout>
  );
}
