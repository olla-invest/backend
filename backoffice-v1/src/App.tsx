import { AuthProvider, useAuth } from './auth';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AdminsPage } from './pages/AdminsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { MemberDetailPage } from './pages/MemberDetailPage';
import { MembersPage } from './pages/MembersPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { useRoute, type Route } from './router';

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Screens />
      </AuthProvider>
    </ToastProvider>
  );
}

function Screens() {
  const { status } = useAuth();
  const route = useRoute();

  if (status === 'loading') return <div className="boot">불러오는 중…</div>;
  if (status === 'anonymous') return <LoginPage />;

  return (
    <Layout route={route}>
      <Page route={route} />
    </Layout>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'memberDetail':
      return <MemberDetailPage key={route.userId} userId={route.userId} />;
    case 'dashboard':
      return <DashboardPage />;
    case 'admins':
      return <AdminsPage />;
    case 'auditLogs':
      return <AuditLogsPage />;
    case 'service':
      return <PlaceholderPage title="서비스 관리" description="서비스 관리 메뉴는 후속 기획 후 제공됩니다." />;
    default:
      return <MembersPage />;
  }
}
